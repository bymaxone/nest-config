/**
 * @fileoverview The metadata a schema author declares to say how a variable may be described:
 * `secret`, `exposure` and `description` on a leaf, `secret`, `exposure`, `title`, `description` and
 * `group` on a namespace. Reading follows the rule `meta({ env })` is read by: the layers of a leaf are walked
 * outermost first, under the depth limit, and a key is taken only as the schema's own property.
 *
 * Two kinds of key differ in what an unusable value does. `secret` and `exposure` decide what may
 * leave the process, so a value that cannot be understood is a boot issue: ignoring it would leave
 * the leaf less protected than its author meant. The display keys decide nothing about secrecy, so a
 * value that is empty or of the wrong type is skipped, which keeps a schema that used `.describe('')`
 * or its own `title` booting as before.
 * @layer Utility
 */

import { append, includes, mapGet, mapOf } from './captured'
import { ConfigErrorCode } from './errors'
import type { ConfigIssue } from './errors'
import { readOption } from './option-read'
import { metaLayers, toScreamingSnake } from './source-mapping'
import type { NamespaceView, OverrideNode, SchemaView, SourceBinding } from './source-mapping'

/** How a leaf's value may be described. */
export type LeafExposure = 'plain' | 'url' | 'masked'

/** How the unannotated leaves of a namespace may be described. */
export type NamespaceExposure = 'plain' | 'masked'

/** What a leaf declares. A key is absent when the leaf declares none that is usable. */
export interface LeafMetadata {
  /** The value may never leave the process. */
  readonly secret?: true
  /** How a value that is not a secret is described. */
  readonly exposure?: LeafExposure
  /** The text shown beside the variable. */
  readonly description?: string
}

/** What a namespace declares. A key is absent when the namespace declares none that is usable. */
export interface NamespaceMetadata {
  /** Every leaf of the namespace is a secret. */
  readonly secret?: true
  /** The default exposure of the leaves that declare none. */
  readonly exposure?: NamespaceExposure
  /** The label of the group. */
  readonly title?: string
  /** The one-line description of the group. */
  readonly description?: string
  /** The group the namespace is filed under. */
  readonly group?: string
}

const LEAF_EXPOSURES: readonly LeafExposure[] = ['plain', 'url', 'masked']
const NAMESPACE_EXPOSURES: readonly NamespaceExposure[] = ['plain', 'masked']

/**
 * A key's value as a non-empty string, or undefined.
 *
 * @param meta - One layer of metadata.
 * @param key - The key.
 * @returns The text, or undefined when the key is absent, empty or not a string.
 */
