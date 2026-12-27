/** How often each visitor may try. In memory: it slows guessing down, and a restart forgiving everybody is fine. */
export declare class Attempts {
    private readonly limit;
    private readonly windowMs;
    private readonly now;
    private seen;
    constructor(limit: number, windowMs: number, now: () => number);
    /** Whether there are none left, without counting this one. */
    spent(visitor: string): boolean;
    /** Counts one more. True when it is one too many. */
    tooMany(visitor: string): boolean;
}
