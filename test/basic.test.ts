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

  it('requires a token for a static route next to an exempt [param] route', async () => {
    for (const path of ['/api/orders/export', '/api/orders/export?q=test', '/api/orders/%65xport']) {
      const error = await $fetch<any>(path).catch(err => err)
      expect(error.statusCode, path).toBe(401)
      expect(error.statusMessage, path).toBe('Missing Authentication header')
    }

    const response = await $fetch<any>('/api/orders/export', {
      headers: { token: 'Gauranga%TestToken0123456789' },
    })
    expect(response.result).toBe('orders export')
  })

  it('exempts a [param] route whatever its param name and method', async () => {
    // the route is `items/[id].post.ts`, the entry is `POST:/api/items/[itemId]`
    const response = await $fetch<any>('/api/items/12', { method: 'POST' })
    expect(response.result).toBe('item post')
  })

  it('exempts a catch-all route only when the entry names it', async () => {
    expect((await $fetch<any>('/api/files/readme')).result).toBe('file')

    // `GET:/api/docs/[page]` is listed, but the route is `docs/[...path]`
    for (const path of ['/api/docs/intro', '/api/docs/[page]']) {
      const error = await $fetch<any>(path).catch(err => err)
      expect(error.statusCode, path).toBe(401)
    }
  })

  it('exempts a [param] route with a suffix after the param', async () => {
    expect((await $fetch<any>('/api/invoices/12.json')).result).toBe('invoice')
    const error = await $fetch<any>('/api/invoices/12').catch(err => err)
    expect(error.statusCode).toBe(401)
  })

  it('requires a token when another route handles the method', async () => {
    // `POST:/api/docs/[page]` is listed, but `docs/[page]` only handles PUT,
    // so the router falls back to `docs/[...path].post.ts`
    const error = await $fetch<any>('/api/docs/intro', { method: 'POST' }).catch(err => err)
    expect(error.statusCode).toBe(401)
  })

  it('requires a token when an earlier request changed which route the router falls back to', async () => {
    // `summaries/export` only handles POST. The router remembers the fallback of the GET (the catch-all),
    // but the DELETE must not be exempted for it: `summaries/[id].delete.ts` may serve it.
    for (const method of ['GET', 'DELETE'] as const) {
      const error = await $fetch<any>('/api/summaries/export', { method }).catch(err => err)
      expect(error.statusCode, method).toBe(401)
    }
  })

  it('requires a token when an exempt route is only reached as a fallback', async () => {
    // `POST:/api/hooks/[...]` is listed, but the path belongs to `hooks/[id]`, which only handles DELETE
    const error = await $fetch<any>('/api/hooks/x', { method: 'POST' }).catch(err => err)
    expect(error.statusCode).toBe(401)
  })

  it('does not exempt a [param] route through an entry with a suffix', async () => {
    // `GET:/api/carts/[id].json` is listed, but the route is `carts/[id].get.ts`
    const error = await $fetch<any>('/api/carts/12.json').catch(err => err)
    expect(error.statusCode).toBe(401)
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
