/**
 * Pure renderer for the dashboard's "Usage" section. `usageSummary` computes
 * every number; this only draws them. The bars are plain HTML, so they stay
 * sharp at any width, and every chart has its numbers in a table as well.
 */

import { CARD_CLASS, escapeHtml, formatCount, formatDecimal, formatShare, formatUtcDate } from './html'
import { lang, locale, t } from './i18n'
import type { UsageAnalyticsLabels } from '../usageAnalytics'
import {
  MIN_SAMPLE,
  USAGE_RANGES,
  type CountryRow,
  type EndpointRow,
  type UsageDayPoint,
  type UsageForecast,
  type UsageSummary,
} from './usageSummary'

export interface UsageSectionInput {
  summary: UsageSummary
  forecast: UsageForecast | null
  labels?: UsageAnalyticsLabels
  dashboardPath: string
  /** Checkout link of this key; null = none. */
  renewLink: string | null
  /** Requests left at the end of the period are kept by a renewal. */
  balanceCarriesOver?: boolean
  /** The key's rate limit, for the "refused" note. */
  minIntervalSeconds: number
  /** Where the CSV is served; default `${dashboardPath}/usage.csv`. */
  csvPath?: string
  /** True when `renewLink` stays on this page instead of opening a checkout. */
  renewInPage?: boolean
  /** False when the page brings {@link USAGE_TOOLTIP_JS} itself. Default true. */
  inlineScript?: boolean
}

// One colour per entity, checked for colour-blind separation on both surfaces.
const CHARGED = 'bg-indigo-600 dark:bg-indigo-400'
const FREE = 'bg-teal-600'
const MUTED = 'text-slate-500 dark:text-slate-400'
const SUBCARD = 'p-4 sm:p-5 bg-slate-50 dark:bg-slate-700/40 rounded-xl min-w-0'
const TH = 'pb-2 pr-4 font-medium whitespace-nowrap'
const TD = 'py-2.5 pr-4 last:pr-0 text-right whitespace-nowrap tabular-nums'
const ROW = 'border-t border-slate-200 dark:border-slate-700'
const MAX_COUNTRIES = 8

function shortDate(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString(locale(), { month: 'short', day: 'numeric', timeZone: 'UTC' })
}

/** As {@link shortDate}, with the year once "Dec 1" could be read as a past or a nearer one. */
function forecastDate(day: string, now = new Date()): string {
  const months = (Date.parse(day) - now.getTime()) / (30 * 86_400_000)
  return months < 10 ? shortDate(day) : `${shortDate(day)}, ${day.slice(0, 4)}`
}

/** "840 ms", "1.4 s". */
export function formatDuration(ms: number | null): string {
  if (ms === null) return '—'
  return ms < 1000 ? `${ms} ms` : `${formatDecimal(ms / 1000)} s`
}

function compact(x: number): string {
  if (x >= 1_000_000) return `${formatDecimal(x / 1_000_000)}M`
  if (x >= 10_000) return `${formatDecimal(x / 1_000)}K`
  return formatCount(x)
}

/** The next round number at or above `max` whose half is a whole number too. */
export function niceMax(max: number): number {
  if (max <= 4) return 4
  const power = 10 ** Math.floor(Math.log10(max))
  const step = [1, 2, 2.5, 3, 4, 5, 6, 8, 10].find((m) => m * power >= max && Number.isInteger((m * power) / 2)) ?? 10
  return step * power
}

type RegionNames = { of(code: string): string | undefined } | null
const regionNames = new Map<string, RegionNames>()
function countryName(region: string): string {
  if (!regionNames.has(lang())) {
    let names: RegionNames = null
    try {
      names = new (Intl as any).DisplayNames([locale()], { type: 'region' })
    } catch { /* the code is shown */ }
    regionNames.set(lang(), names)
  }
  try {
    return regionNames.get(lang())?.of(region) ?? region
  } catch {
    return region
  }
}

