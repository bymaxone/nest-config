/**
 * Integration tests for BymaxConfigModule next to Nest libraries that walk every provider.
 *
 * Layer: integration.
 * Goal: a library that discovers providers walks every instance, the options one among them. Prove that
 * a code-first GraphQL (Apollo) application boots and answers a query with `forRoot` and with each
 * `forRootAsync` form, that the scheduler, the event emitter and CQRS register their handlers beside
 * the module, and that the injected options still inherit nothing. GraphQL is the library that fails
 * on a provider with no `constructor`; the other three are regression rows that skip such a provider.
 * Mocks: none. Sources are in-test records; the real process environment is never read or mutated.
 * The GraphQL application listens on a loopback port the system picks.
 */

import { Injectable, Module } from '@nestjs/common'
import type { DynamicModule, INestApplication, Provider, Type } from '@nestjs/common'
import { ModulesContainer, NestFactory } from '@nestjs/core'
import { CommandBus, CommandHandler, CqrsModule } from '@nestjs/cqrs'
import type { ICommandHandler } from '@nestjs/cqrs'
import { EventEmitter2, EventEmitterModule, OnEvent } from '@nestjs/event-emitter'
import { Interval, ScheduleModule, SchedulerRegistry } from '@nestjs/schedule'
import { z } from 'zod'

import { BymaxConfigModule } from './config.module'
import type { BymaxConfigModuleOptions } from './config.options'
import { BYMAX_CONFIG, BYMAX_CONFIG_OPTIONS } from './config.tokens'
import { defineEnv } from './define-env'
import { ConfigErrorCode } from './errors'

// The declarations of the two GraphQL packages import optional peers that are not installed, which
// `skipLibCheck: false` refuses, so they are loaded with the signatures this spec uses.
const { GraphQLModule, Query, Resolver } = jest.requireActual<{
  GraphQLModule: { forRoot(options: object): DynamicModule }
  Query(returns: () => unknown): MethodDecorator
  Resolver(): ClassDecorator
}>('@nestjs/graphql')
const { ApolloDriver } = jest.requireActual<{ ApolloDriver: Type }>('@nestjs/apollo')

const schema = defineEnv({ app: z.object({ name: z.string() }) })

const OPTIONS: BymaxConfigModuleOptions = { schema, source: { APP_NAME: 'discovered' } }

/** The options source for `useClass` and `useExisting`, with the method the builder calls. */
@Injectable()
class OptionsFactory {
  public create(): BymaxConfigModuleOptions {
    return OPTIONS
  }
}

/** The module `useExisting` takes its factory from. */
@Module({ providers: [OptionsFactory], exports: [OptionsFactory] })
class OptionsFactoryModule {}

/** One field, so the code-first schema has something to answer. */
@Resolver()
class HelloResolver {
  @Query(() => String)
  public hello(): string {
    return 'hi'
  }
}

/** One scheduled job and one event handler for the two other discovery libraries. */
@Injectable()
class Handlers {
  public readonly received: string[] = []

  @Interval('heartbeat', 60_000)
  public beat(): void {
    this.received.push('beat')
  }

  @OnEvent('ping')
  public onPing(): void {
    this.received.push('ping')
  }
}

/** A command with one handler, which CQRS finds by discovery. */
class Ping {}

@CommandHandler(Ping)
class PingHandler implements ICommandHandler<Ping> {
  public async execute(): Promise<string> {
    return 'pong'
  }
}

/** Every way the module can be registered. */
const REGISTRATIONS: [string, () => DynamicModule][] = [
  ['forRoot', () => BymaxConfigModule.forRoot(OPTIONS)],
  ['useFactory', () => BymaxConfigModule.forRootAsync({ useFactory: () => OPTIONS })],
  ['useClass', () => BymaxConfigModule.forRootAsync({ useClass: OptionsFactory })],
  [
    'useExisting',
    () =>
      BymaxConfigModule.forRootAsync({
        imports: [OptionsFactoryModule],
        useExisting: OptionsFactory
      })
  ]
]

/** Boot an application from the given imports and providers, run the check, and close it. */
async function withApp(
  imports: DynamicModule[],
  providers: Provider[],
  check: (app: INestApplication) => Promise<void> | void
): Promise<void> {
  const root: Type = class Root {}
  const app = await NestFactory.create(
    { module: root, imports, providers },
    { logger: false, abortOnError: false }
  )
  try {
    await app.init()
    await check(app)
  } finally {
    await app.close()
  }
}

