/**
 * Unit tests for the checks that keep an accessor on a shared prototype out of the validated configuration.
 *
 * Layer: unit.
 * Goal: pin what `assertNoPrototypeAccessors` and `copyOfRoot` decide on their own, without a validation
 * around them: which accessors count, which one is the engine's, how many names a refusal lists, and which
 * attributes the copy of a root keeps.
 * Mocks: none. Each case plants an accessor on a shared prototype and removes it, or builds a root by hand.
 */

import { BymaxConfigValidationError } from './errors'
import { assertNoPrototypeAccessors, copyOfRoot } from './prototype-accessors'

const NATIVE_PROTO = Object.getOwnPropertyDescriptor(
  Object.prototype,
  '__proto__'
) as PropertyDescriptor
const NATIVE_GET = NATIVE_PROTO.get as () => unknown
const NATIVE_SET = NATIVE_PROTO.set as (value: unknown) => void
const FOUND =
  'an accessor on a shared prototype can replace a value the validation writes; found at the start, '
const CHANGED = 'the validated configuration was changed while zod built it, at '

/** The message of the issue a call refused with, or undefined when it returned. */
function refusalOf(run: () => unknown): string | undefined {
  try {
    run()
    return undefined
  } catch (error) {
    if (!(error instanceof BymaxConfigValidationError)) throw error
    return error.issues[0]?.message
  }
}

/** The refusal of the accessor check at its first checkpoint. */
function scan(): string | undefined {
  return refusalOf(() => assertNoPrototypeAccessors('at the start'))
}

const planted: Array<{
  owner: object
  key: PropertyKey
  original: PropertyDescriptor | undefined
}> = []

/** Defines `key` on `owner`, to be put back as it was when the case ends. */
function plant(owner: object, key: PropertyKey, descriptor: PropertyDescriptor): void {
  planted.push({ owner, key, original: Object.getOwnPropertyDescriptor(owner, key) })
  Object.defineProperty(owner, key, { ...descriptor, configurable: true })
}

afterEach(() => {
  for (const { owner, key, original } of planted.splice(0).reverse()) {
    if (original === undefined) Reflect.deleteProperty(owner, key)
    else Object.defineProperty(owner, key, original)
  }
})

describe('an accessor on Object.prototype or Array.prototype', () => {
  it('passes while both prototypes hold only the engine accessor', () => {
    /**
     * Scenario: nothing is planted.
     * Expectation: the check returns.
     */
    expect(scan()).toBeUndefined()
  })

  it.each([
    ['a getter alone', { get: () => 1 }],
    ['a setter alone', { set: (): void => undefined }],
    ['a getter and a setter', { get: () => 1, set: (): void => undefined }]
  ] satisfies Array<[string, PropertyDescriptor]>)(
    'refuses %s on Object.prototype',
    (_name, descriptor) => {
      /**
       * Scenario: Object.prototype holds an accessor of that shape.
       * Expectation: the refusal names it and no value.
       */
      plant(Object.prototype, 'planted', descriptor)

      expect(scan()).toBe(`${FOUND}1 accessor: Object.prototype.planted`)
    }
  )

  it('refuses an accessor on Array.prototype', () => {
    /**
     * Scenario: Array.prototype holds a getter.
     * Expectation: the refusal names it under Array.prototype.
     */
    plant(Array.prototype, 'planted', { get: () => 1 })

    expect(scan()).toBe(`${FOUND}1 accessor: Array.prototype.planted`)
  })

  it('counts a key named undefined once, where it holds an accessor', () => {
    /**
     * Scenario: Object.prototype holds an accessor under the key `undefined`, which is the key a read
     * past the end of the key list would look up.
     * Expectation: it is counted once.
     */
    plant(Object.prototype, 'undefined', { get: () => 1 })

    expect(scan()).toBe(`${FOUND}1 accessor: Object.prototype.undefined`)
  })
})

describe('the engine accessor Object.prototype.__proto__', () => {
  it('is not refused as it was found', () => {
    /**
     * Scenario: the descriptor is the one the engine put there.
     * Expectation: the check returns.
     */
    expect(Object.getOwnPropertyDescriptor(Object.prototype, '__proto__')).toBeDefined()
    expect(scan()).toBeUndefined()
  })

  it('is refused when its getter is replaced and its setter is the engine setter', () => {
    /**
     * Scenario: the getter is another function and the setter is the engine's.
     * Expectation: the refusal names `Object.prototype.__proto__`.
     */
    plant(Object.prototype, '__proto__', { get: () => null, set: NATIVE_SET })

    expect(scan()).toBe(`${FOUND}1 accessor: Object.prototype.__proto__`)
  })

  it('is refused when its setter is replaced and its getter is the engine getter', () => {
    /**
     * Scenario: the setter is another function and the getter is the engine's.
     * Expectation: the refusal names `Object.prototype.__proto__`.
     */
    plant(Object.prototype, '__proto__', { get: NATIVE_GET, set: (): void => undefined })

    expect(scan()).toBe(`${FOUND}1 accessor: Object.prototype.__proto__`)
  })

  it('is refused under another name on Object.prototype', () => {
    /**
     * Scenario: the engine's getter and setter are installed under the key `alias`.
     * Expectation: the refusal names `Object.prototype.alias`.
     */
    plant(Object.prototype, 'alias', { get: NATIVE_GET, set: NATIVE_SET })

    expect(scan()).toBe(`${FOUND}1 accessor: Object.prototype.alias`)
  })

  it('is refused on Array.prototype', () => {
    /**
     * Scenario: the engine's getter and setter are installed under `__proto__` on Array.prototype.
     * Expectation: the refusal names `Array.prototype.__proto__`.
     */
    plant(Array.prototype, '__proto__', { get: NATIVE_GET, set: NATIVE_SET })

    expect(scan()).toBe(`${FOUND}1 accessor: Array.prototype.__proto__`)
  })
})

