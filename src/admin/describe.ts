/**
 * @fileoverview Builds the frozen description of a validated configuration from the schema, the values
 * and the names the source supplied.
 * @layer Utility
 */

import { bare, deepFreeze } from '@bymax-one/nest-config/internal'
import type { ConfigProvenance, EnvSchema } from '@bymax-one/nest-config/internal'

import { append, define, emptyRecord, ownValue } from './captured'
import { inspectSchema } from './classify'
import type { InspectedLeaf, InspectedNamespace } from './classify'
import type {
  ConfigDescription,
  ConfigGroupDescription,
  ConfigVariableDescription,
  ConfigMaskedReason
} from './types'
import { isSetValue, plainView, urlView } from './value-view'
import type { ValueLimits, ValueView } from './value-view'

/** A description and its variables by name. */
export interface Described {
  readonly description: ConfigDescription
  readonly byName: Readonly<Record<string, ConfigVariableDescription>>
}

interface GroupDraft {
  name: string
  title?: string
  description?: string
  variables: ConfigVariableDescription[]
}

interface Context {
  readonly config: object
  readonly provenance: ConfigProvenance
  readonly limits: ValueLimits
}

/** The members that depend on the value. A masked or unset leaf shows none of it. */
function viewOf(leaf: InspectedLeaf, value: unknown, limits: ValueLimits): ValueView {
  const { state, maskedReason } = leaf.classification
  if (state === 'masked') return { state, maskedReason: maskedReason as ConfigMaskedReason }
  if (!isSetValue(value)) return { state }
  return state === 'url' ? urlView(value) : plainView(value, limits)
}

/** One variable of a namespace. */
function describeLeaf(
  leaf: InspectedLeaf,
  namespace: string,
  group: string,
  context: Context
): ConfigVariableDescription {
  const { path, variable, isSecret } = leaf.classification
  const value = ownValue(ownValue(context.config, namespace) as object, leaf.key)
  const isSet = isSetValue(value)
  return {
    name: variable,
    path,
    group,
    isSecret,
    isSet,
    isDefault: isSet && !context.provenance.supplied.has(variable),
    ...viewOf(leaf, value, context.limits),
    ...(leaf.description === undefined ? {} : { description: leaf.description })
  }
}

/** The group a namespace is filed under, created at its first namespace. */
function groupFor(groups: GroupDraft[], namespace: InspectedNamespace): GroupDraft {
  const { title, description, group } = namespace.metadata
  const name = group ?? namespace.key
  let draft: GroupDraft | undefined
  for (let at = 0; at < groups.length; at += 1) {
    if ((groups[at] as GroupDraft).name === name) draft = groups[at]
  }
  if (draft === undefined) {
    // With no prototype, so `??=` sees only the text a namespace of the group declared.
    draft = bare<GroupDraft>({ name, variables: [] })
    append(groups, draft)
  }
  if (title !== undefined) draft.title ??= title
  if (description !== undefined) draft.description ??= description
  return draft
}

/** The counts over every variable of the groups. */
function totalsOf(groups: readonly ConfigGroupDescription[]): ConfigDescription['totals'] {
  const totals = { variables: 0, secrets: 0, secretsSet: 0, masked: 0, onDefault: 0 }
  for (let at = 0; at < groups.length; at += 1) {
    const { variables } = groups[at] as ConfigGroupDescription
    for (let item = 0; item < variables.length; item += 1) {
      const variable = variables[item] as ConfigVariableDescription
      totals.variables += 1
      if (variable.isSecret) totals.secrets += 1
      if (variable.isSecret && variable.isSet) totals.secretsSet += 1
      if (variable.state === 'masked') totals.masked += 1
      if (variable.isDefault) totals.onDefault += 1
    }
  }
  return totals
}

/**
 * Describe a validated configuration.
 *
 * @param schema - The schema that validated it.
 * @param config - The validated configuration.
 * @param provenance - The names the source supplied.
 * @param limits - The limits plain values are cut to.
 * @returns The deep-frozen description and its variables by name.
 * @throws {BymaxConfigValidationError} When the schema is one validation would refuse to read.
 */
export function describeConfiguration(
  schema: EnvSchema,
  config: object,
  provenance: ConfigProvenance,
  limits: ValueLimits
): Described {
  const context: Context = { config, provenance, limits }
  const namespaces = inspectSchema(schema)
  const groups: GroupDraft[] = []
  const byName = emptyRecord<ConfigVariableDescription>()
  for (let at = 0; at < namespaces.length; at += 1) {
    const namespace = namespaces[at] as InspectedNamespace
    const group = groupFor(groups, namespace)
    for (let item = 0; item < namespace.leaves.length; item += 1) {
      const leaf = namespace.leaves[item] as InspectedLeaf
      const variable = describeLeaf(leaf, namespace.key, group.name, context)
      append(group.variables, variable)
      define(byName, variable.name, variable)
    }
  }
  return {
    description: deepFreeze({ groups, totals: totalsOf(groups) }),
    byName: deepFreeze(byName)
  }
}
