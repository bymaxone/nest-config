/**
 * Unit tests for the `deepFreeze` immutability utility.
 *
 * Layer: unit.
 * Goal: prove recursive freezing of nested objects and arrays, strict-mode
 * mutation rejection, primitive and null pass-through, idempotence on
 * already-frozen input, and cycle safety with no infinite recursion.
 * Mocks: none. Spec files run in strict mode, so writes to frozen objects throw.
 */

import { deepFreeze } from './deep-freeze'

describe('deepFreeze', () => {
  it('freezes nested objects recursively', () => {
    /**
     * Deep object immutability.
     *
     * The validated config is a tree; every nested object must be frozen so no
     * consumer can mutate configuration after bootstrap.
     */
    const frozen = deepFreeze({ server: { port: 3000, nested: { flag: true } } })

    expect(Object.isFrozen(frozen)).toBe(true)
    expect(Object.isFrozen(frozen.server)).toBe(true)
    expect(Object.isFrozen(frozen.server.nested)).toBe(true)
  })

  it('freezes arrays and their element objects', () => {
    /**
     * Array immutability.
     *
     * Arrays and the objects they contain must also be frozen, closing the
     * mutation path through list-valued configuration.
     */
    const frozen = deepFreeze({ hosts: [{ name: 'a' }, { name: 'b' }] })

    expect(Object.isFrozen(frozen.hosts)).toBe(true)
    expect(Object.isFrozen(frozen.hosts[0])).toBe(true)
    expect(Object.isFrozen(frozen.hosts[1])).toBe(true)
  })

  it('throws when a frozen property is reassigned under strict mode', () => {
    /**
     * Mutation rejection.
     *
     * Immutability by construction means a write to a frozen leaf throws, not
     * silently no-ops. Encodes the strict-mode guarantee the package relies on.
     */
    const frozen = deepFreeze({ value: 1 })

    expect(() => {
      ;(frozen as { value: number }).value = 2
    }).toThrow(TypeError)
  })

  it('returns primitives unchanged', () => {
    /**
     * Primitive pass-through.
     *
     * Non-object inputs have no properties to freeze and must be returned as-is
     * so the utility is safe to call on any leaf value during recursion.
     */
    expect(deepFreeze(42)).toBe(42)
    expect(deepFreeze('secret')).toBe('secret')
    expect(deepFreeze(true)).toBe(true)
  })

  it('returns null and nested null unchanged', () => {
    /**
     * Null pass-through.
     *
     * `typeof null` is `object`, so null needs an explicit guard; both a
     * top-level null and a null property must pass through without error.
     */
    expect(deepFreeze(null)).toBeNull()

    const frozen = deepFreeze({ optional: null })
    expect(frozen.optional).toBeNull()
    expect(Object.isFrozen(frozen)).toBe(true)
  })

  it('is idempotent on an already-frozen structure', () => {
    /**
     * Idempotence.
     *
     * Re-freezing a frozen tree returns the same reference and does nothing new,
     * so the utility can be applied defensively more than once.
     */
    const original = Object.freeze({ a: Object.freeze({ b: 1 }) })

    const result = deepFreeze(original)

    expect(result).toBe(original)
    expect(Object.isFrozen(result.a)).toBe(true)
  })

  it('terminates on a self-referencing structure', () => {
    /**
     * Cycle safety.
     *
     * Freezing a node before recursing means a cycle short-circuits on the
     * already-frozen check, so a self-reference cannot cause infinite recursion.
     */
    interface Cyclic {
      self?: Cyclic
    }
    const node: Cyclic = {}
    node.self = node

    const frozen = deepFreeze(node)

    expect(Object.isFrozen(frozen)).toBe(true)
    expect(frozen.self).toBe(frozen)
  })

  it('freezes a Date, a Map and a Set as objects but does not make them immutable', () => {
    /**
     * The documented limit of "deep-frozen".
     *
     * Object.freeze reaches own properties, and a Date, a Map or a Set keep the state
     * their mutators change in internal slots. The values are frozen objects whose
     * mutators still work, and the entries of a Map or a Set are not visited at all. The
     * README states this, so it is pinned here rather than left to be rediscovered.
     */
    const frozen = deepFreeze({
      at: new Date('2026-01-01T00:00:00.000Z'),
      byName: new Map([['a', { n: 1 }]]),
      names: new Set(['a'])
    })

    expect(Object.isFrozen(frozen.at)).toBe(true)
    frozen.at.setTime(0)
    expect(frozen.at.getTime()).toBe(0)

    frozen.byName.set('b', { n: 2 })
    expect(frozen.byName.size).toBe(2)
    expect(Object.isFrozen(frozen.byName.get('a'))).toBe(false)

    frozen.names.add('b')
    expect(frozen.names.size).toBe(2)
  })

  it.each([
    ['a Buffer', () => Buffer.from('c2VjcmV0LWtleQ==', 'base64')],
    ['a Uint8Array', () => new TextEncoder().encode('key')],
    ['a Float64Array', () => new Float64Array([1, 2])],
    ['an empty Buffer', () => Buffer.alloc(0)],
    ['a DataView', () => new DataView(new ArrayBuffer(4))]
  ])('leaves %s as it is and freezes what holds it', (_kind, make) => {
    /**
     * Freezing a typed array with elements throws (`Cannot freeze array buffer views with
     * elements`), and a base64-decoded key is a common leaf. A view keeps its elements writable,
     * like a Date, a Map or a Set keeps its mutators; the object around it is frozen.
     */
    const view = make()
    const holder = { key: view }

    const frozen = deepFreeze(holder)

    expect(frozen.key).toBe(view)
    expect(Object.isFrozen(frozen)).toBe(true)
  })

  it('keeps the elements of a typed array writable', () => {
    /** The documented limit: the bytes of a view cannot be frozen. */
    const bytes = new Uint8Array([1, 2, 3])

    deepFreeze({ bytes })
    bytes[0] = 9

    expect(bytes[0]).toBe(9)
  })

  it('leaves a function as it is, whether it is the value or a property of it', () => {
    /**
     * Scenario: a function is passed as the value, and another is held by an object that is frozen.
     * Expectation: the object is frozen and neither function is, since `typeof` is not `object` for a function.
     */
    const held = (): void => undefined
    const alone = (): void => undefined
    const root = deepFreeze({ held })

    deepFreeze(alone)

    expect([Object.isFrozen(root), Object.isFrozen(held), Object.isFrozen(alone)]).toEqual([
      true,
      false,
      false
    ])
  })

  it('visits only the values the object holds, not an index planted on Array.prototype past them', () => {
    /**
     * Scenario: `Array.prototype[1]` holds an object, and an object with one value is frozen; the list of its
     * values has length 1, so reading index 1 of that list would reach the planted object.
     * Expectation: the object is frozen and the planted one is not, since the walk stops at the last value.
     */
    const planted = { untouched: true }
    Object.defineProperty(Array.prototype, 1, {
      value: planted,
      configurable: true,
      writable: true
    })
    let root: object
    try {
      root = deepFreeze({ only: 1 })
    } finally {
      Reflect.deleteProperty(Array.prototype, 1)
    }

    expect([Object.isFrozen(root), Object.isFrozen(planted)]).toEqual([true, false])
  })
})
