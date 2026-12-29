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

import {
  LATENCY_BOUNDS_MS,
  OTHER_ENDPOINTS,
  utcDay,
  type EndpointCounters,
  type UsageAnalyticsOptions,
  type UsageDay,
} from '../usageAnalytics'
import type { UsageAccountingRecord } from '../usageAccounting'

const DAY_MS = 86_400_000
export const USAGE_RANGES = [7, 30, 90] as const
export type UsageRange = (typeof USAGE_RANGES)[number]
export const DEFAULT_USAGE_RANGE: UsageRange = 30
/** Complete days the pace is averaged over. */
const PACE_DAYS = 7
/** Verdicts below this say little about a list or a country. */
export const MIN_SAMPLE = 20

export function parseUsageRange(raw: unknown): UsageRange {
  const value = Number(raw)
  return USAGE_RANGES.find((range) => range === value) ?? DEFAULT_USAGE_RANGE
}

export interface UsageDayPoint {
  day: string
  calls: number
  /** Credits: more than `calls` when a call costs several. */
  charged: number
  /** Calls that cost nothing. */
  free: number
}

export interface EndpointRow {
  endpoint: string
  calls: number
  charged: number
  free: number
  /** False when only charges are known: the outcomes below are then unknown. */
  detailed: boolean
  notFound: number
  badRequests: number
  failed: number
  avgMs: number | null
}

export interface CountryRow {
  region: string
  positive: number
  checked: number
}

export interface UsageForecast {
  /** Charged requests a day, averaged over the last complete days. */
  perDay: number
  paceDays: number
  per30Days: number
  remaining: number
  /** When the balance reaches zero at that pace; null when it never does. */
  runsOutOn: string | null
  /** When the key expires or its quota refills. */
  endsOn: string | null
  /** The balance runs out before `endsOn`. */
  runsShort: boolean
  /** Balance left on `endsOn` at that pace. */
  leftOver: number | null
}

export interface UsageSummary {
  range: UsageRange
  today: string
  /**
   * Days of this period before this one hold charged calls only; null when
   * every call of the period was counted.
   */
  chargedOnlyBefore: string | null
  /**
   * The key had days in this period before this one, and nothing of them was
   * recorded: their zeros mean "unknown". Null when the period has no such days.
   */
  recordedSince: string | null
  days: UsageDayPoint[]
  calls: number
  charged: number
  /** Calls that cost nothing; the ones before `chargedOnlyBefore` are unknown. */
  free: number
  /** The period before this one, when it was recorded in full. */
  previousCalls: number | null
  previousCharged: number | null
  endpoints: EndpointRow[]
  verdicts: { positive: number; negative: number; noRecord: number }
  countries: CountryRow[]
  /** Stored and live answers, and the stored ones that cost nothing. */
  source: { stored: number; live: number; storedFree: number }
  hours: number[]
  refused: { rate: number; quota: number; expired: number }
  delivered: number
  failed: number
  badRequests: number
  aborted: number
  avgMs: number | null
  /** 95% of the answers took at most this long; null when unknown or open. */
  p95Ms: number | null
}

const n = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0

export interface SummaryInput {
  accounting?: Partial<UsageAccountingRecord> | null
  days: readonly UsageDay[]
  range: UsageRange
  now: Date
  /** The day the application began recording, and when the key was made. */
  recordingSince?: string | null
  keyCreatedAt?: Date | null
  options?: Pick<UsageAnalyticsOptions, 'accountingCategory' | 'accountingLabel'>
}

interface AccountingDay {
  charged: number
  categories: Record<string, number>
}

function accountingByDay(record: SummaryInput['accounting']): Map<string, AccountingDay> {
  const result = new Map<string, AccountingDay>()
  for (const slot of Object.values(record?.daily ?? {})) {
    if (!slot || typeof slot.day !== 'string') continue
    result.set(slot.day, { charged: n(slot.debitedCredits), categories: slot.categories ?? {} })
  }
  return result
}

const sumEndpoints = (day: UsageDay | undefined, field: 'n' | 'ch'): number =>
  Object.values(day?.e ?? {}).reduce((sum, row) => sum + n(row[field]), 0)

const freeCalls = (row: Partial<EndpointCounters>): number => Math.max(0, n(row.n) - (n(row.ch) - n(row.x)))

interface RowTotals extends Omit<EndpointRow, 'avgMs' | 'endpoint'> {
  ms: number
  timed: number
}

/** The smallest histogram bound that covers `share` of the answers. */
function percentile(histogram: number[], share: number): number | null {
  const total = histogram.reduce((a, b) => a + b, 0)
  if (!total) return null
  let seen = 0
  for (let bin = 0; bin < LATENCY_BOUNDS_MS.length; bin++) {
    seen += histogram[bin]
    if (seen >= total * share) return LATENCY_BOUNDS_MS[bin]
  }
  return null
}

