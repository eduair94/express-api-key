/**
 * The dashboard's receipt download: the signed-in key's receipt, fetched
 * server-side from the subscription service with the shared secret, passed
 * through as a PDF. A stranger's receipt number is a 404, a broken service a
 * 502 page, and nothing is fetched for an id the service never issues.
 */
import assert from 'assert'
import express from 'express'
import { AddressInfo } from 'net'
import mongoose from 'mongoose'
import request from 'supertest'
import { createApiKeyMiddlewareWithConnection } from './apiKeyAuth'

const KEY = `wapi_${'a1'.repeat(32)}`
const SECRET = 'internal-secret'

/** supertest parser that keeps a binary body as a Buffer. */
function binary(res: unknown, done: (err: Error | null, body: Buffer) => void) {
  const stream = res as NodeJS.ReadableStream
  const chunks: Buffer[] = []
  stream.on('data', (chunk: Buffer) => chunks.push(chunk))
  stream.on('end', () => done(null, Buffer.concat(chunks)))
}

async function main() {
  // The subscription service stand-in.
  const calls: Array<{ path: string; secret?: string; key?: string }> = []
  let reply: (res: express.Response) => void = () => undefined
  const upstream = express()
  upstream.get('/api/purchases/:invoiceId/receipt', (req, res) => {
    calls.push({
      path: req.path,
      secret: req.header('x-internal-secret'),
      key: req.header('x-api-key'),
    })
    reply(res)
  })
  const server = upstream.listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  // Never connected: no session lookups happen without a session cookie.
  const conn = new mongoose.Mongoose()
  conn.set('bufferCommands', false)
  const app = express()
  app.use(
    createApiKeyMiddlewareWithConnection(conn, {
      exposeDashboard: true,
      sessionSecret: 'test-secret',
      subscriptionApiBaseUrl: `${baseUrl}/`,
      subscriptionInternalSecret: SECRET,
    }),
  )

  // Not signed in: to the login page.
  let res = await request(app).get('/dashboard/receipts/inv-1')
  assert.strictEqual(res.status, 302)
  assert.strictEqual(res.headers.location, '/dashboard/login')
  assert.strictEqual(calls.length, 0)

  // The key's receipt: secret + key upstream, the PDF and its name back.
  reply = (r) =>
    r
      .status(200)
      .set('Content-Type', 'application/pdf')
      .set('Content-Disposition', 'attachment; filename="receipt-inv-1.pdf"')
      .send(Buffer.from('%PDF-1.3 test'))
  res = await request(app).get('/dashboard/receipts/inv-1').set('x-api-key', KEY).buffer(true).parse(binary)
  assert.strictEqual(res.status, 200)
  assert.strictEqual(res.headers['content-type'], 'application/pdf')
  assert.strictEqual(res.headers['content-disposition'], 'attachment; filename="receipt-inv-1.pdf"')
  assert.strictEqual(res.headers['cache-control'], 'no-store')
  assert.strictEqual(res.headers['x-content-type-options'], 'nosniff')
  assert.strictEqual(Buffer.from(res.body).toString(), '%PDF-1.3 test')
  assert.deepStrictEqual(calls[0], { path: '/api/purchases/inv-1/receipt', secret: SECRET, key: KEY })

  // A filename the service should never send is not passed on.
  reply = (r) =>
    r
      .status(200)
      .set('Content-Type', 'application/pdf')
      .set('Content-Disposition', 'attachment; filename="../../x.exe"')
      .send(Buffer.from('%PDF'))
  res = await request(app).get('/dashboard/receipts/inv-1').set('x-api-key', KEY).buffer(true).parse(binary)
  assert.strictEqual(res.headers['content-disposition'], 'attachment; filename="receipt.pdf"')

  // Not this key's purchase.
  reply = (r) => r.status(404).json({ success: false })
  res = await request(app).get('/dashboard/receipts/inv-9').set('x-api-key', KEY)
  assert.strictEqual(res.status, 404)
  assert.match(res.text, /Receipt not found/)

  // A key the service never sold: no retry hint, a final answer.
  for (const status of [401, 403]) {
    reply = (r) => r.status(status).json({ success: false, error: 'API key required' })
    res = await request(app).get('/dashboard/receipts/inv-1').set('x-api-key', KEY)
    assert.strictEqual(res.status, 404)
    assert.match(res.text, /No receipts for this key/)
    assert.doesNotMatch(res.text, /try again/i)
  }

  // A broken service, or something other than a PDF.
  reply = (r) => r.status(503).json({ success: false })
  res = await request(app).get('/dashboard/receipts/inv-1').set('x-api-key', KEY)
  assert.strictEqual(res.status, 502)
  assert.match(res.text, /Receipt unavailable/)
  reply = (r) => r.status(200).type('html').send('<html>login</html>')
  res = await request(app).get('/dashboard/receipts/inv-1').set('x-api-key', KEY)
  assert.strictEqual(res.status, 502)

  // An id the service never issues is not fetched.
  const before = calls.length
  res = await request(app).get('/dashboard/receipts/a%20b').set('x-api-key', KEY)
  assert.strictEqual(res.status, 404)
  assert.strictEqual(calls.length, before)

  // Service down: a page, not a crash.
  server.close()
  res = await request(app).get('/dashboard/receipts/inv-1').set('x-api-key', KEY)
  assert.strictEqual(res.status, 502)

  // Turned off (or no service configured): no route.
  const off = express()
  off.use(
    createApiKeyMiddlewareWithConnection(conn, {
      exposeDashboard: true,
      sessionSecret: 'test-secret',
      subscriptionApiBaseUrl: baseUrl,
      purchaseHistoryEnabled: false,
    }),
  )
  // (The route would send a signed-out visitor to the login page; without it
  // the request falls through to the key check, which wants a key.)
  res = await request(off).get('/dashboard/receipts/inv-1')
  assert.notStrictEqual(res.status, 302)
  assert.strictEqual(res.headers.location, undefined)
  assert.doesNotMatch(res.text, /Receipt/)

  console.log('PASS: dashboardReceipts')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
