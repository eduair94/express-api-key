"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createApiKeyMiddlewareWithConnection = createApiKeyMiddlewareWithConnection;
exports.createRenewalFunction = createRenewalFunction;
const cookie_parser_1 = __importDefault(require("cookie-parser"));
const express_1 = require("express");
const path_1 = require("path");
const dashboard_1 = require("../dashboard");
const renewLinks_1 = require("../dashboard/renewLinks");
const purchaseHistory_1 = require("../dashboard/purchaseHistory");
const subscriptionPanel_1 = require("../dashboard/subscriptionPanel");
const usageSection_1 = require("../dashboard/usageSection");
const usageSummary_1 = require("../dashboard/usageSummary");
const keyring_1 = require("../keyring");
const ApiKey_1 = require("../models/ApiKey");
const Role_1 = require("../models/Role");
const usageAccounting_1 = require("../usageAccounting");
const reservations_1 = require("../reservations");
const keyApi_1 = require("./keyApi");
const pacing_1 = require("./pacing");
const reserveCharge_1 = require("./reserveCharge");
const panelRequest_1 = require("../panelRequest");
function getOrCreateModel(mongoose, name, schema) {
    return mongoose.models[name] || mongoose.model(name, schema);
}
function isKeyExpired(keyDoc, now) {
    if (keyDoc.expiresAt)
        return now > new Date(keyDoc.expiresAt);
    if (typeof keyDoc.daysValid === "number" && keyDoc.requestCountStart) {
        return now.getTime() > new Date(keyDoc.requestCountStart).getTime()
            + keyDoc.daysValid * 24 * 60 * 60 * 1000;
    }
    return false;
}
// Mongoose can hydrate an absent field with a default (notably daysValid=30).
// Compare its stored absence, not the hydrated default, in a reset's CAS.
function observedQuotaField(keyDoc, field) {
    const value = keyDoc.get(field);
    if (keyDoc.$isDefault(field) || value === undefined)
        return { $exists: false };
    // Explicit null and missing can differ: daysValid=null disables relative
    // expiration, whereas a missing daysValid hydrates to the 30-day default.
    return value === null ? { $eq: null, $exists: true } : value;
}
/**
 * One server-side call to the subscription service on behalf of a signed-in
 * key: the shared secret and the key in headers, a hard timeout. null on a
 * network error or timeout; the caller reads the response (body included)
 * before `done()` clears the timer.
 */
async function subscriptionServiceCall(baseUrl, internalSecret, apiKey, path, timeoutMs, init = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const done = () => clearTimeout(timeout);
    try {
        const res = await fetch(`${baseUrl}${path}`, {
            method: init.method || "GET",
            headers: {
                ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
                "x-internal-secret": internalSecret,
                "x-api-key": apiKey,
            },
            ...(init.body !== undefined ? { body: init.body } : {}),
            signal: controller.signal,
        });
        return { res, done };
    }
    catch (_a) {
        return { res: null, done };
    }
}
async function fetchSubscriptionPanel(baseUrl, internalSecret, apiKey, dashboardPath, 
/** Checkout link that starts auto-renew for this key; null = none configured. */
autoRenewUrl) {
    if (!baseUrl)
        return "";
    const { res, done } = await subscriptionServiceCall(baseUrl, internalSecret, apiKey, "/api/subscription/status", 5000);
    try {
        if (!res || !res.ok)
            return "";
        return (0, subscriptionPanel_1.renderSubscriptionPanel)((0, subscriptionPanel_1.parseSubscriptionStatus)(await res.json()), dashboardPath, autoRenewUrl);
    }
    catch (_a) {
        return ""; // timeout/abort while reading, or bad JSON — never break the dashboard
    }
    finally {
        done();
    }
}
/** The "Purchases" section, or "" when the service cannot say. */
async function fetchPurchaseHistory(baseUrl, internalSecret, apiKey, dashboardPath) {
    if (!baseUrl)
        return "";
    const { res, done } = await subscriptionServiceCall(baseUrl, internalSecret, apiKey, "/api/purchases", 5000);
    try {
        if (!res || !res.ok)
            return "";
        return (0, purchaseHistory_1.renderPurchaseHistory)((0, purchaseHistory_1.parsePurchaseHistory)(await res.json()), dashboardPath);
    }
    catch (_a) {
        return "";
    }
    finally {
        done();
    }
}
function sendDashboardCss(res) {
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.sendFile((0, path_1.join)(__dirname, "..", "dashboard", "templates", "dashboard.css"));
}
/** Both usage records of one key (see dashboard/usageSummary). */
async function readUsage(model, analytics, keyId, now) {
    var _a;
    const [days, recordingSince, stored] = await Promise.all([
        analytics.read(keyId, now),
        analytics.recordingSince(now),
        // Deliberate: this field is hidden from ordinary reads of the key.
        model.collection.findOne({ _id: keyId }, { projection: { usageAccounting: 1, createdAt: 1 } }),
    ]);
    const accounting = ((_a = stored === null || stored === void 0 ? void 0 : stored.usageAccounting) !== null && _a !== void 0 ? _a : null);
    const keyCreatedAt = (stored === null || stored === void 0 ? void 0 : stored.createdAt) instanceof Date ? stored.createdAt : null;
    return { days, accounting, recordingSince, keyCreatedAt, options: analytics.options };
}
/** The "Usage" section, or "" when the records cannot be read. */
async function fetchUsageSection(model, analytics, keyId, page) {
    try {
        const now = new Date();
        const usage = await readUsage(model, analytics, keyId, now);
        return (0, usageSection_1.renderUsageSection)({
            summary: (0, usageSummary_1.summarizeUsage)({ ...usage, range: (0, usageSummary_1.parseUsageRange)(page.days), now }),
            forecast: (0, usageSummary_1.forecastUsage)({ ...usage, now, remaining: page.remaining, endsAt: page.endsAt }),
            labels: analytics.options.labels,
            dashboardPath: page.dashboardPath,
            renewLink: page.renewLink,
            balanceCarriesOver: page.balanceCarriesOver,
            minIntervalSeconds: page.minIntervalSeconds,
        });
    }
    catch (_a) {
        return ""; // never break the dashboard over its statistics
    }
}
/** A filename the receipt download may carry; anything else is replaced. */
const RECEIPT_DISPOSITION = /^attachment; filename="[A-Za-z0-9._-]{1,100}\.pdf"$/;
/** One purchase's PDF, for the key that paid it. */
async function fetchReceipt(baseUrl, internalSecret, apiKey, invoiceId) {
    if (!purchaseHistory_1.RECEIPT_ID.test(invoiceId))
        return "missing";
    const { res, done } = await subscriptionServiceCall(baseUrl, internalSecret, apiKey, `/api/purchases/${encodeURIComponent(invoiceId)}/receipt`, 15000);
    try {
        if ((res === null || res === void 0 ? void 0 : res.status) === 404)
            return "missing";
        // The service does not know this key at all: an internal or legacy key it never sold.
        if ((res === null || res === void 0 ? void 0 : res.status) === 401 || (res === null || res === void 0 ? void 0 : res.status) === 403)
            return "unsold";
        const type = (res === null || res === void 0 ? void 0 : res.headers.get("content-type")) || "";
        if (!(res === null || res === void 0 ? void 0 : res.ok) || !type.startsWith("application/pdf"))
            return "unavailable";
        const disposition = res.headers.get("content-disposition") || "";
        return {
            pdf: Buffer.from(await res.arrayBuffer()),
            disposition: RECEIPT_DISPOSITION.test(disposition) ? disposition : 'attachment; filename="receipt.pdf"',
        };
    }
    catch (_a) {
        return "unavailable";
    }
    finally {
        done();
    }
}
/** Stopping a renewal waits for PayPal, which can take 25 seconds. */
const CANCEL_PATIENCE_MS = 28000;
/** One call to the service whose answer is JSON; null when there was none. */
async function askService(baseUrl, internalSecret, apiKey, path, timeoutMs, init = {}) {
    const { res, done } = await subscriptionServiceCall(baseUrl, internalSecret, apiKey, path, timeoutMs, init);
    try {
        return res ? { status: res.status, body: await res.json() } : null;
    }
    catch (_a) {
        return null;
    }
    finally {
        done();
    }
}
/**
 * In-memory pacing map: stored key → its next free slot (epoch ms, see pacing.ts).
 *
 * Because Node.js executes synchronous code on a single thread, checking
 * and setting this map is atomic — no two concurrent requests can both
 * read a stale value.  This eliminates the TOCTOU race condition that
 * exists when relying solely on a MongoDB read-then-check pattern.
 *
 * Memory is bounded by the number of unique API keys (one number per key).
 */
