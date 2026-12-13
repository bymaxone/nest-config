/**
 * Unit tests for the edges of the metadata walk: its depth limit, a schema that refers to itself, the
 * definition keys it skips or reads through, and the wording of the refusals it reports.
 *
 * Layer: unit.
 * Goal: prove that a chain of exactly the limit is read and one more is refused, that a cycle ends,
 * that `_zod.innerType` is read on a lazy node only, that a prefault is never read, that a shape getter is read,
 * that a lookalike of a node is not one, and that each refusal of a wrong-typed key names the kind of
 * the value it found.
 * Mocks: none.
 */

import { z } from 'zod'

import { createValidatedConfig } from './config.providers'
import { defineEnv } from './define-env'
import { BymaxConfigValidationError } from './errors'
import { readLeafMetadata } from './metadata'

const SENTINEL = 'sentinel-value-must-never-print-0123456789'

/** Boot a schema against a source and return the thrown validation error, or undefined. */
function bootError(schema: ReturnType<typeof defineEnv>, source: Record<string, string>) {
  try {
    createValidatedConfig({ schema, source })
    return undefined
  } catch (error) {
    if (error instanceof BymaxConfigValidationError) return error
    throw error
  }
}

/** The message the boot reports at a path, or undefined when the boot reports nothing there. */
function messageAt(error: BymaxConfigValidationError | undefined, path: string) {
  return error?.issues.find((candidate) => candidate.path === path)?.message
}

/** A string schema wrapped in `layers` optional wrappers, so the chain holds `layers + 1` nodes. */
function wrappedIn(layers: number): z.ZodType {
  let schema: z.ZodType = z.string().meta({ secret: true })
  for (let index = 0; index < layers; index += 1) schema = schema.optional()
  return schema
}

describe('the wrapper depth of a leaf', () => {
  it('reads a chain of sixty-four nodes', () => {
    /**
     * The limit itself.
     *
     * The leaf and sixty-three wrappers are sixty-four nodes, which is allowed.
     */
    expect(readLeafMetadata(wrappedIn(63)).secret).toBe(true)
  })

  it('refuses a chain of sixty-five nodes', () => {
    /**
     * One past the limit.
     *
     * The depth counts only the nodes the leaf wraps, so the refusal names wrappers.
     */
    expect(() => readLeafMetadata(wrappedIn(64))).toThrow('wrappers deeper than 64')
  })

  it('counts the longer side of a pipe when the shorter one is read after it', () => {
    /**
     * The height of a vertex is its tallest child.
     *
     * The input side holds sixty-four nodes, which alone is allowed, and the output side one. Only the
     * pipe itself is past the limit, so its height has to keep the taller of the two.
     */
    const leaf = z.pipe(wrappedIn(63), z.string())

    expect(() => readLeafMetadata(leaf)).toThrow('wrappers deeper than 64')
  })
})

describe('a schema that refers to itself', () => {
  it('ends with an empty record when a lazy schema returns itself', () => {
    /**
     * Cycle through a node.
     *
     * A lazy schema that returns itself holds no object the walk could mark, so only the visited set of
     * nodes ends it; without that set the walk would run until the container limit refused the leaf.
     */
    const loop: z.ZodType = z.lazy(() => loop)

    expect(readLeafMetadata(loop)).toEqual({})
  })

  it('ends with an empty record when an object schema holds itself through a getter', () => {
    /**
     * Cycle through an object.
     *
     * A recursive object schema reaches itself through the array its getter returns, and ends without
     * a refusal.
     */
    const tree: z.ZodObject = z.object({
      name: z.string(),
      get children() {
        return z.array(tree)
      }
    })

    expect(readLeafMetadata(tree)).toEqual({})
  })
})

describe('a schema shared between the leaf and what it holds', () => {
  const shared = z.string().meta({ secret: true })
  const cases: ReadonlyArray<readonly [string, () => z.ZodType]> = [
    ['as the input of a pipe and a union branch', () => shared.pipe(z.union([shared, z.string()]))],
    ['as a union branch and the output of a pipe', () => z.union([shared, z.string()]).pipe(shared)]
  ]

  it.each(cases)('refuses the key held by a union, %s', (_name, make) => {
    /**
     * Order independence.
     *
     * One schema object reached both as part of the leaf and inside a union is judged in both roles, so
     * the refusal does not depend on which side the walk meets first.
     */
    const error = bootError(defineEnv({ db: z.object({ pass: make() }) }), { DB_PASS: SENTINEL })

    expect(messageAt(error, 'db.pass')).toContain('meta({ secret })')
    expect(JSON.stringify(error?.issues)).not.toContain(SENTINEL)
  })
})

