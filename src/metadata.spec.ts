/**
 * Unit tests for the leaf and namespace metadata the description surface reads.
 *
 * Layer: unit.
 * Goal: prove that `secret`, `exposure`, `description`, `title` and `group` are read through
 * wrapper schemas like `meta({ env })`, that an unusable `secret` or `exposure` and a
 * contradictory pair are refused at boot with a value-free issue, that an unusable display key is
 * ignored rather than refused, and that a schema which declares none of these keys boots.
 * Mocks: none.
 */

import { z } from 'zod'
import { _property } from 'zod/v4/core'
import type { $ZodCheck } from 'zod/v4/core'

import { createValidatedConfig } from './config.providers'
import { defineEnv } from './define-env'
import { BymaxConfigValidationError, ConfigErrorCode } from './errors'
import { readLeafMetadata, readNamespaceMetadata } from './metadata'
import { resolveSourceNames, snapshotSchema } from './source-mapping'

/**
 * A value of the wrong type for a string-typed key, as a JavaScript caller could pass it.
 * The JSON round trip yields it untyped, so the fixture compiles without an assertion.
 */
function wrongType(value: number | boolean | null): string {
  return JSON.parse(JSON.stringify(value))
}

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

/** The issue a boot error reports at a path; the case fails when there is none. */
function issueOf(
  error: BymaxConfigValidationError | undefined,
  path: string
): { message: string; code: string; variable: string } {
  const issue = error?.issues.find((candidate) => candidate.path === path)
  if (issue === undefined) throw new Error(`no issue at ${path}`)
  return issue
}

describe('readLeafMetadata', () => {
  it('reads secret, exposure and description from a bare leaf', () => {
    /**
     * Baseline read.
     *
     * All three keys sit on the leaf itself; each is returned as declared.
     */
    const leaf = z.string().meta({ secret: true, description: 'signing key' })
    const plain = z.string().meta({ exposure: 'plain' })

    expect(readLeafMetadata(leaf)).toEqual({ secret: true, description: 'signing key' })
    expect(readLeafMetadata(plain)).toEqual({ exposure: 'plain' })
  })

  it('reads through wrappers, the outermost usable value winning', () => {
    /**
     * Wrapper walk.
     *
     * `.default`, `.optional` and `.pipe` build a node around the one that carries the meta, so
     * the keys are found by walking inward; where two layers declare the same key, the outer one wins.
     */
    const inner = z.string().meta({ exposure: 'masked', description: 'inner' })
    const wrapped = inner.default('x').optional().meta({ exposure: 'plain' })
    const piped = z.string().meta({ secret: true }).pipe(z.string())

    expect(readLeafMetadata(wrapped)).toEqual({ exposure: 'plain', description: 'inner' })
    expect(readLeafMetadata(piped)).toEqual({ secret: true })
  })

  it('returns an empty record for a leaf with no metadata', () => {
    /**
     * Nothing declared.
     *
     * A schema that declares none of the keys answers with no member at all.
     */
    expect(readLeafMetadata(z.string())).toEqual({})
  })

  it('reads z.describe as the description key', () => {
    /**
     * Both spellings.
     *
     * Zod 4 stores `.describe('…')` under the same `description` key as `meta`.
     */
    expect(readLeafMetadata(z.string().describe('where it lives'))).toEqual({
      description: 'where it lives'
    })
  })

  it('ignores an empty or non-string description and keeps looking inward', () => {
    /**
     * Lenient display key.
     *
     * An empty description is legal Zod and carries no text, so it is skipped and an inner usable
     * one is still found; a non-string is skipped the same way.
     */
    const emptyOuter = z.string().meta({ description: 'inner text' }).optional().describe('')
    const notString = z.string().meta({ description: wrongType(12) })

    expect(readLeafMetadata(emptyOuter)).toEqual({ description: 'inner text' })
    expect(readLeafMetadata(notString)).toEqual({})
  })

  it('reads nothing from a planted prototype property', () => {
    /**
     * Own-property rule.
     *
     * A name planted on `Object.prototype` is not metadata the schema author wrote.
     */
    Object.defineProperty(Object.prototype, 'secret', { value: true, configurable: true })
    try {
      expect(readLeafMetadata(z.string().meta({ description: 'x' }))).toEqual({ description: 'x' })
    } finally {
      Reflect.deleteProperty(Object.prototype, 'secret')
    }
  })
})

