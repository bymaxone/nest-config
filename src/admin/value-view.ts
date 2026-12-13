/**
 * @fileoverview What may be shown of one validated value. Every check for credentials runs on the
 * whole value before any of it is cut, and a value the checks cannot clear is masked.
 * @layer Utility
 */

import { append, cut, indexOf, isArray, isFiniteNumber, ownValue, parseUrl } from './captured'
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

/** Whether an `@` follows a `//`, which is where a URL, or a text holding one, keeps userinfo. */
function holdsCredentialShape(text: string): boolean {
  const slashes = indexOf(text, '//')
  return slashes !== -1 && indexOf(text, '@', slashes + 2) !== -1
}

/**
 * Whether a part of a parsed URL holds what userinfo or a connection string would. An unencoded `/`, `?`
 * or `#` in a password ends the authority early, leaving the `@` in the path, query or fragment and
 * the text before it read as host and port.
 */
function holdsStrayCredential({ hostname, pathname, search, hash }: ParsedUrl): boolean {
  return (
    indexOf(hostname, ';') !== -1 ||
    indexOf(pathname, ';') !== -1 ||
    indexOf(pathname, '@') !== -1 ||
    indexOf(search, '@') !== -1 ||
    indexOf(hash, '@') !== -1
  )
}

/** The URL form, or masked when a part outside the userinfo may hold a credential. */
function urlForm(url: ParsedUrl): ValueView {
  if (holdsStrayCredential(url)) return CREDENTIALS
  const { protocol, hostname, port, pathname } = url
  return {
    state: 'url',
    url: { protocol, host: hostname, port, pathname: pathname === '/' ? '' : pathname }
  }
}

/** A text of a leaf declared `plain`: cut to the limit, turned into the URL form, or masked. */
function plainText(text: string, limits: ValueLimits): ValueView {
  const url = parseUrl(text)
  if (url?.carriesUserinfo === true) return urlForm(url)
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
    if (typeof item === 'string') {
      if (parseUrl(item)?.carriesUserinfo === true || holdsCredentialShape(item)) return CREDENTIALS
    }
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
  return url === undefined ? CREDENTIALS : urlForm(url)
}
