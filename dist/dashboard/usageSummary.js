"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.MIN_SAMPLE = exports.DEFAULT_USAGE_RANGE = exports.USAGE_RANGES = void 0;
exports.parseUsageRange = parseUsageRange;
exports.summarizeUsage = summarizeUsage;
exports.forecastUsage = forecastUsage;
exports.usageCsv = usageCsv;
const usageAnalytics_1 = require("../usageAnalytics");
const DAY_MS = 86400000;
exports.USAGE_RANGES = [7, 30, 90];
exports.DEFAULT_USAGE_RANGE = 30;
/** Complete days the pace is averaged over. */
const PACE_DAYS = 7;
/** Verdicts below this say little about a list or a country. */
exports.MIN_SAMPLE = 20;
function parseUsageRange(raw) {
    var _a;
    const value = Number(raw);
    return (_a = exports.USAGE_RANGES.find((range) => range === value)) !== null && _a !== void 0 ? _a : exports.DEFAULT_USAGE_RANGE;
}
const n = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
function accountingByDay(record) {
    var _a, _b;
    const result = new Map();
    for (const slot of Object.values((_a = record === null || record === void 0 ? void 0 : record.daily) !== null && _a !== void 0 ? _a : {})) {
        if (!slot || typeof slot.day !== 'string')
            continue;
        result.set(slot.day, { charged: n(slot.debitedCredits), categories: (_b = slot.categories) !== null && _b !== void 0 ? _b : {} });
    }
    return result;
}
const sumEndpoints = (day, field) => { var _a; return Object.values((_a = day === null || day === void 0 ? void 0 : day.e) !== null && _a !== void 0 ? _a : {}).reduce((sum, row) => sum + n(row[field]), 0); };
/** The smallest histogram bound that covers `share` of the answers. */
function percentile(histogram, share) {
    const total = histogram.reduce((a, b) => a + b, 0);
    if (!total)
        return null;
    let seen = 0;
    for (let bin = 0; bin < usageAnalytics_1.LATENCY_BOUNDS_MS.length; bin++) {
        seen += histogram[bin];
        if (seen >= total * share)
            return usageAnalytics_1.LATENCY_BOUNDS_MS[bin];
    }
    return null;
}
function summarizeUsage(input) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k;
    var _l, _m, _o, _p, _q, _r, _s, _t, _u, _v, _w;
    const { accounting, days, range, now, recordingSince, keyCreatedAt, options } = input;
    const todayEpoch = Math.floor(now.getTime() / DAY_MS);
    const dayAt = (ago) => (0, usageAnalytics_1.utcDay)((todayEpoch - ago) * DAY_MS);
    const accounted = accountingByDay(accounting);
    const recorded = new Map(days.map((day) => [day.day, day]));
    const callsSince = days.length ? days.reduce((min, day) => (day.day < min ? day.day : min), days[0].day) : null;
    const chargedOn = (day) => { var _a; var _b; return (_b = (_a = accounted.get(day)) === null || _a === void 0 ? void 0 : _a.charged) !== null && _b !== void 0 ? _b : sumEndpoints(recorded.get(day), 'ch'); };
    // A charged request was a call, whether or not analytics saw it.
    const callsOn = (day) => {
        const seen = recorded.get(day);
        return sumEndpoints(seen, 'n') + Math.max(0, chargedOn(day) - sumEndpoints(seen, 'ch'));
    };
    const points = [];
    for (let ago = range - 1; ago >= 0; ago--) {
        const day = dayAt(ago);
        points.push({ day, charged: chargedOn(day), calls: callsOn(day) });
    }
    const rows = new Map();
    const row = (endpoint) => {
        let entry = rows.get(endpoint);
        if (!entry) {
            entry = { calls: 0, detailed: false, charged: 0, notFound: 0, badRequests: 0, failed: 0, ms: 0, timed: 0 };
            rows.set(endpoint, entry);
        }
        return entry;
    };
    const summary = {
        range,
        today: dayAt(0),
        chargedOnlyBefore: null,
        recordedSince: null,
        days: points,
        calls: points.reduce((sum, p) => sum + p.calls, 0),
        charged: points.reduce((sum, p) => sum + p.charged, 0),
        previousCalls: null,
        previousCharged: null,
        endpoints: [],
        verdicts: { positive: 0, negative: 0, noRecord: 0 },
        countries: [],
        source: { stored: 0, live: 0, storedFree: 0 },
        hours: new Array(24).fill(0),
        refused: { rate: 0, quota: 0, expired: 0 },
        delivered: 0,
        failed: 0,
        badRequests: 0,
        aborted: 0,
        avgMs: null,
        p95Ms: null,
    };
    const countries = new Map();
    const histogram = new Array(usageAnalytics_1.LATENCY_BOUNDS_MS.length + 1).fill(0);
    let totalMs = 0;
    for (const { day } of points) {
        const seen = recorded.get(day);
        const seenByCategory = {};
        for (const [endpoint, raw] of Object.entries((_l = seen === null || seen === void 0 ? void 0 : seen.e) !== null && _l !== void 0 ? _l : {})) {
            const c = raw;
            const entry = row(endpoint);
            const answered = n(c.ok) + n(c.nf) + n(c.bad) + n(c.err);
            entry.calls += n(c.n);
            entry.detailed = true;
            entry.charged += n(c.ch);
            entry.notFound += n(c.nf);
            entry.badRequests += n(c.bad);
            entry.failed += n(c.err);
            entry.ms += n(c.ms);
            entry.timed += answered;
            summary.delivered += answered;
            summary.failed += n(c.err);
            summary.badRequests += n(c.bad);
            summary.aborted += n(c.ab);
            totalMs += n(c.ms);
            for (const [bin, value] of Object.entries((_m = c.t) !== null && _m !== void 0 ? _m : {})) {
                if (histogram[Number(bin)] !== undefined)
                    histogram[Number(bin)] += n(value);
            }
            const category = (_o = (_a = options === null || options === void 0 ? void 0 : options.accountingCategory) === null || _a === void 0 ? void 0 : _a.call(options, endpoint)) !== null && _o !== void 0 ? _o : 'unknown';
            seenByCategory[category] = ((_p = seenByCategory[category]) !== null && _p !== void 0 ? _p : 0) + n(c.ch);
        }
        // Charges analytics did not see go to their category's own label.
        for (const [category, charged] of Object.entries((_q = (_b = accounted.get(day)) === null || _b === void 0 ? void 0 : _b.categories) !== null && _q !== void 0 ? _q : {})) {
            const missing = n(charged) - ((_r = seenByCategory[category]) !== null && _r !== void 0 ? _r : 0);
            if (missing <= 0)
                continue;
            const entry = row((_s = (_c = options === null || options === void 0 ? void 0 : options.accountingLabel) === null || _c === void 0 ? void 0 : _c.call(options, category)) !== null && _s !== void 0 ? _s : usageAnalytics_1.OTHER_ENDPOINTS);
            entry.charged += missing;
            entry.calls += missing;
        }
        if (!seen)
            continue;
        summary.source.stored += n((_d = seen.src) === null || _d === void 0 ? void 0 : _d.s);
        summary.source.live += n((_e = seen.src) === null || _e === void 0 ? void 0 : _e.l);
        summary.source.storedFree += n((_f = seen.src) === null || _f === void 0 ? void 0 : _f.sf);
        summary.verdicts.positive += n((_g = seen.v) === null || _g === void 0 ? void 0 : _g.p);
        summary.verdicts.negative += n((_h = seen.v) === null || _h === void 0 ? void 0 : _h.n);
        summary.verdicts.noRecord += n((_j = seen.v) === null || _j === void 0 ? void 0 : _j.x);
        for (const [region, verdict] of Object.entries((_t = seen.r) !== null && _t !== void 0 ? _t : {})) {
            const entry = (_u = countries.get(region)) !== null && _u !== void 0 ? _u : { region, positive: 0, checked: 0 };
            entry.positive += n(verdict.p);
            entry.checked += n(verdict.p) + n(verdict.n);
            countries.set(region, entry);
        }
        for (const [hour, value] of Object.entries((_v = seen.h) !== null && _v !== void 0 ? _v : {})) {
            if (summary.hours[Number(hour)] !== undefined)
                summary.hours[Number(hour)] += n(value);
        }
        for (const reason of ['rate', 'quota', 'expired'])
            summary.refused[reason] += n((_k = seen.ref) === null || _k === void 0 ? void 0 : _k[reason]);
    }
    summary.endpoints = [...rows]
        .map(([endpoint, { ms, timed, ...totals }]) => ({
        endpoint,
        ...totals,
        avgMs: timed ? Math.round(ms / timed) : null,
    }))
        .sort((a, b) => b.calls - a.calls || a.endpoint.localeCompare(b.endpoint));
    summary.countries = [...countries.values()].filter((c) => c.checked > 0).sort((a, b) => b.checked - a.checked);
    summary.avgMs = summary.delivered ? Math.round(totalMs / summary.delivered) : null;
    summary.p95Ms = percentile(histogram, 0.95);
    // Comparable only if the whole earlier period was recorded.
    const previousStart = dayAt(2 * range - 1);
    const previous = Array.from({ length: range }, (_, i) => dayAt(range + i));
    const accountedSince = (_w = accounting === null || accounting === void 0 ? void 0 : accounting.firstRecordedDay) !== null && _w !== void 0 ? _w : callsSince;
    if (accountedSince && accountedSince <= previousStart && 2 * range <= 90) {
        summary.previousCharged = previous.reduce((sum, day) => sum + chargedOn(day), 0);
    }
    if (callsSince && callsSince <= previousStart) {
        summary.previousCalls = previous.reduce((sum, day) => sum + callsOn(day), 0);
    }
    const firstCharge = accounting === null || accounting === void 0 ? void 0 : accounting.firstRecordedDay;
    if (firstCharge && firstCharge < (callsSince !== null && callsSince !== void 0 ? callsSince : summary.today) && points[0].day < (callsSince !== null && callsSince !== void 0 ? callsSince : summary.today)) {
        summary.chargedOnlyBefore = callsSince !== null && callsSince !== void 0 ? callsSince : summary.today;
    }
    const existedBefore = (day) => !keyCreatedAt || (0, usageAnalytics_1.utcDay)(keyCreatedAt) < day;
    if (!firstCharge && recordingSince && points[0].day < recordingSince && existedBefore(recordingSince)) {
        summary.recordedSince = recordingSince;
    }
    return summary;
}
/**
 * How long the balance lasts at the pace of the last complete days. Null
 * before one full day of use, or when nothing was charged in that window.
 */
