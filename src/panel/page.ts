/**
 * The pages of the panel: the sign-in and the key. No IO: `index.ts` reads
 * everything, this draws it, with the sections the dashboard also has.
 */

import { CARD_CLASS, escapeHtml, formatCount, formatMoney, formatShare, formatUtcDate } from '../dashboard/html'
import { lang, t } from '../dashboard/i18n'
import { renderKeyAlert, type KeyProblem } from '../dashboard/keyAlert'
import type { KeyPanelOptions, PanelGateway, PanelKey, PanelPack, PanelRenewal } from './types'

const DAY_MS = 86_400_000
const MUTED = 'text-slate-500 dark:text-slate-400'
const BUTTON =
  'inline-flex items-center justify-center gap-2 min-h-11 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition-colors focus-ring disabled:opacity-60 disabled:cursor-wait'
const BUTTON_PLAIN =
  'inline-flex items-center justify-center gap-2 min-h-11 px-4 py-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors focus-ring disabled:opacity-60 disabled:cursor-wait'
const LINK = 'font-medium text-indigo-700 dark:text-indigo-300 underline underline-offset-2 focus-ring rounded'

export interface Frame {
  options: KeyPanelOptions
  /** Of the scripts and the stylesheet, so a new version is never read from a cache. */
  version: string
  /** What the site's Content-Security-Policy asks scripts to carry. */
  nonce?: string
}

const asset = ({ options, version }: Frame, file: string): string => escapeHtml(`${options.base}/${file}?v=${version}`)

function layout(frame: Frame, title: string, actions: string, body: string): string {
  const { brand } = frame.options
  const nonce = frame.nonce ? ` nonce="${escapeHtml(frame.nonce)}"` : ''
  return `<!DOCTYPE html>
<html lang="${lang()}" data-theme="light" data-scheme="${brand.colorScheme ?? 'auto'}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>${escapeHtml(title)} · ${escapeHtml(brand.name)}</title>
  <link rel="icon" href="/favicon.ico">
  <link rel="stylesheet" href="${asset(frame, 'panel.css')}">
  <script src="${asset(frame, 'panel.js')}"${nonce}></script>
</head>
<body class="bg-slate-100 dark:bg-slate-900 text-slate-800 dark:text-slate-100 min-h-screen antialiased">
  <div class="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
    <header class="flex flex-wrap items-center justify-between gap-4 mb-8">
      <a href="${escapeHtml(brand.homeUrl(lang()))}" class="inline-flex items-center gap-2.5 min-h-11 text-xl font-bold focus-ring rounded">${brand.logo ?? ''}<span>${escapeHtml(brand.name)}</span></a>
      <div class="flex flex-wrap items-center gap-3">
        ${actions}
        <a href="${escapeHtml(brand.docsUrl(lang()))}" class="${BUTTON_PLAIN}">${t('API docs')}</a>
        <button type="button" data-theme-toggle class="${BUTTON_PLAIN}" aria-label="${t('Switch between light and dark')}" title="${t('Switch between light and dark')}">
          <svg xmlns="http://www.w3.org/2000/svg" class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M12 3v2.25m6.364.386l-1.591 1.591M21 12h-2.25m-.386 6.364l-1.591-1.591M12 18.75V21m-4.773-4.227l-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0z" /></svg>
        </button>
      </div>
    </header>
    <main>${body}</main>
    <footer class="py-6 text-sm ${MUTED}">
      ${t('Something wrong, or a question? Write to')} <a href="mailto:${escapeHtml(brand.supportEmail)}" class="${LINK}">${escapeHtml(brand.supportEmail)}</a>
    </footer>
  </div>
</body>
</html>`
}

export type SignInProblem = 'key' | 'too_many'

