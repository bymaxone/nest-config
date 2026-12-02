/**
 * @fileoverview The checks that keep a setter on a shared prototype out of the validated configuration.
 * @layer Utility
 *
 * Zod builds every object and array it returns by assignment into a fresh `{}` or array, so a setter
 * that `Object.prototype` or `Array.prototype` holds under a name zod writes runs instead of the write,
 * with the object being built as `this`: it can put its own value there, leave nothing, or leave an
 * accessor that a freeze keeps live. A validation is therefore refused when either prototype holds an
 * accessor the engine did not put there, or when Array.prototype no longer inherits directly from
 * Object.prototype, checked when it starts, after the source is read, after the parse and, last, once the
 * configuration is frozen; and the root the parse returned is refused unless it holds exactly the declared
 * namespaces as data properties, with no accessor inside a namespace. What is returned is a copy the library builds from one read of each,
 * so no host code can change it once it is checked. A refusal names the keys it found and never a value.
 */

import { fieldOf } from './builtins'
import { append } from './captured'
import { ConfigErrorCode, libraryError } from './errors'

const getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor
const ownKeys = Reflect.ownKeys
const getPrototypeOf = Reflect.getPrototypeOf
const createObject = Object.create
const defineProperty = Object.defineProperty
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
export type AccessorCheckpoint =
  'at the start' | 'after the source was read' | 'after the parse' | 'after the freeze'

/**
 * A property key as a person reads it, without calling anything the host can replace.
 *
 * @param key - The key.
 * @returns The key as text.
 */
function keyText(key: PropertyKey): string {
  // Stryker disable next-line ArrayDeclaration: Symbol.prototype.toString declares no parameters (length 0), so an extra argument changes nothing; checked by calling it with and without one in node
  return typeof key === 'symbol' ? apply(symbolToString, key, []) : `${key}`
}

/**
 * Whether a descriptor is an accessor: one that holds a `get` field of its own, even an undefined
 * one, so neither a field planted on Object.prototype nor an accessor with no function passes for a
 * data property. A descriptor read from an object always holds both `get` and `set` or neither.
 *
 * @param descriptor - The descriptor, or undefined for no property.
 * @returns True when it is an accessor.
 */
function isAccessor(descriptor: PropertyDescriptor | undefined): boolean {
  return descriptor !== undefined && hasOwn(descriptor, 'get')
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
 * A data descriptor with the fields of one read, on a null prototype, so that nothing planted on
 * `Object.prototype` supplies a field the read did not have.
 *
 * @param descriptor - A data descriptor as read.
 * @returns The same fields, held as own properties of a prototype-less record.
 */
function dataField(descriptor: PropertyDescriptor): PropertyDescriptor {
  const field = createObject(null) as PropertyDescriptor
  field.value = fieldOf(descriptor, 'value')
  field.writable = fieldOf(descriptor, 'writable') === true
  field.enumerable = fieldOf(descriptor, 'enumerable') === true
  field.configurable = fieldOf(descriptor, 'configurable') === true
  return field
}

/**
 * Copy a namespace object into one the library builds: the same prototype, `Object.prototype` or
 * none, and each own property as data, read once. An accessor among its own keys is not copied and is
 * added to the list of paths.
 *
 * @param into - The paths found so far.
 * @param namespace - The namespace's key in the root.
 * @param value - What the root holds under it.
 * @param prototype - Its prototype, as read once.
 * @returns The copy.
 */
function copyOfNamespace(
  into: string[],
  namespace: string,
  value: object,
  prototype: object | null
): object {
  const copy = createObject(prototype) as object
  const keys = ownKeys(value)
  for (let at = 0; at < keys.length; at += 1) {
    const key = keys[at] as PropertyKey
    const descriptor = getOwnPropertyDescriptor(value, key)
    if (descriptor === undefined) continue
    if (isAccessor(descriptor)) append(into, `${namespace}.${keyText(key)}`)
    else defineProperty(copy, key, dataField(descriptor))
  }
  return copy
}

/**
 * Copy the validated root into one the library builds, or refuse it. The copy holds each declared
 * namespace, read once from the root as a data property that is an object, and copied in turn; an
 * accessor, a value that is not an object, an object whose prototype is neither `Object.prototype` nor
 * none, since a copy would lose the internal state of a `Map` or of a class instance, or a missing
 * namespace is refused, as is any accessor among a namespace's own keys and any key of the root that is
 * not a declared namespace. Host code that runs
 * while a namespace is read can change what the root holds, but not the copy, which no host code has a
 * reference to; the root's own keys are read last, so what a namespace's key listing adds is seen.
 *
 * @typeParam TRoot - The type of the root.
 * @param root - What the parse returned.
 * @param namespaces - The declared namespace keys.
 * @returns The copy: an ordinary object holding a copy of each declared namespace, in declared order.
 * @throws {BymaxConfigValidationError} Naming the keys that differ, and no value.
 */
export function copyOfRoot<TRoot extends object>(
  root: TRoot,
  namespaces: readonly string[]
): TRoot {
  const wrong: string[] = []
  const copy = createObject(OBJECT_PROTOTYPE) as TRoot
  const declared = createObject(null) as object
  // Only the presence of a key in `declared` is ever read, so every key holds the same empty data field.
  const present = dataField(createObject(null) as PropertyDescriptor)
  for (let at = 0; at < namespaces.length; at += 1) {
    const namespace = namespaces[at] as string
    defineProperty(declared, namespace, present)
    const descriptor = getOwnPropertyDescriptor(root, namespace)
    const value = descriptor === undefined ? undefined : fieldOf(descriptor, 'value')
    const prototype =
      typeof value === 'object' && value !== null ? getPrototypeOf(value) : undefined
    if (
      descriptor === undefined ||
      isAccessor(descriptor) ||
      (prototype !== OBJECT_PROTOTYPE && prototype !== null)
    ) {
      append(wrong, namespace)
      continue
    }
    const field = dataField(descriptor)
    field.value = copyOfNamespace(wrong, namespace, value as object, prototype)
    defineProperty(copy, namespace, field)
  }
  const keys = ownKeys(root)
  for (let at = 0; at < keys.length; at += 1) {
    const key = keys[at] as PropertyKey
    if (!hasOwn(declared, key)) append(wrong, keyText(key))
  }
  if (wrong.length === 0) return copy
  return refuse(
    'the validated configuration was changed while zod built it, at ' + listed(wrong, 'key')
  )
}