/** The tokens of the object providers that have no `constructor`, in any module of the app. */
function providersWithoutConstructor(app: INestApplication): string[] {
  return [...app.get(ModulesContainer).values()].flatMap((module) =>
    [...module.providers]
      .filter(([, { instance }]) => typeof instance === 'object' && instance !== null)
      .filter(([, { instance }]) => (instance as object).constructor === undefined)
      .map(([token]) => String(token))
  )
}

/** Send one query to the application over HTTP and return the parsed answer. */
async function askHello(app: INestApplication): Promise<unknown> {
  await app.listen(0, '127.0.0.1')
  const response = await fetch(`${await app.getUrl()}/graphql`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query: '{ hello }' })
  })
  return response.json()
}

describe.each(REGISTRATIONS)('BymaxConfigModule registered with %s', (_name, register) => {
  it('boots a code-first GraphQL application that answers a query', async () => {
    // GraphQL's explorers read `instance.constructor` of every provider while the app initializes.
    const graph = GraphQLModule.forRoot({ driver: ApolloDriver, autoSchemaFile: true })
    await withApp([register(), graph], [HelloResolver], async (app) => {
      expect(await askHello(app)).toEqual({ data: { hello: 'hi' } })
      expect(app.get(BYMAX_CONFIG, { strict: false })).toEqual({ app: { name: 'discovered' } })
      expect(providersWithoutConstructor(app)).toEqual([])
    })
  })

  it('boots beside the scheduler, the event emitter and CQRS, which register their handlers', async () => {
    const libraries = [ScheduleModule.forRoot(), EventEmitterModule.forRoot(), CqrsModule.forRoot()]
    await withApp([register(), ...libraries], [Handlers, PingHandler], async (app) => {
      app.get(EventEmitter2).emit('ping')

      expect(app.get(SchedulerRegistry).getIntervals()).toEqual(['heartbeat'])
      expect(app.get(Handlers).received).toEqual(['ping'])
      await expect(app.get(CommandBus).execute(new Ping())).resolves.toBe('pong')
    })
  })
})

describe.each(REGISTRATIONS.slice(1))('the options instance of %s', (_name, register) => {
  it('inherits nothing and lists only the options', async () => {
    // The own `constructor` is what discovery reads; it must not show as an option or be replaceable.
    await withApp([register()], [], (app) => {
      const options = app.get<object>(BYMAX_CONFIG_OPTIONS, { strict: false })

      expect(Object.getPrototypeOf(options)).toBeNull()
      expect(Object.keys(options)).toEqual(['schema', 'source'])
      expect(Object.getOwnPropertyDescriptor(options, 'constructor')).toEqual({
        value: Object,
        writable: false,
        enumerable: false,
        configurable: false
      })
    })
  })
})

/** Options that also carry a `constructor` of the host's own, listed like any other key. */
const WITH_CONSTRUCTOR = { ...OPTIONS, constructor: 'from the host' }

/** The same keys on an instance of a class, whose keys are not checked against the known options. */
class HostOptions {
  public readonly schema = schema
  public readonly source = { APP_NAME: 'discovered' }

  public constructor() {
    Object.defineProperty(this, 'constructor', { value: 'from the host', enumerable: true })
  }
}

/** The async registration whose factory resolves the given value. */
function resolving(options: object): DynamicModule {
  return BymaxConfigModule.forRootAsync({
    useFactory: () => options as BymaxConfigModuleOptions
  })
}

describe('host options that carry a constructor key', () => {
  it('are refused as an unknown key when they are a plain object', async () => {
    await expect(withApp([resolving(WITH_CONSTRUCTOR)], [], () => undefined)).rejects.toMatchObject(
      {
        issues: [{ path: 'constructor', variable: '(options)', code: ConfigErrorCode.UNKNOWN_KEY }]
      }
    )
  })

  it('do not reach the injected options when they are a class instance', async () => {
    await withApp([resolving(new HostOptions())], [], (app) => {
      const options = app.get<object>(BYMAX_CONFIG_OPTIONS, { strict: false })

      expect(Object.keys(options)).toEqual(['schema', 'source'])
      expect(Object.getOwnPropertyDescriptor(options, 'constructor')).toEqual({
        value: Object,
        writable: false,
        enumerable: false,
        configurable: false
      })
    })
  })
})