function textOf(meta: Readonly<Record<string, unknown>>, key: string): string | undefined {
  const value = readOption(meta, key)
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/**
 * The first layer's usable value for a key.
 *
 * @param layers - The metadata layers, outermost first.
 * @param read - Reads one layer's usable value for the key, or undefined.
 * @returns The outermost usable value, or undefined when no layer has one.
 */
function firstUsable<TValue>(
  layers: ReadonlyArray<Readonly<Record<string, unknown>>>,
  read: (meta: Readonly<Record<string, unknown>>) => TValue | undefined
): TValue | undefined {
  for (const meta of layers) {
    const value = read(meta)
    if (value !== undefined) return value
  }
  return undefined
}

/**
 * One layer's `exposure`, when it is one of the accepted words.
 *
 * @param accepted - The accepted words.
 * @returns A reader for one layer.
 */
function exposureReader<TWord extends string>(
  accepted: readonly TWord[]
): (meta: Readonly<Record<string, unknown>>) => TWord | undefined {
  return (meta) => {
    const value = readOption(meta, 'exposure')
    return includes(accepted as readonly unknown[], value) ? (value as TWord) : undefined
  }
}

/**
 * Read what a leaf declares, through its wrappers.
 *
 * @param leaf - The leaf schema.
 * @returns The usable `secret`, `exposure` and `description`, each only when declared.
 * @throws {BymaxConfigValidationError} When the wrappers nest deeper than the depth limit.
 */
export function readLeafMetadata(leaf: OverrideNode): LeafMetadata {
  const layers = metaLayers(leaf)
  const secret = firstUsable(layers, (meta) =>
    readOption(meta, 'secret') === true ? true : undefined
  )
  const exposure = firstUsable(layers, exposureReader(LEAF_EXPOSURES))
  const description = firstUsable(layers, (meta) => textOf(meta, 'description'))
  return {
    ...(secret === undefined ? {} : { secret }),
    ...(exposure === undefined ? {} : { exposure }),
    ...(description === undefined ? {} : { description })
  }
}

/**
 * Read what a namespace declares.
 *
 * @param namespace - The namespace as the resolvers read it.
 * @returns The usable `exposure`, `title`, `description` and `group`, each only when declared.
 */
export function readNamespaceMetadata(namespace: NamespaceView): NamespaceMetadata {
  const meta = namespace.meta()
  if (meta === undefined) return {}
  const secret = readOption(meta, 'secret') === true ? true : undefined
  const exposure = exposureReader(NAMESPACE_EXPOSURES)(meta)
  const title = textOf(meta, 'title')
  const description = textOf(meta, 'description')
  const group = textOf(meta, 'group')
  return {
    ...(secret === undefined ? {} : { secret }),
    ...(exposure === undefined ? {} : { exposure }),
    ...(title === undefined ? {} : { title }),
    ...(description === undefined ? {} : { description }),
    ...(group === undefined ? {} : { group })
  }
}

/**
 * Describe a value without quoting it: its kind, never its content.
 *
 * @param value - Any value.
 * @returns A short description of the kind, such as `a string` or `a number`.
 */
function kindOf(value: unknown): string {
  if (value === null) return 'null'
  return `${typeof value === 'object' ? 'an' : 'a'} ${typeof value}`
}

/**
 * The issue for a `secret` or `exposure` that cannot be used, in any layer of a leaf.
 *
 * @param layers - The metadata layers of the leaf, outermost first.
 * @returns The message of the first unusable one, or undefined when every declared value is usable.
 */
function unusableLeafKey(
  layers: ReadonlyArray<Readonly<Record<string, unknown>>>
): string | undefined {
  for (const meta of layers) {
    const secret = readOption(meta, 'secret')
    if (secret !== undefined && secret !== true) {
      return `meta({ secret }) must be true or absent, found ${kindOf(secret)}`
    }
    const exposure = readOption(meta, 'exposure')
    if (exposure !== undefined && !includes(LEAF_EXPOSURES, exposure)) {
      return `meta({ exposure }) must be 'plain', 'url' or 'masked', found ${kindOf(exposure)}`
    }
  }
  return undefined
}

/**
 * The message for a leaf that is a secret and also declares a readable exposure.
 *
 * @param declared - What the leaf declares.
 * @returns The message, or undefined when the pair is not contradictory.
 */
function contradiction(declared: LeafMetadata): string | undefined {
  return declared.secret === true &&
    declared.exposure !== undefined &&
    declared.exposure !== 'masked'
    ? `meta({ secret: true }) cannot be combined with meta({ exposure: '${declared.exposure}' }); a secret is described as set or not set only`
    : undefined
}

/**
 * The message for a namespace whose `secret` or `exposure` cannot be used, or that is a secret and
 * also declares a plain exposure.
 *
 * @param namespace - The namespace as the resolvers read it.
 * @returns The message of the first problem, or undefined when the namespace is usable.
 */
function unusableNamespaceKey(namespace: NamespaceView): string | undefined {
  const meta = namespace.meta()
  if (meta === undefined) return undefined
  const secret = readOption(meta, 'secret')
  if (secret !== undefined && secret !== true) {
    return `meta({ secret }) must be true or absent, found ${kindOf(secret)}`
  }
  const exposure = readOption(meta, 'exposure')
  if (exposure !== undefined && !includes(NAMESPACE_EXPOSURES, exposure)) {
    return `meta({ exposure }) must be 'plain' or 'masked', found ${kindOf(exposure)}`
  }
  return secret === true && exposure === 'plain'
    ? "meta({ secret: true }) cannot be combined with meta({ exposure: 'plain' }); a secret is described as set or not set only"
    : undefined
}

/**
 * Find every `secret` and `exposure` a schema declares that cannot be used.
 *
 * Both are checked on every leaf, through every wrapper layer, and on every namespace, and the pair
 * `secret: true` with `exposure: 'plain'` is refused on a namespace, with `'plain'` or `'url'` on a leaf. A value is described by its kind and
 * never quoted. A display key is not checked: an unusable one is skipped when read.
 *
 * @param schema - The schema as the resolvers read it.
 * @param bindings - Every leaf binding of the schema, from `resolveSourceNames`.
 * @returns One issue per leaf or namespace, in schema order, each at its path and value-free.
 */
export function unusableMetadataIssues(
  schema: SchemaView,
  bindings: ReadonlyArray<SourceBinding>
): ConfigIssue[] {
  const variables = mapOf(
    bindings.map((binding): readonly [string, string] => [binding.path, binding.variable])
  )
  const issues: ConfigIssue[] = []
  for (const [namespace, view] of Object.entries(schema.shape)) {
    const problem = unusableNamespaceKey(view)
    if (problem !== undefined) {
      append(issues, {
        path: namespace,
        variable: toScreamingSnake(namespace),
        code: ConfigErrorCode.INVALID,
        message: problem
      })
    }
    for (const [leafKey, leaf] of Object.entries(view.shape)) {
      const layers = metaLayers(leaf)
      const message = unusableLeafKey(layers) ?? contradiction(readLeafMetadata(leaf))
      if (message === undefined) continue
      const path = `${namespace}.${leafKey}`
      append(issues, {
        path,
        variable: mapGet(variables, path) as string,
        code: ConfigErrorCode.INVALID,
        message
      })
    }
  }
  return issues
}
