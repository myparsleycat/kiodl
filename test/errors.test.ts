import { describe, expect, it } from "vitest";

import { formatError, isRetryableNetworkError } from "../src/errors.ts";

describe("formatError", () => {
    it("returns a plain error message", () => {
        expect(formatError(new Error("boom"))).toBe("boom");
    });

    it("unwraps a fetch failed TypeError cause", () => {
        const cause = Object.assign(new Error("connect ETIMEDOUT 192.0.2.1:443"), {
            code: "ETIMEDOUT",
        });
        expect(formatError(new TypeError("fetch failed", { cause }))).toBe(
            "fetch failed: connect ETIMEDOUT 192.0.2.1:443",
        );
    });

    it("unwraps an AggregateError of connection attempts", () => {
        const failed = new TypeError("fetch failed", {
            cause: new AggregateError(
                [
                    Object.assign(new Error("connect ENETUNREACH 2001:db8::1:443"), {
                        code: "ENETUNREACH",
                    }),
                    Object.assign(new Error("connect ETIMEDOUT 192.0.2.1:443"), {
                        code: "ETIMEDOUT",
                    }),
                ],
                "",
            ),
        });
        expect(formatError(failed)).toContain("ENETUNREACH");
        expect(formatError(failed)).toContain("ETIMEDOUT");
        expect(formatError(failed)).toContain("fetch failed");
    });

    it("does not loop on a cyclic cause", () => {
        const error = new Error("outer");
        error.cause = error;
        expect(formatError(error)).toBe("outer");
    });

    it("stringifies a non-error value", () => {
        expect(formatError("nope")).toBe("nope");
    });
});

describe("isRetryableNetworkError", () => {
    it("treats terminated ECONNRESET as retryable", () => {
        const error = new TypeError("terminated", {
            cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }),
        });
        expect(isRetryableNetworkError(error)).toBe(true);
        expect(
            isRetryableNetworkError(new Error("terminated: read ECONNRESET", { cause: error })),
        ).toBe(true);
    });

    it("does not retry abort or logical errors", () => {
        expect(isRetryableNetworkError(new DOMException("aborted", "AbortError"))).toBe(false);
        expect(isRetryableNetworkError(new Error("Segment HTTP 403"))).toBe(false);
    });
});
