import type { Model, Mongoose, Types } from 'mongoose';
/** How long an answer may take before its credits go back by themselves. */
export declare const RESERVATION_HOLD_MS = 600000;
type KeyId = Types.ObjectId | unknown;
type Expression = Record<string, unknown>;
export type ReserveOutcome = {
    id: string;
    remaining: number;
} | {
    refused: true;
    remaining: number;
};
/**
 * Take `cost` credits if the balance covers all of them. null when the key no
 * longer exists. A refusal says what is left.
 */
export declare function reserveCredits(model: Model<any>, { keyId, cost, fallbackCap, holdMs }: {
    keyId: KeyId;
    cost: number;
    /** The limit of a key that has none of its own. */
    fallbackCap: number;
    holdMs: number;
}): Promise<ReserveOutcome | null>;
/**
 * Close a reservation at its final cost. Repeating it changes nothing. False
 * when it was not charged: the write failed (the entry then expires and its
 * credits go back) or nobody knows the reservation any more.
 */
export declare function settleReservation(model: Model<any>, { keyId, id, credits, accounting, retryDelaysMs }: {
    keyId: KeyId;
    id: string;
    /** What the call cost in the end; never more than was reserved. */
    credits: number;
    /** The new `usageAccounting` value, written in the same update. */
    accounting?: Expression;
    retryDelaysMs?: readonly number[];
}): Promise<boolean>;
/**
 * Give back the credits of expired reservations, of one key or of all, and
 * forget the ones returned a day ago. Returns how many keys changed.
 */
export declare function returnExpired(model: Model<any>, keyId?: KeyId): Promise<number>;
/** Return expired reservations every `everyMs`. The timer never keeps the process alive. */
export declare function startReservationSweep(mongoose: Mongoose, model: Model<any>, everyMs: number): () => void;
export {};
