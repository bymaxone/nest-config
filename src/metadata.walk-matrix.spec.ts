/**
 * Unit tests for the metadata walk over Zod constructors and object methods that hold a schema.
 *
 * Layer: unit.
 * Goal: prove that, for each listed slot, a secret is either honoured on the leaf or
 * refused with the path and key, that the same schema without metadata is walked without running its
 * refinement or default factory, and that large legitimate schemas still boot.
 * Mocks: none.
 */

import { z } from 'zod'
import type { $ZodCheck } from 'zod/v4/core'

import { createValidatedConfig } from './config.providers'
import { defineEnv } from './define-env'
import { BymaxConfigValidationError, ConfigErrorCode } from './errors'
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

/** A check whose definition is exactly the object given, so its accessors are not read to build it. */
function checkDefinedBy(def: { readonly check: 'custom' }): $ZodCheck<string> {
  return { _zod: { def, check: () => undefined, onattach: [] } }
}

type Slot = (inner: z.ZodType) => z.ZodType

/** Slots whose schema is the leaf itself or what it wraps: the key belongs to the leaf. */
const WRAPPED: ReadonlyArray<readonly [string, Slot]> = [
  ['optional', (inner) => inner.optional()],
  ['nullable', (inner) => inner.nullable()],
  ['default', (inner) => inner.default(undefined as never)],
  ['prefault', (inner) => inner.prefault(undefined as never)],
  ['catch', (inner) => inner.catch(undefined as never)],
  ['readonly', (inner) => inner.readonly()],
  ['nonoptional', (inner) => inner.nonoptional()],
  ['promise', (inner) => z.promise(inner)],
  ['success', (inner) => z.success(inner)],
  ['pipe input', (inner) => inner.pipe(z.any())],
  ['pipe output', (inner) => z.any().pipe(inner)],
  ['transform', (inner) => inner.transform((value) => value)],
  ['preprocess', (inner) => z.preprocess((value) => value, inner)],
  [
    'codec input',
    (inner) => z.codec(inner, z.any(), { decode: (value) => value, encode: (value) => value })
  ],
  [
    'codec output',
    (inner) => z.codec(z.any(), inner, { decode: (value) => value, encode: (value) => value })
  ]
]

/** Slots that hold the schema beside others or inside a container: the key cannot be assigned to a leaf. */
const SCATTERED: ReadonlyArray<readonly [string, Slot]> = [
  ['union', (inner) => z.union([inner, z.string()])],
  [
    'discriminated union',
    (inner) =>
      z.discriminatedUnion('k', [
        z.object({ k: z.literal('a'), token: inner }),
        z.object({ k: z.literal('b') })
      ])
  ],
  ['intersection', (inner) => z.intersection(inner, z.string())],
  ['array', (inner) => z.array(inner)],
  ['record', (inner) => z.record(z.string(), inner)],
  ['tuple', (inner) => z.tuple([inner])],
  ['tuple rest', (inner) => z.tuple([z.string()], inner)],
  ['record key', (inner) => z.record(inner as z.ZodString, z.string())],
  ['map key', (inner) => z.map(inner, z.string())],
  ['map value', (inner) => z.map(z.string(), inner)],
  ['set', (inner) => z.set(inner)],
  ['template literal', (inner) => z.templateLiteral([inner as z.ZodString, '-x'])],
  ['lazy', (inner) => z.lazy(() => inner)],
  ['function', (inner) => z.function({ input: [inner], output: z.string() })],
  ['object shape', (inner) => z.object({ token: inner })],
  ['object catchall', (inner) => z.object({}).catchall(inner)],
  ['pick', (inner) => z.object({ token: inner, other: z.string() }).pick({ token: true })],
  ['omit', (inner) => z.object({ token: inner, other: z.string() }).omit({ other: true })],
  ['extend', (inner) => z.object({}).extend({ token: inner })],
  ['partial', (inner) => z.object({ token: inner }).partial()],
  ['merge shape', (inner) => z.object({}).merge(z.object({ token: inner }))],
  ['merge catchall', (inner) => z.object({}).merge(z.object({}).catchall(inner))],
  ['object describe', (inner) => z.object({ token: inner }).describe('described')],
  ['object optional', (inner) => z.object({ token: inner }).optional()],
  ['catchall then extend', (inner) => z.object({}).catchall(inner).extend({ x: z.string() })],
  ['catchall then optional', (inner) => z.object({}).catchall(inner).optional()]
]

