/**
 * @fileoverview BymaxConfigModule: the dynamic module consumers import once via
 * `forRoot` / `forRootAsync`. It extends the generated ConfigurableModuleClass,
 * inheriting the `isGlobal` extra mapping, and augments each returned definition
 * with the validated, deep-frozen BYMAX_CONFIG provider and the typed
 * ConfigService accessor, so the config is produced (and validation runs) as
 * part of module resolution and both surfaces are exported for consumers.
 * @layer Module
 */

import { Module } from '@nestjs/common'
import type { DynamicModule, Provider } from '@nestjs/common'

import { assertBuiltinsIntact } from './builtins'
import { includes, pin, tagged } from './captured'
import { ConfigCapabilitiesModule } from './config.capabilities'
import { ConfigurableModuleClass } from './config.module-definition'
import type {
  BymaxConfigForRootAsyncOptions,
  BymaxConfigForRootOptions
} from './config.module-definition'
import type { BymaxConfigModuleOptions } from './config.options'
import {
  assertBoolean,
  bymaxConfigProvenanceProvider,
  bymaxConfigProvider
} from './config.providers'
import { ConfigService } from './config.service'
import { BYMAX_CONFIG, BYMAX_CONFIG_OPTIONS, BYMAX_CONFIG_PROVENANCE } from './config.tokens'
import { guarded, guardedResolve } from './env-validator'
import { ConfigErrorCode, libraryError } from './errors'
import { bare, hasOption, readOption } from './option-read'

/** Taken when the module loads, so a later replacement is not followed. */
const defineProperty = Object.defineProperty
const objectIntrinsic = Object

/**
 * Append items to a possibly-absent module-definition list.
 *
 * The builder returns `providers` populated and `exports` absent, so both the
 * present-list and absent-list cases occur; this normalizes each to a fresh
 * array with the items appended.
 *
 * @typeParam TItem - The element type of the list.
 * @param list - The existing list, or undefined when the builder omitted it.
 * @param items - The items to append.
 * @returns A new array containing the existing items followed by `items`.
 */
function appendTo<TItem>(list: readonly TItem[] | undefined, ...items: TItem[]): TItem[] {
  return list === undefined ? [...items] : [...list, ...items]
}

/**
 * Drop the entries whose value is undefined or null.
 *
 * An own option key set to undefined or null means "use the default", so the key must be absent
 * for the builder's default to apply.
 *
 * @typeParam TValues - The shape of the values.
 * @param values - Options read from the host's object.
 * @returns The same entries without the undefined and null ones.
 */
function withoutNullish<TValues extends object>(values: TValues): Partial<TValues> {
  const kept = Object.entries(values).filter(([, value]) => value !== undefined && value !== null)
  return bare(Object.fromEntries(kept) as Partial<TValues>)
}

/**
 * Refuse a registration argument that is not an object.
 *
 * The message names the method and the type of what was passed, never the value: a primitive handed
 * over by mistake can be a secret.
 *
 * @param options - What the host passed as the whole argument.
 * @param method - The registration method, for the message.
 * @throws {TypeError} When `options` is not an object.
 */
function assertOptionsObject(options: unknown, method: string): void {
  if (typeof options === 'object' && options !== null) return
  throw new TypeError(
    `BymaxConfigModule.${method}: options must be an object, received ${options === null ? 'null' : typeof options}`
  )
}

/** The options of the options token, which `forRoot` and the factory of `forRootAsync` supply. */
const MODULE_OPTION_KEYS: readonly string[] = ['schema', 'source', 'onValidationError', 'strict']

/** What `forRoot` reads: the options of the token and the `isGlobal` extra. */
const FOR_ROOT_OPTION_KEYS: readonly string[] = [...MODULE_OPTION_KEYS, 'isGlobal']

/** The options `forRootAsync` itself reads, besides the ones its factory returns. */
const ASYNC_OPTION_KEYS: readonly string[] = [
  'useFactory',
  'useClass',
  'useExisting',
  'inject',
  'imports',
  'provideInjectionTokensFrom',
  'isGlobal'
]

/**
 * Refuse a registration argument that holds a key the entry point does not read.
 *
 * Such a key is dropped, so a misspelled `strict` would leave validation laxer without a word. Only a
 * plain object is examined, by the keys it lists: an instance of a class keeps its own fields, which
 * are not options, and its options are read by name from its accessors. The issues name each key,
 * never a value.
 *
 * @param options - What the host passed or its factory returned, already known to be an object.
 * @param known - The keys the entry point reads.
 * @param method - The registration method, for the message.
 * @throws {BymaxConfigValidationError} When the object lists a key outside `known`.
 */
