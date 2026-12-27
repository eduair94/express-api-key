import { type RecordedCall, type UsageDay, type UsageRefusal } from '../usageAnalytics';
/** The part of node:sqlite's `DatabaseSync` this needs, so the package asks for no version of it. */
export interface SqliteDatabase {
    exec(sql: string): void;
    prepare(sql: string): {
        run(...values: (string | number)[]): {
            changes: number | bigint;
        };
        all(...values: (string | number)[]): unknown[];
    };
}
/**
 * The counters of `usageAnalytics` for sites whose keys are in SQLite: one row per key, day and counter. Like there, only
 * counters: never an address, a parameter or the key. Written with each call, inside one transaction, in the file that
 * already counts the request.
 */
export declare class SqliteUsage {
    private readonly db;
    private readonly now;
    private readonly add;
    private readonly days;
    private readonly old;
    constructor(db: SqliteDatabase, now?: () => number);
    /** One answered call. Reporting never breaks an answer: a failed write is logged and dropped. */
    record(keyId: number, call: Omit<RecordedCall, 'at'>): void;
    /** A call turned away before it reached an endpoint. */
    refuse(keyId: number, reason: UsageRefusal): void;
    private write;
    private since;
    /** The recorded days of a key, oldest first. */
    read(keyId: number): UsageDay[];
    /** Forgets the days past the retention. */
    prune(): number;
    forget(keyId: number): void;
}
