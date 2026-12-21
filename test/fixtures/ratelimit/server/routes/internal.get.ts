// Calls the API from the server, as pages do during SSR. `event.$fetch` (used by `useFetch`)
// passes the context of the outer request on, the global `$fetch` does not.
export default defineEventHandler(async (event) => {
  const { token, withEvent } = getQuery<{ token: string, withEvent?: string }>(event)
  const init = {
    headers: { Token: token },
    ignoreResponseError: true,
  }
  const body: any = withEvent
    ? await event.$fetch('/api/me', init)
    : await $fetch('/api/me', init)
  return { status: body.statusCode ?? 200 }
})
