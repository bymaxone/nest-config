/**
 * Unit tests for the copy of the validated root that the configuration is returned as.
 *
 * Layer: unit.
 * Goal: prove that what host code does to the root zod built, or to a namespace in it, once the
 * library has read it, never reaches the configuration returned: that holds each declared namespace
 * as the data the check read, in objects only the library built, or the boot is refused.
 * Mocks: none. Each case builds the root or a namespace as a Proxy through `overwrite`.
 */

import { inspect, types } from 'node:util'

import { z } from 'zod'

import { createValidatedConfig } from './config.providers'
import { defineEnv } from './define-env'
import { BymaxConfigValidationError } from './errors'

/** Runs the validation and reports the message of the issue it refused with, or what it returned. */
function outcomeOf(run: () => unknown): { accepted?: object; refused?: string | undefined } {
  try {
    return { accepted: run() as object }
  } catch (error) {
    if (!(error instanceof BymaxConfigValidationError)) throw error
    return { refused: error.issues[0]?.message }
  }
}

/** A data descriptor as the frozen configuration holds one. */
function frozenData(value: unknown): PropertyDescriptor {
  return { value, writable: false, enumerable: true, configurable: false }
}

const CHANGED = 'the validated configuration was changed while zod built it'

/** A namespace `tail` whose key listing runs `effect` on the root zod built, once it is known. */
function tailRunning(effect: (root: Record<PropertyKey, unknown>) => void) {
  let root: Record<PropertyKey, unknown> | undefined
  const schema = defineEnv({
    app: z.object({ name: z.string() }),
    tail: z.object({ name: z.string() }).overwrite(
      (value) =>
        new Proxy(value, {
          ownKeys(target) {
            if (root !== undefined) effect(root)
            return Reflect.ownKeys(target)
          }
        })
    )
  }).overwrite((value) => {
    root = value as Record<PropertyKey, unknown>
    return value
  })
  return () => createValidatedConfig({ schema, source: { APP_NAME: 'service', TAIL_NAME: 'x' } })
}

describe('host code that changes the root once a namespace was read', () => {
  it('keeps a namespace that a later key listing deletes from the root', () => {
    /**
     * Scenario: the key listing of `tail`, read after `app`, deletes `app` from the root.
     * Expectation: the configuration holds both namespaces, `app` as it was checked.
     */
    const outcome = outcomeOf(tailRunning((root) => Reflect.deleteProperty(root, 'app')))

    expect(Object.keys(outcome.accepted ?? {})).toEqual(['app', 'tail'])
    expect(Reflect.get(outcome.accepted ?? {}, 'app')).toEqual({ name: 'service' })
  })

  it('keeps a namespace that a later key listing replaces in the root', () => {
    /**
     * Scenario: the key listing of `tail` puts another object in place of `app` in the root.
     * Expectation: the configuration holds `app` as it was checked.
     */
    const outcome = outcomeOf(
      tailRunning((root) => {
        root.app = { name: 'swapped' }
      })
    )

    expect(Reflect.get(outcome.accepted ?? {}, 'app')).toEqual({ name: 'service' })
  })

  it('refuses an undeclared key, enumerable or not, string or symbol, a key listing adds', () => {
    /**
     * Scenario: the key listing of `tail` defines a non-enumerable `hidden` and a symbol key on the
     * root, both read with the root's own keys after every namespace.
     * Expectation: the validation is refused, naming both.
     */
    const outcome = outcomeOf(
      tailRunning((root) => {
        Reflect.defineProperty(root, 'hidden', { value: 1, configurable: true })
        Reflect.defineProperty(root, Symbol('planted'), { value: 1, configurable: true })
      })
    )

    expect(outcome.refused).toBe(`${CHANGED}, at 2 keys: hidden, Symbol(planted)`)
  })
})

describe('a root zod built that answers differently from one read to the next', () => {
  it('never takes a callable `then` the root defines on a later key listing', () => {
    /**
     * Scenario: the root is a Proxy whose second key listing defines a callable `then` on it,
     * which a promise resolved with the configuration would call.
     * Expectation: a promise resolved with the configuration resolves with the configuration.
     */
    let listings = 0
    const schema = defineEnv({ app: z.object({ name: z.string() }) }).overwrite(
      (value) =>
        new Proxy(value, {
          ownKeys(target) {
            listings += 1
            if (listings === 2) {
              Reflect.defineProperty(target, 'then', {
                value: (resolve: (value: unknown) => void) => resolve({ hijacked: true }),
                configurable: true
              })
            }
            return Reflect.ownKeys(target)
          }
        })
    )
    const config = createValidatedConfig({ schema, source: { APP_NAME: 'ok' } })

    return expect(Promise.resolve(config)).resolves.toBe(config)
  })

  it('holds the value the descriptor reported, not what a later read of the root returns', () => {
    /**
     * Scenario: the root is a Proxy that reports `app` through its descriptor as zod built it and
     * answers a property read with another object.
     * Expectation: the configuration holds what the descriptor reported, and reading it runs no trap.
     */
    let reads = 0
    const schema = defineEnv({ app: z.object({ name: z.string() }) }).overwrite(
      (value) =>
        new Proxy(value, {
          get(target, key) {
            reads += 1
            return key === 'app' ? { name: 'swapped' } : Reflect.get(target, key)
          }
        })
    )
    const config = createValidatedConfig({ schema, source: { APP_NAME: 'ok' } })
    const before = reads

    expect(Reflect.get(config, 'app')).toEqual({ name: 'ok' })
    expect(reads).toBe(before)
  })

  it('holds the declared namespaces in declared order whatever order the key listing gives', () => {
    /**
     * Scenario: the root is a Proxy whose key listing gives its keys in reverse.
     * Expectation: the configuration lists the namespaces in the order the schema declares them.
     */
    const schema = defineEnv({
      first: z.object({ name: z.string() }),
      second: z.object({ name: z.string() })
    }).overwrite(
      (value) =>
        new Proxy(value, {
          ownKeys: (target) => Reflect.ownKeys(target).reverse()
        })
    )

    const config = createValidatedConfig({
      schema,
      source: { FIRST_NAME: 'a', SECOND_NAME: 'b' }
    })

    expect(Object.keys(config)).toEqual(['first', 'second'])
  })
})

