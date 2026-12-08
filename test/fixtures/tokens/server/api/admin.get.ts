export default defineEventHandler((event) => {
  requireAbility(event, 'admin')
  return { ok: true }
})
