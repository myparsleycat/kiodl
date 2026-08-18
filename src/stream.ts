import type { KioskFetch, SegmentDescriptor } from "./types.ts";

export function resolveSegmentRequest(segment: SegmentDescriptor) {
    const headers: Record<string, string> = {};
    let url: string;

    if (segment.type === "edge") {
        const baseUrl = segment.data.get("url");
        const token = segment.data.get("token");
        if (typeof baseUrl !== "string" || typeof token !== "string") {
            throw new Error("edge segment is missing url/token.");
        }
        url = `${baseUrl}/edge/v4/download`;
        headers["Kiosk-SAT"] = token;
    } else {
        const cdnUrl = segment.data.get("url");
        if (typeof cdnUrl !== "string") {
            throw new Error("cdn segment is missing url.");
        }
        url = cdnUrl;
    }

    return { url, headers };
}

export async function* streamSegmentBytes(
    fetchImpl: KioskFetch,
    segment: SegmentDescriptor,
    localStart: number,
    localEnd: number,
    signal?: AbortSignal,
): AsyncGenerator<Uint8Array> {
    const expected = localEnd - localStart;
    if (expected <= 0) {
        return;
    }

    const { url, headers } = resolveSegmentRequest(segment);
    if (localStart > 0) {
        headers.Range = `bytes=${localStart}-${localEnd - 1}`;
    }
    const response = await fetchImpl(url, {
        method: "GET",
        headers,
        signal,
    });

    if (response.status !== 200 && response.status !== 206) {
        throw new Error(`Segment HTTP ${response.status}`);
    }
    if (!response.body) {
        throw new Error("Segment response has no body.");
    }

    const reader = response.body.getReader();
    const skip = response.status === 200 ? localStart : 0;
    let skipped = 0;
    let yielded = 0;

    try {
        while (yielded < expected) {
            signal?.throwIfAborted();
            const { done, value } = await reader.read();
            if (done) {
                break;
            }
            if (!value || value.length === 0) {
                continue;
            }

            let slice: Uint8Array = value;
            if (skipped < skip) {
                const remainSkip = skip - skipped;
                if (slice.length <= remainSkip) {
                    skipped += slice.length;
                    continue;
                }
                slice = slice.subarray(remainSkip);
                skipped = skip;
            }

            const remaining = expected - yielded;
            if (slice.length > remaining) {
                slice = slice.subarray(0, remaining);
            }
            yielded += slice.length;
            yield slice;
        }
    } finally {
        await reader.cancel().catch(() => undefined);
    }

    signal?.throwIfAborted();
    if (yielded < expected) {
        throw new Error(`Segment returned ${yielded}B, expected ${expected}B.`);
    }
}
