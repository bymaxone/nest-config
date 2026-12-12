/**
 * @fileoverview Symbol dependency-injection tokens for the configuration
 * module. Both tokens are module-local Symbols, never strings and never
 * registered in the global symbol registry, so their identity is unique across
 * realms and cannot collide with another provider's token. Every injection site
 * references these constants through an explicit `@Inject(...)`.
 * @layer Constants
 */

/**
 * Injection token for the resolved {@link BymaxConfigModuleOptions}.
 *
 * The `forRoot` value provider and the `forRootAsync` factory both register the
 * options object under this token; the config provider factory injects it to
 * read the schema, source, hook, and strict flag.
 *
 * It is provided inside the module only, so a provider in another module cannot
 * inject it, and the options it holds include the raw `source` record.
 */
export const BYMAX_CONFIG_OPTIONS = Symbol('BYMAX_CONFIG_OPTIONS')

/**
 * Injection token for the deep-frozen, validated configuration object.
 *
 * The provider factory registers the parsed, frozen config under this token and
 * the module exports it, so consumers (and the typed accessor) can inject the
 * validated config directly for factory-style wiring.
 *
 * @example
 * ```typescript
 * constructor(@Inject(BYMAX_CONFIG) config: Readonly<AppConfig>) {}
 * ```
 */
export const BYMAX_CONFIG = Symbol('BYMAX_CONFIG')

/**
 * Injection token for the provenance of the validated configuration: which declared variables the
 * source supplied. It is provided and exported by `BymaxConfigModule` beside {@link BYMAX_CONFIG}.
 *
 * The record holds variable names only: never a value, and never the name of a variable the schema
 * does not declare.
 *
 * @example
 * ```typescript
 * constructor(@Inject(BYMAX_CONFIG_PROVENANCE) provenance: ConfigProvenance) {}
 * ```
 */
export const BYMAX_CONFIG_PROVENANCE = Symbol('BYMAX_CONFIG_PROVENANCE')

/**
 * Which declared variables the source supplied when the configuration was validated.
 *
 * Both sets are read-only and hold names, never values.
 */
export interface ConfigProvenance {
  /** Declared variables the source held as a non-empty string. Names only. */
  readonly supplied: ReadonlySet<string>
  /** Every variable the schema declares, supplied or not. Names only. */
  readonly declared: ReadonlySet<string>
}
