import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { setup, url } from '@nuxt/test-utils/e2e'
import { createDatabase } from 'db0'
import sqlite from 'db0/connectors/better-sqlite3'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { request } from './utils/http'

const db = createDatabase(sqlite({ path: './test/data/tokens.sqlite3' }))
const now = () => Math.floor(Date.now() / 1000)
const sha256 = (token: string) => createHash('sha256').update(token).digest('hex')

beforeAll(async () => {
  await db.sql`DROP TABLE IF EXISTS personal_access_tokens`
  await db.sql`DROP TABLE IF EXISTS users`
  // COLLATE RTRIM ignores trailing spaces like MySQL's PAD SPACE collations: there `' ' = ''`
  await db.sql`CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, email TEXT, password TEXT, token TEXT COLLATE RTRIM, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`
  await db.sql`INSERT INTO users (id, name, email, password, token) VALUES (1, 'Gauranga', 'g@example.com', 'secret-hash', 'legacy-token-1')`
  await db.sql`INSERT INTO users (id, name, email, password, token) VALUES (2, 'Nitai', 'n@example.com', 'secret-hash', NULL)`
  // Empty string instead of NULL in the legacy column
  await db.sql`INSERT INTO users (id, name, email, password, token) VALUES (9, 'Jagai', 'j@example.com', 'secret-hash', '')`

  // The token table as 2.0.0 and 2.0.1 created it, with two logins: the module has to upgrade it
  await db.sql`CREATE TABLE personal_access_tokens (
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
  for (const login of ['old-login-a', 'old-login-b']) {
    for (const type of ['access', 'refresh']) {
      await db.sql`INSERT INTO personal_access_tokens (user_id, name, token, type, abilities, expires_at, created_at)
        VALUES ('1', 'default', ${sha256(`${login}-${type}`)}, ${type}, '["read"]', ${now() + 3600}, ${now()})`
    }
  }
})
afterAll(async () => {
  await db.sql`DROP TABLE IF EXISTS personal_access_tokens`
  await db.sql`DROP TABLE IF EXISTS users`
})

const login = async (body: Record<string, unknown> = {}) => {
  const res = await request('POST', '/api/login', {
    body: { userId: 1, ...body },
  })
  expect(res.status).toBe(200)
  return res
}
const withToken = (token: string) => ({
  headers: { Token: token },
})
const refresh = (refreshToken: string) => request('POST', '/api/refresh', {
  body: { refreshToken },
})

describe('tokens', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('./fixtures/tokens', import.meta.url)),
  })

  describe('access tokens', () => {
    it('authenticates with a created token and exposes the user without password', async () => {
      const { body: tokens } = await login()
      const res = await request('GET', '/api/me', withToken(tokens.token))
      expect(res.status).toBe(200)
      expect(res.body.user).toMatchObject({ id: 1, name: 'Gauranga' })
      expect(res.body.user).not.toHaveProperty('password')
      expect(res.body).toMatchObject({ via: 'header', legacy: false })
    })

    it('hides password, the legacy token column and hiddenUserColumns from the user', async () => {
      const { body: tokens } = await login()
      const fresh = await request('GET', '/api/me', withToken(tokens.token))
      const legacy = await request('GET', '/api/me', withToken('legacy-token-1'))
      for (const res of [fresh, legacy]) {
        expect(res.body.user).toHaveProperty('name')
        for (const column of ['password', 'token', 'email'])
          expect(res.body.user, column).not.toHaveProperty(column)
      }
    })

    it('does not let a deleted user\'s tokens in when a new user gets the same id', async () => {
      await db.sql`INSERT INTO users (id, name, created_at) VALUES (5, 'Deleted', '2026-01-01 10:00:00')`
      const { body: tokens } = await login({ userId: 5 })
      expect((await request('GET', '/api/me', withToken(tokens.token))).status).toBe(200)

      // sqlite gives the highest deleted id to the next new user
      await db.sql`DELETE FROM users WHERE id = 5`
      await db.sql`INSERT INTO users (id, name, created_at) VALUES (5, 'Newcomer', '2026-02-01 10:00:00')`

      expect((await request('GET', '/api/me', withToken(tokens.token))).status).toBe(401)
      const refresh = await request('POST', '/api/refresh', {
        body: { refreshToken: tokens.refreshToken },
      })
      expect(refresh.status).toBe(401)
      await db.sql`DELETE FROM users WHERE id = 5`
    })

    it('refuses to create a token for an unknown user', async () => {
      const res = await request('POST', '/api/login', {
        body: { userId: 999 },
      })
      expect(res.status).toBe(500)
      expect(await db.sql`SELECT * FROM personal_access_tokens WHERE user_id = '999'`).toMatchObject({ rows: [] })
    })

    it('stores only the SHA-256 hash of the token', async () => {
      const { body: tokens } = await login()
      const hash = createHash('sha256').update(tokens.token).digest('hex')
      const { rows } = await db.sql`SELECT token FROM personal_access_tokens WHERE token IN (${hash}, ${tokens.token})`
      expect(rows).toEqual([
        { token: hash },
      ])
    })

    it('rejects an expired token', async () => {
      const { body: tokens } = await login()
      const hash = createHash('sha256').update(tokens.token).digest('hex')
      await db.sql`UPDATE personal_access_tokens SET expires_at = ${now() - 1} WHERE token = ${hash}`
      const res = await request('GET', '/api/me', withToken(tokens.token))
      expect(res.status).toBe(401)
      expect(res.statusMessage).toBe('Token expired')
    })

    it('uses tokenExpiration by default and supports tokens without expiry', async () => {
      const { body: tokens } = await login()
      const expiresIn = (new Date(tokens.expiresAt).getTime() - Date.now()) / 1000
      expect(expiresIn).toBeGreaterThan(3500)
      expect(expiresIn).toBeLessThanOrEqual(3600)

      const { body: forever } = await login({ expiresIn: 0 })
      expect(forever.expiresAt).toBeNull()
      expect((await request('GET', '/api/me', withToken(forever.token))).status).toBe(200)
    })

    it('rejects a token whose user was deleted', async () => {
      await db.sql`INSERT INTO users (id, name, email, password) VALUES (3, 'Temp', 't@example.com', 'x')`
      const { body: tokens } = await login({ userId: 3 })
      await db.sql`DELETE FROM users WHERE id = 3`
      expect((await request('GET', '/api/me', withToken(tokens.token))).status).toBe(401)
    })

    it('revokes the current token on logout', async () => {
      const { body: tokens } = await login()
      const res = await request('POST', '/api/logout', withToken(tokens.token))
      expect(res.body).toEqual({ revoked: true })
      expect((await request('GET', '/api/me', withToken(tokens.token))).status).toBe(401)
    })

    it('revokes the refresh token of the same login on logout', async () => {
      const { body: tokens } = await login()
      const { body: otherDevice } = await login()
      await request('POST', '/api/logout', withToken(tokens.token))

      expect((await refresh(tokens.refreshToken)).status).toBe(401)
      // Other logins of the user are not affected
      expect((await request('GET', '/api/me', withToken(otherDevice.token))).status).toBe(200)
      expect((await refresh(otherDevice.refreshToken)).status).toBe(200)
    })

    it('still revokes the current refresh token when logging out after a refresh', async () => {
      const { body: tokens } = await login()
      const { body: rotated } = await refresh(tokens.refreshToken)

      // The access token from before the refresh belongs to the same login
      await request('POST', '/api/logout', withToken(tokens.token))

      expect((await request('GET', '/api/me', withToken(rotated.token))).status).toBe(401)
      expect((await refresh(rotated.refreshToken)).status).toBe(401)
    })

    it('still accepts legacy tokens from the users table', async () => {
      const res = await request('GET', '/api/me', withToken('legacy-token-1'))
      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({
        legacy: true,
        tokenId: null,
        abilities: ['*'],
      })
    })
  })

  describe('listing and revoking single tokens', () => {
    const list = async (userId: number) => (await request('POST', '/api/list-tokens', {
      body: { userId },
    })).body as Record<string, unknown>[]
    const revoke = async (id: unknown) => (await request('POST', '/api/revoke-one', {
      body: { id },
    })).body

    it('lists the access tokens of the user without their hashes', async () => {
      await db.sql`INSERT INTO users (id, name) VALUES (30, 'Rupa')`
      expect(await list(30)).toEqual([])
      const { body: first } = await login({ userId: 30, name: 'Laptop', expiresIn: 0 })
      await login({
        userId: 30,
        name: 'Agent',
        abilities: ['read'],
      })
      await request('GET', '/api/me', withToken(first.token))

      const tokens = await list(30)
      expect(tokens.map(({ name, abilities }) => ({ name, abilities }))).toEqual([
        {
          name: 'Agent',
          abilities: ['read'],
        },
        {
          name: 'Laptop',
          abilities: ['read', 'write'],
        },
      ])
      expect(Object.keys(tokens[0]!).sort()).toEqual([
        'abilities',
        'createdAt',
        'expiresAt',
        'id',
        'lastUsedAt',
        'name',
      ])
      expect(tokens[0]!.lastUsedAt).toBeNull()
      expect(tokens[1]!.expiresAt).toBeNull()
      for (const time of [tokens[1]!.lastUsedAt, tokens[1]!.createdAt])
        expect(Math.abs(new Date(String(time)).getTime() - Date.now())).toBeLessThan(60_000)
    })

    it('does not list the tokens of a deleted user with the same id', async () => {
      await db.sql`INSERT INTO users (id, name, created_at) VALUES (31, 'Deleted', '2026-01-01 10:00:00')`
      await login({ userId: 31 })
      expect(await list(31)).toHaveLength(1)
      await db.sql`UPDATE users SET created_at = '2026-02-01 10:00:00' WHERE id = 31`
      expect(await list(31)).toEqual([])
    })

    it('revokes one token with its refresh token and keeps the others', async () => {
      await db.sql`INSERT INTO users (id, name) VALUES (32, 'Sanatana')`
      const { body: kept } = await login({ userId: 32, name: 'Kept' })
      const { body: revoked } = await login({ userId: 32, name: 'Revoked' })
      const { id } = (await list(32)).find(({ name }) => name === 'Revoked')!

      expect(await revoke(id)).toEqual({ revoked: true })
      expect((await request('GET', '/api/me', withToken(revoked.token))).status).toBe(401)
      expect((await refresh(revoked.refreshToken)).status).toBe(401)
      expect((await request('GET', '/api/me', withToken(kept.token))).status).toBe(200)
      expect((await list(32)).map(({ name }) => name)).toEqual(['Kept'])
      expect(await revoke(id)).toEqual({ revoked: false })
    })
  })

  describe('revoking legacy tokens', () => {
    const status = async (token: string) => (await request('GET', '/api/me', withToken(token))).status

    it('revokes the legacy token used for the request on logout', async () => {
      await db.sql`INSERT INTO users (id, name, token) VALUES (20, 'Advaita', 'legacy-token-20'), (21, 'Gadadhara', 'legacy-token-21')`

      const res = await request('POST', '/api/logout', withToken('legacy-token-20'))
      expect(res.body).toEqual({ revoked: true })
      expect(await status('legacy-token-20')).toBe(401)
      // Other users are not affected
      expect(await status('legacy-token-21')).toBe(200)
    })

    it('revokes the legacy token of the user with revokeAllTokens', async () => {
      await db.sql`INSERT INTO users (id, name, token) VALUES (22, 'Srivasa', 'legacy-token-22'), (23, 'Haridasa', 'legacy-token-23')`
      const { body: tokens } = await login({ userId: 22 })

      const res = await request('POST', '/api/revoke-all', {
        body: { userId: 22 },
      })
      expect(res.status).toBe(200)
      expect(await status('legacy-token-22')).toBe(401)
      expect(await status(tokens.token)).toBe(401)
      expect(await status('legacy-token-23')).toBe(200)
    })

    it('revokes the other tokens when the legacy column does not exist', async () => {
      await db.sql`INSERT INTO users (id, name, token) VALUES (26, 'Vasudeva', 'legacy-token-26')`
      const { body: tokens } = await login({ userId: 26 })
      await db.sql`ALTER TABLE users RENAME COLUMN token TO other`
      try {
        const res = await request('POST', '/api/revoke-all', {
          body: { userId: 26 },
        })
        expect(res.status).toBe(200)
        expect(await status(tokens.token)).toBe(401)
      }
      finally {
        await db.sql`ALTER TABLE users RENAME COLUMN other TO token`
      }
    })

    it('works when the legacy column is NOT NULL and UNIQUE', async () => {
      await db.sql`ALTER TABLE users RENAME TO users_original`
      try {
        await db.sql`CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, token TEXT NOT NULL UNIQUE)`
        await db.sql`INSERT INTO users (id, name, token) VALUES (24, 'Murari', 'legacy-token-24'), (25, 'Mukunda', 'legacy-token-25')`

        for (const id of [24, 25]) {
          const res = await request('POST', '/api/logout', withToken(`legacy-token-${id}`))
          expect(res.body).toEqual({ revoked: true })
          expect(await status(`legacy-token-${id}`)).toBe(401)
        }
      }
      finally {
        await db.sql`DROP TABLE IF EXISTS users`
        await db.sql`ALTER TABLE users_original RENAME TO users`
      }
    })
  })

  describe('tokens issued before the upgrade to token pairs', () => {
    it('keep working, and logout revokes only the token used', async () => {
      expect((await request('GET', '/api/me', withToken('old-login-a-access'))).status).toBe(200)

      const res = await request('POST', '/api/logout', withToken('old-login-a-access'))
      expect(res.body).toEqual({ revoked: true })
      expect((await request('GET', '/api/me', withToken('old-login-a-access'))).status).toBe(401)
      expect((await request('GET', '/api/me', withToken('old-login-b-access'))).status).toBe(200)
    })

    it('become a pair on the next refresh', async () => {
      const { status, body: rotated } = await refresh('old-login-b-refresh')
      expect(status).toBe(200)

      await request('POST', '/api/logout', withToken(rotated.token))
      expect((await refresh(rotated.refreshToken)).status).toBe(401)
    })
  })

  describe('blank and malformed tokens', () => {
    it('does not let a whitespace cookie reach a user with an empty legacy token', async () => {
      for (const cookie of ['auth_token=%20', 'auth_token=%20%20%20', 'auth_token=%09']) {
        const res = await request('GET', '/api/me', {
          headers: { Cookie: cookie },
        })
        expect(res.status, cookie).toBe(401)
      }
    })

    it('rejects short and blank-looking header tokens', async () => {
      for (const token of ['abc', 'legacy', '\u00A0\u00A0\u00A0\u00A0\u00A0\u00A0\u00A0\u00A0']) {
        const res = await request('GET', '/api/me', withToken(token))
        expect(res.status, JSON.stringify(token)).toBe(401)
      }
    })

    it('rejects blank, short and non-text refresh tokens with 401', async () => {
      for (const refreshToken of [
        '',
        '   ',
        'short',
        42,
        {},
        [
          'x'.repeat(43),
        ],
        null,
      ]) {
        const res = await request('POST', '/api/refresh', {
          body: { refreshToken },
        })
        expect(res.status, JSON.stringify(refreshToken)).toBe(401)
      }
    })
  })

  describe('refresh tokens', () => {
    it('cannot be used as an access token', async () => {
      const { body: tokens } = await login()
      expect((await request('GET', '/api/me', withToken(tokens.refreshToken))).status).toBe(401)
    })

    it('rotates: issues a new pair and the used refresh token stops working', async () => {
      const { body: tokens } = await login({
        abilities: ['read'],
      })
      const first = await request('POST', '/api/refresh', {
        body: { refreshToken: tokens.refreshToken },
      })
      expect(first.status).toBe(200)
      expect(first.body.abilities).toEqual(['read'])
      expect((await request('GET', '/api/me', withToken(first.body.token))).status).toBe(200)

      const reused = await request('POST', '/api/refresh', {
        body: { refreshToken: tokens.refreshToken },
      })
      expect(reused.status).toBe(401)
    })

    it('rejects an expired refresh token', async () => {
      const { body: tokens } = await login()
      const hash = createHash('sha256').update(tokens.refreshToken).digest('hex')
      await db.sql`UPDATE personal_access_tokens SET expires_at = ${now() - 1} WHERE token = ${hash}`
      expect((await request('POST', '/api/refresh', {
        body: { refreshToken: tokens.refreshToken },
      })).status).toBe(401)
    })

    it('is not issued when refresh is false', async () => {
      const { body: tokens } = await login({ refresh: false })
      expect(tokens.refreshToken).toBeUndefined()
    })
  })

  describe('concurrent requests', () => {
    /** Runs the operations at the same moment, authenticated with the access token of the login */
    const race = async (tokens: { token: string, refreshToken: string }, operations: string[]) => {
      const { status, body } = await request('POST', '/api/race', {
        ...withToken(tokens.token),
        body: { refreshToken: tokens.refreshToken, operations },
      })
      expect(status).toBe(200)
      return body as { status: number, body?: any }[]
    }

    it('lets only one of several refreshes with the same token succeed', async () => {
      const { body: tokens } = await login()
      const results = await race(tokens, ['refresh', 'refresh', 'refresh'])

      expect(results.map(({ status }) => status).sort()).toEqual([200, 401, 401])
      const { body: rotated } = results.find(({ status }) => status === 200)!
      expect((await request('GET', '/api/me', withToken(rotated.token))).status).toBe(200)
      expect((await refresh(rotated.refreshToken)).status).toBe(200)
    })

    it.each([
      ['logout', 'refresh'],
      ['refresh', 'logout'],
      ['revokeAll', 'refresh'],
      ['refresh', 'revokeAll'],
    ])('leaves no live tokens when %s and %s overlap', async (...operations) => {
      const { body: tokens } = await login()
      const results = await race(tokens, operations)

      const refreshed = results[operations.indexOf('refresh')]!
      const revoked = results[1 - operations.indexOf('refresh')]!
      expect(revoked.status).toBe(200)
      expect([200, 401]).toContain(refreshed.status)
      for (const pair of [tokens, refreshed.body].filter(Boolean)) {
        expect((await request('GET', '/api/me', withToken(pair.token))).status).toBe(401)
        expect((await refresh(pair.refreshToken)).status).toBe(401)
      }
    })
  })

  describe('shared database instance', () => {
    const instance = async (failWith?: { message: string, code?: string }) => {
      const { status, body } = await request('POST', '/api/db-instance', {
        body: { failWith },
      })
      expect(status).toBe(200)
      return body.id as number
    }

    it('is kept when the refresh token is not a string', async () => {
      const before = await instance()
      for (const refreshToken of [
        42,
        {},
        [
          'x'.repeat(43),
        ],
        null,
      ]) {
        const res = await request('POST', '/api/refresh', {
          body: { refreshToken },
        })
        expect(res.status, JSON.stringify(refreshToken)).toBe(401)
        expect(await instance(), JSON.stringify(refreshToken)).toBe(before)
      }
    })

    it('is kept when a query fails for another reason than the connection', async () => {
      const before = await instance()
      await db.sql`ALTER TABLE personal_access_tokens RENAME TO tokens_original`
      await db.sql`ALTER TABLE users RENAME COLUMN token TO other`
      try {
        // Middleware: the lookups of new and legacy tokens both fail
        expect((await request('GET', '/api/me', withToken('some-unknown-token'))).status).toBe(401)
        expect(await instance()).toBe(before)
        // Auth helpers
        expect((await refresh('some-unknown-token')).status).toBe(500)
        expect(await instance()).toBe(before)
      }
      finally {
        // A reset would have created a new, empty token table
        await db.sql`DROP TABLE IF EXISTS personal_access_tokens`
        await db.sql`ALTER TABLE tokens_original RENAME TO personal_access_tokens`
        await db.sql`ALTER TABLE users RENAME COLUMN other TO token`
      }
    })

    it('is kept when a transaction cannot start because the database is locked', async () => {
      const { body: tokens } = await login()
      const before = await instance()
      await db.sql`BEGIN IMMEDIATE`
      try {
        expect((await refresh(tokens.refreshToken)).status).toBe(500)
      }
      finally {
        await db.sql`ROLLBACK`
      }
      expect(await instance()).toBe(before)
      expect((await refresh(tokens.refreshToken)).status).toBe(200)
    }, 15_000)

    it('adds the missing column later when the database was locked on the first try', async () => {
      await db.sql`ALTER TABLE personal_access_tokens RENAME TO tokens_original`
      try {
        // As 2.0.1 created it, without `pair_id`
        await db.sql`CREATE TABLE personal_access_tokens (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL,
          user_created_at TEXT, name TEXT NOT NULL, token TEXT NOT NULL UNIQUE, type TEXT NOT NULL DEFAULT 'access',
          abilities TEXT NOT NULL, last_used_at INTEGER, expires_at INTEGER, created_at INTEGER NOT NULL)`
        // Lose the connection, so the next request connects and upgrades the table
        await instance({ message: 'read ECONNRESET', code: 'ECONNRESET' })
        await request('GET', '/api/me', withToken('some-unknown-token'))

        await db.sql`BEGIN IMMEDIATE`
        let before: number
        try {
          before = await instance()
        }
        finally {
          await db.sql`ROLLBACK`
        }
        await expect.poll(async () => (await request('POST', '/api/login', {
          body: { userId: 1 },
        })).status, {
          timeout: 15_000,
          interval: 500,
        }).toBe(200)
        expect(await instance()).toBe(before)
      }
      finally {
        await db.sql`DROP TABLE IF EXISTS personal_access_tokens`
        await db.sql`ALTER TABLE tokens_original RENAME TO personal_access_tokens`
      }
    }, 40_000)

    it.each([
      [
        'the middleware',
        (token: string) => request('GET', '/api/me', withToken(token)),
        401,
      ],
      [
        'an auth helper',
        (token: string) => refresh(token),
        500,
      ],
    ])('is replaced when the connection is lost in %s', async (_, send, status) => {
      const { body: tokens } = await login()
      const before = await instance({ message: 'Connection lost: The server closed the connection.', code: 'PROTOCOL_CONNECTION_LOST' })
      expect((await send(tokens.token)).status).toBe(status)

      expect(await instance()).not.toBe(before)
      expect((await request('GET', '/api/me', withToken(tokens.token))).status).toBe(200)
    })
  })

  describe('abilities', () => {
    it('defaults to the configured tokenAbilities, without adding \'*\'', async () => {
      const { body: tokens } = await login()
      expect(tokens.abilities).toEqual(['read', 'write'])
      expect((await request('GET', '/api/admin', withToken(tokens.token))).status).toBe(403)
    })

    it('allows routes whose ability the token has', async () => {
      const { body: admin } = await login({
        abilities: ['admin'],
      })
      expect((await request('GET', '/api/admin', withToken(admin.token))).status).toBe(200)

      const { body: all } = await login({
        abilities: ['*'],
      })
      expect((await request('GET', '/api/admin', withToken(all.token))).status).toBe(200)
    })
  })

  describe('session cookie', () => {
    const host = () => new URL(url('/')).host

    const cookieLogin = async () => {
      const res = await login({ cookie: true })
      const setCookie = String(res.headers['set-cookie'])
      return { setCookie, cookie: setCookie.split(';')[0]! }
    }

    it('sets an httpOnly, SameSite=Lax, Secure cookie', async () => {
      const { setCookie } = await cookieLogin()
      expect(setCookie).toMatch(/^auth_token=/)
      expect(setCookie).toContain('HttpOnly')
      expect(setCookie).toContain('SameSite=Lax')
      expect(setCookie).toContain('Secure')
    })

    it('authenticates GET requests with the cookie', async () => {
      const { cookie } = await cookieLogin()
      const res = await request('GET', '/api/me', {
        headers: { Cookie: cookie },
      })
      expect(res.status).toBe(200)
      expect(res.body.via).toBe('cookie')
    })

    it('accepts state-changing requests from the same origin', async () => {
      const { cookie } = await cookieLogin()
      const res = await request('POST', '/api/write', {
        headers: { 'Cookie': cookie, 'Origin': `http://${host()}`, 'Sec-Fetch-Site': 'same-origin' },
      })
      expect(res.status).toBe(200)
    })

    it('rejects cross-site state-changing requests (CSRF)', async () => {
      const { cookie } = await cookieLogin()
      const attempts: Record<string, string>[] = [
        { Cookie: cookie }, // no Origin, no Sec-Fetch-Site
        { Cookie: cookie, Origin: 'https://evil.example' },
        { 'Cookie': cookie, 'Sec-Fetch-Site': 'cross-site' },
        { 'Cookie': cookie, 'Origin': `http://${host()}`, 'Sec-Fetch-Site': 'same-site' },
      ]
      for (const headers of attempts) {
        const res = await request('POST', '/api/write', { headers })
        expect(res.status, JSON.stringify(headers)).toBe(403)
      }
    })

    it('does not apply the CSRF check to header tokens', async () => {
      const { body: tokens } = await login()
      const res = await request('POST', '/api/write', {
        headers: { Token: tokens.token },
      })
      expect(res.status).toBe(200)
    })

    it('clears the cookie on logout', async () => {
      const { cookie } = await cookieLogin()
      const res = await request('POST', '/api/logout', {
        headers: { Cookie: cookie, Origin: `http://${host()}` },
      })
      expect(res.body).toEqual({ revoked: true })
      expect(String(res.headers['set-cookie'])).toMatch(/^auth_token=;/)
      expect((await request('GET', '/api/me', {
        headers: { Cookie: cookie },
      })).status).toBe(401)
    })
  })
})
