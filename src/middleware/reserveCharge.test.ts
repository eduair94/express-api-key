/** Local isolated Mongo only. No production credentials, lookups or sockets. */
import assert from 'node:assert/strict'
import { fork, type ChildProcess } from 'node:child_process'
import type { AddressInfo } from 'node:net'
import express from 'express'
import { MongoMemoryServer } from 'mongodb-memory-server'
import type { ApiKeyMiddlewareOptions } from './apiKeyAuth'

const mongoose: typeof import('mongoose') = require(process.argv.includes('--mongoose8') ? 'mongoose8' : 'mongoose')
if (process.argv.includes('--mongoose8')) require.cache[require.resolve('mongoose')] = require.cache[require.resolve('mongoose8')]
const { createApiKeyMiddlewareWithConnection } = require('./apiKeyAuth') as typeof import('./apiKeyAuth')

const { createUsageAnalytics } = require('../usageAnalytics') as typeof import('../usageAnalytics')

const DB = 'reserve_charge_test'
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

/** One application: a route per behaviour, and how many calls reached it. */
async function serve(uri: string, options: ApiKeyMiddlewareOptions) {
  const connection = new mongoose.Mongoose()
  await connection.connect(uri, { dbName: DB, serverSelectionTimeoutMS: 2000 })
  const reached: string[] = []
  const app = express()
  // Holds a call until its caller has left, before its key is checked.
  app.use((req, res, next) => { if (req.path === '/gone') res.once('close', () => next()); else next() })
  // Something else starts an answer and leaves it open.
  app.use((req, res, next) => { if (req.path === '/prelude') res.flushHeaders(); next() })
  // Something else answers while the key is being charged.
  app.use((req, res, next) => {
    if (req.path === '/timeout') {
      const original = connection.models.ApiKey.findOneAndUpdate
      connection.models.ApiKey.findOneAndUpdate = async function (this: unknown, ...args: any[]) {
        const doc = await (original as any).apply(connection.models.ApiKey, args)
        if (JSON.stringify(args[1]).includes('openReservations')) {
          connection.models.ApiKey.findOneAndUpdate = original
          res.status(504).end()
        }
        return doc
      } as any
    }
    next()
  })
  app.use(createApiKeyMiddlewareWithConnection(connection, options))
  app.use((req, _res, next) => { reached.push(req.path); next() })
  app.get('/slow', async (_req, res) => { await sleep(150); res.json({ ok: true }) })
  app.get('/ok', (_req, res) => { res.json({ ok: true }) })
  app.get('/missing', (_req, res) => { res.status(404).end() })
  app.get('/broken', (_req, res) => { res.status(500).end() })
  app.get('/throws', () => { throw new Error('synthetic failure') })
  app.get('/never', () => {})
  app.get('/stream', (_req, res) => { res.write('first part') })
  const server = app.listen(0, '127.0.0.1')
  await new Promise((ready) => server.once('listening', ready))
  await connection.models.ApiKey.init()
  return {
    connection, reached, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: async () => {
      server.closeAllConnections()
      await new Promise((closed) => server.close(closed))
      await connection.disconnect()
    },
  }
}

const RESERVE: ApiKeyMiddlewareOptions = { chargeMode: 'reserve' }

async function worker(uri: string) {
  const { url } = await serve(uri, RESERVE)
  process.send!(url)
}

function startWorker(uri: string): Promise<{ child: ChildProcess; url: string }> {
  const child = fork(__filename, [...process.argv.slice(2), '--worker', uri])
  return new Promise((ready, failed) => {
    child.once('message', (url) => ready({ child, url: String(url) }))
    child.once('error', failed)
    child.once('exit', (code) => failed(new Error(`the worker ended with ${code}`)))
  })
}

