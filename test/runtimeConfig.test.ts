import { fileURLToPath } from 'node:url'
import { loadNuxt } from '@nuxt/kit'
import { describe, expect, it } from 'vitest'

/** `tokenAbilities` as the server sees it, with this value (if any) set in runtimeConfig */
const tokenAbilities = async (fixture: string, inRuntimeConfig?: string[]) => {
  const nuxt = await loadNuxt({
    cwd: fileURLToPath(new URL(`./fixtures/${fixture}`, import.meta.url)),
    overrides: inRuntimeConfig && {
      runtimeConfig: {
        nuxtTokenAuthentication: { tokenAbilities: inRuntimeConfig },
      },
    },
  })
  const options = nuxt.options.runtimeConfig.nuxtTokenAuthentication as { tokenAbilities?: string[] }
  await nuxt.close()
  return options.tokenAbilities
}

// The `tokens` fixture sets the module option to ['read', 'write'], `ratelimit` does not set it
describe('tokenAbilities', () => {
  it.each([
    'tokens',
    'ratelimit',
  ])('uses the list in runtimeConfig as it is (%s)', async (fixture) => {
    expect(await tokenAbilities(fixture, ['read'])).toEqual(['read'])
  })

  it('keeps an empty list in runtimeConfig empty', async () => {
    expect(await tokenAbilities('tokens', [])).toEqual([])
  })

  it('falls back to the module option', async () => {
    expect(await tokenAbilities('tokens')).toEqual(['read', 'write'])
  })

  it('is [\'*\'] only when neither is set', async () => {
    expect(await tokenAbilities('ratelimit')).toEqual(['*'])
  })
})
