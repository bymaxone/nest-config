/**
 * @fileoverview The metadata a schema author declares to say how a variable may be described:
 * `secret`, `exposure` and `description` on a leaf, `secret`, `exposure`, `title`, `description` and
 * `group` on a namespace. Reading follows the rule `meta({ env })` is read by: the layers of a leaf are walked
 * outermost first, under the depth limit, and a key is taken only as the schema's own property.
 *
 * Two kinds of key differ in what an unusable value does. `secret` and `exposure` decide what may
 * leave the process, so a value that cannot be understood is a boot issue: ignoring it would leave
 * the leaf less protected than its author meant. The display keys decide nothing about secrecy, so a
 * value that is empty or of the wrong type is skipped, so a schema that uses `.describe('')` or its
 * own `title` still boots.
 * @layer Utility
 */

import { types } from 'node:util'

import {
  append,
  dataValueOf,
  includes,
  inheritedMemberOf,
  mapContents,
  max,
  mapGet,
  mapOf,
  mapSet,
  setContents,
  setHas
} from './captured'
import { BymaxConfigValidationError, ConfigErrorCode } from './errors'
import type { ConfigIssue } from './errors'
import { bare, readOption } from './option-read'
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

/** The trait Zod records on every schema, and on nothing that is only shaped like one. */
const SCHEMA_TRAIT = '$ZodType'

const isMapValue = types.isMap
const isSetValue = types.isSet

/**
 * Whether a value is a schema node the walk can read.
 *
 * @param value - Any value.
 * @returns True when it has `meta` and a `_zod` whose traits name it a schema.
 */
function isNode(value: unknown): value is OverrideNode {
  if (typeof value !== 'object' || value === null || !inheritedMemberOf(value, 'meta')) return false
  const internals = dataValueOf(value, '_zod')
  if (typeof internals !== 'object' || internals === null) return false
  const traits = dataValueOf(internals, 'traits')
  return isSetValue(traits) && setHas(traits, SCHEMA_TRAIT)
}

/** The own keys of an object, symbols included. */
const ownKeys = Reflect.ownKeys

/** What a vertex of the walk is: a node of the leaf's own chain, any other node, or a plain object. */
type Kind = 'own' | 'held' | 'data' | 'read'

/**
 * The heights below one vertex of the walk, this vertex included, and whether the walk is inside it.
 * A height is the longest route from the vertex downwards, so it does not depend on the order in which
 * the routes are found.
 */
interface Vertex {
  /** The most vertices of any kind on a route from here. */
  all: number
  /** The most nodes of the leaf's own chain on a route from here; read only along own edges. */
  own: number
  active: boolean
}

/** The two heights of a vertex, without the walk's own state. */
type Heights = Readonly<Pick<Vertex, 'all' | 'own'>>

/** A vertex reached again while the walk is inside it: a cycle, which adds no height. */
const NO_HEIGHT: Heights = { all: 0, own: 0 }

/** An edge of the walk: the vertex it leads to, and what that is. */
type Edge = readonly [object, Kind]

/**
 * What the walk of one leaf has visited. Each object is one vertex per kind, so a node reached as part
 * of the leaf and the same node reached as something the leaf merely holds are read separately, and
 * every vertex is read once however many routes reach it.
 */
