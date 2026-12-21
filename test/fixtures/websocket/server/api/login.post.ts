// Test helper: issues tokens for any user id (a real app checks the password first)
export default defineEventHandler(async event => createToken((await readBody(event)).userId))
