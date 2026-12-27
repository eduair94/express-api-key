/**
 * The dashboard for sites that do not run on Express or keep their keys in MongoDB: the same usage, purchases and
 * recharge sections, behind functions that take a web-standard `Request` and answer a `Response`. A site brings its brand
 * and an adapter to its own keys (`PanelStore`); nothing here knows where they are kept.
 *
 *   const panel = createKeyPanel({ brand, siteUrl, base: '/api/panel', ... })
 *   panel.page(request, 'es')   the page, at whatever address the site gives it
 *   panel.route(request)        everything under `base`
 */

import { createHash } from 'node:crypto'
import { RECEIPT_ID, renderPurchaseHistory, type PurchaseRow } from '../dashboard/purchaseHistory'
import { PANEL_LANGS, t, withLang, type PanelLang } from '../dashboard/i18n'
import { renderUsageSection } from '../dashboard/usageSection'
import { forecastUsage, parseUsageRange, summarizeUsage, usageCsv } from '../dashboard/usageSummary'
import type { UsageDay } from '../usageAnalytics'
import { Attempts } from './attempts'
import { PANEL_JS } from './client'
import { PANEL_CSS } from './css.generated'
import { keyPage, messagePage, signInPage, type Frame } from './page'
import { cookieOf, readSession, writeSession } from './session'
import { BRAND_STEPS, type KeyPanelOptions, type PanelBrand, type PanelKey, type TopUpProblem } from './types'

export { SqliteUsage, type SqliteDatabase } from './sqliteUsage'
export { PANEL_LANGS, type PanelLang } from '../dashboard/i18n'
export type { PurchaseRow } from '../dashboard/purchaseHistory'
export type { RecordedCall, UsageDay } from '../usageAnalytics'
export type {
  KeyPanelOptions,
  PanelBrand,
  PanelGateway,
  PanelKey,
  PanelPack,
  PanelRenewal,
  PanelStore,
  PanelTopUp,
  TopUpProblem,
} from './types'

const DAY_MS = 86_400_000
const REMEMBERED_MS = 30 * DAY_MS
const SESSION_MS = DAY_MS / 2
/** Nothing these forms send comes near it. */
const LONGEST_FORM = 4_000

/** For a site without a policy of its own: nothing but what this package serves. */
const POLICY =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"

