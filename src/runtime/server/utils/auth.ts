import type { H3Event } from 'h3'
import type { CreateTokenOptions, IssuedTokens } from '../types'
import { createError } from 'h3'
import { now, resetDb, useAuthOptions, useDb } from '../lib/db'
import { removeSessionCookie, writeSessionCookie } from '../lib/session'
import { deleteTokenPair, findToken, findUser, isExpired, isPlausibleToken, issuedFor, issueTokens, tokenCan } from '../lib/tokens'

const withDb = async <T>(fn: (db: Awaited<ReturnType<typeof useDb>>) => Promise<T>): Promise<T> => {
  const current = useDb()
  try {
    return await fn(await current)
  }
  catch (error) {
    if (!(error as { statusCode?: number }).statusCode)
      resetDb(current)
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
export const refreshToken = (plainRefreshToken: string): Promise<IssuedTokens> =>
  withDb(async (db) => {
    // Often straight from the request body: may be blank or not a string at all
    const row = isPlausibleToken(plainRefreshToken)
      ? await findToken(db, plainRefreshToken, 'refresh')
      : undefined
    const user = row && !isExpired(row)
      ? await findUser(db, row.userId)
      : undefined
    // Unknown, expired, user deleted, or a new user who got a deleted user's id
    if (!row || !user || !issuedFor(row, user))
      throw createError({ statusCode: 401, statusMessage: 'Invalid refresh token' })

    await db.sql`DELETE FROM {${useAuthOptions().tokenTable}} WHERE id = ${row.id}`
    return issueTokens(db, row.userId, { name: row.name, abilities: row.abilities }, row.pairId ?? undefined)
  })

/**
 * Log out: revoke the token used for the current request together with its refresh token.
 * Also clears the session cookie.
 * Returns `false` for legacy tokens, which are not managed by the module.
 */
export const revokeToken = async (event: H3Event): Promise<boolean> => {
  removeSessionCookie(event)
  const tokenId = event.context.auth?.tokenId
  if (!tokenId)
    return false
  await withDb(db => deleteTokenPair(db, tokenId))
  return true
}

/** Revoke every token of a user, e.g. after a password change. */
export const revokeAllTokens = async (userId: string | number): Promise<void> => {
  await withDb(db => db.sql`DELETE FROM {${useAuthOptions().tokenTable}} WHERE user_id = ${String(userId)}`)
}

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
