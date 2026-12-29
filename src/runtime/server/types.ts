export interface AuthContext {
  /** The authenticated user's row from `authTable`, without the `password` column */
  user: Record<string, unknown>
  /** Abilities of the token used for this request. Legacy tokens have `['*']`. */
  abilities: string[]
  /** Id of the row in `tokenTable`, `null` for legacy tokens */
  tokenId: number | null
  /** Where the token came from */
  via: 'header' | 'cookie'
  /** `true` when the token came from the `tokenField` column of `authTable` */
  legacy: boolean
}

export interface IssuedTokens {
  /** Plain access token. It is only available now: the database stores its hash. */
  token: string
  expiresAt: Date | null
  /** Plain refresh token, unless `refreshTokenExpiration` is 0 */
  refreshToken?: string
  refreshExpiresAt?: Date | null
  abilities: string[]
}

/** A token as `listTokens` returns it, without its hash */
export interface TokenInfo {
  /** For `revokeTokenById` */
  id: number
  name: string
  abilities: string[]
  /** Updated at most once a minute, `null` if never used */
  lastUsedAt: Date | null
  expiresAt: Date | null
  createdAt: Date
}

export interface CreateTokenOptions {
  /** Label for the token, e.g. the device name. Default: `'default'` */
  name?: string
  /** Default: the `tokenAbilities` module option */
  abilities?: string[]
  /** Lifetime in seconds, `0` or `null` for no expiry. Default: the `tokenExpiration` module option */
  expiresIn?: number | null
  /** Also issue a refresh token. Default: `true` when `refreshTokenExpiration` is set */
  refresh?: boolean
}
