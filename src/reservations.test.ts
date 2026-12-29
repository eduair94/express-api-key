/** Local isolated Mongo only. No production credentials, lookups or sockets. */
import assert from 'node:assert/strict'
import { MongoMemoryServer } from 'mongodb-memory-server'

const mongoose: typeof import('mongoose') = require(process.argv.includes('--mongoose8') ? 'mongoose8' : 'mongoose')
if (process.argv.includes('--mongoose8')) require.cache[require.resolve('mongoose')] = require.cache[require.resolve('mongoose8')]
const { ApiKeySchema } = require('./models/ApiKey') as typeof import('./models/ApiKey')
const { reserveCredits, returnExpired, settleReservation } = require('./reservations') as typeof import('./reservations')

const HOLD_MS = 600_000
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

async function main() {
  const mongo = await MongoMemoryServer.create({ binary: { version: process.env.TEST_MONGO_VERSION ?? '8.2.6' }, instance: { ip: '127.0.0.1' } })
  const connection = new mongoose.Mongoose()
  try {
    await connection.connect(mongo.getUri(), { dbName: 'reservations_test' })
    const model = connection.model('ApiKey', ApiKeySchema as any) as any
    await model.init()

    let serial = 0
    /** A fresh key with this many credits left of its cap. */
    const keyWith = async (balance: number, fields: Record<string, unknown> = {}) => {
      const doc = await model.create({
        key: `synthetic-${++serial}`, role: 'synthetic', maxMonthlyUsage: 1000, requestCountMonth: 1000 - balance,
        requestCountStart: new Date(), expiresAt: new Date(Date.now() + 86_400_000), ...fields,
      })
      return doc._id
    }
    const stored = (keyId: unknown) => model.collection.findOne({ _id: keyId })
    /** Reservations still holding credits. */
    const open = async (keyId: unknown) => ((await stored(keyId)).openReservations ?? []).filter((r: any) => !r.returned).map((r: any) => r.id)
    const used = async (keyId: unknown) => (await stored(keyId)).requestCountMonth
    const reserve = (keyId: unknown, cost: number, holdMs = HOLD_MS) =>
      reserveCredits(model, { keyId, cost, fallbackCap: 10_000, holdMs })
    const take = async (keyId: unknown, cost: number, holdMs = HOLD_MS) => {
      const taken = await reserve(keyId, cost, holdMs)
      assert(taken && 'id' in taken, 'the balance covers it')
      return taken
    }

    { // The balance is the limit, however many ask at the same moment.
      const keyId = await keyWith(10)
      const answers = await Promise.all(Array.from({ length: 200 }, () => reserve(keyId, 1)))
      const ids = answers.flatMap((a) => (a && 'id' in a ? [a.id] : []))
      assert.equal(ids.length, 10)
      assert.equal(new Set(ids).size, 10)
      assert.equal(await used(keyId), 1000)
      assert.deepEqual(answers.flatMap((a) => (a && 'id' in a ? [a.remaining] : [])).sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
      assert(answers.every((a) => a && ('id' in a || a.remaining >= 0)))
    }

    { // A cost larger than what is left is refused whole, and says what is left.
      const keyId = await keyWith(10)
      assert.equal((await take(keyId, 7)).remaining, 3)
      assert.deepEqual(await reserve(keyId, 7), { refused: true, remaining: 3 })
      assert.equal(await used(keyId), 997)
      assert.equal((await take(keyId, 3)).remaining, 0)
    }

    { // Settling gives back the difference, all of it, or nothing.
      const keyId = await keyWith(100)
      for (const [credits, after] of [[4, 904], [0, 904], [10, 914]]) {
        const { id } = await take(keyId, 10)
        assert.equal(await settleReservation(model, { keyId, id, credits }), true)
        assert.equal(await used(keyId), after)
      }
      assert.equal('openReservations' in (await stored(keyId)), false, 'nothing open leaves nothing behind')
    }

    { // Settling one reservation leaves the others open.
      const keyId = await keyWith(100)
      const [first, second] = [await take(keyId, 5), await take(keyId, 6)]
      await settleReservation(model, { keyId, id: first.id, credits: 0 })
      assert.deepEqual((await stored(keyId)).openReservations.map((r: any) => r.id), [second.id])
      assert.equal(await used(keyId), 906)
    }

    { // A refund of the window that ended never credits the new one.
      const keyId = await keyWith(100)
      const { id } = await take(keyId, 10)
      await model.collection.updateOne({ _id: keyId }, { $set: { requestCountStart: new Date(Date.now() + 5), requestCountMonth: 3 } })
      await settleReservation(model, { keyId, id, credits: 0 })
      assert.equal(await used(keyId), 3)
      const late = await take(keyId, 10, 1)
      await model.collection.updateOne({ _id: keyId }, { $set: { requestCountStart: new Date(Date.now() + 50), requestCountMonth: 2 } })
      await sleep(20)
      assert(late.id && await returnExpired(model, keyId) === 1)
      assert.equal(await used(keyId), 2)
    }

    { // A counter set to zero by hand never goes below zero.
      const keyId = await keyWith(100)
      const { id } = await take(keyId, 10)
      await model.collection.updateOne({ _id: keyId }, { $set: { requestCountMonth: 0 } })
      await settleReservation(model, { keyId, id, credits: 0 })
      assert.equal(await used(keyId), 0)
    }

    { // What a dead process left open comes back once, whoever asks.
      const keyId = await keyWith(100)
      await take(keyId, 10, 1)
      const alive = await take(keyId, 5)
      await sleep(20)
      const changed = await Promise.all(Array.from({ length: 20 }, () => returnExpired(model)))
      assert.equal(changed.reduce((sum, n) => sum + n, 0), 1)
      assert.equal(await used(keyId), 905)
      assert.deepEqual(await open(keyId), [alive.id])
      // The mark that it was returned goes away in time, without a second refund.
      await model.collection.updateOne({ _id: keyId }, { $set: { 'openReservations.0.expiresAt': new Date(0) } })
      assert.equal(await returnExpired(model, keyId), 1)
      assert.deepEqual((await stored(keyId)).openReservations.map((r: any) => r.id), [alive.id])
      assert.equal(await used(keyId), 905)
    }

    { // A key held only by what a dead process left is not refused.
      const keyId = await keyWith(10)
      await take(keyId, 10, 1)
      await sleep(20)
      assert.equal((await take(keyId, 10)).remaining, 0)
    }

    { // An answer slower than its reservation is charged all the same, once.
      const keyId = await keyWith(100)
      const { id } = await take(keyId, 10, 1)
      await sleep(20)
      await returnExpired(model, keyId)
      assert.equal(await used(keyId), 900)
      assert.equal(await settleReservation(model, { keyId, id, credits: 10 }), true)
      assert.equal(await used(keyId), 910)
      assert.equal('openReservations' in (await stored(keyId)), false)
    }

    { // The same when the first write that settles never arrives.
      const keyId = await keyWith(100)
      const { id } = await take(keyId, 10, 1)
      await sleep(20)
      await returnExpired(model, keyId)
      const original = model.updateOne
      let calls = 0
      model.updateOne = async (...args: unknown[]) => {
        if (++calls === 1) throw new Error('synthetic network failure')
        return original.apply(model, args)
      }
      try {
        assert.equal(await settleReservation(model, { keyId, id, credits: 10, retryDelaysMs: [1] }), true)
      } finally { model.updateOne = original }
      assert.equal(await used(keyId), 910)
    }

    { // A first write that the server runs after its repeat changes nothing.
      const keyId = await keyWith(100)
      const { id } = await take(keyId, 10)
      const original = model.updateOne
      let delayed: (() => Promise<unknown>) | undefined
      model.updateOne = async (...args: unknown[]) => {
        if (!delayed) {
          delayed = () => original.apply(model, args)
          throw new Error('synthetic client timeout')
        }
        return original.apply(model, args)
      }
      try {
        await settleReservation(model, { keyId, id, credits: 10, retryDelaysMs: [1] })
      } finally { model.updateOne = original }
      await delayed!()
      assert.equal(await used(keyId), 910)
    }

    { // An answer that outlives its window is not charged to the next one.
      const keyId = await keyWith(100)
      const { id } = await take(keyId, 10, 1)
      await sleep(20)
      await model.collection.updateOne({ _id: keyId }, { $set: { requestCountStart: new Date(Date.now() + 5), requestCountMonth: 0 } })
      await returnExpired(model, keyId)
      await settleReservation(model, { keyId, id, credits: 10 })
      assert.equal(await used(keyId), 0)
    }

    { // A reservation nobody knows is not charged, and the caller is told.
      const keyId = await keyWith(100)
      assert.equal(await settleReservation(model, { keyId, id: 'unknown', credits: 10, retryDelaysMs: [] }), false)
      assert.equal(await used(keyId), 900)
    }

    { // One counter broken by hand does not stop the return of the others.
      const [broken, healthy] = [await keyWith(100), await keyWith(100)]
      await take(broken, 10, 1)
      await take(healthy, 10, 1)
      await model.collection.updateOne({ _id: broken }, { $set: { requestCountMonth: 'abc' } })
      await sleep(20)
      await returnExpired(model)
      assert.equal(await used(healthy), 900)
      await model.collection.deleteOne({ _id: broken })
    }

    { // Numbers stored as text by hand still limit the key.
      const keyId = await keyWith(0)
      await model.collection.updateOne({ _id: keyId }, { $set: { maxMonthlyUsage: '901', requestCountMonth: '900' } })
      assert.equal((await take(keyId, 1)).remaining, 0)
      assert.deepEqual(await reserve(keyId, 1), { refused: true, remaining: 0 })
    }

    { // The write that settles fails: repeated, and never applied twice.
      for (const applied of [true, false]) {
        const keyId = await keyWith(100)
        const { id } = await take(keyId, 10)
        const original = model.updateOne
        let calls = 0
        model.updateOne = async (...args: unknown[]) => {
          calls++
          if (calls > 1) return original.apply(model, args)
          if (applied) await original.apply(model, args)
          throw new Error('synthetic lost acknowledgement')
        }
        try {
          await settleReservation(model, { keyId, id, credits: 4, retryDelaysMs: [1, 1] })
        } finally { model.updateOne = original }
        assert.equal(calls, 2)
        assert.equal(await used(keyId), 904)
      }
    }

    { // The key's own cap wins over its role's; a key without one uses the role's.
      const keyId = await keyWith(0, { maxMonthlyUsage: null, requestCountMonth: 0 })
      assert.equal((await take(keyId, 1)).remaining, 9_999)
      const missing = new connection.Types.ObjectId()
      assert.equal(await reserve(missing, 1), null)
    }

    { // Open reservations are internal: they never travel with a key.
      const keyId = await keyWith(100)
      await take(keyId, 1)
      const doc = await model.findById(keyId)
      assert.equal(JSON.stringify(doc).includes('openReservations'), false)
      const selected = await model.findById(keyId).select('+openReservations')
      assert.equal(JSON.stringify(selected).includes('openReservations'), false)
    }

    console.log(`reservations: simultaneous, partial, reset, expired, late and repeated cases passed (Mongoose ${mongoose.version})`)
  } finally { await connection.disconnect(); await mongo.stop() }
}
main().catch((error) => { console.error(error); process.exitCode = 1 })
