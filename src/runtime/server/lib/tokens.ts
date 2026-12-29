import type { CreateTokenOptions, IssuedTokens, TokenInfo } from '../types'
import type { Queryable, TokenDb } from './transaction'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createError } from 'h3'
import { isLockTimeout } from './connectionError'
import { now, useAuthOptions } from './db'
import { affectedRows } from './transaction'

export type TokenType = 'access' | 'refresh'

export interface TokenRow {
  id: number
  userId: string
  /** The user's `created_at` when the token was issued, see `userStamp` */
  userCreatedAt: string | null
  /** Shared by the tokens of one login, `null` for tokens issued before 2.1.0 */
  pairId: string | null
  name: string
  type: TokenType
  abilities: string[]
  lastUsedAt: number | null
  expiresAt: number | null
}

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

const generateToken = () => randomBytes(32).toString('base64url')

const toDate = (epoch: number | null) => (epoch === null
  ? null
  : new Date(epoch * 1000))

// Postgres returns BIGINT as string
const toNumberOrNull = (value: unknown) => (value === null || value === undefined
  ? null
  : Number(value))

const toStringOrNull = (value: unknown) => (value === null || value === undefined
  ? null
  : String(value))

const parseAbilities = (value: unknown): string[] => {
  try {
    const parsed = JSON.parse(String(value))
    return Array.isArray(parsed)
      ? parsed.map(String)
      : []
  }
  catch {
    return []
  }
}

/**
 * Shortest token the module looks up. Issued tokens are 43 characters; this only keeps
 * blank and trivially short values (`''`, `' '`) away from the database, where some
 * collations (MySQL PAD SPACE) would match them against an empty legacy token.
 */
const MIN_TOKEN_LENGTH = 8

/** Whether the value is worth looking up: a string with at least `MIN_TOKEN_LENGTH` non-blank characters */
export const isPlausibleToken = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length >= MIN_TOKEN_LENGTH

export const isExpired = (row: TokenRow) => row.expiresAt !== null && row.expiresAt <= now()

export async function findUser(db: Queryable, userId: string): Promise<Record<string, unknown> | undefined> {
  const { authTable } = useAuthOptions()
  const { rows } = await db.sql`SELECT * FROM {${authTable}} WHERE id = ${userId} LIMIT 1`
  return rows?.[0]
}

/**
 * Identifies the user row a token was issued for. Ids can be reused (sqlite gives a
 * deleted user's id to the next new user), but `created_at` differs, so a deleted user's
 * tokens stop working for the new one. Compared as stored, no date parsing (no time zone
 * surprises). `null` when the table has no `created_at` column: then the check is skipped.
 */
export const userStamp = (user: Record<string, unknown>): string | null => {
  const value = user.created_at
  if (value === null || value === undefined)
    return null
  return value instanceof Date
    ? value.toISOString()
    : String(value)
}

/** Whether the token was issued for this user row (and not a deleted user with the same id) */
export const issuedFor = (row: Pick<TokenRow, 'userCreatedAt'>, user: Record<string, unknown>) =>
  row.userCreatedAt === null || row.userCreatedAt === userStamp(user)

/** The access tokens issued for the user, the newest first, also the expired ones */
export async function findUserTokens(db: Queryable, userId: string): Promise<TokenInfo[]> {
  const { tokenTable } = useAuthOptions()
  const user = await findUser(db, userId)
  if (!user)
    return []
  const { rows } = await db.sql`SELECT * FROM {${tokenTable}} WHERE user_id = ${userId} AND type = 'access' ORDER BY id DESC`
  return (rows ?? [])
    .filter(row => issuedFor({
      userCreatedAt: toStringOrNull(row.user_created_at),
    }, user))
    .map(row => ({
      id: Number(row.id),
      name: String(row.name),
      abilities: parseAbilities(row.abilities),
      lastUsedAt: toDate(toNumberOrNull(row.last_used_at)),
      expiresAt: toDate(toNumberOrNull(row.expires_at)),
      createdAt: new Date(Number(row.created_at) * 1000),
    }))
}

export async function findToken(db: Queryable, plainToken: string, type: TokenType): Promise<TokenRow | undefined> {
  const { tokenTable } = useAuthOptions()
  const { rows } = await db.sql`SELECT * FROM {${tokenTable}} WHERE token = ${hashToken(plainToken)} AND type = ${type} LIMIT 1`
  const row = rows?.[0]
  if (!row)
    return undefined
  return {
    id: Number(row.id),
    userId: String(row.user_id),
    userCreatedAt: toStringOrNull(row.user_created_at),
    pairId: toStringOrNull(row.pair_id),
    name: String(row.name),
    type: row.type as TokenType,
    abilities: parseAbilities(row.abilities),
    lastUsedAt: toNumberOrNull(row.last_used_at),
    expiresAt: toNumberOrNull(row.expires_at),
  }
}

async function insertToken(db: Queryable, userId: string, userCreatedAt: string | null, pairId: string, name: string, type: TokenType, abilities: string[], lifetime: number | null) {
  const { tokenTable } = useAuthOptions()
  const token = generateToken()
  const createdAt = now()
  const expiresAt = lifetime
    ? createdAt + lifetime
    : null
  await db.sql`INSERT INTO {${tokenTable}} (user_id, user_created_at, pair_id, name, token, type, abilities, expires_at, created_at)
    VALUES (${userId}, ${userCreatedAt}, ${pairId}, ${name}, ${hashToken(token)}, ${type}, ${JSON.stringify(abilities)}, ${expiresAt}, ${createdAt})`
  return {
    token,
    expiresAt: toDate(expiresAt),
  }
}