const nextSlotMap = new Map();
function createApiKeyMiddlewareWithConnection(mongoose, options = {}) {
    var _a, _b, _c, _d, _e, _f, _g;
    const ApiKeyModel = getOrCreateModel(mongoose, "ApiKey", ApiKey_1.ApiKeySchema);
    const RoleModel = getOrCreateModel(mongoose, "Role", Role_1.RoleSchema);
    const headerName = options.headerName || "x-api-key";
    const exposeStats = (_a = options.exposeStatsEndpoint) !== null && _a !== void 0 ? _a : false;
    const statsPath = options.statsEndpointPath || "/api-key-stats";
    const countOnly200 = (_b = options.countOnly200) !== null && _b !== void 0 ? _b : true; // Default to only counting 200 status
    const keyring = options.keyring && new keyring_1.Keyring(mongoose, ApiKeyModel, options.keyring);
    const findKey = async (sent) => {
        if (keyring)
            return keyring.find(sent);
        const key = await ApiKeyModel.findOne({ key: sent }).select('-usageAccounting');
        return key && { key };
    };
    const usageAccounting = (0, usageAccounting_1.configureUsageAccounting)(options.usageAccounting);
    const usageAnalytics = options.usageAnalytics;
    let lastDebitWarningAt = -Infinity;
    // Fixed labels only: driver errors may contain keys, URLs or payloads.
    // Bound warning volume during a database outage.
    const warn = (label) => {
        const warningAt = Date.now();
        if (warningAt - lastDebitWarningAt < 60000)
            return;
        lastDebitWarningAt = warningAt;
        console.warn(`[express-api-key] ${label}`);
    };
    const reserve = (0, reserveCharge_1.configureCharge)(options.chargeMode, options.charge, warn);
    if (reserve)
        (0, reservations_1.startReservationSweep)(mongoose, ApiKeyModel, Math.min(reserve.holdMs, 60000));
    const exposeDashboard = (_c = options.exposeDashboard) !== null && _c !== void 0 ? _c : false;
    const dashboardPath = options.dashboardPath || "/dashboard";
    const docsUrl = options.docsUrl || "/docs";
    const sessionExpiry = (_d = options.sessionExpiry) !== null && _d !== void 0 ? _d : 24 * 60 * 60 * 1000; // 24 hours default
    const exposeStatusPage = (_e = options.exposeStatusPage) !== null && _e !== void 0 ? _e : false;
    const statusPagePath = options.statusPagePath || "/status";
    const subscriptionsEnabled = (_f = options.subscriptionsEnabled) !== null && _f !== void 0 ? _f : false;
    const subscriptionApiBaseUrl = (options.subscriptionApiBaseUrl || "").replace(/\/+$/, "");
    const subscriptionInternalSecret = options.subscriptionInternalSecret || "";
    const purchaseHistoryEnabled = ((_g = options.purchaseHistoryEnabled) !== null && _g !== void 0 ? _g : true) && !!subscriptionApiBaseUrl;
    const renewUrl = options.renewUrl || "";
    // Where a refused call can buy more. Never with the key: an answer does not repeat it.
    const topUpUrl = (0, renewLinks_1.buildRenewUrl)(renewUrl, "probe") ? renewUrl : null;
    if (renewUrl && !topUpUrl) {
        console.warn("[express-api-key] renewUrl is not an http(s) URL — the dashboard shows no renewal links.");
    }
    if (subscriptionsEnabled && !subscriptionApiBaseUrl) {
        console.warn("[express-api-key] subscriptionsEnabled is true but subscriptionApiBaseUrl is empty — the Subscription panel will not render.");
    }
    const router = (0, express_1.Router)();
    // Set session secret if provided
    if (options.sessionSecret) {
        (0, dashboard_1.setSessionSecret)(options.sessionSecret);
    }
    // Initialize session store with MongoDB connection for persistence
    if (exposeDashboard && !(keyring === null || keyring === void 0 ? void 0 : keyring.hashed)) {
        (0, dashboard_1.initSessionStore)(mongoose);
    }
    // Add cookie parser for dashboard session support
    if (exposeDashboard) {
        router.use((0, cookie_parser_1.default)());
        router.use((0, express_1.json)());
        router.use((0, express_1.urlencoded)({ extended: true }));
    }
    // Built-in stats endpoint
    if (exposeStats) {
        router.get(statsPath, async (req, res) => {
            var _a, _b, _c, _d, _e;
            const apiKey = req.header(headerName);
            const sent = keyring && await keyring.find(apiKey !== null && apiKey !== void 0 ? apiKey : "");
            if (sent === null || sent === void 0 ? void 0 : sent.accessId)
                return res.status(403).json(keyApi_1.ACCESS_KEY_REFUSED);
            if ((sent === null || sent === void 0 ? void 0 : sent.key.get("active")) === false)
                return res.status(401).json({ error: "Invalid API key" });
            const apiKeyDoc = keyring
                ? (_a = sent === null || sent === void 0 ? void 0 : sent.key) !== null && _a !== void 0 ? _a : null : await ApiKeyModel.findOne({ key: apiKey }).select('-usageAccounting');
            const roleInfo = apiKeyDoc ? await RoleModel.findOne({ name: apiKeyDoc.role }) : null;
            if (!apiKeyDoc) {
                return res.status(404).json({ error: "API key not found" });
            }
            // Effective expiration: per-key expiresAt > daysValid calculation
            let expiresAt = null;
            if (apiKeyDoc.expiresAt) {
                expiresAt = new Date(apiKeyDoc.expiresAt);
            }
            else {
                const start = apiKeyDoc.requestCountStart;
                if (start && typeof apiKeyDoc.daysValid === "number") {
                    expiresAt = new Date(new Date(start).getTime() + apiKeyDoc.daysValid * 24 * 60 * 60 * 1000);
                }
            }
            // Effective cap: per-key override > role > default
            const effectiveCap = (_c = (_b = apiKeyDoc.maxMonthlyUsage) !== null && _b !== void 0 ? _b : roleInfo === null || roleInfo === void 0 ? void 0 : roleInfo.maxMonthlyUsage) !== null && _c !== void 0 ? _c : 10000;
            // Quota reset window: only role-based keys auto-reset every 30d.
            // Per-key paid quotas never auto-reset → resetAt is null.
            let resetAt = null;
            if (!apiKeyDoc.maxMonthlyUsage && apiKeyDoc.requestCountStart) {
                resetAt = new Date(new Date(apiKeyDoc.requestCountStart).getTime() + 30 * 24 * 60 * 60 * 1000);
            }
            // Status state machine — separate from timestamp
            const now = new Date();
            let status = "active";
            if (!apiKeyDoc.requestCountStart) {
                status = "unused";
            }
            else if (expiresAt && now > expiresAt) {
                status = "expired";
            }
            const requestRemaining = Math.max(0, effectiveCap - ((_d = apiKeyDoc.requestCountMonth) !== null && _d !== void 0 ? _d : 0));
            // Seconds-until-reset (RapidAPI convention). Null when N/A.
            const requestReset = resetAt
                ? Math.max(0, Math.floor((resetAt.getTime() - now.getTime()) / 1000))
                : null;
            // Mirror RapidAPI headers so consumers can use one code path
            res.setHeader("x-ratelimit-requests-limit", String(effectiveCap));
            res.setHeader("x-ratelimit-requests-remaining", String(requestRemaining));
            if (requestReset !== null) {
                res.setHeader("x-ratelimit-requests-reset", String(requestReset));
            }
            return res.json({
                key: keyring ? apiKeyDoc.keyShown || (0, panelRequest_1.shownKey)(apiKeyDoc.key) : apiKeyDoc.key,
                role: apiKeyDoc.role,
                status,
                // New canonical fields — always typed consistently
                requestLimit: effectiveCap,
                requestRemaining,
                requestReset, // seconds | null
                resetAt: resetAt ? resetAt.toISOString() : null, // ISO | null
                expiresAt: expiresAt ? expiresAt.toISOString() : null, // ISO | null
                lastUsedAt: apiKeyDoc.lastUsedAt
                    ? new Date(apiKeyDoc.lastUsedAt).toISOString()
                    : null,
                requestCountMonth: (_e = apiKeyDoc.requestCountMonth) !== null && _e !== void 0 ? _e : 0,
                requestCountStart: apiKeyDoc.requestCountStart
                    ? new Date(apiKeyDoc.requestCountStart).toISOString()
                    : null,
                // Legacy field kept for back-compat with old consumers.
                // Same type as expiresAt above (no human-text sentinel).
                maxMonthlyUsage: effectiveCap,
                roleInfo,
            });
        });
    }
    // Dashboard UI endpoints with session-based authentication
    if (exposeDashboard) {
        const sessionOptions = {
            sessionExpiry,
            cookiePath: dashboardPath,
        };
        // The pages keep the key that was typed in a session. An application that
        // stores no readable key does not mount them, only the JSON of its panel.
        const pages = (keyring === null || keyring === void 0 ? void 0 : keyring.hashed) ? (0, express_1.Router)() : router;
        // The stylesheet every dashboard page links to.
        pages.get(`${dashboardPath}/css`, (_req, res) => sendDashboardCss(res));
        // Login page (GET) - show login form or redirect to dashboard if already logged in
        pages.get(`${dashboardPath}/login`, async (req, res) => {
            const sessionApiKey = await (0, dashboard_1.getSessionApiKey)(req, sessionOptions);
            if (sessionApiKey) {
                // Already logged in, redirect to dashboard
                return res.redirect(dashboardPath);
            }
            res.setHeader("Content-Type", "text/html");
            return res.send((0, dashboard_1.renderLoginPage)({ dashboardPath }));
        });
        // Login handler (POST) - validate API key and create session
        pages.post(`${dashboardPath}/login`, async (req, res) => {
            var _a;
            // A plain string only: the body parsers turn `apiKey[$regex]=…` into an
            // operator object, and findOne({ key: <object> }) matched stored keys —
            // a 500/401 difference that read them out one character at a time.
            const raw = (_a = req.body) === null || _a === void 0 ? void 0 : _a.apiKey;
            const apiKey = typeof raw === "string" ? raw.trim() : "";
            if (!apiKey || apiKey.length > 200) {
                res.setHeader("Content-Type", "text/html");
                return res.status(400).send((0, dashboard_1.renderLoginPage)({
                    error: 'API key is required',
                    dashboardPath
                }));
            }
            const apiKeyDoc = await ApiKeyModel.findOne({ key: apiKey }).select('-usageAccounting');
            if (!apiKeyDoc) {
                res.setHeader("Content-Type", "text/html");
                return res.status(401).send((0, dashboard_1.renderLoginPage)({
                    error: 'Invalid API key. Please check your key and try again.',
                    dashboardPath
                }));
            }
            // Create session and redirect to dashboard
            await (0, dashboard_1.createSession)(res, apiKey, sessionOptions);
            return res.redirect(dashboardPath);
        });
        // Logout handler - destroy session and redirect to login
        pages.get(`${dashboardPath}/logout`, async (req, res) => {
            await (0, dashboard_1.destroySession)(req, res, sessionOptions);
            return res.redirect(`${dashboardPath}/login`);
        });
        // Main dashboard route - requires valid session
        pages.get(dashboardPath, async (req, res) => {
            var _a;
            var _b, _c, _d, _e, _f, _g, _h, _j;
            // Check for session-based authentication first
            let apiKey = await (0, dashboard_1.getSessionApiKey)(req, sessionOptions);
            // Fallback to header-based auth for API clients
            if (!apiKey) {
                apiKey = req.header(headerName) || null;
            }
            if (!apiKey) {
                // No session or header - redirect to login
                return res.redirect(`${dashboardPath}/login`);
            }
            const apiKeyDoc = await ApiKeyModel.findOne({ key: apiKey }).select('-usageAccounting');
            if (!apiKeyDoc) {
                // Invalid key - destroy any existing session and redirect to login
                await (0, dashboard_1.destroySession)(req, res, sessionOptions);
                return res.redirect(`${dashboardPath}/login`);
            }
            const roleInfo = apiKeyDoc.role ? await RoleModel.findOne({ name: apiKeyDoc.role }) : null;
            // Effective expiration: per-key expiresAt > daysValid calculation
            let keyExpiresAt = null;
            if (apiKeyDoc.expiresAt) {
                keyExpiresAt = new Date(apiKeyDoc.expiresAt);
            }
            else {
                const start = apiKeyDoc.requestCountStart;
                if (start && apiKeyDoc.daysValid) {
                    keyExpiresAt = new Date(new Date(start).getTime() + apiKeyDoc.daysValid * 24 * 60 * 60 * 1000);
                }
                else {
                    keyExpiresAt = "Api key not used yet";
                }
            }
            // Convert roleInfo to plain object with allowedEndpoints
            const roleData = roleInfo ? roleInfo.toObject() : null;
            const dashboardData = {
                key: apiKeyDoc.key,
                role: apiKeyDoc.role,
                requestCountMonth: (_b = apiKeyDoc.requestCountMonth) !== null && _b !== void 0 ? _b : null,
                requestCountStart: (_c = apiKeyDoc.requestCountStart) !== null && _c !== void 0 ? _c : null,
                lastUsedAt: (_d = apiKeyDoc.lastUsedAt) !== null && _d !== void 0 ? _d : null,
                keyExpiresAt,
                roleInfo: roleData ? {
                    name: roleData.name,
                    maxMonthlyUsage: (_e = apiKeyDoc.maxMonthlyUsage) !== null && _e !== void 0 ? _e : roleData.maxMonthlyUsage,
                    minIntervalSeconds: (_f = apiKeyDoc.minIntervalSeconds) !== null && _f !== void 0 ? _f : roleData.minIntervalSeconds,
                    allowedEndpoints: roleData.allowedEndpoints,
                } : null,
                daysValid: (_g = apiKeyDoc.daysValid) !== null && _g !== void 0 ? _g : null,
                createdAt: (_h = apiKeyDoc.createdAt) !== null && _h !== void 0 ? _h : null,
                hasPerKeyQuota: !!apiKeyDoc.maxMonthlyUsage,
                // `active: false` = revoked by the application (refunded, charged
                // back). Not a field this package declares or enforces; read as stored.
                revoked: apiKeyDoc.get("active") === false,
            };
            // Compute additional dashboard metrics
            const computedData = (0, dashboard_1.computeDashboardData)(dashboardData);
            const [usageSection, subscriptionSection, purchaseSection] = await Promise.all([
                usageAnalytics
                    ? fetchUsageSection(ApiKeyModel, usageAnalytics, apiKeyDoc._id, {
                        days: req.query.days,
                        remaining: computedData.remaining,
                        endsAt: computedData.renewalDate
                            ? new Date(computedData.renewalDate)
                            : keyExpiresAt instanceof Date ? keyExpiresAt : null,
                        dashboardPath,
                        renewLink: dashboardData.revoked ? null : (0, renewLinks_1.buildRenewUrl)(renewUrl, apiKey),
                        // Purchased requests stay on the key; a role quota refills instead.
                        balanceCarriesOver: !!dashboardData.hasPerKeyQuota,
                        minIntervalSeconds: (_j = (_a = dashboardData.roleInfo) === null || _a === void 0 ? void 0 : _a.minIntervalSeconds) !== null && _j !== void 0 ? _j : 2,
                    })
                    : Promise.resolve(""),
                subscriptionsEnabled
                    ? fetchSubscriptionPanel(subscriptionApiBaseUrl, subscriptionInternalSecret, apiKey, dashboardPath, 
                    // Nothing is sold on a revoked key: no "Turn on auto-renew".
                    dashboardData.revoked
                        ? null
                        : (0, renewLinks_1.buildRenewUrl)(renewUrl, apiKey, { autoRenew: true, src: "dashboard_autorenew" }))
                    : Promise.resolve(""),
                purchaseHistoryEnabled
                    ? fetchPurchaseHistory(subscriptionApiBaseUrl, subscriptionInternalSecret, apiKey, dashboardPath)
                    : Promise.resolve(""),
            ]);
            computedData.usageSection = usageSection;
            computedData.subscriptionSection = subscriptionSection;
            computedData.purchaseSection = purchaseSection;
            res.setHeader("Content-Type", "text/html");
            // The page holds the key itself: never cached, never stored by a proxy.
            res.setHeader("Cache-Control", "no-store");
            return res.send((0, dashboard_1.renderDashboard)(computedData, dashboardPath, docsUrl, renewUrl || undefined));
        });
        if (usageAnalytics) {
            // The same numbers per day and endpoint, for a spreadsheet.
            pages.get(`${dashboardPath}/usage.csv`, async (req, res) => {
                const apiKey = (await (0, dashboard_1.getSessionApiKey)(req, sessionOptions)) || req.header(headerName) || null;
                const keyDoc = apiKey ? await ApiKeyModel.findOne({ key: apiKey }).select('_id') : null;
                if (!keyDoc)
                    return res.redirect(`${dashboardPath}/login`);
                res.setHeader("Cache-Control", "no-store");
                try {
                    const now = new Date();
                    const range = (0, usageSummary_1.parseUsageRange)(req.query.days);
                    const csv = (0, usageSummary_1.usageCsv)({ ...(await readUsage(ApiKeyModel, usageAnalytics, keyDoc._id, now)), range, now });
                    res.setHeader("Content-Type", "text/csv; charset=utf-8");
                    res.setHeader("Content-Disposition", `attachment; filename="usage-${range}-days-${now.toISOString().slice(0, 10)}.csv"`);
                    return res.send(csv);
                }
                catch (_a) {
                    return res.status(503).type("html").send((0, dashboard_1.renderErrorPage)({
                        title: "Usage unavailable",
                        icon: "📊",
                        heading: "Usage unavailable",
                        message: "The usage file could not be prepared right now. Please try again in a minute.",
                    }));
                }
            });
        }
        if (subscriptionsEnabled) {
            pages.post(`${dashboardPath}/subscription/change`, async (req, res) => {
                var _a;
                const apiKey = await (0, dashboard_1.getSessionApiKey)(req, sessionOptions);
                if (!apiKey)
                    return res.redirect(`${dashboardPath}/login`);
                const { res: r, done } = await subscriptionServiceCall(subscriptionApiBaseUrl, subscriptionInternalSecret, apiKey, "/api/subscription/change", 10000, { method: "POST", body: JSON.stringify({ requestsAmount: Number((_a = req.body) === null || _a === void 0 ? void 0 : _a.requestsAmount) }) });
                try {
                    const j = r ? (await r.json()) : null;
                    // Price increases require PayPal re-approval: send the buyer there.
                    if (j && j.approveUrl)
                        return res.redirect(j.approveUrl);
                }
                catch (_b) {
                    // fall through to dashboard
                }
                finally {
                    done();
                }
                return res.redirect(dashboardPath);
            });
            pages.post(`${dashboardPath}/subscription/cancel`, async (req, res) => {
                const apiKey = await (0, dashboard_1.getSessionApiKey)(req, sessionOptions);
                if (!apiKey)
                    return res.redirect(`${dashboardPath}/login`);
                // A failure is ignored: the webhook applies grace; the user can retry.
                const { done } = await subscriptionServiceCall(subscriptionApiBaseUrl, subscriptionInternalSecret, apiKey, "/api/subscription/cancel", 10000, { method: "POST", body: "{}" });
                done();
                return res.redirect(dashboardPath);
            });
        }
        if (purchaseHistoryEnabled) {
            // One purchase's PDF receipt, fetched for the signed-in key only.
            pages.get(`${dashboardPath}/receipts/:invoiceId`, async (req, res) => {
                const apiKey = (await (0, dashboard_1.getSessionApiKey)(req, sessionOptions)) || req.header(headerName) || null;
                if (!apiKey)
                    return res.redirect(`${dashboardPath}/login`);
                res.setHeader("Cache-Control", "no-store");
                const failure = (status, heading, message) => res
                    .status(status)
                    .type("html")
                    .send((0, dashboard_1.renderErrorPage)({ title: heading, icon: "🧾", heading, message }));
                const receipt = await fetchReceipt(subscriptionApiBaseUrl, subscriptionInternalSecret, apiKey, String(req.params.invoiceId || ""));
                if (receipt === "missing") {
                    return failure(404, "Receipt not found", "This key has no payment with that receipt number.");
                }
                // Retrying cannot help, so say so.
                if (receipt === "unsold") {
                    return failure(404, "No receipts for this key", "Receipts are available for keys bought through checkout.");
                }
                if (receipt === "unavailable") {
                    return failure(502, "Receipt unavailable", "The receipt could not be prepared right now. Please try again in a minute.");
                }
                res.setHeader("Content-Type", "application/pdf");
                res.setHeader("Content-Disposition", receipt.disposition);
                res.setHeader("X-Content-Type-Options", "nosniff");
                return res.send(receipt.pdf);
            });
        }
        const ask = (path, timeoutMs = 5000, init) => (apiKey) => askService(subscriptionApiBaseUrl, subscriptionInternalSecret, apiKey, path, timeoutMs, init);
        (0, keyApi_1.mountKeyApi)(router, {
            base: `${dashboardPath}/api`,
            usagePath: options.usagePath,
            panelUrl: options.panelUrl,
            headerName,
            findKey,
            keyring,
            roles: RoleModel,
            portalSecret: options.portalSecret || (0, panelRequest_1.portalSecretFrom)(subscriptionInternalSecret),
            usage: usageAnalytics && ((keyId, now) => readUsage(ApiKeyModel, usageAnalytics, keyId, now)),
            ...(purchaseHistoryEnabled && {
                purchases: ask("/api/purchases"),
                receipt: (apiKey, invoiceId) => fetchReceipt(subscriptionApiBaseUrl, subscriptionInternalSecret, apiKey, invoiceId),
            }),
            ...(subscriptionsEnabled && subscriptionApiBaseUrl && {
                renewal: {
                    status: ask("/api/subscription/status"),
                    cancel: ask("/api/subscription/cancel", CANCEL_PATIENCE_MS, { method: "POST", body: "{}" }),
                },
            }),
        });
    }
    // Public status page - no authentication required
    if (exposeStatusPage) {
        // Serve CSS for status page
        router.get(`${statusPagePath}/css`, (_req, res) => sendDashboardCss(res));
        router.get(statusPagePath, async (req, res) => {
            const roles = await RoleModel.find({}).lean();
            res.setHeader("Content-Type", "text/html");
            return res.send((0, dashboard_1.renderStatusPage)(roles, statusPagePath));
        });
    }
    // Main middleware
    const apiKeyAuthMiddleware = async function (req, res, next) {
        var _a, _b, _c, _d, _e, _f;
        const apiKey = req.header(headerName);
        if (!apiKey) {
            return res.status(401).json({ error: "API key missing" });
        }
        // Find API key in MongoDB
        let found = await findKey(apiKey);
        let keyDoc = (_a = found === null || found === void 0 ? void 0 : found.key) !== null && _a !== void 0 ? _a : null;
        let now = new Date();
        let roleConfig = {};
        let resetConflicts = 0;
        // A reset must still own the window and authorization snapshot it read.
        // Otherwise a delayed request could erase a newer debit or undo a renewal.
        // On a CAS miss, reload before checking expiration, role and quota again.
        while (true) {
            // `active: false` was enforced by the applications; with a keyring it is here.
            if (!keyDoc || (keyring && keyDoc.get("active") === false)) {
                return res.status(401).json({ error: "Invalid API key" });
            }
            if (isKeyExpired(keyDoc, new Date())) {
                usageAnalytics === null || usageAnalytics === void 0 ? void 0 : usageAnalytics.refuse(keyDoc._id, 'expired');
                return res.status(401).json({ error: "API key expired" });
            }
            roleConfig = {};
            if (keyDoc.role) {
                const roleDoc = await RoleModel.findOne({ name: keyDoc.role });
                if (roleDoc)
                    roleConfig = roleDoc.toObject();
            }
            now = new Date();
            if (isKeyExpired(keyDoc, now)) {
                usageAnalytics === null || usageAnalytics === void 0 ? void 0 : usageAnalytics.refuse(keyDoc._id, 'expired');
                return res.status(401).json({ error: "API key expired" });
            }
            // Preserve first-use initialization for all keys and rolling 30-day
            // resets only for role quotas. Paid overrides still renew explicitly.
            const needsReset = !keyDoc.requestCountStart || (!keyDoc.maxMonthlyUsage
                && now.getTime() - new Date(keyDoc.requestCountStart).getTime() >= 30 * 24 * 60 * 60 * 1000);
            if (!needsReset)
                break;
            // Bound contention and legacy BSON values that hydrate with a different
            // type. A final fresh read may proceed if another request resolved it.
            if (resetConflicts >= 3) {
                return res.status(503).json({ error: "API key changed; retry request" });
            }
            const reset = await ApiKeyModel.findOneAndUpdate({
                _id: keyDoc._id,
                key: keyDoc.key,
                requestCountStart: observedQuotaField(keyDoc, 'requestCountStart'),
                maxMonthlyUsage: observedQuotaField(keyDoc, 'maxMonthlyUsage'),
                expiresAt: observedQuotaField(keyDoc, 'expiresAt'),
                daysValid: observedQuotaField(keyDoc, 'daysValid'),
                role: observedQuotaField(keyDoc, 'role'),
            }, { $set: { requestCountStart: now, requestCountMonth: 0 } }, { returnDocument: "after", projection: { usageAccounting: 0 } });
            if (reset) {
                keyDoc = reset;
                break;
            }
            resetConflicts++;
            found = await findKey(apiKey);
            keyDoc = (_b = found === null || found === void 0 ? void 0 : found.key) !== null && _b !== void 0 ? _b : null;
        }
        // What finds the document in the updates below. Access keys share it, and so its pace.
        const stored = keyDoc.key;
        // Minimum interval between requests (per-key override > role config > default 2s)
        const minInterval = (_c = keyDoc.minIntervalSeconds) !== null && _c !== void 0 ? _c : (typeof roleConfig.minIntervalSeconds === "number" ? roleConfig.minIntervalSeconds : 2);
        const minIntervalMs = minInterval * 1000;
        const tooFast = (waitMs) => {
            usageAnalytics === null || usageAnalytics === void 0 ? void 0 : usageAnalytics.refuse(keyDoc._id, 'rate');
            const retryAfterMs = Math.max(1, Math.ceil(waitMs));
            res.setHeader("Retry-After", String(Math.ceil(retryAfterMs / 1000)));
            return res.status(429).json({
                error: `Requests must be at least ${minInterval} seconds apart`,
                retryAfterMs,
            });
        };
        // --- In-memory pacing ---
        // Synchronous check + set: immune to TOCTOU because Node.js is
        // single-threaded for synchronous code — no concurrent request can
        // read the map between our check and our set.
        const slotInMemory = nextSlotMap.get(stored);
        const decision = (0, pacing_1.pace)(slotInMemory, now.getTime(), minIntervalMs);
        if (!decision.allowed)
            return tooFast(decision.waitMs);
        nextSlotMap.set(stored, decision.nextSlot);
        // --- Atomic pacing in the database ---
        // Even though the in-memory check covers single-process deployments,
        // this atomic findOneAndUpdate protects multi-process / cluster setups
        // where separate Node.js processes don't share memory. Same rule as
        // pace(): the slot may be used early, and booking it moves it one
        // interval on from itself, not from now.
        const latestSlotAllowed = new Date(now.getTime() + (0, pacing_1.paceToleranceMs)(minIntervalMs));
        const slotFilter = minIntervalMs > 0
            ? { $or: [{ nextSlotAt: null }, { nextSlotAt: { $lte: latestSlotAllowed } }] }
            : {};
        const booked = await ApiKeyModel.findOneAndUpdate({ key: stored, ...slotFilter }, [{ $set: {
                    lastUsedAt: now,
                    nextSlotAt: { $add: [{ $max: ['$nextSlotAt', now] }, minIntervalMs] },
                } }], { returnDocument: "after", updatePipeline: true, projection: { _id: 1 } });
        if (!booked) {
            // Give the slot back, so the next request re-checks cleanly.
            if (slotInMemory !== undefined)
                nextSlotMap.set(stored, slotInMemory);
            else
                nextSlotMap.delete(stored);
            return tooFast(minIntervalMs);
        }
        if (found === null || found === void 0 ? void 0 : found.accessId)
            keyring.touch(found.accessId, now);
        // Monthly cap (per-key override > role config > default 10k)
        const monthlyCap = (_d = keyDoc.maxMonthlyUsage) !== null && _d !== void 0 ? _d : (typeof roleConfig.maxMonthlyUsage === "number" ? roleConfig.maxMonthlyUsage : 10000);
        // Mirror RapidAPI rate-limit headers on every authenticated response.
        // Lets proxy/clients use one code path (header-driven) and skip parsing JSON.
        const remainingBeforeInc = Math.max(0, monthlyCap - ((_e = keyDoc.requestCountMonth) !== null && _e !== void 0 ? _e : 0));
        let resetSecondsHeader = null;
        if (!keyDoc.maxMonthlyUsage && keyDoc.requestCountStart) {
            const resetMs = new Date(keyDoc.requestCountStart).getTime() + 30 * 24 * 60 * 60 * 1000;
            resetSecondsHeader = Math.max(0, Math.floor((resetMs - now.getTime()) / 1000));
        }
        res.setHeader("x-ratelimit-requests-limit", String(monthlyCap));
        res.setHeader("x-ratelimit-requests-remaining", String(remainingBeforeInc));
        if (resetSecondsHeader !== null) {
            res.setHeader("x-ratelimit-requests-reset", String(resetSecondsHeader));
        }
        if (!reserve && ((_f = keyDoc.requestCountMonth) !== null && _f !== void 0 ? _f : 0) >= monthlyCap) {
            usageAnalytics === null || usageAnalytics === void 0 ? void 0 : usageAnalytics.refuse(keyDoc._id, 'quota');
            return res.status(429).json({ error: "Monthly quota exceeded" });
        }
        // Endpoint authorization can be handled by route-level middleware (see allowRoles)
        // Attach key info to request for downstream use
        if ((found === null || found === void 0 ? void 0 : found.accessId) || (keyring === null || keyring === void 0 ? void 0 : keyring.hashed)) {
            // The application may answer with this document. Whoever holds an access key
            // must not get the main one from it. Not marked as a change: a `save()` of the
            // application leaves the stored key as it is.
            // `overwriteImmutable`: an application may have registered this model with its own schema.
            keyDoc.set("key", keyDoc.keyShown || (0, panelRequest_1.shownKey)(stored), { overwriteImmutable: true });
            keyDoc.unmarkModified("key");
        }
        req.apiKeyDoc = keyDoc;
        // For an application with account pages of its own: they are for the main key only.
        if (found === null || found === void 0 ? void 0 : found.accessId)
            req.accessKeyId = String(found.accessId);
        // The response status decides billing exactly as before. Accounting, when
        // enabled, is part of that same atomic write, never a second operation.
        // Decided once, when the response has finished: the debit and the usage
        // analytics read the same answer.
        let charged;
        const isCharged = () => {
            if (charged !== undefined)
                return charged;
            let exempt = false;
            if (options.usageExempt) {
                try {
                    exempt = options.usageExempt(req, res) === true;
                }
                catch (_a) {
                    warn('usage exemption policy failed');
                }
            }
            charged = !exempt && (countOnly200 ? res.statusCode === 200 : true);
            return charged;
        };
        if (reserve) {
            const keyId = keyDoc._id;
            const cost = reserve.costOf(req);
            if (cost === null)
                return res.status(500).json({ error: "This request could not be priced" });
            const close = async (id, credits, accounting) => {
                if (await (0, reservations_1.settleReservation)(ApiKeyModel, { keyId, id, credits, accounting }))
                    return;
                warn('reservation not settled; its credits go back when it expires');
            };
            let reservationId;
            if (cost > 0) {
                const taken = await (0, reservations_1.reserveCredits)(ApiKeyModel, { keyId, cost, fallbackCap: monthlyCap, holdMs: reserve.holdMs });
                // The caller left, or something else answered (a timeout), while the
                // key was being checked: nothing to serve and nothing to charge.
                if (res.closed || res.headersSent) {
                    if (taken && 'id' in taken)
                        void close(taken.id, 0);
                    if (res.closed || res.writableEnded)
                        return;
                    throw new Error('Something else started the answer');
                }
                if (!taken)
                    return res.status(401).json({ error: "Invalid API key" });
                res.setHeader("x-ratelimit-requests-remaining", String(taken.remaining));
                if ('refused' in taken) {
                    usageAnalytics === null || usageAnalytics === void 0 ? void 0 : usageAnalytics.refuse(keyId, 'quota');
                    return res.status(reserve.refusal.status).json({
                        error: reserve.refusal.error,
                        cost,
                        remaining: taken.remaining,
                        ...(topUpUrl ? { topUpUrl } : {}),
                    });
                }
                reservationId = taken.id;
            }
            // Decided once, when the answer ended. A caller that hangs up pays
            // nothing before the answer starts, and the answer once it did.
            let final;
            const creditsAtEnd = (aborted) => final !== null && final !== void 0 ? final : (final = (aborted && !res.headersSent) || res.statusCode >= 500 || !isCharged() ? 0 : reserve.finalCost(req, res, cost));
            const settle = (aborted) => {
                if (!reservationId)
                    return;
                const id = reservationId;
                reservationId = undefined;
                const credits = creditsAtEnd(aborted);
                const accounting = usageAccounting && credits > 0
                    ? (0, usageAccounting_1.accountingAfter)(usageAccounting, (0, usageAccounting_1.usageCategory)(usageAccounting, req, res), new Date(), credits)
                    : undefined;
                void close(id, credits, accounting);
            };
            usageAnalytics === null || usageAnalytics === void 0 ? void 0 : usageAnalytics.watch(req, res, keyId, () => creditsAtEnd(false), () => creditsAtEnd(true));
            res.once("finish", () => settle(false));
            res.once("close", () => settle(true));
            return next();
        }
        usageAnalytics === null || usageAnalytics === void 0 ? void 0 : usageAnalytics.watch(req, res, keyDoc._id, isCharged);
        res.once("finish", () => {
            if (isCharged()) {
                const completedAt = new Date();
                const category = usageAccounting ? (0, usageAccounting_1.usageCategory)(usageAccounting, req, res) : 'unknown';
                void (0, usageAccounting_1.persistUsageDebit)(ApiKeyModel, stored, usageAccounting, category, completedAt).then((outcome) => {
                    // Never retry here: the debit may have been written.
                    if (outcome !== 'confirmed')
                        warn(`usage debit ${outcome}; no automatic retry`);
                });
            }
        });
        next();
    };
    // Return a router that runs the middleware and exposes stats if enabled
    router.use(!reserve ? apiKeyAuthMiddleware : async (req, res, next) => {
        // Nothing is served that could not be charged. A credit taken by a write
        // whose answer was lost goes back when its reservation expires.
        try {
            await apiKeyAuthMiddleware(req, res, next);
        }
        catch (error) {
            if (res.closed || res.writableEnded)
                return; // something else answered meanwhile
            if (res.headersSent)
                return next(error); // or only started to: Express ends the connection
            warn('call not served: the database did not answer');
            res.status(503).json({ error: "Service temporarily unavailable; retry later" });
        }
    });
    return router;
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
function createRenewalFunction(mongoose, { keyring } = {}) {
    const ApiKeyModel = getOrCreateModel(mongoose, "ApiKey", ApiKey_1.ApiKeySchema);
    // Its options are checked here, not at the first payment.
    const hashed = !!keyring && new keyring_1.Keyring(mongoose, ApiKeyModel, keyring).hashed;
    return async function renewApiKey(key, options) {
        var _a;
        if (!options.additionalRequests || options.additionalRequests <= 0) {
            throw new Error('additionalRequests must be a positive number');
        }
        if (options.additionalDays !== undefined && options.additionalDays <= 0) {
            throw new Error('additionalDays must be a positive number');
        }
        const now = new Date();
        const daysToAdd = (_a = options.additionalDays) !== null && _a !== void 0 ? _a : 30;
        const additionalMs = daysToAdd * 24 * 60 * 60 * 1000;
        const explicitReset = options.resetUsageCount === true;
        const additionalRequests = options.additionalRequests;
        // Atomic aggregation-pipeline update — eliminates lost-update race when
        // two concurrent renewals (e.g. payment webhook retries) target the same key.
        // Pipeline computes the effective current expiry, decides if the key is
        // expired, then sets the new expiry/quota in a single document operation.
        const updated = await ApiKeyModel.findOneAndUpdate({ key: hashed ? (0, keyring_1.storedKey)(keyring.secret, key) : key }, [
            {
                $set: {
                    // Effective current expiry: explicit expiresAt > daysValid calc > now
                    _currentExpiry: {
                        $cond: {
                            if: { $ne: [{ $ifNull: ['$expiresAt', null] }, null] },
                            then: '$expiresAt',
                            else: {
                                $cond: {
                                    if: {
                                        $and: [
                                            { $ne: [{ $ifNull: ['$requestCountStart', null] }, null] },
                                            { $ne: [{ $ifNull: ['$daysValid', null] }, null] },
                                        ],
                                    },
                                    then: {
                                        $add: [
                                            '$requestCountStart',
                                            { $multiply: ['$daysValid', 24 * 60 * 60 * 1000] },
                                        ],
                                    },
                                    else: now,
                                },
                            },
                        },
                    },
                },
            },
            {
                $set: {
                    _isExpired: { $gt: [now, '$_currentExpiry'] },
                },
            },
            {
                $set: {
                    // Expired → extend from now. Active → extend from current effective expiry
                    // (preserves remaining time on daysValid-only keys).
                    expiresAt: {
                        $cond: {
                            if: '$_isExpired',
                            then: new Date(now.getTime() + additionalMs),
                            else: { $add: ['$_currentExpiry', additionalMs] },
                        },
                    },
                    maxMonthlyUsage: {
                        $add: [{ $ifNull: ['$maxMonthlyUsage', 0] }, additionalRequests],
                    },
                    requestCountMonth: {
                        $cond: {
                            if: { $or: ['$_isExpired', explicitReset] },
                            then: 0,
                            else: '$requestCountMonth',
                        },
                    },
                    requestCountStart: {
                        $cond: {
                            if: { $or: ['$_isExpired', explicitReset] },
                            then: now,
                            else: '$requestCountStart',
                        },
                    },
                },
            },
            { $unset: ['_currentExpiry', '_isExpired'] },
        ], 
        // Mongoose 9 rejects update pipelines unless explicitly allowed.
        { returnDocument: "after", updatePipeline: true, projection: { usageAccounting: 0 } });
        return updated;
    };
}
