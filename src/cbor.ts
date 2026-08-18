export function asBuffer(value: unknown): Buffer {
    if (Buffer.isBuffer(value)) {
        return value;
    }
    if (value instanceof Uint8Array) {
        return Buffer.from(value);
    }
    if (
        value &&
        typeof value === "object" &&
        "type" in value &&
        "data" in value &&
        (value as { type: unknown }).type === "Buffer" &&
        Array.isArray((value as { data: unknown }).data)
    ) {
        return Buffer.from((value as { data: number[] }).data);
    }
    throw new Error("Expected a buffer-like CBOR value.");
}

export function asRecord(value: unknown) {
    if (!value || typeof value !== "object") {
        return null;
    }
    return value as Record<string, unknown>;
}

export function asMap(value: unknown) {
    if (value instanceof Map) {
        return value;
    }
    const record = asRecord(value);
    if (record) {
        return new Map(Object.entries(record));
    }
    throw new Error("Expected a map-like CBOR value.");
}

export function uuidToHex(value: unknown) {
    return asBuffer(value).toString("hex");
}
