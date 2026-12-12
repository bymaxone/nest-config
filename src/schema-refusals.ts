/**
 * @fileoverview Refusals decided from the shape of a schema alone, before any source value is read: a
 * leaf built on `z.coerce.boolean()` and a namespace or leaf named `__proto__`. Each is a mistake in
 * the schema, reported beside the violations of the source, and each message names the rule, never a
 * value.
 * @layer Service
 */

import { mapGet, mapOf } from './captured'
import { ConfigErrorCode } from './errors'
import type { ConfigIssue } from './errors'
import { findCoercedBooleanLeaves } from './source-mapping'
import type { SchemaView, SourceBinding } from './source-mapping'

/**
 * Describe every leaf built on `z.coerce.boolean()`.
 *
 * That rule reads `'false'` and `'0'` as `true`, so the leaf cannot turn a feature off. The
 * refusal is a mistake in the schema, decided before the parse and reported beside the
 * violations of the source. The message names the rule and its replacement, never a value.
 *
 * @param schema - A schema produced by `defineEnv`.
 * @param bindings - Every leaf binding of the schema, from `resolveSourceNames`.
 * @returns One issue per affected leaf, in schema order.
 */
export function coercedBooleanIssues(
  schema: SchemaView,
  bindings: ReadonlyArray<SourceBinding>
): ConfigIssue[] {
  const variables = mapOf(
    bindings.map((binding): readonly [string, string] => [binding.path, binding.variable])
  )
  return findCoercedBooleanLeaves(schema).map((path) => ({
    path,
    variable: mapGet(variables, path) as string,
    code: ConfigErrorCode.INVALID,
    message: "uses z.coerce.boolean(), where 'false' parses to true; use z.stringbool()"
  }))
}

/**
 * Describe every leaf whose namespace or own name is `__proto__`.
 *
 * Assigning that key sets a prototype instead of creating a property, so the parsed value would be
 * dropped from the configuration without a word. The refusal is a mistake in the schema, decided
 * before the parse and reported beside the violations of the source.
 *
 * @param bindings - Every leaf binding of the schema, from `resolveSourceNames`.
 * @returns One issue per affected leaf, in schema order.
 */
export function protoNamedIssues(bindings: ReadonlyArray<SourceBinding>): ConfigIssue[] {
  return bindings
    .filter(({ path }) => path.split('.').includes('__proto__'))
    .map(({ path, variable }) => ({
      path,
      variable,
      code: ConfigErrorCode.INVALID,
      message: 'a namespace or leaf cannot be named __proto__: it cannot be held as a property'
    }))
}
