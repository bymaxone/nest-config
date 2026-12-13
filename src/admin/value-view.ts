/**
 * @fileoverview What may be shown of one validated value. Every check for credentials runs on the
 * whole value before any of it is cut, and a value the checks cannot clear is masked.
 * @layer Utility
 */

import { append, cut, indexOf, isArray, isFiniteNumber } from './captured'
import { matches, ownValue, parseUrl } from './captured'
import type { ParsedUrl } from './captured'
import type { ConfigMaskedReason, ConfigState, ConfigUrlDescription } from './types'
import type { ConfigPlainValue } from './types'

/** The limits a plain value is cut to. */
export interface ValueLimits {
  readonly maxValueLength: number
  readonly maxListItems: number
}

/** The members of a variable description that depend on its value. */
export interface ValueView {
  readonly state: ConfigState
  readonly value?: ConfigPlainValue
  readonly url?: ConfigUrlDescription
  readonly maskedReason?: ConfigMaskedReason
  readonly isTruncated?: true
}

type Item = string | number | boolean

const CREDENTIALS: ValueView = { state: 'masked', maskedReason: 'credentials' }
const UNREPRESENTABLE: ValueView = { state: 'masked', maskedReason: 'unrepresentable' }

/**
 * Whether a validated value counts as set.
 *
 * @param value - The value.
 * @returns False for undefined, null, an empty string and an empty list.
 */
export function isSetValue(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return false
  return !isArray(value) || value.length > 0
}

/** A connection string or a query naming a secret: the name, then `=`. */
const SECRET_ASSIGNMENT = /(?:password|passwd|pwd|secret|token|key|signature)\s*=/i

/** Whether an `@` follows the first occurrence of a mark. */
function atFollows(text: string, mark: string): boolean {
  const at = indexOf(text, mark)
  return at !== -1 && indexOf(text, '@', at + mark.length) !== -1
}

/**
 * Whether a text has the shape of one holding a credential: an `@` after a `:` or a `//`, which is
 * where `user:password@host` and URL userinfo put it, or an assignment to a name of a secret.
 */
function holdsCredentialShape(text: string): boolean {
  return atFollows(text, ':') || atFollows(text, '//') || matches(SECRET_ASSIGNMENT, text)
}

/**
 * An `@` after the authority of a text: past the scheme and its slashes, behind the first `/`, `\`,
 * `?` or `#`. An unencoded one of those in a password ends the authority early, so the text before it
 * is read as host and port. The text itself is searched because parsing drops a dot segment, `@` and all.
 * The match may start at any `:`, since what matches from a later one also matches from the first.
 */
const AT_AFTER_AUTHORITY = /:[/\\]*(?![/\\])[^/\\?#]*[/\\?#][^]*@/

/** Whether a URL holds, outside its userinfo, what userinfo or a connection string would. */
function holdsStrayCredential({ hostname, pathname }: ParsedUrl, text: string): boolean {
  return (
    indexOf(hostname, ';') !== -1 ||
    indexOf(pathname, ';') !== -1 ||
    indexOf(pathname, '@') !== -1 ||
    matches(AT_AFTER_AUTHORITY, text)
  )
}

/** The URL form, or masked when a part outside the userinfo may hold a credential. */
function urlForm(url: ParsedUrl, text: string): ValueView {
  if (holdsStrayCredential(url, text)) return CREDENTIALS
  const { protocol, hostname, port, pathname } = url
  return {
    state: 'url',
    url: { protocol, host: hostname, port, pathname: pathname === '/' ? '' : pathname }
  }
}

/** A text of a leaf declared `plain`: cut to the limit, turned into the URL form, or masked. */
function plainText(text: string, limits: ValueLimits): ValueView {
  const url = parseUrl(text)
  if (url?.carriesUserinfo === true) return urlForm(url, text)
  if (holdsCredentialShape(text)) return CREDENTIALS
  return text.length > limits.maxValueLength
    ? { state: 'plain', value: cut(text, limits.maxValueLength), isTruncated: true }
    : { state: 'plain', value: text }
}

const isItem = (item: unknown): item is Item =>
  typeof item === 'string' || typeof item === 'boolean' || isFiniteNumber(item)

/** The items of a list that may be shown, or the reason none of it may. */
function itemsOf(list: readonly unknown[]): Item[] | ValueView {
  const items: Item[] = []
  for (let at = 0; at < list.length; at += 1) {
    const item = ownValue(list, at)
    if (!isItem(item)) return UNREPRESENTABLE
    // URL userinfo sits before an `@` that follows the `:` of the scheme, which the shape covers.
    if (typeof item === 'string' && holdsCredentialShape(item)) return CREDENTIALS
    append(items, item)
  }
  return items
}

/** A list of a leaf declared `plain`, cut to both limits once every item has been cleared. */
function plainList(list: readonly unknown[], limits: ValueLimits): ValueView {
  const items = itemsOf(list)
  if (!isArray(items)) return items
  const shown: Item[] = []
  let truncated = items.length > limits.maxListItems
  for (let at = 0; at < items.length && at < limits.maxListItems; at += 1) {
    const item = items[at] as Item
    const long = typeof item === 'string' && item.length > limits.maxValueLength
    append(shown, long ? cut(item, limits.maxValueLength) : item)
    truncated ||= long
  }
  return truncated
    ? { state: 'plain', value: shown, isTruncated: true }
    : { state: 'plain', value: shown }
}

/**
 * Show a set value of a leaf declared `plain`.
 *
 * @param value - The validated value.
 * @param limits - The limits to cut to.
 * @returns The view.
 */
export function plainView(value: unknown, limits: ValueLimits): ValueView {
  if (typeof value === 'string') return plainText(value, limits)
  if (isArray(value)) return plainList(value, limits)
  return isItem(value) ? { state: 'plain', value } : UNREPRESENTABLE
}

/**
 * Show a set value of a leaf declared `url`.
 *
 * @param value - The validated value.
 * @returns The protocol, host, port and path, or the reason they cannot be shown.
 */
export function urlView(value: unknown): ValueView {
  if (typeof value !== 'string') return UNREPRESENTABLE
  const url = parseUrl(value)
  return url === undefined ? CREDENTIALS : urlForm(url, value)
}
