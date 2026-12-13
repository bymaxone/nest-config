/**
 * @fileoverview The BYMAX_CONFIG provider factory: the fail-fast heart of the
 * module. It resolves the source (defaulting to `process.env`, using a custom
 * source verbatim), runs the single-pass validator, and on success returns the
 * deep-frozen typed config. On failure the factory runs the observability hook
 * and waits for it, then rethrows the aggregated error; the hook is
 * observability only and can never suppress or replace the failure, so a
 * misconfigured process is stopped before any consumer provider is constructed.
 * A failing hook is recorded as the `cause` of that same error.
 * @layer Provider
 */

import { inspect } from 'node:util'

import { Logger } from '@nestjs/common'
import type { FactoryProvider } from '@nestjs/common'

import { assertBuiltinsIntact } from './builtins'
import { mapOf, pin, tagged } from './captured'
import type { BymaxConfigModuleOptions } from './config.options'
import { BYMAX_CONFIG, BYMAX_CONFIG_OPTIONS, BYMAX_CONFIG_PROVENANCE } from './config.tokens'
import type { ConfigProvenance } from './config.tokens'
import { deepFreeze } from './deep-freeze'
import { guarded, toWithheldIssue, validateEnvTracked, withCause } from './env-validator'
import { isLibraryError, libraryError } from './errors'
import type { BymaxConfigValidationError, ConfigIssue } from './errors'
import { awaitHost } from './host-promise'
import { bare, hasOption, readOption } from './option-read'
import { assertNoPrototypeAccessors } from './prototype-accessors'
import { buildProvenance, provenanceOf, recordProvenance, recordSchema } from './provenance'
import type { EnvOutput, EnvSchema, EnvShape } from './types'

/** The stable event of the object message written when the validation fails. */
const VALIDATION_FAILED_EVENT = 'CONFIG_VALIDATION_FAILED'

/** The logger the validation failure is written to, under the module's own context. */
const logger = new Logger('BymaxConfig')

/**
 * The options the provider receives from the module: the module's reader has already dropped a hook
 * that was undefined or null, so what is left is a function or absent.
 */
type ProvidedOptions = Omit<BymaxConfigModuleOptions, 'onValidationError'> & {
  readonly onValidationError?: (issues: ReadonlyArray<ConfigIssue>) => unknown
}

/** What `util.inspect` prints for the configuration root, in place of its values. */
const REDACTED_ROOT = '[BymaxConfig: values redacted]'

/**
 * Make the configuration root print and serialize without its values.
 *
 * `console.log`, `util.format` and Nest's text `ConsoleLogger` render an object through
 * `util.inspect`, and the root holds every secret the application declared, so it carries a
 * `util.inspect.custom` marker. A JSON logger, or `JSON.stringify`, serializes through `toJSON`
 * when an object has one, so the root carries one that returns the declared namespace names and no
 * value, as `ConfigService` does. Both are defined with the defaults of `Object.defineProperty`:
 * not enumerable, not writable, not configurable. `Object.keys`, spread and equality therefore
 * exclude them, and so does a copy made by spread or `Object.assign`, whose serialization shows
 * the values again. A logger that spreads the enumerable keys of the root itself, as pino does
 * when it is handed as the merge object, prints the values too. It covers the root only: a
 * namespace printed or serialized directly shows its values. It is defined before the freeze, and
 * `assertNamespaces` keeps a namespace from taking the name `toJSON`. It also carries an own, non-enumerable
 * `then` of `undefined`, so that a `then` planted on `Object.prototype` is never found when a promise
 * resolves with the root.
 *
 * @param root - The validated output, not yet frozen.
 * @returns The same reference.
 */
function redactRoot<T extends object>(root: T): T {
  defineProperty(root, inspectCustom, bare({ value: () => REDACTED_ROOT }))
  defineProperty(
    root,
    'toJSON',
    bare({ value: () => ({ service: 'BymaxConfig', namespaces: keys(root) }) })
  )
  // Resolving a promise with the root reads its `then`, and the root inherits `Object.prototype`, so a
  // `then` planted there would answer for the configuration. An own `then` of `undefined` shadows it. An own
  // `then` the root already holds is a namespace of that name: the validation refuses a root whose own keys
  // are not exactly the declared namespaces, each an object held as a data property.
  if (ownDescriptor(root, 'then') === undefined) defineProperty(root, 'then', pin(undefined))
  return root
}

