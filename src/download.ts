import fsp from "node:fs/promises";
import path from "node:path";

import type {
    DownloadOptions,
    DownloadProgress,
    DownloadResult,
    DownloadedFile,
    KioskFetch,
    KioskFile,
    LoadedKioskCollection,
    SegmentDescriptor,
} from "./types.ts";

import { KioApiClient } from "./client.ts";
import { isAbortError } from "./errors.ts";
import {
    DEFAULT_NETWORK_RETRIES,
    DEFAULT_RETRY_DELAY_MS,
    resolveClientOptions,
    sleep,
} from "./http.ts";
import { ProgressTracker } from "./progress.ts";
import { DEFAULT_REQUEST_POOL_SIZE, RequestPool } from "./request-pool.ts";
import { streamSegmentBytes } from "./stream.ts";

const WRITE_BATCH_BYTES = 2 * 1024 * 1024;

export async function loadCollection(
    options: Omit<DownloadOptions, "dest" | "select">,
): Promise<LoadedKioskCollection> {
    const client = new KioApiClient(resolveClientOptions(options));
    return client.loadCollection({
        url: options.url,
        password: options.password,
        signal: options.signal,
    });
}

export async function download(options: DownloadOptions): Promise<DownloadResult> {
    const pool = new RequestPool(options.requestPoolSize ?? DEFAULT_REQUEST_POOL_SIZE);
    const dest = path.resolve(options.dest ?? ".");
    await fsp.mkdir(dest, { recursive: true });

    const client = new KioApiClient(resolveClientOptions(options));
    const collection = await client.loadCollection({
        url: options.url,
        password: options.password,
        signal: options.signal,
    });

    const selected = selectFiles(collection.files, options.select);
    if (selected.length === 0) {
        throw new Error("No files selected.");
    }

    const tracker = new ProgressTracker(selected.reduce((sum, file) => sum + file.size, 0));
    const jobAbort = new AbortController();
    const signal = options.signal
        ? AbortSignal.any([options.signal, jobAbort.signal])
        : jobAbort.signal;

    let failure: unknown;
    const abortJob = (error: unknown) => {
        if (failure === undefined || (isAbortError(failure) && !isAbortError(error))) {
            failure = error;
        }
        if (!jobAbort.signal.aborted) {
            jobAbort.abort();
        }
    };

    options.onProgress?.(tracker.snapshot(pool));

    let written: DownloadedFile[];
    try {
        written = await Promise.all(
            selected.map(async (file) => {
                try {
                    return await downloadOneFile({
                        dest,
                        file,
                        cat: collection.cat,
                        segmentSize: collection.segmentSize,
                        client,
                        signal,
                        pool,
                        tracker,
                        onProgress: options.onProgress,
                        segmentRetries: options.segmentRetries ?? DEFAULT_NETWORK_RETRIES,
                        retryDelayMs: options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS,
                    });
                } catch (error) {
                    abortJob(error);
                    throw error;
                }
            }),
        );
    } catch (error) {
        throw failure ?? error;
    }

    options.onProgress?.(tracker.snapshot(pool));

    return {
        collection: {
            shareId: collection.shareId,
            name: collection.name,
            expires: collection.expires,
            segmentSize: collection.segmentSize,
            passwordProtected: collection.passwordProtected,
            files: collection.files,
            tree: collection.tree,
        },
        written,
    };
}

export function selectFiles(files: KioskFile[], select?: string[]) {
    if (!select || select.length === 0) {
        return files;
    }

    const wanted = select.map(normalizeRelPath).filter(Boolean);
    return files.filter((file) => {
        const filePath = normalizeRelPath(file.path);
        return wanted.some((entry) => filePath === entry || filePath.startsWith(`${entry}/`));
    });
}

