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

// The same, but a `[...param]` matches any number of segments, also none
const catchAllPatternToRegex = (routePattern: string) => new RegExp(
  `^${routePattern.split(/\/\[\.{3}[^\]]*\]/).map(part => part.split(/\[[^\]]+\]/).map(escapeRegex).join('[^/]+')).join('(?:/.*)?')}/?$`,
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
const routeMethods = new Map<string, Set<string>>()

/** The route the path belongs to, e.g. `/api/orders/:id`, whether it handles the method or not */
const findRouteOfPath = async (path: string): Promise<string | undefined> => {
  if (!routeFinder) {
    // A copy of Nitro's router that ignores methods, so it never falls back
    const finder = createRouter()
    for (const { route, method, middleware } of handlers as NitroHandler[]) {
      if (!route || middleware)
        continue
      if (!routeMethods.has(route)) {
        routeMethods.set(route, new Set())
        finder.use(route, defineEventHandler(() => route))
      }
      for (const name of [method || 'all'].flat())
        routeMethods.get(route)!.add(name)
    }
    routeFinder = finder
  }
  return await routeFinder.handler({ method: 'GET', path, context: {} } as H3Event) as string | undefined
}

/**
 * The route that handles the request itself. `undefined` if the route the path belongs to
 * does not handle the method: the router then falls back to another route, but which one
 * can depend on earlier requests, so it cannot be predicted safely.
 */
const findRoute = async (method: string, path: string): Promise<string | undefined> => {
  const route = await findRouteOfPath(path)
  const methods = route === undefined
    ? undefined
    : routeMethods.get(route)
  return methods?.has(method.toLowerCase()) || methods?.has('all')
    ? route
    : undefined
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

let unknownEntriesShown = false

/** Whether `authRoutes` limits the token check to other routes than the one of this request */
export const isOutsideAuthRoutes = async (authRoutes: string[], method: string, path: string) => {
  if (!authRoutes.length)
    return false

  const route = await findRouteOfPath(path)
  // A typo must not leave the route it was meant for open: without a route for every entry, check all
  const unknown = authRoutes.filter(entry => ![
    ...routeMethods.keys(),
  ].some(known => namesRoute(entry, known)))
  if (unknown.length) {
    if (!unknownEntriesShown) {
      unknownEntriesShown = true
      console.error(`[nuxt-token-authentication] No server route for these \`authRoutes\`: ${unknown.map(entry => `"${entry}"`).join(', ')}. Every /api route needs a token until this is fixed. Write the path without a method, e.g. "/api/orders/[id]".`)
    }
    return false
  }

  if (route !== undefined && authRoutes.some(entry => namesRoute(entry, route)))
    return false
  // The router may fall back to a listed route when the path's own route does not handle the method
  return await findRoute(method, path) !== undefined
    || !authRoutes.some(entry => catchAllPatternToRegex(entry).test(path))
}