/** A schema nested `layers` optional wrappers deep over `inner`. */
function optionalOver(inner: z.ZodType, layers: number): z.ZodType {
  let schema = inner
  for (let index = 0; index < layers; index += 1) schema = schema.optional()
  return schema
}

/** A schema nested `layers` arrays deep over `inner`. */
function arraysOver(inner: z.ZodType, layers: number): z.ZodType {
  let schema = inner
  for (let index = 0; index < layers; index += 1) schema = z.array(schema)
  return schema
}

describe('a schema reached by a shallow route and a deep one', () => {
  const short = optionalOver(z.string(), 30)
  const long = optionalOver(short, 40)
  const shortArrays = arraysOver(z.string(), 130)
  const longArrays = arraysOver(shortArrays, 130)

  it.each([
    ['the shallow route first', () => short.pipe(long)],
    ['the deep route first', () => long.pipe(short)]
  ])('refuses a wrapper chain over the limit, %s', (_name, make) => {
    /**
     * Order independence of the wrapper limit.
     *
     * The same seventy layers are met through either side of a pipe; the limit refuses them whichever
     * side the walk takes first, because each node's height is kept and counted on every route to it.
     */
    expect(() => readLeafMetadata(make())).toThrow('wrappers deeper than 64')
  })

  it.each([
    ['the shallow route first', () => z.union([shortArrays, longArrays])],
    ['the deep route first', () => z.union([longArrays, shortArrays])]
  ])('refuses a container chain over the limit, %s', (_name, make) => {
    /**
     * Order independence of the container limit.
     *
     * Two hundred and sixty nested containers are met through either member of a union.
     */
    expect(() => readLeafMetadata(make())).toThrow('containers deeper than 256')
  })

  it('keeps the taller child of a shared object when a shorter one is read after it', () => {
    /**
     * The height of a vertex is its tallest child.
     *
     * The shared object holds a long chain and then a short one. It is first read near the top, within
     * the limit, and then reached at the end of another long chain, where only its kept height can say
     * that the whole route is past the limit.
     */
    const nest = (inner: object, levels: number): object =>
      levels === 0 ? inner : nest({ inner }, levels - 1)
    const shared = { tall: nest({}, 150), short: {} }
    const leaf = z
      .string()
      .refine(() => true, { params: { first: shared, second: nest(shared, 150) } })

    expect(() => readLeafMetadata(leaf)).toThrow('containers deeper than 256')
  })
})

describe('a schema shared along many routes of equal depth', () => {
  it('is not walked once per route', () => {
    /**
     * Cost of a shared node.
     *
     * Twenty-five levels of a union that lists the next level twice have two to the power of
     * twenty-five routes of one depth; walking each would exceed the scan budget and refuse the leaf.
     */
    let level: z.ZodType = z.string()
    for (let index = 0; index < 25; index += 1) level = z.union([level, level])

    expect(readLeafMetadata(level)).toEqual({})
  })

  it('is not walked route by route when routes of every depth reach it', () => {
    /**
     * Cost of routes of many depths.
     *
     * Each level lists the next one bare and inside an array, so routes of every depth reach the
     * bottom; each level is entered once and its height reused, so routes are never walked one by one.
     */
    let level: z.ZodType = z.string()
    for (let index = 0; index < 20; index += 1) level = z.union([level, z.array(level)])

    expect(readLeafMetadata(level)).toEqual({})
  })

  it('ends a cycle that a short route and a longer one both reach', () => {
    /**
     * A cycle met from two routes.
     *
     * The self-returning schema is reached directly and again three containers deeper; the walk is inside
     * it when it returns to itself, and has left it when the array route arrives, so neither arrival
     * walks it again.
     */
    const loop: z.ZodType = z.lazy(() => loop)

    expect(readLeafMetadata(z.union([loop, arraysOver(loop, 3)]))).toEqual({})
  })
})

