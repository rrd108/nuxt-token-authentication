// Test helper: revokes any token by its id
export default defineEventHandler(async event => ({ revoked: await revokeTokenById((await readBody<{ id: number }>(event)).id) }))
