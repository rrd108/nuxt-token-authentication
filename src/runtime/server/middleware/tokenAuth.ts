import type { Database } from 'db0'
import type { H3Event } from 'h3'
import type { AuthContext } from '../types'
import { createError, defineEventHandler, getCookie, getHeader } from 'h3'
import { now, resetDb, useAuthOptions, useDb } from '../lib/db'
import { assertNotRateLimited, recordFailedAttempt } from '../lib/rateLimit'
import { assertSameOrigin, sessionCookieName } from '../lib/session'
import { findToken, isExpired } from '../lib/tokens'

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// `/api/orders/[id]` -> /^\/api\/orders\/[^/]+$/
// Everything except `[param]` segments is matched literally, so characters like
// `.` or `+` in a route cannot widen the match to other routes.
const routePatternToRegex = (routePattern: string) => new RegExp(
  `^${routePattern.split(/\[[^\]]+\]/).map(escapeRegex).join('[^/]+')}$`,
)

const isNoAuthRoute = (noAuthRoutes: string[], method: string, path: string) =>
  noAuthRoutes.some((noAuthRoute) => {
    const separator = noAuthRoute.indexOf(':')
    if (separator === -1 || noAuthRoute.slice(0, separator) !== method)
      return false
    return routePatternToRegex(noAuthRoute.slice(separator + 1)).test(path)
  })

/** The token from the header or, in session mode, from the cookie */
const readCredentials = (event: H3Event): { token: string, via: AuthContext['via'] } | undefined => {
  const options = useAuthOptions()

  if (options.sessionGuard !== 'session') {
    const header = getHeader(event, options.tokenHeader)
    if (header) {
      return {
        token: header.replace(`${options.prefix} `, ''),
        via: 'header',
      }
    }
  }

  if (options.sessionGuard !== 'token') {
    const cookie = getCookie(event, sessionCookieName())
    if (cookie)
      return { token: cookie, via: 'cookie' }
  }
}

const withoutPassword = (user: Record<string, unknown>) => {
  const { password: _password, ...rest } = user
  return rest
}

type Lookup
  = | { result: 'ok', user: Record<string, unknown>, tokenId: number | null, abilities: string[] }
    | { result: 'expired' }
    | { result: 'unknown' }

async function lookup(db: Database, token: string): Promise<Lookup> {
  const options = useAuthOptions()

  let row: Awaited<ReturnType<typeof findToken>>
  try {
    row = await findToken(db, token, 'access')
  }
  catch (error) {
    // Token table missing or unreadable: legacy tokens can still authenticate
    if (!options.legacyTokens)
      throw error
  }

  if (row) {
    if (isExpired(row))
      return { result: 'expired' }

    const { rows } = await db.sql`SELECT * FROM {${options.authTable}} WHERE id = ${row.userId} LIMIT 1`
    if (!rows?.[0])
      return { result: 'unknown' }

    // Throttled so a busy client does not write on every request
    if (!row.lastUsedAt || now() - row.lastUsedAt > 60)
      await db.sql`UPDATE {${options.tokenTable}} SET last_used_at = ${now()} WHERE id = ${row.id}`

    return {
      result: 'ok',
      user: rows[0],
      tokenId: row.id,
      abilities: row.abilities,
    }
  }

  // Tokens stored in plain text in the users table (1.x style). No expiry, every ability.
  if (options.legacyTokens) {
    const { rows } = await db.sql`SELECT * FROM {${options.authTable}} WHERE {${options.tokenField}} = ${token} LIMIT 1`
    if (rows?.[0]) {
      return {
        result: 'ok',
        user: rows[0],
        tokenId: null,
        abilities: ['*'],
      }
    }
  }

  return { result: 'unknown' }
}

export default defineEventHandler(async (event) => {
  const path = event.path.split('?')[0]
  if (!path.startsWith('/api/'))
    return

  const options = useAuthOptions()
  if (isNoAuthRoute(options.noAuthRoutes, event.method, path))
    return

  const credentials = readCredentials(event)
  if (!credentials) {
    throw createError({ statusCode: 401, statusMessage: 'Missing Authentication header' })
  }

  if (credentials.via === 'cookie' && options.csrfProtection)
    assertSameOrigin(event)

  await assertNotRateLimited(event)

  const current = useDb()
  const found: Lookup = await current
    .then(db => lookup(db, credentials.token))
    .catch((error) => {
      console.error({ error })
      resetDb(current)
      throw createError({ statusCode: 401, statusMessage: 'Authentication error' })
    })

  if (found.result === 'expired')
    throw createError({ statusCode: 401, statusMessage: 'Token expired' })

  if (found.result === 'unknown') {
    await recordFailedAttempt(event)
    throw createError({ statusCode: 401, statusMessage: 'Authentication error' })
  }

  event.context.auth = {
    user: withoutPassword(found.user),
    abilities: found.abilities,
    tokenId: found.tokenId,
    via: credentials.via,
    legacy: found.tokenId === null,
  } satisfies AuthContext
})
