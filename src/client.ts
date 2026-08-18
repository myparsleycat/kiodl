import { decode, encode } from "cbor-x";

import type {
    KioskClientOptions,
    KioskDirNode,
    KioskFile,
    KioskTreeEntry,
    LoadedKioskCollection,
    SegmentDescriptor,
} from "./types.ts";

import { asBuffer, asMap, asRecord, uuidToHex } from "./cbor.ts";
import { COLLECTION_INVALID_PASSWORD_ERROR, COLLECTION_PASSWORD_REQUIRED_ERROR } from "./errors.ts";
import { resolveClientOptions, retryOnNetworkError, type KioskFetch } from "./http.ts";
import { parseShareUrl, shareIdToUuidBytes } from "./share-url.ts";

type CborResponse = {
    status: number;
    body: unknown;
};

export class KioApiClient {
    private readonly apiBaseUrl: string;
    private readonly fetchImpl: KioskFetch;

    public constructor(options: KioskClientOptions = {}) {
        const resolved = resolveClientOptions(options);
        this.apiBaseUrl = resolved.apiBaseUrl;
        this.fetchImpl = resolved.fetch;
    }

    public get fetch(): KioskFetch {
        return this.fetchImpl;
    }

    public async loadCollection(input: {
        url: string;
        password?: string;
        signal?: AbortSignal;
    }): Promise<LoadedKioskCollection> {
        const shareId = parseShareUrl(input.url);
        const uuid = Buffer.from(shareIdToUuidBytes(shareId));
        const unlocked = await this.unlockCollection(uuid, input.password, input.signal);
        const tree = await this.buildTree(
            Buffer.from(unlocked.rootId, "hex"),
            unlocked.cat,
            input.signal,
        );

        return {
            shareId,
            name: unlocked.name,
            expires: unlocked.expires,
            segmentSize: unlocked.segmentSize,
            passwordProtected: unlocked.passwordProtected,
            files: flattenFiles(tree),
            tree,
            cat: unlocked.cat,
            rootId: unlocked.rootId,
        };
    }

    public async getSegments(remoteFileId: string, cat: string, signal?: AbortSignal) {
        const response = await this.cborPost(
            `${this.apiBaseUrl}/v0/collection/file/gets`,
            { ids: [Buffer.from(remoteFileId, "hex")] },
            {
                "Kiosk-CAT": cat,
                "Kiosk-Download-Capability": "cdn, edge",
            },
            signal,
        );
        const body = asRecord(response.body);
        const files = Array.isArray(body?.files) ? body.files : [];
        const firstFile = asRecord(files[0]);
        const segments = Array.isArray(firstFile?.segments) ? firstFile.segments : [];

        if (response.status !== 200 || segments.length === 0) {
            throw new Error(`file/gets failed: HTTP ${response.status}`);
        }

        return segments.map((segment): SegmentDescriptor => {
            const record = asRecord(segment);
            if (!record) {
                throw new Error("Invalid segment descriptor.");
            }
            const type = record.type;
            if (type !== "cdn" && type !== "edge") {
                throw new Error(`Unknown segment type: ${String(type)}`);
            }
            return {
                type,
                data: asMap(record.data),
            };
        });
    }

    private async unlockCollection(uuid: Buffer, password?: string, signal?: AbortSignal) {
        const first = await this.cborPost(
            `${this.apiBaseUrl}/v0/collection/get`,
            { uuid },
            {},
            signal,
        );
        const firstBody = asRecord(first.body);

        if (first.status === 200 && typeof firstBody?.token === "string") {
            return this.parseCollectionResponse(firstBody, false);
        }

        if (first.status !== 418) {
            throw new Error(`collection/get failed: HTTP ${first.status}`);
        }

        const meta = asRecord(firstBody?.meta);
        if (!password) {
            if (meta?.type === "password") {
                throw new Error(COLLECTION_PASSWORD_REQUIRED_ERROR);
            }
            throw new Error("Collection requires an unsupported protector.");
        }
        if (meta?.type !== "password") {
            throw new Error(`Unsupported collection protector: ${String(meta?.type)}`);
        }

        const second = await this.cborPost(
            `${this.apiBaseUrl}/v0/collection/get`,
            {
                uuid,
                protector: [{ type: "password", data: new Map([["password", password]]) }],
            },
            {},
            signal,
        );
        const secondBody = asRecord(second.body);

        if (second.status !== 200 || typeof secondBody?.token !== "string") {
            if (secondBody?.code === "collection:invalid_protector_config") {
                throw new Error(COLLECTION_INVALID_PASSWORD_ERROR);
            }
            throw new Error(`collection/get failed: HTTP ${second.status}`);
        }

        return this.parseCollectionResponse(secondBody, true);
    }

