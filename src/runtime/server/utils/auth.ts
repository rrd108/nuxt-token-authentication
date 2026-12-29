import type { H3Event } from 'h3'
import type { UpgradeRequest } from '../lib/upgrade'
import type { CreateTokenOptions, IssuedTokens, TokenInfo } from '../types'
import { createError } from 'h3'
import { authenticate } from '../lib/authenticate'
import { now, resetDbOnConnectionError, useAuthOptions, useDb } from '../lib/db'
import { removeSessionCookie, writeSessionCookie } from '../lib/session'
import { clearLegacyToken, deleteTokenPair, deleteUserTokens, findToken, findUserTokens, isExpired, isPlausibleToken, issueTokens, rotateRefreshToken, tokenCan } from '../lib/tokens'
import { toRejection, toUpgradeEvent } from '../lib/upgrade'

const withDb = async <T>(fn: (db: Awaited<ReturnType<typeof useDb>>) => Promise<T>): Promise<T> => {
  const current = useDb()
  try {
    return await fn(await current)
  }
  catch (error) {
    resetDbOnConnectionError(current, error)
    throw error
  }
}

/**
 * Issue a new access token (and refresh token) for a user, e.g. after checking the password.
 * Only the hashes are stored: return the plain tokens to the client now.
 */
export const createToken = (userId: string | number, options?: CreateTokenOptions): Promise<IssuedTokens> =>
  withDb(db => issueTokens(db, userId, options))

/**
 * Exchange a refresh token for a new token pair. The used refresh token is revoked (rotation).
 * Throws 401 if it is unknown or expired.
 */
export const refreshToken = async (plainRefreshToken: string): Promise<IssuedTokens> => {
  // Often straight from the request body: may be blank or not a string at all
  const issued = isPlausibleToken(plainRefreshToken)
    ? await withDb(async (db) => {
        const row = await findToken(db, plainRefreshToken, 'refresh')
        return row && !isExpired(row)
          ? rotateRefreshToken(db, row)
          : undefined
      })
    : undefined
  if (!issued)
    throw createError({ statusCode: 401, statusMessage: 'Invalid refresh token' })
  return issued
}

/**
 * Log out: revoke the token used for the current request together with its refresh token.
 * A legacy token is cleared from the users table. Also clears the session cookie.
 * Returns `false` if the request is not authenticated.
 */
export const revokeToken = async (event: H3Event): Promise<boolean> => {
  removeSessionCookie(event)
  const auth = event.context.auth
  if (!auth)
    return false
  const { tokenId, user } = auth
  if (tokenId) {
    await withDb(db => deleteTokenPair(db, tokenId))
    return true
  }
  // Missing if `id` is in `hiddenUserColumns`. Fail: the token would stay valid.
  if (user.id === undefined)
    throw createError({ statusCode: 500, statusMessage: 'revokeToken: the user has no id' })
  await withDb(db => clearLegacyToken(db, String(user.id)))
  return true
}

/** Revoke every token of a user, also the legacy one, e.g. after a password change. */
export const revokeAllTokens = async (userId: string | number): Promise<void> => {
  await withDb(async (db) => {
    // First: legacy tokens also work without the token table, where the delete fails
    await clearLegacyToken(db, String(userId))
    await deleteUserTokens(db, String(userId))
  })
}

/**
 * Revoke one token by its id (see `listTokens`) together with its refresh token.
 * Does not check whose token it is: do that before calling it with an id from a request.
 * Returns `false` if there is no such token.
 */
export const revokeTokenById = (tokenId: number): Promise<boolean> =>
  withDb(db => deleteTokenPair(db, tokenId))

/** The access tokens of a user, the newest first, without their hashes. Legacy tokens are not included. */
export const listTokens = (userId: string | number): Promise<TokenInfo[]> =>
  withDb(db => findUserTokens(db, String(userId)))

/** Delete all expired tokens. Run it from a scheduled task if you have many users. */
export const pruneExpiredTokens = async (): Promise<void> => {
  await withDb(db => db.sql`DELETE FROM {${useAuthOptions().tokenTable}} WHERE expires_at IS NOT NULL AND expires_at <= ${now()}`)
}

/** Whether the current request's token has the ability. `'*'` grants every ability. */
export const tokenHasAbility = (event: H3Event, ability: string): boolean =>
  tokenCan(event.context.auth?.abilities ?? [], ability)

/** Throws 401 if the request is not authenticated, 403 if its token lacks the ability. */
export const requireAbility = (event: H3Event, ability: string): void => {
  if (!event.context.auth)
    throw createError({ statusCode: 401, statusMessage: 'Authentication error' })
  if (!tokenHasAbility(event, ability))
    throw createError({ statusCode: 403, statusMessage: `Missing ability: ${ability}` })
}

/** Store the access token in an httpOnly session cookie (`sessionGuard: 'session' | 'both'`). */
export const setAuthCookie = (event: H3Event, tokens: Pick<IssuedTokens, 'token' | 'expiresAt'>): void =>
  writeSessionCookie(event, tokens.token, tokens.expiresAt)

/** Remove the session cookie. */
export const clearAuthCookie = (event: H3Event): void => removeSessionCookie(event)

/**
 * Check the token of a WebSocket upgrade, in the `upgrade` hook of a WebSocket handler: the
 * middleware does not run for upgrades. Rejects the upgrade by throwing a `Response`. On
 * success `context.auth` of the request, and later of the peer, is set.
 *
 * Always needs a token unless `noAuthRoutes` has a `GET` entry for the path, also outside `/api`.
 */
// A function declaration, so handlers can use it while modules are still loading
export async function authenticateUpgrade(request: UpgradeRequest): Promise<void> {
  const event = toUpgradeEvent(request)
  try {
    const auth = await authenticate(event, event.path, true)
    if (auth)
      request.context.auth = auth
  }
  catch (error) {
    throw toRejection(event, error)
  }
}
