import { spawn } from "node:child_process";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import {
    CDN_FILE_BODY,
    CDN_FILE_NAME,
    EDGE_FILE_BODY,
    EDGE_FILE_PATH,
    FIXTURE_SHARE_URL,
    startFixtureServer,
    type FixtureServer,
} from "./fixture-server.ts";

const packageRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const cliEntry = path.join(packageRoot, "dist", "cli.js");

const tempDirs: string[] = [];
const servers: FixtureServer[] = [];

afterEach(async () => {
    await Promise.all(
        tempDirs.splice(0).map((dir) => fsp.rm(dir, { recursive: true, force: true })),
    );
    await Promise.all(servers.splice(0).map((server) => server.close()));
});

async function runCli(args: string[], entry = cliEntry) {
    return new Promise<{ code: number | null; stdout: string; stderr: string }>(
        (resolve, reject) => {
            const child = spawn(process.execPath, [entry, ...args], {
                cwd: packageRoot,
                env: { ...process.env },
            });
            let stdout = "";
            let stderr = "";
            child.stdout.on("data", (chunk) => {
                stdout += String(chunk);
            });
            child.stderr.on("data", (chunk) => {
                stderr += String(chunk);
            });
            child.on("error", reject);
            child.on("close", (code) => resolve({ code, stdout, stderr }));
        },
    );
}

describe("shipped CLI entry", () => {
    it("prints usage when invoked through a symlink", async () => {
        await fsp.access(cliEntry);
        const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "kiodl-bin-"));
        tempDirs.push(dir);
        const link = path.join(dir, "kiodl");
        await fsp.symlink(cliEntry, link);

        const result = await runCli(["--help"], link);

        expect(result.code, result.stderr).toBe(0);
        expect(result.stderr).toContain("Usage: kiodl");
    });

    it("writes the same fixture bytes on two consecutive runs", async () => {
        await fsp.access(cliEntry);
        const server = await startFixtureServer();
        servers.push(server);

        const dest1 = await fsp.mkdtemp(path.join(os.tmpdir(), "kiodl-cli-1-"));
        const dest2 = await fsp.mkdtemp(path.join(os.tmpdir(), "kiodl-cli-2-"));
        tempDirs.push(dest1, dest2);

        const first = await runCli([FIXTURE_SHARE_URL, dest1, "--api-base", server.baseUrl]);
        const second = await runCli([FIXTURE_SHARE_URL, dest2, "--api-base", server.baseUrl]);

        expect(first.code, first.stderr).toBe(0);
        expect(second.code, second.stderr).toBe(0);

        const hello1 = await fsp.readFile(path.join(dest1, CDN_FILE_NAME));
        const hello2 = await fsp.readFile(path.join(dest2, CDN_FILE_NAME));
        const edge1 = await fsp.readFile(path.join(dest1, ...EDGE_FILE_PATH.split("/")));
        const edge2 = await fsp.readFile(path.join(dest2, ...EDGE_FILE_PATH.split("/")));

        expect(hello1.equals(CDN_FILE_BODY)).toBe(true);
        expect(hello2.equals(hello1)).toBe(true);
        expect(edge1.equals(EDGE_FILE_BODY)).toBe(true);
        expect(edge2.equals(edge1)).toBe(true);
        expect(hello1.length).toBeGreaterThan(0);
        expect(edge1.length).toBeGreaterThan(0);
        expect(first.stdout).toContain(`downloaded ${CDN_FILE_NAME}`);
        expect(second.stdout).toContain(`downloaded ${EDGE_FILE_PATH}`);
    });
});