/** `pairId`: the login to continue (refresh rotation). A new login gets a new id. */
export async function issueTokens(db: Queryable, userId: string | number, options: CreateTokenOptions = {}, pairId: string = randomUUID()): Promise<IssuedTokens> {
  const config = useAuthOptions()
  const id = String(userId)
  const name = options.name ?? 'default'
  const abilities = options.abilities ?? config.tokenAbilities
  const lifetime = options.expiresIn === undefined
    ? config.tokenExpiration
    : options.expiresIn
  const withRefresh = options.refresh ?? Boolean(config.refreshTokenExpiration)

  const user = await findUser(db, id)
  if (!user)
    throw createError({ statusCode: 500, statusMessage: `createToken: no user with id "${id}" in "${config.authTable}"` })
  const stamp = userStamp(user)

  // Clean up this user's expired tokens while we are here
  await db.sql`DELETE FROM {${config.tokenTable}} WHERE user_id = ${id} AND expires_at IS NOT NULL AND expires_at <= ${now()}`

  const access = await insertToken(db, id, stamp, pairId, name, 'access', abilities, lifetime)
  const issued: IssuedTokens = { token: access.token, expiresAt: access.expiresAt, abilities }

  if (withRefresh) {
    const refresh = await insertToken(db, id, stamp, pairId, name, 'refresh', abilities, config.refreshTokenExpiration)
    issued.refreshToken = refresh.token
    issued.refreshExpiresAt = refresh.expiresAt
  }
  return issued
}

/**
 * Replace a refresh token with a new pair of the same login.
 * Returns `undefined` if the token is gone (used by another request or revoked in the
 * meantime), or if its user was deleted, even when a new user got the same id.
 */
export const rotateRefreshToken = (db: TokenDb, row: TokenRow): Promise<IssuedTokens | undefined> =>
  db.transaction(row.userId, async (tx) => {
    // The delete decides which one of several concurrent requests gets the new pair
    const deleted = await tx.sql`DELETE FROM {${useAuthOptions().tokenTable}} WHERE id = ${row.id}`
    if (affectedRows(deleted) !== 1)
      return undefined
    const user = await findUser(tx, row.userId)
    if (!user || !issuedFor(row, user))
      return undefined
    return issueTokens(tx, row.userId, { name: row.name, abilities: row.abilities }, row.pairId ?? undefined)
  })

/** Delete a token and every other token of the same login (also those issued by refreshing it). `false` if there is no such token. */
export async function deleteTokenPair(db: TokenDb, tokenId: number): Promise<boolean> {
  const { tokenTable } = useAuthOptions()
  // Before the transaction: its lock needs the user id
  const { rows } = await db.sql`SELECT * FROM {${tokenTable}} WHERE id = ${tokenId} LIMIT 1`
  const row = rows?.[0]
  if (!row)
    return false
  const userId = String(row.user_id)
  await db.transaction(userId, async (tx) => {
    if (row.pair_id) {
      // `user_id` is indexed, `pair_id` is not
      await tx.sql`DELETE FROM {${tokenTable}} WHERE user_id = ${userId} AND pair_id = ${String(row.pair_id)}`
      return
    }
    await tx.sql`DELETE FROM {${tokenTable}} WHERE id = ${tokenId}`
  })
  return true
}

/** Delete every token of a user */
export const deleteUserTokens = (db: TokenDb, userId: string): Promise<void> =>
  db.transaction(userId, async (tx) => {
    await tx.sql`DELETE FROM {${useAuthOptions().tokenTable}} WHERE user_id = ${userId}`
  })

/** The user's plain-text token (1.x style), `undefined` if there is none or no column for it */
async function findLegacyToken(db: Queryable, userId: string): Promise<string | undefined> {
  const { authTable, tokenField } = useAuthOptions()
  try {
    const { rows } = await db.sql`SELECT {${tokenField}} AS legacy_token FROM {${authTable}} WHERE id = ${userId} LIMIT 1`
    return toStringOrNull(rows?.[0]?.legacy_token) ?? undefined
  }
  catch (error) {
    // Only a missing column is fine. Databases ignore the case of column names.
    const user = await findUser(db, userId)
    if (user && Object.keys(user).some(column => column.toLowerCase() === tokenField.toLowerCase()))
      throw error
    return undefined
  }
}

/**
 * Clear the user's plain-text token (1.x style) in the users table.
 * Throws if that fails, as the token would stay valid. Not for use in a transaction:
 * Postgres aborts it at the first failed query, and failures are expected here.
 */
export async function clearLegacyToken(db: TokenDb, userId: string): Promise<void> {
  const { authTable, legacyTokens, tokenField } = useAuthOptions()
  if (!legacyTokens)
    return
  const token = await findLegacyToken(db, userId)
  if (!token)
    return
  const update = async (value: string | null) => {
    try {
      await db.sql`UPDATE {${authTable}} SET {${tokenField}} = ${value} WHERE id = ${userId}`
      return true
    }
    catch (error) {
      if (isLockTimeout(error))
        throw new Error(`The legacy token of user "${userId}" could not be cleared: the user's row is locked. If your own transaction changed it, revoke the tokens after the COMMIT.`, { cause: error })
      if (value === null)
        return false
      throw error
    }
  }
  // If the column is NOT NULL: it may be UNIQUE too, so not `''` but a random value nobody
  // knows, no longer than the old one to fit the column.
  if (!await update(null))
    await update(generateToken().slice(0, token.length))
}

export const tokenCan = (abilities: string[], ability: string) => abilities.includes('*') || abilities.includes(ability)
