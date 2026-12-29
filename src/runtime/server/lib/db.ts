import type { ModuleOptions } from '../../../module'
import type { TokenDb } from './transaction'
import { createDatabase } from 'db0'
import { useRuntimeConfig } from '#imports'
import { isConnectionError } from './connectionError'
import { ensureTokenTable } from './tokenTable'
import { limitLockWait, withTransactions } from './transaction'

export const useAuthOptions = () => useRuntimeConfig().nuxtTokenAuthentication as Required<ModuleOptions>

const getConnector = async (name: string) => {
  switch (name) {
    case 'mysql':
      return (await import('db0/connectors/mysql2')).default
    case 'postgresql':
      return (await import('db0/connectors/postgresql')).default
    case 'sqlite':
      return (await import('db0/connectors/better-sqlite3')).default
    default:
      throw new Error(`Unsupported database connector: ${name}`)
  }
}

// One database instance per server process. Creating one per request opened a new
// connection (or sqlite file handle) on every request and never closed it.
let dbPromise: Promise<TokenDb> | undefined

const TABLE_RETRY_INTERVAL = 5000
// When to try again to create or update the token table, if that failed
let retryTableAt: number | undefined
let lastTableError: string | undefined

/** Throws only if the connection is lost */
const prepareTable = async (db: TokenDb) => {
  const { connector, tokenTable } = useAuthOptions()
  retryTableAt = undefined
  try {
    await db.exclusive(tx => ensureTokenTable(tx, tokenTable, connector.name))
    lastTableError = undefined
  }
  catch (error) {
    // Nothing works without a connection: reconnect on the next request
    if (isConnectionError(error)) {
      db.dispose().catch(() => {})
      throw error
    }
    // e.g. no CREATE or ALTER permission: legacy tokens keep working, new tokens need the table.
    // Or a temporary problem like a lock, so try again later.
    retryTableAt = Date.now() + TABLE_RETRY_INTERVAL
    if (lastTableError !== String(error)) {
      lastTableError = String(error)
      console.warn(`[nuxt-token-authentication] could not create or update the "${tokenTable}" table`, error)
    }
  }
}

const connect = async () => {
  const { connector: { name, options }, tokenTable } = useAuthOptions()
  const connector = await getConnector(name)
  const database = createDatabase(connector(options))
  const db = withTransactions(database, tokenTable)
  await limitLockWait(database).catch((error) => {
    if (isConnectionError(error)) {
      db.dispose().catch(() => {})
      throw error
    }
    console.warn('[nuxt-token-authentication] could not limit how long queries wait for a lock', error)
  })
  await prepareTable(db)
  return db
}

/** Shares the instance between requests. If it fails, the next request connects again. */
const share = (db: Promise<TokenDb>) => {
  const current: Promise<TokenDb> = db.catch((error) => {
    if (dbPromise === current)
      dbPromise = undefined
    throw error
  })
  dbPromise = current
  return current
}

export const useDb = (): Promise<TokenDb> => {
  if (!dbPromise)
    return share(connect())
  if (retryTableAt !== undefined && Date.now() >= retryTableAt) {
    retryTableAt = undefined // only this request tries, the others wait for it
    return share(dbPromise.then(async (db) => {
      await prepareTable(db)
      return db
    }))
  }
  return dbPromise
}

/**
 * Drop the cached instance if the error means its connection is dead (e.g. MySQL
 * wait_timeout, DB restart); the next request reconnects. Other errors keep it: all
 * requests share it, and clients can cause failed queries.
 */
export const resetDbOnConnectionError = (failed: Promise<TokenDb>, error: unknown) => {
  if (dbPromise === failed && isConnectionError(error)) {
    dbPromise = undefined
    failed.then(db => db.dispose()).catch(() => {})
  }
}

/** Unix epoch seconds */
export const now = () => Math.floor(Date.now() / 1000)