describe('readNamespaceMetadata', () => {
  it('reads exposure, title, description and group', () => {
    /**
     * Namespace keys.
     *
     * The namespace's own metadata, read once through the snapshot view the resolvers use.
     */
    const schema = defineEnv({
      server: z
        .object({ port: z.string() })
        .meta({ exposure: 'plain', title: 'Server', description: 'HTTP', group: 'http' })
    })

    expect(readNamespaceMetadata(snapshotSchema(schema).shape.server!)).toEqual({
      exposure: 'plain',
      title: 'Server',
      description: 'HTTP',
      group: 'http'
    })
  })

  it('reads secret: true as marking every leaf of the namespace', () => {
    /**
     * Namespace secret.
     *
     * `secret: true` on a namespace is read like the leaf key, so the description surface can treat
     * every leaf below as secret; any other value is not a usable secret and is not returned.
     */
    const schema = defineEnv({
      server: z.object({ port: z.string() }).meta({ secret: true }),
      db: z.object({ host: z.string() }).meta({ secret: 'yes' })
    })
    const shape = snapshotSchema(schema).shape

    expect(readNamespaceMetadata(shape.server!)).toEqual({ secret: true })
    expect(readNamespaceMetadata(shape.db!)).toEqual({})
  })

  it('ignores an empty or non-string title, description and group', () => {
    /**
     * Lenient display keys on a namespace.
     */
    const schema = defineEnv({
      server: z
        .object({ port: z.string() })
        .meta({ title: '', description: wrongType(3), group: wrongType(false) })
    })

    expect(readNamespaceMetadata(snapshotSchema(schema).shape.server!)).toEqual({})
  })

  it('returns an empty record for a namespace with no metadata', () => {
    /**
     * Nothing declared on the namespace.
     */
    const schema = defineEnv({ server: z.object({ port: z.string() }) })

    expect(readNamespaceMetadata(snapshotSchema(schema).shape.server!)).toEqual({})
  })
})

