import { fileURLToPath } from 'node:url'
import { $fetch, setup } from '@nuxt/test-utils/e2e'
import defu from 'defu'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { defaultOptions } from '../src/module'
import config from './fixtures/basic/nuxt.config'
import { createTestDatabase, dropTestDatabase } from './utils/createTestDatabase'

const options = defu(config.nuxtTokenAuthentication, defaultOptions)
beforeAll(async () => await createTestDatabase(options))
afterAll(async () => await dropTestDatabase(options))

describe('middleware', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('./fixtures/basic', import.meta.url)),
  })

  it('renders the index page without authentication', async () => {
    const response = await $fetch('/')
    expect(response).toContain('<div>basic</div>')
  })

  it('does not expose server-only options in the rendered page', async () => {
    const html = await $fetch<string>('/')
    expect(html).not.toContain('basic.sqlite3') // connector options
    expect(html).not.toContain('connector')
    expect(html).not.toContain('authTable')
    expect(html).not.toContain('noAuthRoutes')
    // the client still gets what it needs to send the token
    expect(html).toContain('tokenHeader')
  })

  it('allow access to noAuthRoute', async () => {
    const response = await $fetch('/api/route_noauth', { method: 'GET' })
    expect((response as any).result).toBe('Gauranga')
  })

  it('deny access without a token', async () => {
    try {
      await $fetch('/api/users', { method: 'GET' })
      expect(true).toBe(false)
    }
    catch (err) {
      const typedErr = err as { statusCode: number, statusMessage: string }
      expect(typedErr.statusCode).toBe(401)
      expect(typedErr.statusMessage).toBe('Missing Authentication header')
    }
  })

  it('deny access with an invalid token', async () => {
    try {
      await $fetch('/api/users', {
        method: 'GET',
        headers: { token: 'invalidTestToken' },
      })
      expect(true).toBe(false)
    }
    catch (err) {
      const typedErr = err as { statusCode: number, statusMessage: string }
      expect(typedErr.statusCode).toBe(401)
      expect(typedErr.statusMessage).toBe('Authentication error')
    }
  })

  it('allow access with valid token', async () => {
    const response = await $fetch('/api/users', {
      method: 'GET',
      headers: { token: 'Gauranga%TestToken0123456789' },
    })
    expect((response as any).results[0].name).toBe('Gauranga')
  })

  it('should ignore query params', async () => {
    const response = await $fetch('/api/route_noauth?q=test', { method: 'GET' })
    expect((response as any).result).toBe('Gauranga')
  })

  it('should ignore route params', async () => {
    const response = await $fetch('/api/orders/12', { method: 'GET' })
    expect((response as any).result).toBe('Gauranga')
  })

  it('protects the bare /api path, with or without a trailing slash', async () => {
    for (const path of ['/api', '/api/', '/api?q=test']) {
      const error = await $fetch<any>(path).catch(err => err)
      expect(error.statusCode, path).toBe(401)
      expect(error.statusMessage, path).toBe('Missing Authentication header')
    }

    const response = await $fetch<any>('/api', {
      headers: { token: 'Gauranga%TestToken0123456789' },
    })
    expect(response.result).toBe('api index')
  })

  it('allows the bare /api path when it is a noAuthRoute', async () => {
    const response = await $fetch<any>('/api', { method: 'POST' })
    expect(response.result).toBe('api index post')
  })

  it('treats regex characters in noAuthRoutes literally', async () => {
    expect((await $fetch<any>('/api/v1.status')).result).toBe('v1.status')
    expect((await $fetch<any>('/api/a+b')).result).toBe('a+b')

    // `.` and `+` must not act as regex wildcards and open up other routes
    for (const path of ['/api/v1Xstatus', '/api/aab']) {
      const error = await $fetch<any>(path).catch(err => err)
      expect(error.statusCode, path).toBe(401)
    }
  })
})
