/**
 * @fileoverview The rule that recognises a secret by the name of its variable. It only ever adds
 * masking: no option, metadata key or argument narrows it.
 * @layer Utility
 */

import { includes, split } from './captured'

/** Tokens that mark a secret wherever they appear in a variable name. */
export const SECRET_NAME_MARKERS_ANYWHERE: readonly string[] = Object.freeze([
  'SECRET',
  'SECRETS',
  'PASSWORD',
  'PASSWORDS',
  'PASSWD',
  'PASSPHRASE',
  'PEPPER',
  'CREDENTIAL',
  'CREDENTIALS',
  'PRIVATE'
])

/** Tokens that mark a secret when they are the last token of a variable name. */
export const SECRET_NAME_MARKERS_LAST: readonly string[] = Object.freeze([
  'KEY',
  'KEYS',
  'TOKEN',
  'TOKENS'
])

/**
 * Whether a variable name carries a secret marker.
 *
 * The name is split on `_` and the tokens are compared case-sensitively.
 *
 * @param variable - The environment variable name.
 * @returns True when any token is in {@link SECRET_NAME_MARKERS_ANYWHERE}, or the last token is in
 * {@link SECRET_NAME_MARKERS_LAST}.
 * @example
 * ```typescript
 * hasSecretMarker('JWT_SECRET_PREVIOUS') // true
 * hasSecretMarker('ACCESS_TOKEN_TTL_SECONDS') // false
 * ```
 */
export function hasSecretMarker(variable: string): boolean {
  const tokens = split(variable, '_')
  for (let at = 0; at < tokens.length; at += 1) {
    if (includes(SECRET_NAME_MARKERS_ANYWHERE, tokens[at] as string)) return true
  }
  return includes(SECRET_NAME_MARKERS_LAST, tokens[tokens.length - 1] as string)
}
