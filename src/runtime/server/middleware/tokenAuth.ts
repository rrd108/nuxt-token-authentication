import { defineEventHandler } from 'h3'
import { authenticate } from '../lib/authenticate'
import { useAuthOptions } from '../lib/db'
import { rememberRequest } from '../lib/rateLimit'
import { isOutsideAuthRoutes } from '../lib/routes'

export default defineEventHandler(async (event) => {
  // Pages too: they call the API while they are rendered
  rememberRequest(event)

  const path = event.path.split('?')[0] ?? ''
  // `/api` itself too: it is served by `server/api/index`
  if (path !== '/api' && !path.startsWith('/api/'))
    return

  if (await isOutsideAuthRoutes(useAuthOptions().authRoutes, event.method, path))
    return

  const auth = await authenticate(event, path)
  if (auth)
    event.context.auth = auth
})
