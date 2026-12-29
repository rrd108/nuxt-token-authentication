import type { Queryable } from './transaction'

export type Dialect = 'sqlite' | 'mysql' | 'postgresql'

const hasPairId = (db: Queryable, table: string) =>
  db.sql`SELECT pair_id FROM {${table}} LIMIT 1`.then(() => true, () => false)

/** Tables created by 2.0.0 and 2.0.1 have no `pair_id` column. Their rows keep `NULL` in it. */
async function ensurePairId(db: Queryable, table: string, dialect: Dialect) {
  if (await hasPairId(db, table))
    return
  const type = dialect === 'sqlite'
    ? 'TEXT'
    : 'VARCHAR(36)'
  try {
    await db.sql`ALTER TABLE {${table}} ADD COLUMN pair_id {${type}}`
  }
  catch (error) {
    // Another server process may have added it in the meantime
    if (await hasPairId(db, table))
      return
    throw new Error(`Creating tokens needs a new column, add it with: ALTER TABLE ${table} ADD COLUMN pair_id ${type} (${error})`, { cause: error })
  }
}

async function createTokenTable(db: Queryable, table: string, dialect: Dialect) {
  const index = `${table}_user_id`

  if (dialect === 'mysql') {
    await db.sql`CREATE TABLE IF NOT EXISTS {${table}} (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      user_id VARCHAR(255) NOT NULL,
      user_created_at VARCHAR(64) NULL,
      pair_id VARCHAR(36) NULL,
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
      pair_id VARCHAR(36),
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
    pair_id TEXT,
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

/**
 * Creates the token table if it does not exist yet, and adds columns missing from
 * a table created by an earlier version. Safe to run on every start.
 *
 * Tokens are stored as SHA-256 hashes, never in plain text.
 * Timestamps are unix epoch seconds, so comparisons work the same on every database.
 */
export async function ensureTokenTable(db: Queryable, table: string, dialect: Dialect = 'sqlite') {
  await createTokenTable(db, table, dialect)
  await ensurePairId(db, table, dialect)
}
