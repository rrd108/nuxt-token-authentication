// Test helper: issues tokens for any user id (a real app checks the password first)
export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const tokens = await createToken(body.userId, {
    name: body.name,
    abilities: body.abilities,
    expiresIn: body.expiresIn,
    refresh: body.refresh,
  })
  if (body.cookie)
    setAuthCookie(event, tokens)
  return tokens
})
