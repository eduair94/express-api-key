import type { Request, Response } from 'express';
import type { Mongoose } from 'mongoose';
export declare const USAGE_ANALYTICS_RETENTION_DAYS = 190;
export declare const OTHER_ENDPOINTS = "Other endpoints";
/** Upper bounds (ms) of the response time histogram; the last bin is open. */
export declare const LATENCY_BOUNDS_MS: readonly [250, 500, 1000, 2000, 5000, 10000, 30000];
/** What the application knows about one answered call. */
export interface UsageCallDetails {
    /** Answered from stored data, or by doing the work live. */
    source?: 'stored' | 'live';
    /** Items (e.g. phone numbers) with a positive / negative verdict. */
    positive?: number;
    negative?: number;
    /** Items asked of stored data only that it does not hold. */
    noRecord?: number;
    /** ISO 3166-1 alpha-2 country of the item, when the call was about one. */
    region?: string;
}
export type UsageRefusal = 'rate' | 'quota' | 'expired';
export interface UsageAnalyticsLabels {
    /** What a positive verdict means, e.g. "On WhatsApp". */
    positive?: string;
    /** What is looked up, plural, e.g. "numbers". */
    items?: string;
    /**
     * One or two plain sentences on when answers from stored data are cheaper
     * and how to ask for them. Shown beside the stored/live split.
     */
    storedHint?: string;
    /** What to do about calls refused for being too fast, e.g. where faster rates are sold. */
    rateHint?: string;
}
export interface UsageAnalyticsOptions {
    /** The endpoint label of a request, from a fixed set ("GET /number/{number}"). */
    endpoint: (req: Request) => string | undefined;
    /** Outcome details of a finished response. */
    details?: (req: Request, res: Response) => UsageCallDetails | undefined;
    /** True when the application itself charged a response the middleware does not. */
    chargedByApp?: (req: Request, res: Response) => boolean;
    /**
     * The `usageAccounting` category an endpoint label belongs to, and the label
     * a category's older history is shown under. With both, days recorded before
     * analytics existed still show what each endpoint was charged.
     */
    accountingCategory?: (endpoint: string) => string;
    accountingLabel?: (category: string) => string | undefined;
    labels?: UsageAnalyticsLabels;
    /** Default "apikey_usage_daily". */
    collectionName?: string;
    /** Default 5000 ms. */
    flushIntervalMs?: number;
}
export interface EndpointCounters {
    /** Calls. */
    n: number;
    /** Credits charged against the quota: one per charged call, unless the application prices them. */
    ch: number;
    /** Answered with a result / with "not found". */
    ok: number;
    nf: number;
    /** Refused for a bad request (4xx) / failed on our side (5xx, 429). */
    bad: number;
    err: number;
    /** The caller hung up before the answer was sent. */
    ab: number;
    /** Total response time of the delivered answers, and their histogram. */
    ms: number;
    t: Record<string, number>;
}
/** One key's calls on one UTC day. */
export interface UsageDay {
    day: string;
    /** Per endpoint label. */
    e: Record<string, Partial<EndpointCounters>>;
    /** Stored / live answers, and the stored ones that were not charged. */
    src?: {
        s?: number;
        l?: number;
        sf?: number;
    };
    /** Verdicts: positive, negative, no stored record. */
    v?: {
        p?: number;
        n?: number;
        x?: number;
    };
    /** Verdicts per country. */
    r?: Record<string, {
        p?: number;
        n?: number;
    }>;
    /** Calls per UTC hour, "0".."23". */
    h?: Record<string, number>;
    /** Calls refused before reaching an endpoint. */
    ref?: Partial<Record<UsageRefusal, number>>;
}
/** The histogram bin of a response time. */
export declare function latencyBin(ms: number): number;
export declare function utcDay(time: number | Date): string;
export interface RecordedCall {
    at: Date;
    endpoint: string;
    status: number;
    /** The caller hung up before the answer was delivered. */
    aborted?: boolean;
    charged: boolean;
    /** Credits it cost. Default: 1 when charged and delivered. */
    credits?: number;
    durationMs: number;
    details?: UsageCallDetails;
}
/** The $inc paths one call adds to its key's day. */
export declare function callIncrements(call: RecordedCall): Record<string, number>;
export declare class UsageAnalytics {
    private readonly mongoose;
    readonly options: UsageAnalyticsOptions;
    private readonly collectionName;
    private buffer;
    private indexReady;
    private firstDay;
    private lastWarningAt;
    private readonly timer;
    constructor(mongoose: Mongoose, options: UsageAnalyticsOptions);
    /** Stop the timer and write what is left (tests, a clean shutdown). */
    close(): Promise<void>;
    /**
     * Watch one authenticated call and record it once it ends. Nothing here may
     * break a response: classifier errors cost the detail, not the call.
     *
     * `charged`: whether a delivered answer was charged, or how many credits it
     * cost. `chargedOnAbort`: the same when the caller hung up (default: free).
     */
    watch(req: Request, res: Response, keyId: unknown, charged: () => boolean | number, chargedOnAbort?: () => number): void;
    record(keyId: unknown, call: RecordedCall): void;
    /** A call turned away before it reached an endpoint. */
    refuse(keyId: unknown, reason: UsageRefusal, at?: Date): void;
    private entry;
    private add;
    private collection;
    /** Write the buffered counters. Never throws. */
    flush(): Promise<void>;
    /**
     * The first day on file, of any key: before it nobody's calls were recorded.
     * Today when there is none. The lowest `expireAt` is the oldest day, and it
     * is the indexed one.
     */
    recordingSince(now?: Date): Promise<string>;
    /** A key's recorded days, oldest first. Read by _id: no scan, no index. */
    read(keyId: unknown, now?: Date): Promise<UsageDay[]>;
}
export declare function createUsageAnalytics(mongoose: Mongoose, options: UsageAnalyticsOptions): UsageAnalytics;
