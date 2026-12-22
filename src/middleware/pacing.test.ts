/** The pacing rule, and the middleware applying it. Local isolated Mongo only. */
import assert from 'node:assert/strict'
import express from 'express'
import request from 'supertest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { pace, paceToleranceMs } from './pacing'

const mongoose: typeof import('mongoose') = require(process.argv.includes('--mongoose8') ? 'mongoose8' : 'mongoose')
if (process.argv.includes('--mongoose8')) require.cache[require.resolve('mongoose')] = require.cache[require.resolve('mongoose8')]
const { createApiKeyMiddlewareWithConnection } = require('./apiKeyAuth') as typeof import('./apiKeyAuth')

/** How many of these arrival times (ms) a key with this interval accepts. */
function accepted(arrivals: number[], intervalMs: number): number {
  let slot: number | undefined
  return arrivals.filter((at) => {
    const decision = pace(slot, at, intervalMs)
    slot = decision.nextSlot
    return decision.allowed
  }).length
}

function rule() {
  // Sent every 500 ms on a 2-per-second key; each arrives 0 to 499 ms late.
  const lateness = [150, 0, 499, 40, 0, 380, 10, 120]
  const jittered = Array.from({ length: 80 }, (_, i) => 10_000 + i * 500 + lateness[i % lateness.length])
  assert.equal(accepted(jittered, 500), 80, 'a client at its paid rate is never refused')

  // Twice the rate for a minute: the average stays the paid one.
  const flood = Array.from({ length: 240 }, (_, i) => 10_000 + i * 250)
  const got = accepted(flood, 500)
  assert.ok(got >= 120 && got <= 122, `2 per second for 60 s is 120 calls, got ${got}`)

  // Ten per second, 100 calls at once: only what the tolerance covers.
  assert.equal(accepted(Array(100).fill(10_000), 100), 6)

  // Two calls at the same moment on a slow key: one passes.
  assert.equal(accepted([10_000, 10_000], 2_000), 1)
  assert.equal(accepted(Array(50).fill(10_000), 0), 50, 'interval 0 is unlimited')

  const refused = pace(12_000, 10_000, 500)
  assert.deepEqual(refused, { allowed: false, nextSlot: 12_000, waitMs: 2_000 - paceToleranceMs(500) })
  assert.equal(pace(12_000, 10_000 + refused.waitMs, 500).allowed, true, 'waiting waitMs is enough')
  // An idle key does not save up calls: two at once, as after any pause.
  assert.equal(accepted([10_000, 99_000, 99_000, 99_000, 99_000], 500), 3)
}

async function middleware() {
  const mongo = await MongoMemoryServer.create({ binary: { version: '8.2.6' }, instance: { ip: '127.0.0.1' } })
  const connection = new mongoose.Mongoose()
  try {
    await connection.connect(mongo.getUri(), { dbName: 'pacing_test' })
    const app = express()
    app.use(createApiKeyMiddlewareWithConnection(connection, {}))
    app.get('/ok', (_req, res) => res.end())
    const model = connection.models.ApiKey
    await model.init()
    const seed = (key: string, fields: Record<string, unknown>) => model.create({ key, role: 'synthetic',
      requestCountStart: new Date(), expiresAt: new Date(Date.now() + 86_400_000), maxMonthlyUsage: 1000, ...fields })
    const get = (key: string) => request(app).get('/ok').set('x-api-key', key)
    const read = async (key: string) => (await model.collection.findOne({ key }))!

    await seed('pace-slow', { minIntervalSeconds: 30 })
    assert.equal((await get('pace-slow')).status, 200)
    const first = await read('pace-slow')
    assert.ok(first.lastUsedAt instanceof Date)
    assert.equal(first.nextSlotAt.getTime() - first.lastUsedAt.getTime(), 30_000)
    const refused = await get('pace-slow')
    assert.equal(refused.status, 429)
    assert.equal(refused.body.error, 'Requests must be at least 30 seconds apart')
    assert.ok(refused.body.retryAfterMs > 13_000 && refused.body.retryAfterMs <= 15_000)
    assert.equal(refused.headers['retry-after'], '15')
    assert.deepEqual((await read('pace-slow')).nextSlotAt, first.nextSlotAt, 'a refusal books nothing')

    // Another process took the slot: this one has it only in the database.
    await seed('pace-other-process', { minIntervalSeconds: 30, nextSlotAt: new Date(Date.now() + 60_000) })
    const elsewhere = await get('pace-other-process')
    assert.equal(elsewhere.status, 429)
    assert.ok(elsewhere.headers['retry-after'])
    // It frees up: the refusal left nothing behind in memory.
    await model.collection.updateOne({ key: 'pace-other-process' }, { $set: { nextSlotAt: new Date() } })
    assert.equal((await get('pace-other-process')).status, 200)

    // A key from before this version has lastUsedAt and no slot.
    await seed('pace-legacy', { minIntervalSeconds: 30, lastUsedAt: new Date() })
    assert.equal((await get('pace-legacy')).status, 200)
  } finally {
    await connection.disconnect()
    await mongo.stop()
  }
}

rule()
middleware().then(() => console.log('pacing: ok'), (error) => { console.error(error); process.exit(1) })