describe('unusable metadata at boot', () => {
  it.each([
    ['secret: "yes"', { secret: 'yes' }, 'secret'],
    ['secret: false', { secret: false }, 'secret'],
    ['secret: 1', { secret: 1 }, 'secret'],
    ['exposure: "full"', { exposure: 'full' }, 'exposure'],
    ['exposure: true', { exposure: true }, 'exposure'],
    ['secret: null', { secret: null }, 'secret'],
    ['exposure: null', { exposure: null }, 'exposure'],
    ['secret: {}', { secret: {} }, 'secret']
  ])('refuses a leaf with %s, naming the key and never a value', (_label, meta, key) => {
    /**
     * Strict keys on a leaf.
     *
     * `secret` accepts only `true` and `exposure` only the three words, because ignoring a bad value
     * would leave the leaf less protected than its author meant. The issue is the existing
     * BYMAX_CONFIG_INVALID, at the leaf, naming the key and the accepted values.
     */
    const schema = defineEnv({ db: z.object({ pass: z.string().meta(meta) }) })

    const error = bootError(schema, { DB_PASS: SENTINEL })
    const issue = issueOf(error, 'db.pass')

    expect(issue.code).toBe(ConfigErrorCode.INVALID)
    expect(issue.variable).toBe('DB_PASS')
    expect(issue.message).toContain(`meta({ ${key} })`)
    expect(JSON.stringify(error?.issues)).not.toContain(SENTINEL)
  })

  it('refuses an unusable value in a wrapper layer, not only the outer one', () => {
    /**
     * Every layer is read.
     *
     * The outer layer is usable; the inner one is not. The refusal still names the leaf.
     */
    const schema = defineEnv({
      db: z.object({ pass: z.string().meta({ secret: 'yes' }).default('x').meta({ secret: true }) })
    })

    expect(issueOf(bootError(schema, {}), 'db.pass').message).toContain('meta({ secret })')
  })

  it.each([
    ['plain', 'plain'],
    ['url', 'url']
  ])('refuses secret: true together with exposure: %s', (_label, exposure) => {
    /**
     * Contradictory pair.
     *
     * A secret that is also declared readable cannot mean both; the leaf is refused rather than
     * resolved by a precedence the author never saw.
     */
    const schema = defineEnv({
      db: z.object({ pass: z.string().meta({ secret: true, exposure }) })
    })

    const issue = issueOf(bootError(schema, { DB_PASS: SENTINEL }), 'db.pass')

    expect(issue.code).toBe(ConfigErrorCode.INVALID)
    expect(issue.message).toContain('secret')
    expect(issue.message).toContain('exposure')
  })

  it('accepts secret: true with exposure: masked', () => {
    /**
     * The one compatible pair.
     */
    const schema = defineEnv({
      db: z.object({ pass: z.string().meta({ secret: true, exposure: 'masked' }) })
    })

    expect(bootError(schema, { DB_PASS: 'a' })).toBeUndefined()
  })

  it.each([
    ['full', 'full'],
    ['url', 'url'],
    ['number', 3],
    ['null', null]
  ])('refuses a namespace exposure of %s', (_label, exposure) => {
    /**
     * Namespace exposure accepts plain and masked only.
     *
     * A URL is a property of one value, so it is not a namespace default.
     */
    const schema = defineEnv({
      db: z.object({ host: z.string() }).meta({ exposure })
    })

    const issue = issueOf(bootError(schema, { DB_HOST: SENTINEL }), 'db')

    expect(issue.code).toBe(ConfigErrorCode.INVALID)
    expect(issue.message).toContain('meta({ exposure })')
    expect(issue.variable).toBe('DB')
  })

  it.each([
    ['secret: false', { secret: false }, 'secret'],
    ['secret: "yes"', { secret: 'yes' }, 'secret'],
    ['secret: null', { secret: null }, 'secret'],
    ['secret: 1', { secret: 1 }, 'secret']
  ])('refuses a namespace with %s, naming the key and never a value', (_label, meta, key) => {
    /**
     * Strict key on a namespace.
     *
     * A namespace `secret` marks every leaf below, so an unusable value would leave them less protected
     * than the author meant; it is refused at the namespace, as on a leaf.
     */
    const schema = defineEnv({ db: z.object({ host: z.string() }).meta(meta) })

    const issue = issueOf(bootError(schema, { DB_HOST: SENTINEL }), 'db')

    expect(issue.code).toBe(ConfigErrorCode.INVALID)
    expect(issue.variable).toBe('DB')
    expect(issue.message).toContain(`meta({ ${key} })`)
    expect(issue.message).not.toContain(SENTINEL)
  })

  it('refuses a secret namespace that declares a plain exposure', () => {
    /**
     * Contradictory pair on a namespace.
     *
     * Every leaf below is a secret, so the namespace cannot also be described in plain.
     */
    const schema = defineEnv({
      db: z.object({ host: z.string() }).meta({ secret: true, exposure: 'plain' })
    })

    const issue = issueOf(bootError(schema, { DB_HOST: SENTINEL }), 'db')

    expect(issue.code).toBe(ConfigErrorCode.INVALID)
    expect(issue.message).toContain('secret')
    expect(issue.message).toContain('exposure')
  })

  it.each([
    ['secret: true', { secret: true }],
    ['secret: true with exposure: masked', { secret: true, exposure: 'masked' }]
  ])('boots a namespace with %s', (_label, meta) => {
    /**
     * Usable namespace secret.
     */
    const schema = defineEnv({ db: z.object({ host: z.string() }).meta(meta) })

    expect(bootError(schema, { DB_HOST: 'a' })).toBeUndefined()
  })

  it('reports every unusable leaf in one error, beside the source violations', () => {
    /**
     * Aggregation.
     *
     * Two unusable leaves and one missing variable arrive together.
     */
    const schema = defineEnv({
      db: z.object({
        a: z.string().meta({ secret: 'x' }),
        b: z.string().meta({ exposure: 'y' }),
        c: z.string()
      })
    })

    const paths = bootError(schema, { DB_A: '1', DB_B: '2' })?.issues.map((issue) => issue.path)

    expect(paths).toEqual(expect.arrayContaining(['db.a', 'db.b', 'db.c']))
  })
})

describe('a schema that declares no strict key, or only supported ones', () => {
  it.each([
    ['an empty describe', z.string().describe('')],
    ['an empty description in meta', z.string().meta({ description: '' })],
    ['a non-string description', z.string().meta({ description: wrongType(7) })],
    ['a JSON-schema title and examples', z.string().meta({ title: 'T', examples: ['a'] })],
    ['an unrelated key', z.string().meta({ deprecated: true })],
    ['secret: true on a masked leaf', z.string().meta({ secret: true })],
    ['exposure: masked', z.string().meta({ exposure: 'masked' })],
    ['an env override only', z.string().meta({ env: 'X_VALUE' })],
    [
      'secret and exposure written as undefined',
      z.string().meta({ secret: undefined, exposure: undefined })
    ]
  ])('boots with %s', (_label, leaf) => {
    /**
     * Display keys and unrelated metadata never stop a boot.
     *
     * A leaf with an absent strict key, an unrelated key or a supported strict value boots. Only
     * `secret` other than `true`, `exposure` outside the three words and the contradictory pair are
     * refused, and none of them is here.
     */
    const schema = defineEnv({ x: z.object({ value: leaf }) })

    expect(bootError(schema, { X_VALUE: 'a' })).toBeUndefined()
  })

  it('boots a namespace whose title, description and group are empty or not strings', () => {
    /**
     * Lenient namespace display keys.
     */
    const schema = defineEnv({
      x: z
        .object({ value: z.string() })
        .meta({ title: '', description: wrongType(5), group: wrongType(null) })
    })

    expect(bootError(schema, { X_VALUE: 'a' })).toBeUndefined()
  })
})

