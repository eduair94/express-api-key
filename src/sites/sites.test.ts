/** The counters of a site whose keys are in SQLite, from a call to the sums the panel shows. */
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { Attempts, forecastUsage, portalSecretFrom, signedVisitor, SqliteUsage, summarizeUsage, usageCsv } from './index'

const DAY = 86_400_000
let clock = Date.parse('2026-12-26T12:00:00Z')
const call = { endpoint: 'GET /v1/items', status: 200, durationMs: 120, charged: true }

// Two days of calls to one key; another key's stay its own.
const usage = new SqliteUsage(new DatabaseSync(':memory:'), () => clock)
usage.record(7, call)
usage.record(8, call)
clock += DAY
usage.record(7, call)
usage.record(7, { ...call, status: 404, charged: false })
usage.refuse(7, 'rate')
const days = usage.read(7)
assert.deepEqual(days.map(({ day }) => day), ['2026-12-26', '2026-12-27'])
const now = new Date(clock)
const summary = summarizeUsage({ accounting: null, days, range: 7, now })
assert.equal(summary.calls, 3)
assert.equal(summary.charged, 2)
assert.match(usageCsv({ accounting: null, days, range: 7, now }), /2026-12-27/)
assert.doesNotThrow(() => forecastUsage({ accounting: null, days, now, remaining: 100, endsAt: new Date(clock + 30 * DAY) }))

usage.forget(7)
assert.deepEqual(usage.read(7), [])
assert.equal(usage.read(8).length, 1)
clock += 200 * DAY
assert.ok(usage.prune() > 0)

// A failed write never breaks the answer it reports on.
const closed = new DatabaseSync(':memory:')
const broken = new SqliteUsage(closed)
closed.close()
const { error } = console
let logged = 0
console.error = () => void (logged += 1)
broken.record(1, call)
console.error = error
assert.equal(logged, 1)

// Limits, and whose visitor it is.
const attempts = new Attempts(2, 1000, () => clock)
assert.deepEqual([attempts.tooMany('a'), attempts.spent('a'), attempts.tooMany('a'), attempts.spent('a'), attempts.tooMany('a')], [false, false, false, true, true])
clock += 1001
assert.equal(attempts.spent('a'), false)
const at = String(Math.floor(clock / 1000))
const headers: Record<string, string> = {
  'x-portal-visitor': 'v1', 'x-portal-ts': at, 'x-portal-sig': createHmac('sha256', 'secret').update(`${at}.v1`).digest('hex'),
}
const header = (name: string) => headers[name]
assert.equal(portalSecretFrom('internal'), createHmac('sha256', 'internal').update('api key portal').digest('hex'))
assert.equal(portalSecretFrom(''), '')
assert.equal(signedVisitor(header, 'secret', clock), 'v1')
assert.equal(signedVisitor(header, 'other', clock), null)
assert.equal(signedVisitor(header, '', clock), null)
assert.equal(signedVisitor(header, 'secret', clock + 3_600_000), null)
headers['x-portal-ts'] = 'soon'
assert.equal(signedVisitor(header, 'secret', clock), null)

// What it costs each call, and one look at 190 days of a busy key.
const busy = new DatabaseSync(':memory:')
let day = clock - 189 * DAY
const many = new SqliteUsage(busy, () => day)
busy.exec('BEGIN')
for (; day <= clock; day += DAY) for (let i = 0; i < 70; i++) many.record(1, { ...call, endpoint: `GET /v1/${'abcdefg'[i % 7]}`, durationMs: i * 200 })
busy.exec('COMMIT')
day = clock
let began = performance.now()
for (let i = 0; i < 2_000; i++) many.record(1, call)
const perCall = (performance.now() - began) / 2_000
// The best of three: the machine this runs on is often busy with something else.
const reading = Math.min(...[1, 2, 3].map(() => {
  began = performance.now()
  many.read(1)
  return performance.now() - began
}))
console.log(`PASS: sites (record ${perCall.toFixed(3)} ms a call, read 190 days ${reading.toFixed(1)} ms)`)
assert.ok(perCall < 2 && reading < 200)
