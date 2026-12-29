/**
 * The key as JSON for a panel in another application: what a holder sees, what
 * a stranger does not, and what is said while the payment service is down.
 */
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import express from 'express'
import { MongoMemoryServer } from 'mongodb-memory-server'
import request from 'supertest'

const mongoose: typeof import('mongoose') = require(process.argv.includes('--mongoose8') ? 'mongoose8' : 'mongoose')
if (process.argv.includes('--mongoose8')) require.cache[require.resolve('mongoose')] = require.cache[require.resolve('mongoose8')]
const { createUsageAnalytics } = require('../usageAnalytics') as typeof import('../usageAnalytics')
const { createApiKeyMiddlewareWithConnection } = require('./apiKeyAuth') as typeof import('./apiKeyAuth')
const { portalSecretFrom, shownKey } = require('../panelRequest') as typeof import('../panelRequest')

const DAY = 86_400_000
const PORTAL = portalSecretFrom('internal')
const KEY = 'syn_0123456789abcdef'
const signed = (visitor: string, at = Math.floor(Date.now() / 1000), secret = PORTAL) => ({
  'x-portal-visitor': visitor,
  'x-portal-ts': String(at),
  'x-portal-sig': createHmac('sha256', secret).update(`${at}.${visitor}`).digest('hex'),
})

