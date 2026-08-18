import http from "node:http";

import { decode, encode } from "cbor-x";

import { shareIdToUuidBytes } from "../src/share-url.ts";

export const FIXTURE_SHARE_ID = "aaaaaaaaaaaaaaaaaaaaaa";
export const FIXTURE_SHARE_URL = `https://kio.ac/c/${FIXTURE_SHARE_ID}`;
export const FIXTURE_PASSWORD = "secret";
export const FIXTURE_CAT = "fixture-cat";
export const FIXTURE_COLLECTION_NAME = "Fixture";
export const FIXTURE_SEGMENT_SIZE = 16;
export const FIXTURE_EXPIRES = 4_102_444_800;

export const CDN_FILE_NAME = "hello.txt";
export const CDN_FILE_BODY = Buffer.from("hello kiosk\n");
export const EDGE_FILE_PATH = "nested/edge.bin";
export const EDGE_FILE_BODY = Buffer.from("EDGE-SEGMENT-PAYLOAD-BYTES!!");
export const EDGE_SAT = "edge-sat-token";

const ROOT_ID = Buffer.alloc(16, 1);
const NESTED_DIR_ID = Buffer.alloc(16, 2);
const CDN_FILE_ID = Buffer.alloc(16, 0x10);
const EDGE_FILE_ID = Buffer.alloc(16, 0x20);

export type FixtureServer = {
    baseUrl: string;
    close: () => Promise<void>;
};

export function startFixtureServer(options?: { password?: string }): Promise<FixtureServer> {
    const password = options?.password;
    const shareUuid = Buffer.from(shareIdToUuidBytes(FIXTURE_SHARE_ID));

    const server = http.createServer(async (req, res) => {
        try {
            const url = new URL(req.url ?? "/", "http://127.0.0.1");
            if (req.method === "POST" && url.pathname === "/v0/collection/get") {
                const body = decode(await readBody(req)) as Record<string, unknown>;
                if (!sameBytes(asBytes(body.uuid), shareUuid)) {
                    writeCbor(res, 404, { code: "collection:not_found" });
                    return;
                }
                if (password) {
                    const supplied = extractPassword(body);
                    if (!supplied) {
                        writeCbor(res, 418, { meta: { type: "password" } });
                        return;
                    }
                    if (supplied !== password) {
                        writeCbor(res, 400, { code: "collection:invalid_protector_config" });
                        return;
                    }
                }
                writeCbor(res, 200, {
                    token: FIXTURE_CAT,
                    name: FIXTURE_COLLECTION_NAME,
                    root: ROOT_ID,
                    segment_size: FIXTURE_SEGMENT_SIZE,
                    expires: FIXTURE_EXPIRES,
                });
                return;
            }

            if (req.method === "POST" && url.pathname === "/v0/collection/directory/get") {
                if (req.headers["kiosk-cat"] !== FIXTURE_CAT) {
                    writeCbor(res, 401, { code: "unauthorized" });
                    return;
                }
                const body = decode(await readBody(req)) as Record<string, unknown>;
                const id = asBytes(body.id);
                if (sameBytes(id, ROOT_ID)) {
                    writeCbor(res, 200, {
                        files: [
                            { id: CDN_FILE_ID, name: CDN_FILE_NAME, size: CDN_FILE_BODY.length },
                        ],
                        children: [{ id: NESTED_DIR_ID, name: "nested" }],
                    });
                    return;
                }
                if (sameBytes(id, NESTED_DIR_ID)) {
                    writeCbor(res, 200, {
                        files: [
                            {
                                id: EDGE_FILE_ID,
                                name: "edge.bin",
                                size: EDGE_FILE_BODY.length,
                            },
                        ],
                        children: [],
                    });
                    return;
                }
                writeCbor(res, 404, { code: "directory:not_found" });
                return;
            }

            if (req.method === "POST" && url.pathname === "/v0/collection/file/gets") {
                if (req.headers["kiosk-cat"] !== FIXTURE_CAT) {
                    writeCbor(res, 401, { code: "unauthorized" });
                    return;
                }
                const body = decode(await readBody(req)) as Record<string, unknown>;
                const ids = Array.isArray(body.ids) ? body.ids : [];
                const id = asBytes(ids[0]);
                const origin = `http://127.0.0.1:${addressPort(server)}`;
                if (sameBytes(id, CDN_FILE_ID)) {
                    writeCbor(res, 200, {
                        files: [
                            {
                                segments: [
                                    {
                                        type: "cdn",
                                        data: new Map([["url", `${origin}/cdn/hello`]]),
                                    },
                                ],
                            },
                        ],
                    });
                    return;
                }
                if (sameBytes(id, EDGE_FILE_ID)) {
                    const spans = chunkCount(EDGE_FILE_BODY.length, FIXTURE_SEGMENT_SIZE);
                    writeCbor(res, 200, {
                        files: [
                            {
                                segments: Array.from({ length: spans }, (_, index) => ({
                                    type: "edge",
                                    data: new Map([
                                        ["url", origin],
                                        ["token", `${EDGE_SAT}:${index}`],
                                    ]),
                                })),
                            },
                        ],
                    });
                    return;
                }
                writeCbor(res, 404, { code: "file:not_found" });
                return;
            }

            if (req.method === "GET" && url.pathname === "/cdn/hello") {
                res.writeHead(200, { "content-type": "application/octet-stream" });
                res.end(CDN_FILE_BODY);
                return;
            }

            if (req.method === "GET" && url.pathname === "/edge/v4/download") {
                const sat = String(req.headers["kiosk-sat"] ?? "");
                const [token, indexRaw] = sat.split(":");
                if (token !== EDGE_SAT) {
                    res.writeHead(403);
                    res.end("forbidden");
                    return;
                }
                const index = Number(indexRaw);
                const start = index * FIXTURE_SEGMENT_SIZE;
                const end = Math.min(start + FIXTURE_SEGMENT_SIZE, EDGE_FILE_BODY.length);
                if (!Number.isInteger(index) || start >= EDGE_FILE_BODY.length) {
                    res.writeHead(400);
                    res.end("bad sat");
                    return;
                }
                res.writeHead(200, { "content-type": "application/octet-stream" });
                res.end(EDGE_FILE_BODY.subarray(start, end));
                return;
            }

            res.writeHead(404);
            res.end("not found");
        } catch (error) {
            res.writeHead(500);
            res.end(error instanceof Error ? error.message : String(error));
        }
    });

    return new Promise((resolve, reject) => {
        server.listen(0, "127.0.0.1", () => {
            resolve({
                baseUrl: `http://127.0.0.1:${addressPort(server)}`,
                close: () =>
                    new Promise((closeResolve, closeReject) => {
                        server.close((error) => {
                            if (error) {
                                closeReject(error);
                                return;
                            }
                            closeResolve();
                        });
                    }),
            });
        });
        server.on("error", reject);
    });
}

