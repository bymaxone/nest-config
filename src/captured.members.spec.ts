/**
 * Unit tests for the member lookup that runs no getter, the read-only set and the collection reads.
 *
 * Layer: unit.
 * Goal: prove that a member is found on a prototype below `Object.prototype` and never on it, and
 * that a locked set refuses `add`, `delete` and `clear` with its own message and keeps its items.
 * Mocks: none.
 */

import { inheritedMemberOf, lockedSet, mapContents, setContents } from './captured'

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

  it('does not find a member that no prototype of the object has', () => {
    /**
     * Having a prototype is not enough.
     *
     * The prototype here is a plain object with another member, so the one asked for is found nowhere.
     */
    expect(inheritedMemberOf(Object.create({ other: 1 }), 'meta')).toBe(false)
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

describe('mapContents and setContents', () => {
  it('list each key with its value, and each entry, in insertion order', () => {
    /**
     * The shape of the result.
     *
     * The keys of a map are listed as well as its values, since either one can hold an object.
     */
    const map = new Map([
      ['a', 1],
      ['b', 2]
    ])

    expect(mapContents(map)).toEqual(['a', 1, 'b', 2])
    expect(setContents(new Set(['c', 'd']))).toEqual(['c', 'd'])
  })

  it('do not consult a forEach replaced after the module loaded', () => {
    /**
     * Captured iteration.
     *
     * A replacement on the prototype that visits nothing does not hide an entry.
     */
    const map = new Map([['a', 1]])
    const set = new Set(['b'])
    const forMap = jest.spyOn(Map.prototype, 'forEach').mockImplementation(() => undefined)
    const forSet = jest.spyOn(Set.prototype, 'forEach').mockImplementation(() => undefined)

    const read = [mapContents(map), setContents(set)]
    forMap.mockRestore()
    forSet.mockRestore()

    expect(read).toEqual([['a', 1], ['b']])
  })
})
