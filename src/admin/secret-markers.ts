/**
 * @fileoverview The rule that recognises a secret by the name of its variable. It only ever adds
 * masking: no option, metadata key or argument narrows it.
 * @layer Utility
 */

import { append, endsWith, includes, indexOf, ownValue, upper } from './captured'

/** Markers of a secret wherever they end a word of a variable name. */
export const SECRET_NAME_MARKERS_ANYWHERE: readonly string[] = Object.freeze([
  'SECRET',
  'SECRETS',
  'PASSWORD',
  'PASSWORDS',
  'PASSWD',
  'PASS',
  'PWD',
  'PASSPHRASE',
  'PEPPER',
  'SALT',
  'CREDENTIAL',
  'CREDENTIALS',
  'PRIVATE',
  'AUTH',
  'DSN',
  'CONNECTION_STRING',
  'CONNECTIONSTRING'
])

/** Markers of a secret when they end a variable name. */
export const SECRET_NAME_MARKERS_LAST: readonly string[] = Object.freeze([
  'KEY',
  'KEYS',
  'TOKEN',
  'TOKENS'
])

/** Words that say which copy of a value a name holds, so the word before them ends the name. */
export const COPY_WORDS: readonly string[] = Object.freeze([
  'CURRENT',
  'PREVIOUS',
  'NEXT',
  'OLD',
  'NEW'
])

const DIGITS = '0123456789'
const WORD_CHARACTERS = `ABCDEFGHIJKLMNOPQRSTUVWXYZ${DIGITS}`

/** A word without the digits it ends with. */
function unnumbered(word: string): string {
  let text = ''
  let digits = ''
  for (let at = 0; at < word.length; at += 1) {
    const character = word[at] as string
    if (indexOf(DIGITS, character) !== -1) {
      digits += character
    } else {
      text += digits + character
      digits = ''
    }
  }
  return text
}

/**
 * The runs of letters and digits of a name in upper case, and the words they hold as one text with
 * `_` after each: a word is a run without the digits it ends with, and a run of digits alone is none.
 */
function wordsOf(name: string): { readonly runs: string[]; readonly joined: string } {
  // The space ends the last word inside the loop. A read past the end of a string would be answered
  // by whatever `Object.prototype` holds at that index.
  const text = `${upper(name)} `
  // Stryker disable next-line ArrayDeclaration: an element added here is not in upper case, so it holds no marker, and only the last word that names no copy or version is read by position. Held by secret-markers.spec.ts, 'what the equivalent mutants rest on'.
  const runs: string[] = []
  // Stryker disable next-line StringLiteral: text put here precedes the first word, and markers match the end of a word. Held by secret-markers.spec.ts, 'what the equivalent mutants rest on'.
  let joined = ''
  // Stryker disable next-line StringLiteral: text put here precedes the first word, and markers match the end of a word. Held by secret-markers.spec.ts, 'what the equivalent mutants rest on'.
  let word = ''
  let at = 0
  let left = text.length
  while (left--) {
    const character = text[at++] as string
    if (indexOf(WORD_CHARACTERS, character) !== -1) {
      word += character
    } else {
      if (word !== '') append(runs, word)
      const kept = unnumbered(word)
      if (kept !== '') joined += `${kept}_`
      word = ''
    }
  }
  return { runs, joined }
}

/**
 * The word the last-word markers are compared with: the last that names neither a copy nor a
 * version, or else none. A version is `V` with its number, in the same run or in the next one.
 */
function stemOf(runs: readonly string[]): string {
  let numbered = false
  for (let at = runs.length - 1; at >= 0; at -= 1) {
    const run = ownValue(runs, at) as string
    const word = unnumbered(run)
    if (word === '') {
      numbered = true
    } else if ((word === 'V' && (numbered || run !== word)) || includes(COPY_WORDS, word)) {
      numbered = false
    } else {
      return word
    }
  }
  // Stryker disable next-line StringLiteral: reached only when every word names a copy or a version or none is left, and no marker ends the text put here. Held by secret-markers.spec.ts, 'what the equivalent mutants rest on'.
  return ''
}

/**
 * Whether a variable name carries a secret marker.
 *
 * The name is upper-cased and split into words on every character that is not a letter or a digit, and
 * the digits a word ends with are ignored. A marker matches the end of a word, so `APIKEY`,
 * `JWTSECRET` and `API_KEY2` carry one.
 *
 * @param variable - The environment variable name.
 * @returns True when a word ends with one of {@link SECRET_NAME_MARKERS_ANYWHERE}, or the name ends
 * with one of {@link SECRET_NAME_MARKERS_LAST}, leaving out any trailing `CURRENT`, `PREVIOUS`,
 * `NEXT`, `OLD`, `NEW` or version such as `V2` or `V_2`.
 * @example
 * ```typescript
 * hasSecretMarker('JWT_KEY_PREVIOUS') // true
 * hasSecretMarker('ACCESS_TOKEN_TTL_SECONDS') // false
 * ```
 */
export function hasSecretMarker(variable: string): boolean {
  const { runs, joined } = wordsOf(variable)
  let left = SECRET_NAME_MARKERS_ANYWHERE.length
  while (left--) {
    if (indexOf(joined, `${SECRET_NAME_MARKERS_ANYWHERE[left] as string}_`) !== -1) return true
  }
  const stem = stemOf(runs)
  for (let at = 0; at < SECRET_NAME_MARKERS_LAST.length; at += 1) {
    if (endsWith(stem, SECRET_NAME_MARKERS_LAST[at] as string)) return true
  }
  return false
}
