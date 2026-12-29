/** Local isolated Mongo only. No production credentials, lookups or sockets. */
import assert from 'node:assert/strict'
import { MongoMemoryServer } from 'mongodb-memory-server'

const mongoose: typeof import('mongoose') = require(process.argv.includes('--mongoose8') ? 'mongoose8' : 'mongoose')
if (process.argv.includes('--mongoose8')) require.cache[require.resolve('mongoose')] = require.cache[require.resolve('mongoose8')]
const { ApiKeySchema } = require('./models/ApiKey') as typeof import('./models/ApiKey')
const { Keyring, storedKey } = require('./keyring') as typeof import('./keyring')

const SECRET = 'synthetic-secret-of-at-least-32-characters'

async function main() {
  const mongo = await MongoMemoryServer.create({
    binary: { version: process.env.TEST_MONGO_VERSION ?? '8.2.6' }, instance: { ip: '127.0.0.1' },
  })
  const connection = new mongoose.Mongoose()
  try {
    await connection.connect(mongo.getUri(), { dbName: 'keyring_test' })
    const model = connection.model('ApiKey', ApiKeySchema as any) as any
    await model.init()
    const records = connection.connection.collection('access_keys')
    const plain = new Keyring(connection as any, model, { secret: SECRET, accessPrefix: 'syna' })
    const hashed = new Keyring(connection as any, model, { secret: SECRET, accessPrefix: 'syna', mainKeys: 'hashed' })
    const own = async (key: string, extra = {}) => (await model.collection.insertOne({ key, role: 'r', ...extra })).insertedId

    { // Options that cannot be safe stop the service at start-up.
      const make = (extra: object) => () => new Keyring(connection as any, model, { secret: SECRET, accessPrefix: 'syna', ...extra } as any)
      for (const bad of [{ secret: 'short' }, { secret: undefined }, { accessPrefix: '' }, { accessPrefix: 'a_b' }, { accessPrefix: 'hk1' }, { accessPrefix: undefined }, { accessPrefix: null }, { mainKeys: 'x' }]) {
        assert.throws(make(bad), /keyring/)
      }
    }

    { // What is stored finds nothing when it is sent.
      const id = await own(storedKey(SECRET, 'syn_main'))
      assert.equal(String((await hashed.find('syn_main'))!.key._id), String(id))
      assert.equal(await hashed.find(storedKey(SECRET, 'syn_main')), null)
      assert.equal(await plain.find(storedKey(SECRET, 'syn_main')), null, 'nor in a process that keeps readable keys')
      // Written by the application that creates the keys, with the same formula: a change here loses them all.
      assert.equal(storedKey(SECRET, 'syn_main'), 'hk1_c65002f3b4faa0cd1178e7d2dd4bac528fe536c61f15cf055e72c74eaf72d864')
      assert.notEqual(storedKey(SECRET, 'syn_main'), storedKey(`${SECRET}x`, 'syn_main'))
      const plainId = await own('syn_plain')
      assert.equal(String((await plain.find('syn_plain'))!.key._id), String(plainId))
      assert.equal(await hashed.find('syn_plain'), null)
      for (const odd of ['', 'x'.repeat(201), { $ne: null } as any, undefined as any]) assert.equal(await plain.find(odd), null)
    }

    { // An access key finds its owner, is shown once and stored as a hash.
      const ownerId = await own('syn_owner')
      const made = await plain.create(ownerId, '  Claude \n en el <b>celular</b> ')
      assert(made !== 'full')
      assert.match(made.key, /^syna_[0-9a-f]{64}$/)
      const found = (await plain.find(made.key))!
      assert.deepEqual([String(found.key._id), String(found.accessId)], [String(ownerId), made.id])
      const stored = JSON.stringify(await records.findOne({ ownerId }))
      assert.equal(stored.includes(made.key.slice(5, 60)), false)
      assert.equal(await plain.find(storedKey(SECRET, made.key)), null)
      assert.deepEqual(await plain.list(ownerId), [
        { id: made.id, label: 'Claude en el <b>celular</b>', shown: `syna_…${made.key.slice(-4)}`, createdAt: made.createdAt, lastUsedAt: null },
      ])
      plain.touch(found.accessId)
      plain.touch(found.accessId)
      while (!(await plain.list(ownerId))[0].lastUsedAt) await new Promise((done) => setTimeout(done, 5))

      // Nobody else sees it or stops it.
      const stranger = await own('syn_stranger')
      assert.deepEqual(await plain.list(stranger), [])
      assert.equal(await plain.revoke(stranger, made.id), false)
      assert.equal(await plain.revoke(ownerId, 'nonsense'), false)
      assert(await plain.find(made.key))
      assert.equal(await plain.revoke(ownerId, made.id), true)
      assert.equal(await plain.find(made.key), null)
      assert.equal(await plain.revoke(ownerId, made.id), false)
      assert.deepEqual(await plain.list(ownerId), [])
    }

    { // Ten, however many ask at the same moment; stopping one makes room.
      const ownerId = await own('syn_many')
      const made = await Promise.all(Array.from({ length: 30 }, (_, i) => hashed.create(ownerId, `key ${i}`)))
      const kept = made.flatMap((one) => (one === 'full' ? [] : [one]))
      assert.equal(kept.length, 10)
      assert.equal((await hashed.list(ownerId)).length, 10)
      assert.equal(await hashed.create(ownerId, 'one more'), 'full')
      await hashed.revoke(ownerId, kept[4].id)
      assert.notEqual(await hashed.create(ownerId, 'one more'), 'full')
      assert.equal(await hashed.create(ownerId, 'one more'), 'full')
    }

    { // The access keys of a stopped or deleted key stop with it.
      const ownerId = await own('syn_stopped')
      const made = await plain.create(ownerId, '')
      assert(made !== 'full')
      await model.collection.updateOne({ _id: ownerId }, { $set: { active: false } })
      assert.equal(await plain.find(made.key), null)
      await model.collection.deleteOne({ _id: ownerId })
      assert.equal(await plain.find(made.key), null)
    }

    { // Labels are one short line of text.
      const ownerId = await own('syn_labels')
      const labels = []
      for (const label of [undefined, { $gt: '' }, 'x'.repeat(500), '🍕'.repeat(60), 'a\u0000\u202eb']) {
        const made = await plain.create(ownerId, label)
        labels.push(made === 'full' ? made : made.label)
      }
      assert.deepEqual(labels, ['', '', 'x'.repeat(40), '🍕'.repeat(40), 'a b'])
    }
    console.log(`keyring: lookup, stolen hash, limit, owner and label cases passed (Mongoose ${mongoose.version})`)
  } finally { await connection.disconnect(); await mongo.stop() }
}
main().catch((error) => { console.error(error); process.exitCode = 1 })