function assertKnownOptions(options: object, known: readonly string[], method: string): void {
  const unknown = guarded(`reading the options of ${method}`, () => {
    const prototype = Object.getPrototypeOf(options) as object | null
    // Plain: no prototype, or one that ends the chain.
    const plain = prototype === null || Object.getPrototypeOf(prototype) === null
    return plain ? Object.keys(options).filter((key) => !includes(known, key)) : []
  })
  if (unknown.length === 0) return
  throw libraryError(
    unknown.map((key) => ({
      path: key,
      variable: '(options)',
      code: ConfigErrorCode.UNKNOWN_KEY,
      message: `is not an option of BymaxConfigModule.${method}; a misspelled option is ignored`
    }))
  )
}

/**
 * Refuse a validation hook that is set but is not a function.
 *
 * `undefined` and `null` mean no hook. The message names where the option was read and the type
 * received, never the value.
 *
 * @param hook - What the host passed for `onValidationError`.
 * @param where - The entry point that read it, for the message.
 * @throws {TypeError} When `hook` is set and is not a function.
 */
function assertHook(hook: unknown, where: string): void {
  if (hook === undefined || hook === null || typeof hook === 'function') return
  throw new TypeError(`${where}: onValidationError must be a function, received ${typeof hook}`)
}

/**
 * Read the options the module hands to the options token, by property access, so options held by an
 * object whose properties are accessors on its prototype (a class instance) are read instead of
 * lost to a copy of its own keys. Whatever else a class instance holds stays behind.
 *
 * `source` is the one option whose undefined or null is not a default: a `source` key that is
 * present is passed on as it is, so the provider refuses it instead of falling back to the process
 * environment, which would validate the wrong environment after a failed load.
 *
 * @param options - The options a host passed, or its factory returned.
 * @param method - The registration method, for the message of a refused argument.
 * @returns A plain object holding the options the module reads.
 */
function readModuleOptions(
  options: BymaxConfigModuleOptions,
  method: string,
  known: readonly string[] = MODULE_OPTION_KEYS
): BymaxConfigModuleOptions {
  assertOptionsObject(options, method)
  assertKnownOptions(options, known, method)
  const { schema, source, onValidationError, strict, keyed } = guarded(
    `reading the options of ${method}`,
    () => {
      const held = {
        schema: readOption(options, 'schema'),
        source: readOption(options, 'source'),
        onValidationError: readOption(options, 'onValidationError'),
        strict: readOption(options, 'strict')
      }
      // The value decides first: options held by a Proxy with only a get trap answer `in` with nothing.
      // The key is asked about only when its value is undefined, to tell a key set to undefined (refused)
      // from an absent one (the process environment).
      return { ...held, keyed: held.source !== undefined || hasOption(options, 'source') }
    }
  )
  assertBoolean(strict, 'strict', `BymaxConfigModule.${method}`)
  assertHook(onValidationError, `BymaxConfigModule.${method}`)
  const read: BymaxConfigModuleOptions = bare({
    schema,
    ...withoutNullish({ onValidationError, strict })
  })
  if (keyed) Object.assign(read, { source })
  return read
}

/**
 * Read the synchronous registration options the module understands: the options of the token and
 * the `isGlobal` extra.
 *
 * @param options - The options a host passed to `forRoot`.
 * @returns A plain object the builder can copy.
 */
function readRegistration(options: BymaxConfigForRootOptions): BymaxConfigForRootOptions {
  assertBuiltinsIntact()
  const read = readModuleOptions(options, 'forRoot', FOR_ROOT_OPTION_KEYS)
  const isGlobal = guarded('reading isGlobal', () => readOption(options, 'isGlobal'))
  assertBoolean(isGlobal, 'isGlobal', 'BymaxConfigModule.forRoot')
  return bare({ ...read, ...withoutNullish({ isGlobal }) })
}

/**
 * Wrap the factory of the options provider so what it resolves passes through the same reader as the
 * options of `forRoot`, whichever of a factory, a class or an existing provider produced it.
 *
 * @param provider - A provider of a generated definition.
 * @returns The provider, with the options provider's factory wrapped.
 */