describe('a plain object or node shared by routes of different depth', () => {
  /** A value nested `layers` plain arrays deep, with a secret leaf at the bottom. */
  function nestedArrays(layers: number): unknown[] {
    let held: unknown[] = [z.string().meta({ secret: true })]
    for (let index = 0; index < layers; index += 1) held = [held]
    return held
  }

  it.each([
    ['the own route first', (a: z.ZodType, b: z.ZodType) => z.pipe(a, b)],
    ['the held route first', (a: z.ZodType, b: z.ZodType) => z.pipe(b, a)]
  ])('refuses a shape whose longest route is over the limit, %s', (_name, join) => {
    /**
     * Order independence through the plain objects of a shared shape.
     *
     * The shared object schema is the leaf's own chain on one side and only held on the other; its
     * shape holds a chain of 241 nodes, so the longest route is over 256 whichever side is met first.
     */
    const shared = z.object({ inner: arraysOver(z.string(), 240) })
    const own = optionalOver(shared, 30)
    const held = z.object({ shared })

    expect(() => readLeafMetadata(join(own, held))).toThrow('containers deeper than 256')
  })

  it.each([
    ['the shallow holder first', (x: z.ZodType, y: z.ZodType) => z.object({ x, y })],
    ['the deep holder first', (x: z.ZodType, y: z.ZodType) => z.object({ y, x })]
  ])('refuses a plain object shared by two nodes at different depths, %s', (_name, make) => {
    /**
     * Order independence of a plain object held by two nodes.
     *
     * One node holds 201 nested arrays; the other holds the same arrays under 100 more. The longest
     * route is over 256 whichever node the walk takes first, because the height of the shared arrays
     * is read once and added to each holder.
     */
    const shared = nestedArrays(200)
    let deeper: unknown = shared
    for (let index = 0; index < 100; index += 1) deeper = [deeper]
    const shallowHolder = z.string()
    Reflect.set(shallowHolder._zod.def, 'extra', shared)
    const deepHolder = z.string()
    Reflect.set(deepHolder._zod.def, 'extra', deeper)

    expect(() => readLeafMetadata(make(shallowHolder, deepHolder))).toThrow(
      'containers deeper than 256'
    )
  })

  it.each([
    ['the shortest route first', (index: number) => index],
    ['the longest route first', (index: number) => 199 - index]
  ])('reads a node held by two hundred routes of different length, %s', (_name, order) => {
    /**
     * Order independence of the budget.
     *
     * A thousand-field object is reached by routes of every length from 0 to 199. The budget counts the
     * object once, not once per route, so the schema is read whichever route is met first.
     */
    const fields: Record<string, z.ZodType> = {}
    for (let index = 0; index < 1000; index += 1) fields[`k${index}`] = z.string()
    const shared = z.object(fields)
    const routes: Record<string, z.ZodType> = {}
    for (let index = 0; index < 200; index += 1) {
      routes[`r${order(index)}`] = arraysOver(shared, order(index))
    }

    expect(readLeafMetadata(z.object(routes))).toEqual({})
  })
})

describe('a cycle at the container limit', () => {
  const loop: z.ZodType = z.lazy(() => loop)

  it('adds no height when it returns to a node the walk is inside', () => {
    /**
     * A back edge adds nothing.
     *
     * Two hundred and fifty-five arrays over a self-returning schema are 256 vertices on the longest
     * route; counting the return to the schema as one more would refuse them.
     */
    expect(readLeafMetadata(arraysOver(loop, 255))).toEqual({})
  })

  it('refuses one more container over it', () => {
    /** The same chain with one more array is 257 vertices, and is refused. */
    expect(() => readLeafMetadata(arraysOver(loop, 256))).toThrow('containers deeper than 256')
  })
})

