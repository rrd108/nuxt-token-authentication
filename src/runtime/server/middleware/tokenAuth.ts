import { defineEventHandler } from 'h3'
import { authenticate } from '../lib/authenticate'

export default defineEventHandler(async (event) => {
  const path = event.path.split('?')[0] ?? ''
  // `/api` itself too: it is served by `server/api/index`
  if (path !== '/api' && !path.startsWith('/api/'))
    return

  const auth = await authenticate(event, path)
  if (auth)
    event.context.auth = auth
})
