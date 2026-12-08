import type { Database } from 'db0'
import type { CreateTokenOptions, IssuedTokens } from '../types'
import { createHash, randomBytes } from 'node:crypto'
import { now, useAuthOptions } from './db'

export type TokenType = 'access' | 'refresh'

export interface TokenRow {
  id: number
  userId: string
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

export const isExpired = (row: TokenRow) => row.expiresAt !== null && row.expiresAt <= now()

export async function findToken(db: Database, plainToken: string, type: TokenType): Promise<TokenRow | undefined> {
  const { tokenTable } = useAuthOptions()
  const { rows } = await db.sql`SELECT * FROM {${tokenTable}} WHERE token = ${hashToken(plainToken)} AND type = ${type} LIMIT 1`
  const row = rows?.[0]
  if (!row)
    return undefined
  return {
    id: Number(row.id),
    userId: String(row.user_id),
    name: String(row.name),
    type: row.type as TokenType,
    abilities: parseAbilities(row.abilities),
    lastUsedAt: toNumberOrNull(row.last_used_at),
    expiresAt: toNumberOrNull(row.expires_at),
  }
}

async function insertToken(db: Database, userId: string, name: string, type: TokenType, abilities: string[], lifetime: number | null) {
  const { tokenTable } = useAuthOptions()
  const token = generateToken()
  const createdAt = now()
  const expiresAt = lifetime
    ? createdAt + lifetime
    : null
  await db.sql`INSERT INTO {${tokenTable}} (user_id, name, token, type, abilities, expires_at, created_at)
    VALUES (${userId}, ${name}, ${hashToken(token)}, ${type}, ${JSON.stringify(abilities)}, ${expiresAt}, ${createdAt})`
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

  // Clean up this user's expired tokens while we are here
  await db.sql`DELETE FROM {${config.tokenTable}} WHERE user_id = ${id} AND expires_at IS NOT NULL AND expires_at <= ${now()}`

  const access = await insertToken(db, id, name, 'access', abilities, lifetime)
  const issued: IssuedTokens = { token: access.token, expiresAt: access.expiresAt, abilities }

  if (withRefresh) {
    const refresh = await insertToken(db, id, name, 'refresh', abilities, config.refreshTokenExpiration)
    issued.refreshToken = refresh.token
    issued.refreshExpiresAt = refresh.expiresAt
  }
  return issued
}

export const tokenCan = (abilities: string[], ability: string) => abilities.includes('*') || abilities.includes(ability)
