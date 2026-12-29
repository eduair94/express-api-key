/**
 * Credits taken before a call is served, and what happens to them after.
 *
 * An open reservation is an entry of its key's own document. Taking the
 * credits and writing the entry is one atomic update, and so is removing the
 * entry and giving back what was not used: a process that dies between the two
 * leaves an entry with an expiry, never credits that nobody can account for.
 *
 * The entry says what happened to its credits, so closing it can be repeated:
 * open = still taken; `returned` = expired and given back, the answer may still
 * come; no entry = closed, nothing left to do.
 *
 * MongoDB 4.2+ expressions only, so every decision reads the current document.
 */
import { randomUUID } from 'node:crypto'
import type { Model, Mongoose, Types } from 'mongoose'

/** How long an answer may take before its credits go back by themselves. */
export const RESERVATION_HOLD_MS = 600_000
/** How long an expired entry waits, its credits returned, for an answer still on its way. */
const RETURNED_KEEP_MS = 86_400_000
const RETRY_DELAYS_MS = [1_000, 5_000, 30_000]

type KeyId = Types.ObjectId | unknown
type Expression = Record<string, unknown>

// As numbers: MongoDB sorts any text after any number, so a limit stored as
// text would never refuse. Text that is no number fails the write.
const asNumber = (input: string, onNull: number) => ({ $convert: { input, to: 'double', onNull } })
const USED = asNumber('$requestCountMonth', 0)
const OPEN = { $ifNull: ['$openReservations', []] }

const openWhere = (cond: Expression) => ({ $filter: { input: OPEN, as: 'open', cond } })
/** The field goes away with its last entry, so an idle key looks as it always did. */
const UNLESS_EMPTY = { $cond: [{ $eq: ['$$kept', []] }, '$$REMOVE', '$$kept'] }
/**
 * Credits go back only to the window they were taken from: after a monthly
 * reset or a renewal that starts over, the counter no longer holds them.
 */
const sameWindow = (reservation: string) => ({
  $eq: [{ $ifNull: [`${reservation}.windowStart`, null] }, { $ifNull: ['$requestCountStart', null] }],
})
const giveBack = (credits: unknown) => ({ $max: [0, { $subtract: [USED, credits] }] })

export type ReserveOutcome =
  | { id: string; remaining: number }
  | { refused: true; remaining: number }

/**
 * Take `cost` credits if the balance covers all of them. null when the key no
 * longer exists. A refusal says what is left.
 */
export async function reserveCredits(
  model: Model<any>,
  { keyId, cost, fallbackCap, holdMs }: {
    keyId: KeyId
    cost: number
    /** The limit of a key that has none of its own. */
    fallbackCap: number
    holdMs: number
  },
): Promise<ReserveOutcome | null> {
  const id = randomUUID()
  const cap = asNumber('$maxMonthlyUsage', fallbackCap)
  const take = () => model.findOneAndUpdate(
    { _id: keyId, $expr: { $lte: [{ $add: [USED, cost] }, cap] } },
    [{
      $set: {
        requestCountMonth: { $add: [USED, cost] },
        openReservations: {
          $concatArrays: [OPEN, [{ id, cost, windowStart: '$requestCountStart', expiresAt: { $add: ['$$NOW', holdMs] } }]],
        },
      },
    }],
    { returnDocument: 'after', updatePipeline: true, projection: { requestCountMonth: 1, maxMonthlyUsage: 1 } },
  )
  const left = (doc: any) => Math.max(0, (doc.maxMonthlyUsage ?? fallbackCap) - (doc.requestCountMonth ?? 0))

  let taken = await take()
  // The balance may be held by calls whose process died.
  if (!taken && await returnExpired(model, keyId)) taken = await take()
  if (taken) return { id, remaining: left(taken) }
  const current = await model.findOne({ _id: keyId }, { requestCountMonth: 1, maxMonthlyUsage: 1 })
  return current ? { refused: true, remaining: left(current) } : null
}

/**
 * Close a reservation at its final cost. Repeating it changes nothing. False
 * when it was not charged: the write failed (the entry then expires and its
 * credits go back) or nobody knows the reservation any more.
 */
