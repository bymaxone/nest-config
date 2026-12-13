/**
 * @fileoverview The shapes the admin subpath returns: what may be said about each declared variable,
 * grouped by subject, with no value that the classification does not allow.
 * @layer Types
 */

/** A value that may be described in clear. */
export type ConfigPlainValue =
  string | number | boolean | null | ReadonlyArray<string | number | boolean>

/** The parts of a URL that may be described. Userinfo, query and fragment are never among them. */
export interface ConfigUrlDescription {
  /** The scheme with its colon, such as `postgresql:`, as `URL` reports it. */
  readonly protocol: string
  /** The host name alone: no port and no userinfo. */
  readonly host: string
  /** The port, or null when the URL names none or the default of its scheme. */
  readonly port: number | null
  /** The path, or an empty string when the URL has none beyond `/`. */
  readonly pathname: string
}

/** Why a variable is described as set or not set only. */
export type ConfigMaskedReason =
  /** The leaf or its namespace declares `meta({ secret: true })`. */
  | 'secret'
  /** The variable name carries a secret marker. */
  | 'secret_name'
  /** The leaf or its namespace declares `exposure: 'masked'`. */
  | 'declared'
  /** Nothing is declared for the leaf or its namespace. */
  | 'unclassified'
  /** A value declared plain or url held credentials that could not be removed safely. */
  | 'credentials'
  /** The validated value is not a {@link ConfigPlainValue}. */
  | 'unrepresentable'

/** How a variable is described. */
export type ConfigState = 'plain' | 'url' | 'masked'

/** One declared variable. */
export interface ConfigVariableDescription {
  /** The environment variable, such as `SERVER_PORT`. */
  readonly name: string
  /** The `namespace.leaf` path. */
  readonly path: string
  /** The group the variable is filed under. */
  readonly group: string
  /** Whether the variable is a secret, by declaration or by its name. */
  readonly isSecret: boolean
  /** Whether the validated value is neither undefined, null, an empty string nor an empty list. */
  readonly isSet: boolean
  /** Whether the source did not supply the variable and the validated value is set. */
  readonly isDefault: boolean
  /** How the value is described. */
  readonly state: ConfigState
  /** The value. Present only when `state` is `'plain'` and `isSet`. */
  readonly value?: ConfigPlainValue
  /** The URL parts. Present only when `state` is `'url'` and `isSet`. */
  readonly url?: ConfigUrlDescription
  /** Why the value is masked. Present only when `state` is `'masked'`. */
  readonly maskedReason?: ConfigMaskedReason
  /** Present when `value` was cut to the configured limits. */
  readonly isTruncated?: true
  /** The `meta({ description })` of the leaf. */
  readonly description?: string
}

/** The variables of one group. */
export interface ConfigGroupDescription {
  /** The `meta({ group })` of the namespace, or its key. */
  readonly name: string
  /** The `meta({ title })` of the first namespace of the group that declares one. */
  readonly title?: string
  /** The `meta({ description })` of the first namespace of the group that declares one. */
  readonly description?: string
  /** The variables, in declaration order. */
  readonly variables: ReadonlyArray<ConfigVariableDescription>
}

/** The description of the whole configuration. */
export interface ConfigDescription {
  /** The groups, in the order their first namespace is declared. */
  readonly groups: ReadonlyArray<ConfigGroupDescription>
  /** Counts over every declared variable. */
  readonly totals: {
    /** Declared variables. */
    readonly variables: number
    /** Variables that are secrets. */
    readonly secrets: number
    /** Secrets that are set. */
    readonly secretsSet: number
    /** Variables whose `state` is `'masked'`. */
    readonly masked: number
    /** Variables whose `isDefault` is true. */
    readonly onDefault: number
  }
}
