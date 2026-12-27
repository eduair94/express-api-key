/**
 * Small HTML helpers shared by the dashboard's server-rendered sections.
 */

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#039;',
}

/** Text safe inside HTML content and quoted attributes. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (m) => HTML_ESCAPES[m])
}

/** "$19.00"; "—" for anything that is not a number. */
export function formatMoney(x: unknown): string {
  const v = Number(x)
  return Number.isFinite(v) ? `$${v.toFixed(2)}` : '—'
}

/** "October 13, 2026" — in UTC, the clock the subscription service keeps. */
export function formatUtcDate(x: string | null): string {
  if (!x) return '—'
  const dt = new Date(x)
  return isNaN(dt.getTime())
    ? '—'
    : dt.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

/** The white card every dashboard section sits in. */
export const CARD_CLASS =
  'bg-white dark:bg-slate-800 rounded-xl p-6 border border-slate-200 dark:border-slate-700 mb-6 animate-fade-in'

/** "12,345". */
export function formatCount(x: number): string {
  return Math.round(x).toLocaleString('en-US')
}

/** "72%", "0.4%", "<0.1%"; "—" when there is nothing to divide by. */
export function formatShare(part: number, whole: number): string {
  if (!whole) return '—'
  const share = (part / whole) * 100
  if (share > 0 && share < 0.1) return '<0.1%'
  // Never round a partial share up to "100%".
  const digits = share < 10 || (share > 99 && share < 100) ? 1 : 0
  return `${Number((digits ? Math.floor(share * 10) / 10 : share).toFixed(digits))}%`
}
