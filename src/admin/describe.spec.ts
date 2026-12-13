/**
 * Behaviour of the description of a booted configuration.
 *
 * Layer: integration.
 * Goal: what each kind of leaf and value is described as, the counts, the groups and the limits.
 * Mocks: none. Sources are in-test records.
 */

import { z } from 'zod'

import { defineEnv } from '@bymax-one/nest-config'

import { bootAdmin } from '../__tests__/admin-boot'
import { describeConfiguration } from './describe'
import { ConfigDescriptionService } from './description.service'

/** The service of a booted application. */
const serviceFor = async (
  ...args: Parameters<typeof bootAdmin>
): Promise<ConfigDescriptionService> => (await bootAdmin(...args)).get(ConfigDescriptionService)

const schema = defineEnv({
  server: z
    .object({
      port: z.coerce.number().default(3000),
      name: z.string().default('app').meta({ description: 'Shown name' }),
      label: z.string().optional(),
      debug: z.stringbool().default(false),
      empty: z.string().default(''),
      nothing: z.string().nullable().default(null)
    })
    .meta({ exposure: 'plain', title: 'Server', description: 'The listener', group: 'runtime' }),
  queue: z
    .object({ workers: z.coerce.number().default(2) })
    .meta({ exposure: 'plain', group: 'jobs' }),
  cache: z
    .object({ ttl: z.coerce.number().default(60) })
    .meta({ exposure: 'plain', group: 'runtime', title: 'Ignored', description: 'Ignored' }),
  misc: z.object({ note: z.string().default('n') })
})

