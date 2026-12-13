/**
 * @fileoverview The rule that recognises a secret by the name of its variable. It only ever adds
 * masking: no option, metadata key or argument narrows it.
 * @layer Utility
 */

import { append, endsWith, includes, indexOf, upper } from './captured'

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
const COPY_WORDS: readonly string[] = Object.freeze(['CURRENT', 'PREVIOUS', 'NEXT', 'OLD', 'NEW'])

const DIGITS = '0123456789'
const WORD_CHARACTERS = `ABCDEFGHIJKLMNOPQRSTUVWXYZ${DIGITS}`

/** The words of a name in upper case: the runs of letters and digits. */
function wordsOf(name: string): string[] {
  // The space ends the last word inside the loop.
  const text = `${upper(name)} `
  const words: string[] = []
  let word = ''
  for (let at = 0; at < text.length; at += 1) {
    const character = text[at] as string
    if (indexOf(WORD_CHARACTERS, character) !== -1) {
      word += character
    } else if (word !== '') {
      append(words, word)
      word = ''
    }
  }
  return words
}

/** Whether a word names a copy: one of {@link COPY_WORDS}, or a number. */
function isCopyWord(word: string): boolean {
  if (includes(COPY_WORDS, word)) return true
  for (let at = 0; at < word.length; at += 1) {
    if (indexOf(DIGITS, word[at] as string) === -1) return false
  }
  return true
}

/** The word the last-word markers are compared with: the last that names no copy, or else the first. */
function stemOf(words: readonly string[]): string {
  let end = words.length
  while (end > 1 && isCopyWord(words[end - 1] as string)) end -= 1
  return words[end - 1] ?? ''
}

/**
 * Whether a variable name carries a secret marker.
 *
 * The name is upper-cased and split into words on every character that is not a letter or a digit. A
 * marker matches the end of a word, so `APIKEY` and `JWTSECRET` carry one.
 *
 * @param variable - The environment variable name.
 * @returns True when a word ends with one of {@link SECRET_NAME_MARKERS_ANYWHERE}, or the name ends
 * with one of {@link SECRET_NAME_MARKERS_LAST}, leaving out any trailing number or `CURRENT`,
 * `PREVIOUS`, `NEXT`, `OLD` or `NEW`.
 * @example
 * ```typescript
 * hasSecretMarker('JWT_KEY_PREVIOUS') // true
 * hasSecretMarker('ACCESS_TOKEN_TTL_SECONDS') // false
 * ```
 */
export function hasSecretMarker(variable: string): boolean {
  const words = wordsOf(variable)
  let joined = '_'
  for (let at = 0; at < words.length; at += 1) joined += `${words[at] as string}_`
  for (let at = 0; at < SECRET_NAME_MARKERS_ANYWHERE.length; at += 1) {
    if (indexOf(joined, `${SECRET_NAME_MARKERS_ANYWHERE[at] as string}_`) !== -1) return true
  }
  const stem = stemOf(words)
  for (let at = 0; at < SECRET_NAME_MARKERS_LAST.length; at += 1) {
    if (endsWith(stem, SECRET_NAME_MARKERS_LAST[at] as string)) return true
  }
  return false
}
