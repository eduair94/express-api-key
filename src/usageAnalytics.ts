import type { Request, Response } from 'express'
import type { Mongoose } from 'mongoose'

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

const DAY_MS = 86_400_000
export const USAGE_ANALYTICS_RETENTION_DAYS = 190
export const OTHER_ENDPOINTS = 'Other endpoints'

/** No '.' or '$': the label is a MongoDB field name. */
const ENDPOINT_LABEL = /^[A-Za-z][A-Za-z0-9 _/{}*:-]{0,99}$/
const REGION = /^[A-Z]{2}$/
/** A fixed label set never gets near this; a careless classifier would. */
const MAX_ENDPOINTS_PER_DAY = 120
/** Key-days held in memory before a write is forced. */
const MAX_BUFFERED = 5_000

/** Upper bounds (ms) of the response time histogram; the last bin is open. */
export const LATENCY_BOUNDS_MS = [250, 500, 1000, 2000, 5000, 10_000, 30_000] as const

/** What the application knows about one answered call. */
export interface UsageCallDetails {
  /** Answered from stored data, or by doing the work live. */
  source?: 'stored' | 'live'
  /** Items (e.g. phone numbers) with a positive / negative verdict. */
  positive?: number
  negative?: number
  /** Items asked of stored data only that it does not hold. */
  noRecord?: number
  /** ISO 3166-1 alpha-2 country of the item, when the call was about one. */
  region?: string
}

export type UsageRefusal = 'rate' | 'quota' | 'expired'

export interface UsageAnalyticsLabels {
  /** What a positive verdict means, e.g. "On WhatsApp". */
  positive?: string
  /** What is looked up, plural, e.g. "numbers". */
  items?: string
  /**
   * One or two plain sentences on when answers from stored data are cheaper
   * and how to ask for them. Shown beside the stored/live split.
   */
  storedHint?: string
  /** What to do about calls refused for being too fast, e.g. where faster rates are sold. */
  rateHint?: string
}

export interface UsageAnalyticsOptions {
  /** The endpoint label of a request, from a fixed set ("GET /number/{number}"). */
  endpoint: (req: Request) => string | undefined
  /** Outcome details of a finished response. */
  details?: (req: Request, res: Response) => UsageCallDetails | undefined
  /** True when the application itself charged a response the middleware does not. */
  chargedByApp?: (req: Request, res: Response) => boolean
  /**
   * The `usageAccounting` category an endpoint label belongs to, and the label
   * a category's older history is shown under. With both, days recorded before
   * analytics existed still show what each endpoint was charged.
   */
  accountingCategory?: (endpoint: string) => string
  accountingLabel?: (category: string) => string | undefined
  labels?: UsageAnalyticsLabels
  /** Default "apikey_usage_daily". */
  collectionName?: string
  /** Default 5000 ms. */
  flushIntervalMs?: number
}

export interface EndpointCounters {
  /** Calls. */
  n: number
  /** Credits charged against the quota: one per charged call, unless the application prices them. */
  ch: number
  /** The credits of `ch` above one per charged call: `ch - x` calls were charged. Absent while each costs one. */
  x: number
  /** Answered with a result / with "not found". */
  ok: number
  nf: number
  /** Refused for a bad request (4xx) / failed on our side (5xx, 429). */
  bad: number
  err: number
  /** The caller hung up before the answer was sent. */
  ab: number
  /** Total response time of the delivered answers, and their histogram. */
  ms: number
  t: Record<string, number>
}

/** One key's calls on one UTC day. */
export interface UsageDay {
  day: string
  /** Per endpoint label. */
  e: Record<string, Partial<EndpointCounters>>
  /** Stored / live answers, and the stored ones that were not charged. */
  src?: { s?: number; l?: number; sf?: number }
  /** Verdicts: positive, negative, no stored record. */
  v?: { p?: number; n?: number; x?: number }
  /** Verdicts per country. */
  r?: Record<string, { p?: number; n?: number }>
  /** Calls per UTC hour, "0".."23". */
  h?: Record<string, number>
  /** Calls refused before reaching an endpoint. */
  ref?: Partial<Record<UsageRefusal, number>>
}

/** The histogram bin of a response time. */
export function latencyBin(ms: number): number {
  const bin = LATENCY_BOUNDS_MS.findIndex((bound) => ms <= bound)
  return bin < 0 ? LATENCY_BOUNDS_MS.length : bin
}

