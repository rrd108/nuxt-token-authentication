import type { Database } from 'db0'
import type { CreateTokenOptions, IssuedTokens } from '../types'
import { createHash, randomBytes } from 'node:crypto'
import { createError } from 'h3'
import { now, useAuthOptions } from './db'

export type TokenType = 'access' | 'refresh'

export interface TokenRow {
  id: number
  userId: string
  /** The user's `created_at` when the token was issued, see `userStamp` */
  userCreatedAt: string | null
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

export async function findUser(db: Database, userId: string): Promise<Record<string, unknown> | undefined> {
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
export const issuedFor = (row: TokenRow, user: Record<string, unknown>) =>
  row.userCreatedAt === null || row.userCreatedAt === userStamp(user)

export async function findToken(db: Database, plainToken: string, type: TokenType): Promise<TokenRow | undefined> {
  const { tokenTable } = useAuthOptions()
  const { rows } = await db.sql`SELECT * FROM {${tokenTable}} WHERE token = ${hashToken(plainToken)} AND type = ${type} LIMIT 1`
  const row = rows?.[0]
  if (!row)
    return undefined
  return {
    id: Number(row.id),
    userId: String(row.user_id),
    userCreatedAt: row.user_created_at === null || row.user_created_at === undefined
      ? null
      : String(row.user_created_at),
    name: String(row.name),
    type: row.type as TokenType,
    abilities: parseAbilities(row.abilities),
    lastUsedAt: toNumberOrNull(row.last_used_at),
    expiresAt: toNumberOrNull(row.expires_at),
  }
}

async function insertToken(db: Database, userId: string, userCreatedAt: string | null, name: string, type: TokenType, abilities: string[], lifetime: number | null) {
  const { tokenTable } = useAuthOptions()
  const token = generateToken()
  const createdAt = now()
  const expiresAt = lifetime
    ? createdAt + lifetime
    : null
  await db.sql`INSERT INTO {${tokenTable}} (user_id, user_created_at, name, token, type, abilities, expires_at, created_at)
    VALUES (${userId}, ${userCreatedAt}, ${name}, ${hashToken(token)}, ${type}, ${JSON.stringify(abilities)}, ${expiresAt}, ${createdAt})`
  return {
    token,
    expiresAt: toDate(expiresAt),
  }
}

export async function issueTokens(db: Database, userId: string | number, options: CreateTokenOptions = {}): Promise<IssuedTokens> {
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

  const access = await insertToken(db, id, stamp, name, 'access', abilities, lifetime)
  const issued: IssuedTokens = { token: access.token, expiresAt: access.expiresAt, abilities }

  if (withRefresh) {
    const refresh = await insertToken(db, id, stamp, name, 'refresh', abilities, config.refreshTokenExpiration)
    issued.refreshToken = refresh.token
    issued.refreshExpiresAt = refresh.expiresAt
  }
  return issued
}

export const tokenCan = (abilities: string[], ability: string) => abilities.includes('*') || abilities.includes(ability)
