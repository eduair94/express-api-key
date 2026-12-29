"use strict";
/**
 * Pure renderer for the dashboard's "Usage" section. `usageSummary` computes
 * every number; this only draws them. The bars are plain HTML, so they stay
 * sharp at any width, and every chart has its numbers in a table as well.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.formatDuration = formatDuration;
exports.niceMax = niceMax;
exports.usageNotes = usageNotes;
exports.renderUsageSection = renderUsageSection;
const html_1 = require("./html");
const usageSummary_1 = require("./usageSummary");
// One colour per entity, checked for colour-blind separation on both surfaces.
const CHARGED = 'bg-indigo-600 dark:bg-indigo-400';
const FREE = 'bg-teal-600';
const MUTED = 'text-slate-500 dark:text-slate-400';
const SUBCARD = 'p-4 sm:p-5 bg-slate-50 dark:bg-slate-700/40 rounded-xl min-w-0';
const TH = 'pb-2 pr-4 font-medium whitespace-nowrap';
const TD = 'py-2.5 pr-4 last:pr-0 text-right whitespace-nowrap tabular-nums';
const ROW = 'border-t border-slate-200 dark:border-slate-700';
const MAX_COUNTRIES = 8;
function shortDate(day) {
    return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}
/** As {@link shortDate}, with the year once "Dec 1" could be read as a past or a nearer one. */
function forecastDate(day, now = new Date()) {
    const months = (Date.parse(day) - now.getTime()) / (30 * 86400000);
    return months < 10 ? shortDate(day) : `${shortDate(day)}, ${day.slice(0, 4)}`;
}
/** "840 ms", "1.4 s". */
function formatDuration(ms) {
    if (ms === null)
        return '—';
    return ms < 1000 ? `${ms} ms` : `${Number((ms / 1000).toFixed(1))} s`;
}
function compact(x) {
    if (x >= 1000000)
        return `${Number((x / 1000000).toFixed(1))}M`;
    if (x >= 10000)
        return `${Number((x / 1000).toFixed(1))}K`;
    return (0, html_1.formatCount)(x);
}
/** The next round number at or above `max` whose half is a whole number too. */
function niceMax(max) {
    var _a;
    if (max <= 4)
        return 4;
    const power = 10 ** Math.floor(Math.log10(max));
    const step = (_a = [1, 2, 2.5, 3, 4, 5, 6, 8, 10].find((m) => m * power >= max && Number.isInteger((m * power) / 2))) !== null && _a !== void 0 ? _a : 10;
    return step * power;
}
let regionNames;
function countryName(region) {
    var _a;
    if (regionNames === undefined) {
        try {
            regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
        }
        catch (_b) {
            regionNames = null;
        }
    }
    try {
        return (_a = regionNames === null || regionNames === void 0 ? void 0 : regionNames.of(region)) !== null && _a !== void 0 ? _a : region;
    }
    catch (_c) {
        return region;
    }
}
function delta(current, previous, range) {
    if (previous === null || previous === 0)
        return '';
    const change = (current - previous) / previous;
    const text = Math.abs(change) < 0.005 ? 'Same as' : `${change > 0 ? '+' : '−'}${(0, html_1.formatShare)(Math.abs(current - previous), previous)} vs`;
    return `${text} the previous ${range} days`;
}
function tileHtml({ label, value, notes }) {
    return `<div class="${SUBCARD}">
        <p class="text-xs ${MUTED} uppercase tracking-wide font-medium">${(0, html_1.escapeHtml)(label)}</p>
        <p class="text-2xl font-bold mt-1">${(0, html_1.escapeHtml)(value)}</p>
        ${notes
        .filter(Boolean)
        .map((note) => `<p class="text-sm ${MUTED} mt-1">${(0, html_1.escapeHtml)(note)}</p>`)
        .join('\n        ')}
      </div>`;
}
function balanceTile(forecast) {
    const label = 'Your balance lasts';
    if (!forecast) {
        return { label, value: '—', notes: ['Shown after one full day of charged requests.'] };
    }
    const pace = `About ${(0, html_1.formatCount)(forecast.perDay)} requests a day over the last ${forecast.paceDays === 1 ? 'full day' : `${forecast.paceDays} days`}, or ${(0, html_1.formatCount)(forecast.per30Days)} for 30 days.`;
    if (forecast.remaining <= 0)
        return { label, value: 'Used up', notes: [pace] };
    if (forecast.runsShort) {
        return {
            label,
            value: forecast.runsOutOn ? `Until ${forecastDate(forecast.runsOutOn)}` : 'Over 3 years',
            notes: [pace],
        };
    }
    return {
        label,
        value: `Past ${forecastDate(forecast.endsOn)}`,
        notes: [pace],
    };
}
function tiles({ summary: s, forecast, labels }) {
    var _a, _b;
    const checked = s.verdicts.positive + s.verdicts.negative;
    const items = (_a = labels === null || labels === void 0 ? void 0 : labels.items) !== null && _a !== void 0 ? _a : 'items';
    const result = [
        { label: 'Calls', value: (0, html_1.formatCount)(s.calls), notes: [delta(s.calls, s.previousCalls, s.range)] },
        {
            label: 'Requests charged',
            value: (0, html_1.formatCount)(s.charged),
            notes: [
                s.calls > s.charged ? `${(0, html_1.formatCount)(s.calls - s.charged)} calls were free` : '',
                delta(s.charged, s.previousCharged, s.range),
            ],
        },
    ];
    if (checked) {
        result.push({
            label: (_b = labels === null || labels === void 0 ? void 0 : labels.positive) !== null && _b !== void 0 ? _b : 'Found',
            value: (0, html_1.formatShare)(s.verdicts.positive, checked),
            notes: [`${(0, html_1.formatCount)(s.verdicts.positive)} of ${(0, html_1.formatCount)(checked)} ${items} checked`],
        });
    }
    result.push(balanceTile(forecast));
    return result;
}
function tooltip(point) {
    const free = point.calls - point.charged;
    return `${shortDate(point.day)}: ${(0, html_1.formatCount)(point.calls)} calls, ${(0, html_1.formatCount)(point.charged)} charged${free > 0 ? `, ${(0, html_1.formatCount)(free)} free` : ''}`;
}
/** Columns on one baseline, with a hairline grid and three axis values. */
function columnChart(options) {
    const max = niceMax(Math.max(0, ...options.bars.map((bar) => bar.parts.reduce((sum, p) => sum + p.value, 0))));
    const columns = options.bars
        .map(({ tip, parts }) => {
        const shown = parts.filter((p) => p.value > 0);
        const segments = shown
            .map((p, i) => {
            const top = i === shown.length - 1 ? ' rounded-t' : '';
            return `<span class="block w-full ${p.color}${top}" style="height:${((p.value / max) * 100).toFixed(2)}%;min-height:2px"></span>`;
        })
            .reverse()
            .join('');
        return `<span class="usage-col flex-1 min-w-0 h-full flex justify-center" data-usage-tip="${(0, html_1.escapeHtml)(tip)}"><span class="h-full w-full flex flex-col justify-end gap-[2px]" style="max-width:24px">${segments}</span></span>`;
    })
        .join('');
    const grid = [max, max / 2, 0]
        .map((tick, i) => `<span class="absolute inset-x-0 border-t border-slate-200 dark:border-slate-600" style="top:${i * 50}%"></span><span class="absolute right-full pr-2 text-xs ${MUTED} tabular-nums whitespace-nowrap" style="top:${i * 50}%;transform:translateY(-50%)">${compact(tick)}</span>`)
        .join('');
    return `<div class="pl-12 pt-2" role="img" aria-label="${(0, html_1.escapeHtml)(options.ariaLabel)}">
          <div class="relative ${options.height}">
            ${grid}
            <div class="absolute inset-0 flex items-end gap-[2px]">${columns}</div>
          </div>
          <div class="flex justify-between mt-2 text-xs ${MUTED}" aria-hidden="true">${options.axis
        .map((label) => `<span>${(0, html_1.escapeHtml)(label)}</span>`)
        .join('')}</div>
        </div>`;
}
const LEGEND = [
    ['Charged', CHARGED],
    ['Free', FREE],
]
    .map(([label, color]) => `<span class="inline-flex items-center gap-2"><span class="w-3 h-3 rounded-sm ${color}" aria-hidden="true"></span>${label}</span>`)
    .join('');
