export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  return refreshToken(body.refreshToken)
})
