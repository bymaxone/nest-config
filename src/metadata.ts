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

import {
  append,
  dataValueOf,
  includes,
  inheritedMemberOf,
  mapGet,
  mapOf,
  mapSet,
  setAdd,
  setHas,
  setOf
} from './captured'
import { BymaxConfigValidationError, ConfigErrorCode } from './errors'
import type { ConfigIssue } from './errors'
import { readOption } from './option-read'
import {
  assertContainerDepth,
  assertScanBudget,
  assertWrapperDepth,
  lazyThrewError,
  toScreamingSnake
} from './source-mapping'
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

/** The sides of a node that hold the very schema it wraps, so what they declare belongs to the leaf. */
const WRAPPED_SIDES = ['innerType', 'in', 'out'] as const

/** The definition keys that hold a value the author supplied, never a schema, and so are not searched. */
const VALUE_KEYS: readonly PropertyKey[] = ['defaultValue']

/** The definition keys whose own fields are read as the host reads them, accessors included. */
const READ_THROUGH: readonly PropertyKey[] = ['shape']

/** The keys that decide what may leave the process. */
const STRICT_KEYS = ['secret', 'exposure'] as const

/** What the metadata walk of a leaf found. */
interface MetadataChain {
  /** The metadata of every node the leaf wraps, outermost first. */
  readonly layers: Array<Readonly<Record<string, unknown>>>
  /** The strict keys declared on a node that is not a wrapper of the leaf, each once. */
  readonly scattered: string[]
}

/**
 * Whether a value is a schema node the walk can read.
 *
 * @param value - Any value.
 * @returns True when it has `meta` and `_zod`.
 */
function isNode(value: unknown): value is OverrideNode {
  return (
    typeof value === 'object' &&
    value !== null &&
    inheritedMemberOf(value, 'meta') &&
    typeof dataValueOf(value, '_zod') === 'object'
  )
}

/** The own keys of an object, symbols included. */
const ownKeys = Reflect.ownKeys

/**
 * One attribution of one node in the walk of a leaf: the deepest route that has reached it, the
 * children read the first time it was entered, and whether the walk is inside it right now.
 */
interface Visit {
  depth: number
  active: boolean
  readonly children: ReadonlyArray<readonly [OverrideNode, boolean]>
}

/**
 * What the walk of one leaf has visited: every object it has looked inside, and every node once per
 * attribution. A node reached as part of the leaf and the same node reached as something the leaf
 * merely holds are read separately, so a shared schema is judged the same in either order, and a
 * node reached again by a deeper route is walked again so the depth limits do not depend on order.
 */
interface Scan {
  readonly seen: Set<object>
  readonly ownNodes: Map<object, Visit>
  readonly heldNodes: Map<object, Visit>
  count: number
}

/**
 * The schema node a wrapped side of a definition holds, as a list of zero or one.
 *
 * @param held - What the definition holds on that side.
 * @returns The node, or nothing when the side holds no schema.
 */
function nodesIn(held: unknown): OverrideNode[] {
  return isNode(held) ? [held] : []
}

/**
 * Collect every schema node held anywhere inside a value, however deep: in lists, in plain objects such
 * as an object schema's shape, under symbol keys, and inside a check's own definition. A node is not
 * entered here; the walk of the leaf visits it as a node of its own.
 *
 * @param value - Anything a definition holds.
 * @param scan - What this leaf's walk has visited.
 * @param depth - How many objects deep this value sits.
 * @param found - The nodes found so far, added to.
 * @param through - Whether this value's own properties are read as the host reads them, accessors
 * included; otherwise only data properties are read, so no accessor of a schema runs.
 * @throws {BymaxConfigValidationError} When the value nests deeper or holds more than the limits allow.
 */
function schemasHeld(
  value: unknown,
  scan: Scan,
  depth: number,
  found: OverrideNode[],
  through = false
): void {
  if (typeof value !== 'object' || value === null) return
  if (isNode(value)) {
    append(found, value)
    return
  }
  if (setHas(scan.seen, value)) return
  setAdd(scan.seen, value)
  countObject(scan)
  assertContainerDepth(depth)
  for (const key of ownKeys(value)) {
    const held = through ? readOption(value, key) : dataValueOf(value, key)
    schemasHeld(held, scan, depth + 1, found)
  }
}

