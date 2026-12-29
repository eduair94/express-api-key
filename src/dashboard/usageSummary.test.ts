/** The usage section's numbers and the page drawn from them. */
import assert from 'assert'
import { callIncrements, type UsageDay } from '../usageAnalytics'
import { formatShare } from './html'
import { niceMax, renderUsageSection, usageNotes } from './usageSection'
import { forecastUsage, parseUsageRange, summarizeUsage, usageCsv } from './usageSummary'

const NOW = new Date('2026-12-22T15:00:00Z')
const NUMBER = 'GET /number/{number}'
const OPTIONS = {
  accountingCategory: (endpoint: string) => (endpoint === NUMBER ? 'number' : 'unknown'),
  accountingLabel: (category: string) => (category === 'number' ? NUMBER : undefined),
}

function accounting(byDay: Record<string, Record<string, number>>) {
  const days = Object.keys(byDay).sort()
  return {
    firstRecordedDay: days[0],
    daily: Object.fromEntries(
      days.map((day, i) => [
        String(i),
        { day, categories: byDay[day], debitedCredits: Object.values(byDay[day]).reduce((a, b) => a + b, 0) },
      ]),
    ),
  }
}

// ── One call becomes counters, and nothing about the caller's data ──
{
  const at = new Date('2026-12-22T09:30:00Z')
  const base = { at, endpoint: NUMBER, charged: true, durationMs: 1200 }
  assert.deepStrictEqual(
    callIncrements({ ...base, status: 200, details: { source: 'live', positive: 1, region: 'BR' } }),
    {
      [`e.${NUMBER}.n`]: 1, 'h.9': 1, [`e.${NUMBER}.ok`]: 1, [`e.${NUMBER}.ch`]: 1,
      [`e.${NUMBER}.ms`]: 1200, [`e.${NUMBER}.t.3`]: 1, 'src.l': 1, 'v.p': 1, 'r.BR.p': 1,
    },
  )
  // A charged "not found" is a 200 on the wire, still a not-found here.
  assert.strictEqual(callIncrements({ ...base, status: 200, details: { negative: 1 } })[`e.${NUMBER}.nf`], 1)
  assert.strictEqual(callIncrements({ ...base, status: 404 })[`e.${NUMBER}.nf`], 1)
  assert.strictEqual(callIncrements({ ...base, status: 400 })[`e.${NUMBER}.bad`], 1)
  assert.strictEqual(callIncrements({ ...base, status: 429 })[`e.${NUMBER}.err`], 1)
  assert.strictEqual(callIncrements({ ...base, status: 503 })[`e.${NUMBER}.err`], 1)
  // Hung up: a call, but no outcome and no response time.
  assert.deepStrictEqual(callIncrements({ ...base, status: 200, aborted: true }), {
    [`e.${NUMBER}.n`]: 1, 'h.9': 1, [`e.${NUMBER}.ab`]: 1,
  })
  // A call may cost several credits, also when the caller hung up on an answer that had started.
  assert.strictEqual(callIncrements({ ...base, status: 200, credits: 20 })[`e.${NUMBER}.ch`], 20)
  assert.strictEqual(callIncrements({ ...base, status: 200, credits: 20, aborted: true })[`e.${NUMBER}.ch`], 20)
  // What it cost above one credit is kept apart: it tells credits from charged calls.
  assert.strictEqual(callIncrements({ ...base, status: 200, credits: 20 })[`e.${NUMBER}.x`], 19)
  assert.strictEqual(callIncrements({ ...base, status: 200, credits: 20, aborted: true })[`e.${NUMBER}.x`], 19)
  // A label that is no field name, or a made-up country, never reaches the database.
  const odd = callIncrements({ ...base, endpoint: 'GET /a.b/$x', status: 200, details: { positive: 1, region: 'x.y' } })
  assert.ok(Object.keys(odd).every((path) => !path.includes('a.b') && !path.includes('x.y')))
  assert.strictEqual(odd['e.Other endpoints.n'], 1)
}

// ── Calls that cost several credits: credits are not extra calls, and nothing is drawn below zero ──
{
  const days: UsageDay[] = [{ day: '2026-12-22', e: { [NUMBER]: { n: 2, ch: 40, ok: 2, ms: 200, t: { '0': 2 } } } }]
  const priced = summarizeUsage({ days, accounting: accounting({ '2026-12-22': { number: 40 } }) as any, options: OPTIONS, range: 7, now: NOW })
  assert.deepStrictEqual([priced.calls, priced.charged], [2, 40])
  const html = renderUsageSection({ summary: priced, forecast: null, dashboardPath: '/d', renewLink: null, minIntervalSeconds: 1 })
  const heights = [...html.matchAll(/height:(-?[\d.]+)%/g)].map((m) => Number(m[1]))
  assert.ok(heights.length > 0 && heights.every((h) => h >= 0 && h <= 100), String(heights))
}

