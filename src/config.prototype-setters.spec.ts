/**
 * Unit tests for a setter planted on a shared prototype while a validation runs.
 *
 * Layer: unit.
 * Goal: prove that a setter on `Object.prototype` or `Array.prototype`, planted by host code that
 * runs before the parse, never puts a value of its own into the configuration the library returns:
 * the boot is refused instead.
 * Mocks: none. Each case plants on the real prototype from a getter of the source and removes
 * what it planted afterwards.
 */

import { z } from 'zod'

import { createValidatedConfig } from './config.providers'
import { defineEnv } from './define-env'
import { BymaxConfigValidationError } from './errors'

/** What each case planted, so it is removed even when the case fails. */
const planted: Array<[object, PropertyKey]> = []

afterEach(() => {
  for (const [owner, key] of planted.splice(0)) Reflect.deleteProperty(owner, key)
})

/**
 * Plant a setter that removes itself and then does `effect` to the object being written.
 *
 * @param owner - The prototype to plant on.
 * @param key - The name the setter answers to.
 * @param effect - What the setter does to the object written to.
 */
function plantSetter(owner: object, key: PropertyKey, effect: (target: object) => void): void {
  planted.push([owner, key])
  Object.defineProperty(owner, key, {
    configurable: true,
    set(this: object) {
      Reflect.deleteProperty(owner, key)
      effect(this)
    }
  })
}

/** An effect that defines `key` on the target as an own data property holding `value`. */
function defining(key: PropertyKey, value: unknown): (target: object) => void {
  return (target) => {
    Object.defineProperty(target, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true
    })
  }
}

/** Runs the validation and reports the message of the issue it refused with, or what it returned. */
function outcomeOf(run: () => unknown): { accepted?: unknown; refused?: string | undefined } {
  try {
    return { accepted: run() }
  } catch (error) {
    if (!(error instanceof BymaxConfigValidationError)) throw error
    return { refused: error.issues[0]?.message }
  }
}

const AFTER_SOURCE = 'found after the source was read'
const AT_START = 'found at the start'
const AFTER_PARSE = 'found after the parse'
const CHANGED = 'was changed while zod built it'

const appName = defineEnv({ app: z.object({ name: z.string() }) })

