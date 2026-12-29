import { createError } from 'h3'
import { describe, expect, it } from 'vitest'
import { BrokenConnectionError, isConnectionError, isLockTimeout } from '../src/runtime/server/lib/connectionError'

// As the drivers throw them. mysql2's promise API drops the `fatal` flag of the original error.
const driverError = (message: string, code?: string) => Object.assign(new Error(message), { code })

describe('isConnectionError', () => {
  it.each([
    [
      'network',
      driverError('read ECONNRESET', 'ECONNRESET'),
    ],
    [
      'network',
      driverError('connect ECONNREFUSED 127.0.0.1:3306', 'ECONNREFUSED'),
    ],
    [
      'mysql',
      driverError('Connection lost: The server closed the connection.', 'PROTOCOL_CONNECTION_LOST'),
    ],
    [
      'mysql',
      driverError('Can\'t add new command when connection is in closed state'),
    ],
    [
      'mysql',
      driverError('The client was disconnected by the server because of inactivity.', 'ER_CLIENT_INTERACTION_TIMEOUT'),
    ],
    [
      'postgresql',
      driverError('Connection terminated unexpectedly'),
    ],
    [
      'postgresql',
      driverError('Client has encountered a connection error and is not queryable'),
    ],
    [
      'postgresql',
      driverError('Client was closed and is not queryable'),
    ],
    [
      'postgresql',
      driverError('terminating connection due to administrator command', '57P01'),
    ],
    [
      'postgresql',
      driverError('connection failure', '08006'),
    ],
    [
      'sqlite',
      new TypeError('The database connection is not open'),
    ],
    [
      'sqlite',
      driverError('disk I/O error', 'SQLITE_IOERR_READ'),
    ],
    [
      'transaction',
      new BrokenConnectionError('could not be rolled back'),
    ],
    [
      'wrapped',
      new Error('Creating tokens needs a new column', {
        cause: driverError('read ECONNRESET', 'ECONNRESET'),
      }),
    ],
  ])('is true for a lost connection (%s): %s', (_, error) => {
    expect(isConnectionError(error)).toBe(true)
  })

  it.each([
    [
      'sqlite',
      driverError('no such table: personal_access_tokens', 'SQLITE_ERROR'),
    ],
    [
      'sqlite',
      driverError('database is locked', 'SQLITE_BUSY'),
    ],
    [
      'sqlite',
      new TypeError('SQLite3 can only bind numbers, strings, bigints, buffers, and null'),
    ],
    [
      'mysql',
      driverError('Illegal mix of collations', 'ER_CANT_AGGREGATE_2COLLATIONS'),
    ],
    [
      'mysql',
      driverError('Table \'app.tokens\' doesn\'t exist', 'ER_NO_SUCH_TABLE'),
    ],
    [
      'postgresql',
      driverError('invalid byte sequence for encoding "UTF8": 0x00', '22021'),
    ],
    [
      'postgresql',
      driverError('relation "tokens" does not exist', '42P01'),
    ],
    [
      'http',
      createError({ statusCode: 401, statusMessage: 'Invalid refresh token' }),
    ],
    [
      'http',
      createError({ statusCode: 500, statusMessage: 'createToken: no user' }),
    ],
    ['not an error', undefined],
    ['not an error', 'ECONNRESET'],
  ])('is false for anything else (%s): %s', (_, error) => {
    expect(isConnectionError(error)).toBe(false)
  })

  it('is false when a query error quotes a token that reads like a connection error', () => {
    expect(isConnectionError(driverError('invalid input syntax for type uuid: "Connection terminated"', '22P02'))).toBe(false)
    expect(isConnectionError(driverError('Connection terminated', '22P02'))).toBe(false)
    expect(isConnectionError(driverError('bad value: Connection terminated'))).toBe(false)
  })
})

describe('isLockTimeout', () => {
  it.each(['55P03', 'ER_LOCK_WAIT_TIMEOUT', 'SQLITE_BUSY'])('is true for %s', (code) => {
    expect(isLockTimeout(driverError('lock timeout', code))).toBe(true)
  })

  it('is false for other errors', () => {
    expect(isLockTimeout(driverError('Column \'token\' cannot be null', 'ER_BAD_NULL_ERROR'))).toBe(false)
    expect(isLockTimeout(undefined)).toBe(false)
  })
})
