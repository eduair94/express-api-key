/** The panel as a site uses it: `Request` in, `Response` out, with keys in an SQLite file in memory. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { t, withLang } from '../dashboard/i18n'
import { ES } from '../dashboard/texts.es'
import { PT } from '../dashboard/texts.pt'
import { createKeyPanel, SqliteUsage, type KeyPanelOptions, type PanelKey, type PanelPack } from './index'

const SITE = 'https://shop.example'
const DAY = 86_400_000
let clock = Date.parse('2026-12-26T12:00:00Z')

const key: PanelKey = {
  id: 7, stamp: 'aaaa', shown: 'k_…wxyz', plan: 'Starter <b>', requests: 20_000, used: 1_250, perSecond: 3,
  issuedAt: clock - 20 * DAY, endsAt: clock + 100 * DAY, revoked: false, renewal: null,
}
const pack: PanelPack = { id: 'growth', name: 'Growth', requests: 100_000, usd: 79, perSecond: 5, days: 120 }
const db = new DatabaseSync(':memory:')
const counters = new SqliteUsage(db, () => clock)
const opened: unknown[] = []
let mailed = 0

const options: KeyPanelOptions = {
  brand: {
    name: 'Shop', homeUrl: () => '/', docsUrl: () => '/docs', plansUrl: () => '/plans', supportEmail: 'help@shop.example', keyExample: 'k_…',
    scale: { 50: '#eef4fc', 100: '#d9e6f8', 200: '#b5cef1', 300: '#86aee6', 400: '#5589d8', 500: '#3a74cf', 600: '#2968c8', 700: '#2354a3', 800: '#2d3277', 900: '#1b1e3c' },
  },
  siteUrl: SITE, base: '/api/panel', langs: ['es', 'en', 'pt'], secret: 's'.repeat(40),
  pageUrl: (lang) => (lang === 'es' ? '/cuenta' : `/${lang}/account`),
  visitor: (request) => request.headers.get('x-visitor') ?? 'somebody',
  now: () => clock,
  store: {
    findKey: (typed) => (typed === 'k_secret' ? key : null),
    findById: (id) => (id === '7' ? key : null),
    usage: ({ id }) => counters.read(Number(id)),
    purchases: () => [{ invoiceId: 'PC-1', purchasedAt: '2026-12-06T00:00:00Z', description: 'Starter', amount: 25, paymentMethod: 'PayPal' }],
    receipt: (_key, id) => (id === 'PC-1' ? new TextEncoder().encode('%PDF-1.7') : null),
  },
  topUp: {
    packs: () => [pack],
    gateways: ['paypal', 'crypto'],
    open: async ({ request, ...order }) => {
      opened.push(order)
      return order.gateway === 'crypto' ? { problem: 'unopened' } : { url: 'https://pay.example/1', setCookie: 'order=1; Path=/' }
    },
  },
  mailManageLink: async () => ((mailed += 1), true),
}
const panel = createKeyPanel(options)

const get = (path: string, cookie = '', headers: Record<string, string> = {}) => new Request(SITE + path, { headers: { cookie, ...headers } })
const send = (path: string, fields: Record<string, string>, cookie = '', headers: Record<string, string> = { origin: SITE }) =>
  panel.route(new Request(`${SITE}/api/panel/${path}`, {
    method: 'POST', body: new URLSearchParams(fields).toString(),
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie, ...headers },
  }))
const cookieFrom = (response: Response) => (response.headers.get('set-cookie') ?? '').split(';')[0]!

async function main() {
  // Every text has both translations, with the same blanks to fill.
  const files = ['dashboard/usageSection.ts', 'dashboard/purchaseHistory.ts', 'dashboard/keyAlert.ts', 'panel/page.ts', 'panel/index.ts']
  const texts = new Set<string>()
  for (const file of files) {
    const source = readFileSync(`src/${file}`, 'utf8')
    for (const [, one, other] of source.matchAll(/\bt\(\s*(?:[^'"`()]*\?\s*)?'((?:[^'\\]|\\.)*)'(?:\s*:\s*'((?:[^'\\]|\\.)*)')?/g))
      for (const text of [one, other]) if (text) texts.add(text)
    assert.equal(source.match(/\bt\(\s*["`]/), null, `${file}: a text the test cannot read`)
  }
  assert.ok(texts.size > 140, String(texts.size))
  const blanks = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join()
  for (const [name, dictionary] of Object.entries({ ES, PT })) {
    for (const text of texts) {
      assert.ok(dictionary[text], `${name} has no "${text}"`)
      assert.equal(blanks(dictionary[text]!), blanks(text), `${name}: the blanks of "${text}"`)
    }
    for (const text of Object.keys(dictionary)) assert.ok(texts.has(text), `${name}: "${text}" is not used any more`)
  }
  assert.equal(withLang('es', () => t('{n} days', { n: 3 })), '3 días')
  assert.throws(() => withLang('pt', () => { throw new Error('x') }))
  assert.equal(t('Today'), 'Today', 'the language ends with the render, also when it fails')

  // The counters.
  const call = { endpoint: 'GET /v1/products/{id}', charged: true, status: 200, durationMs: 420 }
  clock -= DAY
  for (let i = 0; i < 40; i++) counters.record(7, call)
  clock += DAY
  counters.record(7, { ...call, status: 404 })
  counters.record(7, { ...call, status: 503, charged: false })
  counters.record(8, call)
  counters.refuse(7, 'rate')
  const [first, second] = counters.read(7)
  assert.equal(first!.day, '2026-12-25')
  assert.deepEqual(first!.e['GET /v1/products/{id}'], { n: 40, ok: 40, ch: 40, ms: 40 * 420, t: { 1: 40 } })
  assert.deepEqual([second!.e['GET /v1/products/{id}']!.nf, second!.e['GET /v1/products/{id}']!.err, second!.ref], [1, 1, { rate: 1 }])
  db.exec('BEGIN IMMEDIATE')
  counters.record(9, call)
  db.exec('ROLLBACK')
  assert.deepEqual(counters.read(9), [], 'it takes part in a transaction that is already open')

  // Nobody is signed in: the form, in the language asked for, that nothing may keep or index.
  const form = await panel.page(get('/cuenta'), 'es')
  const formHtml = await form.text()
  assert.match(formHtml, /<html lang="es"/)
  assert.match(formHtml, /Abrir el panel/)
  assert.equal(form.headers.get('cache-control'), 'private, no-store')
  assert.equal(form.headers.get('x-robots-tag'), 'noindex')
  assert.match(form.headers.get('content-security-policy')!, /script-src 'self'/)
  assert.doesNotMatch(formHtml, /<script(?![^>]*src=)|onsubmit=|onclick=|https:\/\/cdn/, 'no inline scripts and nothing from elsewhere')
  const nonced = await panel.page(get('/cuenta'), 'es', 'abc')
  assert.equal(nonced.headers.get('content-security-policy'), null, 'the policy of the site stays')
  assert.match(await nonced.text(), /<script src="[^"]+" nonce="abc">/)

  // Signing in.
  const wrong = await send('login', { key: 'k_other', lang: 'pt' })
  assert.deepEqual([wrong.status, wrong.headers.get('location'), wrong.headers.get('set-cookie')], [303, '/pt/account?problem=key', null])
  assert.match(await (await panel.page(get('/pt/account?problem=key'), 'pt')).text(), /Essa chave não existe/)
  assert.equal((await send('login', { key: 'k_secret' }, '', { origin: 'https://evil.example' })).status, 403)
  assert.equal((await send('login', { key: 'k_secret' }, '', {})).status, 403, 'a form that does not say where it comes from')
  assert.equal((await send('login', { key: 'k_secret' }, '', { 'sec-fetch-site': 'same-origin' })).status, 303)
  assert.equal((await send('login', { key: 'x'.repeat(5_000) })).status, 413)
  const signedIn = await send('login', { key: ' k_secret ', lang: 'es' })
  assert.equal(signedIn.headers.get('location'), '/cuenta')
  assert.match(signedIn.headers.get('set-cookie')!, /^key_panel=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Secure$/)
  assert.match((await send('login', { key: 'k_secret', remember: '1' })).headers.get('set-cookie')!, /Max-Age=2592000$/)
  const cookie = cookieFrom(signedIn)
  assert.ok(!Buffer.from(cookie.split('=')[1]!.split('.')[0]!, 'base64url').toString().includes('k_secret'), 'the key is not in the cookie')
  for (let i = 0; i < 20; i++) await send('login', { key: 'guess' }, '', { origin: SITE, 'x-visitor': 'robot' })
  assert.match((await send('login', { key: 'k_secret' }, '', { origin: SITE, 'x-visitor': 'robot' })).headers.get('location')!, /too_many/)

  // The page.
  const page = await (await panel.page(get('/cuenta?days=7', `a=b; ${cookie}`), 'es')).text()
  for (const text of ['Starter &lt;b&gt;', 'k_…wxyz', '18,750', 'de 20,000, 6.2% usado', 'GET /v1/products/{id}', 'Agregar consultas a esta clave',
    'USD 79.00', '118,750 consultas hasta el 25 de abril de 2027', 'USD 25.00', '/api/panel/receipts/PC-1', '/api/panel/usage.csv?days=7', '/cuenta?days=30#usage'])
    assert.ok(page.includes(text), text)
  assert.doesNotMatch(page, /undefined|NaN|\[object|\{\w+\} (?:consultas|días)|<script(?![^>]*src=)/)
  assert.ok(!page.includes('k_secret'))
  const english = await (await panel.page(get('/en/account', cookie), 'en')).text()
  assert.match(english, /Add requests to this key/)
  assert.match(english, /\$79\.00/)

  // Files and downloads.
  const css = await panel.route(get('/api/panel/panel.css'))
  assert.match(await css.text(), /--brand-600:41 104 200/)
  assert.match(css.headers.get('cache-control')!, /immutable/)
  const script = await (await panel.route(get('/api/panel/panel.js'))).text()
  new Function(script)
  const csv = await panel.route(get('/api/panel/usage.csv?days=7', cookie))
  assert.match(await csv.text(), /2026-12-25,"GET \/v1\/products\/\{id\}",40,40,0,0,0,420/)
  const pdf = await panel.route(get('/api/panel/receipts/PC-1', cookie))
  assert.deepEqual([pdf.status, pdf.headers.get('content-type')], [200, 'application/pdf'])
  const missing = await panel.route(get('/api/panel/receipts/PC-2', cookie, { referer: `${SITE}/pt/account?days=7` }))
  assert.equal(missing.status, 503)
  assert.match(await missing.text(), /Não foi possível criar o recibo/)
  assert.equal((await panel.route(get('/api/panel/receipts/%', cookie))).status, 503)
  for (const path of ['usage.csv', 'receipts/PC-1']) assert.equal((await panel.route(get(`/api/panel/${path}`))).status, 303, `${path} needs a session`)
  assert.equal((await panel.route(get('/api/panel/other', cookie))).status, 404)

  // Adding requests.
  const top = await send('top-up', { pack: 'growth', gateway: 'paypal', lang: 'es', usd: '1' }, cookie)
  assert.deepEqual([top.status, await top.json(), top.headers.get('set-cookie')], [200, { url: 'https://pay.example/1' }, 'order=1; Path=/'])
  assert.deepEqual(opened, [{ key, packId: 'growth', gateway: 'paypal', lang: 'es' }])
  const refused = await send('top-up', { pack: 'growth', gateway: 'crypto', lang: 'es' }, cookie)
  assert.deepEqual([refused.status, (await refused.json()).message], [503, ES['The payment page did not open. Nothing was charged. Try again, or pay the other way.']])
  assert.equal((await send('top-up', { pack: 'free', gateway: 'paypal' }, cookie)).status, 422)
  assert.equal((await send('top-up', { pack: 'growth', gateway: 'cash' }, cookie)).status, 422)
  assert.equal((await send('top-up', { pack: 'growth', gateway: 'paypal' })).status, 401)
  assert.equal((await send('top-up', { pack: 'growth', gateway: 'paypal' }, cookie, { origin: 'null' })).status, 403)
  assert.equal(opened.length, 2)

  // The subscription: the link goes by mail, and only for a key that has one.
  assert.equal((await send('manage', {}, cookie)).status, 404)
  key.renewal = { state: 'on', usd: 19, requests: 20_000, everyDays: 30, nextPaymentAt: clock + 10 * DAY }
  assert.match(await (await panel.page(get('/cuenta', cookie), 'es')).text(), /PayPal cobra USD 19\.00 cada 30 días.*Próximo pago: 5 de enero de 2027/s)
  assert.deepEqual([(await (await send('manage', {}, cookie)).json()).sent, mailed], [true, 1])

  // A key that stopped working.
  key.used = 20_000
  assert.match(await (await panel.page(get('/cuenta', cookie), 'es')).text(), /A esta clave no le quedan consultas/)
  key.revoked = true
  const revoked = await (await panel.page(get('/cuenta', cookie), 'es')).text()
  assert.match(revoked, /Esta clave fue anulada/)
  assert.equal((await send('top-up', { pack: 'growth', gateway: 'paypal' }, cookie)).status, 422, 'nothing is sold for a revoked key')
  assert.doesNotMatch(revoked, /href="#credits"/)
  key.revoked = false

  // Out: by hand, with time, with another key, with a cookie somebody changed.
  assert.match((await send('logout', { lang: 'es' }, cookie)).headers.get('set-cookie')!, /^key_panel=;.*Max-Age=0$/)
  const isOut = async (with_: string) => /name="key"/.test(await (await panel.page(get('/cuenta', with_), 'es')).text())
  assert.equal(await isOut(cookie), false)
  assert.equal(await isOut(`${cookie}x`), true)
  assert.equal(await isOut('key_panel=.'), true)
  key.stamp = 'bbbb'
  assert.equal(await isOut(cookie), true, 'a replaced key signs everybody out')
  key.stamp = 'aaaa'
  clock += DAY
  assert.equal(await isOut(cookie), true, 'twelve hours when it is not to be remembered')

  // The statistics may fail; the balance shows all the same.
  const quiet = console.error
  console.error = () => {}
  const broken = createKeyPanel({ ...options, store: { ...options.store, usage: () => { throw new Error('disk') } } })
  const again = cookieFrom(await send('login', { key: 'k_secret' }))
  const partial = await (await broken.page(get('/cuenta', again), 'es')).text()
  console.error = quiet
  assert.match(partial, /Consultas que te quedan/)
  assert.doesNotMatch(partial, /id="usage"/)

  assert.throws(() => createKeyPanel({ ...options, secret: 'short' }))

  // What it costs each call, and what the page costs, for a busy key: 190 days of 7 kinds of call.
  const busy = new DatabaseSync(':memory:')
  let day = clock - 189 * DAY
  const many = new SqliteUsage(busy, () => day)
  busy.exec('BEGIN')
  for (; day <= clock; day += DAY) for (let i = 0; i < 70; i++) many.record(1, { ...call, endpoint: `GET /v1/${'abcdefg'[i % 7]}`, durationMs: i * 200 })
  busy.exec('COMMIT')
  day = clock
  let began = performance.now()
  for (let i = 0; i < 2_000; i++) many.record(1, call)
  const perCall = (performance.now() - began) / 2_000
  began = performance.now()
  many.read(1)
  const reading = performance.now() - began
  console.log(`PASS: panel (record ${perCall.toFixed(3)} ms a call, read 190 days ${reading.toFixed(1)} ms)`)
  assert.ok(perCall < 2 && reading < 200)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
