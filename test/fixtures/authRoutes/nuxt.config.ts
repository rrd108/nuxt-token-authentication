import { defineNuxtConfig } from 'nuxt/config'
import NuxtTokenAuthentication from '../../../src/module'

export default defineNuxtConfig({
  modules: [NuxtTokenAuthentication],
  nuxtTokenAuthentication: {
    authRoutes: ['/api/agent', '/api/files/[...path]'],
    noAuthRoutes: ['GET:/api/agent'],
    tokenHeader: 'Authorization',
    prefix: 'Bearer',
    legacyTokens: false,
    connector: {
      name: 'sqlite',
      options: {
        path: './test/data/authRoutes.sqlite3',
      },
    },
  },
})
