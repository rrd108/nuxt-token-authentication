import type { H3Event, Router } from 'h3'
import { createRouter, defineEventHandler } from 'h3'
// @ts-expect-error Nitro's virtual module has no types
import { handlers } from '#nitro-internal-virtual/server-handlers'

interface NitroHandler { route: string, method?: Parameters<Router['use']>[2], middleware: boolean }

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// `/api/orders/[id]` -> /^\/api\/orders\/[^/]+$/
// Everything except `[param]` segments is matched literally, so characters like
// `.` or `+` in a route cannot widen the match to other routes.
const routePatternToRegex = (routePattern: string) => new RegExp(
  `^${routePattern.split(/\[[^\]]+\]/).map(escapeRegex).join('[^/]+')}$`,
)

// `/api/orders/[id]` -> `/api/orders/:id`, as Nitro turns file names into routes
const toNitroRoute = (routePattern: string) => routePattern
  .replace(/\[\.{3}([^\]]*)\]/g, (_, name) => name
    ? `**:${name}`
    : '**')
  .replace(/\[([^\]]+)\]/g, ':$1')

// The two below give the same result for an entry and a route that differ only in param
// names. A suffix is kept: `[id].json` does not name the route `[id]`.
const entryWithoutNames = (routePattern: string) => routePattern
  .replace(/\[\.{3}[^\]]*\]/g, '**')
  .replace(/\[[^\]]+\]/g, ':')

const routeWithoutNames = (route: string) => route
  .replace(/\/\*\*[^/]*/g, '/**')
  .replace(/\/(?::[^/.]+|\*(?=\/|$))/g, '/:')

const namesRoute = (routePattern: string, route: string) =>
  toNitroRoute(routePattern) === route || entryWithoutNames(routePattern) === routeWithoutNames(route)

let routeFinder: Router | undefined

/**
 * The route that will handle the request, e.g. `/api/orders/:id`. Asks a copy of Nitro's
 * router, whose handlers only return their route, so precedence and the fallback to
 * another route when the method does not fit are the same as in the real one.
 */
const findRoute = async (method: string, path: string): Promise<string | undefined> => {
  if (!routeFinder) {
    routeFinder = createRouter()
    for (const { route, method, middleware } of handlers as NitroHandler[]) {
      if (route && !middleware)
        routeFinder.use(route, defineEventHandler(() => route), method)
    }
  }
  return await routeFinder.handler({ method, path, context: {} } as H3Event)
}

/** Whether `noAuthRoutes` exempts the request from authentication */
export const isNoAuthRoute = async (noAuthRoutes: string[], method: string, path: string) => {
  const matching = noAuthRoutes
    .filter(noAuthRoute => noAuthRoute.startsWith(`${method}:`))
    .map(noAuthRoute => noAuthRoute.slice(method.length + 1))
    .filter(routePattern => routePatternToRegex(routePattern).test(path))
  if (!matching.length)
    return false
  // Without a param the entry is the path itself
  if (matching.some(routePattern => !routePattern.includes('[')))
    return true

  // A `[param]` also matches the name of a static sibling (`/api/orders/export`), which the
  // router prefers. Only exempt the request if it is served by the route the entry names.
  const route = await findRoute(method, path)
  return route !== undefined && matching.some(routePattern => namesRoute(routePattern, route))
}
