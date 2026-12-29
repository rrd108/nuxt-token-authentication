import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { setup } from '@nuxt/test-utils/e2e'
import { createDatabase } from 'db0'
import sqlite from 'db0/connectors/better-sqlite3'
import { afterAll, describe, expect, it } from 'vitest'
import { request } from './utils/http'

const db = createDatabase(sqlite({ path: './test/data/authRoutes.sqlite3' }))
const TOKEN = 'agent-token-0123456789'
const authorized = {
  headers: { Authorization: `Bearer ${TOKEN}` },
}

afterAll(async () => {
  await db.sql`DROP TABLE IF EXISTS personal_access_tokens`
  await db.sql`DROP TABLE IF EXISTS users`
})

describe('authRoutes', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('./fixtures/authRoutes', import.meta.url)),
  })

  it('leaves the other routes alone, also with a token that is not ours', async () => {
    for (const headers of [
      {},
      { Authorization: 'Bearer something-of-the-app' },
    ] as Record<string, string>[]) {
      const res = await request('GET', '/api/open', { headers })
      expect(res.status).toBe(200)
      expect(res.body).toEqual({ tokenId: null })
    }
  })

  it('requires a token on the listed routes', async () => {
    for (const [method, path] of [
      ['POST', '/api/agent'],
      ['DELETE', '/api/agent'],
      ['GET', '/api/files/a'],
      ['GET', '/api/files/a/b'],
    ] as const)
      expect((await request(method, path)).status, `${method} ${path}`).toBe(401)
  })

  it('accepts a valid token there', async () => {
    // Not known yet. The first lookup also creates the token table.
    expect((await request('POST', '/api/agent', authorized)).status).toBe(401)
    await db.sql`CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT)`
    await db.sql`INSERT INTO users (id, name) VALUES (1, 'Gauranga')`
    await db.sql`INSERT INTO personal_access_tokens (user_id, name, token, type, abilities, created_at)
      VALUES ('1', 'agent', ${createHash('sha256').update(TOKEN).digest('hex')}, 'access', '["*"]', 1)`
    const res = await request('POST', '/api/agent', authorized)
    expect(res.status).toBe(200)
    expect(res.body.tokenId).toEqual(expect.any(Number))
  })

  it('still exempts the noAuthRoutes of a listed route', async () => {
    expect((await request('GET', '/api/agent')).status).toBe(200)
  })

  it('never serves a listed route without a token under another spelling of its path', async () => {
    for (const path of [
      '/api/agent/',
      '/api/%61gent',
      '/api/agent?x=1',
      '/api//agent',
      '//api/agent',
      '/api/AGENT',
      '/api/agent%2F',
      '/%61pi/agent',
      '/api/./agent',
      '/api/agent;x',
    ]) {
      const res = await request('POST', path)
      expect(res.body?.tokenId, path).toBeUndefined()
    }
  })

  it('requires a token when the router falls back to a listed catch-all', async () => {
    // Its own route, not listed
    expect((await request('GET', '/api/files/list')).status).toBe(200)
    expect((await request('POST', '/api/files/list')).status).toBe(401)
    expect((await request('POST', '/api/files/list', authorized)).status).toBe(200)
  })
})
