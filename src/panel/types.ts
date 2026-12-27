import type { PurchaseRow } from '../dashboard/purchaseHistory'
import type { PanelLang } from '../dashboard/i18n'
import type { UsageAccountingRecord } from '../usageAccounting'
import type { UsageDay } from '../usageAnalytics'

type Maybe<T> = T | Promise<T>

/** A subscription that recharges the key by itself. */
export interface PanelRenewal {
  /** on: it will be charged again. paused: the last tries failed. stopped: it will not. */
  state: 'on' | 'paused' | 'stopped'
  usd: number
  requests: number
  everyDays: number
  /** In milliseconds. */
  nextPaymentAt: number | null
}

/** One key as its holder sees it. Never the key itself: a site that stores fingerprints does not have it. */
export interface PanelKey {
  id: string | number
  /**
   * Changes when the key is replaced, so whoever was signed in with the old one is not any more. Never shown; the
   * beginning of the key's fingerprint is good for it.
   */
  stamp: string
  /** What may be shown of the key, e.g. "pc_…faV5". */
  shown: string
  /** The name of the plan, in the reader's language. */
  plan: string
  requests: number
  used: number
  perSecond: number
  issuedAt: number
  endsAt: number
  revoked: boolean
  renewal?: PanelRenewal | null
}

export interface PanelStore {
  /** The key somebody typed, or null. */
  findKey(key: string, lang: PanelLang): Maybe<PanelKey | null>
  findById(id: string, lang: PanelLang): Maybe<PanelKey | null>
  /** What was called per day, see `SqliteUsage.read`. */
  usage(key: PanelKey): Maybe<readonly UsageDay[]>
  /** What was charged per day, when that is also recorded elsewhere or for longer. */
  accounting?(key: PanelKey): Maybe<Partial<UsageAccountingRecord> | null>
  purchases?(key: PanelKey, lang: PanelLang): Maybe<readonly PurchaseRow[]>
  /** The PDF of one of these purchases; null when it is not of this key or cannot be made now. */
  receipt?(key: PanelKey, invoiceId: string, lang: PanelLang): Maybe<Uint8Array | null>
}

export interface PanelPack {
  id: string
  name: string
  requests: number
  usd: number
  perSecond: number
  /** Days the key works from the day it is paid. */
  days: number
}

export type PanelGateway = 'paypal' | 'crypto'

export type TopUpProblem = 'pack' | 'too_many' | 'unopened'

export interface PanelTopUp {
  /** What can be added to this key; none for one that cannot be recharged. */
  packs(key: PanelKey): readonly PanelPack[]
  gateways: readonly PanelGateway[]
  /** Opens the payment. The buyer goes to `url`; nothing is added until the payment is confirmed. */
  open(order: {
    key: PanelKey
    packId: string
    gateway: PanelGateway
    lang: PanelLang
    request: Request
  }): Promise<{ url: string; setCookie?: string } | { problem: TopUpProblem }>
}

export interface PanelBrand {
  name: string
  /** Inline SVG or an <img>, trusted. */
  logo?: string
  homeUrl(lang: PanelLang): string
  docsUrl(lang: PanelLang): string
  /** Where a key is bought by who has none. */
  plansUrl(lang: PanelLang): string
  supportEmail: string
  /** The brand's colour from light (50) to dark (900), as #rrggbb. Buttons are 600 with white text on them. */
  scale?: Readonly<Record<BrandStep, string>>
  /** auto follows the reader's system; light starts light. The reader can change it either way. */
  colorScheme?: 'auto' | 'light'
  /** What its keys look like, for the empty field: "pc_…". */
  keyExample?: string
}

export const BRAND_STEPS = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900'] as const
export type BrandStep = (typeof BRAND_STEPS)[number]

export interface KeyPanelOptions {
  brand: PanelBrand
  /** The public origin, https://example.com. Forms sent from anywhere else are refused. */
  siteUrl: string
  /** Where `route` is mounted, e.g. "/api/panel". The page itself can be at any address. */
  base: string
  /** The address of the page in a language. */
  pageUrl(lang: PanelLang): string
  /** The languages the page has. The first is the one for who did not say. */
  langs: readonly [PanelLang, ...PanelLang[]]
  /** Signs the sessions. At least 32 characters, and the same after a restart. */
  secret: string
  /** Default "key_panel". */
  cookieName?: string
  store: PanelStore
  topUp?: PanelTopUp
  /**
   * Mails the link that manages the subscription to the address that bought it. A key travels in code and in logs, so
   * holding one is not enough to stop a subscription.
   */
  mailManageLink?(key: PanelKey): Promise<boolean>
  /** Whom the limit of sign-in attempts counts: the visitor's address as the site knows it. */
  visitor(request: Request): string
  now?(): number
}
