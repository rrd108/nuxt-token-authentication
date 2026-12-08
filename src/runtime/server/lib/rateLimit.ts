import type { H3Event } from 'h3'
import { createError, getHeader, getRequestIP, setResponseHeader } from 'h3'
import { useStorage } from '#imports'
import { useAuthOptions } from './db'

// Failed authentication attempts per client IP, in a fixed window.
// Uses Nitro storage: in-memory per server process by default; mount a shared
// driver (e.g. redis) on the `nuxt-token-authentication` base to share it between instances.
interface Attempts {
  count: number
  resetAt: number // ms
}

const storageKey = (ip: string) => `nuxt-token-authentication:rate-limit:${ip.replace(/[^\w-]/g, '_')}`

let proxyWarningShown = false

const clientIp = (event: H3Event) => {
  const { trustProxy } = useAuthOptions()
  // Behind a proxy every client has the proxy's IP, so one client's failures would block everyone
  if (!trustProxy && !proxyWarningShown && getHeader(event, 'x-forwarded-for')) {
    proxyWarningShown = true
    console.warn('[nuxt-token-authentication] Requests carry X-Forwarded-For but `trustProxy` is false: rate limiting counts all clients behind the proxy as one IP. Set `trustProxy: true` if your proxy sets this header.')
  }
  return getRequestIP(event, { xForwardedFor: trustProxy })
}

/** Throws 429 when the client has too many failed attempts in the current window. */
export async function assertNotRateLimited(event: H3Event) {
  const { rateLimiting } = useAuthOptions()
  const ip = clientIp(event)
  if (!rateLimiting?.enabled || !ip)
    return

  const attempts = await useStorage().getItem<Attempts>(storageKey(ip))
  const remaining = attempts
    ? attempts.resetAt - Date.now()
    : 0
  if (attempts && remaining > 0 && attempts.count >= rateLimiting.maxAttempts) {
    setResponseHeader(event, 'Retry-After', Math.ceil(remaining / 1000))
    throw createError({ statusCode: 429, statusMessage: 'Too many failed authentication attempts' })
  }
}

/** Counts a request whose token matched nothing. */
export async function recordFailedAttempt(event: H3Event) {
  const { rateLimiting } = useAuthOptions()
  const ip = clientIp(event)
  if (!rateLimiting?.enabled || !ip)
    return

  const storage = useStorage()
  const key = storageKey(ip)
  const attempts = await storage.getItem<Attempts>(key)
  const next: Attempts = attempts && attempts.resetAt > Date.now()
    ? { count: attempts.count + 1, resetAt: attempts.resetAt }
    : { count: 1, resetAt: Date.now() + rateLimiting.decayMinutes * 60_000 }
  await storage.setItem(key, next)
}
