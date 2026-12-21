/**
 * Whether a route rule can apply to `/api` or a path below it. `*` and `:name` match any
 * single segment, `**` any path.
 */
const canMatchApi = (route: string) => {
  const [segment = ''] = route.replace(/^\//, '').split('/')
  return segment === 'api' || segment === '*' || segment.startsWith('**') || segment.startsWith(':')
}

/** Route rules with a proxy that can match `/api`, e.g. `['/api/ext/**']` */
export const findApiProxies = (routeRules: Record<string, { proxy?: unknown }>): string[] =>
  Object.entries(routeRules)
    .filter(([route, { proxy }]) => proxy && canMatchApi(route))
    .map(([route]) => route)
