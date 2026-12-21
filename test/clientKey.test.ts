import { describe, expect, it } from 'vitest'
import { clientKey } from '../src/runtime/server/lib/clientKey'

describe('clientKey', () => {
  it.each([
    '2001:db8:1:2::1',
    '2001:db8:1:2:ffff:ffff:ffff:ffff',
    '2001:0DB8:0001:0002:0:0:0:9',
    '2001:db8:1:2::192.0.2.1',
    '[2001:db8:1:2::1]:4711',
  ])('counts %s by its /64 prefix', (ip) => {
    expect(clientKey(ip)).toBe('2001:db8:1:2::/64')
  })

  it.each([
    ['2001:db8::1', '2001:db8:0:0::/64'],
    ['2001:db8:1:3::1', '2001:db8:1:3::/64'],
    ['::1', '0:0:0:0::/64'],
    ['fe80::1%eth0', 'fe80:0:0:0::/64'],
  ])('counts %s as %s', (ip, key) => {
    expect(clientKey(ip)).toBe(key)
  })

  it.each([
    '192.0.2.1',
    '192.0.2.1:4711',
    '::ffff:192.0.2.1',
    '::FFFF:c000:201',
    '0:0:0:0:0:ffff:192.0.2.1',
    '[::ffff:192.0.2.1]:4711',
  ])('counts %s as IPv4', (ip) => {
    expect(clientKey(ip)).toBe('192.0.2.1')
  })

  it.each(['unknown', 'a:b', '1:2:3', '::1::2'])('keeps %s, which is no IP address', (ip) => {
    expect(clientKey(ip)).toBe(ip)
  })
})
