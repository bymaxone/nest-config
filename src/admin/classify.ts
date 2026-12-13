/**
 * @fileoverview Decides, from the schema alone, how each declared variable may be described. The
 * description service and the application's own tests read the same decision.
 * @layer Utility
 */

import {
  assertBuiltinsIntact,
  assertDistinctVariables,
  bindingsOf,
  guarded,
  libraryError,
  readLeafMetadata,
  readNamespaceMetadata,
  snapshotSchema,
  unusableMetadataIssues,
  unusableOverrideIssues
} from '@bymax-one/nest-config/internal'
import type {
  EnvSchema,
  LeafMetadata,
  NamespaceMetadata,
  SourceBinding
} from '@bymax-one/nest-config/internal'

import { append, keys } from './captured'
import { hasSecretMarker } from './secret-markers'
import type { ConfigMaskedReason, ConfigState } from './types'

/** How one leaf is described. */
export interface LeafClassification extends SourceBinding {
  /** Whether the leaf is a secret, by declaration or by its variable name. */
  readonly isSecret: boolean
  /** How a value of the leaf is described, before any value is looked at. */
  readonly state: ConfigState
  /** Why the leaf is masked. Present only when `state` is `'masked'`. */
  readonly maskedReason?: ConfigMaskedReason
}

/** One leaf as the description reads it. */
export interface InspectedLeaf {
  readonly key: string
  readonly classification: LeafClassification
  readonly description: string | undefined
}

/** One namespace as the description reads it. */
export interface InspectedNamespace {
  readonly key: string
  readonly metadata: NamespaceMetadata
  readonly leaves: readonly InspectedLeaf[]
}

type Verdict = Pick<LeafClassification, 'isSecret' | 'state' | 'maskedReason'>

const masked = (maskedReason: ConfigMaskedReason, isSecret = false): Verdict => ({
  isSecret,
  state: 'masked',
  maskedReason
})

/**
 * The classification ladder. The first rung that applies wins: a declared secret, a secret marker in
 * the name, the exposure of the leaf, the exposure of the namespace, and masked when nothing is
 * declared.
 */
function verdictOf(variable: string, leaf: LeafMetadata, namespace: NamespaceMetadata): Verdict {
  if (leaf.secret === true || namespace.secret === true) return masked('secret', true)
  if (hasSecretMarker(variable)) return masked('secret_name', true)
  const exposure = leaf.exposure ?? namespace.exposure
  if (exposure === undefined) return masked('unclassified')
  return exposure === 'masked' ? masked('declared') : { isSecret: false, state: exposure }
}

/** Every namespace and leaf of a schema, refusing a schema that validation would refuse to read. */
function readSchema(schema: EnvSchema): readonly InspectedNamespace[] {
  const view = snapshotSchema(schema)
  const bindings = bindingsOf(view)
  assertDistinctVariables(bindings)
  const unusable = [
    ...unusableOverrideIssues(schema, bindings),
    ...unusableMetadataIssues(view, bindings)
  ]
  if (unusable.length > 0) throw libraryError(unusable)
  const namespaces: InspectedNamespace[] = []
  const names = keys(view.shape)
  // The bindings are listed namespace by namespace and leaf by leaf, in the order walked here.
  let bound = 0
  for (let at = 0; at < names.length; at += 1) {
    const key = names[at] as string
    const namespace = view.shape[key] as (typeof view.shape)[string]
    const metadata = readNamespaceMetadata(namespace)
    const leaves: InspectedLeaf[] = []
    const leafKeys = keys(namespace.shape)
    for (let leafAt = 0; leafAt < leafKeys.length; leafAt += 1) {
      const leafKey = leafKeys[leafAt] as string
      const binding = bindings[bound] as SourceBinding
      bound += 1
      const declared = readLeafMetadata(namespace.shape[leafKey] as never)
      append(leaves, {
        key: leafKey,
        classification: { ...binding, ...verdictOf(binding.variable, declared, metadata) },
        description: declared.description
      })
    }
    append(namespaces, { key, metadata, leaves })
  }
  return namespaces
}

/**
 * Every namespace and leaf of a schema with its classification, in declaration order.
 *
 * @param schema - A schema produced by `defineEnv`.
 * @returns The namespaces.
 * @throws {BymaxConfigValidationError} When the schema cannot be read, or declares a `meta({ env })`,
 * `secret` or `exposure` that validation refuses.
 */
export function inspectSchema(schema: EnvSchema): readonly InspectedNamespace[] {
  assertBuiltinsIntact()
  return guarded('reading the schema', () => readSchema(schema))
}

/**
 * How each leaf of a schema would be classified. Reads the schema only: no source and no value.
 *
 * @param schema - A schema produced by `defineEnv`.
 * @returns One classification per leaf, in declaration order.
 * @throws {BymaxConfigValidationError} When the schema is one validation would refuse to read.
 * @example
 * ```typescript
 * const secrets = classifyLeaves(envSchema).filter((leaf) => leaf.isSecret)
 * ```
 */
export function classifyLeaves(schema: EnvSchema): readonly LeafClassification[] {
  const namespaces = inspectSchema(schema)
  const classified: LeafClassification[] = []
  for (let at = 0; at < namespaces.length; at += 1) {
    const { leaves } = namespaces[at] as InspectedNamespace
    for (let leafAt = 0; leafAt < leaves.length; leafAt += 1) {
      append(classified, (leaves[leafAt] as InspectedLeaf).classification)
    }
  }
  return classified
}

/**
 * The leaves that would be described as masked for want of a classification. Reads the schema only.
 *
 * @param schema - A schema produced by `defineEnv`.
 * @returns The path and variable of each, in declaration order.
 * @throws {BymaxConfigValidationError} When the schema is one validation would refuse to read.
 * @example
 * ```typescript
 * expect(findUnclassifiedLeaves(envSchema)).toEqual([])
 * ```
 */
export function findUnclassifiedLeaves(schema: EnvSchema): readonly SourceBinding[] {
  const classified = classifyLeaves(schema)
  const found: SourceBinding[] = []
  for (let at = 0; at < classified.length; at += 1) {
    const { path, variable, maskedReason } = classified[at] as LeafClassification
    if (maskedReason === 'unclassified') append(found, { path, variable })
  }
  return found
}
