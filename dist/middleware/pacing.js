"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.paceToleranceMs = paceToleranceMs;
exports.pace = pace;
/**
 * Smallest head start allowed, whatever the interval: ordinary network jitter.
 * Measured on 2026-12-22 over a home connection, one call every 500 ms: with
 * 250 ms, 9 of 64 calls were still refused, each 18 to 249 ms too early.
 */
const MIN_TOLERANCE_MS = 500;
/** How early a call may arrive for its slot, in ms. */
function paceToleranceMs(minIntervalMs) {
    return Math.max(MIN_TOLERANCE_MS, minIntervalMs / 2);
}
/**
 * Decide one call. `slot` is the key's next free slot (epoch ms), undefined
 * for a key that has none yet.
 */
function pace(slot, now, minIntervalMs) {
    const due = slot !== null && slot !== void 0 ? slot : now;
    const waitMs = minIntervalMs > 0 ? due - now - paceToleranceMs(minIntervalMs) : 0;
    if (waitMs > 0)
        return { allowed: false, nextSlot: due, waitMs };
    return { allowed: true, nextSlot: Math.max(due, now) + minIntervalMs, waitMs: 0 };
}
