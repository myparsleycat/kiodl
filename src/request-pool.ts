export const DEFAULT_REQUEST_POOL_SIZE = 8;

export class RequestPool {
    public readonly size: number;
    #inFlight = 0;
    readonly #waiters: PoolWaiter[] = [];

    public constructor(size: number) {
        if (!Number.isSafeInteger(size) || size < 1) {
            throw new Error(`Invalid request pool size: ${size}.`);
        }
        this.size = size;
    }

    public get inFlight() {
        return this.#inFlight;
    }

    public async run<T>(task: () => Promise<T>, signal?: AbortSignal) {
        await this.#acquire(signal);
        try {
            signal?.throwIfAborted();
            return await task();
        } finally {
            this.#release();
        }
    }

    #acquire(signal?: AbortSignal) {
        if (signal?.aborted) {
            return Promise.reject(abortReason(signal));
        }
        if (this.#inFlight < this.size) {
            this.#inFlight += 1;
            return Promise.resolve();
        }

        return new Promise<void>((resolve, reject) => {
            const waiter: PoolWaiter = { resolve, reject, signal };
            if (signal) {
                waiter.onAbort = () => {
                    const index = this.#waiters.indexOf(waiter);
                    if (index < 0) {
                        return;
                    }
                    this.#waiters.splice(index, 1);
                    reject(abortReason(signal));
                };
                signal.addEventListener("abort", waiter.onAbort, { once: true });
            }
            this.#waiters.push(waiter);
        });
    }

    #release() {
        const waiter = this.#waiters.shift();
        if (!waiter) {
            this.#inFlight -= 1;
            return;
        }
        if (waiter.onAbort) {
            waiter.signal?.removeEventListener("abort", waiter.onAbort);
        }
        waiter.resolve();
    }
}

type PoolWaiter = {
    resolve: () => void;
    reject: (reason: unknown) => void;
    signal?: AbortSignal;
    onAbort?: () => void;
};

function abortReason(signal: AbortSignal) {
    return signal.reason ?? new DOMException("The operation was aborted", "AbortError");
}
