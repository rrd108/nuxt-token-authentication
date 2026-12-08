import type { Database } from 'db0'
import type { ModuleOptions } from '../../../module'
import { createDatabase } from 'db0'
import { createError, defineEventHandler, getHeader } from 'h3'
import { useRuntimeConfig } from '#imports'

const getConnector = async (name: string) => {
  switch (name) {
    case 'mysql':
      return (await import('db0/connectors/mysql2')).default
    case 'postgresql':
      return (await import('db0/connectors/postgresql')).default
    case 'sqlite':
      return (await import('db0/connectors/better-sqlite3')).default
    default:
      throw new Error(`Unsupported database connector: ${name}`)
  }
}

// One database instance per server process. Creating one per request opened a new
// connection (or sqlite file handle) on every request and never closed it.
let dbPromise: Promise<Database> | undefined

const useDb = (options: ModuleOptions) => {
  if (!dbPromise) {
    dbPromise = getConnector(options.connector!.name)
      .then(connector => createDatabase(connector(options.connector!.options)))
      .catch((error) => {
        dbPromise = undefined // allow a retry on the next request
        throw error
      })
  }
  return dbPromise
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// `/api/orders/[id]` -> /^\/api\/orders\/[^/]+$/
// Everything except `[param]` segments is matched literally, so characters like
// `.` or `+` in a route cannot widen the match to other routes.
const routePatternToRegex = (routePattern: string) => new RegExp(
  `^${routePattern.split(/\[[^\]]+\]/).map(escapeRegex).join('[^/]+')}$`,
)

export default defineEventHandler(async (event) => {
  const path = event.path.split('?')[0]

  if (!path.startsWith('/api/')) {
    return
  }

  const options = useRuntimeConfig().nuxtTokenAuthentication as ModuleOptions

  const matchesNoAuthWithRouteParams = options.noAuthRoutes.some((noAuthRoute) => {
    const separator = noAuthRoute.indexOf(':')
    const method = noAuthRoute.slice(0, separator)
    const routePattern = noAuthRoute.slice(separator + 1)
    if (separator === -1 || method !== event.method)
      return false

    return routePatternToRegex(routePattern).test(path)
  })
  if (matchesNoAuthWithRouteParams) {
    return
  }

  if (options.noAuthRoutes.includes(`${event.method}:${path}`)) {
    return
  }

  const token = getHeader(event, options.tokenHeader)
  if (!token) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Missing Authentication header',
    })
  }

  const strippedToken = token.replace(`${options.prefix} `, '')
  let user
  const current = useDb(options)
  try {
    const db = await current
    const { rows } = await db.sql`SELECT * FROM {${options.authTable}} WHERE {${options.tokenField}} = ${strippedToken} LIMIT 1`
    user = rows?.[0]
  }
  catch (error) {
    console.error({ error })
    // The cached connection may be dead (e.g. MySQL wait_timeout, DB restart):
    // drop it so the next request reconnects.
    if (dbPromise === current) {
      dbPromise = undefined
      current.then(db => db.dispose()).catch(() => {})
    }
  }

  if (!user) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Authentication error',
    })
  }
})
