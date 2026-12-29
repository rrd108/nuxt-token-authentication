import type { Database } from 'db0'
import { BrokenConnectionError } from './connectionError'

/** Runs queries: the shared connection, or an open transaction on it */
export type Queryable = Pick<Database, 'sql'>

export interface TokenDb extends Queryable {
  /**
   * Run `fn` in a transaction that holds the lock of the user's tokens, so changes to
   * them (rotation, revocation) happen one after the other, also across server processes.
   * Use only the passed `tx` inside `fn`: queries on the `TokenDb` wait for it to finish.
   */
  transaction: <T>(userId: string, fn: (tx: Queryable) => Promise<T>) => Promise<T>
  /** Run `fn` between transactions, with other queries waiting for it. Use only the passed `db` inside it. */
  exclusive: <T>(fn: (db: Queryable) => Promise<T>) => Promise<T>
  dispose: () => Promise<void>
}

/**
 * Let queries on this connection wait at most 5 seconds for a lock. All requests share the
 * connection, and Postgres would wait forever, e.g. for the row of a user that the app
 * changed in a transaction which itself waits for `revokeAllTokens`.
 */
export async function limitLockWait(db: Pick<Database, 'dialect' | 'sql'>) {
  switch (db.dialect) {
    case 'mysql':
      // Rows, then tables (for ALTER TABLE)
      await db.sql`SET SESSION innodb_lock_wait_timeout = 5`
      await db.sql`SET SESSION lock_wait_timeout = 5`
      return
    case 'postgresql':
      await db.sql`SET lock_timeout = '5s'`
  }
}

async function begin(db: Database) {
  switch (db.dialect) {
    case 'mysql':
      await db.sql`BEGIN`
      return
    case 'postgresql':
      // Read committed: the queries after the lock have to see what its previous holder committed
      await db.sql`BEGIN ISOLATION LEVEL READ COMMITTED`
      return
    default:
      // Takes the write lock of the whole database now, not at the first write
      await db.sql`BEGIN IMMEDIATE`
  }
}

async function lockUserTokens(db: Database, table: string, userId: string) {
  switch (db.dialect) {
    case 'mysql':
      // Also locks the gaps between the rows, so it covers tokens that are about to be inserted
      await db.sql`SELECT id FROM {${table}} WHERE user_id = ${userId} FOR UPDATE`
      return
    case 'postgresql':
      // Row locks do not cover rows inserted while waiting for them
      await db.sql`SELECT pg_advisory_xact_lock(hashtext(${`${table}:${userId}`}))`
  }
}

/**
 * db0 has no transactions, and all requests share one connection: a plain `BEGIN` would
 * pull the queries of other requests into the transaction. Here they wait until it ends.
 */
export function withTransactions(db: Database, table: string): TokenDb {
  // Settles when the last queued transaction has ended, never rejects
  let idle: Promise<unknown> = Promise.resolve()

  const run = async <T>(userId: string, fn: (tx: Queryable) => Promise<T>): Promise<T> => {
    // Outside the `try`: if this fails (e.g. sqlite is locked) there is nothing to roll back
    await begin(db)
    try {
      await lockUserTokens(db, table, userId)
      const result = await fn(db)
      await db.sql`COMMIT`
      return result
    }
    catch (error) {
      await db.sql`ROLLBACK`.catch((rollbackError) => {
        // The state of the connection is unknown: the caller has to reconnect
        throw new BrokenConnectionError(`Token transaction failed (${error}) and could not be rolled back (${rollbackError})`)
      })
      throw error
    }
  }

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const result = idle.then(task)
    idle = result.catch(() => {})
    return result
  }

  return {
    sql: async (strings, ...values) => {
      await idle
      return db.sql(strings, ...values)
    },
    transaction: (userId, fn) => enqueue(() => run(userId, fn)),
    exclusive: fn => enqueue(() => fn(db)),
    dispose: () => db.dispose(),
  }
}

/** Number of rows a write changed. Each connector returns it under a different name. */
export const affectedRows = (result: unknown): number => {
  const { changes, affectedRows: affected, rowCount } = result as Record<string, number | undefined>
  return Number(changes ?? affected ?? rowCount ?? 0)
}