function chunkCount(fileSize: number, segmentSize: number) {
    return Math.ceil(fileSize / segmentSize);
}

function addressPort(server: http.Server) {
    const address = server.address();
    if (!address || typeof address === "string") {
        throw new Error("Fixture server has no TCP port.");
    }
    return address.port;
}

function readBody(req: http.IncomingMessage) {
    return new Promise<Buffer>((resolve, reject) => {
        const chunks: Buffer[] = [];
        req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
        req.on("end", () => resolve(Buffer.concat(chunks)));
        req.on("error", reject);
    });
}

function writeCbor(res: http.ServerResponse, status: number, body: unknown) {
    const raw = Buffer.from(encode(body));
    res.writeHead(status, {
        "content-type": "application/cbor",
        "content-length": raw.length,
    });
    res.end(raw);
}

function asBytes(value: unknown): Buffer {
    if (Buffer.isBuffer(value)) {
        return value;
    }
    if (value instanceof Uint8Array) {
        return Buffer.from(value);
    }
    throw new Error("Expected CBOR bytes.");
}

function sameBytes(left: Buffer, right: Buffer) {
    return left.length === right.length && left.equals(right);
}

function extractPassword(body: Record<string, unknown>) {
    const protectors = Array.isArray(body.protector) ? body.protector : [];
    const first = protectors[0];
    if (!first || typeof first !== "object") {
        return null;
    }
    const record = first as { type?: unknown; data?: unknown };
    if (record.type !== "password") {
        return null;
    }
    if (record.data instanceof Map) {
        const password = record.data.get("password");
        return typeof password === "string" ? password : null;
    }
    if (record.data && typeof record.data === "object") {
        const password = (record.data as { password?: unknown }).password;
        return typeof password === "string" ? password : null;
    }
    return null;
}
