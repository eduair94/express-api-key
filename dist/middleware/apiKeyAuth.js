"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createApiKeyMiddlewareWithConnection = createApiKeyMiddlewareWithConnection;
exports.createRenewalFunction = createRenewalFunction;
const cookie_parser_1 = __importDefault(require("cookie-parser"));
const express_1 = require("express");
const dashboard_1 = require("../dashboard");
const renewLinks_1 = require("../dashboard/renewLinks");
const subscriptionPanel_1 = require("../dashboard/subscriptionPanel");
const ApiKey_1 = require("../models/ApiKey");
const Role_1 = require("../models/Role");
const usageAccounting_1 = require("../usageAccounting");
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
async function fetchSubscriptionPanel(baseUrl, internalSecret, apiKey, dashboardPath, 
/** Checkout link that starts auto-renew for this key; null = none configured. */
autoRenewUrl) {
    if (!baseUrl)
        return "";
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
        const res = await fetch(`${baseUrl}/api/subscription/status`, {
            method: "GET",
            headers: { "x-internal-secret": internalSecret, "x-api-key": apiKey },
            signal: controller.signal,
        });
        if (!res.ok)
            return "";
        return (0, subscriptionPanel_1.renderSubscriptionPanel)((0, subscriptionPanel_1.parseSubscriptionStatus)(await res.json()), dashboardPath, autoRenewUrl);
    }
    catch (_a) {
        return ""; // network error, timeout/abort, or bad JSON — never break the dashboard
    }
    finally {
        clearTimeout(timeout);
    }
}
/**
 * In-memory rate limit map: apiKey → last accepted request timestamp (ms).
 *
 * Because Node.js executes synchronous code on a single thread, checking
 * and setting this map is atomic — no two concurrent requests can both
 * read a stale value.  This eliminates the TOCTOU race condition that
 * exists when relying solely on a MongoDB read-then-check pattern.
 *
 * Memory is bounded by the number of unique API keys (one number per key).
 */
