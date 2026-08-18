import fsp from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const packageRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const require = createRequire(import.meta.url);

describe("package contract", () => {
    it("declares a library export and a CLI bin, without electron", async () => {
        const manifest = JSON.parse(
            await fsp.readFile(path.join(packageRoot, "package.json"), "utf8"),
        ) as {
            private?: boolean;
            files?: string[];
            main?: string;
            types?: string;
            exports?: { "."?: { import?: string; types?: string } };
            bin?: { kiodl?: string };
            publishConfig?: { access?: string };
            repository?: { url?: string };
            dependencies?: Record<string, string>;
            devDependencies?: Record<string, string>;
        };

        expect(manifest.private).toBeUndefined();
        expect(manifest.files).toEqual(["dist"]);
        expect(manifest.main).toBe("./dist/index.js");
        expect(manifest.types).toBe("./dist/index.d.ts");
        expect(manifest.exports?.["."]?.import).toBe("./dist/index.js");
        expect(manifest.exports?.["."]?.types).toBe("./dist/index.d.ts");
        expect(manifest.bin?.kiodl).toBe("dist/cli.js");
        expect(manifest.publishConfig?.access).toBe("public");
        expect(manifest.repository?.url).toBe("git+https://github.com/myparsleycat/kiodl.git");
        expect(manifest.dependencies?.electron).toBeUndefined();
        expect(manifest.devDependencies?.electron).toBeUndefined();

        expect(() => require.resolve("electron", { paths: [packageRoot] })).toThrow();
    });
});
