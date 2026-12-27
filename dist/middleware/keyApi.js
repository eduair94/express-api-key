"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.mountKeyApi = mountKeyApi;
const purchaseHistory_1 = require("../dashboard/purchaseHistory");
const subscriptionPanel_1 = require("../dashboard/subscriptionPanel");
const usageSummary_1 = require("../dashboard/usageSummary");
const panelRequest_1 = require("../panelRequest");
const attempts_1 = require("./attempts");
/**
 * What a key's holder can see and do, as JSON, for a panel that lives in
 * another application (one panel for several APIs). The key comes in
 * `x-api-key`, whatever header the calls of this API use, or in that one. No
 * answer repeats it.
 *
 *   GET  <base>/key?days=7|30|90
 *   GET  <base>/usage.csv?days=
 *   GET  <base>/receipts/:id
 *   POST <base>/renewal/cancel
 *
 * 401 unknown key, 404 nothing there, 429 too many unknown keys, 503 not now.
 */
const DAY_MS = 86400000;
const REFILL_DAYS = 30;
/** Unknown keys one visitor may send in a quarter of an hour. */
const WRONG_KEYS = 20;
const iso = (date) => (date ? new Date(date).toISOString() : null);
/** The limits of a key as the middleware applies them to its next call. */
function factsOf(key, role, now) {
    var _a, _b, _c, _d, _e;
    const start = key.requestCountStart ? new Date(key.requestCountStart) : null;
    const requests = (_b = (_a = key.maxMonthlyUsage) !== null && _a !== void 0 ? _a : role === null || role === void 0 ? void 0 : role.maxMonthlyUsage) !== null && _b !== void 0 ? _b : 10000;
    const refills = !key.maxMonthlyUsage;
    const refillsAt = refills && start ? new Date(start.getTime() + REFILL_DAYS * DAY_MS) : null;
    // A window that is over is emptied by the next call: its count is history.
    const used = refillsAt && refillsAt <= now ? 0 : (_c = key.requestCountMonth) !== null && _c !== void 0 ? _c : 0;
    const endsAt = key.expiresAt
        ? new Date(key.expiresAt)
        : start && typeof key.daysValid === "number"
            ? new Date(start.getTime() + key.daysValid * DAY_MS)
            : null;
    const interval = (_e = (_d = key.minIntervalSeconds) !== null && _d !== void 0 ? _d : role === null || role === void 0 ? void 0 : role.minIntervalSeconds) !== null && _e !== void 0 ? _e : 2;
    // Written by the subscription service, like `active`. A renewal is priced by it
    // and not by the speed enforced, which an owner can raise by hand.
    const sold = Number(key.get("rateLimitPerSecond"));
    return {
        remaining: Math.max(0, requests - used),
        endsAt,
        refillsAt: refillsAt && refillsAt > now ? refillsAt : null,
        view: {
            shown: (0, panelRequest_1.shownKey)(key.key),
            plan: key.role,
            requests,
            used,
            perSecond: Math.round(1000 / Math.max(interval, 0.001)) / 1000,
            soldPerSecond: sold > 0 ? sold : null,
            issuedAt: iso(key.createdAt),
            endsAt: iso(endsAt),
            lastUsedAt: iso(key.lastUsedAt),
            // Not a field this package declares or enforces; read as stored.
            revoked: key.get("active") === false,
            refills,
        },
    };
}
const RENEWAL_STATES = {
    active: "on",
    suspended: "paused",
    cancelled: "stopped",
    expired: "stopped",
};
function renewalOf(answer) {
    const parsed = answer && (0, subscriptionPanel_1.parseSubscriptionStatus)(answer.body);
    if (!parsed || parsed.kind !== "subscription")
        return null;
    const { status, price, requestsAmount, currentPeriodEnd } = parsed.data;
    const state = RENEWAL_STATES[status];
    if (!state)
        return null; // the first payment is not confirmed yet
    const cycle = Number(answer.body.cycleDays);
    return {
        state,
        usd: price,
        requests: requestsAmount,
        everyDays: cycle > 0 ? cycle : 30,
        nextPaymentAt: state === "on" ? currentPeriodEnd : null,
    };
}
function purchasesOf(answer, receipts) {
    // A key the service never sold has no payments; any other refusal is "unknown now".
    if ((answer === null || answer === void 0 ? void 0 : answer.status) === 401 || (answer === null || answer === void 0 ? void 0 : answer.status) === 403)
        return [];
    const rows = answer && (0, purchaseHistory_1.parsePurchaseHistory)(answer.body);
    return rows
        ? rows.map((row) => ({
            id: row.invoiceId,
            at: row.purchasedAt,
            what: row.description,
            usd: row.amount,
            method: row.paymentMethod,
            receipt: receipts && purchaseHistory_1.RECEIPT_ID.test(row.invoiceId),
        }))
        : null;
}
function mountKeyApi(router, options) {
    const { base, headerName, keys, roles, portalSecret, usage, purchases, receipt, renewal } = options;
    /** Null when they cannot be read now: the holder is told so, and sees the rest. */
    const readUsage = (keyId, now) => usage(keyId, now).catch((error) => {
        console.error("[express-api-key] the usage of a key could not be read:", error.message);
        return null;
    });
    const wrongKeys = new attempts_1.Attempts(WRONG_KEYS, 15 * 60000, Date.now);
    /** Answers for the key of the request, or refuses it. */
    const withKey = (answer) => async (req, res, next) => {
        try {
            res.setHeader("Cache-Control", "no-store");
            const tooMany = () => res.status(429).json({ error: "Too many unknown keys" });
            // The visitor the panel names is one person, who waits after too many. An
            // address can be everybody (a proxy in front): there, a real key still passes.
            const named = (0, panelRequest_1.signedVisitor)((name) => req.header(name), portalSecret);
            const visitor = named ? `portal ${named}` : `address ${req.ip}`;
            if (named && wrongKeys.spent(visitor))
                return tooMany();
            const typed = req.header("x-api-key") || req.header(headerName) || "";
            const key = typed && typed.length <= 200 ? await keys.findOne({ key: typed }).select("-usageAccounting") : null;
            if (!key) {
                if (wrongKeys.tooMany(visitor))
                    return tooMany();
                return res.status(401).json({ error: "Unknown API key" });
            }
            return await answer(key, req, res);
        }
        catch (error) {
            return next(error);
        }
    };
    router.get(`${base}/key`, withKey(async (key, req, res) => {
        var _a;
        const now = new Date();
        const role = key.role ? await roles.findOne({ name: key.role }) : null;
        const facts = factsOf(key, role, now);
        // One part that cannot be read now is null; the rest is still true.
        const [records, paid, subscription] = await Promise.all([
            usage ? readUsage(key._id, now) : null,
            purchases ? purchases(key.key) : null,
            renewal ? renewal.status(key.key) : null,
        ]);
        return res.json({
            version: 1,
            key: facts.view,
            refillsAt: iso(facts.refillsAt),
            usage: records && (0, usageSummary_1.summarizeUsage)({ ...records, range: (0, usageSummary_1.parseUsageRange)(req.query.days), now }),
            forecast: records && (0, usageSummary_1.forecastUsage)({ ...records, now, remaining: facts.remaining, endsAt: (_a = facts.refillsAt) !== null && _a !== void 0 ? _a : facts.endsAt }),
            purchases: purchases ? purchasesOf(paid, !!receipt) : [],
            renewal: renewalOf(subscription),
            packs: [],
        });
    }));
    if (usage) {
        router.get(`${base}/usage.csv`, withKey(async (key, req, res) => {
            const now = new Date();
            const records = await readUsage(key._id, now);
            if (!records)
                return res.status(503).json({ error: "Usage could not be read" });
            return res.type("text/csv").send((0, usageSummary_1.usageCsv)({ ...records, range: (0, usageSummary_1.parseUsageRange)(req.query.days), now }));
        }));
    }
    if (receipt) {
        router.get(`${base}/receipts/:invoiceId`, withKey(async (key, req, res) => {
            const found = await receipt(key.key, String(req.params.invoiceId));
            if (found === "unavailable")
                return res.status(503).json({ error: "The receipt could not be prepared" });
            if (found === "missing" || found === "unsold")
                return res.status(404).json({ error: "No such receipt" });
            res.setHeader("Content-Disposition", found.disposition);
            res.setHeader("X-Content-Type-Options", "nosniff");
            return res.type("application/pdf").send(found.pdf);
        }));
    }
    if (renewal) {
        router.post(`${base}/renewal/cancel`, withKey(async (key, _req, res) => {
            const answer = await renewal.cancel(key.key);
            if ((answer === null || answer === void 0 ? void 0 : answer.status) !== 200)
                return res.status(503).json({ error: "The renewal could not be stopped" });
            return res.json({ ok: true });
        }));
    }
    // Without this, an address that is not one of these would be charged as a call.
    router.use(base, (_req, res) => res.status(404).json({ error: "Not found" }));
}