function delta(current: number, previous: number | null, range: number): string {
  if (previous === null || previous === 0) return ''
  const change = (current - previous) / previous
  if (Math.abs(change) < 0.005) return t('Same as the previous {days} days', { days: range })
  return t('{change} vs the previous {days} days', {
    change: `${change > 0 ? '+' : '−'}${formatShare(Math.abs(current - previous), previous)}`,
    days: range,
  })
}

interface Tile {
  label: string
  value: string
  notes: string[]
}

function tileHtml({ label, value, notes }: Tile): string {
  return `<div class="${SUBCARD}">
        <p class="text-xs ${MUTED} uppercase tracking-wide font-medium">${escapeHtml(label)}</p>
        <p class="text-2xl font-bold mt-1">${escapeHtml(value)}</p>
        ${notes
          .filter(Boolean)
          .map((note) => `<p class="text-sm ${MUTED} mt-1">${escapeHtml(note)}</p>`)
          .join('\n        ')}
      </div>`
}

function balanceTile(forecast: UsageForecast | null): Tile {
  const label = t('Your balance lasts')
  if (!forecast) {
    return { label, value: '—', notes: [t('Shown after one full day of charged requests.')] }
  }
  const pace = t(
    forecast.paceDays === 1
      ? 'About {perDay} requests a day over the last full day, or {per30Days} for 30 days.'
      : 'About {perDay} requests a day over the last {days} days, or {per30Days} for 30 days.',
    { perDay: formatCount(forecast.perDay), per30Days: formatCount(forecast.per30Days), days: forecast.paceDays },
  )
  if (forecast.remaining <= 0) return { label, value: t('Used up'), notes: [pace] }
  if (forecast.runsShort) {
    return {
      label,
      value: forecast.runsOutOn ? t('Until {date}', { date: forecastDate(forecast.runsOutOn) }) : t('Over 3 years'),
      notes: [pace],
    }
  }
  return {
    label,
    value: t('Past {date}', { date: forecastDate(forecast.endsOn!) }),
    notes: [pace],
  }
}

function tiles({ summary: s, forecast, labels }: UsageSectionInput): Tile[] {
  const checked = s.verdicts.positive + s.verdicts.negative
  const items = labels?.items ?? t('items')
  const result: Tile[] = [
    { label: t('Calls'), value: formatCount(s.calls), notes: [delta(s.calls, s.previousCalls, s.range)] },
    {
      label: t('Requests charged'),
      value: formatCount(s.charged),
      notes: [
        s.calls > s.charged ? t('{n} calls were free', { n: formatCount(s.calls - s.charged) }) : '',
        delta(s.charged, s.previousCharged, s.range),
      ],
    },
  ]
  if (checked) {
    result.push({
      label: labels?.positive ?? t('Found'),
      value: formatShare(s.verdicts.positive, checked),
      notes: [t('{found} of {checked} {items} checked', { found: formatCount(s.verdicts.positive), checked: formatCount(checked), items })],
    })
  }
  result.push(balanceTile(forecast))
  return result
}

function tooltip(point: UsageDayPoint): string {
  const free = point.calls - point.charged
  return t(free > 0 ? '{day}: {calls} calls, {charged} charged, {free} free' : '{day}: {calls} calls, {charged} charged', {
    day: shortDate(point.day),
    calls: formatCount(point.calls),
    charged: formatCount(point.charged),
    free: formatCount(free),
  })
}

interface Bar {
  tip: string
  /** Bottom to top. */
  parts: Array<{ value: number; color: string }>
}

