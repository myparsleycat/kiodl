# kiodl

Download kio.ac shares from Node: library API and CLI.

This is an unofficial client for [kio.ac](https://kio.ac) share URLs. It is not an official kio.ac or Kiosk tool.

## Requirements

- Node.js `>=20`
- ESM only (`"type": "module"`)
- Node runtime. The default HTTP stack is not a browser `fetch`.

## Install

```sh
npx kiodl <url> <dest>
```

`npx` needs a local Node.js `>=20`. There is no standalone binary.

Global CLI:

```sh
npm install -g kiodl
kiodl <url> <dest>
```

Library:

```sh
pnpm add kiodl
```

## CLI

```
kiodl <url> <dest> [--password <password>] [--select <path>] [--api-base <url>] [--request-pool <n>]
```

`url` and `dest` are required.

| Option                      | Description                                                      |
| --------------------------- | ---------------------------------------------------------------- |
| `-p, --password <password>` | Collection password                                              |
| `-s, --select <path>`       | File or folder path to download (repeatable)                     |
| `--api-base <url>`          | Override `https://api.kio.ac` (also `KIODL_API_BASE_URL`)        |
| `--request-pool <n>`        | Parallel segment request pool size (default `8`, integer `>= 1`) |

```sh
kiodl https://kio.ac/c/<share-id> ./out
kiodl https://kio.ac/c/<share-id> ./out --password secret
kiodl https://kio.ac/c/<share-id> ./out --select photos --select notes.txt
kiodl https://kio.ac/c/<share-id> ./out --request-pool 16
```

On success, each written file is printed to stdout:

```
downloaded photos/a.jpg (1234 bytes)
```

On a TTY, progress is rewritten on stderr:

```
42.7%  12.3 MB/28.8 MB  3.1 MB/s  pool 6/8
```

Non-TTY stderr gets no live progress line.

`-h` / `--help` prints usage and exits `0`. Bad arguments print an error plus usage and exit `1`. Runtime failures print one `formatError` line to stderr and exit `1`.

## Library

```ts
import { download } from "kiodl";

const result = await download({
  url: "https://kio.ac/c/<share-id>",
  dest: "./out",
  password: "secret",
  select: ["photos", "notes.txt"],
  onProgress: (progress) => {
    console.log(progress.ratio, progress.bytesReceived, progress.bytesTotal);
  },
});
```

`download()` accepts the same `url`, `dest`, `password`, `select`, `apiBaseUrl`, and `requestPoolSize` fields as the CLI, plus:

| Option           | Description                                                  |
| ---------------- | ------------------------------------------------------------ |
| `signal`         | `AbortSignal` for cancellation                               |
| `fetch`          | Custom `KioskFetch` (tests or alternate transport)           |
| `segmentRetries` | Network retries per segment (default `5`)                    |
| `retryDelayMs`   | Base retry delay in ms (default `1000`, exponential backoff) |
| `onProgress`     | `(progress: DownloadProgress) => void`                       |

`DownloadProgress` has `bytesReceived`, `bytesTotal`, `ratio`, `bytesPerSecond`, `poolInUse`, and `poolSize`.

`download()` returns `{ collection, written }`:

- `written` is `{ path, destPath, bytes }[]`
- `collection` is a `KioskCollection` (share metadata and file list). It does not include `cat` or `rootId`.

To inspect a share without writing files:

```ts
import { loadCollection } from "kiodl";

const collection = await loadCollection({
  url: "https://kio.ac/c/<share-id>",
  password: "secret",
});
```

Useful exports:

- `download`, `loadCollection`, `selectFiles`
- `KioApiClient`, `flattenFiles`
- `parseShareUrl`, `tryParseShareUrl`, `buildShareUrl`
- `formatError`
- `COLLECTION_PASSWORD_REQUIRED_ERROR`, `COLLECTION_INVALID_PASSWORD_ERROR`
- Types: `DownloadOptions`, `DownloadResult`, `DownloadProgress`, `KioskCollection`, `KioskFile`

Additional low-level exports are declared in `dist/index.d.ts`.

## Share URLs

Accepted URLs:

- host `kio.ac` or `www.kio.ac`
- path `/c/` plus a 22-character share id

Anything else throws `Invalid kio.ac share URL.`

Password-protected collections throw these messages:

- `Collection is password-protected.` when no password is given
- `Invalid password.` when the password is wrong

Unsupported protectors throw a generic `Error`.

## Behavior

- `select` paths are relative. Backslashes become `/`, leading and trailing `/` are stripped, and a value matches that file or any path under `value/`.
- `dest` is resolved and created with `mkdir` recursive.
- Each file is written to `<destPath>.part` and renamed into place. A failed file deletes its `.part`.
- A path containing `..` throws `Unsafe path`.
- No matching files throws `No files selected.`
- Segment requests share one pool per `download()` call (default size `8`) across every selected file.
- Retries apply to retryable network errors, not aborts. The download fails when retries are exhausted.
- The default fetch uses undici pinned to IPv4 (`family: 4`) to avoid Happy Eyeballs IPv6 stalls, and sets a browser User-Agent. A custom `fetch` replaces those defaults.

## Development

From this tree:

```sh
pnpm install
pnpm build
node dist/cli.js <url> <dest>
```

| Command        | Role                                              |
| -------------- | ------------------------------------------------- |
| `pnpm install` | Install dependencies                              |
| `pnpm build`   | Compile `src/` to `dist/`                         |
| `pnpm test`    | Run vitest (includes a local fixture HTTP server) |
| `pnpm lint`    | oxlint, type-aware                                |
| `pnpm fmt`     | oxfmt                                             |

Type-check specific files with `pnpm lint -- <files>`. Do not run `tsc` directly.

Pushes to `main` run GitHub Actions. Conventional Commits (`feat`, `fix`, `BREAKING CHANGE`) trigger `semantic-release`, which publishes npm and a GitHub Release. The first releasable commit becomes `v1.0.0`.

npm Trusted Publishing (OIDC) is preferred. Until the npm package lists this workflow as a trusted publisher, set the `NPM_TOKEN` repository secret.

## License

MIT. See [LICENSE](LICENSE).