const rateLimitMap = new Map();
function createApiKeyMiddlewareWithConnection(mongoose, options = {}) {
    var _a, _b, _c, _d, _e, _f;
    const ApiKeyModel = getOrCreateModel(mongoose, "ApiKey", ApiKey_1.ApiKeySchema);
    const RoleModel = getOrCreateModel(mongoose, "Role", Role_1.RoleSchema);
    const headerName = options.headerName || "x-api-key";
    const exposeStats = (_a = options.exposeStatsEndpoint) !== null && _a !== void 0 ? _a : false;
    const statsPath = options.statsEndpointPath || "/api-key-stats";
    const countOnly200 = (_b = options.countOnly200) !== null && _b !== void 0 ? _b : true; // Default to only counting 200 status
    const usageAccounting = (0, usageAccounting_1.configureUsageAccounting)(options.usageAccounting);
    let lastDebitWarningAt = -Infinity;
    const exposeDashboard = (_c = options.exposeDashboard) !== null && _c !== void 0 ? _c : false;
    const dashboardPath = options.dashboardPath || "/dashboard";
    const docsUrl = options.docsUrl || "/docs";
    const sessionExpiry = (_d = options.sessionExpiry) !== null && _d !== void 0 ? _d : 24 * 60 * 60 * 1000; // 24 hours default
    const exposeStatusPage = (_e = options.exposeStatusPage) !== null && _e !== void 0 ? _e : false;
    const statusPagePath = options.statusPagePath || "/status";
    const subscriptionsEnabled = (_f = options.subscriptionsEnabled) !== null && _f !== void 0 ? _f : false;
    const subscriptionApiBaseUrl = (options.subscriptionApiBaseUrl || "").replace(/\/+$/, "");
    const subscriptionInternalSecret = options.subscriptionInternalSecret || "";
    const renewUrl = options.renewUrl || "";
    if (renewUrl && !(0, renewLinks_1.buildRenewUrl)(renewUrl, "probe")) {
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
    if (exposeDashboard) {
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
            var _a, _b, _c, _d;
            const apiKey = req.header(headerName);
            const apiKeyDoc = await ApiKeyModel.findOne({ key: apiKey }).select('-usageAccounting');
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
            const effectiveCap = (_b = (_a = apiKeyDoc.maxMonthlyUsage) !== null && _a !== void 0 ? _a : roleInfo === null || roleInfo === void 0 ? void 0 : roleInfo.maxMonthlyUsage) !== null && _b !== void 0 ? _b : 10000;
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
            const requestRemaining = Math.max(0, effectiveCap - ((_c = apiKeyDoc.requestCountMonth) !== null && _c !== void 0 ? _c : 0));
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
                key: apiKeyDoc.key,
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
                requestCountMonth: (_d = apiKeyDoc.requestCountMonth) !== null && _d !== void 0 ? _d : 0,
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
        // Login page (GET) - show login form or redirect to dashboard if already logged in
        router.get(`${dashboardPath}/login`, async (req, res) => {
            const sessionApiKey = await (0, dashboard_1.getSessionApiKey)(req, sessionOptions);
            if (sessionApiKey) {
                // Already logged in, redirect to dashboard
                return res.redirect(dashboardPath);
            }
            res.setHeader("Content-Type", "text/html");
            return res.send((0, dashboard_1.renderLoginPage)({ dashboardPath }));
        });
        // Login handler (POST) - validate API key and create session
        router.post(`${dashboardPath}/login`, async (req, res) => {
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
        router.get(`${dashboardPath}/logout`, async (req, res) => {
            await (0, dashboard_1.destroySession)(req, res, sessionOptions);
            return res.redirect(`${dashboardPath}/login`);
        });
        // Main dashboard route - requires valid session
        router.get(dashboardPath, async (req, res) => {
            var _a, _b, _c, _d, _e, _f, _g;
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
                requestCountMonth: (_a = apiKeyDoc.requestCountMonth) !== null && _a !== void 0 ? _a : null,
                requestCountStart: (_b = apiKeyDoc.requestCountStart) !== null && _b !== void 0 ? _b : null,
                lastUsedAt: (_c = apiKeyDoc.lastUsedAt) !== null && _c !== void 0 ? _c : null,
                keyExpiresAt,
                roleInfo: roleData ? {
                    name: roleData.name,
                    maxMonthlyUsage: (_d = apiKeyDoc.maxMonthlyUsage) !== null && _d !== void 0 ? _d : roleData.maxMonthlyUsage,
                    minIntervalSeconds: (_e = apiKeyDoc.minIntervalSeconds) !== null && _e !== void 0 ? _e : roleData.minIntervalSeconds,
                    allowedEndpoints: roleData.allowedEndpoints,
                } : null,
                daysValid: (_f = apiKeyDoc.daysValid) !== null && _f !== void 0 ? _f : null,
                createdAt: (_g = apiKeyDoc.createdAt) !== null && _g !== void 0 ? _g : null,
                hasPerKeyQuota: !!apiKeyDoc.maxMonthlyUsage,
                // `active: false` = revoked by the application (refunded, charged
                // back). Not a field this package declares or enforces; read as stored.
                revoked: apiKeyDoc.get("active") === false,
            };
            // Compute additional dashboard metrics
            const computedData = (0, dashboard_1.computeDashboardData)(dashboardData);
            if (subscriptionsEnabled) {
                computedData.subscriptionSection = await fetchSubscriptionPanel(subscriptionApiBaseUrl, subscriptionInternalSecret, apiKey, dashboardPath, 
                // Nothing is sold on a revoked key: no "Turn on auto-renew".
                dashboardData.revoked
                    ? null
                    : (0, renewLinks_1.buildRenewUrl)(renewUrl, apiKey, { autoRenew: true, src: "dashboard_autorenew" }));
            }
            res.setHeader("Content-Type", "text/html");
            // The page holds the key itself: never cached, never stored by a proxy.
            res.setHeader("Cache-Control", "no-store");
            return res.send((0, dashboard_1.renderDashboard)(computedData, dashboardPath, docsUrl, renewUrl || undefined));
        });
        if (subscriptionsEnabled) {
            router.post(`${dashboardPath}/subscription/change`, async (req, res) => {
                var _a;
                const apiKey = await (0, dashboard_1.getSessionApiKey)(req, sessionOptions);
                if (!apiKey)
                    return res.redirect(`${dashboardPath}/login`);
                const controller = new AbortController();
                const timeout = setTimeout(() => controller.abort(), 10000);
                try {
                    const r = await fetch(`${subscriptionApiBaseUrl}/api/subscription/change`, {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            "x-internal-secret": subscriptionInternalSecret,
                            "x-api-key": apiKey,
                        },
                        body: JSON.stringify({ requestsAmount: Number((_a = req.body) === null || _a === void 0 ? void 0 : _a.requestsAmount) }),
                        signal: controller.signal,
                    });
                    const j = (await r.json());
                    // Price increases require PayPal re-approval: send the buyer there.
                    if (j && j.approveUrl)
                        return res.redirect(j.approveUrl);
                }
                catch (_b) {
                    // fall through to dashboard
                }
                finally {
                    clearTimeout(timeout);
                }
                return res.redirect(dashboardPath);
            });
            router.post(`${dashboardPath}/subscription/cancel`, async (req, res) => {
                const apiKey = await (0, dashboard_1.getSessionApiKey)(req, sessionOptions);
                if (!apiKey)
                    return res.redirect(`${dashboardPath}/login`);
                const controller = new AbortController();
                const timeout = setTimeout(() => controller.abort(), 10000);
                try {
                    await fetch(`${subscriptionApiBaseUrl}/api/subscription/cancel`, {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            "x-internal-secret": subscriptionInternalSecret,
                            "x-api-key": apiKey,
                        },
                        body: "{}",
                        signal: controller.signal,
                    });
                }
                catch (_a) {
                    // ignore — webhook applies grace; user can retry
                }
                finally {
                    clearTimeout(timeout);
                }
                return res.redirect(dashboardPath);
            });
        }
    }
    // Public status page - no authentication required
    if (exposeStatusPage) {
        // Serve CSS for status page
        router.get(`${statusPagePath}/css`, (req, res) => {
            const cssPath = require('path').join(__dirname, '..', 'dashboard', 'templates', 'dashboard.css');
            res.setHeader('Content-Type', 'text/css');
            res.sendFile(cssPath);
        });
        router.get(statusPagePath, async (req, res) => {
            const roles = await RoleModel.find({}).lean();
            res.setHeader("Content-Type", "text/html");
            return res.send((0, dashboard_1.renderStatusPage)(roles, statusPagePath));
        });
    }
    // Main middleware
    const apiKeyAuthMiddleware = async function (req, res, next) {
        var _a, _b, _c, _d;
        const apiKey = req.header(headerName);
        if (!apiKey) {
            return res.status(401).json({ error: "API key missing" });
        }
        // Find API key in MongoDB
        let keyDoc = await ApiKeyModel.findOne({ key: apiKey }).select('-usageAccounting');
        let now = new Date();
        let roleConfig = {};
        let resetConflicts = 0;
        // A reset must still own the window and authorization snapshot it read.
        // Otherwise a delayed request could erase a newer debit or undo a renewal.
        // On a CAS miss, reload before checking expiration, role and quota again.
        while (true) {
            if (!keyDoc)
                return res.status(401).json({ error: "Invalid API key" });
            if (isKeyExpired(keyDoc, new Date())) {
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
                key: apiKey,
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
            keyDoc = await ApiKeyModel.findOne({ key: apiKey }).select('-usageAccounting');
        }
        // Minimum interval between requests (per-key override > role config > default 2s)
        const minInterval = (_a = keyDoc.minIntervalSeconds) !== null && _a !== void 0 ? _a : (typeof roleConfig.minIntervalSeconds === "number" ? roleConfig.minIntervalSeconds : 2);
        // --- In-memory rate limit (Option B) ---
        // Synchronous check + set: immune to TOCTOU because Node.js is
        // single-threaded for synchronous code — no concurrent request can
        // read the map between our check and our set.
        const lastInMemory = rateLimitMap.get(apiKey);
        if (lastInMemory && (now.getTime() - lastInMemory) < minInterval * 1000) {
            return res.status(429).json({ error: `Requests must be at least ${minInterval} seconds apart` });
        }
        rateLimitMap.set(apiKey, now.getTime());
        // --- Atomic DB rate limit (Option A) ---
        // Even though the in-memory check covers single-process deployments,
        // this atomic findOneAndUpdate protects multi-process / cluster setups
        // where separate Node.js processes don't share memory.
        const minIntervalMs = minInterval * 1000;
        const earliestAllowed = new Date(now.getTime() - minIntervalMs);
        const rateLimitResult = await ApiKeyModel.findOneAndUpdate({
            key: apiKey,
            $or: [
                { lastUsedAt: { $exists: false } },
                { lastUsedAt: null },
                { lastUsedAt: { $lte: earliestAllowed } },
            ],
        }, { $set: { lastUsedAt: now } }, { returnDocument: "after", projection: { _id: 1 } });
        if (!rateLimitResult) {
            // Revert in-memory timestamp so the next request re-checks cleanly
            if (lastInMemory !== undefined) {
                rateLimitMap.set(apiKey, lastInMemory);
            }
            else {
                rateLimitMap.delete(apiKey);
            }
            return res.status(429).json({ error: `Requests must be at least ${minInterval} seconds apart` });
        }
        // Monthly cap (per-key override > role config > default 10k)
        const monthlyCap = (_b = keyDoc.maxMonthlyUsage) !== null && _b !== void 0 ? _b : (typeof roleConfig.maxMonthlyUsage === "number" ? roleConfig.maxMonthlyUsage : 10000);
        // Mirror RapidAPI rate-limit headers on every authenticated response.
        // Lets proxy/clients use one code path (header-driven) and skip parsing JSON.
        const remainingBeforeInc = Math.max(0, monthlyCap - ((_c = keyDoc.requestCountMonth) !== null && _c !== void 0 ? _c : 0));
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
        if (((_d = keyDoc.requestCountMonth) !== null && _d !== void 0 ? _d : 0) >= monthlyCap) {
            return res.status(429).json({ error: "Monthly quota exceeded" });
        }
        // Endpoint authorization can be handled by route-level middleware (see allowRoles)
        // Attach key info to request for downstream use
        req.apiKeyDoc = keyDoc;
        // The response status decides billing exactly as before. Accounting, when
        // enabled, is part of that same atomic write, never a second operation.
        res.once("finish", () => {
            let exempt = false;
            if (options.usageExempt) {
                try {
                    exempt = options.usageExempt(req, res) === true;
                }
                catch (_a) {
                    // A broken optional policy cannot silently grant free usage or expose input.
                    const warningAt = Date.now();
                    if (warningAt - lastDebitWarningAt >= 60000) {
                        lastDebitWarningAt = warningAt;
                        console.warn('[express-api-key] usage exemption policy failed');
                    }
                }
            }
            const shouldCount = !exempt && (countOnly200 ? res.statusCode === 200 : true);
            if (shouldCount) {
                const completedAt = new Date();
                const category = usageAccounting ? (0, usageAccounting_1.usageCategory)(usageAccounting, req, res) : 'unknown';
                void (0, usageAccounting_1.persistUsageDebit)(ApiKeyModel, apiKey, usageAccounting, category, completedAt).then((outcome) => {
                    if (outcome === 'confirmed')
                        return;
                    // Fixed labels only: driver errors may contain keys, URLs or payloads.
                    // Bound warning volume during a database outage. Never retry here.
                    const warningAt = Date.now();
                    if (warningAt - lastDebitWarningAt >= 60000) {
                        lastDebitWarningAt = warningAt;
                        console.warn(`[express-api-key] usage debit ${outcome}; no automatic retry`);
                    }
                });
            }
        });
        next();
    };
    // Return a router that runs the middleware and exposes stats if enabled
    router.use(apiKeyAuthMiddleware);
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
 */
function createRenewalFunction(mongoose) {
    const ApiKeyModel = getOrCreateModel(mongoose, "ApiKey", ApiKey_1.ApiKeySchema);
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
        const updated = await ApiKeyModel.findOneAndUpdate({ key }, [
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