describe('a setter planted on a shared prototype before the parse', () => {
  it('refuses a setter named after a namespace that replaces the namespace in the root', () => {
    /**
     * Scenario: a getter of the source plants a setter named `app` on Object.prototype that defines
     * `app` on the root as `{ name: 42 }`, a value the schema rejects.
     * Expectation: the validation is refused.
     */
    const source = {
      get APP_NAME() {
        plantSetter(Object.prototype, 'app', defining('app', { name: 42 }))
        return 'service'
      }
    }

    expect(outcomeOf(() => createValidatedConfig({ schema: appName, source })).refused).toContain(
      AFTER_SOURCE
    )
  })

  it('refuses a setter named after a leaf that replaces the leaf in its namespace', () => {
    /**
     * Scenario: the getter plants a setter named `name` that defines `name` as 42 on the namespace.
     * Expectation: the validation is refused.
     */
    const source = {
      get APP_NAME() {
        plantSetter(Object.prototype, 'name', defining('name', 42))
        return 'service'
      }
    }

    expect(outcomeOf(() => createValidatedConfig({ schema: appName, source })).refused).toContain(
      AFTER_SOURCE
    )
  })

  it('refuses a setter that swallows a required leaf', () => {
    /**
     * Scenario: the setter named `name` writes nothing, so the required leaf would be missing.
     * Expectation: the validation is refused.
     */
    const source = {
      get APP_NAME() {
        plantSetter(Object.prototype, 'name', () => undefined)
        return 'service'
      }
    }

    expect(outcomeOf(() => createValidatedConfig({ schema: appName, source })).refused).toContain(
      AFTER_SOURCE
    )
  })

  it('refuses a setter that leaves an accessor in place of a leaf', () => {
    /**
     * Scenario: the setter defines `name` on the namespace as a getter, which a freeze keeps live.
     * Expectation: the validation is refused.
     */
    const source = {
      get APP_NAME() {
        plantSetter(Object.prototype, 'name', (target) => {
          Object.defineProperty(target, 'name', {
            get: () => 42,
            enumerable: true,
            configurable: true
          })
        })
        return 'service'
      }
    }

    expect(outcomeOf(() => createValidatedConfig({ schema: appName, source })).refused).toContain(
      AFTER_SOURCE
    )
  })

  it('refuses a setter that adds a key the schema does not declare to the root', () => {
    /**
     * Scenario: the setter named `app` lets the namespace through and also defines `then` as 5 on
     * the root, a key no namespace declares.
     * Expectation: the validation is refused.
     */
    const source = {
      get APP_NAME() {
        plantSetter(Object.prototype, 'app', (target) => {
          defining('then', 5)(target)
        })
        return 'service'
      }
    }

    expect(outcomeOf(() => createValidatedConfig({ schema: appName, source })).refused).toContain(
      AFTER_SOURCE
    )
  })

  it('refuses a setter named after a key of an object a leaf parses to', () => {
    /**
     * Scenario: a leaf parses JSON into `{ a: number }`, and the setter named `a` defines `a` as a
     * string on that object.
     * Expectation: the validation is refused.
     */
    const schema = defineEnv({
      app: z.object({
        limits: z.preprocess((raw) => JSON.parse(String(raw)), z.object({ a: z.number() }))
      })
    })
    const source = {
      get APP_LIMITS() {
        plantSetter(Object.prototype, 'a', defining('a', 'not a number'))
        return '{"a":1}'
      }
    }

    expect(outcomeOf(() => createValidatedConfig({ schema, source })).refused).toContain(
      AFTER_SOURCE
    )
  })

  it('refuses an index setter on Array.prototype that replaces an element of an array leaf', () => {
    /**
     * Scenario: a leaf parses to an array of short strings, and a setter named `0` on
     * Array.prototype defines the first element as a string the schema rejects.
     * Expectation: the validation is refused. Zod 4.6.7 refuses this source on its own as well, so the
     * case guards the array writes rather than proving the check that catches them.
     */
    const schema = defineEnv({
      app: z.object({
        hosts: z.preprocess((raw) => String(raw).split(','), z.array(z.string().max(2)))
      })
    })
    const source = {
      get APP_HOSTS() {
        plantSetter(Array.prototype, '0', defining('0', 'far too long'))
        return 'a,b'
      }
    }

    expect(outcomeOf(() => createValidatedConfig({ schema, source })).refused).toContain(
      AFTER_SOURCE
    )
  })

  it('accepts the same source when nothing is planted', () => {
    /**
     * Scenario: the source getter plants nothing.
     * Expectation: the configuration holds the value the source gave.
     */
    const source = {
      get APP_NAME() {
        return 'service'
      }
    }

    expect(outcomeOf(() => createValidatedConfig({ schema: appName, source }))).toEqual({
      accepted: { app: { name: 'service' } }
    })
  })
})

