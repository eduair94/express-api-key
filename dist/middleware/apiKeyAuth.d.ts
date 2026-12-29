import { Request, Response } from "express";
import { Mongoose } from "mongoose";
import { type KeyringOptions } from '../keyring';
import { IApiKey } from "../models/ApiKey";
import { UsageAccountingOptions } from '../usageAccounting';
import type { UsageAnalytics } from '../usageAnalytics';
import { type ChargeMode, type ChargeOptions } from './reserveCharge';
export interface ApiKeyMiddlewareOptions {
    headerName?: string;
    exposeStatsEndpoint?: boolean;
    statsEndpointPath?: string;
    countOnly200?: boolean;
    /**
     * `reserve` takes the credits of a call before serving it, so calls made at
     * the same moment never pass the balance (default: `finish`, one credit when
     * the answer has finished). An answer that is not charged gets them back:
     * the same rules as `finish`, and never for a 5xx.
     */
    chargeMode?: ChargeMode;
    /** What a call costs in `reserve` mode (default: 1). */
    charge?: ChargeOptions;
    /**
     * Access keys: up to 10 more keys that spend the balance of one, made and
     * stopped by its holder in the panel (`<dashboardPath>/api/access-keys`).
     * With `mainKeys: 'hashed'` the keys that are sold are not readable in the
     * database either. A key with `active: false` is refused, with all of its own.
     */
    keyring?: KeyringOptions;
    /** Trusted synchronous response policy. Explicit true skips both quota and debit accounting. */
    usageExempt?: (req: Request, res: Response) => boolean;
    /** Optional internal debit accounting; does not change which responses cost a credit. */
    usageAccounting?: UsageAccountingOptions;
    /**
     * Per-key usage analytics (`createUsageAnalytics`): every call is counted by
     * endpoint, outcome, country and response time, and the dashboard shows a
     * "Usage" section with a CSV download. The application keeps the instance
     * to `flush()` it before the process ends.
     */
    usageAnalytics?: UsageAnalytics;
    exposeDashboard?: boolean;
    dashboardPath?: string;
    /**
     * Shared with an application that shows these keys in a panel of its own,
     * over `<dashboardPath>/api/*` (see keyApi.ts). With it, the limit of
     * unknown keys counts each visitor of that panel instead of the panel.
     * Default: made from `subscriptionInternalSecret` (portalSecretFrom).
     */
    portalSecret?: string;
    /**
     * Path where the holder of a key reads its balance and use as JSON, free of
     * charge and also with a key that ended (e.g. "/usage"). Needs `exposeDashboard`.
     */
    usagePath?: string;
    /** The page where a person sees the key, named in that answer. */
    panelUrl?: string;
    docsUrl?: string;
    sessionSecret?: string;
    sessionExpiry?: number;
    exposeStatusPage?: boolean;
    statusPagePath?: string;
    /** Enable the customer Subscription panel + manage routes on the dashboard. */
    subscriptionsEnabled?: boolean;
    /** Base URL of the paylix-subscription API (e.g. https://whatsapp-sub.checkleaked.com). */
    subscriptionApiBaseUrl?: string;
    /** Shared secret sent as x-internal-secret to the subscription API. */
    subscriptionInternalSecret?: string;
    /**
     * Show the key's payments ("Purchases") with a PDF receipt for each, read
     * from the subscription API (`GET /api/purchases`). Default: on whenever
     * subscriptionApiBaseUrl is set.
     */
    purchaseHistoryEnabled?: boolean;
    /**
     * Checkout page that renews keys (e.g. https://whatsapp-sub.checkleaked.com/).
     * When set, the dashboard shows "Add credits" / "Renew now" links to
     * `<renewUrl>?mode=renew#key=<key>` and, with subscriptionsEnabled, a
     * "Turn on auto-renew" link (`&autorenew=1`). The key travels in the URL
     * fragment, which browsers never send to a server. Unset = no such links.
     */
    renewUrl?: string;
}
export declare function createApiKeyMiddlewareWithConnection(mongoose: Mongoose, options?: ApiKeyMiddlewareOptions): import("express-serve-static-core").Router;
/**
 * Options for renewing an API key's quota and expiration.
 */
export interface RenewalOptions {
    /** Number of requests to ADD to the current per-key maxMonthlyUsage */
    additionalRequests: number;
    /** Days to extend the key's expiration (default: 30) */
    additionalDays?: number;
    /** Whether to reset requestCountMonth to 0 (default: false — only resets automatically if the key is expired) */
    resetUsageCount?: boolean;
}
/**
 * Creates a renewal function bound to a Mongoose connection.
 * The returned function can be called from external services (e.g. payment webhook handlers)
 * to safely extend a key's quota and expiration.
 *
 * @example
 * ```ts
 * const renewApiKey = createRenewalFunction(mongoose);
 *
 * // In a payment webhook handler:
 * const renewed = await renewApiKey('user-api-key-here', {
 *   additionalRequests: 500000,
 *   additionalDays: 30,
 * });
 * ```
 *
 * With `keyring.mainKeys: 'hashed'`, pass the same `keyring`: `createRenewalFunction(mongoose, { keyring })`.
 */
export declare function createRenewalFunction(mongoose: Mongoose, { keyring }?: Pick<ApiKeyMiddlewareOptions, 'keyring'>): (key: string, options: RenewalOptions) => Promise<(import("mongoose").Document<unknown, {}, Omit<IApiKey, "usageAccounting">, {}, import("mongoose").DefaultSchemaOptions> & Omit<IApiKey, "usageAccounting"> & Required<{
    _id: import("mongoose").Types.ObjectId;
}> & {
    __v: number;
} & {
    id: string;
}) | null>;