export function signInPage(frame: Frame, problem: SignInProblem | null): string {
  const { brand, base } = frame.options
  const text =
    problem === 'key'
      ? t('That key does not exist, or it was replaced. Check that you copied all of it.')
      : problem === 'too_many'
        ? t('Too many attempts. Wait 15 minutes and try again.')
        : ''
  const body = `
    <div class="max-w-md mx-auto">
      <div class="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-6 sm:p-8">
        <h1 class="text-2xl font-bold">${t('Your key')}</h1>
        <p class="${MUTED} mt-2">${t('See what it has left and what it was used for, add requests and download your receipts.')}</p>
        ${text ? `<p role="alert" class="mt-6 p-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl text-sm text-red-700 dark:text-red-300">${text}</p>` : ''}
        <form method="post" action="${escapeHtml(base)}/login" class="mt-6 space-y-5">
          <input type="hidden" name="lang" value="${lang()}">
          <div>
            <label for="key" class="block text-sm font-medium mb-2">${t('API key')}</label>
            <input id="key" name="key" type="password" required maxlength="200" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="${escapeHtml(brand.keyExample ?? '')}"
              class="w-full min-h-11 px-4 py-3 bg-slate-50 dark:bg-slate-700/50 border border-slate-400 dark:border-slate-500 rounded-xl font-mono-key focus-ring">
            <label class="mt-2 inline-flex items-center gap-2 min-h-11 text-sm"><input type="checkbox" data-show-key class="w-4 h-4"> ${t('Show the key')}</label>
          </div>
          <label class="flex items-center gap-2 min-h-11 text-sm"><input type="checkbox" name="remember" value="1" class="w-4 h-4"> ${t('Keep me signed in for 30 days')}</label>
          <button type="submit" class="${BUTTON} w-full">${t('Open the panel')}</button>
        </form>
        <p class="mt-6 pt-6 border-t border-slate-200 dark:border-slate-700 text-sm ${MUTED}">${t('It is in the mail you got when you bought it. We only store its fingerprint, so we cannot show it to you again.')} <a href="${escapeHtml(brand.plansUrl(lang()))}" class="${LINK}">${t('No key yet? See the plans')}</a></p>
      </div>
    </div>`
  return layout(frame, t('Your key'), '', body)
}

export const problemOf = (key: PanelKey, now: number): KeyProblem | null =>
  key.revoked ? 'revoked' : key.endsAt <= now ? 'expired' : key.used >= key.requests ? 'spent' : null

const BADGE = {
  good: 'bg-emerald-100 text-emerald-800',
  near: 'bg-amber-100 text-amber-800',
  bad: 'bg-red-100 text-red-800',
} as const

function keyCard(key: PanelKey, problem: KeyProblem | null, now: number): string {
  const soon = key.endsAt - now < 7 * DAY_MS
  const [tone, text] =
    problem === 'revoked'
      ? (['bad', t('Revoked')] as const)
      : problem === 'expired'
        ? (['bad', t('Ended')] as const)
        : problem === 'spent'
          ? (['bad', t('Used up')] as const)
          : soon
            ? (['near', t('Ends soon')] as const)
            : (['good', t('Working')] as const)
  return `
    <section class="gradient-primary rounded-2xl p-6 sm:p-8 text-white mb-6">
      <div class="flex flex-wrap items-center justify-between gap-4">
        <div class="min-w-0">
          <h1 class="text-sm font-medium">${t('Your key')}</h1>
          <p class="text-2xl sm:text-3xl font-bold mt-1">${escapeHtml(key.plan)}</p>
        </div>
        <span class="px-3 py-1 rounded-full text-sm font-semibold ${BADGE[tone]}">${text}</span>
      </div>
      <p class="mt-5 font-mono-key break-all">${escapeHtml(key.shown)}</p>
    </section>`
}

function stat(label: string, value: string, note: string, extra = ''): string {
  return `<div class="bg-white dark:bg-slate-800 rounded-xl p-6 border border-slate-200 dark:border-slate-700 min-w-0">
        <p class="text-sm ${MUTED} font-medium">${label}</p>
        <p class="text-3xl font-bold mt-1 tabular-nums">${value}</p>
        ${note ? `<p class="text-sm ${MUTED} mt-1">${note}</p>` : ''}
        ${extra}
      </div>`
}