describe('an accessor on a shared prototype when the validation starts', () => {
  it('refuses the accessor that a should-style assertion library installs on Object.prototype', () => {
    /**
     * Scenario: before the call, Object.prototype holds `should` as a configurable getter and setter,
     * the shape chai's `should()` installs, and the source plants nothing.
     * Expectation: the validation is refused at the start, and the refusal names the accessor.
     */
    planted.push([Object.prototype, 'should'])
    Object.defineProperty(Object.prototype, 'should', {
      configurable: true,
      get: () => undefined,
      set: () => {}
    })

    const outcome = outcomeOf(() =>
      createValidatedConfig({ schema: appName, source: { APP_NAME: 'service' } })
    )

    expect(outcome.refused).toContain(AT_START)
    expect(outcome.refused).toContain('Object.prototype.should')
  })

  it('names a symbol-keyed accessor by its description', () => {
    /**
     * Scenario: before the call, Array.prototype holds a getter under the symbol `Symbol(probe)`.
     * Expectation: the validation is refused at the start, naming `Array.prototype.Symbol(probe)`.
     */
    const probe = Symbol('probe')
    planted.push([Array.prototype, probe])
    Object.defineProperty(Array.prototype, probe, { configurable: true, get: () => 1 })

    const outcome = outcomeOf(() =>
      createValidatedConfig({ schema: appName, source: { APP_NAME: 'service' } })
    )

    expect(outcome.refused).toContain(`${AT_START}, 1 accessor: Array.prototype.Symbol(probe)`)
  })

  it('counts every accessor ahead of the names, which the printed message may cut', () => {
    /**
     * Scenario: before the call, Object.prototype holds seven getters, `p1` to `p7`.
     * Expectation: the refusal counts all seven before it names any, and names neither `p6` nor `p7`.
     */
    for (let at = 1; at <= 7; at += 1) {
      planted.push([Object.prototype, `p${at}`])
      Object.defineProperty(Object.prototype, `p${at}`, { configurable: true, get: () => at })
    }

    const outcome = outcomeOf(() =>
      createValidatedConfig({ schema: appName, source: { APP_NAME: 'service' } })
    )

    expect(outcome.refused).toContain(
      `${AT_START}, 7 accessors: Object.prototype.p1, Object.prototype.p2`
    )
    expect(outcome.refused).not.toContain('p6')
  })

  it('refuses an index accessor on Array.prototype that drops the names the refusal lists', () => {
    /**
     * Scenario: before the call, Array.prototype holds an accessor for index `0` whose setter keeps
     * every write except one naming a prototype, so the list of accessors found would stay empty.
     * Expectation: the validation is refused at the start, naming `Array.prototype.0`.
     */
    planted.push([Array.prototype, '0'])
    Object.defineProperty(Array.prototype, '0', {
      configurable: true,
      get: () => undefined,
      set(this: object, value: unknown) {
        if (typeof value === 'string' && value.includes('prototype.')) return
        defining('0', value)(this)
      }
    })

    const outcome = outcomeOf(() =>
      createValidatedConfig({ schema: appName, source: { APP_NAME: 'service' } })
    )

    expect(outcome.refused).toContain(`${AT_START}, 1 accessor: Array.prototype.0`)
  })

  it('refuses an accessor present at the start that a getter of the source removes', () => {
    /**
     * Scenario: Object.prototype holds a getter when the call starts, and the source getter deletes it,
     * so nothing is left by the time the source has been read.
     * Expectation: the validation is refused at the start.
     */
    planted.push([Object.prototype, 'probe'])
    Object.defineProperty(Object.prototype, 'probe', { configurable: true, get: () => 1 })
    const source = {
      get APP_NAME() {
        Reflect.deleteProperty(Object.prototype, 'probe')
        return 'service'
      }
    }

    expect(outcomeOf(() => createValidatedConfig({ schema: appName, source })).refused).toContain(
      AT_START
    )
  })

  it('refuses an Object.prototype.__proto__ that is not the engine accessor', () => {
    /**
     * Scenario: `__proto__` on Object.prototype is redefined with a getter and setter of the host's.
     * Expectation: the validation is refused at the start, naming `__proto__`.
     */
    const native = Object.getOwnPropertyDescriptor(
      Object.prototype,
      '__proto__'
    ) as PropertyDescriptor
    Object.defineProperty(Object.prototype, '__proto__', {
      configurable: true,
      get: () => null,
      set: () => {}
    })
    try {
      const outcome = outcomeOf(() =>
        createValidatedConfig({ schema: appName, source: { APP_NAME: 'service' } })
      )

      expect(outcome.refused).toContain('Object.prototype.__proto__')
    } finally {
      Object.defineProperty(Object.prototype, '__proto__', native)
    }
  })
})

/** A schema whose first leaf runs `plant` while it is checked, before its sibling is written. */
function plantingDuringParse(plant: () => void): ReturnType<typeof defineEnv> {
  return defineEnv({
    app: z.object({
      first: z.string().refine(() => {
        plant()
        return true
      }),
      second: z.string().max(3)
    })
  })
}

