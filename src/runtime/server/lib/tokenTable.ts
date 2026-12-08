import type { Database } from 'db0'

export type Dialect = 'sqlite' | 'mysql' | 'postgresql'

/**
 * Creates the token table if it does not exist yet. Safe to run on every start.
 *
 * Tokens are stored as SHA-256 hashes, never in plain text.
 * Timestamps are unix epoch seconds, so comparisons work the same on every database.
 */
export async function ensureTokenTable(db: Database, table: string, dialect: Dialect = 'sqlite') {
  const index = `${table}_user_id`

  if (dialect === 'mysql') {
    await db.sql`CREATE TABLE IF NOT EXISTS {${table}} (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      user_id VARCHAR(255) NOT NULL,
      user_created_at VARCHAR(64) NULL,
      name VARCHAR(255) NOT NULL,
      token CHAR(64) NOT NULL UNIQUE,
      type VARCHAR(16) NOT NULL DEFAULT 'access',
      abilities TEXT NOT NULL,
      last_used_at BIGINT NULL,
      expires_at BIGINT NULL,
      created_at BIGINT NOT NULL,
      INDEX {${index}} (user_id)
    )`
    return
  }

  if (dialect === 'postgresql') {
    await db.sql`CREATE TABLE IF NOT EXISTS {${table}} (
      id BIGSERIAL PRIMARY KEY,
      user_id VARCHAR(255) NOT NULL,
      user_created_at VARCHAR(64),
      name VARCHAR(255) NOT NULL,
      token CHAR(64) NOT NULL UNIQUE,
      type VARCHAR(16) NOT NULL DEFAULT 'access',
      abilities TEXT NOT NULL,
      last_used_at BIGINT,
      expires_at BIGINT,
      created_at BIGINT NOT NULL
    )`
    await db.sql`CREATE INDEX IF NOT EXISTS {${index}} ON {${table}} (user_id)`
    return
  }

  await db.sql`CREATE TABLE IF NOT EXISTS {${table}} (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    user_created_at TEXT,
    name TEXT NOT NULL,
    token TEXT NOT NULL UNIQUE,
    type TEXT NOT NULL DEFAULT 'access',
    abilities TEXT NOT NULL,
    last_used_at INTEGER,
    expires_at INTEGER,
    created_at INTEGER NOT NULL
  )`
  await db.sql`CREATE INDEX IF NOT EXISTS {${index}} ON {${table}} (user_id)`
}
