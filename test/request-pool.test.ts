import { describe, expect, it } from "vitest";

import { RequestPool } from "../src/request-pool.ts";

function delay(ms: number) {
    return new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
    });
}

describe("RequestPool", () => {
    it("rejects a non-positive pool size", () => {
        expect(() => new RequestPool(0)).toThrow("Invalid request pool size: 0.");
        expect(() => new RequestPool(1.5)).toThrow("Invalid request pool size: 1.5.");
    });

    it("caps concurrent tasks at the pool size", async () => {
        const pool = new RequestPool(2);
        let current = 0;
        let max = 0;

        const task = async () => {
            current += 1;
            max = Math.max(max, current);
            await delay(40);
            current -= 1;
        };

        await Promise.all([pool.run(task), pool.run(task), pool.run(task)]);
        expect(max).toBe(2);
        expect(pool.inFlight).toBe(0);
    });

    it("rejects waiters when the signal aborts", async () => {
        const pool = new RequestPool(1);
        const controller = new AbortController();
        let enteredSecond = false;

        const first = pool.run(() => delay(50));
        const second = pool.run(async () => {
            enteredSecond = true;
        }, controller.signal);

        controller.abort();
        await expect(second).rejects.toMatchObject({ name: "AbortError" });
        await first;
        expect(enteredSecond).toBe(false);
        expect(pool.inFlight).toBe(0);
    });
});
