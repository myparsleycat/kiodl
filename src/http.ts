import { Agent, fetch as undiciFetch } from "undici";

import type { KioskFetch, KioskRequestInit, KioskResponse } from "./types.ts";

import { formatError, isAbortError, isRetryableNetworkError } from "./errors.ts";

export const DEFAULT_NETWORK_RETRIES = 5;
export const DEFAULT_RETRY_DELAY_MS = 1000;

export const DEFAULT_API_BASE_URL = "https://api.kio.ac";
const DEFAULT_TIMEOUT_MS = 100_000;

// Undici Happy Eyeballs can stall on broken IPv6 or pick a slow AAAA path.
// kiosk-downloader pins payload/control sockets to IPv4 for the same reason.
const dispatcher = new Agent({
    connect: { family: 4 },
    connections: 64,
});

export function resolveApiBaseUrl(apiBaseUrl?: string) {
    return (apiBaseUrl ?? process.env.KIODL_API_BASE_URL ?? DEFAULT_API_BASE_URL).replace(
        /\/+$/,
        "",
    );
}

export function createDefaultFetch(): KioskFetch {
    return async (url, init) => {
        const headers = new Headers(init?.headers);
        if (!headers.has("user-agent")) {
            headers.set(
                "user-agent",
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36",
            );
        }

        const method = (init?.method ?? "GET").toUpperCase();
        const timeoutMs = method === "GET" ? undefined : DEFAULT_TIMEOUT_MS;
        const controller = timeoutMs === undefined ? undefined : new AbortController();
        const signal = combineSignals(init?.signal, controller?.signal);

        let timeoutId: ReturnType<typeof setTimeout> | undefined;
        if (controller && timeoutMs !== undefined) {
            timeoutId = setTimeout(() => controller.abort(), timeoutMs);
        }

        try {
            const response = await undiciFetch(url, {
                method,
                headers,
                body: init?.body,
                signal,
                dispatcher,
            });
            return toKioskResponse(response);
        } catch (error) {
            throw new Error(formatError(error), { cause: error });
        } finally {
            if (timeoutId !== undefined) {
                clearTimeout(timeoutId);
            }
        }
    };
}

function toKioskResponse(response: {
    status: number;
    arrayBuffer(): Promise<ArrayBuffer>;
    body: ReadableStream<Uint8Array> | null;
}): KioskResponse {
    return {
        status: response.status,
        arrayBuffer: () => response.arrayBuffer(),
        body: response.body,
    };
}

export function wrapFetch(fetchImpl: typeof fetch): KioskFetch {
    return async (url, init) => {
        const response = await fetchImpl(url, {
            method: init?.method ?? "GET",
            headers: init?.headers,
            body: init?.body,
            signal: init?.signal,
        });
        return toKioskResponse(response);
    };
}

function combineSignals(left?: AbortSignal, right?: AbortSignal) {
    if (!left) {
        return right;
    }
    if (!right) {
        return left;
    }
    return AbortSignal.any([left, right]);
}

export function sleep(ms: number, signal?: AbortSignal) {
    if (ms <= 0) {
        signal?.throwIfAborted();
        return Promise.resolve();
    }

    return new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
            reject(signal.reason ?? new DOMException("The operation was aborted", "AbortError"));
            return;
        }

        const timer = setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            clearTimeout(timer);
            reject(signal?.reason ?? new DOMException("The operation was aborted", "AbortError"));
        };
        signal?.addEventListener("abort", onAbort, { once: true });
    });
}

export async function retryOnNetworkError<T>(
    task: () => Promise<T>,
    options?: { retries?: number; delayMs?: number; signal?: AbortSignal },
) {
    const retries = options?.retries ?? DEFAULT_NETWORK_RETRIES;
    const delayMs = options?.delayMs ?? DEFAULT_RETRY_DELAY_MS;
    let attempt = 0;

    while (true) {
        options?.signal?.throwIfAborted();
        try {
            return await task();
        } catch (error) {
            if (isAbortError(error) || !isRetryableNetworkError(error) || attempt >= retries) {
                throw error;
            }
            attempt += 1;
            await sleep(delayMs * 2 ** (attempt - 1), options?.signal);
        }
    }
}

export function resolveClientOptions(options?: { apiBaseUrl?: string; fetch?: KioskFetch }) {
    return {
        apiBaseUrl: resolveApiBaseUrl(options?.apiBaseUrl),
        fetch: options?.fetch ?? createDefaultFetch(),
    };
}

export type { KioskFetch, KioskRequestInit, KioskResponse };
