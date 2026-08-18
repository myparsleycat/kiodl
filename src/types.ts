export type SegmentDescriptor = {
    type: "cdn" | "edge";
    data: Map<string, unknown>;
};

export type KioskFile = {
    id: string;
    path: string;
    name: string;
    size: number;
};

export type KioskDirNode = {
    type: "dir";
    id: string;
    name: string;
    entries: KioskTreeEntry[];
};

export type KioskFileNode = {
    type: "file";
    id: string;
    name: string;
    size: number;
};

export type KioskTreeEntry =
    | { kind: "dir"; node: KioskDirNode }
    | { kind: "file"; node: KioskFileNode };

export type KioskCollection = {
    shareId: string;
    name: string;
    expires: number;
    segmentSize: number;
    passwordProtected: boolean;
    files: KioskFile[];
    tree: KioskDirNode;
};

export type LoadedKioskCollection = KioskCollection & {
    cat: string;
    rootId: string;
};

export type KioskRequestInit = {
    method?: string;
    headers?: Record<string, string>;
    body?: Uint8Array;
    signal?: AbortSignal;
};

export type KioskResponse = {
    status: number;
    arrayBuffer(): Promise<ArrayBuffer>;
    body: ReadableStream<Uint8Array> | null;
};

export type KioskFetch = (url: string, init?: KioskRequestInit) => Promise<KioskResponse>;

export type KioskClientOptions = {
    apiBaseUrl?: string;
    fetch?: KioskFetch;
};

export type DownloadProgress = {
    bytesReceived: number;
    bytesTotal: number;
    ratio: number;
    bytesPerSecond: number;
    poolInUse: number;
    poolSize: number;
};

export type DownloadOptions = {
    url: string;
    dest?: string;
    password?: string;
    select?: string[];
    signal?: AbortSignal;
    apiBaseUrl?: string;
    fetch?: KioskFetch;
    requestPoolSize?: number;
    segmentRetries?: number;
    retryDelayMs?: number;
    onProgress?: (progress: DownloadProgress) => void;
};

export type DownloadedFile = {
    path: string;
    destPath: string;
    bytes: number;
};

export type DownloadResult = {
    collection: KioskCollection;
    written: DownloadedFile[];
};
