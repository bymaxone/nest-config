/**
 * Registration of the admin module.
 *
 * Layer: integration.
 * Goal: both registration methods, the scope of the service, every refusal at boot, and that the
 * configurations the testing entry produces can be described.
 * Mocks: none.
 */

import { Inject, Injectable, Module } from '@nestjs/common'
import type { DynamicModule, ModuleMetadata } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { z } from 'zod'

import {
  BYMAX_CONFIG,
  BymaxConfigModule,
  BymaxConfigValidationError,
  defineEnv
} from '@bymax-one/nest-config'
import type { ConfigIssue, EnvSchema } from '@bymax-one/nest-config'
import { configTestingModule, createTestConfig } from '@bymax-one/nest-config/testing'

import * as root from '../index'
import { BymaxConfigAdminModule } from './admin.module'
import type { BymaxConfigAdminForRootOptions } from './admin.module-definition'
import { BYMAX_CONFIG_ADMIN_OPTIONS } from './admin.options'
import { ConfigDescriptionService } from './description.service'

const envSchema = defineEnv({
  app: z.object({ name: z.string().default('app') }).meta({ exposure: 'plain' })
})
const schema = envSchema as EnvSchema

const config = (): DynamicModule => BymaxConfigModule.forRoot({ schema, source: {} })

/** Compile the modules. */
const compile = (...imports: NonNullable<ModuleMetadata['imports']>) =>
  Test.createTestingModule({ imports }).compile()

/** The issues a registration is refused with. */
async function refusalOf(options: unknown): Promise<ReadonlyArray<ConfigIssue>> {
  const registration = BymaxConfigAdminModule.forRoot(options as BymaxConfigAdminForRootOptions)
  const failure: unknown = await compile(config(), registration).then(
    () => undefined,
    (thrown: unknown) => thrown
  )
  expect(failure).toBeInstanceOf(BymaxConfigValidationError)
  return (failure as BymaxConfigValidationError).issues
}

@Injectable()
class Consumer {
  public constructor(
    @Inject(ConfigDescriptionService) public readonly service: ConfigDescriptionService
  ) {}
}

@Module({ providers: [Consumer] })
class ConsumerModule {}

describe('BymaxConfigAdminModule', () => {
  it('provides the service and its options token', async () => {
    const moduleRef = await compile(config(), BymaxConfigAdminModule.forRoot({ schema }))

    expect(moduleRef.get(ConfigDescriptionService).describeVariable('APP_NAME')).toMatchObject({
      value: 'app'
    })
    expect(moduleRef.get(BYMAX_CONFIG_ADMIN_OPTIONS)).toMatchObject({ schema })
  })

  it('registers from a factory, and takes null for an absent limit', async () => {
    const registration = BymaxConfigAdminModule.forRootAsync({
      useFactory: () => ({ schema, maxValueLength: 2, maxListItems: null })
    })

    const moduleRef = await compile(config(), registration)

    expect(moduleRef.get(ConfigDescriptionService).describeVariable('APP_NAME')).toMatchObject({
      value: 'ap'
    })
  })

  it('is scoped to the importing module unless isGlobal is true', async () => {
    await expect(
      compile(config(), BymaxConfigAdminModule.forRoot({ schema }), ConsumerModule)
    ).rejects.toThrow(/ConfigDescriptionService/)

    const global = BymaxConfigAdminModule.forRoot({ schema, isGlobal: true })
    const moduleRef = await compile(config(), global, ConsumerModule)

    expect(moduleRef.get(Consumer, { strict: false }).service).toBeDefined()
  })

  it.each(['forRoot', 'forRootAsync'] as const)(
    'refuses an isGlobal that is no boolean in %s',
    (method) => {
      const register = BymaxConfigAdminModule[method].bind(BymaxConfigAdminModule) as (
        options: unknown
      ) => unknown

      expect(() => register({ schema, isGlobal: 'yes', useFactory: () => ({ schema }) })).toThrow(
        `BymaxConfigAdminModule.${method}`
      )
    }
  )

  it('fails to resolve without BymaxConfigModule', async () => {
    await expect(compile(BymaxConfigAdminModule.forRoot({ schema }))).rejects.toThrow(
      /BYMAX_CONFIG/
    )
  })

  it('is not imported by the root module', async () => {
    const moduleRef = await compile(config())

    expect(() => moduleRef.get(ConfigDescriptionService, { strict: false })).toThrow(
      /ConfigDescriptionService/
    )
    expect(Object.keys(root)).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/Admin|Description/)])
    )
  })
})

