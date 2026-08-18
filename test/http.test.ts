import net from "node:net";

import { describe, expect, it } from "vitest";

import { createDefaultFetch } from "../src/http.ts";

describe("createDefaultFetch", () => {
    it("includes the connection cause when fetch fails", async () => {
        const server = net.createServer();
        const port = await new Promise<number>((resolve, reject) => {
            server.listen(0, "127.0.0.1", () => {
                const address = server.address();
                if (!address || typeof address === "string") {
                    reject(new Error("Server has no TCP port."));
                    return;
                }
                resolve(address.port);
            });
            server.on("error", reject);
        });
        await new Promise<void>((resolve, reject) => {
            server.close((error) => {
                if (error) {
                    reject(error);
                    return;
                }
                resolve();
            });
        });

        const fetchImpl = createDefaultFetch();
        await expect(fetchImpl(`http://127.0.0.1:${port}/`)).rejects.toThrow(/ECONNREFUSED/);
    });
});
