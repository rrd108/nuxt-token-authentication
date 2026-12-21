import { fileURLToPath } from 'node:url'
import { setup } from '@nuxt/test-utils/e2e'
import { createDatabase } from 'db0'
import sqlite from 'db0/connectors/better-sqlite3'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { request } from './utils/http'

const db = createDatabase(sqlite({ path: './test/data/proxy.sqlite3' }))

beforeAll(async () => {
  await db.sql`DROP TABLE IF EXISTS personal_access_tokens`
  await db.sql`DROP TABLE IF EXISTS users`
  // No legacy `token` column, as in a fresh 2.x app
  await db.sql`CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT)`
  await db.sql`INSERT INTO users VALUES (1, 'Gauranga')`
})
afterAll(async () => {
  await db.sql`DROP TABLE IF EXISTS personal_access_tokens`
  await db.sql`DROP TABLE IF EXISTS users`
})

// The proxy appends the address it received the request from to X-Forwarded-For,
// so only the last entry is trustworthy; the client controls everything before it.
const viaProxy = (clientIp: string, token: string, forged = 'none') =>
  request('GET', '/api/me', {
    headers: { 'Token': token, 'X-Forwarded-For': `${forged}, ${clientIp}` },
  })

// The steps share one server, so they run in order.
describe('rate limiting behind a proxy, without a legacy token column', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('./fixtures/proxy', import.meta.url)),
  })

  it('accepts new tokens although the legacy lookup cannot work', async () => {
    const { body } = await request('POST', '/api/login', {
      body: { userId: 1 },
    })
    const res = await viaProxy('203.0.113.1', body.token)
    expect(res.status).toBe(200)
    expect(res.body.user).toEqual({ id: 1, name: 'Gauranga' })
  })

  it('counts unknown tokens and blocks the client, whatever it forges in X-Forwarded-For', async () => {
    for (let i = 0; i < 3; i++)
      expect((await viaProxy('203.0.113.7', `wrong-${i}`, `198.51.100.${i}`)).status).toBe(401)

    expect((await viaProxy('203.0.113.7', 'wrong-3', '198.51.100.99')).status).toBe(429)
  })

  it('keeps other clients behind the same proxy unaffected', async () => {
    expect((await viaProxy('203.0.113.8', 'wrong-x')).status).toBe(401)
  })

  it('counts the addresses of one IPv6 /64 as one client', async () => {
    for (let i = 1; i <= 3; i++)
      expect((await viaProxy(`2001:db8:1:2::${i}`, `wrong-v6-${i}`)).status).toBe(401)

    expect((await viaProxy('2001:db8:1:2:a:b:c:d', 'wrong-v6-4')).status).toBe(429)
    expect((await viaProxy('2001:db8:1:3::1', 'wrong-v6-5')).status).toBe(401)
  })
})
