import type { Dialect } from '../src/runtime/server/lib/tokenTable'
import { describe, expect, it } from 'vitest'
import { limitLockWait } from '../src/runtime/server/lib/transaction'

const queriesFor = async (dialect: Dialect) => {
  const queries: string[] = []
  const sql = async (strings: TemplateStringsArray) => {
    queries.push(strings.join('?'))
    return {}
  }
  await limitLockWait({ dialect, sql } as unknown as Parameters<typeof limitLockWait>[0])
  return queries
}

describe('limitLockWait', () => {
  it('limits how long the shared connection waits for a lock', async () => {
    expect(await queriesFor('postgresql')).toEqual(['SET lock_timeout = \'5s\''])
    expect(await queriesFor('mysql')).toEqual([
      'SET SESSION innodb_lock_wait_timeout = 5',
      'SET SESSION lock_wait_timeout = 5',
    ])
  })

  it('leaves sqlite to its own busy timeout', async () => {
    expect(await queriesFor('sqlite')).toEqual([])
  })
})