/**
 * Count one more object against the limit of a leaf's walk.
 *
 * @param scan - What this leaf's walk has visited.
 * @throws {BymaxConfigValidationError} When the walk has visited more objects than the limit allows.
 */
function countObject(scan: Scan): void {
  scan.count += 1
  assertScanBudget(scan.count)
}

/**
 * Record what one node declares, as a layer of the leaf or as a scattered strict key.
 *
 * @param node - The node.
 * @param belongs - Whether the node is the leaf or something it wraps.
 * @param chain - The result so far.
 */
function noteNode(node: OverrideNode, belongs: boolean, chain: MetadataChain): void {
  const meta = node.meta()
  if (meta === undefined) return
  if (belongs) {
    append(chain.layers, meta)
    return
  }
  for (const key of STRICT_KEYS) {
    if (readOption(meta, key) !== undefined && !includes(chain.scattered, key)) {
      append(chain.scattered, key)
    }
  }
}

/**
 * The schema a lazy node builds, read once.
 *
 * @param node - The lazy node.
 * @returns What its getter returned.
 * @throws {BymaxConfigValidationError} When the getter throws; the thrown message is withheld.
 */
function lazyInner(node: OverrideNode): unknown {
  try {
    return readOption(node._zod, 'innerType')
  } catch {
    throw lazyThrewError()
  }
}

/**
 * The nodes under a node, with whether each still belongs to the leaf.
 *
 * A wrapper's inner schema, and both sides of a pipe, belong to the leaf. Every other schema the node
 * holds, under any key of its definition, does not.
 *
 * @param node - The node.
 * @param belongs - Whether the node itself belongs to the leaf.
 * @param scan - What this leaf's walk has visited.
 * @returns The child nodes in walk order.
 */
function childrenOf(
  node: OverrideNode,
  belongs: boolean,
  scan: Scan
): ReadonlyArray<readonly [OverrideNode, boolean]> {
  const def = node._zod.def
  const children: Array<readonly [OverrideNode, boolean]> = []
  for (const side of WRAPPED_SIDES) {
    for (const child of nodesIn(readOption(def, side))) append(children, [child, belongs])
  }
  const held: OverrideNode[] = []
  for (const key of ownKeys(def)) {
    if (includes(WRAPPED_SIDES as readonly PropertyKey[], key) || includes(VALUE_KEYS, key))
      continue
    schemasHeld(readOption(def, key), scan, 1, held, includes(READ_THROUGH, key))
  }
  if (readOption(def, 'type') === 'lazy') schemasHeld(lazyInner(node), scan, 1, held)
  for (const child of held) append(children, [child, false])
  return children
}

/**
 * Walk everything a leaf schema holds and sort its metadata into what belongs to the leaf and what
 * cannot be assigned to one.
 *
 * @param leaf - The leaf schema.
 * @returns The layers of the wrapped chain, outermost first, and the strict keys found elsewhere.
 * @throws {BymaxConfigValidationError} When the schema nests deeper or holds more than the limits allow.
 */
function metadataChain(leaf: OverrideNode): MetadataChain {
  const chain: MetadataChain = { layers: [], scattered: [] }
  const scan: Scan = {
    seen: setOf<object>([]),
    ownNodes: mapOf<object, Visit>([]),
    heldNodes: mapOf<object, Visit>([]),
    count: 0
  }
  const visit = (node: OverrideNode, belongs: boolean, wrapped: number, depth: number): void => {
    const entered = enter(scan, chain, [node, belongs], wrapped, depth)
    if (entered === undefined) return
    for (const [child, childBelongs] of entered.children) {
      visit(child, childBelongs, childBelongs ? wrapped + 1 : wrapped, depth + 1)
    }
    entered.active = false
  }
  visit(leaf, true, 1, 1)
  return chain
}

