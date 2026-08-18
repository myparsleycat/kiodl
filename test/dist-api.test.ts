import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { download } from "../dist/index.js";
import {
    CDN_FILE_BODY,
    CDN_FILE_NAME,
    EDGE_FILE_BODY,
    EDGE_FILE_PATH,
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

describe("built package export", () => {
    it("downloads fixture bytes through dist/index.js", async () => {
        const server = await startFixtureServer();
        servers.push(server);
        const dest = await fsp.mkdtemp(path.join(os.tmpdir(), "kiodl-dist-"));
        tempDirs.push(dest);

        const result = await download({
            url: FIXTURE_SHARE_URL,
            dest,
            apiBaseUrl: server.baseUrl,
        });

        expect(
            result.written.map((file) => file.bytes).reduce((sum, bytes) => sum + bytes, 0),
        ).toBe(CDN_FILE_BODY.length + EDGE_FILE_BODY.length);
        expect(await fsp.readFile(path.join(dest, CDN_FILE_NAME))).toEqual(CDN_FILE_BODY);
        expect(await fsp.readFile(path.join(dest, ...EDGE_FILE_PATH.split("/")))).toEqual(
            EDGE_FILE_BODY,
        );
    });
});
