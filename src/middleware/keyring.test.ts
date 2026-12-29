/** Access keys and hashed keys over HTTP. Local isolated Mongo only: no production credentials, lookups or sockets. */
import assert from 'node:assert/strict'
import express from 'express'
import { MongoMemoryServer } from 'mongodb-memory-server'
import request from 'supertest'
import type { ApiKeyMiddlewareOptions } from './apiKeyAuth'

const mongoose: typeof import('mongoose') = require(process.argv.includes('--mongoose8') ? 'mongoose8' : 'mongoose')
if (process.argv.includes('--mongoose8')) require.cache[require.resolve('mongoose')] = require.cache[require.resolve('mongoose8')]
const { createApiKeyMiddlewareWithConnection, createRenewalFunction } = require('./apiKeyAuth') as typeof import('./apiKeyAuth')
const { createUsageAnalytics } = require('../usageAnalytics') as typeof import('../usageAnalytics')
const { storedKey } = require('../keyring') as typeof import('../keyring')

const SECRET = 'synthetic-secret-of-at-least-32-characters'
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
/** Until `read` gives `expected`: a debit in `finish` mode is written after the answer. */
async function eventually(read: () => Promise<unknown>, expected: unknown) {
  const until = Date.now() + 5000
  while (await read() !== expected && Date.now() < until) await sleep(20)
  assert.equal(await read(), expected)
}