describe('resolveSourceNames', () => {
  it('answers byte for byte the same with and without the metadata keys', () => {
    /**
     * Metadata is invisible to the resolver.
     *
     * The same shape is declared once bare and once carrying every new key; the bindings it lists are
     * identical, so tooling that reads them sees no change.
     */
    const bare = defineEnv({
      db: z.object({ pass: z.string(), host: z.string().meta({ env: 'DATABASE_HOST' }) })
    })
    const described = defineEnv({
      db: z
        .object({
          pass: z.string().meta({ secret: true, description: 'password' }),
          host: z.string().meta({ env: 'DATABASE_HOST', exposure: 'plain' })
        })
        .meta({ exposure: 'masked', title: 'Database', description: 'Postgres', group: 'data' })
    })

    expect(JSON.stringify(resolveSourceNames(described))).toBe(
      JSON.stringify(resolveSourceNames(bare))
    )
  })
})

/** A check whose definition holds whatever extra fields the case needs, beside its own name. */
function checkHolding(extra: object): $ZodCheck<string> {
  const def = { check: 'custom', ...extra } as const
  return { _zod: { def, check: () => undefined, onattach: [] } }
}

describe('metadata placed where the leaf walk does not follow a single chain', () => {
  const secret = { secret: true }
  const parseJson = (text: unknown): unknown => JSON.parse(String(text))
  /** One fixture per kind of node that holds other schemas, each carrying the metadata under test. */
  const shapes: ReadonlyArray<readonly [string, (meta: Record<string, unknown>) => z.ZodType]> = [
    ['a union', (meta) => z.union([z.string().meta(meta), z.string()])],
    [
      'a discriminated union',
      (meta) =>
        z.discriminatedUnion('k', [
          z.object({ k: z.literal('a'), token: z.string().meta(meta) }),
          z.object({ k: z.literal('b') })
        ])
    ],
    ['an intersection', (meta) => z.intersection(z.string().meta(meta), z.string())],
    ['a lazy schema', (meta) => z.lazy(() => z.string().meta(meta))],
    ['an array element', (meta) => z.array(z.string().meta(meta))],
    ['a record value', (meta) => z.record(z.string(), z.string().meta(meta))],
    ['a map value', (meta) => z.map(z.string(), z.string().meta(meta))],
    ['a set element', (meta) => z.set(z.string().meta(meta))],
    ['a tuple item', (meta) => z.tuple([z.string().meta(meta)])],
    ['an object field', (meta) => z.object({ token: z.string().meta(meta) })],
    [
      'an object field after a parse',
      (meta) => z.preprocess(parseJson, z.object({ token: z.string().meta(meta) }))
    ],
    [
      'an object catchall',
      (meta) => z.preprocess(parseJson, z.object({}).catchall(z.string().meta(meta)))
    ],
    [
      'a schema a check holds',
      (meta) => z.object({ token: z.string() }).check(_property('token', z.string().meta(meta)))
    ],
    [
      'a symbol-keyed object field',
      (meta) => z.object({ [Symbol('token')]: z.string().meta(meta) })
    ],
    [
      'a schema nested two objects deep in a check definition',
      (meta) => z.string().check(checkHolding({ outer: { inner: [z.string().meta(meta)] } }))
    ],
    ['a template literal part', (meta) => z.templateLiteral([z.string().meta(meta), '-x'])]
  ]

  it.each(shapes)(
    'refuses a secret that sits inside %s, naming the path and the key',
    (_label, build) => {
      /**
       * Unattributable metadata.
       *
       * A key found inside a union, intersection, lazy schema, object or container cannot be
       * assigned to one leaf, so honouring or skipping it would both be a guess about what may leave
       * the process; the boot refuses it, with the path and the key and never a value.
       */
      const schema = defineEnv({ db: z.object({ pass: build(secret) }) })

      const issue = issueOf(bootError(schema, { DB_PASS: SENTINEL }), 'db.pass')

      expect(issue.code).toBe(ConfigErrorCode.INVALID)
      expect(issue.variable).toBe('DB_PASS')
      expect(issue.message).toContain('meta({ secret })')
      expect(issue.message).not.toContain(SENTINEL)
    }
  )

  it.each(shapes)('refuses an exposure that sits inside %s', (_label, build) => {
    /**
     * Unattributable exposure.
     *
     * The same refusal holds for `exposure`, whether or not its value is usable.
     */
    const schema = defineEnv({ db: z.object({ pass: build({ exposure: 'full' }) }) })

    const issue = issueOf(bootError(schema, { DB_PASS: SENTINEL }), 'db.pass')

    expect(issue.code).toBe(ConfigErrorCode.INVALID)
    expect(issue.message).toContain('meta({ exposure })')
    expect(issue.message).not.toContain(SENTINEL)
  })

  it('reads and checks metadata on the output side of a pipe and of a preprocess', () => {
    /**
     * Both sides of a pipe.
     *
     * `.pipe(inner)` and `z.preprocess(fn, inner)` hold the schema that carries the key on `out`, so
     * the walk follows `in` and `out`; a usable key is read and an unusable one is refused.
     */
    const piped = z.string().pipe(z.string().meta(secret))
    const pre = z.preprocess((value) => value, z.string().meta(secret))

    expect(readLeafMetadata(piped)).toEqual({ secret: true })
    expect(readLeafMetadata(pre)).toEqual({ secret: true })

    const badPipe = z.string().pipe(z.string().meta({ secret: false }))
    const badPre = z.preprocess((value) => value, z.string().meta({ exposure: 'full' }))
    const schema = defineEnv({ db: z.object({ a: badPipe, b: badPre }) })
    const error = bootError(schema, { DB_A: SENTINEL, DB_B: SENTINEL })

    expect(issueOf(error, 'db.a').message).toContain('meta({ secret })')
    expect(issueOf(error, 'db.b').message).toContain('meta({ exposure })')
  })

  it('boots a union or lazy leaf that declares no secret or exposure', () => {
    /**
     * A plain schema, which declares neither key, is not refused.
     *
     * Only the two strict keys are refused inside these shapes; a description or a plain union boots.
     */
    const schema = defineEnv({
      db: z.object({
        a: z.union([z.string().meta({ description: 'x' }), z.string()]),
        b: z.lazy(() => z.string())
      })
    })

    expect(bootError(schema, { DB_A: 'a', DB_B: 'b' })).toBeUndefined()
  })

  it.each([
    ['url', { exposure: 'url' }],
    ['plain', { exposure: 'plain' }]
  ])('refuses a leaf with exposure %s under a namespace that is a secret', (_label, meta) => {
    /**
     * Cross-level contradiction.
     *
     * A namespace secret makes every leaf a secret, so a leaf that declares a readable exposure
     * is the contradictory pair; it is refused rather than resolved by a precedence nobody wrote down.
     */
    const schema = defineEnv({
      db: z.object({ url: z.string().meta(meta) }).meta(secret)
    })

    const issue = issueOf(bootError(schema, { DB_URL: SENTINEL }), 'db.url')

    expect(issue.code).toBe(ConfigErrorCode.INVALID)
    expect(issue.message).toContain('secret')
    expect(issue.message).not.toContain(SENTINEL)
  })

  it('boots a leaf whose recursive schema reaches the same node again', () => {
    /**
     * Shared and recursive nodes.
     *
     * `z.json()` and a lazy schema that points back at a constant reach a node they have already
     * visited; each node is read once, so the walk ends and the leaf boots. An intersection of one
     * schema with itself reaches the same node twice. A leaf that declares `exposure: 'plain'` under a
     * namespace that is not a secret is not a contradiction.
     */
    const shared = z.string().meta({ description: 'shared' })
    const Node: z.ZodType = z.lazy(() => z.union([z.string(), z.array(Node)]))
    const schema = defineEnv({
      db: z.object({
        a: z.intersection(shared, shared),
        b: z.string().meta({ exposure: 'plain' }),
        c: z.preprocess(parseJson, z.json()),
        d: z.preprocess(parseJson, Node)
      })
    })

    expect(
      bootError(schema, { DB_A: 'a', DB_B: 'b', DB_C: '{"k":[1]}', DB_D: '["x"]' })
    ).toBeUndefined()
  })

  it('boots a leaf whose check definition shares an object or points back at itself', () => {
    /**
     * Shared and cyclic objects.
     *
     * An object a definition holds twice, or one that holds itself, is looked inside once, so the
     * walk ends and the leaf boots.
     */
    const shared = { label: 'shared' }
    const loop: Record<string, unknown> = { shared }
    loop['self'] = loop
    const checked = z.string().check(checkHolding({ first: shared, second: shared, loop }))

    expect(
      bootError(defineEnv({ db: z.object({ pass: checked }) }), { DB_PASS: 'x' })
    ).toBeUndefined()
  })

  it('refuses a leaf schema that holds more objects than the walk will visit', () => {
    /**
     * Bounded walk.
     *
     * The walk keeps every object it has looked inside, so the cost of a boot is bounded by what a
     * schema holds; a definition holding a hundred thousand and one objects is refused, naming no value.
     */
    const crowd = Array.from({ length: 100_001 }, () => ({}))
    const heavy = z.string().check(checkHolding({ crowd }))
    const schema = defineEnv({ db: z.object({ pass: heavy }) })

    const error = bootError(schema, { DB_PASS: SENTINEL })

    expect(error?.issues[0]?.message).toContain('more than 100000 objects')
  })

  it('refuses a container nested deeper than the depth limit', () => {
    /**
     * Bounded depth.
     *
     * A definition that nests plain objects past the container depth limit is refused.
     */
    let nested: object = {}
    for (let level = 0; level < 300; level += 1) nested = { nested }
    const deep = z.string().check(checkHolding({ nested }))

    const error = bootError(defineEnv({ db: z.object({ pass: deep }) }), { DB_PASS: SENTINEL })

    expect(error?.issues[0]?.message).toContain('deeper than 256')
  })

  it('refuses a lazy schema that builds a new node on every call', () => {
    /**
     * Unbounded schema.
     *
     * A lazy schema that returns a fresh node each time never repeats a node, so the walk cannot
     * rule out a strict key below and stops at the depth limit with the refusal the wrapper chain gives.
     */
    const tree = (): z.ZodType => z.array(z.lazy(tree))
    const schema = defineEnv({ db: z.object({ pass: z.preprocess(parseJson, tree()) }) })

    const error = bootError(schema, { DB_PASS: '[[]]' })

    expect(error?.issues[0]?.message).toContain('deeper than 256')
  })

  it.each([
    ['url', { exposure: 'url' }],
    ['plain', { exposure: 'plain' }]
  ])('refuses a leaf with exposure %s under a namespace that is a secret', (_label, meta) => {
    /**
     * Cross-level contradiction.
     *
     * A namespace secret makes every leaf a secret, so a leaf that declares a readable exposure
     * is the contradictory pair; it is refused rather than resolved by a precedence nobody wrote down.
     */
    const schema = defineEnv({
      db: z.object({ url: z.string().meta(meta) }).meta(secret)
    })

    const issue = issueOf(bootError(schema, { DB_URL: SENTINEL }), 'db.url')

    expect(issue.code).toBe(ConfigErrorCode.INVALID)
    expect(issue.message).toContain('secret')
    expect(issue.message).not.toContain(SENTINEL)
  })

  it('boots an intersection of a schema with itself, and a plain exposure outside a secret namespace', () => {
    /**
     * Shared node and the compatible plain case.
     *
     * An intersection of one schema with itself reaches the same node twice, and the leaf still boots.
     * A leaf that declares `exposure: 'plain'` under a namespace that is not a secret is not a
     * contradiction. How often a shared node is read is asserted by the walk-limits suite.
     */
    const shared = z.string().meta({ description: 'shared' })
    const schema = defineEnv({
      db: z.object({
        a: z.intersection(shared, shared),
        b: z.string().meta({ exposure: 'plain' })
      })
    })

    expect(bootError(schema, { DB_A: 'a', DB_B: 'b' })).toBeUndefined()
  })

  it('boots a masked or secret leaf under a namespace that is a secret', () => {
    /**
     * The compatible leaf declarations.
     */
    const schema = defineEnv({
      db: z
        .object({ a: z.string().meta({ exposure: 'masked' }), b: z.string().meta(secret) })
        .meta(secret)
    })

    expect(bootError(schema, { DB_A: 'a', DB_B: 'b' })).toBeUndefined()
  })
})
