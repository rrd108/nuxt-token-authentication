export default defineEventHandler((event) => {
  requireAbility(event, 'write')
  return { ok: true }
})