// ── Free calls: what was not charged, whatever a charged call cost ──
{
  const freeOf = (e: UsageDay['e'], charges?: Record<string, number>) => {
    const s = summarizeUsage({
      days: Object.keys(e).length ? [{ day: '2026-12-22', e }] : [],
      accounting: charges && (accounting({ '2026-12-22': charges }) as any),
      options: OPTIONS, range: 7, now: NOW,
    })
    assert.strictEqual(s.days.reduce((sum, day) => sum + day.free, 0), s.free, 'days add up')
    assert.strictEqual(s.endpoints.reduce((sum, row) => sum + row.free, 0), s.free, 'endpoints add up')
    return s.free
  }
  // One call of 20 credits and nine free ones.
  const mixed = { [NUMBER]: { n: 10, ch: 20, x: 19, ok: 10, ms: 100, t: { '0': 10 } } }
  assert.strictEqual(freeOf(mixed), 9)
  // An expensive endpoint does not hide the free calls of another.
  assert.strictEqual(freeOf({ ...mixed, 'GET /plans': { n: 4, ok: 4 } }), 13)
  // One credit per call, or a day that an older version recorded in part.
  assert.strictEqual(freeOf({ [NUMBER]: { n: 5, ch: 3, ok: 5 } }), 2)
  assert.strictEqual(freeOf({ [NUMBER]: { n: 8, ch: 23, x: 19, ok: 8 } }), 4)
  // A charged call whose caller hung up was not free.
  assert.strictEqual(freeOf({ [NUMBER]: { n: 1, ch: 20, x: 19, ab: 1 } }), 0)
  // Known by its charges only, all of it or a part; and a record that does not add up.
  assert.strictEqual(freeOf({}, { number: 500 }), 0)
  assert.strictEqual(freeOf({ [NUMBER]: { n: 100, ch: 60, ok: 100 } }, { number: 100 }), 40)
  assert.strictEqual(freeOf({ [NUMBER]: { n: 2, ch: 40, ok: 2 } }), 0)

  const summary = summarizeUsage({ days: [{ day: '2026-12-22', e: mixed }], range: 7, now: NOW })
  const html = renderUsageSection({ summary, forecast: null, dashboardPath: '/d', renewLink: null, minIntervalSeconds: 1 })
  assert.ok(html.includes('9 calls were free'))
  assert.ok(html.includes('10 calls, 20 charged, 9 free'))
  // The chart counts calls: one charged under nine free ones, on an axis that ends at 10.
  const heights = [...html.split('Show the numbers by day')[0].matchAll(/height:([\d.]+)%/g)].map((m) => Number(m[1]))
  assert.deepStrictEqual(heights.slice(-2).sort((a, b) => a - b), [10, 90])
}

const today: UsageDay = {
  day: '2026-12-22',
  e: {
    [NUMBER]: { n: 100, ch: 60, ok: 70, nf: 25, bad: 3, err: 2, ms: 100_000, t: { '2': 97, '5': 3 } },
    'GET /osint/info/{number}': { n: 5, ch: 5, ok: 5, ms: 500, t: { '0': 5 } },
  },
  src: { s: 20, l: 75, sf: 18 },
  v: { p: 70, n: 25, x: 4 },
  r: { BR: { p: 60, n: 10 }, UY: { p: 10, n: 15 } },
  h: { '9': 80, '14': 25 },
  ref: { rate: 40 },
}

