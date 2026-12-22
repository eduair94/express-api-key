"use strict";
/**
 * Pure renderer for the dashboard's "Purchases" section: every payment on the
 * key (first purchase and renewals) with a link to its PDF receipt. No IO:
 * the middleware fetches `GET /api/purchases` from the subscription service,
 * `parsePurchaseHistory` reads it, this draws it.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.RECEIPT_ID = void 0;
exports.parsePurchaseHistory = parsePurchaseHistory;
exports.receiptHref = receiptHref;
exports.renderPurchaseHistory = renderPurchaseHistory;
const html_1 = require("./html");
/** Receipt numbers the service issues; anything else gets no receipt link. */
exports.RECEIPT_ID = /^[A-Za-z0-9._:-]{1,128}$/;
function text(v, max = 200) {
    return typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;
}
/**
 * The rows of a `GET /api/purchases` answer, or null when the answer is not
 * one (the section is then left out rather than shown wrong).
 */
function parsePurchaseHistory(json) {
    var _a;
    if (!json || typeof json !== 'object')
        return null;
    const data = json;
    if (data.success !== true || !Array.isArray((_a = data.data) === null || _a === void 0 ? void 0 : _a.purchases))
        return null;
    const rows = [];
    for (const item of data.data.purchases) {
        if (!item || typeof item !== 'object')
            continue;
        const o = item;
        const invoiceId = text(o.invoiceId, 128);
        const description = text(o.description);
        const amount = Number(o.amount);
        if (!invoiceId || !description || !Number.isFinite(amount))
            continue;
        rows.push({
            invoiceId,
            purchasedAt: text(o.purchasedAt, 40) || '',
            description,
            amount,
            paymentMethod: text(o.paymentMethod, 60) || '—',
        });
    }
    return rows;
}
/** The receipt download route for one purchase, under the dashboard. */
function receiptHref(dashboardPath, invoiceId) {
    return `${dashboardPath}/receipts/${encodeURIComponent(invoiceId)}`;
}
const ICON = `<div class="p-3 bg-slate-100 dark:bg-slate-700 rounded-xl flex-shrink-0">
        <svg xmlns="http://www.w3.org/2000/svg" class="w-6 h-6 text-indigo-500" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" d="M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 002.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 00-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 00.75-.75 2.25 2.25 0 00-.1-.664m-5.8 0A2.251 2.251 0 0113.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25z" />
        </svg>
      </div>`;
const RECEIPT_LINK = 'inline-flex items-center gap-1 text-sm font-medium text-indigo-600 hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300 focus-ring rounded';
function receiptCell(dashboardPath, row) {
    if (!exports.RECEIPT_ID.test(row.invoiceId))
        return '<span class="text-slate-400">—</span>';
    return `<a href="${(0, html_1.escapeHtml)(receiptHref(dashboardPath, row.invoiceId))}" class="${RECEIPT_LINK}" download>
            <svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
            </svg>
            PDF<span class="sr-only"> receipt for ${(0, html_1.escapeHtml)(row.invoiceId)}</span>
          </a>`;
}
function rowHtml(dashboardPath, row) {
    return `<tr class="border-t border-slate-100 dark:border-slate-700">
          <td class="py-3 pr-4 whitespace-nowrap">${(0, html_1.escapeHtml)((0, html_1.formatUtcDate)(row.purchasedAt || null))}</td>
          <td class="py-3 pr-4">${(0, html_1.escapeHtml)(row.description)}<div class="text-xs text-slate-500 dark:text-slate-400 break-all">${(0, html_1.escapeHtml)(row.invoiceId)}</div></td>
          <td class="py-3 pr-4 whitespace-nowrap">${(0, html_1.escapeHtml)(row.paymentMethod)}</td>
          <td class="py-3 pr-4 text-right whitespace-nowrap tabular-nums">${(0, html_1.escapeHtml)((0, html_1.formatMoney)(row.amount))}</td>
          <td class="py-3 text-right whitespace-nowrap">${receiptCell(dashboardPath, row)}</td>
        </tr>`;
}
/**
 * The "Purchases" card, or '' when the history could not be read (the
 * dashboard then simply has no such section).
 */
function renderPurchaseHistory(rows, dashboardPath) {
    if (!rows)
        return '';
    const body = rows.length
        ? `<div class="mt-6 overflow-x-auto">
      <table class="w-full text-sm text-left">
        <caption class="sr-only">Payments on this API key</caption>
        <thead class="text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">
          <tr>
            <th scope="col" class="pb-2 pr-4 font-medium">Date</th>
            <th scope="col" class="pb-2 pr-4 font-medium">Purchase</th>
            <th scope="col" class="pb-2 pr-4 font-medium">Paid with</th>
            <th scope="col" class="pb-2 pr-4 font-medium text-right">Amount (USD)</th>
            <th scope="col" class="pb-2 font-medium text-right">Receipt</th>
          </tr>
        </thead>
        <tbody>
        ${rows.map((row) => rowHtml(dashboardPath, row)).join('\n        ')}
        </tbody>
      </table>
    </div>`
        : `<p class="mt-4 text-sm text-slate-500 dark:text-slate-400">No payments are on record for this key yet. Keys issued before purchase records were kept have no history here; support can send a receipt for those.</p>`;
    return `
  <section class="${html_1.CARD_CLASS}" aria-labelledby="purchasesHeading">
    <div class="flex items-start gap-3 min-w-0">
      ${ICON}
      <div class="min-w-0">
        <h3 id="purchasesHeading" class="text-lg font-semibold">Purchases</h3>
        <p class="text-sm text-slate-500 dark:text-slate-400 mt-1">Every payment on this key, with a PDF receipt for each. Dates are in UTC.</p>
      </div>
    </div>
    ${body}
  </section>`;
}