/**
 * `Object.defineProperty` as it was when the module loaded. The redaction of the root goes through it, so
 * that a replacement made later cannot leave the configuration printing its values.
 */
const defineProperty = Object.defineProperty

/** `Object.getOwnPropertyDescriptor` as it was when the module loaded, for the check of the root's own `then`. */
const ownDescriptor = Object.getOwnPropertyDescriptor

/** The symbol Node's `util.inspect` looks for, as it was when the module loaded, so that reassigning it later cannot leave the root printable. */
const inspectCustom = inspect.custom

/** `Object.keys` as it was when the module loaded, for the serializer of the root, which runs when a log line is written. */
const keys = Object.keys

/**
 * Run the observability hook, wait for it, and keep its failure from changing the outcome.
 *
 * The hook receives the collected issue list for custom reporting and may return a
 * promise. Whatever it throws or rejects with is attached to the validation error as its
 * non-enumerable `cause`, so the original {@link BymaxConfigValidationError} remains the
 * propagated failure, with the same class, code, issues and message, and the hook's
 * failure is still on record. Nothing here can reject.
 *
 * @param hook - The optional consumer-supplied reporting hook.
 * @param error - The validation error whose issues the hook receives.
 */
async function reportIssues(
  hook: ProvidedOptions['onValidationError'],
  error: BymaxConfigValidationError
): Promise<void> {
  if (hook === undefined) return
  try {
    await awaitHost(hook(error.issues))
  } catch (hookError) {
    // A refused host read already carries what the host threw as its cause, even `undefined`, and keeps it.
    if (!('cause' in error)) withCause(error, hookError)
  }
}

/**
 * Refuse an option that is set but is not a boolean.
 *
 * `undefined` and `null` mean the default and pass. The message names where the option was read, the
 * option and the type received, never the value.
 *
 * @param value - What the host passed for the option.
 * @param name - The option name, for the message.
 * @param where - The entry point that read it, for the message.
 * @throws {TypeError} When `value` is set and is not a boolean.
 */
export function assertBoolean(value: unknown, name: string, where: string): void {
  if (value === undefined || value === null || typeof value === 'boolean') return
  throw new TypeError(`${where}: ${name} must be a boolean, received ${typeof value}`)
}

/**
 * Validate the source against the schema, freeze the result, or throw.
 *
 * Resolves the source to the supplied record or `process.env`, runs exactly one
 * validation pass, and returns the deep-frozen typed output. A validation failure is
 * thrown as the aggregated error; the observability hook belongs to the provider factory,
 * which can wait for it, and this synchronous function never calls it.
 *
 * @typeParam TShape - The two-level schema shape.
 * @param options - The resolved module options (schema, source, strict).
 * @returns The validated, deep-frozen configuration output.
 * @throws {BymaxConfigValidationError} When the source fails the schema, when reading an option
 * throws (with what was thrown as its non-enumerable `cause`, unless what was thrown is an
 * error the library itself raised, which is rethrown as it is), when freezing the validated
 * result throws, or when a built-in the library calls is found replaced before the validation
 * or after it, with the count and no name or value.
 * @throws {TypeError} When `source` is present with the value `undefined` or `null`, which would
 * otherwise validate `process.env` in place of the source that failed to load, or when `strict` is set
 * and is not a boolean. `strict` is read once, so an accessor cannot pass this check and then answer
 * differently to the validation.
 * @example
 * ```typescript
 * const config = createValidatedConfig({ schema: envSchema });
 * config.server.port; // typed, validated, frozen
 * ```
 */
