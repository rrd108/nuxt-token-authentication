import type { H3Event } from 'h3'
import { createError, getHeader, getRequestIP, setResponseHeader } from 'h3'
// Apps also type-check this file (through the auto-imported helpers) as part of the Vue app,
// where `#imports` has no `useStorage`. At runtime it is always Nitro's.
// eslint-disable-next-line ts/ban-ts-comment
// @ts-ignore
import { useStorage } from '#imports'
import { clientKey } from './clientKey'
import { useAuthOptions } from './db'

// Failed authentication attempts per client (see `clientKey`), in a fixed window.
// Uses Nitro storage: in-memory per server process by default; mount a shared
// driver (e.g. redis) on the `nuxt-token-authentication` base to share it between instances.
interface Attempts {
  count: number
  resetAt: number // ms
}

const PREFIX = 'nuxt-token-authentication:rate-limit'
/** Counts every request without a known client IP: not limiting them would be a way around the limit */
const UNKNOWN_CLIENT = 'unknown'

// Requests by their context. Nitro hands the context of the outer request to the internal calls
// made with `event.$fetch` (`useFetch` during SSR), which have no IP of their own.
const requests = new WeakMap<object, H3Event>()

/** Lets internal calls made while handling this request be counted as its client. */
export const rememberRequest = (event: H3Event) => {
  requests.set(event.context, event)
}

const outerRequest = (event: H3Event): H3Event | undefined => {
  // Where Nitro (node-mock-http) puts the `context` option of an internal call
  const { __unenv__: context } = event.node.req as { __unenv__?: object }
  return context && requests.get(context)
}

let proxyWarningShown = false

function socketIp(event: H3Event): string | undefined {
  const ip = getRequestIP(event)
  if (ip)
    return ip
  const outer = outerRequest(event)
  return outer && clientIp(outer)
}

/**
 * The client IP. Behind `trustProxy` proxies it is read from X-Forwarded-For
 * **counted from the right**: each proxy appends the address it received the request
 * from, so the rightmost entries are written by our proxies, while everything to their
 * left was sent by the client and can be forged.
 * Internal calls have the IP of the outer request, if that is known.
 */
function clientIp(event: H3Event): string | undefined {
  const { trustProxy } = useAuthOptions()
  const forwardedFor = getHeader(event, 'x-forwarded-for')

  if (!trustProxy) {
    // Behind a proxy every client has the proxy's IP, so one client's failures would block everyone
    if (forwardedFor && !proxyWarningShown) {
      proxyWarningShown = true
      console.warn('[nuxt-token-authentication] Requests carry X-Forwarded-For but `trustProxy` is off: rate limiting counts all clients behind the proxy as one IP. Set `trustProxy: true` (or the number of proxies) if your proxies set this header.')
    }
    return socketIp(event)
  }

  const hops = trustProxy === true
    ? 1
    : Math.max(1, Math.floor(Number(trustProxy)))
  const entries = (forwardedFor ?? '').split(',').map(entry => entry.trim()).filter(Boolean)
  if (entries.length === 0)
    return socketIp(event)
  // With fewer entries than proxies, the leftmost one is the best we have
  return entries[Math.max(0, entries.length - hops)]
}

const storageKey = (event: H3Event) =>
  `${PREFIX}:${clientKey(clientIp(event) ?? UNKNOWN_CLIENT).replace(/[^\w-]/g, '_')}`

/** Throws 429 when the client has too many failed attempts in the current window. */
export async function assertNotRateLimited(event: H3Event) {
  const { rateLimiting } = useAuthOptions()
  if (!rateLimiting?.enabled)
    return

  const attempts = await useStorage().getItem<Attempts>(storageKey(event))
  const remaining = attempts
    ? attempts.resetAt - Date.now()
    : 0
  if (attempts && remaining > 0 && attempts.count >= rateLimiting.maxAttempts) {
    setResponseHeader(event, 'Retry-After', Math.ceil(remaining / 1000))
    throw createError({ statusCode: 429, statusMessage: 'Too many failed authentication attempts' })
  }
}

let lastSweep = 0

/** Removes expired windows, at most once a minute, so the store does not grow forever. */
async function sweepExpired() {
  if (Date.now() - lastSweep < 60_000)
    return
  lastSweep = Date.now()
  const storage = useStorage()
  for (const key of await storage.getKeys(PREFIX)) {
    const attempts = await storage.getItem<Attempts>(key)
    if (!attempts || attempts.resetAt <= Date.now())
      await storage.removeItem(key)
  }
}

/** Counts a request whose token matched nothing. */
export async function recordFailedAttempt(event: H3Event) {
  const { rateLimiting } = useAuthOptions()
  if (!rateLimiting?.enabled)
    return

  const storage = useStorage()
  const key = storageKey(event)
  const attempts = await storage.getItem<Attempts>(key)
  const next: Attempts = attempts && attempts.resetAt > Date.now()
    ? { count: attempts.count + 1, resetAt: attempts.resetAt }
    : { count: 1, resetAt: Date.now() + rateLimiting.decayMinutes * 60_000 }
  // `ttl` (seconds) lets drivers that support it (e.g. redis) expire the key themselves
  await storage.setItem(key, next, {
    ttl: Math.ceil((next.resetAt - Date.now()) / 1000),
  })
  await sweepExpired()
}
