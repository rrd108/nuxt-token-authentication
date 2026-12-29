# Nuxt Token Authentication

[![npm version][npm-version-src]][npm-version-href]
[![npm downloads][npm-downloads-src]][npm-downloads-href]
[![License][license-src]][license-href]
[![Nuxt][nuxt-src]][nuxt-href]

This Nuxt module protects your Nuxt server API routes with tokens: hashed, expiring access tokens with abilities, refresh tokens, an optional httpOnly cookie session with CSRF protection, and rate limiting of failed attempts.

## Features

- **Hashed tokens:** only a SHA-256 hash of each token is stored, in a table the module creates for you.
- **Expiry and refresh tokens:** short-lived access tokens, rotated refresh tokens.
- **Abilities:** limit what a token may do, check it with `requireAbility(event, 'admin')`.
- **Header or cookie:** send the token in a header, or keep it in an httpOnly cookie (with CSRF protection).
- **Rate limiting:** clients sending unknown tokens are blocked for a while.
- **WebSockets:** check the token of an upgrade with `authenticateUpgrade(request)`.
- **Databases:** SQLite, MySQL and PostgreSQL through [db0](https://db0.unjs.io).

## Quick Setup

### 1. Add `nuxt-token-authentication` dependency to your project

```bash
# Using pnpm
pnpm add nuxt-token-authentication

# Using yarn
yarn add nuxt-token-authentication

# Using npm
npm install nuxt-token-authentication
```

### 2. Add `nuxt-token-authentication` to `modules` and set up your database

```ts
export default defineNuxtConfig({
  modules: ["nuxt-token-authentication"],
  nuxtTokenAuthentication: {
    connector: {
      name: "sqlite", // or "mysql", "postgresql"
      options: { path: "./data/users.sqlite3" },
    },
    // routes that do not require authentication; query params are ignored
    noAuthRoutes: ["POST:/api/auth/login", "POST:/api/auth/refresh", "GET:/api/orders/[id]"],
  },
});
```

All options, with their defaults:

| Option | Default | |
| --- | --- | --- |
| `authTable` | `'users'` | Your users table. Tokens point to its `id` column. |
| `tokenHeader` | `'Token'` | Header carrying the token, e.g. `'Authorization'`. |
| `prefix` | `''` | Text before the token in the header, e.g. `'Bearer'`. |
| `noAuthRoutes` | `[]` | `'METHOD:/path'`; `[param]` matches one path segment, everything else is matched literally. A `[param]` entry exempts only the route it names, see [below](#routes-without-authentication). |
| `authRoutes` | `[]` | Check tokens only on these routes, e.g. `['/api/mcp']`; if empty, on every `/api` route, see [below](#tokens-on-selected-routes-only). |
| `tokenTable` | `'personal_access_tokens'` | Table of hashed tokens. Created automatically. |
| `tokenExpiration` | `3600` (1 hour) | Access token lifetime in seconds, `0` for no expiry. |
| `refreshTokenExpiration` | `2592000` (30 days) | Refresh token lifetime in seconds, `0` to not issue refresh tokens. |
| `tokenAbilities` | `['*']` | Abilities of new tokens. `'*'` grants every ability. A list in `runtimeConfig.nuxtTokenAuthentication` replaces this one. |
| `legacyTokens` | `true` | Also accept plain-text tokens from `authTable.tokenField` (1.x style). |
| `tokenField` | `'token'` | Column holding legacy tokens. |
| `hiddenUserColumns` | `['password']` | Columns left out of `event.context.auth.user`. `password` and `tokenField` are always left out. |
| `rateLimiting` | `{ enabled: true, maxAttempts: 5, decayMinutes: 1 }` | Failed attempts per client IP (IPv6: per /64 prefix) before answering `429`. |
| `trustProxy` | `false` | Behind reverse proxies: `true` for one proxy, or the number of proxies. The client IP is then read from `X-Forwarded-For`. Only enable it if your proxies set that header. |
| `sessionGuard` | `'token'` | Read the token from the header (`'token'`), the session cookie (`'session'`) or both (`'both'`). |
| `sessionCookie` | `{ name: 'auth_token', sameSite: 'lax', secure: true }` | Session cookie settings. The cookie is always `httpOnly`. |
| `csrfProtection` | `true` | Reject cross-site `POST`/`PUT`/`PATCH`/`DELETE` requests authenticated by the cookie. |

### 3. Install a database connector

Install the driver of your database: `better-sqlite3`, `mysql2` or `pg`.

### Accessing the options

The module options are stored in the **server-only** runtime config: read them with `useRuntimeConfig().nuxtTokenAuthentication` in your server routes.
Only `tokenHeader` and `prefix` are exposed to the client, at `useRuntimeConfig().public.nuxtTokenAuthentication`, so you can build the authentication header there.

> **Upgrading from 1.x:** earlier versions put all options, including the database connector options, into the public runtime config. Public runtime config is sent to the browser with every page, so if you use MySQL or PostgreSQL, **rotate your database password** after upgrading. Change `useRuntimeConfig().public.nuxtTokenAuthentication` to `useRuntimeConfig().nuxtTokenAuthentication` in your server code.
>
> Tokens stored in your users table keep working (`legacyTokens: true`), but they never expire and have every ability. Issue new tokens with `createToken` on the next login, then set `legacyTokens: false`. Tokens shorter than 8 characters (after trimming whitespace) are rejected without a lookup, legacy ones included, and an empty `tokenField` value never matches.
>
> Rate limiting is now active (it was an option without effect in 1.x). **Behind a reverse proxy** (nginx, a load balancer, ...) every request comes from the proxy's IP, so set `trustProxy: true` (or the number of proxies, e.g. `2` for a CDN in front of nginx) if the proxies set `X-Forwarded-For`, or a few bad tokens from anyone block all your users. The module logs a warning when it sees this header while `trustProxy` is off.
>
> `bcrypt` is no longer installed with the module (it never used it). If your login route imports it, add it to your app: `yarn add bcrypt`.

## Logging in

The module does not check passwords: you write the login route, and call `createToken` once the user is verified.
Create `server/api/auth/login.post.ts` (and add `POST:/api/auth/login` to `noAuthRoutes`):

```ts
import bcrypt from "bcrypt"; // yarn add bcrypt

// Compared when the email is unknown, so unknown and known emails take the same time
const DUMMY_HASH = "$2b$10$G2fqBwBcmP6PyYw56icqbOQKZhDS3VyJwhIlLFLVXtB0HTcEPOt3S";

export default defineEventHandler(async (event) => {
  const { email, password } = await readBody(event);
  const db = useDatabase();
  const { authTable } = useRuntimeConfig().nuxtTokenAuthentication;

  // table names need an extra {} - see https://github.com/unjs/db0/issues/77
  const { rows } = await db.sql`SELECT * FROM {${authTable}} WHERE email = ${email} LIMIT 1`;
  const user = rows?.[0];

  const passwordOk = await bcrypt.compare(String(password), String(user?.password ?? DUMMY_HASH));
  if (!user || !passwordOk) {
    // same answer for unknown email and wrong password
    throw createError({ statusCode: 401, statusMessage: "Email or password is incorrect" });
  }

  const tokens = await createToken(user.id as number);
  // tokens = { token, expiresAt, refreshToken, refreshExpiresAt, abilities }
  delete user.password;
  return { user, ...tokens };
});
```

(`useDatabase()` needs `nitro.experimental.database` and a `nitro.database.default` connection; you can also use any other database client here.)

Store the tokens on the client and send the access token in the header:

```ts
const { tokenHeader, prefix } = useRuntimeConfig().public.nuxtTokenAuthentication;
await $fetch("/api/orders", {
  headers: { [tokenHeader]: prefix ? `${prefix} ${token}` : token },
});
```

Every `/api` and `/api/*` route except `noAuthRoutes` then requires a valid token, unless you [select the routes](#tokens-on-selected-routes-only). Routes outside `/api` (e.g. `server/routes/`) are not protected.

Two kinds of requests under `/api` never reach the token check, because Nitro handles them before or without middleware: [`routeRules` proxies](#routerules-proxies) and [WebSocket upgrades](#websockets).

### Routes without authentication

A `noAuthRoutes` entry with a `[param]` segment exempts only the route it names, not other routes whose path also fits the pattern. With `GET:/api/orders/[id]` in `noAuthRoutes`:

| Request | Served by | Token |
| --- | --- | --- |
| `GET /api/orders/123` | `server/api/orders/[id].get.ts` | not required |
| `GET /api/orders/export` | `server/api/orders/export.get.ts` | **required**, unless you also list `GET:/api/orders/export` |
| `GET /api/orders/123`, without an `orders/[id]` route | a catch-all, e.g. `server/api/[...path].ts` | **required** |
| `GET /api/orders/123`, if only `orders/[id].delete.ts` exists | a catch-all, e.g. `server/api/orders/[...].ts` | **required**, even if you list the catch-all |

> **Upgrading from 2.0.1 or earlier:** a `[param]` entry used to exempt every path that fits the pattern, so none of the requests in the table needed a token. If one of your public routes answers `401` after upgrading, add an entry that names it.

> **Upgrading from 2.1.0 or earlier:** a public route with a `[param]` entry may now answer `401` if the files of its path use different param names, for example `orders/[id].get.ts` next to `orders/[itemId].post.ts`. Use the same param name in all files of the path. If a public request is served by a catch-all because the more specific route does not handle its method, add a file for that method to the specific route.

The last row applies whenever the route a path belongs to does not handle the method and the router falls back to another one. So give the files of one path the same param name: next to `orders/[id].get.ts`, a `[param]` entry exempts `orders/[id].post.ts`, but may not exempt `orders/[orderId].post.ts`.

The param name in the entry does not have to be the same as in the file name. A catch-all entry (`GET:/api/files/[...slug]`) exempts its route for a single segment only: `/api/files/a`, but not `/api/files/a/b`.

### Tokens on selected routes only

If your app signs its users in another way, and only some routes need a token (e.g. an endpoint for scripts or AI agents), list those in `authRoutes`:

```ts
nuxtTokenAuthentication: {
  authRoutes: ["/api/mcp", "/api/export/[id]"],
}
```

The module then leaves every other `/api` route alone: **protect those yourself**. An entry is the path of the route file without a method, and covers every method of the route. `noAuthRoutes` still exempts single methods of a listed route.

If an entry names no server route (e.g. a typo), the module logs an error and requires a token on every `/api` route. In the handler of a listed route, `requireAbility(event, ability)` also refuses requests that carry no token, so the route stays closed if it is ever left out of the list.

`authenticateUpgrade` ignores `authRoutes`: it requires a token wherever you call it.

### `routeRules` proxies

Nitro serves `proxy` route rules before any middleware, so **a proxy that matches `/api` is served without a token**. The module warns about such rules (in `routeRules` or `nitro.routeRules`) when Nuxt starts or builds.

To protect a proxy, replace the rule with a server route, which runs after the token check:

```ts
// server/api/ext/[...path].ts, instead of routeRules: { "/api/ext/**": { proxy: "https://backend.example/**" } }
export default defineEventHandler((event) => {
  const { pathname, search } = getRequestURL(event);
  // Append the path, do not resolve it with `new URL(path, base)`: `//evil.example` would change the host
  const target = `https://backend.example${pathname.replace(/^\/api\/ext/, "")}${search}`;
  return proxyRequest(event, target);
});
```

`proxyRequest` forwards the request headers, including the user's token or session cookie. If the backend should not get them, override them with the name of your `tokenHeader`: `proxyRequest(event, target, { headers: { [tokenHeader]: "", cookie: "" } })`.

If the proxy is meant to be public, move it out of `/api` (e.g. `/ext/**`). A `noAuthRoutes` entry has no effect on it and does not silence the warning.

## Server helpers

These are auto-imported in your server code:

| Helper | |
| --- | --- |
| `createToken(userId, { name?, abilities?, expiresIn?, refresh? })` | Issue an access token and, unless `refresh: false`, a refresh token. The plain tokens are only returned now; the database stores their hashes. |
| `refreshToken(refreshToken)` | Exchange a refresh token for a new pair. The used refresh token is revoked: of several simultaneous requests with the same token only one succeeds. Throws `401` if it is invalid, expired or already used. |
| `revokeToken(event)` | Log out: revoke the token used for this request and the refresh token of the same login, and clear the session cookie. A legacy token is removed from `tokenField`, which logs out every device using it. |
| `revokeAllTokens(userId)` | Revoke every token of a user, including the legacy token in `tokenField` (with `legacyTokens: true`), e.g. after a password change, or **when you delete the user**. |
| `listTokens(userId)` | The access tokens of a user, the newest first: `{ id, name, abilities, lastUsedAt, expiresAt, createdAt }`. Expired tokens are included, legacy tokens are not. |
| `revokeTokenById(tokenId)` | Revoke one token and the refresh token of the same login. Returns `false` if there is no such token. It does not check whose token it is: do that first if the id comes from a request. |
| `requireAbility(event, ability)` | Throw `403` unless the request's token has the ability. |
| `tokenHasAbility(event, ability)` | The same check, returning a boolean. |
| `setAuthCookie(event, tokens)` / `clearAuthCookie(event)` | Store or remove the access token in the session cookie. |
| `authenticateUpgrade(request)` | Check the token of a WebSocket upgrade, see [WebSockets](#websockets). |
| `pruneExpiredTokens()` | Delete expired tokens. Expired tokens of a user are also removed whenever they get a new one. |

On authenticated requests, `event.context.auth` holds `{ user, abilities, tokenId, via, legacy }`. `user` is the row from `authTable`, without `password`, the legacy `tokenField` column and the columns in `hiddenUserColumns`. Add any other secret column (2FA secrets, reset tokens, ...) to `hiddenUserColumns` before returning `user` to the client.

### Deleting users

Call `revokeAllTokens(user.id)` when you delete a user. SQLite gives a deleted user's id to the next new user (unless the id column is `AUTOINCREMENT`), and tokens point to user ids. If your users table has a `created_at` column, the module also notices that a token belongs to an earlier user with the same id and rejects it; without that column, only `revokeAllTokens` protects you.

If you change or delete the user in a transaction of your own, call `revokeAllTokens` **after** the `COMMIT`. The module uses its own connection, so inside the transaction it can have to wait for the user's row: it gives up after 5 seconds and throws, and other requests wait meanwhile.

### Refresh tokens

Access tokens are short-lived. When one expires the API answers `401` with the status message `Token expired`; exchange the refresh token for a new pair:

```ts
// server/api/auth/refresh.post.ts (add "POST:/api/auth/refresh" to noAuthRoutes)
export default defineEventHandler(async (event) => {
  const { refreshToken: token } = await readBody(event);
  return refreshToken(token);
});
```

The tokens of one login stay linked through every refresh, so `revokeToken(event)` revokes all of them: after logging out, the refresh token no longer works either. Other logins of the user (e.g. on another device) are not affected.

> **Upgrading from 2.0.0 or 2.0.1:** the link is stored in a new `pair_id` column. The module adds it to the token table on first use. If its database user may not alter tables, add the column **before** upgrading, otherwise logins and refreshes fail:
>
> ```sql
> ALTER TABLE personal_access_tokens ADD COLUMN pair_id VARCHAR(36); -- SQLite: TEXT
> ```
>
> Existing tokens keep working, but they are not linked: after logging out with one, its refresh token still works until it is used or expires (30 days by default). Tokens issued from now on, by a login or a refresh, are linked. To close this gap at once, delete the old refresh tokens (users log in again when their access token expires): `DELETE FROM personal_access_tokens WHERE type = 'refresh' AND pair_id IS NULL`.

### Abilities

```ts
const tokens = await createToken(user.id, { abilities: ["orders:read"] });

// server/api/admin/stats.get.ts
export default defineEventHandler((event) => {
  requireAbility(event, "admin"); // 403 for the token above
  // ...
});
```

### Cookie session

With `sessionGuard: 'session'` (or `'both'`), store the access token in an httpOnly cookie at login. The browser then sends it automatically, and JavaScript cannot read it:

```ts
// A longer-lived token without refresh token: the browser cannot refresh it,
// since the refresh token would have to be readable by JavaScript.
const tokens = await createToken(user.id, { expiresIn: 60 * 60 * 24 * 7, refresh: false });
setAuthCookie(event, tokens);
return { user };
```

Because browsers attach cookies to cross-site requests too, `csrfProtection` (on by default) rejects `POST`, `PUT`, `PATCH` and `DELETE` requests authenticated by the cookie unless the `Sec-Fetch-Site` / `Origin` headers show they come from your own site. Requests with the token in the header are not affected.

### WebSockets

With `nitro.experimental.websocket`, upgrade requests do not run middleware, so **WebSocket handlers are not protected, not even under `/api`**. Call `authenticateUpgrade` in the `upgrade` hook of each handler:

```ts
// server/api/chat.ts
export default defineWebSocketHandler({
  async upgrade(request) {
    await authenticateUpgrade(request); // do not forget the await
  },
  open(peer) {
    // the same as event.context.auth on HTTP requests
    const { user } = peer.context.auth as { user: { name: string } };
    peer.send(`Welcome ${user.name}`);
  },
});
```

It applies the rules of the middleware (header or cookie as set in `sessionGuard`, expiry, legacy tokens, rate limiting) and rejects the upgrade with `401`, `403` or `429`. The differences:

- It requires a token wherever you call it, also outside `/api`, unless `noAuthRoutes` has a `GET` entry for the path. Then `peer.context.auth` is not set.
- With `csrfProtection`, upgrades authenticated by the cookie must come from your own origin, although they are `GET` requests. Otherwise other sites could open a socket in the name of your user.
- The client IP for rate limiting is only known on the Node.js server, or with `trustProxy`. Elsewhere all upgrades share one limit, see [below](#rate-limiting).

Browsers cannot set headers on a `WebSocket`, so browser clients need the [cookie session](#cookie-session). The token is checked only once, at the upgrade: a socket stays open after the token expires or is revoked, unless you close it.

### Rate limiting

A client IP that sends `maxAttempts` unknown tokens within `decayMinutes` gets `429 Too Many Requests` (with `Retry-After`) until the window ends. Requests without a token and expired tokens are not counted.
IPv6 clients are counted by their /64 prefix, because one client can usually use every address in it.
The counters live in Nitro storage, in memory by default. With several server instances, mount a shared driver (e.g. Redis) in `nitro.storage`.

Behind a reverse proxy, set `trustProxy: true` (one proxy) or the number of proxies, so the client IP is read from `X-Forwarded-For`; otherwise all clients share the proxy's IP and block each other. The header is read **from the right**: each proxy appends the address it received the request from, while the entries on the left come from the client and can be forged. Expired counters are removed from the storage once a minute.
The limit is approximate: requests arriving at the same moment can each get through before the counter is updated. Tokens created by `createToken` (256 random bits) cannot be guessed anyway; the limit mostly protects legacy tokens.

Requests without a known client IP share one limit, so failed attempts of one of them block all of them for a while:

- Calls to your API from the server. `useFetch` and `event.$fetch` (or `useRequestFetch()`) pass on the request they are made for, so they are counted as its client. The plain `$fetch` does not: use the others when you forward the token of a client.
- Platforms that do not tell Nitro the client IP. Set `trustProxy` there if they send `X-Forwarded-For`.

## Implementing Route Access Control

You can limit access to pages by adding a route middleware. For example, the following code will redirect to `/admin/login` if the user is not logged in and the route starts with `/admin`. This is only for user experience: the server checks the token on every API request.

```ts
export default defineNuxtRouteMiddleware((to, from) => {
  const user = useState("user");
  if (!user.value && to.path.startsWith("/admin")) {
    return navigateTo("/admin/login");
  }
});
```

## Development

```bash
# Install dependencies
yarn

# Generate type stubs
yarn dev:prepare

# Develop with the playground
yarn dev

# Build the playground
yarn dev:build

# Run ESLint
yarn lint

# Run Vitest
yarn test
yarn test:watch

# Check the types of the module, the test fixtures and the playground
yarn test:types

# Release new version
yarn release
```

<!-- Badges -->

[npm-version-src]: https://img.shields.io/npm/v/nuxt-token-authentication/latest.svg?style=flat&colorA=020420&colorB=00DC82
[npm-version-href]: https://npmjs.com/package/nuxt-token-authentication
[npm-downloads-src]: https://img.shields.io/npm/dm/nuxt-token-authentication.svg?style=flat&colorA=020420&colorB=00DC82
[npm-downloads-href]: https://npmjs.com/package/nuxt-token-authentication
[license-src]: https://img.shields.io/npm/l/nuxt-token-authentication.svg?style=flat&colorA=020420&colorB=00DC82
[license-href]: https://npmjs.com/package/nuxt-token-authentication
[nuxt-src]: https://img.shields.io/badge/Nuxt-020420?logo=nuxt.js
[nuxt-href]: https://nuxt.com
