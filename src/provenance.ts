/**
 * @fileoverview The provenance of a validated configuration: which declared variables the source
 * supplied. It is built from the bindings and the values the validator already read, held in a weak
 * map keyed by the frozen configuration, so the record can never come from a different parse than the
 * configuration it describes and the configuration object itself carries nothing new. It holds names
 * only.
 * @layer Utility
 */

import { frozen, lockedSet, mapGet, weakMapGet, weakMapSet } from './captured'
import type { ConfigProvenance } from './config.tokens'
import type { SourceBinding } from './source-mapping'

/** The provenance of each configuration this module validated. */
const registry = new WeakMap<object, ConfigProvenance>()

/** The schema that validated each configuration. */
const schemas = new WeakMap<object, object>()

/**
 * Build the provenance of one validation.
 *
 * A value counts as supplied only when it is a non-empty string, which is how a variable an operator
 * left blank is told from one they set.
 *
 * @param bindings - Every leaf binding of the schema, in declaration order.
 * @param source - The source values the validator read, keyed by variable name.
 * @returns The read-only record of declared and supplied names.
 */
export function buildProvenance(
  bindings: ReadonlyArray<SourceBinding>,
  source: ReadonlyMap<string, string | undefined>
): ConfigProvenance {
  const names = bindings.map((binding) => binding.variable)
  const supplied = names.filter((name) => {
    const value = mapGet(source, name)
    return typeof value === 'string' && value.length > 0
  })
  return frozen({ supplied: lockedSet(supplied), declared: lockedSet(names) })
}

/**
 * Remember the provenance of a validated configuration.
 *
 * @param config - The frozen configuration object.
 * @param provenance - Its provenance.
 */
export function recordProvenance(config: object, provenance: ConfigProvenance): void {
  weakMapSet(registry, config, provenance)
}

/**
 * The provenance recorded for a configuration this module validated.
 *
 * @param config - Any value.
 * @returns The record, or undefined for an object that was not validated here.
 */
export function provenanceOf(config: unknown): ConfigProvenance | undefined {
  return weakMapGet(registry, config)
}

/**
 * Remember which schema validated a configuration.
 *
 * @param config - The frozen configuration object.
 * @param schema - The schema object that validated it.
 */
export function recordSchema(config: object, schema: object): void {
  weakMapSet(schemas, config, schema)
}

/**
 * The schema that validated a configuration.
 *
 * @param config - Any value.
 * @returns The schema object, or undefined for an object that was not validated here.
 */
export function schemaOf(config: unknown): object | undefined {
  return weakMapGet(schemas, config as object)
}