describe('the list of names a refusal gives', () => {
  /** The refusal of a root that holds `count` keys no namespace declares, named `a`, `b`, ... */
  function undeclared(count: number): string | undefined {
    const root: Record<string, unknown> = {}
    for (let at = 0; at < count; at += 1) root[String.fromCharCode(97 + at)] = 1
    return refusalOf(() => copyOfRoot(root, []))
  }

  it('lists a single key in the singular', () => {
    /**
     * Scenario: one key is undeclared.
     * Expectation: the count is singular and the key is named.
     */
    expect(undeclared(1)).toBe(`${CHANGED}1 key: a`)
  })

  it('lists five names in full', () => {
    /**
     * Scenario: five keys are undeclared.
     * Expectation: all five are named and nothing marks a cut.
     */
    expect(undeclared(5)).toBe(`${CHANGED}5 keys: a, b, c, d, e`)
  })

  it('lists the first five of six and marks the cut', () => {
    /**
     * Scenario: six keys are undeclared.
     * Expectation: the count is six, five are named, and the list ends with a mark.
     */
    expect(undeclared(6)).toBe(`${CHANGED}6 keys: a, b, c, d, e, ...`)
  })

  it('lists the first five of seven and marks the cut', () => {
    /**
     * Scenario: seven keys are undeclared.
     * Expectation: the count is seven and only the first five are named.
     */
    expect(undeclared(7)).toBe(`${CHANGED}7 keys: a, b, c, d, e, ...`)
  })
})

describe('an accessor reported by a namespace that is held by a Proxy', () => {
  /** A namespace whose one key answers with `descriptor`, whatever its target holds. */
  function namespaceAnswering(descriptor: PropertyDescriptor): object {
    return new Proxy(
      {},
      {
        ownKeys: () => ['x'],
        getOwnPropertyDescriptor: () => ({ ...descriptor, configurable: true, enumerable: true })
      }
    )
  }

  it.each([
    ['a getter alone', { get: () => 1 }],
    ['a setter alone', { set: (): void => undefined }]
  ] satisfies Array<[string, PropertyDescriptor]>)('is refused for %s', (_name, descriptor) => {
    /**
     * Scenario: the namespace reports one key as an accessor of that shape.
     * Expectation: the copy is refused, naming `app.x`.
     */
    const root = { app: namespaceAnswering(descriptor) }

    expect(refusalOf(() => copyOfRoot(root, ['app']))).toBe(`${CHANGED}1 key: app.x`)
  })
})

describe('the attributes the copy of a root keeps', () => {
  /** An object holding `p` and `q` with opposite attributes. */
  function namespace(): object {
    const value = {}
    Object.defineProperty(value, 'p', {
      value: 1,
      writable: false,
      enumerable: true,
      configurable: false
    })
    Object.defineProperty(value, 'q', {
      value: 2,
      writable: true,
      enumerable: false,
      configurable: true
    })
    return value
  }

  /** The attributes of a data property, without its value. */
  function attributes(owner: object, key: string): unknown {
    const { value: _value, ...rest } = Object.getOwnPropertyDescriptor(
      owner,
      key
    ) as PropertyDescriptor
    return rest
  }

  it('copies the attributes of each namespace and of each property in it', () => {
    /**
     * Scenario: the root holds two namespaces whose attributes are opposite, each holding a read-only,
     * enumerable, non-configurable property and a writable, hidden, configurable one.
     * Expectation: the copy holds every one of them with the attributes it had.
     */
    const root = {}
    Object.defineProperty(root, 'one', {
      value: namespace(),
      writable: false,
      enumerable: true,
      configurable: false
    })
    Object.defineProperty(root, 'two', {
      value: namespace(),
      writable: true,
      enumerable: false,
      configurable: true
    })

    const copy = copyOfRoot(root, ['one', 'two'])

    for (const key of ['one', 'two']) {
      expect(attributes(copy, key)).toEqual(attributes(root, key))
      const original = Object.getOwnPropertyDescriptor(root, key)?.value as object
      const copied = Object.getOwnPropertyDescriptor(copy, key)?.value as object
      for (const inner of ['p', 'q'])
        expect(attributes(copied, inner)).toEqual(attributes(original, inner))
    }
  })
})

describe('the declared namespaces of a root', () => {
  it.each(['__proto__', 'constructor', 'toString', 'hasOwnProperty'])(
    'refuses a root key named %s that no namespace declares, and accepts it as a namespace',
    (name) => {
      /**
       * Scenario: the root holds an own key with an inherited-looking name.
       * Expectation: it is refused while undeclared and copied once declared, so a lookup never
       * answers from a prototype.
       */
      const root = Object.create(null) as Record<string, unknown>
      Object.defineProperty(root, name, { value: {}, enumerable: true })

      expect(refusalOf(() => copyOfRoot(root, ['other']))).toBe(`${CHANGED}2 keys: other, ${name}`)
      expect(Object.keys(copyOfRoot(root, [name]))).toEqual([name])
    }
  )
})