describe('refusals at boot', () => {
  it.each([
    ['maxValueLength', 0],
    ['maxValueLength', 4097],
    ['maxValueLength', 1.5],
    ['maxValueLength', '10'],
    ['maxListItems', 0],
    ['maxListItems', 1001]
  ])('refuses %s = %j', async (name, value) => {
    const issues = await refusalOf({ schema, [name]: value })

    expect(issues).toEqual([
      expect.objectContaining({ path: name, variable: '(options)', code: 'BYMAX_CONFIG_INVALID' })
    ])
  })

  it('accepts the limits at both ends', async () => {
    for (const limits of [
      { maxValueLength: 1, maxListItems: 1 },
      { maxValueLength: 4096, maxListItems: 1000 }
    ]) {
      await expect(
        compile(config(), BymaxConfigAdminModule.forRoot({ schema, ...limits }))
      ).resolves.toBeDefined()
    }
  })

  it.each([[undefined], [null], ['schema'], [{}], [{ shape: null }]])(
    'refuses %j as a schema',
    async (value) => {
      expect(await refusalOf({ schema: value })).toEqual([
        expect.objectContaining({ path: 'schema', message: expect.stringContaining('defineEnv') })
      ])
    }
  )

  it('refuses a misspelled option, with every other problem', async () => {
    const issues = await refusalOf({ schema, maxValueLenght: 1, maxListItems: 0 })

    expect(issues.map((issue) => [issue.path, issue.code])).toEqual([
      ['maxValueLenght', 'BYMAX_CONFIG_UNKNOWN_KEY'],
      ['maxListItems', 'BYMAX_CONFIG_INVALID']
    ])
  })

  it.each([
    [null, 'null'],
    [5, 'number']
  ])('refuses %j from an options factory', async (value, kind) => {
    const registration = BymaxConfigAdminModule.forRootAsync({
      useFactory: jest.fn().mockReturnValue(value)
    })

    await expect(compile(config(), registration)).rejects.toThrow(`received ${kind}`)
  })

  it('refuses an equal schema that is not the validating object', async () => {
    const equal = defineEnv({ app: z.object({ name: z.string().default('app') }) })

    expect(await refusalOf({ schema: equal })).toEqual([
      expect.objectContaining({
        path: 'schema',
        variable: '(options)',
        message: expect.stringContaining('the same object that validated BYMAX_CONFIG')
      })
    ])
  })

  // Rows are built inside the test: a table evaluated while the file is collected runs the library
  // outside any test, where a mutant that throws is a runtime error rather than a failed assertion.
  it.each([
    ['a hand-written value', (): unknown => ({ app: { name: 'hand' } })],
    ['a copy of a validated one', (): unknown => ({ ...createTestConfig(envSchema) })]
  ])('refuses %s as BYMAX_CONFIG', async (_label, build) => {
    const value = build()
    const builder = Test.createTestingModule({
      imports: [config(), BymaxConfigAdminModule.forRoot({ schema })]
    })

    await expect(builder.overrideProvider(BYMAX_CONFIG).useValue(value).compile()).rejects.toThrow(
      /carries no validation record/
    )
  })
})

describe('the testing entry', () => {
  it('can be described when registered with configTestingModule', async () => {
    const moduleRef = await compile(
      configTestingModule(envSchema, { app: { name: 'testing' } }),
      BymaxConfigAdminModule.forRoot({ schema })
    )

    expect(moduleRef.get(ConfigDescriptionService).describeVariable('APP_NAME')).toMatchObject({
      value: 'testing'
    })
  })

  it('can be described when createTestConfig overrides BYMAX_CONFIG', async () => {
    const value = createTestConfig(envSchema, { app: { name: 'overridden' } })
    const moduleRef = await Test.createTestingModule({
      imports: [config(), BymaxConfigAdminModule.forRoot({ schema })]
    })
      .overrideProvider(BYMAX_CONFIG)
      .useValue(value)
      .compile()

    expect(moduleRef.get(ConfigDescriptionService).describeVariable('APP_NAME')).toMatchObject({
      value: 'overridden'
    })
  })
})

describe('what a refusal says', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  /** Register statically with options of any shape. */
  const register = (options: unknown): DynamicModule =>
    BymaxConfigAdminModule.forRoot(options as BymaxConfigAdminForRootOptions)

  /** Register with options the factory builds once the configuration and its provenance exist. */
  const withFactory = (useFactory: () => unknown) =>
    compile(
      config(),
      BymaxConfigAdminModule.forRootAsync({
        inject: [BYMAX_CONFIG, root.BYMAX_CONFIG_PROVENANCE],
        useFactory: useFactory as () => BymaxConfigAdminForRootOptions
      })
    )

  it('names the range of a refused limit', async () => {
    const [issue] = await refusalOf({ schema, maxValueLength: 0 })

    expect(issue?.message).toBe('must be an integer from 1 to 4096')
  })

  it('files an unknown option under the options, and says it is ignored', async () => {
    const [issue] = await refusalOf({ schema, extra: 1 })

    expect(issue).toMatchObject({
      variable: '(options)',
      message: expect.stringContaining('a misspelled option is ignored')
    })
  })

  it('names isGlobal when it is not a boolean', () => {
    expect(() => register({ schema, isGlobal: 'yes' })).toThrow(/isGlobal must be a boolean/)
  })

  it('leaves options that are not an object to the refusal at boot', async () => {
    expect(() => register(undefined)).not.toThrow()
    await expect(withFactory(() => null)).rejects.toThrow('received null')
  })

  it('refuses a replaced built-in before it reads the options', async () => {
    const registration = withFactory(() => {
      jest.spyOn(String.prototype, 'split').mockReturnValue([])
      return { schema, maxValueLength: 0 }
    })

    await expect(registration).rejects.toThrow(/built-ins/)
  })

  it('says it was reading the options when the read throws', async () => {
    const throwing = new Proxy(
      {},
      {
        ownKeys: () => {
          throw new Error('unreadable')
        }
      }
    )

    await expect(withFactory(() => throwing)).rejects.toThrow(
      /reading the options of BymaxConfigAdminModule/
    )
  })

  it('says it was describing the configuration when a value cannot be read', async () => {
    const unreadable = z.string().transform(
      () =>
        new Proxy([], {
          get: (target, property) => {
            if (property === 'length') throw new Error('unreadable')
            return Reflect.get(target, property) as unknown
          }
        })
    )
    const broken = defineEnv({
      app: z.object({ name: unreadable }).meta({ exposure: 'plain' })
    }) as EnvSchema

    await expect(
      compile(
        BymaxConfigModule.forRoot({ schema: broken, source: { APP_NAME: 'x' } }),
        BymaxConfigAdminModule.forRoot({ schema: broken })
      )
    ).rejects.toThrow(/describing the configuration/)
  })
})
