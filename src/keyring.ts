/**
 * More than one key for one balance, and keys that the database cannot give away.
 *
 * The document of a key is its balance. Its `key` field is what finds it: the
 * key itself (`mainKeys: 'plain'`, as always) or a keyed hash of it
 * (`'hashed'`). Access keys are always hashed, live in a collection of their
 * own and point to that document: they spend its balance and nothing else.
 */
import { createHmac, randomBytes } from 'node:crypto'
import type { Model, Mongoose } from 'mongoose'
import type { IApiKey } from './models/ApiKey'
import { shownKey } from './panelRequest'

export const MAX_ACCESS_KEYS = 10
const COLLECTION = 'access_keys'
const MAX_KEY_LENGTH = 200
const MAX_LABEL_LENGTH = 40
/** How often `lastUsedAt` is written for one access key. */
const TOUCH_EVERY_MS = 60_000
const DUPLICATE = 11000

export interface KeyringOptions {
  /** At least 32 characters. Whoever has it and the database can test keys, never read them. Changing it stops every hashed key. */
  secret: string
  /** What access keys begin with ("abca" gives "abca_…"). No main key may begin with it. */
  accessPrefix: string
  /**
   * How the keys that are sold are stored in `ApiKey.key`. `hashed`: as
   * `storedKey(secret, key)`, written by the application that creates them,
   * with `keyShown` for what may be shown. Default: `plain`.
   */
  mainKeys?: 'plain' | 'hashed'
}

const STORED = 'hk1_'

/** The form a hashed key has in the database. Sent as a key where `keyring` is on, it is an unknown one. */
export const storedKey = (secret: string, key: string): string =>
  `${STORED}${createHmac('sha256', secret).update(key).digest('hex')}`

export interface FoundKey {
  key: IApiKey
  /** Set when the caller used an access key of it. */
  accessId?: unknown
}

export interface AccessKeyView {
  id: string
  label: string
  /** "abca_…9f2c". */
  shown: string
  createdAt: string
  lastUsedAt: string | null
}

interface AccessKeyRecord {
  _id: unknown
  keyHash: string
  ownerId: unknown
  label: string
  shown: string
  createdAt: Date
  lastUsedAt?: Date
  revokedAt?: Date
  /** 0 to 9 while it is active. Unique per owner: that is the limit. */
  slot?: number
}

/** One line of plain text, or "" for anything else. */
const labelOf = (value: unknown): string =>
  typeof value === 'string'
    ? [...value.replace(/[\p{C}\p{Z}]+/gu, ' ').trim()].slice(0, MAX_LABEL_LENGTH).join('').trim()
    : ''

export class Keyring {
  readonly hashed: boolean
  private readonly secret: string
  private readonly prefix: string
  private indexes?: Promise<unknown>
  private touched = new Map<string, number>()

  constructor(private readonly mongoose: Mongoose, private readonly keys: Model<IApiKey>, options: KeyringOptions) {
    const { secret, accessPrefix, mainKeys = 'plain' } = options
    if (typeof secret !== 'string' || secret.length < 32) throw new Error('keyring.secret needs at least 32 characters')
    if (typeof accessPrefix !== 'string' || !/^[A-Za-z]{1,12}$/.test(accessPrefix)) {
      throw new Error('keyring.accessPrefix must be 1 to 12 letters')
    }
    if (mainKeys !== 'plain' && mainKeys !== 'hashed') throw new Error("keyring.mainKeys must be 'plain' or 'hashed'")
    this.secret = secret
    this.prefix = `${accessPrefix}_`
    this.hashed = mainKeys === 'hashed'
  }

  private get records() {
    return this.mongoose.connection.collection<any>(COLLECTION)
  }

  /** The key a caller sent, or null when it is unknown, revoked or stopped. */
  async find(sent: string): Promise<FoundKey | null> {
    if (typeof sent !== 'string' || !sent || sent.length > MAX_KEY_LENGTH || sent.startsWith(STORED)) return null
    if (sent.startsWith(this.prefix)) {
      const access: AccessKeyRecord | null = await this.records.findOne({
        keyHash: storedKey(this.secret, sent), revokedAt: { $exists: false },
      })
      const key = access && await this.keys.findOne({ _id: access.ownerId as any }).select('-usageAccounting')
      return key && key.get('active') !== false ? { key, accessId: access!._id } : null
    }
    const key = await this.keys.findOne({ key: this.hashed ? storedKey(this.secret, sent) : sent }).select('-usageAccounting')
    return key && { key }
  }

  async list(ownerId: unknown): Promise<AccessKeyView[]> {
    const records: AccessKeyRecord[] = await this.records
      .find({ ownerId, slot: { $exists: true } }).sort({ createdAt: 1 }).toArray()
    return records.map(({ _id, label, shown, createdAt, lastUsedAt }) => ({
      id: String(_id), label, shown, createdAt: createdAt.toISOString(), lastUsedAt: lastUsedAt?.toISOString() ?? null,
    }))
  }

  /** A new access key. `key` is given this once and stored nowhere. */
  async create(ownerId: unknown, label: unknown): Promise<(AccessKeyView & { key: string }) | 'full'> {
    await this.ensureIndexes()
    const key = `${this.prefix}${randomBytes(32).toString('hex')}`
    const record = {
      keyHash: storedKey(this.secret, key), ownerId, label: labelOf(label), shown: shownKey(key), createdAt: new Date(),
    }
    const taken = new Set((await this.records.find({ ownerId, slot: { $exists: true } }).toArray()).map(({ slot }: AccessKeyRecord) => slot))
    for (let slot = 0; slot < MAX_ACCESS_KEYS; slot++) {
      if (taken.has(slot)) continue
      try {
        const { insertedId } = await this.records.insertOne({ ...record, slot })
        return {
          id: String(insertedId), key, label: record.label, shown: record.shown,
          createdAt: record.createdAt.toISOString(), lastUsedAt: null,
        }
      } catch (error) {
        // Somebody took this place meanwhile: try the next one.
        if ((error as { code?: number }).code !== DUPLICATE) throw error
      }
    }
    return 'full'
  }

  /** False when this owner has no such active key. */
  async revoke(ownerId: unknown, id: string): Promise<boolean> {
    if (!/^[0-9a-f]{24}$/.test(id)) return false
    const { modifiedCount } = await this.records.updateOne(
      { _id: new this.mongoose.Types.ObjectId(id), ownerId, slot: { $exists: true } },
      { $set: { revokedAt: new Date() }, $unset: { slot: '' } },
    )
    return modifiedCount === 1
  }

  /** Note that an access key was used, at most once a minute. Never fails a call. */
  touch(accessId: unknown, now = new Date()): void {
    const id = String(accessId)
    if (now.getTime() - (this.touched.get(id) ?? 0) < TOUCH_EVERY_MS) return
    if (this.touched.size > 10_000) this.touched.clear()
    this.touched.set(id, now.getTime())
    void this.records.updateOne({ _id: accessId }, { $max: { lastUsedAt: now } }).catch(() => {})
  }

  /** The limit is a unique index, so it is there before the first key is. */
  private ensureIndexes(): Promise<unknown> {
    this.indexes ??= this.records.createIndexes([
      { key: { keyHash: 1 }, unique: true },
      { key: { ownerId: 1, slot: 1 }, unique: true, partialFilterExpression: { slot: { $exists: true } } },
    ]).catch((error: unknown) => {
      this.indexes = undefined
      throw error
    })
    return this.indexes!
  }
}