export async function settleReservation(
  model: Model<any>,
  { keyId, id, credits, accounting, retryDelaysMs = RETRY_DELAYS_MS }: {
    keyId: KeyId
    id: string
    /** What the call cost in the end; never more than was reserved. */
    credits: number
    /** The new `usageAccounting` value, written in the same update. */
    accounting?: Expression
    retryDelaysMs?: readonly number[]
  },
): Promise<boolean> {
  const update = [{
    $set: {
      requestCountMonth: {
        $let: {
          vars: { mine: { $arrayElemAt: [openWhere({ $eq: ['$$open.id', id] }), 0] } },
          in: {
            $cond: [
              sameWindow('$$mine'),
              // What the counter still holds of it, less what it cost.
              giveBack({ $subtract: [{ $cond: ['$$mine.returned', 0, '$$mine.cost'] }, credits] }),
              USED,
            ],
          },
        },
      },
      openReservations: { $let: { vars: { kept: openWhere({ $ne: ['$$open.id', id] }) }, in: UNLESS_EMPTY } },
      ...(accounting ? { usageAccounting: accounting } : {}),
    },
  }]
  for (let attempt = 0; ; attempt++) {
    try {
      // Only while the entry is there: a write that arrives after its own
      // repeat finds nothing to charge.
      const result = await model.updateOne({ _id: keyId, 'openReservations.id': id }, update, { updatePipeline: true })
      // Gone on a repeat: an earlier write did arrive and lost its acknowledgement.
      if (result.acknowledged) return result.matchedCount === 1 || attempt > 0
    } catch { /* tried again below */ }
    if (attempt >= retryDelaysMs.length) return false
    await new Promise<void>((done) => { setTimeout(done, retryDelaysMs[attempt]).unref() })
  }
}

/**
 * Give back the credits of expired reservations, of one key or of all, and
 * forget the ones returned a day ago. Returns how many keys changed.
 */
export async function returnExpired(model: Model<any>, keyId?: KeyId): Promise<number> {
  // The filter only finds candidates; the update decides with the database's
  // clock, the one that wrote the expiry.
  // A reservation leaves the counter a number: one that is not was broken by
  // hand since, and would fail the update of every key after it.
  const filter: Record<string, unknown> = {
    'openReservations.expiresAt': { $lte: new Date() }, requestCountMonth: { $type: 'number' },
  }
  if (keyId !== undefined) filter._id = keyId
  const expired = { $lte: ['$$open.expiresAt', '$$NOW'] }
  const returned = { $eq: ['$$open.returned', true] }
  const result = await model.updateMany(
    filter,
    [{
      $set: {
        requestCountMonth: giveBack({
          $sum: {
            $map: {
              input: openWhere({ $and: [expired, { $not: [returned] }] }),
              as: 'gone',
              in: { $cond: [sameWindow('$$gone'), '$$gone.cost', 0] },
            },
          },
        }),
        openReservations: {
          $let: {
            vars: {
              kept: {
                $map: {
                  input: openWhere({ $not: [{ $and: [expired, returned] }] }),
                  as: 'open',
                  in: {
                    $cond: [
                      expired,
                      { $mergeObjects: ['$$open', { returned: true, expiresAt: { $add: ['$$NOW', RETURNED_KEEP_MS] } }] },
                      '$$open',
                    ],
                  },
                },
              },
            },
            in: UNLESS_EMPTY,
          },
        },
      },
    }],
    { updatePipeline: true },
  )
  return result.modifiedCount
}

/** Return expired reservations every `everyMs`. The timer never keeps the process alive. */
export function startReservationSweep(mongoose: Mongoose, model: Model<any>, everyMs: number): () => void {
  let indexReady = false
  let running = false
  const sweep = async () => {
    if (running || mongoose.connection.readyState !== 1) return
    running = true
    try {
      if (!indexReady) {
        await model.collection.createIndex({ 'openReservations.expiresAt': 1 }, { sparse: true })
        indexReady = true
      }
      await returnExpired(model)
    } catch {
      // Fixed label only: driver errors may carry connection details.
      console.warn('[express-api-key] expired reservations not returned; trying again later')
    } finally { running = false }
  }
  const timer = setInterval(() => { void sweep() }, everyMs)
  timer.unref()
  return () => clearInterval(timer)
}
