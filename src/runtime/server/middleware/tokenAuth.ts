import type { H3Event } from 'h3'
import type { Queryable } from '../lib/transaction'
import type { AuthContext } from '../types'
import { createError, defineEventHandler, getCookie, getHeader } from 'h3'
import { isConnectionError } from '../lib/connectionError'
import { now, resetDbOnConnectionError, useAuthOptions, useDb } from '../lib/db'
import { assertNotRateLimited, recordFailedAttempt } from '../lib/rateLimit'
import { assertSameOrigin, sessionCookieName } from '../lib/session'
import { findToken, findUser, isExpired, isPlausibleToken, issuedFor } from '../lib/tokens'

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

/** The user row without secret columns (password, legacy token, `hiddenUserColumns`) */
const publicUser = (user: Record<string, unknown>) => {
  const { hiddenUserColumns, tokenField } = useAuthOptions()
  const hidden = new Set([
    'password',
    tokenField,
    ...(hiddenUserColumns ?? []),
  ])
  return Object.fromEntries(Object.entries(user).filter(([column]) => !hidden.has(column)))
}

type Lookup
  = | { result: 'ok', user: Record<string, unknown>, tokenId: number | null, abilities: string[] }
    | { result: 'expired' }
    | { result: 'unknown' }

let legacyWarningShown = false

const warnLegacyLookupFailed = (error: unknown) => {
  if (legacyWarningShown)
    return
  legacyWarningShown = true
  const { authTable, tokenField } = useAuthOptions()
  console.warn(`[nuxt-token-authentication] Legacy token lookup in "${authTable}.${tokenField}" failed. If you do not use legacy tokens, set \`legacyTokens: false\`.`, error)
}

async function lookup(db: Queryable, token: string): Promise<Lookup> {
  const options = useAuthOptions()

  let row: Awaited<ReturnType<typeof findToken>>
  let tokenTableError: unknown
  try {
    row = await findToken(db, token, 'access')
  }
  catch (error) {
    // Token table missing or unreadable: legacy tokens can still authenticate
    if (!options.legacyTokens || isConnectionError(error))
      throw error
    tokenTableError = error
  }

  if (row) {
    if (isExpired(row))
      return { result: 'expired' }

    const user = await findUser(db, row.userId)
    // Deleted user, or a new user who got a deleted user's id
    if (!user || !issuedFor(row, user))
      return { result: 'unknown' }

    // Throttled so a busy client does not write on every request
    if (!row.lastUsedAt || now() - row.lastUsedAt > 60)
      await db.sql`UPDATE {${options.tokenTable}} SET last_used_at = ${now()} WHERE id = ${row.id}`

    return {
      result: 'ok',
      user,
      tokenId: row.id,
      abilities: row.abilities,
    }
  }

  // Tokens stored in plain text in the users table (1.x style). No expiry, every ability.
  if (options.legacyTokens) {
    let rows: Record<string, unknown>[] | undefined
    try {
      // `<> ''`: never match an empty legacy token, whatever the collation does with spaces
      ({ rows } = await db.sql`SELECT * FROM {${options.authTable}} WHERE {${options.tokenField}} = ${token} AND {${options.tokenField}} <> '' LIMIT 1`)
    }
    catch (error) {
      // Lost connection, or both lookups failed: the token cannot be checked
      if (tokenTableError || isConnectionError(error))
        throw error
      // Only this one failed: most likely there is no `tokenField` column. Treat the
      // token as unknown so it is still rate limited, instead of failing the request.
      warnLegacyLookupFailed(error)
    }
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
  const path = event.path.split('?')[0] ?? ''
  // `/api` itself too: it is served by `server/api/index`
  if (path !== '/api' && !path.startsWith('/api/'))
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

  // Blank or too short: never looked up, see `isPlausibleToken`
  const { token } = credentials
  if (!isPlausibleToken(token)) {
    await recordFailedAttempt(event)
    throw createError({ statusCode: 401, statusMessage: 'Authentication error' })
  }

  const current = useDb()
  const found: Lookup = await current
    .then(db => lookup(db, token))
    .catch((error) => {
      console.error({ error })
      resetDbOnConnectionError(current, error)
      throw createError({ statusCode: 401, statusMessage: 'Authentication error' })
    })

  if (found.result === 'expired')
    throw createError({ statusCode: 401, statusMessage: 'Token expired' })

  if (found.result === 'unknown') {
    await recordFailedAttempt(event)
    throw createError({ statusCode: 401, statusMessage: 'Authentication error' })
  }

  event.context.auth = {
    user: publicUser(found.user),
    abilities: found.abilities,
    tokenId: found.tokenId,
    via: credentials.via,
    legacy: found.tokenId === null,
  } satisfies AuthContext
})
