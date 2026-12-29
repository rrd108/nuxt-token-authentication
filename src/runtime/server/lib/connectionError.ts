/** The connection is in an unknown state and must not be used again */
export class BrokenConnectionError extends Error {
  override name = 'BrokenConnectionError'
}

const CONNECTION_CODES = new Set([
  // Network
  'ECONNABORTED',
  'ECONNREFUSED',
  'ECONNRESET',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EPIPE',
  'ETIMEDOUT',
  // MySQL, MariaDB
  'ER_CLIENT_INTERACTION_TIMEOUT',
  'ER_CON_COUNT_ERROR',
  'ER_CONNECTION_KILLED',
  'ER_NEW_ABORTING_CONNECTION',
  'ER_NORMAL_SHUTDOWN',
  'ER_SERVER_SHUTDOWN',
  'ER_SESSION_WAS_KILLED',
  // PostgreSQL: too many connections, idle in transaction timeout, shutdown, crash, starting up, idle session timeout
  '53300',
  '25P03',
  '57P01',
  '57P02',
  '57P03',
  '57P05',
  // SQLite
  'SQLITE_NOTADB',
  'SQLITE_READONLY_DBMOVED',
])

// mysql2 protocol errors, PostgreSQL class 08 (connection exception), SQLite file errors
const CONNECTION_CODE_PATTERN = /^(?:PROTOCOL_\w+|08[0-9A-Z]{3}|SQLITE_(?:IOERR|CANTOPEN)(?:_\w+)?)$/

// Errors the drivers throw without a code
const CONNECTION_MESSAGES = new Set([
  // mysql2
  'Can\'t add new command when connection is in closed state',
  'Can\'t write in closed state',
  // pg
  'Client has encountered a connection error and is not queryable',
  'Client was closed and is not queryable',
  'Connection terminated',
  'Connection terminated unexpectedly',
  'Query read timeout',
  'timeout expired',
  // better-sqlite3
  'The database connection is not open',
])

const LOCK_TIMEOUT_CODES = new Set(['55P03', 'ER_LOCK_WAIT_TIMEOUT', 'SQLITE_BUSY'])

/** Whether the query gave up waiting for a lock that another connection holds */
export const isLockTimeout = (error: unknown): boolean =>
  error instanceof Error && LOCK_TIMEOUT_CODES.has((error as { code?: string }).code ?? '')

/**
 * Whether the error means that the database connection is lost or unusable, as opposed to
 * a failed query. Clients can cause failed queries (e.g. a token the column's encoding
 * cannot represent), so those must not close the connection every request shares.
 */
export const isConnectionError = (error: unknown): boolean => {
  if (!(error instanceof Error))
    return false
  if (error instanceof BrokenConnectionError)
    return true
  const { code } = error as { code?: unknown }
  // Messages can quote the client's input: only trust them, as a whole, if there is no code
  const matches = typeof code === 'string'
    ? CONNECTION_CODES.has(code) || CONNECTION_CODE_PATTERN.test(code)
    : CONNECTION_MESSAGES.has(error.message)
  return matches || isConnectionError(error.cause)
}