function dailyChart(s) {
    const free = s.calls > s.charged;
    const peak = s.days.reduce((best, day) => (day.calls > best.calls ? day : best), s.days[0]);
    const chart = columnChart({
        bars: s.days.map((point) => ({
            tip: tooltip(point),
            parts: [
                { value: point.charged, color: CHARGED },
                // Fewer calls than credits: calls that cost more than one.
                { value: Math.max(0, point.calls - point.charged), color: FREE },
            ],
        })),
        ariaLabel: `Calls per day over the last ${s.range} days. Busiest day: ${tooltip(peak)}.`,
        axis: [shortDate(s.days[0].day), shortDate(s.days[Math.floor(s.days.length / 2)].day), 'Today'],
        height: 'h-48',
    });
    return `<div class="mt-6">
      <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 mb-3">
        <h4 class="font-semibold">Calls per day</h4>
        <div class="flex gap-4 text-sm ${MUTED}">${free ? LEGEND : ''}</div>
      </div>
      ${chart}
      <details class="mt-3 text-sm">
        <summary class="cursor-pointer ${MUTED} focus-ring rounded w-fit">Show the numbers by day</summary>
        <div class="mt-3 overflow-auto max-h-80">
          <table class="w-full text-left">
            <caption class="sr-only">Calls and charged requests per day (UTC)</caption>
            <thead class="text-xs uppercase tracking-wide ${MUTED}"><tr><th scope="col" class="${TH}">Day (UTC)</th><th scope="col" class="${TH} text-right">Calls</th><th scope="col" class="${TH} text-right">Charged</th></tr></thead>
            <tbody>${[...s.days]
        .reverse()
        .map((p) => `<tr class="${ROW}"><td class="py-2 pr-4 whitespace-nowrap">${(0, html_1.escapeHtml)((0, html_1.formatUtcDate)(p.day))}</td><td class="${TD}">${(0, html_1.formatCount)(p.calls)}</td><td class="${TD}">${(0, html_1.formatCount)(p.charged)}</td></tr>`)
        .join('')}</tbody>
          </table>
        </div>
      </details>
    </div>`;
}
/**
 * Too narrow for every column, the table keeps calls and charges, and the rest
 * goes on a line under the endpoint: nothing is left behind a sideways scroll.
 */