describe('a cyclic schema, where the container limit is approximate', () => {
  /** A leaf whose held routes reach a cycle through a short route and a long one, in the given order. */
  function cyclicLeaf(yFirst: boolean): z.ZodType {
    const leaf = z.string().meta({ secret: true })
    const root = z.string()
    const cycle = z.string()
    const tail = arraysOver(z.string(), 240)
    Reflect.set(root._zod.def, 'extra', [cycle, tail])
    Reflect.set(cycle._zod.def, 'extra', [root])
    const routeY = arraysOver(cycle, 240)
    Reflect.set(leaf._zod.def, 'extra', yFirst ? [routeY, root] : [root, routeY])
    return leaf
  }

  it('ends in either order and never loses the leaf secret marker', () => {
    /**
     * Termination and the secret marker, not the depth verdict.
     *
     * The depth verdict of a cycle can differ with the order its keys are met; what must hold in
     * both orders is that the walk ends, and that it either reads the leaf's own secret marker or
     * refuses with the depth error. It never returns a leaf without the marker.
     */
    for (const yFirst of [true, false]) {
      let outcome: unknown
      try {
        outcome = readLeafMetadata(cyclicLeaf(yFirst))
      } catch (error) {
        outcome = String((error as Error).message)
      }
      if (typeof outcome === 'string') expect(outcome).toContain('containers deeper than 256')
      else expect(outcome).toMatchObject({ secret: true })
    }
  })
})

describe('what the walk reads of a definition', () => {
  it('does not read `_zod.innerType` of a node that is not lazy', () => {
    /**
     * Lazy only.
     *
     * A wrapper whose `_zod.innerType` is an accessor that throws is not lazy, so it is never run.
     */
    const wrapper = z.string().optional()
    Object.defineProperty(wrapper._zod, 'innerType', {
      configurable: true,
      get() {
        throw new RangeError(SENTINEL)
      }
    })

    expect(readLeafMetadata(wrapper)).toEqual({})
  })

  it('never runs a prefault factory', () => {
    /**
     * Values are not structure.
     *
     * Zod keeps a prefault as an accessor that calls the author's factory; the walk skips the key.
     */
    let calls = 0
    const leaf = z
      .string()
      .meta({ secret: true })
      .prefault(() => {
        calls += 1
        return 'fallback'
      })

    expect(readLeafMetadata(leaf)).toEqual({ secret: true })
    expect(calls).toBe(0)
  })

  it('reads a field that a shape defines with a getter', () => {
    /**
     * Shape read through.
     *
     * Zod copies the fields of a shape it builds, but a definition written by hand can hold a shape
     * whose fields are getters, as the recursive form is written; the walk reads them as the host does
     * and finds the secret one holds.
     */
    const object = z.object({})
    Object.defineProperty(object._zod.def, 'shape', {
      configurable: true,
      value: {
        get token() {
          return z.string().meta({ secret: true })
        }
      }
    })
    const schema = defineEnv({ db: z.object({ pass: object }) })

    expect(messageAt(bootError(schema, { DB_PASS: SENTINEL }), 'db.pass')).toContain(
      'meta({ secret })'
    )
  })

  it('does not take a lookalike for a node, and never calls its meta', () => {
    /**
     * A node needs the `_zod` of a schema.
     *
     * An object that has `meta` on its prototype but no `_zod` is not a schema node, so the walk neither
     * calls it nor fails on it when a check holds it.
     */
    let calls = 0
    class Lookalike {
      meta(): undefined {
        calls += 1
        return undefined
      }
    }
    const leaf = z
      .string()
      .meta({ secret: true })
      .refine(() => true, { params: { held: new Lookalike() } })

    expect(readLeafMetadata(leaf)).toEqual({ secret: true })
    expect(calls).toBe(0)
  })
})

describe('an accessor on an object that no shape holds', () => {
  /** A plain object whose one property is an accessor that counts its reads. */
  function counted() {
    const reads = { count: 0 }
    const held = {
      get value() {
        reads.count += 1
        return 'read'
      }
    }
    return { held, reads }
  }

  it.each([
    ['a Map value', (held: object) => new Map([['key', held]])],
    ['a Set entry', (held: object) => new Set([held])]
  ])('is not run when the object is %s', (_label, wrap) => {
    /**
     * Data properties only.
     *
     * An entry of a collection is read like any plain object, so none of its accessors runs.
     */
    const { held, reads } = counted()
    const leaf = z.string().refine(() => true, { params: { values: wrap(held) } })

    readLeafMetadata(leaf)

    expect(reads.count).toBe(0)
  })

  it('is not run when a lazy getter returns the object', () => {
    /**
     * Data properties only.
     *
     * A lazy getter that returns something other than a schema leads to a plain object, which is not one
     * of the keys the host reads through.
     */
    const { held, reads } = counted()
    const leaf = z.lazy(() => held as never)

    readLeafMetadata(leaf)

    expect(reads.count).toBe(0)
  })
})

