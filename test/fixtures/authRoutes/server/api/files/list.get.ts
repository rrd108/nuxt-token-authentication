export default defineEventHandler(event => ({ tokenId: event.context.auth?.tokenId ?? null }))
