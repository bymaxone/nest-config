/**
 * Unit tests for the member lookup that runs no getter and for the read-only set.
 *
 * Layer: unit.
 * Goal: prove that a member is found on any prototype below `Object.prototype` and never on it, and
 * that a locked set refuses `add`, `delete` and `clear` with its own message and keeps its items.
 * Mocks: none.
 */

import { inheritedMemberOf, lockedSet } from './captured'

describe('inheritedMemberOf', () => {
  it('finds a member defined two prototypes up', () => {
    /**
     * Depth of the walk.
     *
     * A subclass of a subclass reaches the member only through the grandparent's prototype.
     */
    class Base {
      meta(): void {}
    }
    class Middle extends Base {}
    class Leaf extends Middle {}

    expect(inheritedMemberOf(new Leaf(), 'meta')).toBe(true)
  })

  it('does not find a member that only Object.prototype has', () => {
    /**
     * The end of the walk.
     *
     * Every object inherits `toString` from `Object.prototype`, which is not a member of a schema node.
     */
    expect(inheritedMemberOf({}, 'toString')).toBe(false)
    expect(inheritedMemberOf(Object.create(null), 'toString')).toBe(false)
  })

  it('counts an own data property and not an own accessor', () => {
    /**
     * Own members.
     *
     * An own accessor is not read, so it does not count; an own data property does.
     */
    const accessor = Object.defineProperty({}, 'meta', { get: () => 1, enumerable: true })

    expect(inheritedMemberOf({ meta: 1 }, 'meta')).toBe(true)
    expect(inheritedMemberOf(accessor, 'meta')).toBe(false)
  })
})

describe('lockedSet', () => {
  it.each(['add', 'delete', 'clear'] as const)('refuses %s with its own message', (method) => {
    /**
     * Every mutator is replaced.
     *
     * The three methods throw the same read-only error and the set keeps what it held.
     */
    const set = lockedSet(['a', 'b'])

    expect(() => Reflect.apply(Reflect.get(set, method), set, ['a'])).toThrow(
      new TypeError('This set is read-only')
    )
    expect([...set]).toEqual(['a', 'b'])
  })
})
