/**
 * Unit tests for the order a validation ends in: the scan for an accessor on a shared prototype is
 * the last thing that runs before the configuration is returned.
 *
 * Layer: unit.
 * Goal: prove that host code reachable after the copy of the root is built, a trap of the root, of a
 * namespace or of a leaf value, or a getter of a leaf, cannot leave an accessor on `Object.prototype`
 * in a configuration that is returned; and that the traps the copy and the freeze fire are the ones
 * the cases below plant from.
 * Mocks: none. Each case builds the root, a namespace or a leaf as a Proxy, or a leaf with a getter.
 */

import { z } from 'zod'

import { createValidatedConfig } from './config.providers'
import { deepFreeze } from './deep-freeze'
import { defineEnv } from './define-env'
import { BymaxConfigValidationError } from './errors'
import { copyOfRoot } from './prototype-accessors'

const REFUSAL =
  'an accessor on a shared prototype can replace a value the validation writes; ' +
  'found after the freeze, 1 accessor: Object.prototype.then'

/** Leaves an accessor named `then` on `Object.prototype`, as a host trap would. */
function plant(): void {
  Object.defineProperty(Object.prototype, 'then', { get: () => undefined, configurable: true })
}

afterEach(() => {
  Reflect.deleteProperty(Object.prototype, 'then')
})

/** The message of the issue the validation refused with, or undefined when it returned. */
function refusalOf(run: () => unknown): string | undefined {
  try {
    run()
    return undefined
  } catch (error) {
    if (!(error instanceof BymaxConfigValidationError)) throw error
    return error.issues[0]?.message
  }
}

/** A handler whose one trap plants the accessor and then answers as the target would. */
const PLANTING = {
  getOwnPropertyDescriptor: () => ({
    getOwnPropertyDescriptor(target: object, key: PropertyKey) {
      plant()
      return Reflect.getOwnPropertyDescriptor(target, key)
    }
  }),
  ownKeys: () => ({
    ownKeys(target: object) {
      plant()
      return Reflect.ownKeys(target)
    }
  }),
  getPrototypeOf: () => ({
    getPrototypeOf(target: object) {
      plant()
      return Reflect.getPrototypeOf(target)
    }
  }),
  isExtensible: () => ({
    isExtensible(target: object) {
      plant()
      return Reflect.isExtensible(target)
    }
  }),
  preventExtensions: () => ({
    preventExtensions(target: object) {
      plant()
      return Reflect.preventExtensions(target)
    }
  }),
  defineProperty: () => ({
    defineProperty(target: object, key: PropertyKey, descriptor: PropertyDescriptor) {
      plant()
      return Reflect.defineProperty(target, key, descriptor)
    }
  }),
  get: () => ({
    get(target: object, key: PropertyKey) {
      plant()
      return Reflect.get(target, key)
    }
  })
} satisfies Record<string, () => ProxyHandler<object>>

type Trap = keyof typeof PLANTING

/** `value`, as a Proxy whose `trap` plants the accessor. */
function trapped<T extends object>(value: T, trap: Trap): T {
  return new Proxy<T>(value, PLANTING[trap]())
}

/** A handler that records the name of every trap that fires and answers as the target would. */
function recording(fired: Set<string>): ProxyHandler<object> {
  const note = (name: string): void => void fired.add(name)
  return {
    get: (t, k) => (note('get'), Reflect.get(t, k)),
    has: (t, k) => (note('has'), Reflect.has(t, k)),
    set: (t, k, v) => (note('set'), Reflect.set(t, k, v)),
    deleteProperty: (t, k) => (note('deleteProperty'), Reflect.deleteProperty(t, k)),
    defineProperty: (t, k, d) => (note('defineProperty'), Reflect.defineProperty(t, k, d)),
    getOwnPropertyDescriptor: (t, k) => (
      note('getOwnPropertyDescriptor'),
      Reflect.getOwnPropertyDescriptor(t, k)
    ),
    ownKeys: (t) => (note('ownKeys'), Reflect.ownKeys(t)),
    getPrototypeOf: (t) => (note('getPrototypeOf'), Reflect.getPrototypeOf(t)),
    setPrototypeOf: (t, p) => (note('setPrototypeOf'), Reflect.setPrototypeOf(t, p)),
    isExtensible: (t) => (note('isExtensible'), Reflect.isExtensible(t)),
    preventExtensions: (t) => (note('preventExtensions'), Reflect.preventExtensions(t))
  }
}

const SOURCE = { APP_NAME: 'ok', APP_BLOB: 'x' }

