// Plain string parsing: `node:net` is not available on every platform Nitro supports.

const HEX_GROUP = /^[\da-f]{1,4}$/i

/** The eight groups of an IPv6 address as numbers, `undefined` if it is not one */
const parseIPv6 = (ip: string): number[] | undefined => {
  // The last 32 bits may be written as IPv4
  const hex = ip.replace(/(?<=:)\d{1,3}(?:\.\d{1,3}){3}$/, (ipv4) => {
    const [a = 0, b = 0, c = 0, d = 0] = ipv4.split('.').map(Number)
    return `${(a * 256 + b).toString(16)}:${(c * 256 + d).toString(16)}`
  })

  const halves = hex.split('::').map(half => half
    ? half.split(':')
    : [])
  const [head = [], tail] = halves
  const missing = 8 - head.length - (tail?.length ?? 0)
  if (halves.length > 2 || (tail
    ? missing < 1
    : missing !== 0)) {
    return undefined
  }

  const groups = [
    ...head,
    ...Array.from<string>({ length: missing }).fill('0'),
    ...(tail ?? []),
  ]
  return groups.every(group => HEX_GROUP.test(group))
    ? groups.map(group => Number.parseInt(group, 16))
    : undefined
}

/**
 * What the rate limiter counts as one client. One IPv6 client usually has a whole /64 and can
 * use a new address for every request, so IPv6 is counted by /64 prefix. IPv4-mapped IPv6
 * addresses are the same client as the IPv4 address. Some proxies add the port, which also
 * changes between connections. Anything that is not an IP address is returned as it is.
 */
export const clientKey = (ip: string): string => {
  const address = ip
    .replace(/^\[(.*)\](?::\d+)?$/, '$1')
    .replace(/^(\d+(?:\.\d+){3}):\d+$/, '$1')
    .replace(/%.*$/, '') // zone, e.g. `%eth0`

  const groups = parseIPv6(address)
  if (!groups) {
    return /^\d+(?:\.\d+){3}$/.test(address)
      ? address
      : ip
  }

  const [, , , , , marker, high = 0, low = 0] = groups
  if (marker === 0xFFFF && groups.slice(0, 5).every(group => group === 0)) {
    return [
      high >> 8,
      high & 0xFF,
      low >> 8,
      low & 0xFF,
    ].join('.')
  }

  return `${groups.slice(0, 4).map(group => group.toString(16)).join(':')}::/64`
}
