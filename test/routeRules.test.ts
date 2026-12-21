import { fileURLToPath } from 'node:url'
import { loadNuxt } from '@nuxt/kit'
import { afterEach, describe, expect, it, vi } from 'vitest'

const rootDir = fileURLToPath(new URL('./fixtures/tokens', import.meta.url))

/** Everything printed while Nuxt sets up the fixture with these overrides */
const setupOutput = async (overrides: Record<string, unknown>) => {
  const printed: string[] = []
  const capture = (chunk: unknown) => {
    printed.push(String(chunk))
    return true
  }
  vi.spyOn(process.stdout, 'write').mockImplementation(capture)
  vi.spyOn(process.stderr, 'write').mockImplementation(capture)
  for (const method of ['log', 'warn', 'error'] as const)
    vi.spyOn(console, method).mockImplementation((...args) => void printed.push(args.join(' ')))
  const nuxt = await loadNuxt({ cwd: rootDir, overrides })
  await nuxt.close()
  vi.restoreAllMocks()
  return printed.join('\n')
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('routeRules proxies that can match /api', () => {
  it('warns about a proxy in routeRules', async () => {
    const output = await setupOutput({
      routeRules: {
        '/api/ext/**': { proxy: 'https://backend.example/**' },
      },
    })
    expect(output).toContain('without a token')
    expect(output).toContain('/api/ext/**')
  })

  it.each([
    '/api',
    '/api/ext',
    '//api/**',
    '/**',
    '/*/ext/**',
    '/:section/ext',
  ])('warns about a nitro.routeRules proxy for %s', async (route) => {
    const output = await setupOutput({
      nitro: {
        routeRules: {
          [route]: {
            proxy: { to: 'https://backend.example' },
          },
        },
      },
    })
    expect(output).toContain(`\`${route}\``)
  })

  it('does not warn about proxies elsewhere or other rules under /api', async () => {
    const output = await setupOutput({
      routeRules: {
        '/ext/**': { proxy: 'https://backend.example/**' },
        '/apis/**': { proxy: 'https://backend.example/**' },
        '/ext/api/**': { proxy: 'https://backend.example/**' },
        '/api/old': { redirect: '/api/new' },
        '/api/cors/**': { cors: true },
      },
    })
    expect(output).not.toContain('without a token')
  })
}, 60_000)
