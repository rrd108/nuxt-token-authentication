// Test helper: revokes every token of any user id
export default defineEventHandler(async (event) => {
  const { userId } = await readBody<{ userId: number }>(event)
  await revokeAllTokens(userId)
  return { ok: true }
})
