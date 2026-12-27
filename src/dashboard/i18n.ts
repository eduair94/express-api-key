/**
 * The language a page is drawn in. Rendering is synchronous, so the language
 * is set for the length of one render: the same helpers serve the dashboard,
 * which is always in English, and the panel, which is in the reader's.
 *
 * Texts are written in English where they are used, and that text is the key
 * of its translation. One without a translation is shown in English; a test
 * fails for it.
 */

import { ES } from './texts.es'
import { PT } from './texts.pt'

export const PANEL_LANGS = ['en', 'es', 'pt'] as const
export type PanelLang = (typeof PANEL_LANGS)[number]

const LOCALES: Record<PanelLang, string> = { en: 'en-US', es: 'es-419', pt: 'pt-BR' }
const TEXTS: Record<PanelLang, Readonly<Record<string, string>>> = { en: {}, es: ES, pt: PT }

let current: PanelLang = 'en'

export const locale = (): string => LOCALES[current]
export const lang = (): PanelLang => current

/** Runs one synchronous render in a language. */
export function withLang<T>(wanted: PanelLang, render: () => T): T {
  const before = current
  current = wanted
  try {
    return render()
  } finally {
    current = before
  }
}

/** The text in the language of this render, with `{name}` filled in. */
export function t(text: string, values: Readonly<Record<string, string | number>> = {}): string {
  const found = TEXTS[current][text] ?? text
  return found.replace(/\{(\w+)\}/g, (whole, name: string) => (name in values ? String(values[name]) : whole))
}
