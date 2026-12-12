/**
 * Unit tests for what the metadata walk of a leaf does not read.
 *
 * Layer: unit.
 * Goal: prove that the walk runs no default factory and no getter of a hand-written check that is not
 * a schema, does not search a default or prefault value, takes an enum's entries as one object, and
 * counts schema nodes against its limit.
 * Mocks: none.
 */

import { z } from 'zod'
import type { $ZodCheck } from 'zod/v4/core'

import { createValidatedConfig } from './config.providers'
import { defineEnv } from './define-env'
import { BymaxConfigValidationError } from './errors'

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

describe('what the leaf walk does not read', () => {
  it('runs no default factory and boots a default that throws', () => {
    /**
     * The factory stays unrun.
     *
     * Zod keeps a default as an accessor that calls the author's factory; the walk skips that key, so
     * a counting factory is never called and a throwing one does not break the boot.
     */
    let calls = 0
    const counting = z.string().default(() => {
      calls += 1
      return 'fallback'
    })
    const throwing = z.string().default(() => {
      throw new Error('factory must not run')
    })
    const schema = defineEnv({ db: z.object({ a: counting, b: throwing }) })

    expect(bootError(schema, { DB_A: 'x', DB_B: 'y' })).toBeUndefined()
    expect(calls).toBe(0)
  })

  it('boots a default value that holds more objects than the walk visits', () => {
    /**
     * Values are not structure.
     *
     * A default or a prefault is a value, never a schema, so twelve thousand objects inside one
     * do not count against the walk.
     */
    const rows = Array.from({ length: 12_000 }, () => ({ a: 'x' }))
    const schema = defineEnv({
      db: z.object({
        rows: z.array(z.object({ a: z.string() })).default(rows),
        more: z.array(z.object({ a: z.string() })).prefault(rows)
      })
    })

    expect(bootError(schema, {})).toBeUndefined()
  })

  it('never invokes a getter of a hand-written check that is not a schema', () => {
    /**
     * A check without `meta`.
     *
     * The walk takes a hand-written check without `meta` for plain data, so the getter on its
     * definition, which throws when read, is passed by and the leaf boots.
     */
    let reads = 0
    const def = { check: 'custom' } as const
    Object.defineProperty(def, 'trap', {
      enumerable: true,
      get() {
        reads += 1
        throw new Error('accessor must not run')
      }
    })
    const schema = defineEnv({ db: z.object({ pass: z.string().check(checkDefinedBy(def)) }) })

    expect(bootError(schema, { DB_PASS: 'x' })).toBeUndefined()
    expect(reads).toBe(0)
  })

  it('boots an enum of twelve thousand entries', () => {
    /**
     * Entries are primitives.
     *
     * The entries of an enum are one object of text values, so the walk counts one object.
     */
    const entries = Object.fromEntries(Array.from({ length: 12_000 }, (_, i) => [`v${i}`, `v${i}`]))
    const schema = defineEnv({ db: z.object({ mode: z.enum(entries) }) })

    expect(bootError(schema, { DB_MODE: 'v7' })).toBeUndefined()
  })

  it('refuses a schema that holds more schema nodes than the walk will visit', () => {
    /**
     * Nodes count too.
     *
     * A union of a hundred thousand and one distinct schemas is as wide as a hundred thousand and one objects,
     * and is refused with the same message.
     */
    const options = Array.from({ length: 100_001 }, () => z.string())
    const wide = z.union(options as [z.ZodString, z.ZodString])
    const schema = defineEnv({ db: z.object({ pass: wide }) })

    const error = bootError(schema, { DB_PASS: SENTINEL })

    expect(error?.issues[0]?.message).toContain('more than 100000 objects')
  })
})
