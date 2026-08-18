import type { DownloadProgress } from "./types.ts";

const SPEED_WINDOW_MS = 2000;

export class ProgressTracker {
    bytesReceived = 0;
    readonly bytesTotal: number;
    readonly #samples: { t: number; b: number }[] = [];
    readonly #now: () => number;

    public constructor(bytesTotal: number, now: () => number = () => performance.now()) {
        this.bytesTotal = bytesTotal;
        this.#now = now;
    }

    public add(delta: number) {
        this.bytesReceived = Math.max(0, this.bytesReceived + delta);
        const t = this.#now();
        this.#samples.push({ t, b: this.bytesReceived });
        const firstKept = this.#samples.findIndex((sample) => t - sample.t <= SPEED_WINDOW_MS);
        if (firstKept > 0) {
            this.#samples.splice(0, firstKept);
        }
    }

    public snapshot(pool: { inFlight: number; size: number }): DownloadProgress {
        return {
            bytesReceived: this.bytesReceived,
            bytesTotal: this.bytesTotal,
            ratio: this.bytesTotal === 0 ? 1 : this.bytesReceived / this.bytesTotal,
            bytesPerSecond: this.#speed(),
            poolInUse: pool.inFlight,
            poolSize: pool.size,
        };
    }

    #speed() {
        if (this.#samples.length < 2) {
            return 0;
        }
        const first = this.#samples[0]!;
        const last = this.#samples[this.#samples.length - 1]!;
        const elapsedMs = last.t - first.t;
        if (elapsedMs <= 0) {
            return 0;
        }
        return Math.max(0, (last.b - first.b) / (elapsedMs / 1000));
    }
}