const WIDE_CELL = 'hidden lg:table-cell';
function endpointDetails(r) {
    if (!r.detailed)
        return '';
    const line = [
        `${(0, html_1.formatCount)(r.notFound)} not found`,
        r.badRequests ? `${(0, html_1.formatCount)(r.badRequests)} bad requests` : '',
        r.failed ? `${(0, html_1.formatCount)(r.failed)} failed` : '',
        r.avgMs === null ? '' : formatDuration(r.avgMs),
    ];
    return `<span class="block lg:hidden mt-1 font-sans text-xs ${MUTED}">${line.filter(Boolean).join(' · ')}</span>`;
}
function endpointRow(r, total) {
    const outcome = (value) => (r.detailed ? (0, html_1.formatCount)(value) : '—');
    return `<tr class="${ROW}">
            <th scope="row" class="py-2.5 pr-4 font-normal font-mono-key text-xs sm:text-sm break-words">${(0, html_1.escapeHtml)(r.endpoint)}${endpointDetails(r)}</th>
            <td class="${TD}">${(0, html_1.formatCount)(r.calls)}</td>
            <td class="${TD} max-lg:pr-0">${(0, html_1.formatCount)(r.charged)}</td>
            <td class="${TD} ${WIDE_CELL}">${(0, html_1.formatShare)(r.calls, total)}</td>
            <td class="${TD} ${WIDE_CELL}">${outcome(r.notFound)}</td>
            <td class="${TD} ${WIDE_CELL}">${outcome(r.badRequests)}</td>
            <td class="${TD} ${WIDE_CELL}">${outcome(r.failed)}</td>
            <td class="${TD} ${WIDE_CELL}">${formatDuration(r.avgMs)}</td>
          </tr>`;
}
function endpointTable(s) {
    const heads = ['Calls', 'Charged'];
    const wideHeads = ['Share', 'Not found', 'Bad request', 'Failed', 'Avg. time'];
    const head = (label, extra) => `<th scope="col" class="${TH} text-right last:pr-0 ${extra}">${label}</th>`;
    return `<div class="mt-8">
      <h4 class="font-semibold">Calls by endpoint</h4>
      <div class="mt-3">
        <table class="w-full text-sm text-left">
          <thead class="text-xs uppercase tracking-wide ${MUTED}">
            <tr><th scope="col" class="${TH}">Endpoint</th>${heads
        .map((label) => head(label, label === 'Charged' ? 'max-lg:pr-0' : ''))
        .join('')}${wideHeads.map((label) => head(label, WIDE_CELL)).join('')}</tr>
          </thead>
          <tbody>
          ${s.endpoints.map((r) => endpointRow(r, s.calls)).join('\n          ')}
          </tbody>
        </table>
      </div>
      <p class="text-xs ${MUTED} mt-2">Bad request: a malformed call, never charged. Failed: we could not answer, never charged.</p>
    </div>`;
}
/** A horizontal split of two parts, with both named and counted. */
function splitBar(parts) {
    const total = parts.reduce((sum, p) => sum + p.value, 0);
    return `<div class="flex gap-[2px] h-3 mt-3" aria-hidden="true">${parts
        .filter((p) => p.value > 0)
        .map((p) => `<span class="${p.color} first:rounded-l last:rounded-r" style="flex:${p.value} 1 0;min-width:3px"></span>`)
        .join('')}</div>
      <dl class="mt-3 space-y-1 text-sm">${parts
        .map((p) => `<div class="flex justify-between gap-4"><dt class="inline-flex items-center gap-2"><span class="w-3 h-3 rounded-sm ${p.color}" aria-hidden="true"></span>${(0, html_1.escapeHtml)(p.label)}</dt><dd class="tabular-nums">${(0, html_1.formatCount)(p.value)} <span class="${MUTED}">(${(0, html_1.formatShare)(p.value, total)})</span></dd></div>`)
        .join('')}</dl>`;
}
function sourceCard(s, labels) {
    var _a, _b;
    const { stored, live, storedFree } = s.source;
    if (!stored && !live)
        return '';
    const items = (_a = labels === null || labels === void 0 ? void 0 : labels.items) !== null && _a !== void 0 ? _a : 'items';
    const asked = s.verdicts.noRecord + stored;
    const lines = [
        storedFree ? `Database answers saved you ${(0, html_1.formatCount)(storedFree)} requests.` : '',
        s.verdicts.noRecord >= usageSummary_1.MIN_SAMPLE
            ? `${(0, html_1.formatCount)(s.verdicts.noRecord)} ${items} you asked the database for had no record (${(0, html_1.formatShare)(s.verdicts.noRecord, asked)}).`
            : '',
        // Advice only for who would gain from it.
        live > stored && live >= usageSummary_1.MIN_SAMPLE ? ((_b = labels === null || labels === void 0 ? void 0 : labels.storedHint) !== null && _b !== void 0 ? _b : '') : '',
    ].filter(Boolean);
    return `<div class="${SUBCARD}">
        <h4 class="font-semibold">Database or live</h4>
        ${splitBar([
        { label: 'From our database', value: stored, color: FREE },
        { label: 'Checked live', value: live, color: CHARGED },
    ])}
        ${lines.map((line) => `<p class="text-sm ${MUTED} mt-3">${(0, html_1.escapeHtml)(line)}</p>`).join('')}
      </div>`;
}
function countryCard(s, labels) {
    var _a, _b;
    if (!s.countries.length)
        return '';
    const top = s.countries.slice(0, MAX_COUNTRIES);
    const rest = s.countries.slice(MAX_COUNTRIES).reduce((sum, c) => ({ ...sum, positive: sum.positive + c.positive, checked: sum.checked + c.checked }), { region: '', positive: 0, checked: 0 });
    const rows = rest.checked ? [...top, rest] : top;
    const items = (_a = labels === null || labels === void 0 ? void 0 : labels.items) !== null && _a !== void 0 ? _a : 'items';
    return `<div class="${SUBCARD}">
        <h4 class="font-semibold">Results by country</h4>
        <table class="w-full text-sm text-left mt-3">
          <thead class="text-xs uppercase tracking-wide ${MUTED}"><tr><th scope="col" class="${TH}">Country</th><th scope="col" class="${TH} text-right">${(0, html_1.escapeHtml)(items)}</th><th scope="col" class="pb-2 font-medium text-right">${(0, html_1.escapeHtml)((_b = labels === null || labels === void 0 ? void 0 : labels.positive) !== null && _b !== void 0 ? _b : 'Found')}</th></tr></thead>
          <tbody>${rows
        .map((c) => `<tr class="${ROW}"><th scope="row" class="py-2 pr-4 font-normal">${(0, html_1.escapeHtml)(c.region ? countryName(c.region) : `${s.countries.length - MAX_COUNTRIES} more`)}</th><td class="py-2 pr-4 text-right tabular-nums">${(0, html_1.formatCount)(c.checked)}</td><td class="py-2 text-right tabular-nums">${(0, html_1.formatShare)(c.positive, c.checked)}</td></tr>`)
        .join('')}</tbody>
        </table>
      </div>`;
}
function speedCard(s) {
    if (!s.delivered && !s.refused.rate)
        return '';
    const facts = [
        ['Average answer time', formatDuration(s.avgMs)],
        ['95% of answers within', s.p95Ms === null ? (s.delivered ? 'over 30 s' : '—') : formatDuration(s.p95Ms)],
        ['Failed on our side, not charged', `${(0, html_1.formatCount)(s.failed)} (${(0, html_1.formatShare)(s.failed, s.delivered)})`],
        ['You disconnected before the answer', (0, html_1.formatCount)(s.aborted)],
        ['Refused: over your rate limit', (0, html_1.formatCount)(s.refused.rate)],
        ['Refused: no balance or expired key', (0, html_1.formatCount)(s.refused.quota + s.refused.expired)],
    ];
    return `<div class="${SUBCARD}">
        <h4 class="font-semibold">Speed and reliability</h4>
        <dl class="mt-3 text-sm">${facts
        .map(([label, value]) => `<div class="flex justify-between gap-4 py-2 border-t border-slate-200 dark:border-slate-700 first:border-t-0"><dt class="${MUTED}">${label}</dt><dd class="tabular-nums whitespace-nowrap">${(0, html_1.escapeHtml)(value)}</dd></div>`)
        .join('')}</dl>
      </div>`;
}
function hoursCard(s) {
    const total = s.hours.reduce((a, b) => a + b, 0);
    if (total < usageSummary_1.MIN_SAMPLE)
        return '';
    const label = (hour) => `${String(hour).padStart(2, '0')}:00`;
    const peak = s.hours.indexOf(Math.max(...s.hours));
    return `<div class="${SUBCARD}">
        <h4 class="font-semibold">Calls by hour (UTC)</h4>
        <p class="text-sm ${MUTED} mt-1">Busiest at ${label(peak)}, with ${(0, html_1.formatShare)(s.hours[peak], total)} of your calls.</p>
        <div class="mt-3">${columnChart({
        bars: s.hours.map((value, hour) => ({
            tip: `${label(hour)} UTC: ${(0, html_1.formatCount)(value)} calls`,
            parts: [{ value, color: CHARGED }],
        })),
        ariaLabel: `Calls by hour of the day in UTC. ${s.hours.map((v, h) => `${label(h)} ${(0, html_1.formatCount)(v)}`).join(', ')}.`,
        axis: ['00:00', '12:00', '23:00'],
        height: 'h-28',
    })}</div>
      </div>`;
}
/** A key's limit in words: "20 requests per second", "1 request every 2 seconds". */
function speedLimit(minIntervalSeconds) {
    if (!(minIntervalSeconds > 0))
        return 'your rate limit';
    if (minIntervalSeconds > 1)
        return `1 request every ${minIntervalSeconds} seconds`;
    const perSecond = Number((1 / minIntervalSeconds).toFixed(1));
    return `${perSecond} ${perSecond === 1 ? 'request' : 'requests'} per second`;
}
/** What the numbers ask the reader to do, most urgent first. */
function usageNotes(input) {
    var _a;
    const { summary: s, forecast: f, labels, renewLink, minIntervalSeconds } = input;
    const notes = [];
    const renew = (label) => (renewLink ? { href: renewLink, label } : undefined);
    if (f && f.remaining > 0 && f.runsShort && f.runsOutOn && f.endsOn) {
        notes.push({
            text: `At this pace your ${(0, html_1.formatCount)(f.remaining)} remaining requests run out around ${forecastDate(f.runsOutOn)}, before ${forecastDate(f.endsOn)}, when your current period ends.`,
            link: renew('Add credits'),
        });
    }
    else if (f && f.leftOver && f.leftOver > f.remaining * 0.1 && f.endsOn) {
        notes.push({
            text: `At this pace about ${(0, html_1.formatCount)(f.leftOver)} requests will still be unused on ${forecastDate(f.endsOn)}, when your current period ends.${input.balanceCarriesOver && renewLink ? ' A renewal keeps them.' : ''}`,
        });
    }
    if (s.refused.quota + s.refused.expired > 0) {
        notes.push({
            text: `${(0, html_1.formatCount)(s.refused.quota + s.refused.expired)} calls were refused because the key had no balance or had expired.`,
            link: renew('Renew'),
        });
    }
    if (s.refused.rate >= usageSummary_1.MIN_SAMPLE) {
        notes.push({
            text: `${(0, html_1.formatCount)(s.refused.rate)} calls were refused for going over your limit of ${speedLimit(minIntervalSeconds)}. They were not charged. Space your calls out and none is lost.${(labels === null || labels === void 0 ? void 0 : labels.rateHint) ? ` ${labels.rateHint}` : ''}`,
        });
    }
    const checked = s.countries.reduce((sum, c) => sum + c.checked, 0);
    const positive = s.countries.reduce((sum, c) => sum + c.positive, 0);
    const weakest = s.countries
        .filter((c) => c.checked >= 100 && c.checked >= checked * 0.05 && c.positive / c.checked < positive / checked - 0.15)
        .sort((a, b) => a.positive / a.checked - b.positive / b.checked)[0];
    if (weakest) {
        notes.push({
            text: `${countryName(weakest.region)} is your weakest list: ${(0, html_1.formatShare)(weakest.positive, weakest.checked)} ${((_a = labels === null || labels === void 0 ? void 0 : labels.positive) !== null && _a !== void 0 ? _a : 'Found').replace(/^./, (c) => c.toLowerCase())}, against ${(0, html_1.formatShare)(positive, checked)} across all countries.`,
        });
    }
    return notes;
}
function notesHtml(notes) {
    if (!notes.length)
        return '';
    return `<ul class="mt-6 space-y-2 p-4 sm:p-5 bg-indigo-50 dark:bg-indigo-900/20 border border-indigo-200 dark:border-indigo-800 rounded-xl text-sm">${notes
        .map((note) => `<li>${(0, html_1.escapeHtml)(note.text)}${note.link
        ? ` <a href="${(0, html_1.escapeHtml)(note.link.href)}" target="_blank" rel="noopener noreferrer" class="font-semibold underline underline-offset-2 text-indigo-700 dark:text-indigo-300 focus-ring rounded">${(0, html_1.escapeHtml)(note.link.label)}</a>`
        : ''}</li>`)
        .join('')}</ul>`;
}
function rangeNav(range, dashboardPath) {
    const links = usageSummary_1.USAGE_RANGES.map((days) => {
        const current = days === range;
        const tone = current
            ? 'bg-indigo-600 text-white'
            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700';
        return `<a href="${(0, html_1.escapeHtml)(dashboardPath)}?days=${days}#usage" class="px-3 py-2 rounded-md font-medium transition-colors focus-ring ${tone}"${current ? ' aria-current="true"' : ''}>${days} days</a>`;
    }).join('');
    return `<nav class="flex gap-1 p-1 border border-slate-200 dark:border-slate-700 rounded-lg text-sm" aria-label="Period">${links}</nav>`;
}
const TOOLTIP_SCRIPT = `<div id="usageTip" class="fixed z-50 hidden pointer-events-none px-3 py-2 rounded-md bg-slate-900 text-white text-xs shadow-lg max-w-[16rem]"></div>
    <script>
      (function () {
        var section = document.getElementById('usage');
        var tip = document.getElementById('usageTip');
        function hide() { tip.classList.add('hidden'); }
        section.addEventListener('pointermove', show);
        section.addEventListener('pointerdown', show);
        section.addEventListener('pointerleave', hide);
        window.addEventListener('scroll', hide, { passive: true });
        function show(event) {
          var bar = event.target.closest('[data-usage-tip]');
          if (!bar) return hide();
          tip.textContent = bar.getAttribute('data-usage-tip');
          tip.classList.remove('hidden');
          var left = Math.min(event.clientX + 12, window.innerWidth - tip.offsetWidth - 8);
          tip.style.left = Math.max(8, left) + 'px';
          tip.style.top = Math.max(8, event.clientY - tip.offsetHeight - 12) + 'px';
        }
      })();
    </script>`;
