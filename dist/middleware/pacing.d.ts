/**
 * Pacing of one API key: at most one request per `minIntervalSeconds` on
 * average, forgiving calls that arrive a little early.
 *
 * The check used to compare two arrival times: a request was refused when it
 * arrived less than the interval after the previous one. A client that sends
 * exactly at its paid rate (a call every 500 ms on a 2-per-second key) is
 * then refused whenever the network delivers one call late and the next on
 * time: 7 of 16 calls in a measured run. Each key now has a schedule instead
 * (GCRA, a leaky bucket that stores one timestamp): every accepted call books
 * the next slot one interval later, and a call may use its slot up to
 * `paceToleranceMs` early. Early calls do not move the schedule forward, so
 * over time no key gets more than its rate.
 */
/** How early a call may arrive for its slot, in ms. */
export declare function paceToleranceMs(minIntervalMs: number): number;
export interface PaceDecision {
    allowed: boolean;
    /** When the slot after this call opens; the unchanged slot when refused. */
    nextSlot: number;
    /** How long a refused caller has to wait, in ms (0 when allowed). */
    waitMs: number;
}
/**
 * Decide one call. `slot` is the key's next free slot (epoch ms), undefined
 * for a key that has none yet.
 */
export declare function pace(slot: number | undefined, now: number, minIntervalMs: number): PaceDecision;