export function createValidatedConfig<TShape extends EnvShape>(
  options: Omit<BymaxConfigModuleOptions, 'schema' | 'onValidationError'> & {
    readonly schema: EnvSchema<TShape>
  }
): Readonly<EnvOutput<TShape>> {
  assertBuiltinsIntact()
  const read = guarded('reading the options', () => {
    const schema = readOption(options, 'schema')
    const source = readOption(options, 'source')
    const strict = readOption(options, 'strict')
    return {
      schema,
      source,
      strict,
      refused: (source === undefined || source === null) && hasOption(options, 'source')
    }
  })
  assertBoolean(read.strict, 'strict', 'createValidatedConfig')
  if (read.refused) {
    throw new TypeError(
      'BymaxConfigModule: source was provided but is undefined or null; omit the key to ' +
        'validate process.env, or pass the source that failed to load'
    )
  }
  const validated = validateEnvTracked(read.schema, read.source ?? process.env, {
    strict: read.strict === true
  })
  // Rules and getters of the source run inside the validation, and Zod collects its issues with built-ins:
  // one replaced there and still replaced now may have dropped an issue, so the result is not trusted.
  assertBuiltinsIntact(true)
  let frozen: Readonly<EnvOutput<TShape>>
  try {
    frozen = deepFreeze(redactRoot(validated.output))
  } catch (thrown) {
    throw libraryError([toWithheldIssue('freezing the validated configuration', thrown)])
  }
  // No host code runs after this scan. The freeze reads every leaf value, so a Proxy
  // or a getter among them runs host code, and an accessor it leaves on a shared prototype would answer
  // for the configuration.
  assertNoPrototypeAccessors('after the freeze')
  recordProvenance(frozen, validated.provenance)
  recordSchema(frozen, read.schema)
  return frozen
}

/**
 * Validate for the module: the same result as {@link createValidatedConfig}, and on a
 * validation failure the hook runs and is awaited before the aggregated error is rethrown, so the
 * promise it returns rejects. What Nest does with that rejection is Nest's: a promise of its own that
 * host code hijacked in the same turn can still swallow it.
 *
 * On a validation failure it writes one object message, the stable event and the number of issues
 * and never a value, before the hook runs.
 *
 * @param options - The resolved module options (schema, source, hook, strict).
 * @returns The validated, deep-frozen configuration output.
 * @throws {BymaxConfigValidationError} When {@link createValidatedConfig} throws it.
 * @throws {TypeError} When {@link createValidatedConfig} throws it.
 */
async function provideValidatedConfig(
  options: ProvidedOptions
): Promise<Readonly<EnvOutput<EnvShape>>> {
  try {
    return createValidatedConfig(options)
  } catch (error) {
    if (isLibraryError(error)) {
      // The Nest `Logger` forwards to a host-installed logger and drops what it returns, so only a
      // synchronous throw can reach this point; it must not replace the validation error or skip the hook.
      try {
        logger.error({
          event: VALIDATION_FAILED_EVENT,
          message: 'environment validation failed',
          issues: error.issues.length
        })
      } catch {
        // A faulty logger must never replace the failure it reports.
      }
      await tagged(reportIssues(readOption(options, 'onValidationError'), error))
    }
    throw error
  }
}

/**
 * Factory provider that registers the validated, frozen config under
 * {@link BYMAX_CONFIG}, injecting the resolved options via
 * {@link BYMAX_CONFIG_OPTIONS}.
 */
export const bymaxConfigProvider: FactoryProvider = bare({
  provide: BYMAX_CONFIG,
  useFactory: (options: ProvidedOptions) => tagged(provideValidatedConfig(options)),
  inject: [BYMAX_CONFIG_OPTIONS]
})

/**
 * The provenance of an injected configuration.
 *
 * A configuration this module did not validate, such as a fake that replaces {@link BYMAX_CONFIG} in a
 * test, has no record. The module still has to boot, because Nest builds every provider whether or not
 * anything injects it, so that case answers a record that names nothing: a consumer that needs the
 * declared names finds the set empty and refuses on its own.
 *
 * @param config - The configuration the {@link BYMAX_CONFIG} provider resolved.
 * @returns The record that validation made for it, or an empty one.
 */
function provenanceFor(config: unknown): ConfigProvenance {
  return provenanceOf(config) ?? buildProvenance([], mapOf([]))
}

/**
 * Factory provider that registers the provenance of the validated configuration under
 * {@link BYMAX_CONFIG_PROVENANCE}, read from the record the validation made for the object the
 * {@link BYMAX_CONFIG} provider resolved, so both describe one parse.
 */
export const bymaxConfigProvenanceProvider: FactoryProvider = bare({
  provide: BYMAX_CONFIG_PROVENANCE,
  useFactory: provenanceFor,
  inject: [BYMAX_CONFIG]
})