describe('a secret in each listed schema slot', () => {
  it.each(WRAPPED)('honours a secret held by the %s wrapper on the leaf', (_label, slot) => {
    /**
     * Wrapped sides.
     *
     * A wrapper holds the very schema it wraps, so the key belongs to the leaf and is read.
     */
    const leaf = slot(z.string().meta({ secret: true }))

    expect(readLeafMetadata(leaf).secret).toBe(true)
    expect(bootError(defineEnv({ db: z.object({ pass: leaf }) }), {})?.issues).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ message: expect.stringContaining('meta({') })
      ])
    )
  })

  it.each(SCATTERED)(
    'refuses a secret held by a %s, naming the path and the key',
    (_label, slot) => {
      /**
       * Unattributable slots.
       *
       * Where the schema sits beside others or inside a container, the key cannot be assigned to one
       * leaf, so the boot refuses it with the path and the key and never a value.
       */
      const schema = defineEnv({ db: z.object({ pass: slot(z.string().meta({ secret: true })) }) })

      const issue = bootError(schema, { DB_PASS: SENTINEL })?.issues.find(
        (candidate) => candidate.path === 'db.pass'
      )

      expect(issue?.code).toBe(ConfigErrorCode.INVALID)
      expect(issue?.message).toContain('meta({ secret })')
      expect(issue?.message).not.toContain(SENTINEL)
    }
  )

  it.each([...WRAPPED, ...SCATTERED])(
    'walks a %s without running the refinement or the default factory',
    (_label, slot) => {
      /**
       * Counted callbacks.
       *
       * The walk of a schema that carries a default factory and a refinement runs neither; building
       * the schema, and the lazy row's own callback, are not counted.
       */
      let calls = 0
      const inner = z.string().refine(
        () => {
          calls += 1
          return true
        },
        {
          get message() {
            calls += 1
            return 'refused'
          }
        }
      )
      const leaf = slot(inner).default(() => {
        calls += 1
        return undefined as never
      })
      calls = 0

      readLeafMetadata(leaf)

      expect(calls).toBe(0)
    }
  )
})

