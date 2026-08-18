import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { DownloadProgress } from "../src/types.ts";

import { KioApiClient } from "../src/client.ts";
import { download, loadCollection } from "../src/download.ts";
import {
    COLLECTION_INVALID_PASSWORD_ERROR,
    COLLECTION_PASSWORD_REQUIRED_ERROR,
} from "../src/errors.ts";
import { createDefaultFetch } from "../src/http.ts";
import {
    CDN_FILE_BODY,
    CDN_FILE_NAME,
    EDGE_FILE_BODY,
    EDGE_FILE_PATH,
    EDGE_SAT,
    FIXTURE_CAT,
    FIXTURE_COLLECTION_NAME,
    FIXTURE_PASSWORD,
    FIXTURE_SEGMENT_SIZE,
    FIXTURE_SHARE_ID,
    FIXTURE_SHARE_URL,
    startFixtureServer,
    type FixtureServer,
} from "./fixture-server.ts";

const tempDirs: string[] = [];
const servers: FixtureServer[] = [];

afterEach(async () => {
    await Promise.all(
        tempDirs.splice(0).map((dir) => fsp.rm(dir, { recursive: true, force: true })),
    );
    await Promise.all(servers.splice(0).map((server) => server.close()));
});

async function tempDir() {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "kiodl-"));
    tempDirs.push(dir);
    return dir;
}

async function start(options?: { password?: string }) {
    const server = await startFixtureServer(options);
    servers.push(server);
    return server;
}

describe("collection load against fixture HTTP", () => {
    it("loads collection/get 200 token plus directory/get files", async () => {
        const server = await start();
        const loaded = await loadCollection({
            url: FIXTURE_SHARE_URL,
            apiBaseUrl: server.baseUrl,
        });

        expect(loaded.shareId).toBe(FIXTURE_SHARE_ID);
        expect(loaded.name).toBe(FIXTURE_COLLECTION_NAME);
        expect(loaded.cat).toBe(FIXTURE_CAT);
        expect(loaded.segmentSize).toBe(FIXTURE_SEGMENT_SIZE);
        expect(loaded.passwordProtected).toBe(false);
        expect(loaded.files.map((file) => file.path).sort()).toEqual(
            [CDN_FILE_NAME, EDGE_FILE_PATH].sort(),
        );
        expect(loaded.files.find((file) => file.path === CDN_FILE_NAME)?.size).toBe(
            CDN_FILE_BODY.length,
        );
        expect(loaded.files.find((file) => file.path === EDGE_FILE_PATH)?.size).toBe(
            EDGE_FILE_BODY.length,
        );
    });

    it("fails with the password-required sentinel when no password is given", async () => {
        const server = await start({ password: FIXTURE_PASSWORD });
        await expect(
            loadCollection({
                url: FIXTURE_SHARE_URL,
                apiBaseUrl: server.baseUrl,
            }),
        ).rejects.toThrow(COLLECTION_PASSWORD_REQUIRED_ERROR);
    });

    it("fails with the invalid-password sentinel when the password is wrong", async () => {
        const server = await start({ password: FIXTURE_PASSWORD });
        await expect(
            loadCollection({
                url: FIXTURE_SHARE_URL,
                password: "wrong",
                apiBaseUrl: server.baseUrl,
            }),
        ).rejects.toThrow(COLLECTION_INVALID_PASSWORD_ERROR);
    });

    it("unlocks a password-protected collection and proceeds to load", async () => {
        const server = await start({ password: FIXTURE_PASSWORD });
        const loaded = await loadCollection({
            url: FIXTURE_SHARE_URL,
            password: FIXTURE_PASSWORD,
            apiBaseUrl: server.baseUrl,
        });
        expect(loaded.passwordProtected).toBe(true);
        expect(loaded.files).toHaveLength(2);
    });
});