export function summarizeUsage(input: SummaryInput): UsageSummary {
  const { accounting, days, range, now, recordingSince, keyCreatedAt, options } = input
  const todayEpoch = Math.floor(now.getTime() / DAY_MS)
  const dayAt = (ago: number) => utcDay((todayEpoch - ago) * DAY_MS)
  const accounted = accountingByDay(accounting)
  const recorded = new Map(days.map((day) => [day.day, day]))
  const callsSince = days.length ? days.reduce((min, day) => (day.day < min ? day.day : min), days[0].day) : null

  const chargedOn = (day: string) => accounted.get(day)?.charged ?? sumEndpoints(recorded.get(day), 'ch')
  // A charged request was a call, whether or not analytics saw it.
  const callsOn = (day: string) => {
    const seen = recorded.get(day)
    return sumEndpoints(seen, 'n') + Math.max(0, chargedOn(day) - sumEndpoints(seen, 'ch'))
  }

  const points: UsageDayPoint[] = []
  for (let ago = range - 1; ago >= 0; ago--) {
    const day = dayAt(ago)
    const free = Object.values(recorded.get(day)?.e ?? {}).reduce((sum, entry) => sum + freeCalls(entry), 0)
    points.push({ day, charged: chargedOn(day), calls: callsOn(day), free })
  }

  const rows = new Map<string, RowTotals>()
  const row = (endpoint: string): RowTotals => {
    let entry = rows.get(endpoint)
    if (!entry) {
      entry = { calls: 0, detailed: false, charged: 0, free: 0, notFound: 0, badRequests: 0, failed: 0, ms: 0, timed: 0 }
      rows.set(endpoint, entry)
    }
    return entry
  }
  const summary: UsageSummary = {
    range,
    today: dayAt(0),
    chargedOnlyBefore: null,
    recordedSince: null,
    days: points,
    calls: points.reduce((sum, p) => sum + p.calls, 0),
    charged: points.reduce((sum, p) => sum + p.charged, 0),
    free: points.reduce((sum, p) => sum + p.free, 0),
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
  }
  const countries = new Map<string, CountryRow>()
  const histogram: number[] = new Array(LATENCY_BOUNDS_MS.length + 1).fill(0)
  let totalMs = 0

  for (const { day } of points) {
    const seen = recorded.get(day)
    const seenByCategory: Record<string, number> = {}
    for (const [endpoint, raw] of Object.entries(seen?.e ?? {})) {
      const c = raw as Partial<EndpointCounters>
      const entry = row(endpoint)
      const answered = n(c.ok) + n(c.nf) + n(c.bad) + n(c.err)
      entry.calls += n(c.n)
      entry.detailed = true
      entry.charged += n(c.ch)
      entry.free += freeCalls(c)
      entry.notFound += n(c.nf)
      entry.badRequests += n(c.bad)
      entry.failed += n(c.err)
      entry.ms += n(c.ms)
      entry.timed += answered
      summary.delivered += answered
      summary.failed += n(c.err)
      summary.badRequests += n(c.bad)
      summary.aborted += n(c.ab)
      totalMs += n(c.ms)
      for (const [bin, value] of Object.entries(c.t ?? {})) {
        if (histogram[Number(bin)] !== undefined) histogram[Number(bin)] += n(value)
      }
      const category = options?.accountingCategory?.(endpoint) ?? 'unknown'
      seenByCategory[category] = (seenByCategory[category] ?? 0) + n(c.ch)
    }
    // Charges analytics did not see go to their category's own label.
    for (const [category, charged] of Object.entries(accounted.get(day)?.categories ?? {})) {
      const missing = n(charged) - (seenByCategory[category] ?? 0)
      if (missing <= 0) continue
      const entry = row(options?.accountingLabel?.(category) ?? OTHER_ENDPOINTS)
      entry.charged += missing
      entry.calls += missing
    }
    if (!seen) continue
    summary.source.stored += n(seen.src?.s)
    summary.source.live += n(seen.src?.l)
    summary.source.storedFree += n(seen.src?.sf)
    summary.verdicts.positive += n(seen.v?.p)
    summary.verdicts.negative += n(seen.v?.n)
    summary.verdicts.noRecord += n(seen.v?.x)
    for (const [region, verdict] of Object.entries(seen.r ?? {})) {
      const entry = countries.get(region) ?? { region, positive: 0, checked: 0 }
      entry.positive += n(verdict.p)
      entry.checked += n(verdict.p) + n(verdict.n)
      countries.set(region, entry)
    }
    for (const [hour, value] of Object.entries(seen.h ?? {})) {
      if (summary.hours[Number(hour)] !== undefined) summary.hours[Number(hour)] += n(value)
    }
    for (const reason of ['rate', 'quota', 'expired'] as const) summary.refused[reason] += n(seen.ref?.[reason])
  }

  summary.endpoints = [...rows]
    .map(([endpoint, { ms, timed, ...totals }]) => ({
      endpoint,
      ...totals,
      avgMs: timed ? Math.round(ms / timed) : null,
    }))
    .sort((a, b) => b.calls - a.calls || a.endpoint.localeCompare(b.endpoint))
  summary.countries = [...countries.values()].filter((c) => c.checked > 0).sort((a, b) => b.checked - a.checked)
  summary.avgMs = summary.delivered ? Math.round(totalMs / summary.delivered) : null
  summary.p95Ms = percentile(histogram, 0.95)

  // Comparable only if the whole earlier period was recorded.
  const previousStart = dayAt(2 * range - 1)
  const previous = Array.from({ length: range }, (_, i) => dayAt(range + i))
  const accountedSince = accounting?.firstRecordedDay ?? callsSince
  if (accountedSince && accountedSince <= previousStart && 2 * range <= 90) {
    summary.previousCharged = previous.reduce((sum, day) => sum + chargedOn(day), 0)
  }
  if (callsSince && callsSince <= previousStart) {
    summary.previousCalls = previous.reduce((sum, day) => sum + callsOn(day), 0)
  }
  const firstCharge = accounting?.firstRecordedDay
  if (firstCharge && firstCharge < (callsSince ?? summary.today) && points[0].day < (callsSince ?? summary.today)) {
    summary.chargedOnlyBefore = callsSince ?? summary.today
  }
  const existedBefore = (day: string) => !keyCreatedAt || utcDay(keyCreatedAt) < day
  if (!firstCharge && recordingSince && points[0].day < recordingSince && existedBefore(recordingSince)) {
    summary.recordedSince = recordingSince
  }
  return summary
}