/**
 * Decide whether the walk goes into a node, and mark it as being inside.
 *
 * A node is entered the first time it is reached in a given attribution, and again only when a route
 * reaches it deeper than any before, so a depth limit refuses the deepest route whichever is met first.
 * The wrapper count needs no record of its own: along the leaf's own chain it equals the depth, and a
 * held node inherits the count of the chain above it, which is checked there. A node the walk is
 * already inside is never entered, which is what ends a cycle.
 *
 * @param scan - What this leaf's walk has visited.
 * @param chain - The result so far.
 * @param at - The node and whether it belongs to the leaf.
 * @param wrapped - How many nodes of the leaf's own chain lead here, this one included.
 * @param depth - How many nodes of any kind lead here, this one included.
 * @returns The record of the node when the walk goes into it, otherwise undefined.
 * @throws {BymaxConfigValidationError} When the schema nests deeper or holds more than the limits allow.
 */
function enter(
  scan: Scan,
  chain: MetadataChain,
  at: readonly [OverrideNode, boolean],
  wrapped: number,
  depth: number
): Visit | undefined {
  const [node, belongs] = at
  const visits = belongs ? scan.ownNodes : scan.heldNodes
  const known = mapGet(visits, node)
  if (known !== undefined && (known.active || depth <= known.depth)) return undefined
  countObject(scan)
  assertWrapperDepth(wrapped)
  assertContainerDepth(depth)
  if (known !== undefined) {
    known.depth = depth
    known.active = true
    return known
  }
  noteNode(node, belongs, chain)
  const created: Visit = { depth, active: true, children: childrenOf(node, belongs, scan) }
  mapSet(visits, node, created)
  return created
}

/**
 * Read what a leaf declares, through its wrappers.
 *
 * @param leaf - The leaf schema.
 * @returns The usable `secret`, `exposure` and `description`, each only when declared.
 * @throws {BymaxConfigValidationError} When the wrappers nest deeper than the depth limit.
 */
export function readLeafMetadata(leaf: OverrideNode): LeafMetadata {
  const layers = metadataChain(leaf).layers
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
 * @returns The usable `secret`, `exposure`, `title`, `description` and `group`, each only when declared.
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
 * The message for a leaf that is a secret, or sits under a namespace that is, and also declares a
 * readable exposure.
 *
 * @param declared - What the leaf declares.
 * @param namespaceSecret - Whether the namespace of the leaf declares `secret: true`.
 * @returns The message, or undefined when the pair is not contradictory.
 */
function contradiction(declared: LeafMetadata, namespaceSecret: boolean): string | undefined {
  if (declared.exposure === undefined || declared.exposure === 'masked') return undefined
  if (declared.secret === true) {
    return `meta({ secret: true }) cannot be combined with meta({ exposure: '${declared.exposure}' }); a secret is described as set or not set only`
  }
  return namespaceSecret
    ? `meta({ exposure: '${declared.exposure}' }) cannot be declared under a namespace that declares meta({ secret: true }); a secret is described as set or not set only`
    : undefined
}

/**
 * The message for a leaf whose strict metadata cannot be used.
 *
 * @param leaf - The leaf schema.
 * @param namespaceSecret - Whether the namespace of the leaf declares `secret: true`.
 * @returns The message of the first problem, or undefined when the leaf is usable.
 * @throws {BymaxConfigValidationError} When the schema nests deeper than the depth limit.
 */
function leafProblem(leaf: OverrideNode, namespaceSecret: boolean): string | undefined {
  const chain = metadataChain(leaf)
  const [scattered] = chain.scattered
  if (scattered !== undefined) {
    return `meta({ ${scattered} }) is declared inside a union, an intersection, a lazy schema or a container, where it cannot be assigned to this leaf; declare it on the leaf itself`
  }
  return unusableLeafKey(chain.layers) ?? contradiction(readLeafMetadata(leaf), namespaceSecret)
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
 * The problem with a leaf's metadata, with a refusal the walk itself raised (a limit, a lazy getter that
 * threw) reported as the problem of this leaf so the issue names its path.
 *
 * @param leaf - The leaf schema.
 * @param secretNamespace - Whether the namespace holding the leaf is a secret.
 * @returns The problem message, or undefined when the leaf is usable.
 */
function leafProblemOrRefusal(leaf: OverrideNode, secretNamespace: boolean): string | undefined {
  try {
    return leafProblem(leaf, secretNamespace)
  } catch (error) {
    if (error instanceof BymaxConfigValidationError) return error.issues[0]?.message
    throw error
  }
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
      const message = leafProblemOrRefusal(leaf, readNamespaceMetadata(view).secret === true)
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