describe("file/gets and segment write", () => {
    it("writes exact CDN and edge fixture bytes, sending Kiosk-SAT on edge", async () => {
        const server = await start();
        const dest = await tempDir();
        const result = await download({
            url: FIXTURE_SHARE_URL,
            dest,
            apiBaseUrl: server.baseUrl,
        });

        expect(result.written).toHaveLength(2);
        const hello = await fsp.readFile(path.join(dest, CDN_FILE_NAME));
        const edge = await fsp.readFile(path.join(dest, ...EDGE_FILE_PATH.split("/")));
        expect(hello.equals(CDN_FILE_BODY)).toBe(true);
        expect(edge.equals(EDGE_FILE_BODY)).toBe(true);
        expect(hello.length).toBeGreaterThan(0);
        expect(edge.length).toBeGreaterThan(0);
    });

    it("returns file/gets segment descriptors from the fixture CBOR", async () => {
        const server = await start();
        const client = new KioApiClient({ apiBaseUrl: server.baseUrl });
        const loaded = await client.loadCollection({ url: FIXTURE_SHARE_URL });
        const cdnFile = loaded.files.find((file) => file.path === CDN_FILE_NAME);
        const edgeFile = loaded.files.find((file) => file.path === EDGE_FILE_PATH);
        expect(cdnFile).toBeDefined();
        expect(edgeFile).toBeDefined();

        const cdnSegments = await client.getSegments(cdnFile!.id, loaded.cat);
        expect(cdnSegments).toHaveLength(1);
        expect(cdnSegments[0]?.type).toBe("cdn");
        expect(cdnSegments[0]?.data.get("url")).toBe(`${server.baseUrl}/cdn/hello`);

        const edgeSegments = await client.getSegments(edgeFile!.id, loaded.cat);
        expect(edgeSegments.length).toBeGreaterThan(1);
        expect(edgeSegments.every((segment) => segment.type === "edge")).toBe(true);
        expect(String(edgeSegments[0]?.data.get("token"))).toMatch(new RegExp(`^${EDGE_SAT}:`));
        expect(edgeSegments[0]?.data.get("url")).toBe(server.baseUrl);
    });

    it("honors --select by downloading only the matching file", async () => {
        const server = await start();
        const dest = await tempDir();
        const result = await download({
            url: FIXTURE_SHARE_URL,
            dest,
            select: [EDGE_FILE_PATH],
            apiBaseUrl: server.baseUrl,
        });
        expect(result.written.map((file) => file.path)).toEqual([EDGE_FILE_PATH]);
        await expect(fsp.readFile(path.join(dest, CDN_FILE_NAME))).rejects.toMatchObject({
            code: "ENOENT",
        });
        expect(await fsp.readFile(path.join(dest, ...EDGE_FILE_PATH.split("/")))).toEqual(
            EDGE_FILE_BODY,
        );
    });

    it("rejects an invalid requestPoolSize before touching the network", async () => {
        await expect(
            download({
                url: FIXTURE_SHARE_URL,
                dest: await tempDir(),
                requestPoolSize: 0,
            }),
        ).rejects.toThrow("Invalid request pool size: 0.");
    });

    it("caps concurrent segment fetches at requestPoolSize", async () => {
        const server = await start();
        const dest = await tempDir();
        const inner = createDefaultFetch();
        const maxByPool = new Map<number, number>();

        for (const requestPoolSize of [1, 2]) {
            let current = 0;
            let max = 0;
            await download({
                url: FIXTURE_SHARE_URL,
                dest: path.join(dest, String(requestPoolSize)),
                select: [EDGE_FILE_PATH],
                apiBaseUrl: server.baseUrl,
                requestPoolSize,
                fetch: async (url, init) => {
                    if (url.includes("/edge/")) {
                        current += 1;
                        max = Math.max(max, current);
                        await delay(50);
                        try {
                            return await inner(url, init);
                        } finally {
                            current -= 1;
                        }
                    }
                    return inner(url, init);
                },
            });
            maxByPool.set(requestPoolSize, max);
        }

        expect(maxByPool.get(1)).toBe(1);
        expect(maxByPool.get(2)).toBe(2);
    });

    it("reports monotonic progress, speed fields, and pool usage", async () => {
        const server = await start();
        const dest = await tempDir();
        const snapshots: DownloadProgress[] = [];
        const result = await download({
            url: FIXTURE_SHARE_URL,
            dest,
            apiBaseUrl: server.baseUrl,
            requestPoolSize: 2,
            onProgress: (progress) => {
                snapshots.push({ ...progress });
            },
        });

        const total = result.written.reduce((sum, file) => sum + file.bytes, 0);
        expect(snapshots.length).toBeGreaterThan(1);
        expect(snapshots[0]?.bytesReceived).toBe(0);
        expect(snapshots.at(-1)?.bytesReceived).toBe(total);
        expect(snapshots.at(-1)?.bytesTotal).toBe(total);
        expect(snapshots.at(-1)?.ratio).toBe(1);
        expect(snapshots.every((progress) => progress.poolSize === 2)).toBe(true);
        expect(
            snapshots.every(
                (progress) => progress.poolInUse >= 0 && progress.poolInUse <= progress.poolSize,
            ),
        ).toBe(true);
        const received = snapshots.map((progress) => progress.bytesReceived);
        expect(received).toEqual([...received].sort((left, right) => left - right));
    });

    it("retries a terminated ECONNRESET and still writes the fixture bytes", async () => {
        const server = await start();
        const dest = await tempDir();
        const inner = createDefaultFetch();
        let remainingFails = 2;
        const result = await download({
            url: FIXTURE_SHARE_URL,
            dest,
            apiBaseUrl: server.baseUrl,
            retryDelayMs: 0,
            fetch: async (url, init) => {
                if ((url.includes("/edge/") || url.includes("/cdn/")) && remainingFails > 0) {
                    remainingFails -= 1;
                    throw Object.assign(new TypeError("terminated"), {
                        cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }),
                    });
                }
                return inner(url, init);
            },
        });

        expect(remainingFails).toBe(0);
        expect(await fsp.readFile(path.join(dest, CDN_FILE_NAME))).toEqual(CDN_FILE_BODY);
        expect(await fsp.readFile(path.join(dest, ...EDGE_FILE_PATH.split("/")))).toEqual(
            EDGE_FILE_BODY,
        );
        expect(result.written).toHaveLength(2);
    });

    it("gives up after segmentRetries are exhausted", async () => {
        const server = await start();
        const dest = await tempDir();
        await expect(
            download({
                url: FIXTURE_SHARE_URL,
                dest,
                select: [CDN_FILE_NAME],
                apiBaseUrl: server.baseUrl,
                segmentRetries: 2,
                retryDelayMs: 0,
                fetch: async (url, init) => {
                    if (url.includes("/cdn/")) {
                        throw Object.assign(new TypeError("terminated"), {
                            cause: Object.assign(new Error("read ECONNRESET"), {
                                code: "ECONNRESET",
                            }),
                        });
                    }
                    return createDefaultFetch()(url, init);
                },
            }),
        ).rejects.toThrow(/ECONNRESET|terminated/);
    });
});

function delay(ms: number) {
    return new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
    });
}
