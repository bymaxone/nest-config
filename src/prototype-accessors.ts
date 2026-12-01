/**
 * @fileoverview The checks that keep a setter on a shared prototype out of the validated configuration.
 * @layer Utility
 *
 * Zod builds every object and array it returns by assignment into a fresh `{}` or array, so a setter
 * that `Object.prototype` or `Array.prototype` holds under a name zod writes runs instead of the write,
 * with the object being built as `this`: it can put its own value there, leave nothing, or leave an
 * accessor that a freeze keeps live. A validation is therefore refused when either prototype holds an
 * accessor the engine did not put there, or when Array.prototype no longer inherits directly from
 * Object.prototype, checked when it starts, after the source is read and after the parse; and the root
 * the parse returned is refused unless it holds exactly the declared namespaces as data properties, with
 * no accessor inside a namespace, checked once more after the freeze. A refusal names the keys it found
 * and never a value.
 */

import { fieldOf } from './builtins'
import { append } from './captured'
import { ConfigErrorCode, libraryError } from './errors'

const getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor
const ownKeys = Reflect.ownKeys
const getPrototypeOf = Reflect.getPrototypeOf
const apply = Reflect.apply
const hasOwn = Object.hasOwn
const symbolToString = Symbol.prototype.toString
const OBJECT_PROTOTYPE = Object.prototype
const ARRAY_PROTOTYPE = Array.prototype

/** The engine's own `Object.prototype.__proto__`, the one accessor either prototype holds natively. */
const NATIVE_PROTO = getOwnPropertyDescriptor(OBJECT_PROTOTYPE, '__proto__')

/** The most names one refusal lists; the rest are counted. */
const MAX_NAMES = 5

/** When an accessor check runs, as the refusal words it. */
export type AccessorCheckpoint = 'at the start' | 'after the source was read' | 'after the parse'

/** When the root check runs, as the refusal words it. */
export type RootCheckpoint = 'while zod built it' | 'while it was frozen'

/**
 * A property key as a person reads it, without calling anything the host can replace.
 *
 * @param key - The key.
 * @returns The key as text.
 */
function keyText(key: PropertyKey): string {
  return typeof key === 'symbol' ? (apply(symbolToString, key, []) as string) : `${key}`
}

/**
 * Whether a descriptor is an accessor: one that holds a `get` or `set` field of its own, even an
 * undefined one, so neither a field planted on Object.prototype nor an accessor with no function
 * passes for a data property.
 *
 * @param descriptor - The descriptor, or undefined for no property.
 * @returns True when it is an accessor.
 */
function isAccessor(descriptor: PropertyDescriptor | undefined): boolean {
  return descriptor !== undefined && (hasOwn(descriptor, 'get') || hasOwn(descriptor, 'set'))
}

/**
 * Whether a descriptor of `Object.prototype.__proto__` is the engine's own.
 *
 * @param descriptor - The descriptor found now.
 * @returns True when its getter and setter are the ones recorded at load.
 */
function isNativeProto(descriptor: PropertyDescriptor): boolean {
  return (
    NATIVE_PROTO !== undefined &&
    fieldOf(descriptor, 'get') === fieldOf(NATIVE_PROTO, 'get') &&
    fieldOf(descriptor, 'set') === fieldOf(NATIVE_PROTO, 'set')
  )
}

/**
 * Add the accessors one prototype holds, other than the engine's own, to a list of names.
 *
 * @param into - The names found so far.
 * @param owner - The prototype.
 * @param label - How a person names it.
 */
function collectAccessors(into: string[], owner: object, label: string): void {
  const keys = ownKeys(owner)
  for (let at = 0; at < keys.length; at += 1) {
    const key = keys[at] as PropertyKey
    const descriptor = getOwnPropertyDescriptor(owner, key)
    if (descriptor === undefined || !isAccessor(descriptor)) continue
    if (owner === OBJECT_PROTOTYPE && key === '__proto__' && isNativeProto(descriptor)) continue
    append(into, `${label}.${keyText(key)}`)
  }
}

/**
 * A list of names as one phrase: the count first, so the 200-character limit of a printed message
 * cannot cut it, then at most {@link MAX_NAMES} names.
 *
 * @param names - The names.
 * @param noun - What one name stands for, in the singular.
 * @returns The phrase.
 */