/** Columns on one baseline, with a hairline grid and three axis values. */
function columnChart(options: { bars: Bar[]; ariaLabel: string; axis: string[]; height: string }): string {
  const max = niceMax(Math.max(0, ...options.bars.map((bar) => bar.parts.reduce((sum, p) => sum + p.value, 0))))
  const columns = options.bars
    .map(({ tip, parts }) => {
      const shown = parts.filter((p) => p.value > 0)
      const segments = shown
        .map((p, i) => {
          const top = i === shown.length - 1 ? ' rounded-t' : ''
          return `<span class="block w-full ${p.color}${top}" style="height:${((p.value / max) * 100).toFixed(2)}%;min-height:2px"></span>`
        })
        .reverse()
        .join('')
      return `<span class="usage-col flex-1 min-w-0 h-full flex justify-center" data-usage-tip="${escapeHtml(tip)}"><span class="h-full w-full flex flex-col justify-end gap-[2px]" style="max-width:24px">${segments}</span></span>`
    })
    .join('')
  const grid = [max, max / 2, 0]
    .map(
      (tick, i) =>
        `<span class="absolute inset-x-0 border-t border-slate-200 dark:border-slate-600" style="top:${i * 50}%"></span><span class="absolute right-full pr-2 text-xs ${MUTED} tabular-nums whitespace-nowrap" style="top:${i * 50}%;transform:translateY(-50%)">${compact(tick)}</span>`,
    )
    .join('')
  return `<div class="pl-12 pt-2" role="img" aria-label="${escapeHtml(options.ariaLabel)}">
          <div class="relative ${options.height}">
            ${grid}
            <div class="absolute inset-0 flex items-end gap-[2px]">${columns}</div>
          </div>
          <div class="flex justify-between mt-2 text-xs ${MUTED}" aria-hidden="true">${options.axis
            .map((label) => `<span>${escapeHtml(label)}</span>`)
            .join('')}</div>
        </div>`
}

const legend = (): string =>
  [
    [t('Charged'), CHARGED],
    [t('Free'), FREE],
  ]
    .map(
      ([label, color]) =>
        `<span class="inline-flex items-center gap-2"><span class="w-3 h-3 rounded-sm ${color}" aria-hidden="true"></span>${label}</span>`,
    )
    .join('')

function dailyChart(s: UsageSummary): string {
  const free = s.calls > s.charged
  const peak = s.days.reduce((best, day) => (day.calls > best.calls ? day : best), s.days[0])
  const chart = columnChart({
    bars: s.days.map((point) => ({
      tip: tooltip(point),
      parts: [
        { value: point.charged, color: CHARGED },
        { value: point.calls - point.charged, color: FREE },
      ],
    })),
    ariaLabel: t('Calls per day over the last {days} days. Busiest day: {peak}.', { days: s.range, peak: tooltip(peak) }),
    axis: [shortDate(s.days[0].day), shortDate(s.days[Math.floor(s.days.length / 2)].day), t('Today')],
    height: 'h-48',
  })
  return `<div class="mt-6">
      <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 mb-3">
        <h4 class="font-semibold">${t('Calls per day')}</h4>
        <div class="flex gap-4 text-sm ${MUTED}">${free ? legend() : ''}</div>
      </div>
      ${chart}
      <details class="mt-3 text-sm">
        <summary class="cursor-pointer ${MUTED} focus-ring rounded w-fit">${t('Show the numbers by day')}</summary>
        <div class="mt-3 overflow-auto max-h-80">
          <table class="w-full text-left">
            <caption class="sr-only">${t('Calls and charged requests per day (UTC)')}</caption>
            <thead class="text-xs uppercase tracking-wide ${MUTED}"><tr><th scope="col" class="${TH}">${t('Day (UTC)')}</th><th scope="col" class="${TH} text-right">${t('Calls')}</th><th scope="col" class="${TH} text-right">${t('Charged')}</th></tr></thead>
            <tbody>${[...s.days]
              .reverse()
              .map(
                (p) =>
                  `<tr class="${ROW}"><td class="py-2 pr-4 whitespace-nowrap">${escapeHtml(formatUtcDate(p.day))}</td><td class="${TD}">${formatCount(p.calls)}</td><td class="${TD}">${formatCount(p.charged)}</td></tr>`,
              )
              .join('')}</tbody>
          </table>
        </div>
      </details>
    </div>`
}

/**
 * Too narrow for every column, the table keeps calls and charges, and the rest
 * goes on a line under the endpoint: nothing is left behind a sideways scroll.
 */
const WIDE_CELL = 'hidden lg:table-cell'

