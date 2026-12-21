import type { H3Event } from 'h3'
import { createError, deleteCookie, getHeader, getRequestHost, setCookie } from 'h3'
import { useAuthOptions } from './db'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

const csrfError = () => createError({ statusCode: 403, statusMessage: 'CSRF check failed' })

const cookieOptions = () => {
  const { sessionCookie } = useAuthOptions()
  return {
    name: sessionCookie.name ?? 'auth_token',
    httpOnly: true,
    secure: sessionCookie.secure ?? true,
    sameSite: sessionCookie.sameSite ?? 'lax',
    path: '/',
  } as const
}

export const sessionCookieName = () => cookieOptions().name

export function writeSessionCookie(event: H3Event, token: string, expiresAt: Date | null) {
  const { name, ...options } = cookieOptions()
  // No expiry -> keep the cookie for 400 days, the maximum browsers allow
  setCookie(event, name, token, { ...options, expires: expiresAt ?? new Date(Date.now() + 400 * 24 * 3600 * 1000) })
}

export function removeSessionCookie(event: H3Event) {
  const { name, ...options } = cookieOptions()
  deleteCookie(event, name, options)
}

/**
 * CSRF check for requests authenticated by the session cookie.
 * Browsers attach cookies to cross-site requests, so a state-changing request must
 * prove it comes from our own origin (Sec-Fetch-Site and/or Origin header).
 * Header tokens need no check: browsers never add those on their own.
 *
 * WebSocket upgrades are GET requests, but other sites can open them and then read and
 * write on the socket, so they are checked too (`isUpgrade`).
 */
export function assertSameOrigin(event: H3Event, isUpgrade = false) {
  if (!isUpgrade && SAFE_METHODS.has(event.method))
    return

  const fetchSite = getHeader(event, 'sec-fetch-site')
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none')
    throw csrfError()

  const origin = getHeader(event, 'origin')
  if (origin) {
    let originHost: string
    try {
      originHost = new URL(origin).host
    }
    catch {
      throw csrfError()
    }
    if (originHost !== getRequestHost(event, {
      xForwardedHost: Boolean(useAuthOptions().trustProxy),
    })) {
      throw csrfError()
    }
    return
  }

  // Neither header present: cannot prove the request is same-origin
  if (!fetchSite)
    throw csrfError()
}