describe('a trap of the root zod built that plants an accessor on Object.prototype', () => {
  it.each(['getOwnPropertyDescriptor', 'ownKeys'] as const satisfies readonly Trap[])(
    'refuses the validation when the root answers %s by planting it',
    (trap) => {
      /**
       * Scenario: the root is a Proxy whose `trap` defines a `then` getter on `Object.prototype`.
       * Expectation: the validation is refused, naming the accessor, once the freeze is done.
       */
      const schema = defineEnv({ app: z.object({ name: z.string() }) }).overwrite((value) =>
        trapped(value, trap)
      )

      expect(refusalOf(() => createValidatedConfig({ schema, source: SOURCE }))).toBe(REFUSAL)
    }
  )
})

describe('a trap of a namespace that plants an accessor on Object.prototype', () => {
  it.each([
    'getPrototypeOf',
    'ownKeys',
    'getOwnPropertyDescriptor'
  ] as const satisfies readonly Trap[])(
    'refuses the validation when the namespace answers %s by planting it',
    (trap) => {
      /**
       * Scenario: the namespace `app` is a Proxy whose `trap` defines a `then` getter on
       * `Object.prototype`.
       * Expectation: the validation is refused, naming the accessor, once the freeze is done.
       */
      const schema = defineEnv({
        app: z.object({ name: z.string() }).overwrite((value) => trapped(value, trap))
      })

      expect(refusalOf(() => createValidatedConfig({ schema, source: SOURCE }))).toBe(REFUSAL)
    }
  )
})

describe('host code that runs while the configuration is frozen', () => {
  it.each([
    'isExtensible',
    'preventExtensions',
    'ownKeys',
    'getOwnPropertyDescriptor',
    'defineProperty',
    'get'
  ] as const satisfies readonly Trap[])(
    'refuses the validation when a leaf value answers %s by planting it',
    (trap) => {
      /**
       * Scenario: a leaf value of `app` is a Proxy whose `trap` defines a `then` getter on
       * `Object.prototype`; the freeze walks it.
       * Expectation: the validation is refused, naming the accessor.
       */
      const schema = defineEnv({
        app: z.object({
          name: z.string(),
          blob: z.any().overwrite(() => trapped({ x: 1 }, trap))
        })
      })

      expect(refusalOf(() => createValidatedConfig({ schema, source: SOURCE }))).toBe(REFUSAL)
    }
  )

  it('refuses the validation when a getter of a leaf value plants it', () => {
    /**
     * Scenario: a leaf value of `app` holds a getter that defines a `then` getter on
     * `Object.prototype`; reading the leaf's values runs it.
     * Expectation: the validation is refused, naming the accessor.
     */
    const schema = defineEnv({
      app: z.object({
        name: z.string(),
        blob: z.any().overwrite(() => ({
          get secret() {
            plant()
            return 1
          }
        }))
      })
    })

    expect(refusalOf(() => createValidatedConfig({ schema, source: SOURCE }))).toBe(REFUSAL)
  })
})

describe('the traps the copy and the freeze fire', () => {
  it('fires only the listed traps on the root and on a namespace while the copy is built', () => {
    /**
     * Scenario: the root and the namespace `app` are recording Proxies handed to the copy.
     * Expectation: the root fires only `getOwnPropertyDescriptor` and `ownKeys`; the namespace
     * fires only `getPrototypeOf`, `ownKeys` and `getOwnPropertyDescriptor`.
     */
    const rootFired = new Set<string>()
    const appFired = new Set<string>()
    const app = new Proxy({ name: 'ok' }, recording(appFired))
    const root = new Proxy({ app }, recording(rootFired))

    copyOfRoot(root, ['app'])

    expect([...rootFired].sort()).toEqual(['getOwnPropertyDescriptor', 'ownKeys'])
    expect([...appFired].sort()).toEqual(['getOwnPropertyDescriptor', 'getPrototypeOf', 'ownKeys'])
  })

  it('fires only the listed traps on a leaf value while the configuration is frozen', () => {
    /**
     * Scenario: a recording Proxy is handed to the freeze.
     * Expectation: it fires only the traps the freeze and the read of its values use.
     */
    const fired = new Set<string>()

    deepFreeze(new Proxy({ x: 1 }, recording(fired)))

    expect([...fired].sort()).toEqual([
      'defineProperty',
      'get',
      'getOwnPropertyDescriptor',
      'isExtensible',
      'ownKeys',
      'preventExtensions'
    ])
  })
})
