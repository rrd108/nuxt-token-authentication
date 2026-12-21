import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { setup } from '@nuxt/test-utils/e2e'
import { createDatabase } from 'db0'
import sqlite from 'db0/connectors/better-sqlite3'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { request } from './utils/http'

const db = createDatabase(sqlite({ path: './test/data/ratelimit.sqlite3' }))

beforeAll(async () => {
  await db.sql`DROP TABLE IF EXISTS personal_access_tokens`
  await db.sql`DROP TABLE IF EXISTS users`
  await db.sql`CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, token TEXT)`
  await db.sql`INSERT INTO users VALUES (1, 'Gauranga', 'legacy-token-1')`
})
afterAll(async () => {
  await db.sql`DROP TABLE IF EXISTS personal_access_tokens`
  await db.sql`DROP TABLE IF EXISTS users`
})

const me = (token?: string) => request('GET', '/api/me', token
  ? {
      headers: { Token: token },
    }
  : {})

// The steps share one server and one client IP, so they run in order.
describe('rate limiting (maxAttempts: 3) and legacyTokens: false', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('./fixtures/ratelimit', import.meta.url)),
  })

  let valid: string

  it('does not count requests without a token', async () => {
    for (let i = 0; i < 5; i++)
      expect((await me()).status).toBe(401)
  })

  it('does not count expired tokens', async () => {
    const { body } = await request('POST', '/api/login', {
      body: { userId: 1 },
    })
    const hash = createHash('sha256').update(body.token).digest('hex')
    await db.sql`UPDATE personal_access_tokens SET expires_at = 1 WHERE token = ${hash}`
    for (let i = 0; i < 5; i++)
      expect((await me(body.token)).statusMessage).toBe('Token expired')
  })

  it('rejects legacy tokens when legacyTokens is false (failed attempt 1)', async () => {
    valid = (await request('POST', '/api/login', {
      body: { userId: 1 },
    })).body.token
    expect((await me(valid)).status).toBe(200)
    expect((await me('legacy-token-1')).status).toBe(401)
  })

  it('answers 429 with Retry-After once maxAttempts unknown tokens were tried', async () => {
    expect((await me('wrong-2')).status).toBe(401)
    expect((await me('wrong-3')).status).toBe(401)

    const blocked = await me('wrong-4')
    expect(blocked.status).toBe(429)
    const retryAfter = Number(blocked.headers['retry-after'])
    expect(retryAfter).toBeGreaterThan(0)
    expect(retryAfter).toBeLessThanOrEqual(60)
  })

  it('blocks the client IP even with a valid token while limited', async () => {
    expect((await me(valid)).status).toBe(429)
  })

  // `event.$fetch`, as in `useFetch`
  it('counts internal calls made for a request as its client', async () => {
    const res = await request('GET', `/internal?withEvent=1&token=${valid}`)
    expect(res.body).toEqual({ status: 429 })
  })

  it('limits internal calls without a known client together', async () => {
    const internal = async (token: string) => (await request('GET', `/internal?token=${token}`)).body.status
    expect(await internal(valid)).toBe(200)
    for (let i = 0; i < 3; i++)
      expect(await internal(`wrong-internal-${i}`)).toBe(401)
    expect(await internal(valid)).toBe(429)
  })
})
