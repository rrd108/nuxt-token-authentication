import { defineNuxtConfig } from 'nuxt/config'
import NuxtTokenAuthentication from '../../../src/module'

export default defineNuxtConfig({
  modules: [NuxtTokenAuthentication],
  nuxtTokenAuthentication: {
    noAuthRoutes: ['POST:/api/login'],
    // legacyTokens stays at its default (true), but the users table has no token column
    trustProxy: true,
    rateLimiting: { enabled: true, maxAttempts: 3, decayMinutes: 1 },
    connector: {
      name: 'sqlite',
      options: {
        path: './test/data/proxy.sqlite3',
      },
    },
  },
})
