export const COLLECTION_INVALID_PASSWORD_ERROR = "Invalid password.";
export const COLLECTION_PASSWORD_REQUIRED_ERROR = "Collection is password-protected.";

export function formatError(error: unknown): string {
    const parts: string[] = [];
    const seen = new Set<unknown>();

    const append = (text: string) => {
        const trimmed = text.trim();
        if (!trimmed || parts.some((part) => part.includes(trimmed))) {
            return;
        }
        parts.push(trimmed);
    };

    const walk = (value: unknown) => {
        if (value == null || seen.has(value)) {
            return;
        }
        seen.add(value);

        if (!(value instanceof Error)) {
            if (typeof value === "string") {
                append(value);
                return;
            }
            if (
                typeof value === "number" ||
                typeof value === "boolean" ||
                typeof value === "bigint"
            ) {
                append(String(value));
                return;
            }
            return;
        }

        const code = "code" in value && typeof value.code === "string" ? value.code : undefined;
        if (value.message) {
            append(value.message);
        } else if (code) {
            append(code);
        } else if (value.name && value.name !== "Error") {
            append(value.name);
        }

        if (code && value.message && !value.message.includes(code)) {
            append(code);
        }

        if ("errors" in value && Array.isArray(value.errors)) {
            for (const inner of value.errors) {
                walk(inner);
            }
        }
        walk(value.cause);
    };

    walk(error);
    return parts.length > 0 ? parts.join(": ") : "Unknown error";
}

const RETRYABLE_NETWORK_CODES = new Set([
    "ECONNRESET",
    "ECONNREFUSED",
    "ECONNABORTED",
    "ETIMEDOUT",
    "EPIPE",
    "ENOTFOUND",
    "EAI_AGAIN",
    "ENETUNREACH",
    "EHOSTUNREACH",
    "UND_ERR_SOCKET",
    "UND_ERR_CONNECT_TIMEOUT",
    "UND_ERR_HEADERS_TIMEOUT",
    "UND_ERR_BODY_TIMEOUT",
    "UND_ERR_CLOSED",
    "UND_ERR_DESTROYED",
]);

export function isAbortError(error: unknown) {
    return error instanceof Error && error.name === "AbortError";
}

export function isRetryableNetworkError(error: unknown) {
    if (isAbortError(error)) {
        return false;
    }

    const seen = new Set<unknown>();
    const walk = (value: unknown): boolean => {
        if (value == null || seen.has(value)) {
            return false;
        }
        seen.add(value);
        if (!(value instanceof Error)) {
            return false;
        }

        const code = "code" in value && typeof value.code === "string" ? value.code : undefined;
        if (code && RETRYABLE_NETWORK_CODES.has(code)) {
            return true;
        }

        const message = value.message.toLowerCase();
        if (
            message === "terminated" ||
            message === "fetch failed" ||
            message.includes("econnreset") ||
            message.includes("etimedout") ||
            message.includes("epipe") ||
            (message.includes("socket") &&
                (message.includes("closed") ||
                    message.includes("reset") ||
                    message.includes("hang")))
        ) {
            return true;
        }

        if ("errors" in value && Array.isArray(value.errors) && value.errors.some(walk)) {
            return true;
        }
        return walk(value.cause);
    };

    return walk(error);
}
