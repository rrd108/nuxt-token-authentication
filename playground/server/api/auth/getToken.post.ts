export default defineEventHandler(async (event) => {
  const db = useDatabase()
  const data = await readBody(event)

  const { authTable } = useRuntimeConfig().nuxtTokenAuthentication

  // for table names we need and extra {} - see https://github.com/unjs/db0/issues/77
  const { rows } = await db.sql`SELECT * FROM {${authTable}} WHERE email = ${data.email} LIMIT 1`
  const user = rows?.[0]

  // Playground only: plain-text password. Use bcrypt.compare in a real app (see README).
  if (!user || user.password !== data.password) {
    throw createError({ statusCode: 401, statusMessage: 'Email or password is incorrect' })
  }

  const tokens = await createToken(user.id as number)
  delete user.password
  return { user, ...tokens }
})