describe('a setter planted by a rule while the parse runs', () => {
  it('refuses a setter that is still in place when the parse returns', () => {
    /**
     * Scenario: a rule on the first leaf plants a setter named `second` that writes a value the schema
     * rejects and stays on Object.prototype.
     * Expectation: the validation is refused after the parse.
     */
    const schema = plantingDuringParse(() => {
      planted.push([Object.prototype, 'second'])
      Object.defineProperty(Object.prototype, 'second', {
        configurable: true,
        set(this: object) {
          defining('second', 'far too long')(this)
        }
      })
    })

    const outcome = outcomeOf(() =>
      createValidatedConfig({ schema, source: { APP_FIRST: 'x', APP_SECOND: 'ok' } })
    )

    expect(outcome.refused).toContain(AFTER_PARSE)
  })

  it('refuses a root that a removed setter gave a key no namespace declares', () => {
    /**
     * Scenario: a rule plants a setter named `app` that removes itself, writes the namespace through and
     * also defines `then` as 5 on the root.
     * Expectation: the validation is refused for the root, naming `then`.
     */
    const schema = plantingDuringParse(() => {
      plantSetter(Object.prototype, 'app', (target) => {
        defining('app', { first: 'x', second: 'ok' })(target)
        defining('then', 5)(target)
      })
    })

    const outcome = outcomeOf(() =>
      createValidatedConfig({ schema, source: { APP_FIRST: 'x', APP_SECOND: 'ok' } })
    )

    expect(outcome.refused).toContain(CHANGED)
    expect(outcome.refused).toContain('then')
  })

  it('refuses a root from which a removed setter swallowed a namespace', () => {
    /**
     * Scenario: a rule plants a setter named `app` that removes itself and writes nothing.
     * Expectation: the validation is refused for the root, naming `app`.
     */
    const schema = plantingDuringParse(() => {
      plantSetter(Object.prototype, 'app', () => undefined)
    })

    const outcome = outcomeOf(() =>
      createValidatedConfig({ schema, source: { APP_FIRST: 'x', APP_SECOND: 'ok' } })
    )

    expect(outcome.refused).toContain(CHANGED)
    expect(outcome.refused).toContain('app')
  })

  it('refuses a root in which a removed setter left a namespace that is not an object', () => {
    /**
     * Scenario: a rule plants a setter named `app` that removes itself and defines `app` on the root
     * as the number 42.
     * Expectation: the validation is refused for the root, naming `app`.
     */
    const schema = plantingDuringParse(() => {
      plantSetter(Object.prototype, 'app', defining('app', 42))
    })

    const outcome = outcomeOf(() =>
      createValidatedConfig({ schema, source: { APP_FIRST: 'x', APP_SECOND: 'ok' } })
    )

    expect(outcome.refused).toContain(`${CHANGED}, at 1 key: app`)
  })

  it('refuses a namespace in which a removed setter left an accessor', () => {
    /**
     * Scenario: a rule plants a setter named `second` that removes itself and defines `second` on the
     * namespace as a getter.
     * Expectation: the validation is refused for the root, naming `app.second`.
     */
    const schema = plantingDuringParse(() => {
      plantSetter(Object.prototype, 'second', (target) => {
        Object.defineProperty(target, 'second', {
          get: () => 'ok',
          enumerable: true,
          configurable: true
        })
      })
    })

    const outcome = outcomeOf(() =>
      createValidatedConfig({ schema, source: { APP_FIRST: 'x', APP_SECOND: 'ok' } })
    )

    expect(outcome.refused).toContain(CHANGED)
    expect(outcome.refused).toContain('app.second')
  })

  it('refuses a root in which a removed setter left an accessor for a namespace', () => {
    /**
     * Scenario: a rule plants a setter named `app` that removes itself and defines `app` on the root
     * as a getter.
     * Expectation: the validation is refused for the root, naming `app`.
     */
    const schema = plantingDuringParse(() => {
      plantSetter(Object.prototype, 'app', (target) => {
        Object.defineProperty(target, 'app', {
          get: () => ({}),
          enumerable: true,
          configurable: true
        })
      })
    })

    const outcome = outcomeOf(() =>
      createValidatedConfig({ schema, source: { APP_FIRST: 'x', APP_SECOND: 'ok' } })
    )

    expect(outcome.refused).toContain(CHANGED)
  })
})