function endpointDetails(r: EndpointRow): string {
  if (!r.detailed) return ''
  const line = [
    t('{n} not found', { n: formatCount(r.notFound) }),
    r.badRequests ? t('{n} bad requests', { n: formatCount(r.badRequests) }) : '',
    r.failed ? t('{n} failed', { n: formatCount(r.failed) }) : '',
    r.avgMs === null ? '' : formatDuration(r.avgMs),
  ]
  return `<span class="block lg:hidden mt-1 font-sans text-xs ${MUTED}">${line.filter(Boolean).join(' · ')}</span>`
}

function endpointRow(r: EndpointRow, total: number): string {
  const outcome = (value: number) => (r.detailed ? formatCount(value) : '—')
  return `<tr class="${ROW}">
            <th scope="row" class="py-2.5 pr-4 font-normal font-mono-key text-xs sm:text-sm break-words">${escapeHtml(r.endpoint)}${endpointDetails(r)}</th>
            <td class="${TD}">${formatCount(r.calls)}</td>
            <td class="${TD} max-lg:pr-0">${formatCount(r.charged)}</td>
            <td class="${TD} ${WIDE_CELL}">${formatShare(r.calls, total)}</td>
            <td class="${TD} ${WIDE_CELL}">${outcome(r.notFound)}</td>
            <td class="${TD} ${WIDE_CELL}">${outcome(r.badRequests)}</td>
            <td class="${TD} ${WIDE_CELL}">${outcome(r.failed)}</td>
            <td class="${TD} ${WIDE_CELL}">${formatDuration(r.avgMs)}</td>
          </tr>`
}

function endpointTable(s: UsageSummary): string {
  const heads: Array<[label: string, extra: string]> = [
    [t('Calls'), ''],
    [t('Charged'), 'max-lg:pr-0'],
  ]
  const wideHeads = [t('Share'), t('Not found'), t('Bad request'), t('Failed'), t('Avg. time')]
  const head = (label: string, extra: string) =>
    `<th scope="col" class="${TH} text-right last:pr-0 ${extra}">${label}</th>`
  return `<div class="mt-8">
      <h4 class="font-semibold">${t('Calls by endpoint')}</h4>
      <div class="mt-3">
        <table class="w-full text-sm text-left">
          <thead class="text-xs uppercase tracking-wide ${MUTED}">
            <tr><th scope="col" class="${TH}">${t('Endpoint')}</th>${heads
              .map(([label, extra]) => head(label, extra))
              .join('')}${wideHeads.map((label) => head(label, WIDE_CELL)).join('')}</tr>
          </thead>
          <tbody>
          ${s.endpoints.map((r) => endpointRow(r, s.calls)).join('\n          ')}
          </tbody>
        </table>
      </div>
      <p class="text-xs ${MUTED} mt-2">${t('Bad request: a malformed call, never charged. Failed: we could not answer, never charged.')}</p>
    </div>`
}

/** A horizontal split of two parts, with both named and counted. */
function splitBar(parts: Array<{ label: string; value: number; color: string }>): string {
  const total = parts.reduce((sum, p) => sum + p.value, 0)
  return `<div class="flex gap-[2px] h-3 mt-3" aria-hidden="true">${parts
    .filter((p) => p.value > 0)
    .map((p) => `<span class="${p.color} first:rounded-l last:rounded-r" style="flex:${p.value} 1 0;min-width:3px"></span>`)
    .join('')}</div>
      <dl class="mt-3 space-y-1 text-sm">${parts
        .map(
          (p) =>
            `<div class="flex justify-between gap-4"><dt class="inline-flex items-center gap-2"><span class="w-3 h-3 rounded-sm ${p.color}" aria-hidden="true"></span>${escapeHtml(p.label)}</dt><dd class="tabular-nums">${formatCount(p.value)} <span class="${MUTED}">(${formatShare(p.value, total)})</span></dd></div>`,
        )
        .join('')}</dl>`
}