function chunkSpans(fileSize: number, segmentSize: number) {
    if (!Number.isSafeInteger(segmentSize) || segmentSize < 1) {
        throw new Error(`Invalid collection segment size: ${segmentSize}.`);
    }
    if (!Number.isFinite(fileSize) || fileSize <= 0) {
        return [];
    }

    const spans: { index: number; offset: number; size: number }[] = [];
    const count = Math.ceil(fileSize / segmentSize);
    for (let index = 0; index < count; index += 1) {
        const offset = index * segmentSize;
        spans.push({
            index,
            offset,
            size: Math.min(segmentSize, fileSize - offset),
        });
    }
    return spans;
}

function normalizeRelPath(value: string) {
    return value.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
}

function resolveDestPath(destDir: string, relativePath: string) {
    const parts = normalizeRelPath(relativePath)
        .split("/")
        .filter((part) => part && part !== ".");
    if (parts.length === 0 || parts.includes("..")) {
        throw new Error(`Unsafe path: ${relativePath}`);
    }

    const root = path.resolve(destDir);
    const resolved = path.resolve(root, ...parts);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
        throw new Error(`Unsafe path: ${relativePath}`);
    }
    return resolved;
}

async function downloadOneFile(input: {
    dest: string;
    file: KioskFile;
    cat: string;
    segmentSize: number;
    client: KioApiClient;
    signal: AbortSignal;
    pool: RequestPool;
    tracker: ProgressTracker;
    onProgress?: (progress: DownloadProgress) => void;
    segmentRetries: number;
    retryDelayMs: number;
}) {
    input.signal.throwIfAborted();
    const destPath = resolveDestPath(input.dest, input.file.path);
    await fsp.mkdir(path.dirname(destPath), { recursive: true });

    if (input.file.size === 0) {
        await fsp.writeFile(destPath, "");
        return { path: input.file.path, destPath, bytes: 0 };
    }

    const segments = await input.client.getSegments(input.file.id, input.cat, input.signal);
    const bytes = await writeFileFromSegments({
        destPath,
        file: input.file,
        segments,
        segmentSize: input.segmentSize,
        fetchImpl: input.client.fetch,
        signal: input.signal,
        pool: input.pool,
        tracker: input.tracker,
        segmentRetries: input.segmentRetries,
        retryDelayMs: input.retryDelayMs,
        onProgress: input.onProgress,
    });
    return { path: input.file.path, destPath, bytes };
}

async function writeFileFromSegments(input: {
    destPath: string;
    file: KioskFile;
    segments: SegmentDescriptor[];
    segmentSize: number;
    fetchImpl: KioskFetch;
    signal: AbortSignal;
    pool: RequestPool;
    tracker: ProgressTracker;
    segmentRetries: number;
    retryDelayMs: number;
    onProgress?: (progress: DownloadProgress) => void;
}) {
    const spans = chunkSpans(input.file.size, input.segmentSize);
    if (spans.length === 0) {
        await fsp.writeFile(input.destPath, "");
        return 0;
    }
    if (input.segments.length < spans.length) {
        throw new Error(
            `file/gets returned ${input.segments.length} segments, expected ${spans.length} for ${input.file.path}.`,
        );
    }

    const fileAbort = new AbortController();
    const combined = AbortSignal.any([input.signal, fileAbort.signal]);
    const writeLock = createWriteLock();
    const partPath = `${input.destPath}.part`;
    const handle = await fsp.open(partPath, "w+");

    try {
        await handle.truncate(input.file.size);
        const tasks = spans.map((span) =>
            writeSpanWithRetry({
                file: input.file,
                span,
                segment: input.segments[span.index],
                fetchImpl: input.fetchImpl,
                signal: combined,
                pool: input.pool,
                tracker: input.tracker,
                onProgress: input.onProgress,
                writeLock,
                handle,
                segmentRetries: input.segmentRetries,
                retryDelayMs: input.retryDelayMs,
            }),
        );

        try {
            await Promise.all(tasks);
        } catch (error) {
            fileAbort.abort();
            await Promise.allSettled(tasks);
            throw error;
        }

        await handle.close();
    } catch (error) {
        await handle.close().catch(() => undefined);
        await fsp.unlink(partPath).catch(() => undefined);
        throw error;
    }

    await fsp.rename(partPath, input.destPath);
    return input.file.size;
}