type OutcomeField = 'ok' | 'nf' | 'bad' | 'err'

function outcomeField(status: number, details: UsageCallDetails): OutcomeField {
  if (status === 404) return 'nf'
  if (status === 429 || status >= 500) return 'err'
  if (status >= 400) return 'bad'
  // A "not found" verdict may also travel as a 200.
  return details.negative && !details.positive ? 'nf' : 'ok'
}

const count = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0

export function utcDay(time: number | Date): string {
  return new Date(time).toISOString().slice(0, 10)
}

export interface RecordedCall {
  at: Date
  endpoint: string
  status: number
  /** The caller hung up before the answer was delivered. */
  aborted?: boolean
  charged: boolean
  /** Credits it cost. Default: 1 when charged and delivered. */
  credits?: number
  durationMs: number
  details?: UsageCallDetails
}

/** The $inc paths one call adds to its key's day. */
export function callIncrements(call: RecordedCall): Record<string, number> {
  const inc: Record<string, number> = {}
  const add = (path: string, by = 1) => {
    if (by > 0) inc[path] = (inc[path] ?? 0) + by
  }
  const at = `e.${ENDPOINT_LABEL.test(call.endpoint) ? call.endpoint : OTHER_ENDPOINTS}`
  add(`${at}.n`)
  add(`h.${call.at.getUTCHours()}`)
  const charge = (credits: number) => {
    add(`${at}.ch`, credits)
    add(`${at}.x`, credits - 1)
  }
  if (call.aborted) {
    add(`${at}.ab`)
    charge(call.credits ?? 0)
    return inc
  }
  const details = call.details ?? {}
  add(`${at}.${outcomeField(call.status, details)}`)
  if (call.charged) charge(call.credits ?? 1)
  const ms = Math.max(0, Math.round(call.durationMs))
  add(`${at}.ms`, ms)
  add(`${at}.t.${latencyBin(ms)}`)
  if (details.source === 'stored') {
    add('src.s')
    if (!call.charged) add('src.sf')
  } else if (details.source === 'live') add('src.l')
  const positive = count(details.positive)
  const negative = count(details.negative)
  add('v.p', positive)
  add('v.n', negative)
  add('v.x', count(details.noRecord))
  if (details.region && REGION.test(details.region)) {
    add(`r.${details.region}.p`, positive)
    add(`r.${details.region}.n`, negative)
  }
  return inc
}

interface BufferedDay {
  key: unknown
  day: string
  inc: Record<string, number>
  endpoints: Set<string>
}

export class UsageAnalytics {
  readonly options: UsageAnalyticsOptions
  private readonly collectionName: string
  private buffer = new Map<string, BufferedDay>()
  private indexReady = false
  private firstDay: string | null = null
  private lastWarningAt = -Infinity
  private readonly timer: ReturnType<typeof setInterval>

  constructor(private readonly mongoose: Mongoose, options: UsageAnalyticsOptions) {
    if (typeof options?.endpoint !== 'function') {
      throw new Error('usageAnalytics needs an endpoint classifier')
    }
    this.options = options
    this.collectionName = options.collectionName || 'apikey_usage_daily'
    this.timer = setInterval(() => void this.flush(), options.flushIntervalMs ?? 5_000)
    this.timer.unref?.()
  }

  /** Stop the timer and write what is left (tests, a clean shutdown). */
  async close(): Promise<void> {
    clearInterval(this.timer)
    await this.flush()
  }

  /**
   * Watch one authenticated call and record it once it ends. Nothing here may
   * break a response: classifier errors cost the detail, not the call.
   *
   * `charged`: whether a delivered answer was charged, or how many credits it
   * cost. `chargedOnAbort`: the same when the caller hung up (default: free).
   */
  watch(
    req: Request, res: Response, keyId: unknown,
    charged: () => boolean | number, chargedOnAbort: () => number = () => 0,
  ): void {
    const startedAt = Date.now()
    let endpoint: string | undefined
    try { endpoint = this.options.endpoint(req) } catch { /* "Other endpoints" */ }
    let done = false
    const settle = (aborted: boolean) => {
      if (done) return
      done = true
      const now = Date.now()
      let details: UsageCallDetails | undefined
      let credits = 0
      if (aborted) credits = chargedOnAbort()
      else {
        try { details = this.options.details?.(req, res) } catch { /* no details */ }
        try { credits = Number(charged()) || Number(this.options.chargedByApp?.(req, res) === true) } catch { /* not charged */ }
      }
      this.record(keyId, {
        at: new Date(now),
        endpoint: endpoint || OTHER_ENDPOINTS,
        status: res.statusCode,
        aborted,
        charged: credits > 0,
        credits,
        durationMs: now - startedAt,
        details,
      })
    }
    res.once('finish', () => settle(false))
    res.once('close', () => settle(!res.writableFinished))
  }

