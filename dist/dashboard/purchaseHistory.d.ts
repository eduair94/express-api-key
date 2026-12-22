/**
 * Pure renderer for the dashboard's "Purchases" section: every payment on the
 * key (first purchase and renewals) with a link to its PDF receipt. No IO:
 * the middleware fetches `GET /api/purchases` from the subscription service,
 * `parsePurchaseHistory` reads it, this draws it.
 */
export interface PurchaseRow {
    invoiceId: string;
    purchasedAt: string;
    description: string;
    amount: number;
    paymentMethod: string;
}
/** Receipt numbers the service issues; anything else gets no receipt link. */
export declare const RECEIPT_ID: RegExp;
/**
 * The rows of a `GET /api/purchases` answer, or null when the answer is not
 * one (the section is then left out rather than shown wrong).
 */
export declare function parsePurchaseHistory(json: unknown): PurchaseRow[] | null;
/** The receipt download route for one purchase, under the dashboard. */
export declare function receiptHref(dashboardPath: string, invoiceId: string): string;
/**
 * The "Purchases" card, or '' when the history could not be read (the
 * dashboard then simply has no such section).
 */
export declare function renderPurchaseHistory(rows: PurchaseRow[] | null, dashboardPath: string): string;
