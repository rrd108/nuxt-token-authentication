import { defineNuxtConfig } from 'nuxt/config'
import NuxtTokenAuthentication from '../../../src/module'

export default defineNuxtConfig({
  modules: [NuxtTokenAuthentication],
  nitro: {
    experimental: {
      websocket: true,
    },
  },
  nuxtTokenAuthentication: {
    noAuthRoutes: ['POST:/api/login', 'GET:/api/public'],
    sessionGuard: 'both',
    rateLimiting: { enabled: true, maxAttempts: 3, decayMinutes: 1 },
    connector: {
      name: 'sqlite',
      options: {
        path: './test/data/websocket.sqlite3',
      },
    },
  },
})