describe('what the walk reads of author-supplied code', () => {
  it('does not invoke an accessor named meta or _zod on a value a check holds', () => {
    /**
     * Data properties only.
     *
     * A check's parameters are the author's objects; deciding whether one is a schema reads its
     * `meta` and `_zod` as data, so a getter of either name never runs.
     */
    let reads = 0
    const params = {}
    for (const name of ['meta', '_zod']) {
      Object.defineProperty(params, name, {
        enumerable: true,
        get() {
          reads += 1
          throw new Error('accessor must not run')
        }
      })
    }
    const def = { check: 'custom', params } as const

    const schema = defineEnv({ db: z.object({ pass: z.string().check(checkDefinedBy(def)) }) })

    expect(bootError(schema, { DB_PASS: 'x' })).toBeUndefined()
    expect(reads).toBe(0)
  })

  it.each([
    ['the key of a Map', (held: unknown) => new Map([[held, 'x']])],
    ['the value of a Map', (held: unknown) => new Map([['x', held]])],
    ['an entry of a Set', (held: unknown) => new Set([held])],
    ['a Set inside a Map', (held: unknown) => new Map([['x', new Set([held])]])]
  ])('refuses a secret schema held as %s among a check parameters', (_label, holding) => {
    /**
     * Collection entries.
     *
     * A `Map` or a `Set` keeps its entries outside its own properties. A secret schema among them
     * cannot be assigned to a leaf, so the boot refuses it as it does one under any other key.
     */
    const params = holding(z.string().meta({ secret: true }))
    const leaf = z.string().refine(() => true, { params: { params } })
    const schema = defineEnv({ db: z.object({ pass: leaf }) })

    const issue = bootError(schema, { DB_PASS: SENTINEL })?.issues.find(
      (candidate) => candidate.path === 'db.pass'
    )

    expect(issue?.message).toContain('meta({ secret })')
    expect(issue?.message).not.toContain(SENTINEL)
  })

  it('turns a lazy schema whose getter throws into a refusal that names the path', () => {
    /**
     * A throwing lazy getter.
     *
     * A lazy schema is built when the walk reads it; a throw is a boot issue at the leaf with the
     * message withheld, never a raw error.
     */
    const lazy = z.lazy(() => {
      throw new Error(SENTINEL)
    })
    const schema = defineEnv({ db: z.object({ pass: lazy }) })

    const issue = bootError(schema, { DB_PASS: 'x' })?.issues.find(
      (candidate) => candidate.path === 'db.pass'
    )

    expect(issue?.code).toBe(ConfigErrorCode.INVALID)
    expect(issue?.message).toContain('lazy schema threw')
    expect(issue?.message).not.toContain(SENTINEL)
  })
})

describe('an error that is not a refusal of the walk', () => {
  it('leaves a throwing shape accessor to the boot, which withholds its message', () => {
    /**
     * Only the walk's own refusals become issues.
     *
     * A definition accessor that throws its own error is the host's failure, so it is not
     * rewritten into a metadata issue at the leaf; the boot reports it as a read of the schema that threw,
     * without its message.
     */
    const object = z.object({})
    Object.defineProperty(object._zod.def, 'shape', {
      configurable: true,
      get() {
        throw new RangeError(SENTINEL)
      }
    })
    const schema = defineEnv({ db: z.object({ pass: object }) })

    const error = bootError(schema, {})

    expect(error?.issues[0]?.message).toContain('reading the schema threw RangeError')
    expect(error?.issues[0]?.message).not.toContain(SENTINEL)
  })
})

describe('schemas that are large but legitimate', () => {
  it('boots a union of five thousand literals', () => {
    /**
     * Wide union.
     *
     * Five thousand options is large and ordinary for a generated list of codes.
     */
    const options = Array.from({ length: 5000 }, (_, index) => z.literal(`v${index}`))
    const schema = defineEnv({
      db: z.object({ mode: z.union(options as [z.ZodLiteral<string>, z.ZodLiteral<string>]) })
    })

    expect(bootError(schema, { DB_MODE: 'v7' })).toBeUndefined()
  })

  it('boots an object leaf of eight hundred checked fields', () => {
    /**
     * Wide object.
     *
     * Each field holds its own node, its checks and its definition objects.
     */
    const shape = Object.fromEntries(
      Array.from({ length: 800 }, (_, index) => [`f${index}`, z.string().min(1).max(50)])
    )
    const schema = defineEnv({
      db: z.object({ blob: z.preprocess((text) => JSON.parse(String(text)), z.object(shape)) })
    })

    const blob = JSON.stringify(Object.fromEntries(Object.keys(shape).map((name) => [name, 'x'])))

    expect(bootError(schema, { DB_BLOB: blob })).toBeUndefined()
  })

  it('boots containers nested seventy deep inside a check definition', () => {
    /**
     * Deep container.
     *
     * Seventy levels is past the wrapper depth and well inside the container depth.
     */
    let nested: object = {}
    for (let level = 0; level < 70; level += 1) nested = { nested }
    const def = { check: 'custom', nested } as const
    const schema = defineEnv({ db: z.object({ pass: z.string().check(checkDefinedBy(def)) }) })

    expect(bootError(schema, { DB_PASS: 'x' })).toBeUndefined()
  })
})