describe('describeConfig', () => {
  it('describes a plain value, set and defaulted or supplied', async () => {
    const service = await serviceFor(schema, { SERVER_PORT: '3000' })

    expect(service.describeVariable('SERVER_PORT')).toEqual({
      name: 'SERVER_PORT',
      path: 'server.port',
      group: 'runtime',
      isSecret: false,
      isSet: true,
      isDefault: false,
      state: 'plain',
      value: 3000
    })
    expect(service.describeVariable('SERVER_NAME')).toMatchObject({
      isDefault: true,
      value: 'app',
      description: 'Shown name'
    })
    expect(service.describeVariable('SERVER_DEBUG')).toMatchObject({ isSet: true, value: false })
  })

  it('leaves out the value of an unset variable and never calls it a default', async () => {
    const service = await serviceFor(schema, { SERVER_LABEL: '' })

    for (const name of ['SERVER_LABEL', 'SERVER_EMPTY', 'SERVER_NOTHING']) {
      const variable = service.describeVariable(name)
      expect(variable).toMatchObject({ isSet: false, isDefault: false, state: 'plain' })
      expect(Object.keys(variable ?? {})).not.toContain('value')
    }
  })

  it('counts a source value that is an empty string as not supplied', async () => {
    const service = await serviceFor(schema, { SERVER_PORT: '' })

    expect(service.describeVariable('SERVER_PORT')).toMatchObject({ isSet: true, isDefault: true })
  })

  it('orders groups by their first namespace and merges a shared one', async () => {
    const { groups } = (await serviceFor(schema, {})).describeConfig()

    expect(groups.map(({ name, title, description }) => [name, title, description])).toEqual([
      ['runtime', 'Server', 'The listener'],
      ['jobs', undefined, undefined],
      ['misc', undefined, undefined]
    ])
    expect(groups[0]?.variables.map((variable) => variable.name).slice(-2)).toEqual([
      'SERVER_NOTHING',
      'CACHE_TTL'
    ])
    expect(Object.keys(groups[1] ?? {})).toEqual(['name', 'variables'])
  })

  it('takes a title and a description from a later namespace when the first has none', async () => {
    const later = defineEnv({
      first: z.object({ a: z.string().default('a') }).meta({ group: 'shared' }),
      second: z
        .object({ b: z.string().default('b') })
        .meta({ group: 'shared', title: 'Later', description: 'Said later' })
    })

    const { groups } = (await serviceFor(later, {})).describeConfig()

    expect(groups[0]).toMatchObject({ title: 'Later', description: 'Said later' })
  })

  it('counts the variables', async () => {
    const counted = defineEnv({
      app: z.object({
        secretSet: z.string().default('s').meta({ secret: true }),
        secretUnset: z.string().optional().meta({ secret: true }),
        open: z.string().default('o').meta({ exposure: 'plain' }),
        unknown: z.string().optional()
      })
    })

    const { totals } = (await serviceFor(counted, { APP_OPEN: 'x' })).describeConfig()

    expect(totals).toEqual({ variables: 4, secrets: 2, secretsSet: 1, masked: 3, onDefault: 1 })
  })

  it('returns one deep-frozen object', async () => {
    const service = await serviceFor(schema, {})
    const first = service.describeConfig()

    expect(service.describeConfig()).toBe(first)
    expect(service.describeVariable('SERVER_PORT')).toBe(first.groups[0]?.variables[0])
    expect([
      Object.isFrozen(first),
      Object.isFrozen(first.groups),
      Object.isFrozen(first.groups[0]?.variables[0]),
      Object.isFrozen(first.totals)
    ]).toEqual([true, true, true, true])
  })

  it('says nothing about source variables the schema does not declare', async () => {
    const service = await serviceFor(schema, { UNDECLARED_THING: 'undeclared-value' })

    expect(JSON.stringify(service.describeConfig())).not.toMatch(/undeclared/i)
    expect(service.describeVariable('UNDECLARED_THING')).toBeUndefined()
  })

  it.each([
    'SERVER_MISSING',
    'server_port',
    'SERVER PORT',
    'SERVER_PORT\n',
    'A'.repeat(129),
    '__proto__',
    'constructor',
    ''
  ])('returns undefined for the name %j', async (name) => {
    const service = await serviceFor(schema, {})

    expect(service.describeVariable(name)).toBeUndefined()
  })

  it('returns undefined, without throwing, for a name that is not a string', async () => {
    const service = await serviceFor(schema, {})
    const lookup = service.describeVariable.bind(service) as (name: unknown) => unknown

    expect([lookup(undefined), lookup(null), lookup(Symbol('x')), lookup(['SERVER_PORT'])]).toEqual(
      [undefined, undefined, undefined, undefined]
    )
  })

  it('describes every variable of a schema without the new metadata as masked', async () => {
    const bare = defineEnv({
      app: z.object({ a: z.string().default('a'), b: z.number().optional() })
    })

    const { totals } = (await serviceFor(bare, {})).describeConfig()

    expect(totals).toMatchObject({ variables: 2, masked: 2, secrets: 0 })
  })

  it('describes a variable renamed by meta env under its source name', async () => {
    const renamed = defineEnv({
      db: z.object({ url: z.string().meta({ env: 'DATABASE_URL', exposure: 'plain' }) })
    })

    const service = await serviceFor(renamed, { DATABASE_URL: 'primary' })

    expect(service.describeVariable('DATABASE_URL')).toMatchObject({
      path: 'db.url',
      isDefault: false,
      value: 'primary'
    })
  })
})

describe('describeConfiguration, with group text planted on the root prototype', () => {
  const planted = ['title', 'description']

  beforeEach(() => {
    for (const name of planted) {
      Object.defineProperty(Object.prototype, name, { configurable: true, value: 'planted' })
    }
  })

  afterEach(() => {
    for (const name of planted) Reflect.deleteProperty(Object.prototype, name)
  })

  it('keeps the title and the description a namespace declares for its group', () => {
    const declared = defineEnv({
      app: z.object({}).meta({ title: 'Server', description: 'The listener' })
    })

    const { description } = describeConfiguration(
      declared,
      { app: {} },
      { declared: new Set(), supplied: new Set() },
      { maxValueLength: 256, maxListItems: 50 }
    )

    expect([description.groups[0]?.title, description.groups[0]?.description]).toEqual([
      'Server',
      'The listener'
    ])
  })
})

describe('the names describeVariable looks up', () => {
  it('answers undefined for a declared variable longer than 128 characters', async () => {
    const long = 'A'.repeat(129)
    const moduleRef = await bootAdmin(
      defineEnv({ app: z.object({ name: z.string().default('n').meta({ env: long }) }) }),
      {}
    )
    const service = moduleRef.get(ConfigDescriptionService)

    expect(service.describeConfig().groups[0]?.variables[0]?.name).toBe(long)
    expect(service.describeVariable(long)).toBeUndefined()
  })
})
