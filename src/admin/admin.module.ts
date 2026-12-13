/**
 * @fileoverview BymaxConfigAdminModule: registers ConfigDescriptionService for an application that
 * wires it. It adds no controller and no guard.
 * @layer Module
 */

import { Module } from '@nestjs/common'
import type { DynamicModule, FactoryProvider, Provider } from '@nestjs/common'

import {
  assertBoolean,
  assertBuiltinsIntact,
  bare,
  BYMAX_CONFIG,
  BYMAX_CONFIG_PROVENANCE,
  ConfigErrorCode,
  guarded,
  libraryError,
  schemaOf
} from '@bymax-one/nest-config/internal'
import type { ConfigProvenance, EnvSchema } from '@bymax-one/nest-config/internal'

import { ConfigurableModuleClass } from './admin.module-definition'
import type {
  BymaxConfigAdminForRootAsyncOptions,
  BymaxConfigAdminForRootOptions
} from './admin.module-definition'
import { BYMAX_CONFIG_ADMIN_OPTIONS, readAdminOptions } from './admin.options'
import { describeConfiguration } from './describe'
import { ConfigDescriptionService } from './description.service'

/**
 * Refuse a schema other than the one that validated the configuration. A different object with the
 * same variables and without their `secret` marks would describe a secret in clear.
 */
function assertValidatingSchema(config: unknown, schema: EnvSchema): void {
  const validating = schemaOf(config)
  if (validating === schema) return
  throw libraryError([
    {
      path: 'schema',
      variable: '(options)',
      code: ConfigErrorCode.INVALID,
      message:
        validating === undefined
          ? 'BYMAX_CONFIG carries no validation record; it must be the object BymaxConfigModule, configTestingModule or createTestConfig produced, not a copy or a hand-written value'
          : 'the `schema` option of BymaxConfigAdminModule must be the same object that validated BYMAX_CONFIG'
    }
  ])
}

/** Build the service, and the whole description with it, while the module initialises. */
function createDescriptionService(
  config: object,
  provenance: ConfigProvenance,
  options: unknown
): ConfigDescriptionService {
  assertBuiltinsIntact()
  const { schema, limits } = readAdminOptions(options)
  assertValidatingSchema(config, schema)
  return new ConfigDescriptionService(
    guarded('describing the configuration', () =>
      describeConfiguration(schema, config, provenance, limits)
    )
  )
}

const descriptionProvider: FactoryProvider = bare({
  provide: ConfigDescriptionService,
  useFactory: createDescriptionService,
  inject: [BYMAX_CONFIG, BYMAX_CONFIG_PROVENANCE, BYMAX_CONFIG_ADMIN_OPTIONS]
})

/** Add the service to a generated definition, and export it. */
function withService(definition: DynamicModule): DynamicModule {
  return bare({
    ...definition,
    // The generated definition always lists the options provider and exports nothing.
    providers: [...(definition.providers as Provider[]), descriptionProvider],
    exports: [ConfigDescriptionService]
  })
}

/** Refuse an `isGlobal` that is not a boolean, naming the method. */
function checked<TOptions extends { readonly isGlobal?: unknown }>(
  options: TOptions,
  method: string
): TOptions {
  assertBoolean(options?.isGlobal, 'isGlobal', `BymaxConfigAdminModule.${method}`)
  return options
}

/**
 * NestJS dynamic module that describes the validated configuration.
 *
 * Import it beside a global `BymaxConfigModule`, passing the same schema object. It is scoped to the
 * importing module unless `isGlobal` is true.
 *
 * @example
 * ```typescript
 * imports: [
 *   BymaxConfigModule.forRoot({ schema: envSchema }),
 *   BymaxConfigAdminModule.forRoot({ schema: envSchema })
 * ]
 * ```
 */
@Module({})
export class BymaxConfigAdminModule extends ConfigurableModuleClass {
  /**
   * Register the module with static options.
   *
   * @param options - The options plus the optional `isGlobal` extra.
   * @returns The dynamic module providing {@link ConfigDescriptionService}.
   */
  public static override forRoot(options: BymaxConfigAdminForRootOptions): DynamicModule {
    return withService(super.forRoot(checked(options, 'forRoot')))
  }

  /**
   * Register the module with options resolved by a factory, a class or an existing provider.
   *
   * @param options - The async options.
   * @returns The dynamic module providing {@link ConfigDescriptionService}.
   */
  public static override forRootAsync(options: BymaxConfigAdminForRootAsyncOptions): DynamicModule {
    return withService(super.forRootAsync(checked(options, 'forRootAsync')))
  }
}
