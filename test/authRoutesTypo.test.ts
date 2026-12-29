import { fileURLToPath } from 'node:url'
import { setup } from '@nuxt/test-utils/e2e'
import { describe, expect, it } from 'vitest'
import { request } from './utils/http'

describe('authRoutes with an entry that names no route', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('./fixtures/authRoutes', import.meta.url)),
    env: { NUXT_NUXT_TOKEN_AUTHENTICATION_AUTH_ROUTES: '["/api/agnet"]' },
  })

  it('requires a token on every route instead of leaving the intended one open', async () => {
    expect((await request('POST', '/api/agent')).status).toBe(401)
    expect((await request('GET', '/api/open')).status).toBe(401)
  })
})
