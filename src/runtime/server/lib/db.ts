import type { ModuleOptions } from '../../../module'
import type { TokenDb } from './transaction'
import { createDatabase } from 'db0'
import { useRuntimeConfig } from '#imports'
import { isConnectionError } from './connectionError'
import { ensureTokenTable } from './tokenTable'
import { withTransactions } from './transaction'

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

export const useDb = (): Promise<TokenDb> => {
  if (!dbPromise) {
    const options = useAuthOptions()
    const current: Promise<TokenDb> = getConnector(options.connector.name)
      .then(async (connector) => {
        const db = createDatabase(connector(options.connector.options))
        try {
          await ensureTokenTable(db, options.tokenTable, options.connector.name)
        }
        catch (error) {
          // Nothing works without a connection: retry on the next request, or the table
          // would stay missing until a restart
          if (isConnectionError(error)) {
            db.dispose().catch(() => {})
            throw error
          }
          // e.g. no CREATE or ALTER permission: legacy tokens keep working, new tokens need the table
          console.warn(`[nuxt-token-authentication] could not create or update the "${options.tokenTable}" table`, error)
        }
        return withTransactions(db, options.tokenTable)
      })
      .catch((error) => {
        if (dbPromise === current)
          dbPromise = undefined // allow a retry on the next request
        throw error
      })
    dbPromise = current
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
