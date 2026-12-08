export default defineEventHandler(async event => ({ revoked: await revokeToken(event) }))