function readOptionsOf(provider: Provider): Provider {
  if (Reflect.get(provider, 'provide') !== BYMAX_CONFIG_OPTIONS) return provider
  const factory = Reflect.get(provider, 'useFactory')
  if (typeof factory !== 'function') return provider
  const wrapped = bare({
    ...provider,
    useFactory: (...args: unknown[]) =>
      tagged(
        (async (): Promise<BymaxConfigModuleOptions> => {
          assertBuiltinsIntact()
          const { value } = await tagged(
            guardedResolve('reading what the options factory returned', () => factory(...args))
          )
          const read = readModuleOptions(value as BymaxConfigModuleOptions, 'forRootAsync')
          // What this factory resolves is a provider instance, and `@nestjs/graphql` reads the `constructor`
          // of every provider instance while it starts: it throws on one that has none.
          defineProperty(read, 'constructor', pin(objectIntrinsic))
          return read
        })()
      )
  })
  return wrapped as Provider
}

/**
 * Read the asynchronous registration options the module understands, by property access.
 *
 * @param options - The options a host passed to `forRootAsync`.
 * @returns A plain object the builder can copy.
 */
function readAsyncRegistration(
  options: BymaxConfigForRootAsyncOptions
): BymaxConfigForRootAsyncOptions {
  assertBuiltinsIntact()
  assertOptionsObject(options, 'forRootAsync')
  assertKnownOptions(options, ASYNC_OPTION_KEYS, 'forRootAsync')
  const {
    useFactory,
    useClass,
    useExisting,
    inject,
    imports,
    provideInjectionTokensFrom,
    isGlobal
  } = guarded('reading the options of forRootAsync', () => ({
    useFactory: readOption(options, 'useFactory'),
    useClass: readOption(options, 'useClass'),
    useExisting: readOption(options, 'useExisting'),
    inject: readOption(options, 'inject'),
    imports: readOption(options, 'imports'),
    provideInjectionTokensFrom: readOption(options, 'provideInjectionTokensFrom'),
    isGlobal: readOption(options, 'isGlobal')
  }))
  assertBoolean(isGlobal, 'isGlobal', 'BymaxConfigModule.forRootAsync')
  return withoutNullish({
    useFactory,
    useClass,
    useExisting,
    inject,
    imports,
    provideInjectionTokensFrom,
    isGlobal
  })
}

/**
 * NestJS dynamic module exposing typed, validated environment configuration.
 *
 * Import it once (typically in `AppModule`) with `forRoot` for a static schema
 * or `forRootAsync` when the source is resolved through other providers. It is
 * global by default; pass `isGlobal: false` to scope it to a submodule. Either
 * entry point registers and exports the frozen {@link BYMAX_CONFIG} provider.
 *
 * @example
 * ```typescript
 * @Module({ imports: [BymaxConfigModule.forRoot({ schema: envSchema })] })
 * export class AppModule {}
 * ```
 */
@Module({})
export class BymaxConfigModule extends ConfigurableModuleClass {
  /**
   * Register the module synchronously from a static schema.
   *
   * @param options - The module options plus the optional `isGlobal` extra.
   * @returns The dynamic module augmented with the frozen config provider.
   */
  public static override forRoot(options: BymaxConfigForRootOptions): DynamicModule {
    return BymaxConfigModule.withConfigProvider(super.forRoot(readRegistration(options)))
  }

  /**
   * Register the module asynchronously, resolving options through a factory.
   *
   * @param options - The async options with `useFactory` and explicit `inject`.
   * @returns The dynamic module augmented with the frozen config provider.
   */
  public static override forRootAsync(options: BymaxConfigForRootAsyncOptions): DynamicModule {
    return BymaxConfigModule.withConfigProvider(super.forRootAsync(readAsyncRegistration(options)))
  }

  /**
   * Append the config provider and typed accessor to a generated definition.
   *
   * Registers the frozen {@link BYMAX_CONFIG} provider and the {@link ConfigService}
   * accessor (which injects that token), then exports both so consumers can
   * inject either the raw frozen object or the typed service. It also imports the module that
   * describes this package to a host that collects capability contributions.
   *
   * @param definition - The dynamic module produced by the builder base class.
   * @returns A definition that provides and exports {@link BYMAX_CONFIG} and
   * {@link ConfigService}.
   */
  private static withConfigProvider(definition: DynamicModule): DynamicModule {
    return bare({
      ...definition,
      imports: appendTo(definition.imports, ConfigCapabilitiesModule),
      providers: appendTo(
        definition.providers?.map(readOptionsOf),
        bymaxConfigProvider,
        bymaxConfigProvenanceProvider,
        ConfigService
      ),
      exports: appendTo(definition.exports, BYMAX_CONFIG, BYMAX_CONFIG_PROVENANCE, ConfigService)
    })
  }
}