function stats(key: PanelKey, lastDay: string | null, now: number): string {
  const left = Math.max(0, key.requests - key.used)
  const share = key.requests ? Math.min(100, (key.used / key.requests) * 100) : 100
  const bar = share >= 90 ? 'progress-gradient-danger' : share >= 70 ? 'progress-gradient-warning' : 'progress-gradient'
  const days = Math.ceil((key.endsAt - now) / DAY_MS)
  return `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
      ${stat(
        t('Requests left'),
        formatCount(left),
        t('of {total}, {share} used', { total: formatCount(key.requests), share: formatShare(key.used, key.requests) }),
        `<div class="mt-4 h-2 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden" aria-hidden="true"><div class="h-full rounded-full ${bar}" style="width:${share.toFixed(1)}%"></div></div>`,
      )}
      ${stat(
        t('Works until'),
        days > 0 ? t(days === 1 ? '1 day' : '{n} days', { n: formatCount(days) }) : t('Ended'),
        escapeHtml(formatUtcDate(new Date(key.endsAt).toISOString())),
      )}
      ${stat(t('Speed limit'), formatCount(key.perSecond), t(key.perSecond === 1 ? 'request per second' : 'requests per second'))}
      ${stat(
        t('Last call'),
        lastDay ? escapeHtml(formatUtcDate(lastDay)) : t('None yet'),
        t('Key issued on {date}', { date: escapeHtml(formatUtcDate(new Date(key.issuedAt).toISOString())) }),
      ).replace('text-3xl', 'text-xl')}
    </div>`
}

const GATEWAY: Record<PanelGateway, () => string> = {
  paypal: () => t('Pay with PayPal'),
  crypto: () => t('Pay with crypto'),
}

function packCard(pack: PanelPack, key: PanelKey, gateways: readonly PanelGateway[], now: number): string {
  const until = Math.max(key.endsAt, now + pack.days * DAY_MS)
  const after = Math.max(0, key.requests - key.used) + pack.requests
  const name = t('{requests} requests', { requests: formatCount(pack.requests) })
  return `<li class="flex flex-col p-5 bg-slate-50 dark:bg-slate-700/40 border border-slate-200 dark:border-slate-700 rounded-xl">
        <h4 class="font-semibold">${name}</h4>
        <p class="text-2xl font-bold mt-1 tabular-nums">${escapeHtml(formatMoney(pack.usd))}</p>
        <p class="text-sm ${MUTED} mt-1">${t('{price} per 1,000 requests', { price: escapeHtml(formatMoney((pack.usd / pack.requests) * 1000)) })}</p>
        <p class="text-sm mt-3 mb-4">${t('Your key would have {requests} requests until {date}, at up to {speed} per second.', {
          requests: formatCount(after),
          date: escapeHtml(formatUtcDate(new Date(until).toISOString())),
          speed: formatCount(Math.max(key.perSecond, pack.perSecond)),
        })}</p>
        <div class="mt-auto flex flex-wrap gap-2">${gateways
          .map(
            (gateway, i) =>
              `<button type="button" data-pack="${escapeHtml(pack.id)}" data-gateway="${gateway}" class="${i ? BUTTON_PLAIN : BUTTON} flex-1 whitespace-nowrap">${GATEWAY[gateway]()}<span class="sr-only">: ${name}</span></button>`,
          )
          .join('')}</div>
      </li>`
}

function topUpSection(frame: Frame, key: PanelKey, now: number): string {
  const { topUp, base } = frame.options
  const packs = topUp?.packs(key) ?? []
  if (!topUp || !packs.length) return ''
  return `
  <section id="credits" class="${CARD_CLASS}" aria-labelledby="creditsHeading" data-top-up="${escapeHtml(base)}/top-up" data-lang="${lang()}" data-offline="${t('There is no connection. Nothing was charged. Try again.')}">
    <h2 id="creditsHeading" class="text-lg font-semibold">${t('Add requests to this key')}</h2>
    <p class="text-sm ${MUTED} mt-1">${t('One payment, nothing renews. They are added to what you have left as soon as the payment is confirmed, and your code does not change.')}</p>
    <ul class="grid grid-cols-1 lg:grid-cols-3 gap-4 mt-6">
      ${packs.map((pack) => packCard(pack, key, topUp.gateways, now)).join('\n      ')}
    </ul>
    <p role="alert" data-top-up-problem class="mt-4 text-sm font-semibold text-red-700 dark:text-red-300"></p>
  </section>`
}

