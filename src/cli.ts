#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { DownloadProgress } from "./types.ts";

import { download } from "./download.ts";
import { formatError } from "./errors.ts";
import { DEFAULT_REQUEST_POOL_SIZE } from "./request-pool.ts";

type CliOptions = {
    url: string;
    dest: string;
    password?: string;
    select: string[];
    apiBaseUrl?: string;
    requestPoolSize: number;
};

function printUsage() {
    process.stderr
        .write(`Usage: kiodl <url> [dest] [--password <password>] [--select <path>] [--api-base <url>] [--request-pool <n>]

Download a kio.ac share to a destination directory (defaults to the current directory).

Options:
  -p, --password <password>  Collection password
  -s, --select <path>        File or folder path to download (repeatable)
      --api-base <url>       Override https://api.kio.ac (also KIODL_API_BASE_URL)
      --request-pool <n>     Parallel segment request pool size (default ${DEFAULT_REQUEST_POOL_SIZE})
`);
}

export function parseArgs(argv: string[]): CliOptions | { help: true } | { error: string } {
    if (argv.includes("-h") || argv.includes("--help")) {
        return { help: true };
    }

    const select: string[] = [];
    let password: string | undefined;
    let apiBaseUrl: string | undefined;
    let requestPoolSize = DEFAULT_REQUEST_POOL_SIZE;
    const positional: string[] = [];

    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index];
        if (arg === "--password" || arg === "-p") {
            const taken = takeValue(argv, index, arg);
            if ("error" in taken) {
                return taken;
            }
            password = taken.value;
            index += 1;
            continue;
        }
        if (arg === "--select" || arg === "-s") {
            const taken = takeValue(argv, index, arg);
            if ("error" in taken) {
                return taken;
            }
            select.push(taken.value);
            index += 1;
            continue;
        }
        if (arg === "--api-base") {
            const taken = takeValue(argv, index, arg);
            if ("error" in taken) {
                return taken;
            }
            apiBaseUrl = taken.value;
            index += 1;
            continue;
        }
        if (arg === "--request-pool") {
            const taken = takeValue(argv, index, arg);
            if ("error" in taken) {
                return taken;
            }
            const parsed = Number(taken.value);
            if (!Number.isSafeInteger(parsed) || parsed < 1) {
                return { error: `${arg} must be an integer >= 1.` };
            }
            requestPoolSize = parsed;
            index += 1;
            continue;
        }
        if (arg?.startsWith("-")) {
            return { error: `Unknown option: ${arg}` };
        }
        if (arg) {
            positional.push(arg);
        }
    }

    if (positional.length < 1) {
        return { error: "url is required." };
    }

    return {
        url: positional[0]!,
        dest: positional[1] ?? ".",
        password,
        select,
        apiBaseUrl,
        requestPoolSize,
    };
}

function takeValue(
    argv: string[],
    index: number,
    name: string,
): { error: string } | { value: string } {
    const value = argv[index + 1];
    if (!value || value.startsWith("-")) {
        return { error: `${name} requires a value.` };
    }
    return { value };
}

export function formatBytes(bytes: number) {
    const value = Math.max(0, bytes);
    if (value < 1024) {
        return `${Math.round(value)} B`;
    }
    if (value < 1024 * 1024) {
        return `${(value / 1024).toFixed(1)} KB`;
    }
    if (value < 1024 * 1024 * 1024) {
        return `${(value / (1024 * 1024)).toFixed(1)} MB`;
    }
    return `${(value / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

export function formatProgressLine(progress: DownloadProgress) {
    const pct = (Math.min(1, Math.max(0, progress.ratio)) * 100).toFixed(1);
    return `${pct}%  ${formatBytes(progress.bytesReceived)}/${formatBytes(progress.bytesTotal)}  ${formatBytes(progress.bytesPerSecond)}/s  pool ${progress.poolInUse}/${progress.poolSize}`;
}

export function createProgressRenderer(options?: {
    isTTY?: boolean;
    write?: (text: string) => void;
    now?: () => number;
    intervalMs?: number;
}) {
    const isTTY = options?.isTTY ?? Boolean(process.stderr.isTTY);
    const write = options?.write ?? ((text: string) => process.stderr.write(text));
    const now = options?.now ?? Date.now;
    const intervalMs = options?.intervalMs ?? 100;

    if (!isTTY) {
        return {
            update(_progress: DownloadProgress) {},
            clear() {},
        };
    }

    let lastAt = 0;
    let lastLine = "";
    return {
        update(progress: DownloadProgress) {
            const t = now();
            if (t - lastAt < intervalMs && progress.ratio < 1) {
                return;
            }
            lastAt = t;
            const line = formatProgressLine(progress);
            write(`\r${line.padEnd(lastLine.length)}`);
            lastLine = line;
        },
        clear() {
            if (!lastLine) {
                return;
            }
            write(`\r${" ".repeat(lastLine.length)}\r`);
            lastLine = "";
        },
    };
}

export async function runCli(argv = process.argv.slice(2)) {
    const parsed = parseArgs(argv);
    if ("help" in parsed) {
        printUsage();
        return 0;
    }
    if ("error" in parsed) {
        process.stderr.write(`${parsed.error}\n\n`);
        printUsage();
        return 1;
    }

    const renderer = createProgressRenderer();
    try {
        const result = await download({
            url: parsed.url,
            dest: parsed.dest,
            password: parsed.password,
            select: parsed.select.length > 0 ? parsed.select : undefined,
            apiBaseUrl: parsed.apiBaseUrl,
            requestPoolSize: parsed.requestPoolSize,
            onProgress: (snapshot) => renderer.update(snapshot),
        });

        renderer.clear();
        for (const file of result.written) {
            process.stdout.write(`downloaded ${file.path} (${file.bytes} bytes)\n`);
        }
        return 0;
    } finally {
        renderer.clear();
    }
}

async function main() {
    try {
        process.exitCode = await runCli();
    } catch (error) {
        process.stderr.write(`${formatError(error)}\n`);
        process.exitCode = 1;
    }
}

function isMainModule() {
    const entry = process.argv[1];
    if (!entry) {
        return false;
    }
    try {
        return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(entry);
    } catch {
        return false;
    }
}

if (isMainModule()) {
    void main();
}