function sourceCard(s: UsageSummary, labels: UsageAnalyticsLabels | undefined): string {
  const { stored, live, storedFree } = s.source
  if (!stored && !live) return ''
  const items = labels?.items ?? t('items')
  const asked = s.verdicts.noRecord + stored
  const lines = [
    storedFree ? t('Database answers saved you {n} requests.', { n: formatCount(storedFree) }) : '',
    s.verdicts.noRecord >= MIN_SAMPLE
      ? t('{n} {items} you asked the database for had no record ({share}).', {
          n: formatCount(s.verdicts.noRecord),
          items,
          share: formatShare(s.verdicts.noRecord, asked),
        })
      : '',
    // Advice only for who would gain from it.
    live > stored && live >= MIN_SAMPLE ? (labels?.storedHint ?? '') : '',
  ].filter(Boolean)
  return `<div class="${SUBCARD}">
        <h4 class="font-semibold">${t('Database or live')}</h4>
        ${splitBar([
          { label: t('From our database'), value: stored, color: FREE },
          { label: t('Checked live'), value: live, color: CHARGED },
        ])}
        ${lines.map((line) => `<p class="text-sm ${MUTED} mt-3">${escapeHtml(line)}</p>`).join('')}
      </div>`
}

function countryCard(s: UsageSummary, labels: UsageAnalyticsLabels | undefined): string {
  if (!s.countries.length) return ''
  const top = s.countries.slice(0, MAX_COUNTRIES)
  const rest = s.countries.slice(MAX_COUNTRIES).reduce<CountryRow>(
    (sum, c) => ({ ...sum, positive: sum.positive + c.positive, checked: sum.checked + c.checked }),
    { region: '', positive: 0, checked: 0 },
  )
  const rows = rest.checked ? [...top, rest] : top
  const items = labels?.items ?? t('items')
  return `<div class="${SUBCARD}">
        <h4 class="font-semibold">${t('Results by country')}</h4>
        <table class="w-full text-sm text-left mt-3">
          <thead class="text-xs uppercase tracking-wide ${MUTED}"><tr><th scope="col" class="${TH}">${t('Country')}</th><th scope="col" class="${TH} text-right">${escapeHtml(items)}</th><th scope="col" class="pb-2 font-medium text-right">${escapeHtml(labels?.positive ?? t('Found'))}</th></tr></thead>
          <tbody>${rows
            .map(
              (c) =>
                `<tr class="${ROW}"><th scope="row" class="py-2 pr-4 font-normal">${escapeHtml(
                  c.region ? countryName(c.region) : t('{n} more', { n: s.countries.length - MAX_COUNTRIES }),
                )}</th><td class="py-2 pr-4 text-right tabular-nums">${formatCount(c.checked)}</td><td class="py-2 text-right tabular-nums">${formatShare(c.positive, c.checked)}</td></tr>`,
            )
            .join('')}</tbody>
        </table>
      </div>`
}

function speedCard(s: UsageSummary): string {
  if (!s.delivered && !s.refused.rate) return ''
  const facts: Array<[string, string]> = [
    [t('Average answer time'), formatDuration(s.avgMs)],
    [t('95% of answers within'), s.p95Ms === null ? (s.delivered ? t('over 30 s') : '—') : formatDuration(s.p95Ms)],
    [t('Failed on our side, not charged'), `${formatCount(s.failed)} (${formatShare(s.failed, s.delivered)})`],
    [t('You disconnected before the answer'), formatCount(s.aborted)],
    [t('Refused: over your rate limit'), formatCount(s.refused.rate)],
    [t('Refused: no balance or expired key'), formatCount(s.refused.quota + s.refused.expired)],
  ]
  return `<div class="${SUBCARD}">
        <h4 class="font-semibold">${t('Speed and reliability')}</h4>
        <dl class="mt-3 text-sm">${facts
          .map(
            ([label, value]) =>
              `<div class="flex justify-between gap-4 py-2 border-t border-slate-200 dark:border-slate-700 first:border-t-0"><dt class="${MUTED}">${label}</dt><dd class="tabular-nums whitespace-nowrap">${escapeHtml(value)}</dd></div>`,
          )
          .join('')}</dl>
      </div>`
}