async function writeSpanWithRetry(input: {
    file: KioskFile;
    span: { index: number; offset: number; size: number };
    segment: SegmentDescriptor | undefined;
    fetchImpl: KioskFetch;
    signal: AbortSignal;
    pool: RequestPool;
    tracker: ProgressTracker;
    onProgress?: (progress: DownloadProgress) => void;
    writeLock: <T>(task: () => Promise<T>) => Promise<T>;
    handle: Awaited<ReturnType<typeof fsp.open>>;
    segmentRetries: number;
    retryDelayMs: number;
}) {
    const segment = input.segment;
    if (!segment) {
        throw new Error(`Missing segment ${input.span.index} for ${input.file.path}.`);
    }

    let committed = 0;
    let attempt = 0;
    while (true) {
        input.signal.throwIfAborted();
        try {
            committed = await input.pool.run(
                () => writeSpanAttempt({ ...input, segment }, committed),
                input.signal,
            );
            return;
        } catch (error) {
            if (isAbortError(error) || attempt >= input.segmentRetries) {
                throw error;
            }
            attempt += 1;
            await sleep(input.retryDelayMs * 2 ** (attempt - 1), input.signal);
        }
    }
}

async function writeSpanAttempt(
    input: {
        span: { index: number; offset: number; size: number };
        segment: SegmentDescriptor;
        fetchImpl: KioskFetch;
        signal: AbortSignal;
        pool: RequestPool;
        tracker: ProgressTracker;
        onProgress?: (progress: DownloadProgress) => void;
        writeLock: <T>(task: () => Promise<T>) => Promise<T>;
        handle: Awaited<ReturnType<typeof fsp.open>>;
    },
    resumeFrom: number,
) {
    let writeOffset = input.span.offset + resumeFrom;
    let received = resumeFrom;
    const pending: Uint8Array[] = [];
    let pendingBytes = 0;

    const flush = async (force: boolean) => {
        while (pendingBytes > 0 && (force || pendingBytes >= WRITE_BATCH_BYTES)) {
            const take = force ? pendingBytes : WRITE_BATCH_BYTES;
            const batch = takePendingBytes(pending, take);
            pendingBytes -= batch.length;
            const offset = writeOffset;
            writeOffset += batch.length;
            await input.writeLock(() => input.handle.write(batch, 0, batch.length, offset));
        }
    };

    try {
        for await (const piece of streamSegmentBytes(
            input.fetchImpl,
            input.segment,
            resumeFrom,
            input.span.size,
            input.signal,
        )) {
            pending.push(piece.slice());
            pendingBytes += piece.length;
            received += piece.length;
            input.tracker.add(piece.length);
            input.onProgress?.(input.tracker.snapshot(input.pool));
            if (pendingBytes >= WRITE_BATCH_BYTES) {
                await flush(false);
            }
        }
        await flush(true);
        if (received !== input.span.size) {
            throw new Error(
                `Segment ${input.span.index} returned ${received}B, expected ${input.span.size}B.`,
            );
        }
        return received;
    } catch (error) {
        if (pendingBytes > 0) {
            input.tracker.add(-pendingBytes);
        }
        throw error;
    }
}

function takePendingBytes(chunks: Uint8Array[], size: number) {
    if (chunks.length === 1 && chunks[0]!.length === size) {
        return chunks.shift()!;
    }

    const out = new Uint8Array(size);
    let offset = 0;
    while (offset < size) {
        const chunk = chunks[0];
        if (!chunk) {
            break;
        }
        const copy = Math.min(chunk.length, size - offset);
        out.set(chunk.subarray(0, copy), offset);
        offset += copy;
        if (copy === chunk.length) {
            chunks.shift();
        } else {
            chunks[0] = chunk.subarray(copy);
        }
    }
    return out.subarray(0, offset);
}

function createWriteLock() {
    let tail = Promise.resolve();
    return function lock<T>(task: () => Promise<T>) {
        const run = tail.then(task, task);
        tail = run.then(
            () => undefined,
            () => undefined,
        );
        return run;
    };
}