interface Scan {
  readonly tables: Record<Kind, Map<object, Vertex>>
  readonly chain: MetadataChain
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
 * Count one more vertex against the limit of a leaf's walk.
 *
 * @param scan - What this leaf's walk has visited.
 * @throws {BymaxConfigValidationError} When the walk has visited more vertices than the limit allows.
 */
function countVertex(scan: Scan): void {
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
 * The schema a lazy node builds.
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
 * What a value held by a definition or by a plain object leads to.
 *
 * @param held - The value.
 * @param through - Whether it is the first plain object of a key read as the host reads it.
 * @returns The edge to it, or nothing when it is neither a schema node nor an object.
 */
function edgeTo(held: unknown, through: boolean): Edge[] {
  if (typeof held !== 'object' || held === null) return []
  if (isNode(held)) return [[held, 'held']]
  return [[held, through ? 'read' : 'data']]
}

/**
 * The edges out of a node: the schema it wraps, then everything else its definition holds.
 *
 * A wrapper's inner schema, and both sides of a pipe, belong to the leaf when the node does. Every
 * other schema the node holds, under any key of its definition, does not.
 *
 * @param node - The node.
 * @param own - Whether the node belongs to the leaf.
 * @returns The edges in walk order.
 */
function nodeEdges(node: OverrideNode, own: boolean): Edge[] {
  const def = node._zod.def
  const edges: Edge[] = []
  for (const side of WRAPPED_SIDES) {
    for (const child of nodesIn(readOption(def, side))) append(edges, [child, own ? 'own' : 'held'])
  }
  for (const key of ownKeys(def)) {
    if (includes(WRAPPED_SIDES as readonly PropertyKey[], key) || includes(VALUE_KEYS, key))
      continue
    for (const edge of edgeTo(readOption(def, key), includes(READ_THROUGH, key)))
      append(edges, edge)
  }
  if (readOption(def, 'type') === 'lazy') {
    for (const edge of edgeTo(lazyInner(node), false)) append(edges, edge)
  }
  return edges
}

/**
 * Add the edge each of a list of held values leads to.
 *
 * @param edges - The edges so far.
 * @param entries - The held values, in walk order.
 */
function appendEdges(edges: Edge[], entries: readonly unknown[]): void {
  for (const entry of entries) {
    for (const edge of edgeTo(entry, false)) append(edges, edge)
  }
}

/**
 * The edges out of an object that is not a schema node: the keys and values of a `Map` or the entries
 * of a `Set`, in insertion order, then every value under its own keys, symbols included. Only data properties are read, so none of the object's
 * accessors runs, unless the object is read through.
 *
 * @param value - The object.
 * @param through - Whether its own properties are read as the host reads them, accessors included.
 * @returns The edges in key order.
 */
function containerEdges(value: object, through: boolean): Edge[] {
  const edges: Edge[] = []
  if (isMapValue(value)) appendEdges(edges, mapContents(value))
  if (isSetValue(value)) appendEdges(edges, setContents(value))
  for (const key of ownKeys(value)) {
    const held = through ? readOption(value, key) : dataValueOf(value, key)
    for (const edge of edgeTo(held, false)) append(edges, edge)
  }
  return edges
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
    tables: {
      own: mapOf<object, Vertex>([]),
      held: mapOf<object, Vertex>([]),
      data: mapOf<object, Vertex>([]),
      read: mapOf<object, Vertex>([])
    },
    chain,
    count: 0
  }
  walk(scan, [leaf, 'own'], 1)
  return chain
}

/**
 * Walk one vertex and everything below it, once, and return how high it stands.
 *
 * Each vertex is entered the first time any route reaches it and its height is kept. A vertex the walk
 * is already inside closes a cycle and adds nothing. Without a cycle, the verdict on the depth limits
 * is the same whichever route is met first: a schema whose longest route exceeds a limit is refused.
 * With one, the depth limits are approximate and the verdict can differ with the order the keys are
 * met. The budget counts distinct vertices, whatever the order.
 *
 * @param scan - What this leaf's walk has visited.
 * @param at - The vertex and what it is.
 * @param depth - How many vertices lead here on the route being walked, this one included.
 * @returns The heights below the vertex.
 * @throws {BymaxConfigValidationError} When the schema nests deeper or holds more than the limits allow.
 */
function walk(scan: Scan, at: Edge, depth: number): Heights {
  const [value, kind] = at
  const table = scan.tables[kind]
  const known = mapGet(table, value)
  if (known !== undefined) return known.active ? NO_HEIGHT : known
  countVertex(scan)
  assertContainerDepth(depth)
  const vertex: Vertex = { all: 1, own: 1, active: true }
  mapSet(table, value, vertex)
  const edges = isContainer(kind)
    ? containerEdges(value, kind === 'read')
    : nodeEdgesNoted(scan, value as OverrideNode, kind === 'own')
  for (const edge of edges) {
    const below = walk(scan, edge, depth + 1)
    vertex.all = max(vertex.all, below.all + 1)
    if (edge[1] === 'own') vertex.own = max(vertex.own, below.own + 1)
  }
  assertWrapperDepth(vertex.own)
  assertContainerDepth(vertex.all)
  vertex.active = false
  return vertex
}

/**
 * Whether a vertex kind is a plain object rather than a schema node.
 *
 * @param kind - The kind.
 * @returns True for a plain object.
 */
function isContainer(kind: Kind): boolean {
  return kind === 'data' || kind === 'read'
}

/**
 * Record what a node declares and list the edges out of it.
 *
 * @param scan - What this leaf's walk has visited.
 * @param node - The node.
 * @param own - Whether the node belongs to the leaf.
 * @returns The edges out of the node.
 */
function nodeEdgesNoted(scan: Scan, node: OverrideNode, own: boolean): Edge[] {
  noteNode(node, own, scan.chain)
  return nodeEdges(node, own)
}

/**
 * Read what a leaf declares, through its wrappers.
 *
 * @param leaf - The leaf schema.
 * @returns The usable `secret`, `exposure` and `description`, each only when declared, on an object
 * with no prototype, so an undeclared one reads as absent.
 * @throws {BymaxConfigValidationError} When the wrappers nest deeper than the depth limit.
 */
export function readLeafMetadata(leaf: OverrideNode): LeafMetadata {
  const layers = metadataChain(leaf).layers
  const secret = firstUsable(layers, (meta) =>
    readOption(meta, 'secret') === true ? true : undefined
  )
  const exposure = firstUsable(layers, exposureReader(LEAF_EXPOSURES))
  const description = firstUsable(layers, (meta) => textOf(meta, 'description'))
  return bare({
    ...(secret === undefined ? {} : { secret }),
    ...(exposure === undefined ? {} : { exposure }),
    ...(description === undefined ? {} : { description })
  })
}

/**
 * Read what a namespace declares.
 *
 * @param namespace - The namespace as the resolvers read it.
 * @returns The usable `secret`, `exposure`, `title`, `description` and `group`, each only when
 * declared, on an object with no prototype.
 */
export function readNamespaceMetadata(namespace: NamespaceView): NamespaceMetadata {
  const meta = namespace.meta()
  if (meta === undefined) return bare({})
  const secret = readOption(meta, 'secret') === true ? true : undefined
  const exposure = exposureReader(NAMESPACE_EXPOSURES)(meta)
  const title = textOf(meta, 'title')
  const description = textOf(meta, 'description')
  const group = textOf(meta, 'group')
  return bare({
    ...(secret === undefined ? {} : { secret }),
    ...(exposure === undefined ? {} : { exposure }),
    ...(title === undefined ? {} : { title }),
    ...(description === undefined ? {} : { description }),
    ...(group === undefined ? {} : { group })
  })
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