function hoursCard(s: UsageSummary): string {
  const total = s.hours.reduce((a, b) => a + b, 0)
  if (total < MIN_SAMPLE) return ''
  const label = (hour: number) => `${String(hour).padStart(2, '0')}:00`
  const peak = s.hours.indexOf(Math.max(...s.hours))
  return `<div class="${SUBCARD}">
        <h4 class="font-semibold">${t('Calls by hour (UTC)')}</h4>
        <p class="text-sm ${MUTED} mt-1">${t('Busiest at {hour}, with {share} of your calls.', { hour: label(peak), share: formatShare(s.hours[peak], total) })}</p>
        <div class="mt-3">${columnChart({
          bars: s.hours.map((value, hour) => ({
            tip: t('{hour} UTC: {calls} calls', { hour: label(hour), calls: formatCount(value) }),
            parts: [{ value, color: CHARGED }],
          })),
          ariaLabel: `${t('Calls by hour of the day in UTC.')} ${s.hours.map((v, h) => `${label(h)} ${formatCount(v)}`).join(', ')}.`,
          axis: ['00:00', '12:00', '23:00'],
          height: 'h-28',
        })}</div>
      </div>`
}

interface Note {
  text: string
  link?: { href: string; label: string }
}

/** What the numbers ask the reader to do, most urgent first. */
export function usageNotes(input: UsageSectionInput): Note[] {
  const { summary: s, forecast: f, labels, renewLink, minIntervalSeconds } = input
  const notes: Note[] = []
  const renew = (label: string) => (renewLink ? { href: renewLink, label } : undefined)
  if (f && f.remaining > 0 && f.runsShort && f.runsOutOn && f.endsOn) {
    notes.push({
      text: t(
        'At this pace your {n} remaining requests run out around {date}, before {end}, when your current period ends.',
        { n: formatCount(f.remaining), date: forecastDate(f.runsOutOn), end: forecastDate(f.endsOn) },
      ),
      link: renew(t('Add credits')),
    })
  } else if (f && f.leftOver && f.leftOver > f.remaining * 0.1 && f.endsOn) {
    notes.push({
      text: `${t('At this pace about {n} requests will still be unused on {date}, when your current period ends.', {
        n: formatCount(f.leftOver),
        date: forecastDate(f.endsOn),
      })}${input.balanceCarriesOver && renewLink ? ` ${t('A renewal keeps them.')}` : ''}`,
    })
  }
  if (s.refused.quota + s.refused.expired > 0) {
    notes.push({
      text: t('{n} calls were refused because the key had no balance or had expired.', {
        n: formatCount(s.refused.quota + s.refused.expired),
      }),
      link: renew(t('Renew')),
    })
  }
  if (s.refused.rate >= MIN_SAMPLE) {
    notes.push({
      text: `${t(
        '{n} calls were refused for arriving less than {seconds} s after the previous one. They were not charged. Space your calls out and none is lost.',
        { n: formatCount(s.refused.rate), seconds: Number(minIntervalSeconds.toFixed(2)).toLocaleString(locale()) },
      )}${labels?.rateHint ? ` ${labels.rateHint}` : ''}`,
    })
  }
  const checked = s.countries.reduce((sum, c) => sum + c.checked, 0)
  const positive = s.countries.reduce((sum, c) => sum + c.positive, 0)
  const weakest = s.countries
    .filter((c) => c.checked >= 100 && c.checked >= checked * 0.05 && c.positive / c.checked < positive / checked - 0.15)
    .sort((a, b) => a.positive / a.checked - b.positive / b.checked)[0]
  if (weakest) {
    notes.push({
      text: t('{country} is your weakest list: {share} {found}, against {average} across all countries.', {
        country: countryName(weakest.region),
        share: formatShare(weakest.positive, weakest.checked),
        found: (labels?.positive ?? t('Found')).replace(/^./, (c) => c.toLowerCase()),
        average: formatShare(positive, checked),
      }),
    })
  }
  return notes
}

