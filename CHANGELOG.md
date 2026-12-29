# Changelog

## v2.2.0

[compare changes](https://github.com/rrd108/nuxt-token-authentication/compare/v2.1.1...v2.2.0)

### 🚀 Enhancements

- Check tokens on selected routes only, list and revoke single tokens ([98e1650](https://github.com/rrd108/nuxt-token-authentication/commit/98e1650))

### 📖 Documentation

- Add the upgrade note for 2.1.1 ([40c7d28](https://github.com/rrd108/nuxt-token-authentication/commit/40c7d28))

### ❤️ Contributors

- Rrd108 ([@rrd108](https://github.com/rrd108))

## v2.1.1

[compare changes](https://github.com/rrd108/nuxt-token-authentication/compare/v2.1.0...v2.1.1)

> **Upgrading from 2.1.0 or earlier:** a public route with a `[param]` entry in `noAuthRoutes` may now answer `401` if the files of its path use different param names, for example `orders/[id].get.ts` next to `orders/[itemId].post.ts`. Use the same param name in all files of the path. If a public request is served by a catch-all because the more specific route does not handle its method, add a file for that method to the specific route. See [Routes without authentication](https://github.com/rrd108/nuxt-token-authentication#routes-without-authentication).

### 🩹 Fixes

- Require a token when the router falls back to a noAuthRoutes route ([7129beb](https://github.com/rrd108/nuxt-token-authentication/commit/7129beb))
- Retry the token table upgrade after a temporary failure ([22ecc0f](https://github.com/rrd108/nuxt-token-authentication/commit/22ecc0f))
- Wait at most 5 seconds for a database lock ([949b5fa](https://github.com/rrd108/nuxt-token-authentication/commit/949b5fa))

### ❤️ Contributors

- Rrd108 ([@rrd108](https://github.com/rrd108))

## v2.1.0

[compare changes](https://github.com/rrd108/nuxt-token-authentication/compare/v2.0.1...v2.1.0)

### 🚀 Enhancements

- Support db0 0.4 ([21313b6](https://github.com/rrd108/nuxt-token-authentication/commit/21313b6))
- Authenticate WebSocket upgrades with authenticateUpgrade ([b0f68f6](https://github.com/rrd108/nuxt-token-authentication/commit/b0f68f6))
- Warn about routeRules proxies under /api ([4297ae2](https://github.com/rrd108/nuxt-token-authentication/commit/4297ae2))

### 🩹 Fixes

- Revoke the refresh token of the same login on logout ([8ec1e1b](https://github.com/rrd108/nuxt-token-authentication/commit/8ec1e1b))
- Make refresh token rotation atomic ([0ebffb9](https://github.com/rrd108/nuxt-token-authentication/commit/0ebffb9))
- Resolve type errors and type-check the server code and fixtures ([62d7cb4](https://github.com/rrd108/nuxt-token-authentication/commit/62d7cb4))
- Revoke legacy tokens on logout and revokeAllTokens ([f6151c6](https://github.com/rrd108/nuxt-token-authentication/commit/f6151c6))
- Reset the shared database connection only on connection errors ([89e4560](https://github.com/rrd108/nuxt-token-authentication/commit/89e4560))
- Exempt only the named route for [param] entries in noAuthRoutes ([db425dc](https://github.com/rrd108/nuxt-token-authentication/commit/db425dc))
- Also warn about /api proxies written with extra slashes ([422aea4](https://github.com/rrd108/nuxt-token-authentication/commit/422aea4))
- Keep a tokenAbilities list from runtimeConfig as it is ([fdbad23](https://github.com/rrd108/nuxt-token-authentication/commit/fdbad23))
- Count IPv6 clients by /64 and limit requests without a client IP ([e7be8d1](https://github.com/rrd108/nuxt-token-authentication/commit/e7be8d1))
- Ship the types of the server helpers ([5a3a79e](https://github.com/rrd108/nuxt-token-authentication/commit/5a3a79e))

### 💅 Refactors

- Work out the path of a WebSocket upgrade once ([9647088](https://github.com/rrd108/nuxt-token-authentication/commit/9647088))

### 📖 Documentation

- Update for the upcoming 2.1.0 release ([03fe168](https://github.com/rrd108/nuxt-token-authentication/commit/03fe168))

### ❤️ Contributors

- Rrd108 ([@rrd108](https://github.com/rrd108))

## v2.0.1

[compare changes](https://github.com/rrd108/nuxt-token-authentication/compare/v2.0.0...v2.0.1)

### 🩹 Fixes

- Reject blank and too-short tokens before any lookup ([7cbc3b7](https://github.com/rrd108/nuxt-token-authentication/commit/7cbc3b7))
- Require a token for the bare /api path ([3a3f2c7](https://github.com/rrd108/nuxt-token-authentication/commit/3a3f2c7))

### ❤️ Contributors

- Rrd108 ([@rrd108](https://github.com/rrd108))

## v2.0.0

[compare changes](https://github.com/rrd108/nuxt-token-authentication/compare/v1.3.0...v2.0.0)

### 🚀 Enhancements

- Hashed tokens with expiry, refresh tokens, abilities, rate limiting and cookie sessions ([6885195](https://github.com/rrd108/nuxt-token-authentication/commit/6885195))

### 🩹 Fixes

- **deps:** Update nuxtjs monorepo to v3.14.1592 ([217bcbd](https://github.com/rrd108/nuxt-token-authentication/commit/217bcbd))
- **deps:** Update dependency @antfu/eslint-config to v3.11.2 ([5bc55ca](https://github.com/rrd108/nuxt-token-authentication/commit/5bc55ca))
- **deps:** Update dependency @antfu/eslint-config to v3.12.0 ([b81e5c7](https://github.com/rrd108/nuxt-token-authentication/commit/b81e5c7))
- **deps:** Update dependency @antfu/eslint-config to v3.16.0 ([39b93e1](https://github.com/rrd108/nuxt-token-authentication/commit/39b93e1))
- **deps:** Update nuxtjs monorepo to v3.17.6 ([7a9182b](https://github.com/rrd108/nuxt-token-authentication/commit/7a9182b))
- Repair migrations, migrate CLI build and lint ([1a20bd2](https://github.com/rrd108/nuxt-token-authentication/commit/1a20bd2))
- ⚠️  Keep database credentials out of public runtime config ([33c2933](https://github.com/rrd108/nuxt-token-authentication/commit/33c2933))
- Match noAuthRoutes literally except for [param] segments ([12f820c](https://github.com/rrd108/nuxt-token-authentication/commit/12f820c))
- Harden rate limiting, proxy IP handling and token ownership ([a41476e](https://github.com/rrd108/nuxt-token-authentication/commit/a41476e))

### 🏡 Chore

- **release:** V1.2.1 ([3e52e41](https://github.com/rrd108/nuxt-token-authentication/commit/3e52e41))
- Read npm token from NPM_TOKEN, ignore .npm-token ([17cadb8](https://github.com/rrd108/nuxt-token-authentication/commit/17cadb8))
- Drop npm auth token from project .npmrc ([7f3fe78](https://github.com/rrd108/nuxt-token-authentication/commit/7f3fe78))

#### ⚠️ Breaking Changes

- ⚠️  Keep database credentials out of public runtime config ([33c2933](https://github.com/rrd108/nuxt-token-authentication/commit/33c2933))

### ❤️ Contributors

- Rrd108 ([@rrd108](https://github.com/rrd108))

## v1.2.1

[compare changes](https://github.com/rrd108/nuxt-token-authentication/compare/v1.2.0...v1.2.1)

## v1.1.1

[compare changes](https://github.com/rrd108/nuxt-token-authentication/compare/v1.1.0...v1.1.1)

## v1.0.1

[compare changes](https://github.com/rrd108/nuxt-token-authentication/compare/v1.0.1...v1.0.1)

## v1.0.1

[compare changes](https://github.com/rrd108/nuxt-token-authentication/compare/v0.1.1...v1.0.1)

### 🏡 Chore

- **release:** V0.1.1 ([1120f80](https://github.com/rrd108/nuxt-token-authentication/commit/1120f80))

### ❤️ Contributors

- Rrd108 ([@rrd108](http://github.com/rrd108))

## v0.1.1

[compare changes](https://github.com/rrd108/nuxt-token-authentication/compare/v0.0.11...v0.1.1)

### 🚀 Enhancements

- Auth table and field name can be set from config fix #6 ([#6](https://github.com/rrd108/nuxt-token-authentication/issues/6))
- Add tokenHeader as optional ([82a797a](https://github.com/rrd108/nuxt-token-authentication/commit/82a797a))

### 🏡 Chore

- Defu added ([3cee26e](https://github.com/rrd108/nuxt-token-authentication/commit/3cee26e))

### ❤️ Contributors

- Rrd108 <rrd@webmania.cc>

## v0.0.11

[compare changes](https://github.com/rrd108/nuxt-token-authentication/compare/v0.0.10...v0.0.11)

### 🏡 Chore

- **release:** V0.0.10 ([2eeb30c](https://github.com/rrd108/nuxt-token-authentication/commit/2eeb30c))

### ❤️ Contributors

- Rrd108 <rrd@webmania.cc>

## v0.0.10

[compare changes](https://github.com/rrd108/nuxt-token-authentication/compare/v0.0.9...v0.0.10)

### 🏡 Chore

- **release:** V0.0.9 ([5755aba](https://github.com/rrd108/nuxt-token-authentication/commit/5755aba))

### ❤️ Contributors

- Rrd108 <rrd@webmania.cc>

## v0.0.9

[compare changes](https://github.com/rrd108/nuxt-token-authentication/compare/v0.0.8...v0.0.9)

## v0.0.7

[compare changes](https://github.com/rrd108/nuxt-token-authentication/compare/v0.0.6...v0.0.7)

## v0.0.5

[compare changes](https://github.com/rrd108/nuxt-token-authentication/compare/v0.0.4...v0.0.5)

### 🩹 Fixes

- Add missing import ([5bc6df0](https://github.com/rrd108/nuxt-token-authentication/commit/5bc6df0))

### ❤️ Contributors

- Daniel Roe ([@danielroe](http://github.com/danielroe))

## v0.0.3

[compare changes](https://github.com/rrd108/nuxt-token-authentication/compare/v0.0.2...v0.0.3)

### 🏡 Chore

- **release:** V0.0.2 ([ac4355e](https://github.com/rrd108/nuxt-token-authentication/commit/ac4355e))
- **release:** V0.0.3 ([f7a35a3](https://github.com/rrd108/nuxt-token-authentication/commit/f7a35a3))
- **release:** V0.0.2 ([53151f9](https://github.com/rrd108/nuxt-token-authentication/commit/53151f9))

### ❤️ Contributors

- Rrd108 <rrd@webmania.cc>

## v0.0.2

[compare changes](https://github.com/rrd108/nuxt-token-authentication/compare/v0.0.2...v0.0.2)

### 🏡 Chore

- **release:** V0.0.2 ([ac4355e](https://github.com/rrd108/nuxt-token-authentication/commit/ac4355e))
- **release:** V0.0.3 ([f7a35a3](https://github.com/rrd108/nuxt-token-authentication/commit/f7a35a3))

### ❤️ Contributors

- Rrd108 <rrd@webmania.cc>

## v0.0.3

[compare changes](https://github.com/rrd108/nuxt-token-authentication/compare/v0.0.2...v0.0.3)

### 🏡 Chore

- **release:** V0.0.2 ([ac4355e](https://github.com/rrd108/nuxt-token-authentication/commit/ac4355e))

### ❤️ Contributors

- Rrd108 <rrd@webmania.cc>

## v0.0.2
