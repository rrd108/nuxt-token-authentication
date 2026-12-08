import { request as httpRequest } from 'node:http'
import { url } from '@nuxt/test-utils/e2e'

export interface RawResponse {
  status: number
  statusMessage: string
  headers: Record<string, string | string[] | undefined>
  body: any
}

/**
 * Plain node:http request against the test server, so headers browsers set
 * themselves (Origin, Sec-Fetch-Site, Cookie) can be controlled in tests.
 */
export function request(method: string, path: string, options: { headers?: Record<string, string>, body?: unknown } = {}): Promise<RawResponse> {
  const target = new URL(url(path))
  const payload = options.body === undefined
    ? undefined
    : JSON.stringify(options.body)
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      host: target.hostname,
      port: target.port,
      path: target.pathname + target.search,
      method,
      headers: {
        ...(payload
          ? { 'content-type': 'application/json' }
          : {}),
        ...options.headers,
      },
    }, (res) => {
      let text = ''
      res.on('data', chunk => (text += chunk))
      res.on('end', () => {
        let body: any = text
        try {
          body = JSON.parse(text)
        }
        catch {}
        resolve({
          status: res.statusCode ?? 0,
          statusMessage: res.statusMessage ?? '',
          headers: res.headers,
          body,
        })
      })
    })
    req.on('error', reject)
    req.end(payload)
  })
}