async function main() {
  const mongo = await MongoMemoryServer.create({ binary: { version: process.env.TEST_MONGO_VERSION ?? '8.2.6' }, instance: { ip: '127.0.0.1' } })
  const uri = mongo.getUri()
  const reader = await new mongoose.Mongoose().connect(uri, { dbName: DB })
  const keys = reader.connection.collection('apikeys')
  const closing: (() => Promise<unknown>)[] = []
  const start = async (options: ApiKeyMiddlewareOptions) => {
    const app = await serve(uri, options)
    closing.push(app.close)
    return app
  }
  let serial = 0
  /** A fresh key with this many credits left. */
  const keyWith = async (balance: number) => {
    const key = `synthetic-reserve-${++serial}`
    await keys.insertOne({
      key, role: 'synthetic', maxMonthlyUsage: 1000, requestCountMonth: 1000 - balance, requestCountStart: new Date(),
      expiresAt: new Date(Date.now() + 86_400_000), minIntervalSeconds: 0, createdAt: new Date(),
    })
    return key
  }
  const left = async (key: string) => 1000 - (await keys.findOne({ key }))!.requestCountMonth
  /** The balance once no reservation of the key is open. */
  const settled = async (key: string) => {
    for (let tries = 0; tries < 200; tries++) {
      const doc = (await keys.findOne({ key }))!
      if (!doc.openReservations?.some((r: any) => !r.returned)) return 1000 - doc.requestCountMonth
      await sleep(10)
    }
    throw new Error('a reservation stayed open')
  }
  const call = (url: string, key: string, init: RequestInit = {}) => fetch(url, { ...init, headers: { 'x-api-key': key } })
  const statuses = async (calls: Promise<Response>[]) => {
    const count: Record<number, number> = {}
    for (const { status } of await Promise.all(calls)) count[status] = (count[status] ?? 0) + 1
    return count
  }

  try {
    const app = await start(RESERVE)

    { // 200 simultaneous calls on a balance of 10 serve exactly 10.
      const key = await keyWith(10)
      assert.deepEqual(await statuses(Array.from({ length: 200 }, () => call(`${app.url}/slow`, key))), { 200: 10, 429: 190 })
      assert.equal(app.reached.length, 10)
      assert.equal(await settled(key), 0)
    }

    { // The same with two processes on one database.
      const workers = await Promise.all([startWorker(uri), startWorker(uri)])
      closing.push(async () => workers.forEach(({ child }) => child.kill('SIGKILL')))
      const key = await keyWith(10)
      assert.deepEqual(await statuses(Array.from({ length: 200 }, (_, i) => call(`${workers[i % 2].url}/slow`, key))), { 200: 10, 429: 190 })
      assert.equal(await settled(key), 0)

      // A process that dies halfway: what it held comes back, once.
      const held = await keyWith(10)
      const lost = call(`${workers[0].url}/never`, held).catch(() => 'lost')
      while (await left(held) === 10) await sleep(10)
      workers[0].child.kill('SIGKILL')
      assert.equal(await lost, 'lost')
      assert.equal(await left(held), 9)
      await keys.updateOne({ key: held }, { $set: { 'openReservations.0.expiresAt': new Date(0) } })
      const sweeping = await start({ chargeMode: 'reserve', charge: { cost: () => 1, holdMs: 100 } })
      assert(sweeping)
      assert.equal(await settled(held), 10)
      await sleep(250)
      assert.equal(await left(held), 10)
    }

    { // Only an answer that is charged today is charged; the rest goes back.
      const key = await keyWith(10)
      for (const [route, status, after] of [['ok', 200, 9], ['missing', 404, 9], ['broken', 500, 9], ['throws', 500, 9], ['unknown', 404, 9]] as const) {
        assert.equal((await call(`${app.url}/${route}`, key)).status, status)
        assert.equal(await settled(key), after, route)
      }
      const every = await start({ chargeMode: 'reserve', countOnly200: false })
      for (const [route, after] of [['missing', 8], ['broken', 8]] as const) {
        await call(`${every.url}/${route}`, key)
        assert.equal(await settled(key), after, `${route}, charging every status: an error of ours is still free`)
      }
    }

    { // Costs of their own, settled for less, never for more.
      const cost = (path: string) => Number(new URLSearchParams(path.split('?')[1]).get('cost'))
      const priced = await start({
        chargeMode: 'reserve', renewUrl: 'https://pay.example.test/',
        charge: {
          cost: (req) => { if (req.query.cost === 'throws') throw new Error('synthetic'); return cost(req.originalUrl) },
          settle: (req) => {
            if (req.query.real === 'throws') throw new Error('synthetic')
            return Number(req.query.real ?? req.query.cost)
          },
          refusalStatus: 402,
        },
      })
      const key = await keyWith(100)
      for (const [query, after] of [['cost=20', 80], ['cost=20&real=5', 75], ['cost=20&real=0', 75], ['cost=5&real=50', 70],
        ['cost=5&real=x', 65], ['cost=5&real=-3', 60], ['cost=5&real=throws', 55]] as const) {
        const answer = await call(`${priced.url}/ok?${query}`, key)
        assert.equal(answer.status, 200)
        assert.equal(await settled(key), after, query)
      }
      const refused = await call(`${priced.url}/ok?cost=56`, key)
      assert.equal(refused.status, 402)
      assert.equal(refused.headers.get('x-ratelimit-requests-remaining'), '55')
      assert.deepEqual(await refused.json(), {
        error: 'Not enough credits', cost: 56, remaining: 55, topUpUrl: 'https://pay.example.test/',
      })
      const served = await call(`${priced.url}/ok?cost=55`, key)
      assert.equal(served.headers.get('x-ratelimit-requests-remaining'), '0')
      assert.equal(await settled(key), 0)
      // A call that costs nothing works with an empty balance.
      assert.equal((await call(`${priced.url}/ok?cost=0`, key)).status, 200)
      // A price we could not work out is never served free.
      const before = priced.reached.length
      for (const bad of ['x', '-1', '1.5', 'Infinity', 'throws']) {
        assert.equal((await call(`${priced.url}/ok?cost=${bad}`, await keyWith(10))).status, 500, bad)
      }
      assert.equal(priced.reached.length, before)
    }

    { // Hanging up: free before the answer starts, charged once it did.
      const key = await keyWith(10)
      const early = new AbortController()
      const waiting = call(`${app.url}/never`, key, { signal: early.signal }).catch(() => 'aborted')
      while (await left(key) === 10) await sleep(10)
      early.abort()
      assert.equal(await waiting, 'aborted')
      assert.equal(await settled(key), 10)
      const gone = new AbortController()
      const left0 = call(`${app.url}/gone`, key, { signal: gone.signal }).catch(() => 'aborted')
      await sleep(50)
      gone.abort()
      assert.equal(await left0, 'aborted')
      await sleep(100)
      assert.equal(await settled(key), 10)
      assert.equal(app.reached.includes('/gone'), false, 'nothing to serve once the caller has left')
      const late = new AbortController()
      const streaming = await call(`${app.url}/stream`, key, { signal: late.signal })
      assert.equal(streaming.status, 200)
      late.abort()
      await streaming.text().catch(() => '')
      assert.equal(await settled(key), 9)
    }

    { // Something else answered first: nothing served, nothing held.
      const key = await keyWith(10)
      assert.equal((await call(`${app.url}/timeout`, key)).status, 504)
      assert.equal(await settled(key), 10)
      assert.equal(app.reached.includes('/timeout'), false)
    }

    { // Something else only started the answer: the call ends, it does not hang.
      const key = await keyWith(10)
      const answer = await call(`${app.url}/prelude`, key, { signal: AbortSignal.timeout(5000) })
      await assert.rejects(answer.text(), (error: Error) => error.name !== 'TimeoutError')
      assert.equal(await settled(key), 10)
      assert.equal(app.reached.includes('/prelude'), false)
    }

    { // A callback that is async by mistake never ends the process.
      const rejected: unknown[] = []
      const listen = (reason: unknown) => { rejected.push(reason) }
      process.on('unhandledRejection', listen)
      const key = await keyWith(10)
      const late = async () => { throw new Error('synthetic') }
      const badCost = await start({ chargeMode: 'reserve', charge: { cost: late as any } })
      assert.equal((await call(`${badCost.url}/ok`, key)).status, 500)
      const badSettle = await start({ chargeMode: 'reserve', charge: { cost: () => 2, settle: late as any } })
      assert.equal((await call(`${badSettle.url}/ok`, key)).status, 200)
      assert.equal(await settled(key), 8)
      await sleep(20)
      process.off('unhandledRejection', listen)
      assert.deepEqual(rejected, [])
    }

    { // An answer slower than its reservation is charged all the same.
      const short = await start({ chargeMode: 'reserve', charge: { cost: () => 4, holdMs: 40 } })
      const key = await keyWith(10)
      const slow = call(`${short.url}/slow`, key)
      await sleep(120)
      assert.equal((await slow).status, 200)
      for (let i = 0; i < 100 && await left(key) !== 6; i++) await sleep(10)
      assert.equal(await settled(key), 6)
    }

    { // Exempt answers cost nothing, and accounting adds up to the counter.
      const exempt = new WeakSet<express.Response>()
      const counted = await start({
        chargeMode: 'reserve', charge: { cost: () => 3 },
        usageExempt: (req, res) => req.query.free === '1' || exempt.has(res),
        usageAccounting: { categories: ['report'], category: () => 'report' },
      })
      const key = await keyWith(1000)
      await Promise.all(['ok', 'ok', 'ok?free=1', 'broken', 'ok'].map((route) => call(`${counted.url}/${route}`, key)))
      assert.equal(await settled(key), 991)
      const { usageAccounting } = (await keys.findOne({ key }))!
      assert.equal(usageAccounting.totalDebitedCredits, 9)
      const [day] = Object.values<any>(usageAccounting.daily)
      assert.deepEqual([day.debitedCredits, day.categories], [9, { report: 9 }])
    }

    { // The usage page counts one call and what it cost.
      const usage = createUsageAnalytics(reader, { endpoint: () => 'GET /report' })
      const watched = await start({ chargeMode: 'reserve', charge: { cost: () => 20 }, usageAnalytics: usage })
      const key = await keyWith(100)
      await call(`${watched.url}/ok`, key)
      await call(`${watched.url}/broken`, key)
      const late = new AbortController()
      await call(`${watched.url}/stream`, key, { signal: late.signal })
      late.abort()
      while (await left(key) !== 60 || (await keys.findOne({ key }))!.openReservations) await sleep(10)
      assert.equal((await call(`${watched.url}/ok`, await keyWith(5))).status, 429)
      await usage.close()
      const days = await reader.connection.collection('apikey_usage_daily').find().toArray()
      const { _id } = (await keys.findOne({ key }))!
      const day = days.find((d) => String(d.key) === String(_id))!
      const { n, ch, x, ok, err, ab } = day.e['GET /report']
      assert.deepEqual({ n, ch, x, ok, err, ab }, { n: 3, ch: 40, x: 38, ok: 1, err: 1, ab: 1 })
      assert.equal(days.filter((d) => d.ref?.quota === 1).length, 1)
    }

    { // The default mode writes what it always wrote.
      const plain = await start({})
      const key = await keyWith(10)
      await call(`${plain.url}/ok`, key)
      while (await left(key) === 10) await sleep(10)
      assert.equal(await left(key), 9)
      assert.deepEqual(Object.keys((await keys.findOne({ key }))!).sort(), ['_id', 'createdAt', 'expiresAt', 'key', 'lastUsedAt',
        'maxMonthlyUsage', 'minIntervalSeconds', 'nextSlotAt', 'requestCountMonth', 'requestCountStart', 'role'])
      assert.throws(() => createApiKeyMiddlewareWithConnection(reader, { charge: { cost: () => 1 } }), /chargeMode/)
    }

    { // Nothing is served that cannot be charged.
      const key = await keyWith(10)
      const before = app.reached.length
      await mongo.stop()
      const answer = await call(`${app.url}/ok`, key)
      assert.equal(answer.status, 503)
      assert.equal(app.reached.length, before)
    }

    console.log(`reserve charge: simultaneous, two processes, crash, costs, hang-ups, late, accounting and outage cases passed (Mongoose ${mongoose.version})`)
  } finally {
    for (const close of closing) await close().catch(() => {})
    await reader.disconnect()
    await mongo.stop().catch(() => {})
  }
}

const workerUri = process.argv[process.argv.indexOf('--worker') + 1]
const run = process.argv.includes('--worker') ? worker(workerUri) : main()
run.catch((error) => { console.error(error); process.exit(1) })
