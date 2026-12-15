/**
 * @fileoverview The capability contribution of this package, and its drift against the real
 * contract of `@bymax-one/nest-core`, which only the tests depend on.
 * @layer Test
 */

import 'reflect-metadata'

import { BymaxCoreModule } from '@bymax-one/nest-core'
import {
  BYMAX_CAPABILITY_CONTRACT_VERSION,
  BymaxCapabilityContributor
} from '@bymax-one/nest-core/capabilities'
import type {
  CapabilityContribution,
  ICapabilityContributor
} from '@bymax-one/nest-core/capabilities'
import { Injectable, Module } from '@nestjs/common'
import type { DynamicModule, INestApplication, Type } from '@nestjs/common'
import { ModulesContainer, NestFactory } from '@nestjs/core'
import { z } from 'zod'

import { version } from '../package.json'
import { BYMAX_CONFIG_CAPABILITIES, ConfigCapabilitiesContributor } from './config.capabilities'
import type {
  ConfigCapabilityContribution,
  ConfigCapabilityContributor
} from './config.capabilities'
import { BymaxConfigModule } from './config.module'
import { defineEnv } from './define-env'

/** `true` when each type is assignable to the other and both list the same members. */
type SameShape<A, B> = [A] extends [B]
  ? [B] extends [A]
    ? [keyof A] extends [keyof B]
      ? [keyof B] extends [keyof A]
        ? true
        : false
      : false
    : false
  : false

/** Compiles only while the local types and the real ones describe the same shapes. */
const SAME_SHAPES: [
  SameShape<ConfigCapabilityContribution, CapabilityContribution>,
  SameShape<
    ConfigCapabilityContribution['capabilities'][number],
    CapabilityContribution['capabilities'][number]
  >,
  SameShape<ConfigCapabilityContributor, ICapabilityContributor>
] = [true, true, true]

const SENTINEL = 'sentinel-7f3a9c'

const schema = defineEnv({ sentinelSection: z.object({ sentinelLeaf: z.string() }) })

const source = { SENTINEL_SECTION_SENTINEL_LEAF: SENTINEL }

/** Every metadata entry a class carries, by key. */
function metadataOf(target: object): Map<unknown, unknown> {
  return new Map(
    Reflect.getMetadataKeys(target).map((key) => [key, Reflect.getMetadata(key, target)])
  )
}

/** Boot an application from the given imports, run the check, and close it. */
async function withApp(
  imports: (DynamicModule | Type)[],
  check: (app: INestApplication) => void = () => {}
): Promise<void> {
  const root: Type = class Root {}
  const app = await NestFactory.create(
    { module: root, imports },
    { logger: false, abortOnError: false }
  )
  try {
    await app.init()
    check(app)
  } finally {
    await app.close()
  }
}

/** The contributor instances of every module of the application. */
function contributorsOf(app: INestApplication): ConfigCapabilitiesContributor[] {
  return [...app.get(ModulesContainer).values()].flatMap((module) =>
    [...module.providers.values()]
      .map(({ instance }) => instance)
      .filter(
        (instance): instance is ConfigCapabilitiesContributor =>
          instance instanceof ConfigCapabilitiesContributor
      )
  )
}

const register = (): DynamicModule => BymaxConfigModule.forRoot({ schema, source })

const core = (): DynamicModule => BymaxCoreModule.forRoot({ capabilities: { enabled: true } })

describe('the capability contract', () => {
  it('marks the contributor with the metadata the real decorator writes', () => {
    class Twin {}
    Injectable()(Twin)
    BymaxCapabilityContributor(BYMAX_CONFIG_CAPABILITIES)(Twin)

    expect(metadataOf(ConfigCapabilitiesContributor)).toEqual(metadataOf(Twin))
  })

  it('is written against the contract version of the real package', () => {
    const { contractVersion } = new ConfigCapabilitiesContributor().contributeCapabilities()

    expect(contractVersion).toBe(BYMAX_CAPABILITY_CONTRACT_VERSION)
  })

  it('has the types of the real package', () => {
    expect(SAME_SHAPES).toEqual([true, true, true])
  })
})

describe('the contribution', () => {
  it('lists exactly the names of the exported tuple, switched on and not public', () => {
    const contribution = new ConfigCapabilitiesContributor().contributeCapabilities()

    expect(BYMAX_CONFIG_CAPABILITIES).toEqual(['config'])
    expect(contribution).toEqual({
      contractVersion: 1,
      package: '@bymax-one/nest-config',
      version,
      capabilities: [{ name: 'config', isEnabled: true, isPublic: false }]
    })
  })

  it('is frozen at every level, as the tuple is', () => {
    const contribution = new ConfigCapabilitiesContributor().contributeCapabilities()

    expect(
      [
        BYMAX_CONFIG_CAPABILITIES,
        contribution,
        contribution.capabilities,
        contribution.capabilities[0]
      ].map((part) => Object.isFrozen(part))
    ).toEqual([true, true, true, true])
  })

  it('carries no configuration value, variable name or path of the loaded schema', async () => {
    await withApp([register()], (app) => {
      const text = JSON.stringify(contributorsOf(app)[0]?.contributeCapabilities())

      expect(text).toContain('"config"')
      expect(text).not.toContain(SENTINEL)
      expect(text).not.toMatch(/sentinel/i)
    })
  })
})

describe('the registration', () => {
  it.each([
    ['forRoot', register],
    [
      'forRootAsync',
      (): DynamicModule =>
        BymaxConfigModule.forRootAsync({ useFactory: () => ({ schema, source }) })
    ]
  ])('provides one contributor through %s', async (_name, registration) => {
    await withApp([registration()], (app) => {
      expect(contributorsOf(app)).toHaveLength(1)
    })
  })

  it('provides one contributor for two registrations, which the real core accepts', async () => {
    await withApp([register(), register(), core()], (app) => {
      expect(contributorsOf(app)).toHaveLength(1)
    })
  })

  it('is collected by the real core, which refuses a second claim of its name', async () => {
    @BymaxCapabilityContributor(['config'])
    @Injectable()
    class Rival implements ICapabilityContributor {
      public contributeCapabilities(): CapabilityContribution {
        return {
          contractVersion: BYMAX_CAPABILITY_CONTRACT_VERSION,
          package: 'rival',
          version: '1.0.0',
          capabilities: [{ name: 'config', isEnabled: true }]
        }
      }
    }
    @Module({ providers: [Rival] })
    class RivalModule {}

    await expect(withApp([register(), RivalModule, core()])).rejects.toThrow(
      'two capability contributors claim'
    )
  })
})