// ── Totals, the attribution of older charges, and rows that add up ──
{
  const input = {
    accounting: accounting({
      '2026-12-20': { number: 500 },
      '2026-12-21': { number: 300, unknown: 7 },
      // 40 of today's /number charges predate analytics.
      '2026-12-22': { number: 100, unknown: 5 },
    }),
    days: [today],
    range: 7 as const,
    now: NOW,
    options: OPTIONS,
  }
  const s = summarizeUsage(input)
  assert.strictEqual(s.days.length, 7)
  assert.strictEqual(s.days[6].day, '2026-12-22')
  assert.strictEqual(s.charged, 500 + 307 + 105)
  assert.strictEqual(s.calls, 500 + 307 + 105 + 40, 'free calls on top of the charged ones')
  assert.strictEqual(s.chargedOnlyBefore, '2026-12-22')
  assert.strictEqual(s.endpoints.reduce((a, r) => a + r.charged, 0), s.charged, 'endpoint rows add up')
  assert.strictEqual(s.endpoints.reduce((a, r) => a + r.calls, 0), s.calls, 'call rows add up')
  const [number, ...rest] = s.endpoints
  assert.strictEqual(number.endpoint, NUMBER)
  assert.strictEqual(number.charged, 900)
  assert.strictEqual(number.avgMs, 1000)
  assert.deepStrictEqual(rest.map((r) => [r.endpoint, r.charged, r.detailed]), [
    ['Other endpoints', 7, false],
    ['GET /osint/info/{number}', 5, true],
  ])
  assert.deepStrictEqual(s.countries, [
    { region: 'BR', positive: 60, checked: 70 },
    { region: 'UY', positive: 10, checked: 25 },
  ])
  assert.strictEqual(s.p95Ms, 1000)
  assert.strictEqual(s.previousCharged, null, 'an unrecorded period is not compared')

  const csv = usageCsv(input).trim().split('\n')
  assert.strictEqual(csv[0], 'date,endpoint,calls,charged,not_found,bad_requests,failed,avg_ms')
  assert.ok(csv.includes(`2026-12-20,"${NUMBER}",500,500,,,,`))
  assert.ok(csv.includes(`2026-12-22,"${NUMBER}",140,100,25,3,2,1000`))
  const charged = csv.slice(1).reduce((sum, line) => sum + Number(line.split(',')[3]), 0)
  assert.strictEqual(charged, s.charged)
}

// ── Comparison with the previous period, once it was recorded in full ──
{
  const byDay: Record<string, Record<string, number>> = {}
  for (let i = 0; i < 20; i++) {
    byDay[new Date(NOW.getTime() - i * 86_400_000).toISOString().slice(0, 10)] = { number: i < 7 ? 150 : 100 }
  }
  const s = summarizeUsage({ accounting: accounting(byDay), days: [], range: 7, now: NOW, options: OPTIONS })
  assert.strictEqual(s.charged, 1050)
  assert.strictEqual(s.previousCharged, 700)
  assert.strictEqual(s.previousCalls, null, 'free calls of that period are unknown')
}

// ── Pace: complete days only ──
{
  const record = accounting({
    '2026-12-18': { number: 10 }, // first day of use, partial
    '2026-12-19': { number: 1000 },
    '2026-12-21': { number: 2000 }, // the 20th had none: it counts as a zero
    '2026-12-22': { number: 5 }, // today, still running
  })
  const base = { accounting: record, days: [], now: NOW, remaining: 10_000 }
  const short = forecastUsage({ ...base, endsAt: new Date('2027-01-20T00:00:00Z') })!
  assert.strictEqual(short.paceDays, 3)
  assert.strictEqual(short.perDay, 1000)
  assert.strictEqual(short.per30Days, 30_000)
  assert.strictEqual(short.runsOutOn, '2027-01-01')
  assert.strictEqual(short.runsShort, true)
  const spare = forecastUsage({ ...base, endsAt: new Date('2026-12-27T15:00:00Z') })!
  assert.strictEqual(spare.runsShort, false)
  assert.strictEqual(spare.leftOver, 5000)
  assert.strictEqual(forecastUsage({ ...base, accounting: accounting({ '2026-12-22': { number: 5 } }), endsAt: null }), null)
  assert.strictEqual(forecastUsage({ ...base, accounting: null, endsAt: null }), null)
}