async function main() {
  const mongo = await MongoMemoryServer.create({
    binary: { version: process.env.TEST_MONGO_VERSION ?? '8.2.6' }, instance: { ip: '127.0.0.1', launchTimeout: 40_000 },
  })
  const open: Array<{ disconnect(): Promise<unknown> }> = []

  /** One application with a database of its own. */
  async function serve(dbName: string, options: ApiKeyMiddlewareOptions, analytics = false, ownModel?: (connection: any) => void) {
    const connection = new mongoose.Mongoose()
    ownModel?.(connection)
    open.push(connection)
    await connection.connect(mongo.getUri(), { dbName })
    const app = express()
    let release = () => {}
    app.use(createApiKeyMiddlewareWithConnection(connection, {
      exposeDashboard: true, exposeStatsEndpoint: true, sessionSecret: 'test', usagePath: '/usage',
      ...(analytics ? { usageAnalytics: createUsageAnalytics(connection, { endpoint: () => 'GET /ok', flushIntervalMs: 3_600_000 }) } : {}),
      ...options,
    }))
    app.get('/ok', (_req, res) => void res.json({ ok: true }))
    // As the quick start does: the document of the key goes out in an answer, or is saved.
    app.get('/echo', (req: any, res) => void res.json({ apiKey: req.apiKeyDoc, accessKeyId: req.accessKeyId ?? null }))
    app.get('/save', async (req: any, res) => { req.apiKeyDoc.lastUsedAt = new Date(0); await req.apiKeyDoc.save(); res.json({}) })
    app.get('/held', async (_req, res) => { await new Promise<void>((done) => { release = done }); res.json({ ok: true }) })
    const model = connection.models.ApiKey
    await model.init()
    const make = async (key: string, extra = {}) => (await model.collection.insertOne({
      key, role: 'pro', requestCountMonth: 0, requestCountStart: new Date(), maxMonthlyUsage: 10, minIntervalSeconds: 0.001, ...extra,
    })).insertedId
    const call = (path: string, key: string) => request(app).get(path).set('x-api-key', key)
    const panel = (method: 'get' | 'post' | 'delete', path: string, key: string, body?: object) =>
      request(app)[method](`/dashboard/api${path}`).set('x-api-key', key).send(body)
    const access = async (key: string, label = 'Claude') => (await panel('post', '/access-keys', key, { label }).expect(201)).body
    const used = async (id: any) => (await model.collection.findOne({ _id: id }))!.requestCountMonth
    return { app, connection, model, make, call, panel, access, used, release: () => release() }
  }
  const keyring = { secret: SECRET, accessPrefix: 'syna' }

  try {
    // ── One balance, whoever calls and however it is charged ─────────────
    for (const chargeMode of ['finish', 'reserve'] as const) {
      const site = await serve(`one_balance_${chargeMode}`, { keyring, chargeMode })
      const id = await site.make('syn_main', { maxMonthlyUsage: 4 })
      const first = await site.access('syn_main')
      const second = await site.access('syn_main', 'ChatGPT')
      let count = 0
      for (const key of ['syn_main', first.key, second.key, first.key]) {
        await site.call('/ok', key).expect(200)
        await eventually(() => site.used(id), ++count)
        await sleep(5)
      }
      for (const key of ['syn_main', first.key, second.key]) {
        const { status } = await site.call('/ok', key)
        assert.ok(status === 402 || status === 429, `an empty balance is empty for every key, got ${status}`)
        await sleep(5)
      }
      assert.equal(await site.used(id), 4)
    }
    { // Together they never spend more than there is.
      const site = await serve('together', { keyring, chargeMode: 'reserve' })
      const id = await site.make('syn_main', { maxMonthlyUsage: 5, minIntervalSeconds: 0.000001 })
      const keys = ['syn_main', (await site.access('syn_main')).key, (await site.access('syn_main')).key]
      const answers = await Promise.all(Array.from({ length: 60 }, (_, i) => site.call('/ok', keys[i % 3])))
      assert.ok(answers.filter(({ status }) => status === 200).length <= 5)
      await eventually(() => site.used(id), answers.filter(({ status }) => status === 200).length)
    }

    const site = await serve('plain', { keyring }, true)

    { // One pace: more keys are not more speed.
      await site.make('syn_slow', { minIntervalSeconds: 30 })
      const { key } = await site.access('syn_slow')
      await site.call('/ok', 'syn_slow').expect(200)
      await site.call('/ok', key).expect(429)
      await site.make('syn_slow_2', { minIntervalSeconds: 30 })
      const other = await site.access('syn_slow_2')
      await site.call('/ok', other.key).expect(200)
      await site.call('/ok', 'syn_slow_2').expect(429)
    }

    { // The holder makes, sees and stops them.
      await site.make('syn_holder')
      await site.make('syn_other')
      assert.equal((await site.panel('get', '/key', 'syn_holder').expect(200)).body.accessKeys, true)
      const made = await site.access('syn_holder', 'Claude en el celular')
      assert.match(made.key, /^syna_[0-9a-f]{64}$/)
      const listed = await site.panel('get', '/access-keys', 'syn_holder').expect(200)
      assert.equal(listed.headers['cache-control'], 'no-store')
      assert.equal(listed.body.limit, 10)
      assert.ok(!listed.text.includes(made.key), 'it is shown once')
      const { key: _key, ...view } = made
      assert.deepEqual(listed.body.keys, [view])
      await site.call('/ok', made.key).expect(200)
      await eventually(async () => typeof (await site.panel('get', '/access-keys', 'syn_holder')).body.keys[0].lastUsedAt, 'string')

      assert.deepEqual((await site.panel('get', '/access-keys', 'syn_other').expect(200)).body.keys, [])
      await site.panel('delete', `/access-keys/${made.id}`, 'syn_other').expect(404)
      await site.panel('delete', '/access-keys/nonsense', 'syn_holder').expect(404)
      await site.panel('delete', `/access-keys/${made.id}`, 'syn_holder').expect(200)
      await site.panel('delete', `/access-keys/${made.id}`, 'syn_holder').expect(404)
      await site.call('/ok', made.key).expect(401)
      await site.call('/ok', 'syn_holder').expect(200)

      for (let i = 0; i < 10; i++) await site.access('syn_holder')
      await site.panel('post', '/access-keys', 'syn_holder', { label: 'one more' }).expect(409)
      await site.panel('post', '/access-keys', 'syn_unknown', {}).expect(401)
    }

    { // An access key calls, and does nothing else.
      const id = await site.make('syn_limited')
      const { key, id: accessId } = await site.access('syn_limited')
      for (const [method, path] of [['get', '/key'], ['get', '/usage.csv'], ['get', '/access-keys'], ['post', '/access-keys'], ['delete', `/access-keys/${accessId}`]] as const) {
        const refused = await site.panel(method, path, key).expect(403)
        assert.equal(refused.body.code, 'ACCESS_KEY', path)
      }
      const usage = await site.call('/usage', key).expect(200)
      assert.ok(!usage.text.includes('syn_limited') && !usage.text.includes(key))
      assert.equal((await site.call('/api-key-stats', key).expect(403)).body.code, 'ACCESS_KEY')
      const own = await site.call('/api-key-stats', 'syn_limited').expect(200)
      assert.ok(!own.text.includes('syn_limited'))
      // The login page knows main keys only.
      await request(site.app).post('/dashboard/login').type('form').send({ apiKey: key }).expect(401)
      assert.equal(await site.used(id), 0)

      // Nor does it learn the main key from an application that answers with the document of the key.
      const echo = await site.call('/echo', key).expect(200)
      assert.ok(!echo.text.includes('syn_limited'))
      assert.equal(echo.body.apiKey.key, 'syn_…ited')
      assert.equal(echo.body.accessKeyId, accessId)
      await sleep(5)
      const main = await site.call('/echo', 'syn_limited').expect(200)
      assert.deepEqual([main.body.apiKey.key, main.body.accessKeyId], ['syn_limited', null])
      await sleep(5)
      await site.call('/save', key).expect(200)
      assert.equal((await site.model.collection.findOne({ _id: id }))!.key, 'syn_limited', 'saving it keeps the key')
      assert.equal((await site.model.collection.findOne({ _id: id }))!.lastUsedAt.getTime(), 0)
    }

    { // A key that is stopped stops all of its own; a call under way is finished and charged.
      const id = await site.make('syn_stopped')
      const { key, id: accessId } = await site.access('syn_stopped')
      const held = site.call('/held', key).then((answer) => answer)
      await sleep(200)
      await site.panel('delete', `/access-keys/${accessId}`, 'syn_stopped').expect(200)
      site.release()
      assert.equal((await held).status, 200)
      await eventually(() => site.used(id), 1)
      await site.call('/ok', key).expect(401)

      const again = await site.access('syn_stopped')
      await site.model.collection.updateOne({ _id: id }, { $set: { active: false } })
      await site.call('/ok', 'syn_stopped').expect(401)
      await site.call('/ok', again.key).expect(401)
      await site.call('/usage', again.key).expect(401)
      await site.call('/api-key-stats', 'syn_stopped').expect(401)
      await site.panel('post', '/access-keys', 'syn_stopped', {}).expect(409)
      // Its holder still reads what it was, and can end what is left.
      await site.panel('get', '/key', 'syn_stopped').expect(200)
      await site.panel('delete', `/access-keys/${again.id}`, 'syn_stopped').expect(200)
    }

    { // A window that starts again does so for every key of the balance.
      const id = await site.make('syn_window', { requestCountMonth: 10, requestCountStart: new Date(Date.now() - 32 * 86_400_000) })
      const { key } = await site.access('syn_window')
      const { status } = await site.call('/ok', key)
      const main = await serve('window_plain', {})
      await main.make('syn_window', { requestCountMonth: 10, requestCountStart: new Date(Date.now() - 32 * 86_400_000) })
      assert.equal(status, (await main.call('/ok', 'syn_window')).status, 'as the main key would be answered')
      if (status === 200) await eventually(() => site.used(id), 1)
    }

    { // Keys that are sold, stored as a hash: they work, and nothing readable is kept.
      const hashed = await serve('hashed', { keyring: { ...keyring, mainKeys: 'hashed' } }, true)
      const MAIN = `syn_${'ab12'.repeat(16)}`
      const id = await hashed.make(storedKey(SECRET, MAIN), { keyShown: 'syn_…ab12' })
      await hashed.call('/ok', MAIN).expect(200)
      await eventually(() => hashed.used(id), 1)
      const made = await hashed.access(MAIN)
      await hashed.call('/ok', made.key).expect(200)
      await eventually(() => hashed.used(id), 2)
      const seen = await hashed.panel('get', '/key', MAIN).expect(200)
      assert.equal(seen.body.key.shown, 'syn_…ab12')
      const stats = await hashed.call('/api-key-stats', MAIN).expect(200)
      assert.equal(stats.body.key, 'syn_…ab12')
      assert.equal((await hashed.call('/echo', MAIN).expect(200)).body.apiKey.key, 'syn_…ab12')
      const renewed = await createRenewalFunction(hashed.connection as any, { keyring: { ...keyring, mainKeys: 'hashed' } })(MAIN, { additionalRequests: 5 })
      assert.equal(renewed?.maxMonthlyUsage, 15)

      // What a stolen database holds opens nothing.
      const stolen = [storedKey(SECRET, MAIN), storedKey(SECRET, made.key)]
      for (const key of stolen) {
        await hashed.call('/ok', key).expect(401)
        await hashed.call('/usage', key).expect(401)
        await hashed.call('/api-key-stats', key).expect((res) => assert.ok(res.status >= 400))
        await hashed.panel('get', '/key', key).expect(401)
        await hashed.panel('get', '/access-keys', key).expect(401)
      }
      // The pages would keep the typed key in a session.
      for (const path of ['', '/login', '/logout', '/css', '/usage.csv']) {
        const page = await request(hashed.app).get(`/dashboard${path}`)
        assert.ok(page.status === 401 || page.status === 404, `${path}: ${page.status}`)
      }
      await request(hashed.app).post('/dashboard/login').type('form').send({ apiKey: MAIN })
        .expect((res) => assert.ok(res.status === 401 || res.status === 404))

      const db = hashed.connection.connection.db!
      for (const { name } of await db.listCollections().toArray()) {
        const kept = JSON.stringify(await db.collection(name).find({}).toArray())
        assert.ok(!kept.includes(MAIN) && !kept.includes(made.key), `${name} keeps a readable key`)
      }
    }

    { // An application with a model of its own, whose key cannot be changed.
      const own = await serve('own_model', { keyring }, false, (connection) => {
        const schema = new connection.Schema({ key: { type: String, immutable: true } }, { strict: false })
        connection.model('ApiKey', schema)
      })
      const id = await own.make('syn_immutable')
      const { key } = await own.access('syn_immutable')
      const echo = await own.call('/echo', key).expect(200)
      assert.equal(echo.body.apiKey.key, 'syn_…able')
      await sleep(5)
      await own.call('/save', key).expect(200)
      assert.equal((await own.model.collection.findOne({ _id: id }))!.key, 'syn_immutable')
      assert.throws(() => createRenewalFunction(own.connection as any, { keyring: { ...keyring, secret: '' } }), /keyring.secret/)
    }

    { // Without the option nothing is there and nothing changes.
      const before = await serve('without', {})
      await before.make('syn_main', { active: false })
      await before.call('/ok', 'syn_main').expect(200)
      await before.panel('get', '/access-keys', 'syn_main').expect((res) => assert.notEqual(res.body.limit, 10))
      assert.equal((await before.call('/api-key-stats', 'syn_main')).body.key, 'syn_main')
      assert.equal((await before.call('/echo', 'syn_main')).body.apiKey.key, 'syn_main')
      await request(before.app).options('/dashboard/login').expect(401)
      const names = (await before.connection.connection.db!.listCollections().toArray()).map(({ name }) => name)
      assert.ok(!names.includes('access_keys'))
    }
    console.log(`keyring over HTTP: ok (mongoose ${mongoose.version})`)
  } finally {
    await Promise.all(open.map((connection) => connection.disconnect()))
    await mongo.stop()
  }
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
