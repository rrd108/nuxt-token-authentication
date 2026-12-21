import type { H3Event } from 'h3'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createError, createEvent, getResponseHeaders, isError } from 'h3'

/** What the `upgrade` hook of a WebSocket handler receives */
export interface UpgradeRequest {
  url: string
  headers: Headers
  context: Record<string, unknown>
}

/**
 * The path as h3 reads it to choose the WebSocket handler: not normalized (`..` stays) and
 * with `\` as `/`. Otherwise a crafted URL could reach one route and be checked as another.
 */
export const upgradePath = (request: UpgradeRequest) => request.url
  .replace(/\\/g, '/')
  .replace(/^[a-z][a-z\d+.-]*:\/\/[^/?#]*/i, '')
  .split(/[?#]/)[0] || '/'

/** An h3 event with the parts the token check uses: headers, client IP and response headers */
export const toUpgradeEvent = (request: UpgradeRequest): H3Event => {
  // Only the Node.js server gives access to the socket, in a private property of the request
  const { socket } = (request as { _req?: Partial<IncomingMessage> })._req ?? {}
  const responseHeaders: Record<string, unknown> = {}
  return createEvent(
    {
      method: 'GET',
      url: upgradePath(request),
      headers: Object.fromEntries(request.headers),
      socket: { remoteAddress: socket?.remoteAddress },
    } as unknown as IncomingMessage,
    {
      setHeader: (name: string, value: unknown) => (responseHeaders[name] = value),
      getHeaders: () => responseHeaders,
    } as unknown as ServerResponse,
  )
}

/** The answer to a rejected upgrade. Anything but a `Response` would leave the client waiting. */
export const toRejection = (event: H3Event, error: unknown): Response => {
  if (!isError(error))
    console.error('[nuxt-token-authentication] WebSocket upgrade failed', error)
  const { statusCode, statusMessage } = isError(error)
    ? error
    : createError({ statusCode: 500, statusMessage: 'Internal Server Error' })
  return new Response(null, {
    status: statusCode,
    statusText: statusMessage,
    headers: getResponseHeaders(event) as Record<string, string>,
  })
}
