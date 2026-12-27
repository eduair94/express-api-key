import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Who is signed in, in a cookie signed by the site. It names the key by its id, never the key itself, so neither the
 * browser nor the server keeps it. `stamp` ties it to the key as it was: a replaced key signs everybody out.
 */
export interface Session {
  id: string
  stamp: string
  /** In milliseconds. */
  until: number
}

const seal = (secret: string, body: string): Buffer => createHmac('sha256', secret).update(`key-panel.${body}`).digest()

export function writeSession(secret: string, session: Session): string {
  const body = Buffer.from(JSON.stringify([session.id, session.stamp, session.until])).toString('base64url')
  return `${body}.${seal(secret, body).toString('base64url')}`
}

export function readSession(secret: string, value: string, now: number): Session | null {
  const [body = '', signature = '', more] = value.split('.')
  const given = Buffer.from(signature, 'base64url')
  const expected = seal(secret, body)
  if (more !== undefined || given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  const [id, stamp, until] = JSON.parse(Buffer.from(body, 'base64url').toString()) as [string, string, number]
  return until > now ? { id, stamp, until } : null
}

export function cookieOf(request: Request, name: string): string {
  const cookies = (request.headers.get('cookie') ?? '').split(/;\s*/)
  return cookies.find((cookie) => cookie.startsWith(`${name}=`))?.slice(name.length + 1) ?? ''
}
