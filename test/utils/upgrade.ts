import { Buffer } from 'node:buffer'
import { randomBytes } from 'node:crypto'
import { request as httpRequest } from 'node:http'
import { url } from '@nuxt/test-utils/e2e'

export interface UpgradeResult {
  /** 101 when the server accepted the WebSocket */
  status: number
  statusMessage: string
  headers: Record<string, string | string[] | undefined>
  /** First message of the server, parsed as JSON. Only for accepted upgrades. */
  message?: any
}

/** Payload of a short, unmasked, unfragmented text frame; `undefined` until it is complete */
const readTextFrame = (data: Buffer): string | undefined => {
  if (data.length < 2)
    return undefined
  const short = data[1]! < 126
  const start = short
    ? 2
    : 4
  if (data.length < start)
    return undefined
  const length = short
    ? data[1]!
    : data.readUInt16BE(2)
  return data.length < start + length
    ? undefined
    : data.subarray(start, start + length).toString()
}

/** WebSocket handshake over plain node:http, so every header can be controlled in tests */
export function upgrade(path: string, headers: Record<string, string> = {}): Promise<UpgradeResult> {
  const target = new URL(url('/'))
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      host: target.hostname,
      port: target.port,
      path,
      headers: {
        'Connection': 'Upgrade',
        'Upgrade': 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
        ...headers,
      },
    })
    const result = (res: { statusCode?: number, statusMessage?: string, headers: UpgradeResult['headers'] }) => ({
      status: res.statusCode ?? 0,
      statusMessage: res.statusMessage ?? '',
      headers: res.headers,
    })
    req.on('response', (res) => {
      res.resume()
      resolve(result(res))
    })
    req.on('upgrade', (res, socket, head) => {
      let received = head
      const read = () => {
        const text = readTextFrame(received)
        if (text === undefined)
          return
        socket.destroy()
        resolve({
          ...result(res),
          message: JSON.parse(text),
        })
      }
      socket.on('data', (chunk) => {
        received = Buffer.concat([received, chunk])
        read()
      })
      socket.on('error', reject)
      read()
    })
    req.on('error', reject)
    req.end()
  })
}
