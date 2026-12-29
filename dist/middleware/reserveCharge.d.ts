/**
 * The policy of `chargeMode: 'reserve'`: what a call costs when it comes in
 * and what it cost when its answer ended. The database side is reservations.ts.
 */
import type { Request, Response } from 'express';
/**
 * When a call is charged.
 * - `finish` (default): one credit when its answer has finished.
 * - `reserve`: its cost is taken before it is served, only if the balance
 *   covers it, and what was not used goes back when the answer ends.
 */
export type ChargeMode = 'finish' | 'reserve';
export interface ChargeOptions {
    /**
     * Credits of this call: a whole number, 0 for a free one. The most it can be
     * charged. Express matches routes in any case and with a final slash: a price
     * read from `req.path` must do the same.
     */
    cost: (req: Request) => number;
    /**
     * What an answer that is charged cost in the end, when it can be less than
     * `cost`. undefined, more than `cost` or no whole number: all of `cost`.
     */
    settle?: (req: Request, res: Response) => number | undefined;
    /** Status of a call the balance does not cover (default 429, as in `finish` mode). */
    refusalStatus?: 402 | 429;
    /**
     * How long an answer may take, in ms, before its credits go back in case its
     * process died (default 10 minutes). A slower answer is charged when it ends.
     */
    holdMs?: number;
}
export interface ReserveConfig {
    refusal: {
        status: 402 | 429;
        error: string;
    };
    holdMs: number;
    /** null when the price could not be worked out: the call must not be served. */
    costOf: (req: Request) => number | null;
    /** The final cost of an answer that is charged. */
    finalCost: (req: Request, res: Response, reserved: number) => number;
}
/** undefined in `finish` mode. Throws on options that cannot work, at start-up. */
export declare function configureCharge(mode: ChargeMode | undefined, charge: ChargeOptions | undefined, warn: (label: string) => void): ReserveConfig | undefined;