async function main() {
  assert.equal(shownKey(KEY), 'syn_…cdef')
  assert.equal(shownKey('0123456789abcdef'), '…cdef')

  // The subscription service stand-in.
  const calls: Array<{ method: string; path: string; key?: string }> = []
  let subscription: unknown = {
    success: true, cycleDays: 30,
    data: { status: 'active', requestsAmount: 500, price: 9, currentPeriodEnd: '2027-01-10T00:00:00.000Z' },
  }
  let cancelStatus = 200
  const service = express()
  service.use((req, res, next) => {
    calls.push({ method: req.method, path: req.path, key: req.header('x-api-key') })
    if (req.header('x-internal-secret') !== 'internal') return void res.status(403).json({})
    next()
  })
  service.get('/api/subscription/status', (_req, res) => void res.json(subscription))
  service.post('/api/subscription/cancel', (_req, res) => void res.status(cancelStatus).json({ success: cancelStatus === 200 }))
  service.get('/api/purchases', (_req, res) => void res.json({ success: true, data: { purchases: [
    { invoiceId: 'inv-1', purchasedAt: '2026-12-01T00:00:00.000Z', description: '1,000 requests', amount: 12, paymentMethod: 'PayPal' },
  ] } }))
  service.get('/api/purchases/:id/receipt', (req, res) => void (req.params.id === 'inv-1'
    ? res.type('application/pdf').send(Buffer.from('%PDF-1.7'))
    : res.status(404).json({})))
  const server = service.listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  const subscriptionApiBaseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  const mongo = await MongoMemoryServer.create({ binary: { version: '8.2.6' }, instance: { ip: '127.0.0.1', launchTimeout: 40_000 } })
  const connection = new mongoose.Mongoose()
  const usage = createUsageAnalytics(connection, { endpoint: () => 'GET /number/{number}', flushIntervalMs: 3_600_000 })
  try {
    await connection.connect(mongo.getUri(), { dbName: 'key_api_test' })
    const app = express()
    app.set('trust proxy', true)
    app.use(createApiKeyMiddlewareWithConnection(connection, {
      exposeDashboard: true, sessionSecret: 'test', headerName: 'x-rapidapi-key', usageAnalytics: usage,
      usagePath: '/usage', panelUrl: 'https://key.site.example',
      subscriptionsEnabled: true, subscriptionApiBaseUrl, subscriptionInternalSecret: 'internal',
    }))
    app.get('/number/found', (_req, res) => void res.json({}))
    app.get('/dashboard/api/stats', (_req, res) => void res.json({ host: 'route' }))
    const model = connection.models.ApiKey
    await model.init()
    const endsAt = new Date(Date.now() + 40 * DAY)
    const make = (key: string, extra = {}) => model.create({
      key, role: 'pro', requestCountMonth: 0, requestCountStart: new Date(Date.now() - DAY),
      expiresAt: endsAt, maxMonthlyUsage: 1000, minIntervalSeconds: 0.5, ...extra,
    })
    await make(KEY)
    await connection.models.Role.create({ name: 'free', maxMonthlyUsage: 50, minIntervalSeconds: 2 })
    await make('syn_refills_over', {
      role: 'free', maxMonthlyUsage: null, minIntervalSeconds: null, expiresAt: null, daysValid: 90,
      requestCountStart: new Date(Date.now() - 31 * DAY), requestCountMonth: 50,
    })
    await make('syn_new_key_0001', { expiresAt: null, requestCountStart: undefined })
    await make('syn_revoked_0001')
    await model.collection.updateOne({ key: 'syn_revoked_0001' }, { $set: { active: false } })
    const get = (path: string, key?: string, headers: Record<string, string> = {}) =>
      request(app).get(`/dashboard/api${path}`).set({ ...(key ? { 'x-api-key': key } : {}), ...headers })

    // ── A paid key: balance, use, payments and renewal ───────────────────
    await request(app).get('/number/found').set('x-rapidapi-key', KEY).expect(200)
    await new Promise((resolve) => setTimeout(resolve, 200))
    const seen = await get('/key?days=7', KEY).expect(200)
    assert.equal(seen.headers['cache-control'], 'no-store')
    assert.ok(!seen.text.includes(KEY), 'the key is never repeated')
    const view = seen.body
    assert.equal(view.version, 1)
    assert.deepEqual(
      { ...view.key, issuedAt: typeof view.key.issuedAt, lastUsedAt: typeof view.key.lastUsedAt },
      { shown: 'syn_…cdef', plan: 'pro', requests: 1000, used: 1, perSecond: 2, soldPerSecond: null, issuedAt: 'string',
        endsAt: endsAt.toISOString(), lastUsedAt: 'string', revoked: false, refills: false },
    )
    assert.equal(view.usage.range, 7)
    assert.equal(view.usage.days.length, 7)
    assert.equal(view.usage.calls, 1)
    assert.equal(view.usage.endpoints[0].endpoint, 'GET /number/{number}')
    assert.deepEqual(view.purchases, [
      { id: 'inv-1', at: '2026-12-01T00:00:00.000Z', what: '1,000 requests', usd: 12, method: 'PayPal', receipt: true },
    ])
    assert.deepEqual(view.renewal, { state: 'on', usd: 9, requests: 500, everyDays: 30, nextPaymentAt: '2027-01-10T00:00:00.000Z' })
    assert.equal(view.renewalUnread, false)
    assert.equal('accessKeys' in view, false, 'only with a keyring')
    assert.deepEqual(view.packs, [])
    await request(app).get('/dashboard/api/key').set('x-rapidapi-key', KEY).expect(200)
    assert.equal((await model.findOne({ key: KEY }))!.requestCountMonth, 1, 'looking costs nothing')

    // ── The same for the holder's own programs ───────────────────────────
    const own = (key?: string, query = '') => request(app).get(`/usage${query}`).set(key ? { 'x-rapidapi-key': key } : {})
    const plain = await own(KEY, '?days=7').expect(200)
    assert.equal(plain.headers['cache-control'], 'no-store')
    assert.ok(!plain.text.includes(KEY), 'the key is never repeated')
    const { usage: use, ...balance } = plain.body
    assert.deepEqual(balance, {
      plan: 'pro', status: 'active', requests: { total: 1000, used: 1, left: 999 }, per_second: 2,
      ends_at: endsAt.toISOString(), refills_at: null, last_used_on: new Date().toISOString().slice(0, 10), forecast: null, panel: 'https://key.site.example',
    })
    assert.deepEqual([use.days, use.requests, use.charged, use.free, use.by_day.length], [7, 1, 1, 0, 7])
    const [row] = use.by_endpoint
    assert.equal(typeof row.average_ms, 'number')
    assert.deepEqual([use.by_endpoint.length, { ...row, average_ms: 0 }], [1, {
      endpoint: 'GET /number/{number}', requests: 1, charged: 1, free: 0, nothing_found: 0, invalid: 0, failed: 0, average_ms: 0,
    }])
    assert.deepEqual(use.refused, { too_fast: 0, used_up: 0, ended: 0 })
    assert.deepEqual([use.recorded_since, use.charged_only_before], [null, null])
    await make('syn_older_0001', { createdAt: new Date(Date.now() - 20 * DAY), requestCountMonth: 800 })
    const older = (await own('syn_older_0001').expect(200)).body
    assert.deepEqual([older.requests.used, older.usage.requests, older.usage.recorded_since], [800, 0, new Date().toISOString().slice(0, 10)], 'its zeros are unknown')
    assert.equal((await own(KEY).expect(200)).body.usage.days, 30)
    assert.equal((await model.findOne({ key: KEY }))!.requestCountMonth, 1, 'asking costs nothing and is no call')
    await make('syn_used_up_0001', { requestCountMonth: 1000 })
    await make('syn_ended_0001', { expiresAt: new Date(Date.now() - DAY) })
    assert.deepEqual((await own('syn_used_up_0001').expect(200)).body.requests, { total: 1000, used: 1000, left: 0 })
    assert.equal((await own('syn_used_up_0001')).body.status, 'used_up')
    assert.equal((await own('syn_ended_0001').expect(200)).body.status, 'ended')
    for (let read = 0; read < 32; read++) await own('syn_revoked_0001').expect(401)
    await own(KEY).set('x-api-key', 'of-something-else').expect(200)
    await own().expect(401)
    for (let read = 0; read < 28; read++) await own('syn_ended_0001')
    assert.equal((await own('syn_ended_0001')).status, 200, 'thirty reads a minute')
    assert.equal((await own('syn_ended_0001').expect(429)).headers['retry-after'], '60')
    await own(KEY).expect(200)

    // ── The other kinds of key ───────────────────────────────────────────
    const refills = (await get('/key', 'syn_refills_over').expect(200)).body
    assert.deepEqual([refills.key.refills, refills.key.requests, refills.key.used, refills.key.perSecond], [true, 50, 0, 0.5])
    assert.ok(refills.key.endsAt)
    const fresh = (await get('/key', 'syn_new_key_0001').expect(200)).body
    assert.deepEqual([fresh.key.endsAt, fresh.forecast], [null, null])
    assert.equal((await get('/key', 'syn_revoked_0001').expect(200)).body.key.revoked, true)
    // The speed a renewal is priced at is the one that was sold, not the one enforced.
    await make('syn_faster_0001', { minIntervalSeconds: 0.05 })
    await model.collection.updateOne({ key: 'syn_faster_0001' }, { $set: { rateLimitPerSecond: 10 } })
    const faster = (await get('/key', 'syn_faster_0001').expect(200)).body.key
    assert.deepEqual([faster.perSecond, faster.soldPerSecond], [20, 10])

    subscription = { success: false, code: 'NO_SUBSCRIPTION', autoRenew: { available: true }, cycleDays: 30 }
    const none = (await get('/key', KEY)).body
    assert.deepEqual([none.renewal, none.renewalUnread], [null, false])
    subscription = { oops: true }
    assert.equal((await get('/key', KEY)).body.renewalUnread, true)
    subscription = { success: true, cycleDays: 30, data: { status: 'cancelled', requestsAmount: 500, price: 9, currentPeriodEnd: null } }
    assert.equal((await get('/key', KEY)).body.renewal.state, 'stopped')

    // ── Files ────────────────────────────────────────────────────────────
    const csv = await get('/usage.csv?days=7', KEY).expect(200)
    assert.match(csv.headers['content-type'], /^text\/csv/)
    const pdf = await get('/receipts/inv-1', KEY).expect(200)
    assert.equal(pdf.headers['content-type'], 'application/pdf')
    await get('/receipts/inv-2', KEY).expect(404)
    const before = calls.length
    await get('/receipts/a%20b', KEY).expect(404)
    assert.equal(calls.length, before, 'a number the service never issues is not asked for')

    // ── Stopping the renewal ─────────────────────────────────────────────
    const stop = (key?: string) => request(app).post('/dashboard/api/renewal/cancel').set(key ? { 'x-api-key': key } : {})
    assert.deepEqual((await stop(KEY).expect(200)).body, { ok: true })
    assert.deepEqual(calls[calls.length - 1], { method: 'POST', path: '/api/subscription/cancel', key: KEY })
    cancelStatus = 400
    await stop(KEY).expect(503)

    // ── How often ────────────────────────────────────────────────────────
    cancelStatus = 200
    await make('syn_too_often_01')
    for (let read = 0; read < 59; read++) await get('/usage.csv', 'syn_too_often_01').expect(200)
    await get('/key', 'syn_too_often_01').expect(200)
    const asked = calls.length
    assert.equal((await get('/key', 'syn_too_often_01').expect(429)).headers['retry-after'], '60')
    await get('/receipts/inv-1', 'syn_too_often_01').expect(429)
    assert.equal(calls.length, asked, 'the payment service is not asked either')
    await stop('syn_too_often_01').expect(200)
    await get('/key', KEY).expect(200)

    // ── Who may not ──────────────────────────────────────────────────────
    await get('/key').expect(401)
    await get('/key?x-api-key[$ne]=x', 'syn_nobody').expect(401)
    // The panel hears that something is not offered; the application keeps its own routes under the path.
    await get('/nothing-here', KEY, signed('203.0.113.9')).expect(404)
    assert.deepEqual((await request(app).get('/dashboard/api/stats').set('x-rapidapi-key', KEY).expect(200)).body, { host: 'route' })
    await model.collection.insertOne({ key: 'syn_undated_0001', role: 'pro' })
    assert.equal((await get('/key', 'syn_undated_0001').expect(200)).body.key.issuedAt, null)
    const from = signed('203.0.113.7')
    for (let i = 0; i < 20; i++) await get('/key', `syn_guess_${i}`, from).expect(401)
    await get('/key', 'syn_guess_20', from).expect(429)
    await get('/key', KEY, from).expect(429)
    await get('/key', KEY, signed('203.0.113.8')).expect(200)
    await get('/key', KEY).expect(200)
    // A name that the panel did not sign, or signed long ago, is not believed: these share one address.
    const old = Math.floor(Date.now() / 1000) - 3600
    for (let i = 0; i < 20; i++) {
      await get('/key', 'syn_guess', { ...(i % 2 ? signed(`v${i}`, undefined, 'other') : signed(`v${i}`, old)), 'x-forwarded-for': '198.51.100.9' }).expect(401)
    }
    await get('/key', 'syn_guess', { 'x-forwarded-for': '198.51.100.9' }).expect(429)
    // A program is told that its key is wrong however many others were wrong before it.
    for (let i = 0; i < 25; i++) await request(app).get('/usage').set('x-rapidapi-key', 'syn_typo').expect(401)
    await request(app).get('/usage').set(from).set('x-rapidapi-key', KEY).expect(429)
    // Behind a proxy that address can be everybody: a stranger's guesses do not shut out a real key.
    await get('/key', KEY, { 'x-forwarded-for': '198.51.100.9' }).expect(200)

    // ── The payment service is down: the rest is still told ──────────────
    server.close()
    server.closeAllConnections()
    const alone = (await get('/key', KEY).expect(200)).body
    assert.deepEqual([alone.purchases, alone.renewal, alone.renewalUnread, alone.key.requests], [null, null, true, 1000])
    await get('/receipts/inv-1', KEY).expect(503)
    assert.match((await stop(KEY).expect(503)).body.error, /not known/)
    console.log('PASS: keyApi')
  } finally {
    await usage.close()
    await connection.disconnect()
    await mongo.stop()
    server.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