function renewalSection(frame: Frame, renewal: PanelRenewal): string {
  const { base, mailManageLink } = frame.options
  const next = renewal.nextPaymentAt ? escapeHtml(formatUtcDate(new Date(renewal.nextPaymentAt).toISOString())) : null
  const badge = { on: ['good', t('On')], paused: ['near', t('Paused')], stopped: ['off', t('Off')] }[renewal.state]
  const tone = badge[0] === 'off' ? 'bg-slate-200 text-slate-700' : BADGE[badge[0] as 'good' | 'near']
  const text = {
    on: t('PayPal charges {price} every {days} days and adds {requests} requests to this key.', {
      price: escapeHtml(formatMoney(renewal.usd)),
      days: renewal.everyDays,
      requests: formatCount(renewal.requests),
    }),
    paused: t('PayPal could not take the last payment, so it paused the subscription. You can start it again in your PayPal account.'),
    stopped: t('The subscription was cancelled. The requests you have stay yours until the key ends.'),
  }[renewal.state]
  const manage =
    mailManageLink && renewal.state !== 'stopped'
      ? `<p class="mt-4 text-sm">${t('To see it or to cancel it, ask for the link. It goes to the address that bought the key.')}</p>
    <div class="mt-3 flex flex-wrap items-center gap-4">
      <button type="button" class="${BUTTON_PLAIN}" data-mail-link="${escapeHtml(base)}/manage" data-lang="${lang()}" data-offline="${t('The mail did not leave. Try again, or write to us.')}">${t('Mail me the link')}</button>
      <p role="status" data-mail-link-said class="text-sm font-semibold"></p>
    </div>`
      : ''
  return `
  <section class="${CARD_CLASS}" aria-labelledby="renewalHeading">
    <h2 id="renewalHeading" class="text-lg font-semibold flex flex-wrap items-center gap-2">${t('Subscription')} <span class="px-2.5 py-0.5 rounded-full text-xs font-semibold ${tone}">${badge[1]}</span></h2>
    <p class="text-sm mt-2">${text}${renewal.state === 'on' && next ? ` ${t('Next payment: {date}.', { date: next })}` : ''}</p>
    ${manage}
  </section>`
}

export interface KeyPage {
  key: PanelKey
  now: number
  lastDay: string | null
  /** Where credits are added; null when nothing is sold for this key. */
  topUpLink: string | null
  /** Drawn by the dashboard's own sections. */
  usage: string
  purchases: string
}

export function keyPage(frame: Frame, { key, now, lastDay, topUpLink, usage, purchases }: KeyPage): string {
  const problem = problemOf(key, now)
  const { base } = frame.options
  const actions = `${topUpLink ? `<a href="${escapeHtml(topUpLink)}" class="${BUTTON}">${t('Add requests')}</a>` : ''}
        <form method="post" action="${escapeHtml(base)}/logout"><input type="hidden" name="lang" value="${lang()}"><button type="submit" class="${BUTTON_PLAIN}">${t('Sign out')}</button></form>`
  const body = [
    keyCard(key, problem, now),
    renderKeyAlert({ problem, renewLink: topUpLink, newTab: false }),
    stats(key, lastDay, now),
    // Somebody who is out of requests came to add some; everybody else, to read.
    ...(problem ? [topUpSection(frame, key, now), usage] : [usage, topUpSection(frame, key, now)]),
    key.renewal ? renewalSection(frame, key.renewal) : '',
    purchases,
  ].join('\n')
  return layout(frame, t('Your key'), actions, body)
}

export function messagePage(frame: Frame, title: string, text: string): string {
  const back = escapeHtml(frame.options.pageUrl(lang()))
  return layout(
    frame,
    title,
    '',
    `<div class="${CARD_CLASS} max-w-2xl"><h1 class="text-2xl font-bold">${title}</h1><p class="mt-3">${text}</p><p class="mt-6"><a href="${back}" class="${BUTTON}">${t('Back to your key')}</a></p></div>`,
  )
}
