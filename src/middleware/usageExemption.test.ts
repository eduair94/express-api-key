/** Local isolated Mongo only. No production credentials, lookups or sockets. */
import assert from 'node:assert/strict'
import express from 'express'
import request from 'supertest'
import { MongoMemoryServer } from 'mongodb-memory-server'

const mongoose: typeof import('mongoose') = require(process.argv.includes('--mongoose8') ? 'mongoose8' : 'mongoose')
if (process.argv.includes('--mongoose8')) require.cache[require.resolve('mongoose')] = require.cache[require.resolve('mongoose8')]
const { createApiKeyMiddlewareWithConnection } = require(process.argv.includes('--compiled') ? '../../dist/middleware/apiKeyAuth' : './apiKeyAuth') as typeof import('./apiKeyAuth')

async function main() {
  const mongo = await MongoMemoryServer.create({ binary: { version: '8.2.6' }, instance: { ip: '127.0.0.1' } })
  const connection = new mongoose.Mongoose()
  try {
    await connection.connect(mongo.getUri(), { dbName: 'usage_exemption_test' })
    const exempt = new WeakSet<express.Response>()
    const app = express()
    app.use(createApiKeyMiddlewareWithConnection(connection, {
      usageExempt: (_req, res) => exempt.has(res),
      usageAccounting: { categories: ['number'], category: () => 'number' },
    }))
    app.get('/free', (_req, res) => { exempt.add(res); res.end() })
    app.get('/paid', (_req, res) => res.end())
    app.get('/error', (_req, res) => res.status(503).end())
    app.get('/abort', (_req, res) => { exempt.add(res); res.destroy() })
    const model = connection.models.ApiKey
    await model.init()
    const writes: Promise<unknown>[] = []
    const original = model.updateOne.bind(model)
    model.updateOne = ((...args: any[]) => {
      const promise = (original as any)(...args).exec()
      writes.push(promise)
      return promise
    }) as any
    const drain = async () => { await new Promise<void>(r => setImmediate(r)); await Promise.all(writes.splice(0)) }
    for (const count of [0, 10]) {
      const key = `synthetic-exempt-${count}`
      await model.create({ key, role: 'synthetic', requestCountMonth: count, requestCountStart: new Date(),
        expiresAt: new Date(Date.now() + 86400000), maxMonthlyUsage: 1000, minIntervalSeconds: 0 })
      const before = await model.collection.findOne({ key })
      assert.equal((await request(app).get('/free').set('x-api-key', key)).status, 200)
      assert.equal(writes.length, 0, 'exempt response must never schedule a debit')
      await drain()
      const free = await model.collection.findOne({ key })
      assert.equal(free!.requestCountMonth, count)
      assert.deepEqual(free!.usageAccounting, before!.usageAccounting)
      assert.equal(writes.length, 0)
      const responses = await Promise.all(['/free', '/paid', '/free', '/error'].map(route => request(app).get(route).set('x-api-key', key)))
      assert.deepEqual(responses.map(r => r.status), [200, 200, 200, 503])
      await drain()
      const after = await model.collection.findOne({ key })
      assert.equal(after!.requestCountMonth, count + 1)
      assert.equal(after!.usageAccounting.totalDebitedCredits, 1)
      // A client-supplied claim is never an exemption.
      await request(app).get('/paid').set('x-api-key', key).set('x-picture-degraded', '1')
      await drain()
      assert.equal((await model.collection.findOne({ key }))!.requestCountMonth, count + 2)
    }
    // Reproduce the replaced conditional-refund race with synthetic state.
    let count = 0
    if (count >= 1) count-- // refund arrives first and misses
    count++ // asynchronous debit commits afterward
    assert.equal(count, 1)
    count = 10
    if (count >= 1) count-- // refund commits; debit is not applied
    assert.equal(count, 9)
    console.log(`usage exemption: zero/prior usage, concurrent billed/free/error and forged-header cases passed (Mongoose ${mongoose.version})`)
  } finally { await connection.disconnect(); await mongo.stop() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
