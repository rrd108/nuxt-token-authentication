export interface User {
  id: number
  name: string
  email: string
  password: string
  email_verified_at?: string
  created_at: string
  updated_at: string
}

export interface PersonalAccessToken {
  id: number
  user_id: string
  /** Shared by the tokens of one login, `null` for tokens issued before 2.0.2 */
  pair_id: string | null
  name: string
  /** SHA-256 hash of the token */
  token: string
  type: 'access' | 'refresh'
  /** JSON array of abilities */
  abilities: string
  /** unix epoch seconds */
  last_used_at: number | null
  /** unix epoch seconds, `null` for no expiry */
  expires_at: number | null
  /** unix epoch seconds */
  created_at: number
}

export interface PasswordResetToken {
  id: number
  email: string
  token: string
  created_at: string
}

export interface MigrationRecord {
  id: number
  version: number
  name: string
  executed_at: string
}

// Database table names
export const TABLES = {
  USERS: 'users',
  PERSONAL_ACCESS_TOKENS: 'personal_access_tokens',
  PASSWORD_RESET_TOKENS: 'password_reset_tokens',
  MIGRATIONS: 'migrations',
} as const

// Token abilities (permissions)
export const TOKEN_ABILITIES = {
  'READ': 'read',
  'WRITE': 'write',
  'DELETE': 'delete',
  'ADMIN': 'admin',
  '*': '*',
} as const

export type TokenAbility = typeof TOKEN_ABILITIES[keyof typeof TOKEN_ABILITIES]
