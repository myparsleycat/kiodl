import { describe, expect, it } from "vitest";

import { streamSegmentBytes } from "../src/stream.ts";

describe("streamSegmentBytes resume", () => {
    it("sends Range and does not skip a 206 body", async () => {
        let range: string | undefined;
        const pieces: Uint8Array[] = [];
        for await (const piece of streamSegmentBytes(
            async (_url, init) => {
                range = init?.headers?.Range;
                return {
                    status: 206,
                    arrayBuffer: async () => new Uint8Array([9, 10]).buffer,
                    body: new ReadableStream({
                        start(controller) {
                            controller.enqueue(new Uint8Array([9, 10]));
                            controller.close();
                        },
                    }),
                };
            },
            { type: "cdn", data: new Map([["url", "http://127.0.0.1/cdn"]]) },
            8,
            10,
        )) {
            pieces.push(piece);
        }

        expect(range).toBe("bytes=8-9");
        expect(Buffer.concat(pieces)).toEqual(Buffer.from([9, 10]));
    });
});
