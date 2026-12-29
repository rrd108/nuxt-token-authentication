// Test helper: lists the tokens of any user id
export default defineEventHandler(async event => listTokens((await readBody<{ userId: number }>(event)).userId))
