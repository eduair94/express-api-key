/**
 * The policy of `chargeMode: 'reserve'`: what a call costs when it comes in
 * and what it cost when its answer ended. The database side is reservations.ts.
 */
import type { Request, Response } from 'express'
import { RESERVATION_HOLD_MS } from '../reservations'
import { ignoreRejection } from '../usageAccounting'

/**
 * When a call is charged.
 * - `finish` (default): one credit when its answer has finished.
 * - `reserve`: its cost is taken before it is served, only if the balance
 *   covers it, and what was not used goes back when the answer ends.
 */
export type ChargeMode = 'finish' | 'reserve'

export interface ChargeOptions {
  /**
   * Credits of this call: a whole number, 0 for a free one. The most it can be
   * charged. Express matches routes in any case and with a final slash: a price
   * read from `req.path` must do the same.
   */
  cost: (req: Request) => number
  /**
   * What an answer that is charged cost in the end, when it can be less than
   * `cost`. undefined, more than `cost` or no whole number: all of `cost`.
   */
  settle?: (req: Request, res: Response) => number | undefined
  /** Status of a call the balance does not cover (default 429, as in `finish` mode). */
  refusalStatus?: 402 | 429
  /**
   * How long an answer may take, in ms, before its credits go back in case its
   * process died (default 10 minutes). A slower answer is charged when it ends.
   */
  holdMs?: number
}

export interface ReserveConfig {
  refusal: { status: 402 | 429; error: string }
  holdMs: number
  /** null when the price could not be worked out: the call must not be served. */
  costOf: (req: Request) => number | null
  /** The final cost of an answer that is charged. */
  finalCost: (req: Request, res: Response, reserved: number) => number
}

const isCredits = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0

/** undefined in `finish` mode. Throws on options that cannot work, at start-up. */
export function configureCharge(
  mode: ChargeMode | undefined, charge: ChargeOptions | undefined, warn: (label: string) => void,
): ReserveConfig | undefined {
  if (mode !== undefined && mode !== 'finish' && mode !== 'reserve') throw new Error("chargeMode must be 'finish' or 'reserve'")
  if (mode !== 'reserve') {
    if (charge) throw new Error("charge needs chargeMode: 'reserve'")
    return undefined
  }
  const { cost, settle, refusalStatus = 429, holdMs = RESERVATION_HOLD_MS } = charge ?? { cost: () => 1 }
  if (typeof cost !== 'function' || (settle !== undefined && typeof settle !== 'function') ||
      (refusalStatus !== 402 && refusalStatus !== 429) || !Number.isSafeInteger(holdMs) || holdMs <= 0) {
    throw new Error('charge requires a cost function, an optional settle function, refusalStatus 402 or 429 and a positive holdMs')
  }
  return {
    refusal: { status: refusalStatus, error: refusalStatus === 402 ? 'Not enough credits' : 'Monthly quota exceeded' },
    holdMs,
    costOf(req) {
      try {
        const credits = cost(req)
        if (isCredits(credits)) return credits
        ignoreRejection(credits)
      } catch { /* no price */ }
      warn('call not served: its cost could not be worked out')
      return null
    },
    finalCost(req, res, reserved) {
      if (!settle) return reserved
      try {
        const credits = settle(req, res)
        if (isCredits(credits)) return Math.min(credits, reserved)
        if (credits === undefined) return reserved
        ignoreRejection(credits)
      } catch { /* a broken policy must not give calls away */ }
      warn('settle gave no whole number; the whole cost was charged')
      return reserved
    },
  }
}
