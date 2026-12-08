import { defineNuxtConfig } from 'nuxt/config'
import NuxtTokenAuthentication from '../../../src/module'

export default defineNuxtConfig({
  modules: [NuxtTokenAuthentication],
  nuxtTokenAuthentication: {
    noAuthRoutes: ['POST:/api/login'],
    legacyTokens: false,
    rateLimiting: { enabled: true, maxAttempts: 3, decayMinutes: 1 },
    connector: {
      name: 'sqlite',
      options: {
        path: './test/data/ratelimit.sqlite3',
      },
    },
  },
})
