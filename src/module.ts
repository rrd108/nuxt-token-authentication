import {
  addPlugin,
  addServerHandler,
  addServerImports,
  addTypeTemplate,
  createResolver,
  defineNuxtModule,
  useLogger,
} from '@nuxt/kit'
import defu from 'defu'
import { findApiProxies } from './routeRules'

// Module options TypeScript interface definition
export interface ModuleOptions {
  /** Users table. Default: `'users'` */
  authTable?: string
  connector?: {
    name: 'mysql' | 'postgresql' | 'sqlite'
    options: Record<string, any>
  }
  /** Routes that do not require authentication, e.g. `'POST:/api/auth/login'`, `'GET:/api/orders/[id]'` */
  noAuthRoutes: string[]
  /**
   * Check tokens only on these routes, e.g. `'/api/mcp'`, `'/api/orders/[id]'` (every method).
   * Default: `[]`, every `/api` route needs a token
   */
  authRoutes?: string[]
  /** Value before the token in the header, e.g. `'Bearer'`. Default: none */
  prefix?: string
  /** Header carrying the token. Default: `'Token'` */
  tokenHeader?: string

  /** Table of hashed tokens, created automatically. Default: `'personal_access_tokens'` */
  tokenTable?: string
  /** Access token lifetime in seconds, `0` for no expiry. Default: 1 hour */
  tokenExpiration?: number
  /** Refresh token lifetime in seconds, `0` to not issue refresh tokens. Default: 30 days */
  refreshTokenExpiration?: number
  /** Abilities of new tokens unless `createToken` gets others. `'*'` grants all. Default: `['*']` */
  tokenAbilities?: string[]

  /** Also accept plain-text tokens stored in `authTable.tokenField` (1.x style). Default: `true` */
  legacyTokens?: boolean
  /** Column of `authTable` holding legacy tokens. Default: `'token'` */
  tokenField?: string

  /**
   * Columns of `authTable` left out of `event.context.auth.user`. `password` and
   * `tokenField` are always removed. Default: `['password']`
   */
  hiddenUserColumns?: string[]

  /** Limit failed authentication attempts per client IP (IPv6: per /64 prefix) */
  rateLimiting?: {
    enabled: boolean
    maxAttempts: number
    decayMinutes: number
  }
  /**
   * Behind reverse proxies: `true` for one proxy, or the number of proxies. The client IP is
   * then read from `X-Forwarded-For`, counted from the right (entries added by your proxies),
   * and the host from `X-Forwarded-Host`. Default: `false`
   */
  trustProxy?: boolean | number

  /** Where to read the token from: the header, an httpOnly cookie, or both. Default: `'token'` */
  sessionGuard?: 'token' | 'session' | 'both'
  /** Session cookie settings */
  sessionCookie?: {
    name?: string
    sameSite?: 'lax' | 'strict' | 'none'
    secure?: boolean
  }
  /** Reject cross-site state-changing requests authenticated by the session cookie. Default: `true` */
  csrfProtection?: boolean
}

export const defaultOptions = {
  authTable: 'users',
  connector: {
    name: 'sqlite',
    options: {
      path: './data/db.sqlite3',
    },
  },
  tokenHeader: 'Token',
  prefix: '',
  noAuthRoutes: [],
  authRoutes: [],
  tokenTable: 'personal_access_tokens',
  tokenExpiration: 60 * 60, // 1 hour
  refreshTokenExpiration: 60 * 60 * 24 * 30, // 30 days
  // tokenAbilities has no default here on purpose: defaults are merged with defu,
  // which concatenates arrays, so ['*'] would be added to every user-defined list.
  // `setup` falls back to ['*'].
  legacyTokens: true,
  tokenField: 'token',
  // defu merges a user-defined list with this one, so 'password' always stays hidden
  hiddenUserColumns: ['password'],
  rateLimiting: {
    enabled: true,
    maxAttempts: 5,
    decayMinutes: 1,
  },
  trustProxy: false,
  sessionGuard: 'token',
  sessionCookie: {
    name: 'auth_token',
    sameSite: 'lax',
    secure: true,
  },
  csrfProtection: true,
} satisfies ModuleOptions

const serverHelpers = [
  'createToken',
  'refreshToken',
  'revokeToken',
  'revokeAllTokens',
  'revokeTokenById',
  'listTokens',
  'pruneExpiredTokens',
  'tokenHasAbility',
  'requireAbility',
  'setAuthCookie',
  'clearAuthCookie',
  'authenticateUpgrade',
]

export default defineNuxtModule<ModuleOptions>().with({
  meta: {
    name: 'nuxt-token-authentication',
    configKey: 'nuxtTokenAuthentication',
  },

  // Default configuration options of the Nuxt module
  defaults: defaultOptions,

  setup(options, nuxt) {
    const resolver = createResolver(import.meta.url)

    addServerHandler({
      middleware: true,
      handler: resolver.resolve('./runtime/server/middleware/tokenAuth'),
    })

    // Not `nuxt.options.routeRules`: Nitro's are merged with `nitro.routeRules` and the rules of
    // other modules
    nuxt.hook('nitro:init', (nitro) => {
      const proxies = findApiProxies(nitro.options.routeRules)
      if (proxies.length) {
        useLogger('nuxt-token-authentication').warn(
          `Requests to these \`routeRules\` proxies are served without a token: ${proxies.map(route => `\`${route}\``).join(', ')}. Nitro runs them before the token check. To protect one, replace it with a server route that calls \`proxyRequest\`; if it is meant to be public, move it out of \`/api\`.`,
        )
      }
    })

    addServerImports(serverHelpers.map(name => ({
      name,
      from: resolver.resolve('./runtime/server/utils/auth'),
    })))

    addTypeTemplate({
      filename: 'types/nuxt-token-authentication.d.ts',
      getContents: () => [
        `import type { AuthContext } from '${resolver.resolve('./runtime/server/types')}'`,
        `declare module 'h3' {`,
        `  interface H3EventContext {`,
        `    /** Set by nuxt-token-authentication on authenticated requests */`,
        `    auth?: AuthContext`,
        `  }`,
        `}`,
        `export {}`,
      ].join('\n'),
    }, { nitro: true, nuxt: true })

    // Server-only: contains the database connector options (credentials).
    // Cast: Nuxt generates this type from the values of the last prepared app, so it has
    // e.g. the sqlite `path` as a required connector option, which mysql does not use.
    const configured = nuxt.options.runtimeConfig.nuxtTokenAuthentication as Partial<ModuleOptions> | undefined
    nuxt.options.runtimeConfig.nuxtTokenAuthentication = {
      ...defu(configured, options),
      // Not merged: defu would add the abilities of the other list to a restricted one
      tokenAbilities: configured?.tokenAbilities ?? options.tokenAbilities ?? ['*'],
    } as typeof nuxt.options.runtimeConfig.nuxtTokenAuthentication

    // Only what the client needs to send the token. Never put connector options here:
    // public runtime config is serialized into every rendered page.
    nuxt.options.runtimeConfig.public.nuxtTokenAuthentication = defu(
      nuxt.options.runtimeConfig.public.nuxtTokenAuthentication as Partial<ModuleOptions> | undefined,
      { tokenHeader: options.tokenHeader, prefix: options.prefix },
    )

    // Do not add the extension since the `.ts` will be transpiled to `.mjs` after `npm run prepack`
    addPlugin(resolver.resolve('./runtime/plugin'))
  },
})
