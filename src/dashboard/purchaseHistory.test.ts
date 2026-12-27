import assert from 'assert'
import { parsePurchaseHistory, receiptHref, renderPurchaseHistory } from './purchaseHistory'
import { renderDashboard } from './renderer'
import { ComputedDashboardData } from './types'

function answer(purchases: unknown) {
  return { success: true, data: { purchases } }
}

// ── Parsing: only well-formed rows; anything else hides the section ───────
{
  assert.strictEqual(parsePurchaseHistory(null), null)
  assert.strictEqual(parsePurchaseHistory({ success: false }), null)
  assert.strictEqual(parsePurchaseHistory({ success: true, data: {} }), null)
  assert.deepStrictEqual(parsePurchaseHistory(answer([])), [])
  const rows = parsePurchaseHistory(
    answer([
      {
        invoiceId: 'inv-2',
        purchasedAt: '2026-12-01T10:00:00.000Z',
        description: 'WhatsApp API: 25,000 requests (renewal)',
        amount: 39.5,
        paymentMethod: 'PayPal',
      },
      { invoiceId: '', description: 'x', amount: 1 },
      { invoiceId: 'inv-3', description: 'x', amount: 'NaN' },
      'junk',
      { invoiceId: 'inv-4', description: 'Old sale', amount: 0 },
    ]),
  )!
  assert.deepStrictEqual(
    rows.map((r) => r.invoiceId),
    ['inv-2', 'inv-4'],
  )
  assert.strictEqual(rows[1].paymentMethod, '—', 'missing method')
}

// ── Rendering: a row per payment, a receipt link each, everything escaped ──
{
  assert.strictEqual(renderPurchaseHistory(null, '/dashboard'), '', 'unknown = no section')
  const empty = renderPurchaseHistory([], '/dashboard')
  assert.ok(empty.includes('id="purchasesHeading"'))
  assert.ok(empty.includes('No payments are on record for this key yet.'))
  assert.ok(!empty.includes('<table'))

  const html = renderPurchaseHistory(
    [
      {
        invoiceId: 'inv-2',
        purchasedAt: '2026-12-01T10:00:00.000Z',
        description: 'WhatsApp API: 25,000 requests (renewal)',
        amount: 1039.5,
        paymentMethod: 'PayPal',
      },
      {
        invoiceId: 'bad id/<x>',
        purchasedAt: 'garbage',
        description: '<script>alert(1)</script>',
        amount: 5,
        paymentMethod: 'Crypto "x"',
      },
    ],
    '/dashboard',
  )
  assert.ok(html.includes('December 1, 2026'))
  assert.ok(html.includes('$1039.50'))
  assert.ok(html.includes('href="/dashboard/receipts/inv-2"'))
  assert.ok(html.includes(' download>'))
  assert.strictEqual((html.match(/\/receipts\//g) || []).length, 1, 'no link for an id the service never issues')
  assert.ok(!html.includes('<script>'), 'description escaped')
  assert.ok(html.includes('&lt;script&gt;'))
  assert.ok(html.includes('Crypto &quot;x&quot;'))
  assert.ok(html.includes('<td class="py-3 pr-4 whitespace-nowrap hidden md:table-cell">—</td>'), 'unreadable date')
  assert.ok(html.includes('scope="col"'), 'table headers for screen readers')
  assert.strictEqual(receiptHref('/dash', 'a:b'), '/dash/receipts/a%3Ab')
}

// ── The dashboard places the section; absent = nothing ────────────────────
{
  const base: ComputedDashboardData = {
    key: 'wapi_test',
    role: 'pro',
    requestCountMonth: 0,
    requestCountStart: null,
    lastUsedAt: null,
    keyExpiresAt: null,
    roleInfo: null,
    daysValid: null,
    createdAt: null,
    hasPerKeyQuota: false,
    monthlyCap: 1000,
    usagePercent: '0.0',
    remaining: 1000,
    renewalDays: null,
    renewalDate: null,
    keyExpiresDays: null,
    usageStatus: 'healthy',
    keyStatus: 'healthy',
  }
  const withSection = renderDashboard({ ...base, purchaseSection: '<section id="p">P</section>' }, '/dashboard')
  assert.ok(withSection.includes('<section id="p">P</section>'))
  const without = renderDashboard(base, '/dashboard')
  assert.ok(!without.includes('{{purchaseSection}}'))
}

console.log('PASS: purchaseHistory')
