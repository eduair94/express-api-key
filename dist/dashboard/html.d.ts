/**
 * Small HTML helpers shared by the dashboard's server-rendered sections.
 */
/** Text safe inside HTML content and quoted attributes. */
export declare function escapeHtml(text: string): string;
/** "$19.00"; "—" for anything that is not a number. */
export declare function formatMoney(x: unknown): string;
/** "October 13, 2026" — in UTC, the clock the subscription service keeps. */
export declare function formatUtcDate(x: string | null): string;
/** The white card every dashboard section sits in. */
export declare const CARD_CLASS = "bg-white dark:bg-slate-800 rounded-xl p-6 border border-slate-200 dark:border-slate-700 mb-6 animate-fade-in";
/** "12,345". */
export declare function formatCount(x: number): string;
/** "72%", "0.4%", "<0.1%"; "—" when there is nothing to divide by. */
export declare function formatShare(part: number, whole: number): string;