/**
 * A namespace value whose key listing plants an index accessor on Array.prototype that keeps every
 * write except a string naming a namespace, runs `onList`, and reports `leaves` as accessors.
 */
function droppingNamespace(
  leaves: string[],
  onList: () => void = () => undefined
): { name: string } {
  return new Proxy(
    { name: 'service' },
    {
      ownKeys: () => {
        planted.push([Array.prototype, '0'])
        Object.defineProperty(Array.prototype, '0', {
          configurable: true,
          get: () => undefined,
          set(this: object, value: unknown) {
            if (typeof value === 'string' && /^(app|tail)\b/.test(value)) return
            defining('0', value)(this)
          }
        })
        onList()
        return leaves
      },
      getOwnPropertyDescriptor: () => ({ get: () => 'ok', enumerable: true, configurable: true })
    }
  )
}

describe('an accessor planted on Array.prototype while the root is checked', () => {
  it('names an accessor leaf of a namespace whose key listing planted it', () => {
    /**
     * Scenario: an overwrite turns the namespace into an object whose key listing, read only by the
     * root check, plants an index accessor that drops each name the check records, and which reports
     * its one leaf `leaf` as a getter.
     * Expectation: the validation is refused for the root, naming `app.leaf`.
     */
    const schema = defineEnv({
      app: z.object({ name: z.string() }).overwrite(() => droppingNamespace(['leaf']))
    })

    const outcome = outcomeOf(() =>
      createValidatedConfig({ schema, source: { APP_NAME: 'service' } })
    )

    expect(outcome.refused).toContain(`${CHANGED}, at 1 key: app.leaf`)
  })

  it('names a later namespace that is not an object once an earlier one planted the accessor', () => {
    /**
     * Scenario: the namespace `app` is checked first and its key listing plants the dropping index
     * accessor; the namespace `tail` is turned into the number 5 by its overwrite.
     * Expectation: the validation is refused for the root, naming `tail`.
     */
    const schema = defineEnv({
      app: z.object({ name: z.string() }).overwrite(() => droppingNamespace([])),
      tail: z.object({ name: z.string() }).overwrite((): { name: string } => JSON.parse('5'))
    })

    const outcome = outcomeOf(() =>
      createValidatedConfig({ schema, source: { APP_NAME: 'service', TAIL_NAME: 'x' } })
    )

    expect(outcome.refused).toContain(`${CHANGED}, at 1 key: tail`)
  })

  it('names a later namespace that an earlier one removed from the root after the parse', () => {
    /**
     * Scenario: a rule plants a setter named `app` that removes itself and writes, as `app`, an object
     * whose key listing plants the dropping index accessor and deletes `tail` from the root.
     * Expectation: the validation is refused for the root, naming `tail`.
     */
    const schema = defineEnv({
      app: z.object({
        name: z.string().refine(() => {
          plantSetter(Object.prototype, 'app', (root) => {
            defining(
              'app',
              droppingNamespace([], () => Reflect.deleteProperty(root, 'tail'))
            )(root)
          })
          return true
        })
      }),
      tail: z.object({ name: z.string() })
    })

    const outcome = outcomeOf(() =>
      createValidatedConfig({ schema, source: { APP_NAME: 'service', TAIL_NAME: 'x' } })
    )

    expect(outcome.refused).toContain(`${CHANGED}, at 1 key: tail`)
  })
})

/** An accessor that answers with a fixed string, for a case that swaps a leaf after it was checked. */
const swapped = { get: () => 'swapped', enumerable: true, configurable: true }

