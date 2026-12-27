/**
 * Usage analytics end to end: calls through the middleware become one daily
 * document, and the signed-in key's dashboard and CSV read it back.
 * Local isolated Mongo only.
 */
import assert from 'node:assert/strict'
import express from 'express'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import request from 'supertest'
import { MongoMemoryServer } from 'mongodb-memory-server'

const mongoose: typeof import('mongoose') = require(process.argv.includes('--mongoose8') ? 'mongoose8' : 'mongoose')
if (process.argv.includes('--mongoose8')) require.cache[require.resolve('mongoose')] = require.cache[require.resolve('mongoose8')]
const { createApiKeyMiddlewareWithConnection } = require('./apiKeyAuth') as typeof import('./apiKeyAuth')
const { createUsageAnalytics } = require('../usageAnalytics') as typeof import('../usageAnalytics')

const NUMBER = 'GET /number/{number}'

async function main() {
  const mongo = await MongoMemoryServer.create({ binary: { version: '8.2.6' }, instance: { ip: '127.0.0.1', launchTimeout: 40_000 } })
  const connection = new mongoose.Mongoose()
  let server: http.Server | undefined
  const usage = createUsageAnalytics(connection, {
    endpoint: (req) => {
      if (req.path === '/broken-classifier') throw new Error('classifier')
      return req.path.startsWith('/number/') ? NUMBER : undefined
    },
    details: (_req, res) => res.locals.details,
    chargedByApp: (_req, res) => res.locals.chargedByApp === true,
    accountingCategory: (endpoint) => (endpoint === NUMBER ? 'number' : 'unknown'),
    accountingLabel: (category) => (category === 'number' ? NUMBER : undefined),
    labels: { positive: 'On WhatsApp', items: 'numbers' },
    flushIntervalMs: 3_600_000,
  })
  try {
    await connection.connect(mongo.getUri(), { dbName: 'usage_analytics_test' })
    const exempt = new WeakSet<express.Response>()
    const app = express()
    app.use(createApiKeyMiddlewareWithConnection(connection, {
      exposeDashboard: true,
      sessionSecret: 'test-secret',
      usageExempt: (_req, res) => exempt.has(res),
      usageAccounting: { categories: ['number'], category: (req) => (req.path.startsWith('/number/') ? 'number' : 'unknown') },
      usageAnalytics: usage,
    }))
    app.get('/number/found', (_req, res) => {
      res.locals.details = { source: 'live', positive: 1, region: 'UY' }
      res.json({})
    })
    app.get('/number/stored', (_req, res) => {
      res.locals.details = { source: 'stored', positive: 1, region: 'UY' }
      exempt.add(res)
      res.json({})
    })
    app.get('/number/missing', (_req, res) => {
      res.locals.details = { source: 'live', negative: 1, region: 'BR' }
      res.status(404).json({})
    })
    app.get('/number/charged-miss', (_req, res) => { res.locals.chargedByApp = true; res.status(404).json({}) })
    app.get('/number/slow', () => { /* the caller gives up first */ })
    app.get('/broken-classifier', (_req, res) => { res.status(503).json({}) })

    const model = connection.models.ApiKey
    await model.init()
    const make = (key: string, extra = {}) => model.create({
      key, role: 'synthetic', requestCountMonth: 0, requestCountStart: new Date(),
      expiresAt: new Date(Date.now() + 86_400_000), maxMonthlyUsage: 1000, minIntervalSeconds: 0, ...extra,
    })
    const [mine, other] = [await make('synthetic-mine'), await make('synthetic-other')]
    await make('synthetic-spent', { requestCountMonth: 1000 })
    await make('synthetic-expired', { expiresAt: new Date(Date.now() - 1000) })
    await make('synthetic-slow', { minIntervalSeconds: 60 })
    const call = (path: string, key = 'synthetic-mine') => request(app).get(path).set('x-api-key', key)

    await call('/number/found').expect(200)
    await call('/number/found').expect(200)
    await call('/number/stored').expect(200)
    await call('/number/missing').expect(404)
    await call('/number/charged-miss').expect(404)
    await call('/broken-classifier').expect(503)
    await call('/number/found', 'synthetic-spent').expect(429)
    await call('/number/found', 'synthetic-expired').expect(401)
    await call('/number/found', 'synthetic-slow').expect(200)
    await call('/number/found', 'synthetic-slow').expect(429)
    await call('/number/found', 'no-such-key').expect(401)

    // A caller that hangs up is a call without an outcome.
    server = app.listen(0, '127.0.0.1')
    await new Promise((resolve) => server!.once('listening', resolve))
    await new Promise<void>((resolve) => {
      const pending = http.get({
        port: (server!.address() as AddressInfo).port, path: '/number/slow', headers: { 'x-api-key': 'synthetic-mine' },
      })
      pending.on('error', () => resolve())
      setTimeout(() => pending.destroy(), 300)
    })
    await new Promise((resolve) => setTimeout(resolve, 200))

    const [day] = await usage.read(mine._id)
    const row = day.e[NUMBER]
    assert.deepEqual(
      { n: row.n, ch: row.ch, ok: row.ok, nf: row.nf, ab: row.ab, bad: row.bad },
      { n: 6, ch: 3, ok: 3, nf: 2, ab: 1, bad: undefined },
      'two found + one charged miss are charged; the stored one is not',
    )
    assert.equal(day.e['Other endpoints'].err, 1, 'a throwing classifier costs the label, not the call')
    assert.deepEqual(day.src, { l: 3, s: 1, sf: 1 })
    assert.deepEqual(day.r, { UY: { p: 3 }, BR: { n: 1 } })
    assert.deepEqual(await usage.read(other._id), [], 'nobody else sees it')

    const collection = connection.connection.collection('apikey_usage_daily')
    const refusals = await collection.find({ ref: { $exists: true } }).toArray()
    assert.deepEqual(refusals.map((d) => Object.keys(d.ref)[0]).sort(), ['expired', 'quota', 'rate'])
    const raw = JSON.stringify(await collection.find({}).toArray())
    assert.ok(!raw.includes('synthetic-'), 'the key itself is never written')
    assert.ok((await collection.indexes()).some((index) => index.expireAfterSeconds === 0), 'days expire')

    // Two flushes add up instead of overwriting.
    await call('/number/found').expect(200)
    assert.equal((await usage.read(mine._id))[0].e[NUMBER].n, 7)

    // The quota was debited exactly as without analytics: 200s that are not exempt.
    assert.equal((await model.findOne({ key: 'synthetic-mine' }))!.requestCountMonth, 3)

    const page = await call('/dashboard?days=7').expect(200)
    assert.ok(page.text.includes('id="usage"') && page.text.includes(NUMBER) && page.text.includes('Uruguay'))
    assert.ok(!/\{\{\w+\}\}/.test(page.text))
    assert.ok(page.text.includes('progress-gradient'), 'the usage bar has its colour')
    const hostile = await call('/dashboard?days[$gt]=1').expect(200)
    assert.ok(hostile.text.includes('aria-current="true">30 days'))

    // A key older than the records: what came before is unknown, not zero.
    assert.ok(!page.text.includes('Usage is recorded since'), 'a key made today has nothing missing')
    await model.collection.updateOne({ key: 'synthetic-other' }, { $set: { createdAt: new Date(Date.now() - 40 * 86_400_000) } })
    const older = await call('/dashboard?days=7', 'synthetic-other').expect(200)
    assert.match(older.text, /No calls since [^<]+, when usage began to be recorded\./)
    assert.equal(await usage.recordingSince(), new Date().toISOString().slice(0, 10))

    const css = await request(app).get('/dashboard/css').expect(200)
    assert.match(css.headers['content-type'], /text\/css/)
    assert.ok(css.text.includes('.gradient-primary'))

    const csv = await call('/dashboard/usage.csv?days=7').expect(200)
    assert.match(csv.headers['content-type'], /text\/csv/)
    assert.match(csv.headers['content-disposition'], /attachment; filename="usage-7-days-\d{4}-\d\d-\d\d\.csv"/)
    assert.ok(csv.text.includes(NUMBER))
    await request(app).get('/dashboard/usage.csv').expect(302).expect('location', '/dashboard/login')
    await call('/dashboard/usage.csv', 'no-such-key').expect(302)

    // A failed write loses counters, never a response, and never throws.
    const warn = console.warn
    const warnings: string[] = []
    console.warn = (line: string) => { warnings.push(line) }
    await connection.disconnect()
    connection.set('bufferCommands', false)
    usage.refuse(mine._id, 'rate')
    await usage.flush()
    console.warn = warn
    assert.deepEqual(warnings, ['[express-api-key] usage analytics write failed; counters dropped'])
    console.log('usageAnalytics: ok')
  } finally {
    server?.closeAllConnections()
    server?.close()
    await usage.close()
    await connection.disconnect()
    await mongo.stop()
  }
}

main().catch((error) => { console.error(error); process.exit(1) })
