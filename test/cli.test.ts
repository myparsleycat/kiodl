import { describe, expect, it } from "vitest";

import { createProgressRenderer, formatProgressLine, parseArgs } from "../src/cli.ts";

describe("cli args", () => {
    it("parses url, dest, password, select, and api-base", () => {
        expect(
            parseArgs([
                "https://kio.ac/c/aaaaaaaaaaaaaaaaaaaaaa",
                "out",
                "--password",
                "secret",
                "--select",
                "hello.txt",
                "--select",
                "nested/edge.bin",
                "--api-base",
                "http://127.0.0.1:9",
            ]),
        ).toEqual({
            url: "https://kio.ac/c/aaaaaaaaaaaaaaaaaaaaaa",
            dest: "out",
            password: "secret",
            select: ["hello.txt", "nested/edge.bin"],
            apiBaseUrl: "http://127.0.0.1:9",
            requestPoolSize: 8,
        });
    });

    it("parses --request-pool and defaults to 8", () => {
        expect(
            parseArgs(["https://kio.ac/c/aaaaaaaaaaaaaaaaaaaaaa", "out", "--request-pool", "16"]),
        ).toMatchObject({ requestPoolSize: 16 });
        expect(parseArgs(["https://kio.ac/c/aaaaaaaaaaaaaaaaaaaaaa", "out"])).toMatchObject({
            requestPoolSize: 8,
        });
    });

    it("rejects an invalid --request-pool value", () => {
        expect(
            parseArgs(["https://kio.ac/c/aaaaaaaaaaaaaaaaaaaaaa", "out", "--request-pool"]),
        ).toEqual({ error: "--request-pool requires a value." });
        expect(
            parseArgs(["https://kio.ac/c/aaaaaaaaaaaaaaaaaaaaaa", "out", "--request-pool", "0"]),
        ).toEqual({ error: "--request-pool must be an integer >= 1." });
        expect(
            parseArgs(["https://kio.ac/c/aaaaaaaaaaaaaaaaaaaaaa", "out", "--request-pool", "abc"]),
        ).toEqual({ error: "--request-pool must be an integer >= 1." });
    });

    it("requires url and defaults dest to the current directory", () => {
        expect(parseArgs([])).toEqual({ error: "url is required." });
        expect(parseArgs(["https://kio.ac/c/aaaaaaaaaaaaaaaaaaaaaa"])).toMatchObject({
            url: "https://kio.ac/c/aaaaaaaaaaaaaaaaaaaaaa",
            dest: ".",
        });
    });

    it("rejects a flag used as another option's value", () => {
        expect(
            parseArgs(["https://kio.ac/c/aaaaaaaaaaaaaaaaaaaaaa", "out", "--password", "--select"]),
        ).toEqual({ error: "--password requires a value." });
    });

    it("formats progress with percent, size, speed, and pool usage", () => {
        expect(
            formatProgressLine({
                bytesReceived: 12.3 * 1024 * 1024,
                bytesTotal: 28.8 * 1024 * 1024,
                ratio: 12.3 / 28.8,
                bytesPerSecond: 3.1 * 1024 * 1024,
                poolInUse: 6,
                poolSize: 8,
            }),
        ).toBe("42.7%  12.3 MB/28.8 MB  3.1 MB/s  pool 6/8");
    });

    it("rewrites a TTY progress line and clears it", () => {
        const chunks: string[] = [];
        let t = 0;
        const renderer = createProgressRenderer({
            isTTY: true,
            write: (text) => {
                chunks.push(text);
            },
            now: () => {
                t += 200;
                return t;
            },
        });
        renderer.update({
            bytesReceived: 10,
            bytesTotal: 100,
            ratio: 0.1,
            bytesPerSecond: 1024,
            poolInUse: 2,
            poolSize: 8,
        });
        renderer.clear();
        expect(chunks[0]).toMatch(/^\r10\.0%  10 B\/100 B  1\.0 KB\/s  pool 2\/8/);
        expect(chunks.at(-1)).toMatch(/^\r +\r$/);
    });

    it("does not write live progress when stderr is not a TTY", () => {
        const chunks: string[] = [];
        const renderer = createProgressRenderer({
            isTTY: false,
            write: (text) => {
                chunks.push(text);
            },
        });
        renderer.update({
            bytesReceived: 10,
            bytesTotal: 100,
            ratio: 0.1,
            bytesPerSecond: 0,
            poolInUse: 1,
            poolSize: 8,
        });
        expect(chunks).toEqual([]);
    });
});
