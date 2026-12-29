"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.UsageAnalytics = exports.LATENCY_BOUNDS_MS = exports.OTHER_ENDPOINTS = exports.USAGE_ANALYTICS_RETENTION_DAYS = void 0;
exports.latencyBin = latencyBin;
exports.utcDay = utcDay;
exports.callIncrements = callIncrements;
exports.createUsageAnalytics = createUsageAnalytics;
/**
 * Per-key usage analytics for the dashboard: what each key called, what came
 * back, how long it took and what was charged, aggregated per UTC day.
 *
 * One document per key and day holds counters only. It never holds a request
 * path, a parameter, a phone number or the key itself: endpoints are labels
 * the application picks from a fixed set, and the document is addressed by
 * the key's ObjectId.
 *
 * Calls are added up in memory and written every few seconds as one $inc
 * upsert per key and day, so a busy key costs the database the same as a
 * quiet one. This is reporting, not billing: a crash loses at most the last
 * few seconds, a failed write is dropped rather than retried (a retry could
 * count twice), and neither ever touches the quota. `usageAccounting` stays
 * the record of what was charged.
 */
const DAY_MS = 86400000;
exports.USAGE_ANALYTICS_RETENTION_DAYS = 190;
exports.OTHER_ENDPOINTS = 'Other endpoints';
/** No '.' or '$': the label is a MongoDB field name. */
const ENDPOINT_LABEL = /^[A-Za-z][A-Za-z0-9 _/{}*:-]{0,99}$/;
const REGION = /^[A-Z]{2}$/;
/** A fixed label set never gets near this; a careless classifier would. */
const MAX_ENDPOINTS_PER_DAY = 120;
/** Key-days held in memory before a write is forced. */
const MAX_BUFFERED = 5000;
/** Upper bounds (ms) of the response time histogram; the last bin is open. */
exports.LATENCY_BOUNDS_MS = [250, 500, 1000, 2000, 5000, 10000, 30000];
/** The histogram bin of a response time. */
function latencyBin(ms) {
    const bin = exports.LATENCY_BOUNDS_MS.findIndex((bound) => ms <= bound);
    return bin < 0 ? exports.LATENCY_BOUNDS_MS.length : bin;
}
function outcomeField(status, details) {
    if (status === 404)
        return 'nf';
    if (status === 429 || status >= 500)
        return 'err';
    if (status >= 400)
        return 'bad';
    // A "not found" verdict may also travel as a 200.
    return details.negative && !details.positive ? 'nf' : 'ok';
}
const count = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
function utcDay(time) {
    return new Date(time).toISOString().slice(0, 10);
}
/** The $inc paths one call adds to its key's day. */
function callIncrements(call) {
    var _a, _b, _c;
    const inc = {};
    const add = (path, by = 1) => {
        var _a;
        if (by > 0)
            inc[path] = ((_a = inc[path]) !== null && _a !== void 0 ? _a : 0) + by;
    };
    const at = `e.${ENDPOINT_LABEL.test(call.endpoint) ? call.endpoint : exports.OTHER_ENDPOINTS}`;
    add(`${at}.n`);
    add(`h.${call.at.getUTCHours()}`);
    if (call.aborted) {
        add(`${at}.ab`);
        add(`${at}.ch`, (_a = call.credits) !== null && _a !== void 0 ? _a : 0);
        return inc;
    }
    const details = (_b = call.details) !== null && _b !== void 0 ? _b : {};
    add(`${at}.${outcomeField(call.status, details)}`);
    if (call.charged)
        add(`${at}.ch`, (_c = call.credits) !== null && _c !== void 0 ? _c : 1);
    const ms = Math.max(0, Math.round(call.durationMs));
    add(`${at}.ms`, ms);
    add(`${at}.t.${latencyBin(ms)}`);
    if (details.source === 'stored') {
        add('src.s');
        if (!call.charged)
            add('src.sf');
    }
    else if (details.source === 'live')
        add('src.l');
    const positive = count(details.positive);
    const negative = count(details.negative);
    add('v.p', positive);
    add('v.n', negative);
    add('v.x', count(details.noRecord));
    if (details.region && REGION.test(details.region)) {
        add(`r.${details.region}.p`, positive);
        add(`r.${details.region}.n`, negative);
    }
    return inc;
}
class UsageAnalytics {
    constructor(mongoose, options) {
        var _a, _b;
        var _c;
        this.mongoose = mongoose;
        this.buffer = new Map();
        this.indexReady = false;
        this.firstDay = null;
        this.lastWarningAt = -Infinity;
        if (typeof (options === null || options === void 0 ? void 0 : options.endpoint) !== 'function') {
            throw new Error('usageAnalytics needs an endpoint classifier');
        }
        this.options = options;
        this.collectionName = options.collectionName || 'apikey_usage_daily';
        this.timer = setInterval(() => void this.flush(), (_c = options.flushIntervalMs) !== null && _c !== void 0 ? _c : 5000);
        (_b = (_a = this.timer).unref) === null || _b === void 0 ? void 0 : _b.call(_a);
    }
    /** Stop the timer and write what is left (tests, a clean shutdown). */
    async close() {
        clearInterval(this.timer);
        await this.flush();
    }
    /**
     * Watch one authenticated call and record it once it ends. Nothing here may
     * break a response: classifier errors cost the detail, not the call.
     *
     * `charged`: whether a delivered answer was charged, or how many credits it
     * cost. `chargedOnAbort`: the same when the caller hung up (default: free).
     */
    watch(req, res, keyId, charged, chargedOnAbort = () => 0) {
        const startedAt = Date.now();
        let endpoint;
        try {
            endpoint = this.options.endpoint(req);
        }
        catch (_a) { /* "Other endpoints" */ }
        let done = false;
        const settle = (aborted) => {
            var _a, _b, _c, _d;
            if (done)
                return;
            done = true;
            const now = Date.now();
            let details;
            let credits = 0;
            if (aborted)
                credits = chargedOnAbort();
            else {
                try {
                    details = (_b = (_a = this.options).details) === null || _b === void 0 ? void 0 : _b.call(_a, req, res);
                }
                catch (_e) { /* no details */ }
                try {
                    credits = Number(charged()) || Number(((_d = (_c = this.options).chargedByApp) === null || _d === void 0 ? void 0 : _d.call(_c, req, res)) === true);
                }
                catch (_f) { /* not charged */ }
            }
            this.record(keyId, {
                at: new Date(now),
                endpoint: endpoint || exports.OTHER_ENDPOINTS,
                status: res.statusCode,
                aborted,
                charged: credits > 0,
                credits,
                durationMs: now - startedAt,
                details,
            });
        };
        res.once('finish', () => settle(false));
        res.once('close', () => settle(!res.writableFinished));
    }
    record(keyId, call) {
        const entry = this.entry(keyId, call.at);
        let counted = call;
        if (!entry.endpoints.has(call.endpoint)) {
            if (entry.endpoints.size >= MAX_ENDPOINTS_PER_DAY)
                counted = { ...call, endpoint: exports.OTHER_ENDPOINTS };
            else
                entry.endpoints.add(call.endpoint);
        }
        this.add(entry, callIncrements(counted));
    }
    /** A call turned away before it reached an endpoint. */
    refuse(keyId, reason, at = new Date()) {
        this.add(this.entry(keyId, at), { [`ref.${reason}`]: 1 });
    }
    entry(keyId, at) {
        const day = utcDay(at);
        const id = `${String(keyId)}:${day}`;
        let entry = this.buffer.get(id);
        if (!entry) {
            if (this.buffer.size >= MAX_BUFFERED)
                void this.flush();
            entry = { key: keyId, day, inc: {}, endpoints: new Set() };
            this.buffer.set(id, entry);
        }
        return entry;
    }
    add(entry, inc) {
        var _a;
        for (const [path, by] of Object.entries(inc))
            entry.inc[path] = ((_a = entry.inc[path]) !== null && _a !== void 0 ? _a : 0) + by;
    }
    collection() {
        return this.mongoose.connection.collection(this.collectionName);
    }
    /** Write the buffered counters. Never throws. */
    async flush() {
        if (!this.buffer.size)
            return;
        const batch = this.buffer;
        this.buffer = new Map();
        try {
            const collection = this.collection();
            if (!this.indexReady) {
                await collection.createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 });
                this.indexReady = true;
            }
            await collection.bulkWrite([...batch].map(([id, { key, day, inc }]) => ({
                updateOne: {
                    filter: { _id: id },
                    update: {
                        $inc: inc,
                        $setOnInsert: {
                            key,
                            day,
                            expireAt: new Date(Date.parse(day) + (exports.USAGE_ANALYTICS_RETENTION_DAYS + 1) * DAY_MS),
                        },
                    },
                    upsert: true,
                },
            })), { ordered: false });
        }
        catch (_a) {
            // Fixed label only: driver errors may carry connection details.
            const now = Date.now();
            if (now - this.lastWarningAt >= 60000) {
                this.lastWarningAt = now;
                console.warn('[express-api-key] usage analytics write failed; counters dropped');
            }
        }
    }
    /**
     * The first day on file, of any key: before it nobody's calls were recorded.
     * Today when there is none. The lowest `expireAt` is the oldest day, and it
     * is the indexed one.
     */
    async recordingSince(now = new Date()) {
        var _a, _b;
        if (!this.firstDay) {
            const [oldest] = await this.collection()
                .find({}, { projection: { _id: 0, day: 1 }, maxTimeMS: 5000 })
                .sort({ expireAt: 1 })
                .limit(1)
                .toArray();
            this.firstDay = (_a = oldest === null || oldest === void 0 ? void 0 : oldest.day) !== null && _a !== void 0 ? _a : null;
        }
        return (_b = this.firstDay) !== null && _b !== void 0 ? _b : utcDay(now);
    }
    /** A key's recorded days, oldest first. Read by _id: no scan, no index. */
    async read(keyId, now = new Date()) {
        await this.flush();
        const today = Math.floor(now.getTime() / DAY_MS);
        const ids = Array.from({ length: exports.USAGE_ANALYTICS_RETENTION_DAYS }, (_, i) => `${String(keyId)}:${utcDay((today - i) * DAY_MS)}`);
        const docs = await this.collection()
            .find({ _id: { $in: ids } }, { projection: { _id: 0, key: 0, expireAt: 0 }, maxTimeMS: 5000 })
            .toArray();
        return docs.sort((a, b) => a.day.localeCompare(b.day));
    }
}
exports.UsageAnalytics = UsageAnalytics;
function createUsageAnalytics(mongoose, options) {
    return new UsageAnalytics(mongoose, options);
}
