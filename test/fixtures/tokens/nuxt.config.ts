import { defineNuxtConfig } from 'nuxt/config'
import NuxtTokenAuthentication from '../../../src/module'

export default defineNuxtConfig({
  modules: [NuxtTokenAuthentication],
  nuxtTokenAuthentication: {
    noAuthRoutes: [
      'POST:/api/login',
      'POST:/api/refresh',
      'POST:/api/revoke-all',
      'POST:/api/list-tokens',
      'POST:/api/revoke-one',
      'POST:/api/db-instance',
    ],
    tokenAbilities: ['read', 'write'],
    sessionGuard: 'both',
    hiddenUserColumns: ['email'],
    rateLimiting: { enabled: false, maxAttempts: 5, decayMinutes: 1 },
    connector: {
      name: 'sqlite',
      options: {
        path: './test/data/tokens.sqlite3',
      },
    },
  },
})