const PRIVATE = { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex' }

/** The stylesheet with the brand's colour in it: `#2968c8` becomes `41 104 200`, which Tailwind can make transparent. */
function brandedCss({ scale }: PanelBrand): string {
  if (!scale) return PANEL_CSS
  const channels = BRAND_STEPS.map((step) => {
    const hex = scale[step]
    if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(`The brand colour ${step} is not #rrggbb: ${hex}`)
    return `--brand-${step}:${[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(' ')}`
  })
  return `${PANEL_CSS}:root{${channels.join(';')}}`
}

/** Empty for a `%` that is no code: it names no receipt. */
function readable(part: string): string {
  try {
    return decodeURIComponent(part)
  } catch {
    return ''
  }
}

export interface KeyPanel {
  /** The page: the sign-in, or the key of who is signed in. `nonce` is for a site whose policy asks for one. */
  page(request: Request, lang: PanelLang, nonce?: string): Promise<Response>
  /** Everything under `base`: the forms, the files and the downloads. */
  route(request: Request): Promise<Response>
}

export function createKeyPanel(options: KeyPanelOptions): KeyPanel {
  const { store, topUp, langs, base, secret } = options
  if (secret.length < 32) throw new Error('The secret of the panel needs at least 32 characters')
  const now = options.now ?? Date.now
  const cookieName = options.cookieName ?? 'key_panel'
  const origin = new URL(options.siteUrl).origin
  const secure = origin.startsWith('https:') ? '; Secure' : ''
  const css = brandedCss(options.brand)
  const version = createHash('sha256').update(css).update(PANEL_JS).digest('hex').slice(0, 12)
  const signIns = new Attempts(20, 15 * 60_000, now)
  const orders = new Attempts(20, 60 * 60_000, now)
  const mails = new Attempts(3, 60 * 60_000, now)

  const langOf = (value: unknown): PanelLang => PANEL_LANGS.find((one) => one === value && langs.includes(one)) ?? langs[0]
  const cookie = (value: string, seconds: number | null): string =>
    `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Lax${secure}${seconds === null ? '' : `; Max-Age=${seconds}`}`
  const html = (body: string, status = 200, headers: Record<string, string> = {}): Response =>
    new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', ...PRIVATE, ...headers } })
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...PRIVATE, ...headers } })
  const go = (to: string, headers: Record<string, string> = {}): Response =>
    new Response(null, { status: 303, headers: { location: to, ...PRIVATE, ...headers } })
  const pageAt = (lang: PanelLang, query = ''): string => `${options.pageUrl(lang)}${query}`

  async function signedIn(request: Request, lang: PanelLang): Promise<PanelKey | null> {
    const value = cookieOf(request, cookieName)
    const session = value ? readSession(secret, value, now()) : null
    const key = session && (await store.findById(session.id, lang))
    return key && key.stamp === session!.stamp ? key : null
  }

  /** Only our own pages may send a form here: the cookie alone would travel with a form of another site too. */
  const isOurs = (request: Request): boolean => {
    const from = request.headers.get('origin')
    return from ? from === origin : request.headers.get('sec-fetch-site') === 'same-origin'
  }

  async function readForm(request: Request): Promise<URLSearchParams | null> {
    if (Number(request.headers.get('content-length')) > LONGEST_FORM) return null
    const body = await request.text()
    return body.length > LONGEST_FORM ? null : new URLSearchParams(body)
  }

  async function usageOf(key: PanelKey) {
    const [days, accounting] = await Promise.all([store.usage(key), store.accounting?.(key) ?? null])
    return { days, accounting }
  }

  /** A section that cannot be read is left out: the balance and the button to recharge still show. */
  async function orNothing<T>(what: string, read: () => Promise<T> | T): Promise<T | null> {
    try {
      return await read()
    } catch (error) {
      console.error(`[key-panel] ${what} could not be read:`, (error as Error).message)
      return null
    }
  }

  const lastDayOf = (days: readonly UsageDay[], accounted: string | undefined): string | null =>
    [...days.map(({ day }) => day), ...(accounted ? [accounted] : [])].sort().at(-1) ?? null

  async function page(request: Request, lang: PanelLang, nonce?: string): Promise<Response> {
    const frame: Frame = { options, version, nonce }
    const headers: Record<string, string> = nonce ? {} : { 'content-security-policy': POLICY }
    const query = new URL(request.url).searchParams
    const key = await signedIn(request, lang)
    if (!key) {
      const problem = (['key', 'too_many'] as const).find((one) => one === query.get('problem')) ?? null
      return html(withLang(lang, () => signInPage(frame, problem)), 200, headers)
    }
    const at = now()
    const [read, purchases] = await Promise.all([
      orNothing('the usage', () => usageOf(key)),
      orNothing<readonly PurchaseRow[] | null>('the purchases', () => store.purchases?.(key, lang) ?? null),
    ])
    const path = pageAt(lang)
    const topUpLink = !key.revoked && topUp?.packs(key).length ? '#credits' : null
    const body = withLang(lang, () => {
      const usage =
        read &&
        renderUsageSection({
          summary: summarizeUsage({ ...read, range: parseUsageRange(query.get('days')), now: new Date(at) }),
          forecast: forecastUsage({
            ...read,
            now: new Date(at),
            remaining: Math.max(0, key.requests - key.used),
            endsAt: new Date(key.endsAt),
          }),
          dashboardPath: path,
          csvPath: `${base}/usage.csv`,
          renewLink: topUpLink,
          renewInPage: true,
          balanceCarriesOver: true,
          minIntervalSeconds: 1 / key.perSecond,
          inlineScript: false,
        })
      return keyPage(frame, {
        key,
        now: at,
        lastDay: read ? lastDayOf(read.days, read.accounting?.lastRecordedDay) : null,
        topUpLink,
        usage: usage || '',
        purchases: purchases ? renderPurchaseHistory([...purchases], base) : '',
      })
    })
    return html(body, 200, headers)
  }

  async function signIn(request: Request, form: URLSearchParams, lang: PanelLang): Promise<Response> {
    if (signIns.tooMany(options.visitor(request))) return go(pageAt(lang, '?problem=too_many'))
    const typed = (form.get('key') ?? '').trim()
    const key = typed && typed.length <= 200 ? await store.findKey(typed, lang) : null
    if (!key) return go(pageAt(lang, '?problem=key'))
    const remember = form.get('remember') === '1'
    const lasts = remember ? REMEMBERED_MS : SESSION_MS
    const value = writeSession(secret, { id: String(key.id), stamp: key.stamp, until: now() + lasts })
    return go(pageAt(lang), { 'set-cookie': cookie(value, remember ? lasts / 1000 : null) })
  }

  const topUpProblem = (problem: TopUpProblem): string =>
    ({
      pack: t('That pack is not for sale any more. Reload the page.'),
      too_many: t('Too many attempts. Wait an hour, or write to us.'),
      unopened: t('The payment page did not open. Nothing was charged. Try again, or pay the other way.'),
    })[problem]

  async function openTopUp(request: Request, key: PanelKey, form: URLSearchParams, lang: PanelLang): Promise<Response> {
    const refuse = (problem: TopUpProblem, status: number) =>
      json({ problem, message: withLang(lang, () => topUpProblem(problem)) }, status)
    const gateway = topUp?.gateways.find((one) => one === form.get('gateway'))
    const pack = key.revoked ? undefined : topUp?.packs(key).find(({ id }) => id === form.get('pack'))
    if (!topUp || !gateway || !pack) return refuse('pack', 422)
    if (orders.tooMany(String(key.id))) return refuse('too_many', 429)
    const opened = await topUp.open({ key, packId: pack.id, gateway, lang, request })
    // Not a 502: a proxy in front may replace the body of one with a page of its own.
    if ('problem' in opened) return refuse(opened.problem, opened.problem === 'too_many' ? 429 : 503)
    return json({ url: opened.url }, 200, opened.setCookie ? { 'set-cookie': opened.setCookie } : {})
  }

  async function mailLink(key: PanelKey, lang: PanelLang): Promise<Response> {
    const say = (sent: boolean, status: number, text: () => string) => json({ sent, message: withLang(lang, text) }, status)
    if (!options.mailManageLink || !key.renewal) return say(false, 404, () => t('This key has no subscription.'))
    if (mails.tooMany(String(key.id))) return say(false, 429, () => t('It was already sent. Look in the spam folder too, or write to us.'))
    return (await options.mailManageLink(key))
      ? say(true, 200, () => t('Sent. Look in the mailbox of who bought the key.'))
      : say(false, 503, () => t('The mail did not leave. Try again, or write to us.'))
  }

  const message = (lang: PanelLang, status: number, title: () => string, text: () => string): Response =>
    html(withLang(lang, () => messagePage({ options, version }, title(), text())), status, { 'content-security-policy': POLICY })

  async function download(request: Request, path: string, query: URLSearchParams): Promise<Response> {
    // The downloads are linked without a language; the page they come from says it.
    const lang = langOf(langs.find((one) => (request.headers.get('referer') ?? '').split('?')[0] === absolute(pageAt(one))))
    const key = await signedIn(request, lang)
    if (!key) return go(pageAt(lang))
    if (path === 'usage.csv') {
      const range = parseUsageRange(query.get('days'))
      const read = await orNothing('the usage', () => usageOf(key))
      if (!read) return message(lang, 503, () => t('The file could not be made'), () => t('Try again in a minute.'))
      const name = `usage-${range}-days-${new Date(now()).toISOString().slice(0, 10)}.csv`
      return new Response(usageCsv({ ...read, range, now: new Date(now()) }), {
        headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${name}"`, ...PRIVATE },
      })
    }
    const id = readable(path.slice('receipts/'.length))
    const pdf = RECEIPT_ID.test(id) ? await orNothing('a receipt', () => store.receipt?.(key, id, lang) ?? null) : null
    if (!pdf)
      return message(
        lang,
        503,
        () => t('The receipt could not be made'),
        () => t('Try again in a minute. If it still fails, write to us with the number of the purchase.'),
      )
    return new Response(pdf as unknown as BodyInit, {
      headers: { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="receipt-${id.replace(/[^\w.-]/g, '-')}.pdf"`, ...PRIVATE },
    })
  }
  const absolute = (path: string): string => new URL(path, origin).href

  const file = (body: string, type: string): Response =>
    new Response(body, { headers: { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'public, max-age=31536000, immutable' } })

  async function route(request: Request): Promise<Response> {
    const { pathname, searchParams } = new URL(request.url)
    const path = pathname.startsWith(`${base}/`) ? pathname.slice(base.length + 1) : ''
    if (request.method === 'GET' || request.method === 'HEAD') {
      if (path === 'panel.css') return file(css, 'text/css')
      if (path === 'panel.js') return file(PANEL_JS, 'text/javascript')
      if (path === 'usage.csv' || /^receipts\/[^/]+$/.test(path)) return download(request, path, searchParams)
      return json({}, 404)
    }
    if (request.method !== 'POST') return json({}, 405)
    if (!isOurs(request)) return json({}, 403)
    const form = await readForm(request)
    if (!form) return json({}, 413)
    const lang = langOf(form.get('lang'))
    if (path === 'login') return signIn(request, form, lang)
    if (path === 'logout') return go(pageAt(lang), { 'set-cookie': cookie('', 0) })
    if (path !== 'top-up' && path !== 'manage') return json({}, 404)
    const key = await signedIn(request, lang)
    if (!key) return json({ message: withLang(lang, () => t('You are signed out. Reload the page and sign in again.')) }, 401)
    return path === 'top-up' ? openTopUp(request, key, form, lang) : mailLink(key, lang)
  }

  return { page, route }
}
