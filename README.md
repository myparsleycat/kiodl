# kiodl
[![FOSSA Status](https://app.fossa.com/api/projects/git%2Bgithub.com%2Fmyparsleycat%2Fkiodl.svg?type=shield)](https://app.fossa.com/projects/git%2Bgithub.com%2Fmyparsleycat%2Fkiodl?ref=badge_shield)


Unofficial Node.js CLI and library for [kio.ac](https://kio.ac) share URLs. Requires Node.js `>=20`.

```sh
npx kiodl <url> [dest]
```

```
kiodl <url> [dest] [-p <password>] [-s <path>] [--api-base <url>] [--request-pool <n>]
```

| Option                      | Description                                          |
| --------------------------- | ---------------------------------------------------- |
| `-p, --password <password>` | Collection password                                  |
| `-s, --select <path>`       | File or folder to download (repeatable)              |
| `--api-base <url>`          | Override `https://api.kio.ac` (`KIODL_API_BASE_URL`) |
| `--request-pool <n>`        | Parallel request pool size (default `8`)             |

```sh
kiodl https://kio.ac/c/<share-id>
kiodl https://kio.ac/c/<share-id> ./out
kiodl https://kio.ac/c/<share-id> ./out -p secret
kiodl https://kio.ac/c/<share-id> ./out -s photos -s notes.txt
```

Install globally with `npm install -g kiodl`, or as a library with `pnpm add kiodl`.

```ts
import { download } from "kiodl";

await download({
  url: "https://kio.ac/c/<share-id>",
  dest: "./out",
  password: "secret",
  select: ["photos"],
});
```

MIT. See [LICENSE](LICENSE).


## License
[![FOSSA Status](https://app.fossa.com/api/projects/git%2Bgithub.com%2Fmyparsleycat%2Fkiodl.svg?type=large)](https://app.fossa.com/projects/git%2Bgithub.com%2Fmyparsleycat%2Fkiodl?ref=badge_large)