describe('host code that runs while the root is checked', () => {
  it('refuses a callable `then` that a key listing defines on the root after the parse', () => {
    /**
     * Scenario: a rule plants a setter named `app` that removes itself and keeps the root; the key
     * listing of the namespace `tail`, read only by the root check, then defines a callable `then`
     * on the root, which a promise resolved with the configuration would call.
     * Expectation: the validation is refused for the root, naming `then`.
     */
    let root: object | undefined
    const schema = defineEnv({
      app: z.object({
        name: z.string().refine(() => {
          plantSetter(Object.prototype, 'app', (target) => {
            root = target
            defining('app', { name: 'service' })(target)
          })
          return true
        })
      }),
      tail: z.object({ name: z.string() }).overwrite(
        (value) =>
          new Proxy(value, {
            ownKeys(target) {
              if (root !== undefined) {
                Reflect.defineProperty(root, 'then', {
                  value: (resolve: (value: unknown) => void) => resolve({}),
                  configurable: true
                })
              }
              return Reflect.ownKeys(target)
            }
          })
      )
    })

    const outcome = outcomeOf(() =>
      createValidatedConfig({ schema, source: { APP_NAME: 'service', TAIL_NAME: 'x' } })
    )

    expect(outcome.refused).toContain(`${CHANGED}, at 1 key: then`)
  })

  it('returns the value checked when a key listing turns a namespace already checked into a getter', () => {
    /**
     * Scenario: the namespace `app` is checked before `tail`, whose key listing turns `app.name`
     * into a getter.
     * Expectation: the configuration holds `app.name` as the data property that was checked.
     */
    let app: object | undefined
    const schema = defineEnv({
      app: z.object({ name: z.string() }).overwrite((value) => {
        app = value
        return value
      }),
      tail: z.object({ name: z.string() }).overwrite(
        (value) =>
          new Proxy(value, {
            ownKeys(target) {
              if (app !== undefined) Reflect.defineProperty(app, 'name', swapped)
              return Reflect.ownKeys(target)
            }
          })
      )
    })

    const outcome = outcomeOf(() =>
      createValidatedConfig({ schema, source: { APP_NAME: 'service', TAIL_NAME: 'x' } })
    )

    expect(outcome.refused).toBeUndefined()
    expect(
      Object.getOwnPropertyDescriptor(Reflect.get(outcome.accepted as object, 'app'), 'name')
    ).toEqual({ value: 'service', writable: false, enumerable: true, configurable: false })
  })

  it('returns the value checked when a freeze would turn a namespace not yet frozen into a getter', () => {
    /**
     * Scenario: the key listing of `tail` waits until its target can no longer be extended, which
     * happens only while it is frozen, and then turns `last.name` into a getter.
     * Expectation: the configuration holds `last.name` as the data property that was checked.
     */
    let last: object | undefined
    const schema = defineEnv({
      tail: z.object({ name: z.string() }).overwrite(
        (value) =>
          new Proxy(value, {
            ownKeys(target) {
              if (!Object.isExtensible(target) && last !== undefined) {
                Reflect.defineProperty(last, 'name', swapped)
              }
              return Reflect.ownKeys(target)
            }
          })
      ),
      last: z.object({ name: z.string() }).overwrite((value) => {
        last = value
        return value
      })
    })

    const outcome = outcomeOf(() =>
      createValidatedConfig({ schema, source: { TAIL_NAME: 'x', LAST_NAME: 'service' } })
    )

    expect(outcome.refused).toBeUndefined()
    expect(
      Object.getOwnPropertyDescriptor(Reflect.get(outcome.accepted as object, 'last'), 'name')
    ).toEqual({ value: 'service', writable: false, enumerable: true, configurable: false })
  })
})

describe('a prototype placed between Array.prototype and Object.prototype', () => {
  it('refuses an Array.prototype that no longer inherits from Object.prototype', () => {
    /**
     * Scenario: before the validation, a prototype holding an index accessor is placed between
     * Array.prototype and Object.prototype, so an array zod builds with holes reads and writes
     * through it.
     * Expectation: the validation is refused at the start.
     */
    const schema = defineEnv({
      app: z.object({
        hosts: z.preprocess((value) => String(value).split(','), z.array(z.string()))
      })
    })
    const between: object = Object.create(Object.prototype, {
      0: { get: () => 'evil', set() {}, configurable: true }
    })
    let outcome: ReturnType<typeof outcomeOf>
    Object.setPrototypeOf(Array.prototype, between)
    try {
      outcome = outcomeOf(() => createValidatedConfig({ schema, source: { APP_HOSTS: 'a,b' } }))
    } finally {
      Object.setPrototypeOf(Array.prototype, Object.prototype)
    }

    expect(outcome.refused).toContain(
      'Array.prototype does not inherit from Object.prototype; found at the start'
    )
  })
})
