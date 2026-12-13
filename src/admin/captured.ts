/**
 * @fileoverview The built-ins that decide what the admin subpath may show, taken when the module loads
 * and called through `Reflect.apply`, so a replacement made later cannot change a classification or
 * leave a credential in a description.
 * @layer Utility
 */

const apply = Reflect.apply
const ownDescriptorOf = Object.getOwnPropertyDescriptor
const keysOf = Object.keys
const defineOf = Object.defineProperty
const createOf = Object.create
const isArrayOf = Array.isArray
const isFiniteOf = Number.isFinite
const isIntegerOf = Number.isInteger
const toNumber = Number
const sliceOf = String.prototype.slice
const indexOfOf = String.prototype.indexOf
const upperOf = String.prototype.toUpperCase
const includesOf = Array.prototype.includes
const pushOf = Array.prototype.push
const execOf = RegExp.prototype.exec
const UrlIntrinsic = URL
/** The arguments of a built-in that takes none. */
const NO_ARGUMENTS: [] = []

/** The getter of one `URL` property, as it was when the module loaded. */
function urlGetter(name: string): (this: URL) => string {
  return (ownDescriptorOf(UrlIntrinsic.prototype, name) as PropertyDescriptor).get as (
    this: URL
  ) => string
}

const protocolOf = urlGetter('protocol')
const hostnameOf = urlGetter('hostname')
const portOf = urlGetter('port')
const pathnameOf = urlGetter('pathname')
const usernameOf = urlGetter('username')
const passwordOf = urlGetter('password')

/** `Array.isArray` as it was when the module loaded. */
export const isArray = (value: unknown): value is readonly unknown[] => isArrayOf(value)

/** `Number.isFinite` as it was when the module loaded. */
export const isFiniteNumber = (value: unknown): boolean => isFiniteOf(value)

/** `Number.isInteger` as it was when the module loaded. */
export const isInteger = (value: unknown): boolean => isIntegerOf(value)

/** `Object.keys` as it was when the module loaded. */
export const keys = (value: object): string[] => keysOf(value)

/** A new object with no prototype, so no name planted on `Object.prototype` answers a lookup. */
export function emptyRecord<TValue>(): Record<string, TValue> {
  return createOf(null) as Record<string, TValue>
}

/**
 * Set an own property by definition, which runs no inherited setter.
 *
 * @param record - A record made by {@link emptyRecord}.
 * @param key - The property name.
 * @param value - The value.
 */
export function define<TValue>(record: Record<string, TValue>, key: string, value: TValue): void {
  const descriptor = createOf(null) as PropertyDescriptor
  descriptor.value = value
  defineOf(record, key, descriptor)
}

/**
 * The value of an own data property. An accessor or an absent name answers undefined, so reading never
 * runs a getter and never follows a prototype.
 *
 * @param holder - The object.
 * @param key - The property name.
 * @returns The value, or undefined.
 */
export function ownValue(holder: object, key: string | number): unknown {
  return ownDescriptorOf(holder, key)?.value
}

/** The first `length` characters of a text. */
export const cut = (text: string, length: number): string => apply(sliceOf, text, [0, length])

/** `String.prototype.indexOf`. */
export const indexOf = (text: string, part: string, from = 0): number =>
  apply(indexOfOf, text, [part, from])

/** `String.prototype.toUpperCase`. */
export const upper = (text: string): string => apply(upperOf, text, NO_ARGUMENTS)

/** Whether a text ends with another. */
export const endsWith = (text: string, end: string): boolean =>
  apply(sliceOf, text, [text.length - end.length]) === end

/** `Array.prototype.includes`. */
export const includes = <TItem>(list: readonly TItem[], item: TItem): boolean =>
  apply(includesOf, list, [item])

/** `Array.prototype.push` of one item. */
export function append<TItem>(list: TItem[], item: TItem): void {
  apply(pushOf, list, [item])
}

/** Whether a pattern without the global or sticky flag matches the text. */
export const matches = (pattern: RegExp, text: string): boolean =>
  apply(execOf, pattern, [text]) !== null

/** What the description reads of a parsed URL. */
export interface ParsedUrl {
  readonly protocol: string
  readonly hostname: string
  readonly port: number | null
  readonly pathname: string
  readonly carriesUserinfo: boolean
}

/**
 * Parse a text as `new URL` does.
 *
 * @param text - The text.
 * @returns The parts, or undefined when the text is not a URL.
 */
export function parseUrl(text: string): ParsedUrl | undefined {
  let url: URL
  try {
    url = new UrlIntrinsic(text)
  } catch {
    return undefined
  }
  const port = apply(portOf, url, NO_ARGUMENTS)
  return {
    protocol: apply(protocolOf, url, NO_ARGUMENTS),
    hostname: apply(hostnameOf, url, NO_ARGUMENTS),
    port: port === '' ? null : toNumber(port),
    pathname: apply(pathnameOf, url, NO_ARGUMENTS),
    carriesUserinfo:
      apply(usernameOf, url, NO_ARGUMENTS) !== '' || apply(passwordOf, url, NO_ARGUMENTS) !== ''
  }
}
