import { defineNuxtConfig } from 'nuxt/config'
import NuxtTokenAuthentication from '../../../src/module'

export default defineNuxtConfig({
  modules: [NuxtTokenAuthentication],
  nitro: {
    experimental: {
      database: true,
    },
  },
  nuxtTokenAuthentication: {
    noAuthRoutes: [
      'GET:/api/route_noauth',
      'GET:/api/orders/[id]',
      'POST:/api/items/[itemId]',
      'GET:/api/files/[...slug]',
      'GET:/api/docs/[page]',
      'POST:/api/docs/[page]',
      'GET:/api/invoices/[id].json',
      'GET:/api/carts/[id].json',
      'GET:/api/summaries/[id]',
      'DELETE:/api/summaries/[...]',
      'POST:/api/hooks/[...]',
      'GET:/api/v1.status',
      'GET:/api/a+b',
      'POST:/api',
    ],
    connector: {
      name: 'sqlite',
      options: {
        path: './test/data/basic.sqlite3',
      },
    },
  },
})