    private parseCollectionResponse(body: Record<string, unknown>, passwordProtected: boolean) {
        if (typeof body.name !== "string" || typeof body.token !== "string") {
            throw new Error("Invalid collection/get response.");
        }

        return {
            name: body.name,
            cat: body.token,
            rootId: uuidToHex(body.root),
            segmentSize: Number(body.segment_size),
            expires: Number(body.expires),
            passwordProtected,
        };
    }

    private async buildTree(rootId: Buffer, cat: string, signal?: AbortSignal) {
        const buildDir = async (id: Buffer, name: string): Promise<KioskDirNode> => {
            const response = await this.cborPost(
                `${this.apiBaseUrl}/v0/collection/directory/get`,
                { id },
                { "Kiosk-CAT": cat },
                signal,
            );
            const body = asRecord(response.body);
            if (response.status !== 200 || !body) {
                throw new Error(`directory/get failed for "${name}": HTTP ${response.status}`);
            }

            const files: KioskTreeEntry[] = (Array.isArray(body.files) ? body.files : []).map(
                (file) => {
                    const record = asRecord(file);
                    if (!record || typeof record.name !== "string") {
                        throw new Error("Invalid file node in directory/get response.");
                    }
                    return {
                        kind: "file" as const,
                        node: {
                            type: "file" as const,
                            id: uuidToHex(record.id),
                            name: record.name,
                            size: Number(record.size),
                        },
                    };
                },
            );

            const childDirs: KioskTreeEntry[] = [];
            for (const child of Array.isArray(body.children) ? body.children : []) {
                const record = asRecord(child);
                if (!record || typeof record.name !== "string") {
                    throw new Error("Invalid directory node in directory/get response.");
                }
                childDirs.push({
                    kind: "dir",
                    node: await buildDir(asBuffer(record.id), record.name),
                });
            }

            return {
                type: "dir",
                id: id.toString("hex"),
                name,
                entries: [...childDirs, ...files],
            };
        };

        return await buildDir(rootId, "");
    }

    private async cborPost(
        url: string,
        bodyObj: unknown,
        headers: Record<string, string> = {},
        signal?: AbortSignal,
    ): Promise<CborResponse> {
        signal?.throwIfAborted();
        const body = Buffer.from(encode(bodyObj));
        const fetched = await retryOnNetworkError(
            async () => {
                const response = await this.fetchImpl(url, {
                    method: "POST",
                    headers: {
                        "content-type": "application/cbor",
                        accept: "application/cbor",
                        ...headers,
                    },
                    body,
                    signal,
                });
                return {
                    status: response.status,
                    raw: Buffer.from(await response.arrayBuffer()),
                };
            },
            { signal },
        );

        let decoded: unknown = null;
        try {
            decoded = decode(fetched.raw);
        } catch {
            decoded = null;
        }

        return {
            status: fetched.status,
            body: decoded,
        };
    }
}

export function flattenFiles(dir: KioskDirNode, prefix: string[] = [], out: KioskFile[] = []) {
    for (const entry of dir.entries) {
        if (entry.kind === "file") {
            const parts = [...prefix, entry.node.name];
            out.push({
                id: entry.node.id,
                path: parts.join("/"),
                name: entry.node.name,
                size: entry.node.size,
            });
            continue;
        }
        flattenFiles(entry.node, [...prefix, entry.node.name], out);
    }
    return out;
}