  record(keyId: unknown, call: RecordedCall): void {
    const entry = this.entry(keyId, call.at)
    let counted = call
    if (!entry.endpoints.has(call.endpoint)) {
      if (entry.endpoints.size >= MAX_ENDPOINTS_PER_DAY) counted = { ...call, endpoint: OTHER_ENDPOINTS }
      else entry.endpoints.add(call.endpoint)
    }
    this.add(entry, callIncrements(counted))
  }

  /** A call turned away before it reached an endpoint. */
  refuse(keyId: unknown, reason: UsageRefusal, at = new Date()): void {
    this.add(this.entry(keyId, at), { [`ref.${reason}`]: 1 })
  }

  private entry(keyId: unknown, at: Date): BufferedDay {
    const day = utcDay(at)
    const id = `${String(keyId)}:${day}`
    let entry = this.buffer.get(id)
    if (!entry) {
      if (this.buffer.size >= MAX_BUFFERED) void this.flush()
      entry = { key: keyId, day, inc: {}, endpoints: new Set() }
      this.buffer.set(id, entry)
    }
    return entry
  }

  private add(entry: BufferedDay, inc: Record<string, number>): void {
    for (const [path, by] of Object.entries(inc)) entry.inc[path] = (entry.inc[path] ?? 0) + by
  }

  private collection() {
    return this.mongoose.connection.collection(this.collectionName)
  }

  /** Write the buffered counters. Never throws. */
  async flush(): Promise<void> {
    if (!this.buffer.size) return
    const batch = this.buffer
    this.buffer = new Map()
    try {
      const collection = this.collection()
      if (!this.indexReady) {
        await collection.createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 })
        this.indexReady = true
      }
      await collection.bulkWrite(
        [...batch].map(([id, { key, day, inc }]) => ({
          updateOne: {
            filter: { _id: id as any },
            update: {
              $inc: inc,
              $setOnInsert: {
                key,
                day,
                expireAt: new Date(Date.parse(day) + (USAGE_ANALYTICS_RETENTION_DAYS + 1) * DAY_MS),
              },
            },
            upsert: true,
          },
        })),
        { ordered: false },
      )
    } catch {
      // Fixed label only: driver errors may carry connection details.
      const now = Date.now()
      if (now - this.lastWarningAt >= 60_000) {
        this.lastWarningAt = now
        console.warn('[express-api-key] usage analytics write failed; counters dropped')
      }
    }
  }

  /**
   * The first day on file, of any key: before it nobody's calls were recorded.
   * Today when there is none. The lowest `expireAt` is the oldest day, and it
   * is the indexed one.
   */
  async recordingSince(now = new Date()): Promise<string> {
    if (!this.firstDay) {
      const [oldest] = await this.collection()
        .find({}, { projection: { _id: 0, day: 1 }, maxTimeMS: 5_000 })
        .sort({ expireAt: 1 })
        .limit(1)
        .toArray()
      this.firstDay = (oldest?.day as string | undefined) ?? null
    }
    return this.firstDay ?? utcDay(now)
  }

  /** A key's recorded days, oldest first. Read by _id: no scan, no index. */
  async read(keyId: unknown, now = new Date()): Promise<UsageDay[]> {
    await this.flush()
    const today = Math.floor(now.getTime() / DAY_MS)
    const ids = Array.from(
      { length: USAGE_ANALYTICS_RETENTION_DAYS },
      (_, i) => `${String(keyId)}:${utcDay((today - i) * DAY_MS)}`,
    )
    const docs = await this.collection()
      .find({ _id: { $in: ids as any[] } }, { projection: { _id: 0, key: 0, expireAt: 0 }, maxTimeMS: 5_000 })
      .toArray()
    return (docs as unknown as UsageDay[]).sort((a, b) => a.day.localeCompare(b.day))
  }
}

export function createUsageAnalytics(mongoose: Mongoose, options: UsageAnalyticsOptions): UsageAnalytics {
  return new UsageAnalytics(mongoose, options)
}
