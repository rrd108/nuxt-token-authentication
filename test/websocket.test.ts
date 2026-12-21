import { fileURLToPath } from 'node:url'
import { setup } from '@nuxt/test-utils/e2e'
import { createDatabase } from 'db0'
import sqlite from 'db0/connectors/better-sqlite3'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { request } from './utils/http'
import { upgrade } from './utils/upgrade'

const db = createDatabase(sqlite({ path: './test/data/websocket.sqlite3' }))

beforeAll(async () => {
  await db.sql`DROP TABLE IF EXISTS personal_access_tokens`
  await db.sql`DROP TABLE IF EXISTS users`
  await db.sql`CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, password TEXT, token TEXT)`
  await db.sql`INSERT INTO users VALUES (1, 'Gauranga', 'secret-hash', 'legacy-token-1')`
})
afterAll(async () => {
  await db.sql`DROP TABLE IF EXISTS personal_access_tokens`
  await db.sql`DROP TABLE IF EXISTS users`
})

const login = async (): Promise<string> => (await request('POST', '/api/login', {
  body: { userId: 1 },
})).body.token

// The steps share one server and one client IP, so they run in order.
describe('authenticateUpgrade in the upgrade hook of a WebSocket handler', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('./fixtures/websocket', import.meta.url)),
  })

  it('rejects an upgrade without a token', async () => {
    const res = await upgrade('/api/ws')
    expect(res.status).toBe(401)
    expect(res.statusMessage).toBe('Missing Authentication header')
  })
  it('accepts an access token and sets the auth context of the peer', async () => {
    const res = await upgrade('/api/ws?room=1', { Token: await login() })
    expect(res.status).toBe(101)
    expect(res.message).toEqual({
      user: { id: 1, name: 'Gauranga' },
      abilities: ['*'],
      tokenId: expect.any(Number),
      via: 'header',
      legacy: false,
    })
  })

  it('accepts a legacy token', async () => {
    const res = await upgrade('/api/ws', { Token: 'legacy-token-1' })
    expect(res.status).toBe(101)
    expect(res.message.legacy).toBe(true)
  })

  it('rejects an expired token', async () => {
    const token = await login()
    await db.sql`UPDATE personal_access_tokens SET expires_at = 1 WHERE type = 'access'`
    const res = await upgrade('/api/ws', { Token: token })
    expect(res.status).toBe(401)
    expect(res.statusMessage).toBe('Token expired')
  })

  it('accepts the session cookie only from our own origin', async () => {
    const Cookie = `auth_token=${await login()}`
    const Host = 'app.example'
    const own = await upgrade('/api/ws', { Cookie, Host, Origin: 'https://app.example' })
    expect(own.status).toBe(101)
    expect(own.message.via).toBe('cookie')

    const foreign = await upgrade('/api/ws', { Cookie, Host, Origin: 'https://evil.example' })
    expect(foreign.status).toBe(403)
    expect((await upgrade('/api/ws', { Cookie, Host })).status).toBe(403)
  })

  it('needs no token on a path in noAuthRoutes', async () => {
    const res = await upgrade('/api/public?x=1')
    expect(res.status).toBe(101)
    expect(res.message).toBeNull()
  })

  // All are served by `rooms/[...path]`, but look like the exempted `/api/public` when parsed differently
  it.each([
    ['dot segments', '/api/rooms/../public', {}],
    ['a query', '/api/rooms/1?/api/public', {}],
    [
      'a crafted Host',
      '/api/public',
      { Host: 'x\\api\\rooms' },
    ],
  ])('is not fooled by %s', async (_, path, headers) => {
    expect((await upgrade(path, headers)).status).toBe(401)
  })

  it('counts unknown tokens and answers 429, also for valid tokens', async () => {
    const token = await login()
    for (let i = 0; i < 3; i++)
      expect((await upgrade('/api/ws', { Token: `wrong-token-${i}` })).status).toBe(401)

    const blocked = await upgrade('/api/ws', { Token: token })
    expect(blocked.status).toBe(429)
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0)
    // The same counter as for HTTP requests
    expect((await request('GET', '/api/me', {
      headers: { Token: token },
    })).status).toBe(429)
  })
})
