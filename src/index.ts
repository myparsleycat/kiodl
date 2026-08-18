export {
    COLLECTION_INVALID_PASSWORD_ERROR,
    COLLECTION_PASSWORD_REQUIRED_ERROR,
    formatError,
} from "./errors.ts";
export {
    SHARE_HOST,
    SHARE_ID_LENGTH,
    SHARE_PATH_PREFIX,
    buildShareUrl,
    parseShareUrl,
    shareIdToUuidBytes,
    tryExtractShareId,
    tryParseShareUrl,
    uuidBytesToShareId,
} from "./share-url.ts";
export { KioApiClient, flattenFiles } from "./client.ts";
export { download, loadCollection, selectFiles } from "./download.ts";
export { resolveSegmentRequest, streamSegmentBytes } from "./stream.ts";
export { createDefaultFetch, resolveApiBaseUrl, wrapFetch } from "./http.ts";
export type {
    DownloadOptions,
    DownloadProgress,
    DownloadResult,
    DownloadedFile,
    KioskClientOptions,
    KioskCollection,
    KioskDirNode,
    KioskFetch,
    KioskFile,
    KioskFileNode,
    KioskRequestInit,
    KioskResponse,
    KioskTreeEntry,
    LoadedKioskCollection,
    SegmentDescriptor,
} from "./types.ts";