function renderUsageSection(input) {
    const { summary: s, dashboardPath, labels } = input;
    const refused = s.refused.rate + s.refused.quota + s.refused.expired;
    const empty = !s.calls && !refused;
    const tileList = tiles(input);
    const columns = tileList.length === 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3';
    const stacks = [
        [sourceCard(s, labels), speedCard(s)],
        [countryCard(s, labels), hoursCard(s)],
    ]
        .map((cards) => cards.filter(Boolean))
        .filter((cards) => cards.length);
    const since = s.recordedSince && (0, html_1.escapeHtml)((0, html_1.formatUtcDate)(s.recordedSince));
    const noCalls = since ? `No calls since ${since}, when usage began to be recorded.` : `No calls in the last ${s.range} days.`;
    const body = empty
        ? `<p class="mt-6 text-sm ${MUTED}">${noCalls} They appear here within seconds of being made.</p>`
        : `<div class="grid grid-cols-1 sm:grid-cols-2 ${columns} gap-4 mt-6">
      ${tileList.map(tileHtml).join('\n      ')}
    </div>
    ${notesHtml(usageNotes(input))}
    ${dailyChart(s)}
    ${endpointTable(s)}
    ${stacks.length ? `<div class="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-8">${stacks.map((cards) => `<div class="min-w-0 space-y-4">${cards.join('\n      ')}</div>`).join('')}</div>` : ''}
    ${TOOLTIP_SCRIPT}`;
    return `
  <section id="usage" class="${html_1.CARD_CLASS}" aria-labelledby="usageHeading">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div class="min-w-0">
        <h3 id="usageHeading" class="text-lg font-semibold">Usage</h3>
        <p class="text-sm ${MUTED} mt-1">Days are in UTC; today is still running.${s.chargedOnlyBefore && !empty
        ? ` Before ${(0, html_1.escapeHtml)((0, html_1.formatUtcDate)(s.chargedOnlyBefore))} only charged calls were recorded.`
        : ''}${since && !empty ? ` Usage is recorded since ${since}; earlier calls are not shown.` : ''}</p>
      </div>
      <div class="flex flex-wrap items-center gap-3">
        ${rangeNav(s.range, dashboardPath)}
        ${empty ? '' : `<a href="${(0, html_1.escapeHtml)(dashboardPath)}/usage.csv?days=${s.range}" download class="px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg text-sm font-medium text-indigo-600 dark:text-indigo-400 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors focus-ring">Download CSV</a>`}
      </div>
    </div>
    ${body}
  </section>`;
}
