import { useDb } from '../../../../../src/runtime/server/lib/db'

const ids = new WeakMap<object, number>()
let lastId = 0

// Test helper: identifies the shared database instance, a reset gives a new id.
// With `failWith`, every later query on the current instance fails with that error.
export default defineEventHandler(async (event) => {
  const { failWith } = await readBody<{ failWith?: { message: string, code?: string } }>(event)
  const db = await useDb()
  if (!ids.has(db))
    ids.set(db, ++lastId)
  if (failWith)
    db.sql = () => Promise.reject(Object.assign(new Error(failWith.message), { code: failWith.code }))
  return {
    id: ids.get(db),
  }
})