function forecastUsage({ accounting, days, now, remaining, endsAt }) {
    var _a;
    var _b;
    const accounted = accountingByDay(accounting);
    const recorded = new Map(days.map((day) => [day.day, day]));
    const first = [accounting === null || accounting === void 0 ? void 0 : accounting.firstRecordedDay, ...days.map((day) => day.day)]
        .filter((day) => typeof day === 'string')
        .sort()[0];
    if (!first)
        return null;
    const todayEpoch = Math.floor(now.getTime() / DAY_MS);
    let total = 0;
    let paceDays = 0;
    for (let ago = 1; ago <= PACE_DAYS; ago++) {
        const day = (0, usageAnalytics_1.utcDay)((todayEpoch - ago) * DAY_MS);
        // The first day of use is partial: only the days after it set the pace.
        if (day <= first)
            break;
        total += (_b = (_a = accounted.get(day)) === null || _a === void 0 ? void 0 : _a.charged) !== null && _b !== void 0 ? _b : sumEndpoints(recorded.get(day), 'ch');
        paceDays++;
    }
    if (!paceDays || !total)
        return null;
    const perDay = total / paceDays;
    const runsOutAt = now.getTime() + (remaining / perDay) * DAY_MS;
    const ends = endsAt && endsAt.getTime() > now.getTime() ? endsAt.getTime() : null;
    const runsShort = ends === null || runsOutAt < ends;
    return {
        perDay: Math.round(perDay),
        paceDays,
        per30Days: Math.round(perDay * 30),
        remaining,
        // Past a few years the date means "not a concern".
        runsOutOn: runsOutAt - now.getTime() < 3 * 365 * DAY_MS ? (0, usageAnalytics_1.utcDay)(runsOutAt) : null,
        endsOn: ends === null ? null : (0, usageAnalytics_1.utcDay)(ends),
        runsShort,
        leftOver: ends === null || runsShort ? null : Math.round(remaining - perDay * ((ends - now.getTime()) / DAY_MS)),
    };
}
const CSV_COLUMNS = ['date', 'endpoint', 'calls', 'charged', 'not_found', 'bad_requests', 'failed', 'avg_ms'];
/** One line per day and endpoint; outcomes are blank where only charges are known. */
function usageCsv(input) {
    var _a, _b;
    const lines = [CSV_COLUMNS.join(',')];
    const { days } = summarizeUsage(input);
    for (const { day } of days) {
        // The same attribution as the page, one day at a time.
        const oneDay = summarizeUsage({
            ...input,
            range: 7,
            now: new Date(`${day}T12:00:00Z`),
            days: input.days.filter((d) => d.day === day),
            accounting: input.accounting && {
                ...input.accounting,
                daily: Object.fromEntries(Object.entries((_a = input.accounting.daily) !== null && _a !== void 0 ? _a : {}).filter(([, slot]) => (slot === null || slot === void 0 ? void 0 : slot.day) === day)),
            },
        });
        for (const r of oneDay.endpoints) {
            const known = r.detailed;
            lines.push([day, `"${r.endpoint}"`, r.calls, r.charged, known ? r.notFound : '', known ? r.badRequests : '', known ? r.failed : '', (_b = r.avgMs) !== null && _b !== void 0 ? _b : ''].join(','));
        }
    }
    return `${lines.join('\n')}\n`;
}