describe('what the configuration returned is made of', () => {
  it('refuses a namespace that is not a plain object, which a copy could not hold', () => {
    /**
     * Scenario: the namespace `app` is turned into a `Map` and `tail` into a class instance, whose
     * state a copy of their own properties would lose.
     * Expectation: the validation is refused, naming both.
     */
    class Tail {
      readonly #name = 'x'
      get name(): string {
        return this.#name
      }
    }
    const schema = defineEnv({
      app: z.object({ name: z.string() }).overwrite((value) => Object.assign(new Map(), value)),
      tail: z.object({ name: z.string() }).overwrite(() => new Tail())
    })

    const outcome = outcomeOf(() =>
      createValidatedConfig({ schema, source: { APP_NAME: 'ok', TAIL_NAME: 'x' } })
    )

    expect(outcome.refused).toBe(`${CHANGED}, at 2 keys: app, tail`)
  })

  it('leaves out a key a namespace lists but does not hold', () => {
    /**
     * Scenario: the namespace `app` is a Proxy whose key listing names `phantom`, which it holds no
     * property for.
     * Expectation: the configuration holds `app` with its declared leaf and nothing else.
     */
    const schema = defineEnv({
      app: z
        .object({ name: z.string() })
        .overwrite(
          (value) =>
            new Proxy(value, { ownKeys: (target) => [...Reflect.ownKeys(target), 'phantom'] })
        )
    })

    const config = createValidatedConfig({ schema, source: { APP_NAME: 'ok' } })

    expect(Reflect.ownKeys(Reflect.get(config, 'app'))).toEqual(['name'])
  })

  it('returns a namespace built on no prototype as a copy built on none', () => {
    /**
     * Scenario: the namespace `app` is turned into an object with no prototype.
     * Expectation: the configuration holds it as an object with no prototype and the same leaf.
     */
    const schema = defineEnv({
      app: z
        .object({ name: z.string() })
        .overwrite((value) => Object.assign(Object.create(null) as object, value))
    })

    const app: unknown = Reflect.get(
      createValidatedConfig({ schema, source: { APP_NAME: 'ok' } }),
      'app'
    )

    expect(Object.getPrototypeOf(app)).toBeNull()
    expect(Object.getOwnPropertyDescriptor(app, 'name')).toEqual(frozenData('ok'))
  })

  it('returns no Proxy, at the root or in a namespace, when zod built both as one', () => {
    /**
     * Scenario: both the root and the namespace `app` are built as Proxies.
     * Expectation: neither the configuration nor its namespace is a Proxy, and both are frozen.
     */
    const schema = defineEnv({
      app: z.object({ name: z.string() }).overwrite((value) => new Proxy(value, {}))
    }).overwrite((value) => new Proxy(value, {}))

    const config = createValidatedConfig({ schema, source: { APP_NAME: 'ok' } })

    expect(types.isProxy(config)).toBe(false)
    expect(types.isProxy(Reflect.get(config, 'app'))).toBe(false)
    expect(Object.isFrozen(Reflect.get(config, 'app'))).toBe(true)
    expect(Object.getOwnPropertyDescriptor(Reflect.get(config, 'app'), 'name')).toEqual(
      frozenData('ok')
    )
  })

  it('refuses `then`, `toJSON`, the inspect marker and `Symbol.toPrimitive` on the root zod built', () => {
    /**
     * Scenario: the root zod built carries its own `then`, `toJSON`, `util.inspect.custom` and
     * `Symbol.toPrimitive`, each a function.
     * Expectation: the validation is refused, naming all four.
     */
    const schema = defineEnv({ app: z.object({ name: z.string() }) }).overwrite((value) =>
      Object.assign(value, {
        then: () => undefined,
        toJSON: () => 'values',
        [inspect.custom]: () => 'values',
        [Symbol.toPrimitive]: () => 'values'
      })
    )

    const outcome = outcomeOf(() => createValidatedConfig({ schema, source: { APP_NAME: 'ok' } }))

    expect(outcome.refused).toBe(
      `${CHANGED}, at 4 keys: then, toJSON, Symbol(nodejs.util.inspect.custom), Symbol(Symbol.toPrimitive)`
    )
  })

  it('refuses a `then`, `toJSON` or `Symbol.toPrimitive` getter one level down, in a namespace', () => {
    /**
     * Scenario: the namespace `app` carries `then`, `toJSON` and `Symbol.toPrimitive` as getters.
     * Expectation: the validation is refused, naming each under `app`.
     */
    const getter = { get: () => () => 'values', enumerable: true, configurable: true }
    const schema = defineEnv({
      app: z.object({ name: z.string() }).overwrite((value) =>
        Object.defineProperties(value, {
          then: getter,
          toJSON: getter,
          [Symbol.toPrimitive]: getter
        })
      )
    })

    const outcome = outcomeOf(() => createValidatedConfig({ schema, source: { APP_NAME: 'ok' } }))

    expect(outcome.refused).toBe(
      `${CHANGED}, at 3 keys: app.then, app.toJSON, app.Symbol(Symbol.toPrimitive)`
    )
  })
})
