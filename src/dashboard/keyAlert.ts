/**
 * The banner above the numbers of a key that has stopped working: what
 * happened and what to do. A role-based quota refills by itself, so running
 * out of one is not a problem to announce.
 */

import { escapeHtml } from './html'
import { t } from './i18n'

export type KeyProblem = 'revoked' | 'expired' | 'spent'

export interface KeyAlertInput {
  problem: KeyProblem | null
  /** Where credits are added to this key; null = nothing is sold here. */
  renewLink: string | null
  /** False when the link stays on this page. Default true. */
  newTab?: boolean
}

export function renderKeyAlert({ problem, renewLink, newTab = true }: KeyAlertInput): string {
  if (!problem) return ''
  if (problem === 'revoked') {
    return `
    <div id="keyAlert" role="alert" class="mb-6 p-5 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl animate-fade-in">
      <p class="font-semibold text-red-700 dark:text-red-300">${t('This API key was revoked')}</p>
      <p class="text-sm text-red-600 dark:text-red-300 mt-1">${t('Calls with it are refused and it cannot be renewed. Contact support if you think this is a mistake.')}</p>
    </div>
  `
  }
  const expired = problem === 'expired'
  const title = expired ? t('This API key has expired') : t('No requests left on this key')
  const body = !renewLink
    ? t('Every call is refused until it is renewed. Contact support to renew your key.')
    : expired
      ? t('Every call is refused until it is renewed. Renewing reactivates this same key — your integration keeps working with no code changes.')
      : t('Every call is refused until you add credits. They go onto this same key — no code changes.')
  const target = newTab ? ' target="_blank" rel="noopener noreferrer"' : ''
  const action = renewLink
    ? `<a href="${escapeHtml(renewLink)}"${target} class="inline-flex items-center px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-semibold transition-colors focus-ring">${expired ? t('Renew now') : t('Add credits')}</a>`
    : ''
  return `
    <div id="keyAlert" role="alert" class="mb-6 flex flex-wrap items-center justify-between gap-4 p-5 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl animate-fade-in">
      <div class="min-w-0">
        <p class="font-semibold text-red-700 dark:text-red-300">${title}</p>
        <p class="text-sm text-red-600 dark:text-red-300 mt-1">${body}</p>
      </div>
      ${action}
    </div>
  `
}
