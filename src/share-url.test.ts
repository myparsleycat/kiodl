import { describe, expect, it } from "vitest";

import {
    SHARE_HOST,
    SHARE_ID_LENGTH,
    buildShareUrl,
    parseShareUrl,
    shareIdToUuidBytes,
    tryExtractShareId,
    tryParseShareUrl,
    uuidBytesToShareId,
} from "./share-url.ts";

const SAMPLE_BYTES = Uint8Array.from([
    0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff,
]);

describe("share-id / uuid codec", () => {
    it("encodes all-zero bytes as 22 'a' characters and decodes back", () => {
        expect(uuidBytesToShareId(new Uint8Array(16))).toBe("aaaaaaaaaaaaaaaaaaaaaa");
        expect(shareIdToUuidBytes("aaaaaaaaaaaaaaaaaaaaaa")).toEqual(new Uint8Array(16));
    });

    it("maps the low bit of byte 0 onto the last character", () => {
        const bytes = new Uint8Array(16);
        bytes[0] = 0b0000_0001;
        expect(uuidBytesToShareId(bytes)).toBe("aaaaaaaaaaaaaaaaaaaaab");
        expect(shareIdToUuidBytes("aaaaaaaaaaaaaaaaaaaaab")).toEqual(bytes);
    });

    it("round-trips bytes → share-id → bytes for arbitrary inputs", () => {
        for (let seed = 0; seed < 256; seed += 1) {
            const bytes = new Uint8Array(16);
            for (let i = 0; i < 16; i += 1) {
                bytes[i] = (seed * 31 + i * 7) & 0xff;
            }
            const shareId = uuidBytesToShareId(bytes);
            expect(shareId).toHaveLength(SHARE_ID_LENGTH);
            expect(shareIdToUuidBytes(shareId)).toEqual(bytes);
        }
    });

    it("round-trips a realistic UUID-derived share id end-to-end", () => {
        const shareId = uuidBytesToShareId(SAMPLE_BYTES);
        expect(shareIdToUuidBytes(shareId)).toEqual(SAMPLE_BYTES);
        expect(uuidBytesToShareId(shareIdToUuidBytes(shareId))).toBe(shareId);
    });

    it("rejects share ids of the wrong length", () => {
        expect(() => shareIdToUuidBytes("short")).toThrow("Invalid share id length");
        expect(() => shareIdToUuidBytes("aaaaaaaaaaaaaaaaaaaaaaa")).toThrow(
            "Invalid share id length",
        );
    });

    it("rejects share ids with characters outside the alphabet", () => {
        expect(() => shareIdToUuidBytes("aaaaaaaaaaaaaaaaaaaaa!")).toThrow('Invalid character "!"');
    });
});

describe("kio.ac /c/<22-char-id> parse", () => {
    it("extracts the share id from a canonical kio.ac URL", () => {
        expect(tryExtractShareId("https://kio.ac/c/aaaaaaaaaaaaaaaaaaaaaa")).toBe(
            "aaaaaaaaaaaaaaaaaaaaaa",
        );
        expect(parseShareUrl("https://kio.ac/c/aaaaaaaaaaaaaaaaaaaaaa")).toBe(
            "aaaaaaaaaaaaaaaaaaaaaa",
        );
    });

    it("accepts the www subdomain and ignores trailing path or query", () => {
        expect(tryExtractShareId("https://www.kio.ac/c/bbbbbbbbbbbbbbbbbbbbbb/sub")).toBe(
            "bbbbbbbbbbbbbbbbbbbbbb",
        );
        expect(tryExtractShareId("https://kio.ac/c/cccccccccccccccccccccc?auto=1")).toBe(
            "cccccccccccccccccccccc",
        );
    });

    it("returns null for the wrong host, path, or length", () => {
        expect(tryExtractShareId("https://transfer.it/c/aaaaaaaaaaaaaaaaaaaaaa")).toBeNull();
        expect(tryExtractShareId("https://kio.ac/t/aaaaaaaaaaaaaaaaaaaaaa")).toBeNull();
        expect(tryExtractShareId("https://kio.ac/c/short")).toBeNull();
        expect(tryParseShareUrl("not a url")).toBeNull();
    });

    it("parses a valid URL after codec-validating the id", () => {
        const shareId = uuidBytesToShareId(SAMPLE_BYTES);
        expect(tryParseShareUrl(`https://kio.ac/c/${shareId}`)).toBe(shareId);
        expect(tryParseShareUrl("https://kio.ac/c/aaaaaaaaaaaaaaaaaaaaa%")).toBeNull();
    });

    it("builds the canonical share URL", () => {
        expect(buildShareUrl("aaaaaaaaaaaaaaaaaaaaaa")).toBe(
            `https://${SHARE_HOST}/c/aaaaaaaaaaaaaaaaaaaaaa`,
        );
    });
});