export interface ForecastInput {
  accounting?: Partial<UsageAccountingRecord> | null
  days: readonly UsageDay[]
  now: Date
  remaining: number
  /** When the key expires, or when a role quota refills. */
  endsAt: Date | null
}

/**
 * How long the balance lasts at the pace of the last complete days. Null
 * before one full day of use, or when nothing was charged in that window.
 */
export function forecastUsage({ accounting, days, now, remaining, endsAt }: ForecastInput): UsageForecast | null {
  const accounted = accountingByDay(accounting)
  const recorded = new Map(days.map((day) => [day.day, day]))
  const first = [accounting?.firstRecordedDay, ...days.map((day) => day.day)]
    .filter((day): day is string => typeof day === 'string')
    .sort()[0]
  if (!first) return null
  const todayEpoch = Math.floor(now.getTime() / DAY_MS)
  let total = 0
  let paceDays = 0
  for (let ago = 1; ago <= PACE_DAYS; ago++) {
    const day = utcDay((todayEpoch - ago) * DAY_MS)
    // The first day of use is partial: only the days after it set the pace.
    if (day <= first) break
    total += accounted.get(day)?.charged ?? sumEndpoints(recorded.get(day), 'ch')
    paceDays++
  }
  if (!paceDays || !total) return null
  const perDay = total / paceDays
  const runsOutAt = now.getTime() + (remaining / perDay) * DAY_MS
  const ends = endsAt && endsAt.getTime() > now.getTime() ? endsAt.getTime() : null
  const runsShort = ends === null || runsOutAt < ends
  return {
    perDay: Math.round(perDay),
    paceDays,
    per30Days: Math.round(perDay * 30),
    remaining,
    // Past a few years the date means "not a concern".
    runsOutOn: runsOutAt - now.getTime() < 3 * 365 * DAY_MS ? utcDay(runsOutAt) : null,
    endsOn: ends === null ? null : utcDay(ends),
    runsShort,
    leftOver: ends === null || runsShort ? null : Math.round(remaining - perDay * ((ends - now.getTime()) / DAY_MS)),
  }
}

const CSV_COLUMNS = ['date', 'endpoint', 'calls', 'charged', 'not_found', 'bad_requests', 'failed', 'avg_ms'] as const

/** One line per day and endpoint; outcomes are blank where only charges are known. */
export function usageCsv(input: SummaryInput): string {
  const lines = [CSV_COLUMNS.join(',')]
  const { days } = summarizeUsage(input)
  for (const { day } of days) {
    // The same attribution as the page, one day at a time.
    const oneDay = summarizeUsage({
      ...input,
      range: 7,
      now: new Date(`${day}T12:00:00Z`),
      days: input.days.filter((d) => d.day === day),
      accounting: input.accounting && {
        ...input.accounting,
        daily: Object.fromEntries(Object.entries(input.accounting.daily ?? {}).filter(([, slot]) => slot?.day === day)),
      },
    })
    for (const r of oneDay.endpoints) {
      const known = r.detailed
      lines.push(
        [day, `"${r.endpoint}"`, r.calls, r.charged, known ? r.notFound : '', known ? r.badRequests : '', known ? r.failed : '', r.avgMs ?? ''].join(','),
      )
    }
  }
  return `${lines.join('\n')}\n`
}
