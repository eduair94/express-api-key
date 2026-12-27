import { createHmac, timingSafeEqual } from 'node:crypto'

/** What an API tells apart in a request of the panel that shows its keys (see middleware/keyApi.ts). */

const SIGNATURE_LIVES_S = 300

/** "wapi_…9f2c": enough for its holder to recognise it. */
export function shownKey(key: string): string {
  const prefix = /^[A-Za-z]{1,12}_/.exec(key)?.[0] ?? ''
  return `${prefix}…${key.slice(-4)}`
}

/**
 * The secret shared with the panel, made from the one the API already shares with its payment service, so neither keeps
 * one more. The panel gets only this value, which says nothing about the other.
 */
export const portalSecretFrom = (internalSecret: string): string =>
  internalSecret ? createHmac('sha256', internalSecret).update('api key portal').digest('hex') : ''

/** The visitor the panel names, or null unless the panel signed that name recently. */
export function signedVisitor(
  header: (name: string) => string | null | undefined,
  secret: string,
  now = Date.now(),
): string | null {
  const visitor = header('x-portal-visitor')
  const at = header('x-portal-ts') ?? ''
  if (!secret || !visitor || !(Math.abs(now / 1000 - Number(at)) <= SIGNATURE_LIVES_S)) return null
  const given = Buffer.from(header('x-portal-sig') ?? '', 'hex')
  const expected = createHmac('sha256', secret).update(`${at}.${visitor}`).digest()
  return given.length === expected.length && timingSafeEqual(given, expected) ? visitor : null
}
