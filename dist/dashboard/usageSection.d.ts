/**
 * Pure renderer for the dashboard's "Usage" section. `usageSummary` computes
 * every number; this only draws them. The bars are plain HTML, so they stay
 * sharp at any width, and every chart has its numbers in a table as well.
 */
import type { UsageAnalyticsLabels } from '../usageAnalytics';
import { type UsageForecast, type UsageSummary } from './usageSummary';
export interface UsageSectionInput {
    summary: UsageSummary;
    forecast: UsageForecast | null;
    labels?: UsageAnalyticsLabels;
    dashboardPath: string;
    /** Checkout link of this key; null = none. */
    renewLink: string | null;
    /** Requests left at the end of the period are kept by a renewal. */
    balanceCarriesOver?: boolean;
    /** The key's rate limit, for the "refused" note. */
    minIntervalSeconds: number;
}
/** "840 ms", "1.4 s". */
export declare function formatDuration(ms: number | null): string;
/** The next round number at or above `max` whose half is a whole number too. */
export declare function niceMax(max: number): number;
interface Note {
    text: string;
    link?: {
        href: string;
        label: string;
    };
}
/** What the numbers ask the reader to do, most urgent first. */
export declare function usageNotes(input: UsageSectionInput): Note[];
export declare function renderUsageSection(input: UsageSectionInput): string;
export {};