describe('plain objects that carry the names of a schema node', () => {
  it.each([
    ['a text under meta and an empty _zod', { meta: 'display', _zod: {} }],
    ['a meta function and an empty _zod', { meta: () => 'text', _zod: {} }],
    ['a null _zod', { meta: 'display', _zod: null }],
    ['a definition under _zod', { meta: 'display', _zod: { def: { type: 'string' } } }],
    ['traits that are not a Set', { meta: 'display', _zod: { traits: ['$ZodType'] } }],
    ['the traits of no schema', { meta: 'display', _zod: { traits: new Set(['other']) } }]
  ])('boots with check parameters that hold %s', (_label, held) => {
    /**
     * Ordinary data.
     *
     * A check's parameters are the author's objects, and the names `meta` and `_zod` do not make one a
     * schema: only the `$ZodType` trait that Zod records on a schema does.
     */
    const leaf = z.string().refine(() => true, { params: { held } })
    const schema = defineEnv({ db: z.object({ pass: leaf }) })

    expect(bootError(schema, { DB_PASS: 'x' })).toBeUndefined()
  })
})

describe('the wording of a refused key', () => {
  it.each([
    ['null', null, 'null'],
    ['a string', 'yes', 'a string'],
    ['a number', 1, 'a number'],
    ['a boolean', false, 'a boolean'],
    ['an object', {}, 'an object']
  ])('names %s on a leaf secret', (_label, secret, found) => {
    /**
     * Kind, never content.
     *
     * The message says what kind of value was found, with its article, and never the value.
     */
    const schema = defineEnv({ db: z.object({ pass: z.string().meta({ secret }) }) })

    expect(messageAt(bootError(schema, { DB_PASS: SENTINEL }), 'db.pass')).toBe(
      `meta({ secret }) must be true or absent, found ${found}`
    )
  })

  it.each([
    ['null', null, 'null'],
    ['a string', 'full', 'a string'],
    ['a number', 3, 'a number'],
    ['an object', {}, 'an object']
  ])('names %s on a leaf exposure', (_label, exposure, found) => {
    /**
     * Leaf exposure wording.
     *
     * The same kinds are reported for an exposure, with the three accepted words listed.
     */
    const schema = defineEnv({ db: z.object({ host: z.string().meta({ exposure }) }) })

    expect(messageAt(bootError(schema, { DB_HOST: SENTINEL }), 'db.host')).toBe(
      `meta({ exposure }) must be 'plain', 'url' or 'masked', found ${found}`
    )
  })

  it.each([
    ['secret', { secret: 'yes' }, 'meta({ secret }) must be true or absent, found a string'],
    ['exposure', { exposure: null }, "meta({ exposure }) must be 'plain' or 'masked', found null"]
  ])('names the kind on a namespace %s', (_label, meta, message) => {
    /**
     * Namespace wording.
     *
     * A namespace is refused with the same kind wording, at the namespace path.
     */
    const schema = defineEnv({ db: z.object({ host: z.string() }).meta(meta) })

    expect(messageAt(bootError(schema, { DB_HOST: SENTINEL }), 'db')).toBe(message)
  })

  it('boots a namespace that declares a plain or masked exposure without a secret', () => {
    /**
     * The pair needs both halves.
     *
     * A plain exposure is a contradiction only beside `secret: true`.
     */
    const plain = defineEnv({ db: z.object({ host: z.string() }).meta({ exposure: 'plain' }) })
    const masked = defineEnv({ db: z.object({ host: z.string() }).meta({ exposure: 'masked' }) })

    expect(bootError(plain, { DB_HOST: 'a' })).toBeUndefined()
    expect(bootError(masked, { DB_HOST: 'a' })).toBeUndefined()
  })
})
