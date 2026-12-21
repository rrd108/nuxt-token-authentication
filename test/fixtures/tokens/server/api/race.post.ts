// Test helper: starts several operations in the same tick, so they overlap on every run.
// Authenticated, because `logout` revokes the token of this request.
export default defineEventHandler(async (event) => {
  const { refreshToken: token, operations } = await readBody<{ refreshToken: string, operations: string[] }>(event)
  const run: Record<string, () => Promise<unknown>> = {
    refresh: () => refreshToken(token),
    logout: () => revokeToken(event),
    revokeAll: () => revokeAllTokens(1),
  }
  const results = await Promise.allSettled(operations.map(operation => run[operation]!()))
  return results.map(result => result.status === 'fulfilled'
    ? { status: 200, body: result.value }
    : { status: result.reason.statusCode ?? 500 })
})