function listed(names: readonly string[], noun: string): string {
  let text = `${names.length} ${noun}${names.length === 1 ? '' : 's'}:`
  for (let at = 0; at < names.length && at < MAX_NAMES; at += 1) {
    text += (at === 0 ? ' ' : ', ') + (names[at] as string)
  }
  return names.length > MAX_NAMES ? `${text}, ...` : text
}

/**
 * Refuse with one runtime issue.
 *
 * @param message - What was found.
 * @throws {BymaxConfigValidationError} Always.
 */
function refuse(message: string): never {
  throw libraryError([{ path: '', variable: '(runtime)', code: ConfigErrorCode.INVALID, message }])
}

/**
 * Refuse when `Object.prototype` or `Array.prototype` holds an accessor the engine did not put there,
 * or when a prototype stands between them: an array zod builds with holes would read and write
 * through it.
 *
 * @param when - Which checkpoint is running, so the refusal says when the accessor was found.
 * @throws {BymaxConfigValidationError} Naming the accessors found, and no value.
 */
export function assertNoPrototypeAccessors(when: AccessorCheckpoint): void {
  const found: string[] = []
  collectAccessors(found, OBJECT_PROTOTYPE, 'Object.prototype')
  collectAccessors(found, ARRAY_PROTOTYPE, 'Array.prototype')
  if (found.length > 0) {
    refuse(
      `an accessor on a shared prototype can replace a value the validation writes; found ${when}, ` +
        listed(found, 'accessor')
    )
  }
  if (getPrototypeOf(ARRAY_PROTOTYPE) !== OBJECT_PROTOTYPE) {
    refuse(`Array.prototype does not inherit from Object.prototype; found ${when}`)
  }
}

/**
 * Whether a list holds a key, by index, so no array method the host can replace is called.
 *
 * @param list - The list.
 * @param key - The key.
 * @returns True when the list holds it.
 */
function holds(list: readonly PropertyKey[], key: PropertyKey): boolean {
  for (let at = 0; at < list.length; at += 1) if (list[at] === key) return true
  return false
}

/**
 * Add each accessor a namespace object holds to a list of paths.
 *
 * @param into - The paths found so far.
 * @param namespace - The namespace's key in the root.
 * @param value - What the root holds under it.
 */
function collectNamespaceAccessors(into: string[], namespace: string, value: object): void {
  const keys = ownKeys(value)
  for (let at = 0; at < keys.length; at += 1) {
    const key = keys[at] as PropertyKey
    if (isAccessor(getOwnPropertyDescriptor(value, key))) {
      append(into, `${namespace}.${keyText(key)}`)
    }
  }
}

/**
 * Refuse a validated root that does not hold exactly the declared namespaces as data properties that
 * are objects, or whose namespace objects hold an accessor. The namespaces are read first: a namespace
 * the host built can run code while its keys are listed, so the root's own keys, which only an ordinary
 * object holds, are read last and nothing runs after them.
 *
 * @typeParam TRoot - The type of the root.
 * @param root - What the parse returned, or the same root once frozen.
 * @param namespaces - The declared namespace keys.
 * @param when - Which check is running, so the refusal says when the root was changed.
 * @param added - Keys the library itself defined on the root after the parse.
 * @returns The root, unchanged.
 * @throws {BymaxConfigValidationError} Naming the keys that differ, and no value.
 */
export function rootAsBuilt<TRoot extends object>(
  root: TRoot,
  namespaces: readonly string[],
  when: RootCheckpoint,
  added: readonly PropertyKey[] = []
): TRoot {
  const wrong: string[] = []
  for (let at = 0; at < namespaces.length; at += 1) {
    const namespace = namespaces[at] as string
    const descriptor = getOwnPropertyDescriptor(root, namespace)
    if (descriptor === undefined) {
      append(wrong, namespace)
      continue
    }
    if (isAccessor(descriptor)) continue
    const value = fieldOf(descriptor, 'value')
    if (typeof value === 'object' && value !== null)
      collectNamespaceAccessors(wrong, namespace, value)
    else append(wrong, namespace)
  }
  const keys = ownKeys(root)
  for (let at = 0; at < keys.length; at += 1) {
    const key = keys[at] as PropertyKey
    const declared = holds(namespaces, key) || holds(added, key)
    if (!declared || isAccessor(getOwnPropertyDescriptor(root, key))) append(wrong, keyText(key))
  }
  if (wrong.length === 0) return root
  return refuse(`the validated configuration was changed ${when}, at ` + listed(wrong, 'key'))
}