// ── The page ──
{
  const summary = summarizeUsage({ accounting: accounting({ '2026-12-22': { number: 60, unknown: 5 } }), days: [today], range: 30, now: NOW, options: OPTIONS })
  const input = {
    summary,
    forecast: null,
    labels: { positive: 'On WhatsApp', items: 'numbers', storedHint: 'Ask the database first.', rateHint: 'Faster rates exist.' },
    dashboardPath: '/dashboard',
    renewLink: 'https://pay.example/?mode=renew#key=k',
    minIntervalSeconds: 0.5,
  }
  const html = renderUsageSection(input)
  assert.ok(html.includes('id="usage"'))
  assert.ok(html.includes('GET /number/{number}'))
  assert.ok(html.includes('74%'), 'share on WhatsApp: 70 of 95 = 73.7%')
  assert.ok(html.includes('Brazil') && html.includes('Uruguay'))
  assert.ok(html.includes('Ask the database first.'), 'mostly live: the cheaper way is worth saying')
  assert.ok(html.includes('/dashboard/usage.csv?days=30'))
  assert.ok(!/overflow-x-auto[^>]*aria-label="Calls by endpoint"/.test(html), 'never a sideways scroll on a phone')
  assert.match(html, /class="block lg:hidden[^"]*">[\d,]+ not found/)
  assert.ok(html.includes('aria-current="true">30 days'))
  assert.strictEqual((html.match(/class="usage-col/g) ?? []).length, 30 + 24)
  assert.ok(!html.includes('undefined') && !html.includes('NaN'))
  assert.ok(usageNotes(input).some((note) => note.text.startsWith('40 calls were refused') && note.text.endsWith('Faster rates exist.')))

  const mostlyStored = { ...summary, source: { stored: 90, live: 30, storedFree: 81 } }
  const stored = renderUsageSection({ ...input, summary: mostlyStored })
  assert.ok(!stored.includes('Ask the database first.'))
  assert.ok(stored.includes('saved you 81 requests'))

  const empty = renderUsageSection({ ...input, summary: summarizeUsage({ days: [], range: 7, now: NOW }) })
  assert.ok(empty.includes('No calls in the last 7 days'))
  assert.ok(!empty.includes('usage.csv'))
}

// ── A key that was in use before anything was recorded ──
{
  const input = { days: [today], range: 30 as const, now: NOW, recordingSince: '2026-12-20', keyCreatedAt: new Date('2026-11-01') }
  const since = (over: object) => summarizeUsage({ ...input, ...over }).recordedSince
  assert.strictEqual(since({}), '2026-12-20')
  assert.strictEqual(since({ keyCreatedAt: null }), '2026-12-20', 'a key of unknown age may be older')
  assert.strictEqual(since({ keyCreatedAt: new Date('2026-12-21') }), null, 'all of its life was recorded')
  assert.strictEqual(since({ recordingSince: '2026-11-22' }), null, 'all of the period was recorded')
  assert.strictEqual(since({ recordingSince: undefined }), null)
  assert.strictEqual(since({ accounting: accounting({ '2026-12-01': { number: 5 } }) }), null, 'the charges are known')
  const page = (days: UsageDay[], minIntervalSeconds = 0.05) =>
    renderUsageSection({ summary: summarizeUsage({ ...input, days }), forecast: null, dashboardPath: '/d', renewLink: null, minIntervalSeconds })
  assert.ok(page([today]).includes('Usage is recorded since'))
  assert.ok(page([]).includes('when usage began to be recorded'))
  assert.ok(!page([]).includes('No calls in the last'))
  assert.ok(page([today]).includes('over your limit of 20 requests per second'))
  assert.ok(page([today], 1).includes('over your limit of 1 request per second'))
  assert.ok(page([today], 2).includes('over your limit of 1 request every 2 seconds'))
}

// ── Notes: money first, a weak country only on a real sample ──
{
  const summary = summarizeUsage({
    days: [{ day: '2026-12-22', e: {}, r: { BR: { p: 900, n: 100 }, NG: { p: 60, n: 140 }, UY: { p: 1, n: 9 } }, ref: { quota: 3 } }],
    range: 7,
    now: NOW,
  })
  const forecast = {
    perDay: 1000, paceDays: 7, per30Days: 30_000, remaining: 4000,
    runsOutOn: '2026-12-26', endsOn: '2027-01-10', runsShort: true, leftOver: null,
  }
  const notes = usageNotes({ summary, forecast, dashboardPath: '/d', renewLink: 'https://x/', minIntervalSeconds: 1 })
  assert.deepStrictEqual(notes.map((note) => note.text.split(' ')[0]), ['At', '3', 'Nigeria'])
  assert.strictEqual(notes[0].link?.label, 'Add credits')
  assert.ok(notes[0].text.includes('before Jan 10,'), 'a near date needs no year')
  // A period that ends years from now: "Dec 1" alone would read as this December.
  const far = renderUsageSection({
    summary, forecast: { ...forecast, endsOn: '2036-12-01', runsOutOn: null, runsShort: false }, dashboardPath: '/d', renewLink: '', minIntervalSeconds: 1,
  })
  assert.ok(far.includes('Past Dec 1, 2036'))
}

assert.strictEqual(parseUsageRange('90'), 90)
assert.strictEqual(parseUsageRange('9999'), 30)
assert.strictEqual(parseUsageRange(['7', 'x']), 30)
assert.deepStrictEqual([3, 7, 130, 1400, 90_000].map(niceMax), [4, 8, 200, 2000, 100_000])
assert.strictEqual(formatShare(9999, 10_000), '99.9%')
assert.strictEqual(formatShare(1, 10_000), '<0.1%')
assert.strictEqual(formatShare(0, 10), '0%')
console.log('usageSummary: ok')
