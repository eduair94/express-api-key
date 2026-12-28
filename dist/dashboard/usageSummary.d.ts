/**
 * What the dashboard's usage section says about a key, computed from two
 * records. No IO and no HTML.
 *
 *  - `usageAccounting` (on the key): requests charged per day and category,
 *    written with the charge itself. Authoritative for money, 90 days back.
 *  - usage analytics (its own collection): every call per day and endpoint,
 *    with outcome, source, country and response time. Starts the day the
 *    application turned it on.
 *
 * Charges always come from the first when it has the day. What analytics did
 * not see (days before it existed, a lost write) is attributed to the
 * category's own label, so the endpoint rows always add up to the total. Each
 * of those charges was also a call, so it counts as one: for days before
 * analytics, "calls" is the charged ones and the free ones are unknown
 * (`chargedOnlyBefore` says until when).
 */
import { type UsageAnalyticsOptions, type UsageDay } from '../usageAnalytics';
import type { UsageAccountingRecord } from '../usageAccounting';
export declare const USAGE_RANGES: readonly [7, 30, 90];
export type UsageRange = (typeof USAGE_RANGES)[number];
export declare const DEFAULT_USAGE_RANGE: UsageRange;
/** Verdicts below this say little about a list or a country. */
export declare const MIN_SAMPLE = 20;
export declare function parseUsageRange(raw: unknown): UsageRange;
export interface UsageDayPoint {
    day: string;
    calls: number;
    charged: number;
}
export interface EndpointRow {
    endpoint: string;
    calls: number;
    charged: number;
    /** False when only charges are known: the outcomes below are then unknown. */
    detailed: boolean;
    notFound: number;
    badRequests: number;
    failed: number;
    avgMs: number | null;
}
export interface CountryRow {
    region: string;
    positive: number;
    checked: number;
}
export interface UsageForecast {
    /** Charged requests a day, averaged over the last complete days. */
    perDay: number;
    paceDays: number;
    per30Days: number;
    remaining: number;
    /** When the balance reaches zero at that pace; null when it never does. */
    runsOutOn: string | null;
    /** When the key expires or its quota refills. */
    endsOn: string | null;
    /** The balance runs out before `endsOn`. */
    runsShort: boolean;
    /** Balance left on `endsOn` at that pace. */
    leftOver: number | null;
}
export interface UsageSummary {
    range: UsageRange;
    today: string;
    /**
     * Days of this period before this one hold charged calls only; null when
     * every call of the period was counted.
     */
    chargedOnlyBefore: string | null;
    /**
     * The key had days in this period before this one, and nothing of them was
     * recorded: their zeros mean "unknown". Null when the period has no such days.
     */
    recordedSince: string | null;
    days: UsageDayPoint[];
    calls: number;
    charged: number;
    /** The period before this one, when it was recorded in full. */
    previousCalls: number | null;
    previousCharged: number | null;
    endpoints: EndpointRow[];
    verdicts: {
        positive: number;
        negative: number;
        noRecord: number;
    };
    countries: CountryRow[];
    /** Stored and live answers, and the stored ones that cost nothing. */
    source: {
        stored: number;
        live: number;
        storedFree: number;
    };
    hours: number[];
    refused: {
        rate: number;
        quota: number;
        expired: number;
    };
    delivered: number;
    failed: number;
    badRequests: number;
    aborted: number;
    avgMs: number | null;
    /** 95% of the answers took at most this long; null when unknown or open. */
    p95Ms: number | null;
}
export interface SummaryInput {
    accounting?: Partial<UsageAccountingRecord> | null;
    days: readonly UsageDay[];
    range: UsageRange;
    now: Date;
    /** The day the application began recording, and when the key was made. */
    recordingSince?: string | null;
    keyCreatedAt?: Date | null;
    options?: Pick<UsageAnalyticsOptions, 'accountingCategory' | 'accountingLabel'>;
}
export declare function summarizeUsage(input: SummaryInput): UsageSummary;
export interface ForecastInput {
    accounting?: Partial<UsageAccountingRecord> | null;
    days: readonly UsageDay[];
    now: Date;
    remaining: number;
    /** When the key expires, or when a role quota refills. */
    endsAt: Date | null;
}
/**
 * How long the balance lasts at the pace of the last complete days. Null
 * before one full day of use, or when nothing was charged in that window.
 */
export declare function forecastUsage({ accounting, days, now, remaining, endsAt }: ForecastInput): UsageForecast | null;
/** One line per day and endpoint; outcomes are blank where only charges are known. */
export declare function usageCsv(input: SummaryInput): string;