function notesHtml(notes: Note[], inPage: boolean | undefined): string {
  const target = inPage ? '' : ' target="_blank" rel="noopener noreferrer"'
  if (!notes.length) return ''
  return `<ul class="mt-6 space-y-2 p-4 sm:p-5 bg-indigo-50 dark:bg-indigo-900/20 border border-indigo-200 dark:border-indigo-800 rounded-xl text-sm">${notes
    .map(
      (note) =>
        `<li>${escapeHtml(note.text)}${
          note.link
            ? ` <a href="${escapeHtml(note.link.href)}"${target} class="font-semibold underline underline-offset-2 text-indigo-700 dark:text-indigo-300 focus-ring rounded">${escapeHtml(note.link.label)}</a>`
            : ''
        }</li>`,
    )
    .join('')}</ul>`
}

function rangeNav(range: number, dashboardPath: string): string {
  const links = USAGE_RANGES.map((days) => {
    const current = days === range
    const tone = current
      ? 'bg-indigo-600 text-white'
      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
    return `<a href="${escapeHtml(dashboardPath)}?days=${days}#usage" class="px-3 py-2 rounded-md font-medium transition-colors focus-ring ${tone}"${current ? ' aria-current="true"' : ''}>${t('{n} days', { n: days })}</a>`
  }).join('')
  return `<nav class="flex gap-1 p-1 border border-slate-200 dark:border-slate-700 rounded-lg text-sm" aria-label="${t('Period')}">${links}</nav>`
}

const TOOLTIP_BOX =
  '<div id="usageTip" class="fixed z-50 hidden pointer-events-none px-3 py-2 rounded-md bg-slate-900 text-white text-xs shadow-lg max-w-[16rem]"></div>'

/** Names the bar under the pointer. The panel serves it in a file, for sites whose policy forbids inline scripts. */
export const USAGE_TOOLTIP_JS = `(function () {
        var section = document.getElementById('usage');
        var tip = document.getElementById('usageTip');
        if (!section || !tip) return;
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
      })();`

export function renderUsageSection(input: UsageSectionInput): string {
  const { summary: s, dashboardPath, labels } = input
  const refused = s.refused.rate + s.refused.quota + s.refused.expired
  const empty = !s.calls && !refused
  const tileList = tiles(input)
  const columns = tileList.length === 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'
  const stacks = [
    [sourceCard(s, labels), speedCard(s)],
    [countryCard(s, labels), hoursCard(s)],
  ]
    .map((cards) => cards.filter(Boolean))
    .filter((cards) => cards.length)
  const body = empty
    ? `<p class="mt-6 text-sm ${MUTED}">${t('No calls in the last {days} days. They appear here within seconds of being made.', { days: s.range })}</p>`
    : `<div class="grid grid-cols-1 sm:grid-cols-2 ${columns} gap-4 mt-6">
      ${tileList.map(tileHtml).join('\n      ')}
    </div>
    ${notesHtml(usageNotes(input), input.renewInPage)}
    ${dailyChart(s)}
    ${endpointTable(s)}
    ${stacks.length ? `<div class="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-8">${stacks.map((cards) => `<div class="min-w-0 space-y-4">${cards.join('\n      ')}</div>`).join('')}</div>` : ''}
    ${TOOLTIP_BOX}${input.inlineScript === false ? '' : `
    <script>
      ${USAGE_TOOLTIP_JS}
    </script>`}`
  return `
  <section id="usage" class="${CARD_CLASS}" aria-labelledby="usageHeading">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div class="min-w-0">
        <h3 id="usageHeading" class="text-lg font-semibold">${t('Usage')}</h3>
        <p class="text-sm ${MUTED} mt-1">${t('Days are in UTC; today is still running.')}${
          s.chargedOnlyBefore && !empty
            ? ` ${escapeHtml(t('Before {date} only charged calls were recorded.', { date: formatUtcDate(s.chargedOnlyBefore) }))}`
            : ''
        }</p>
      </div>
      <div class="flex flex-wrap items-center gap-3">
        ${rangeNav(s.range, dashboardPath)}
        ${empty ? '' : `<a href="${escapeHtml(input.csvPath ?? `${dashboardPath}/usage.csv`)}?days=${s.range}" download class="px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg text-sm font-medium text-indigo-600 dark:text-indigo-400 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors focus-ring">${t('Download CSV')}</a>`}
      </div>
    </div>
    ${body}
  </section>`
}
