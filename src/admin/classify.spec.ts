/**
 * Unit tests of the schema-only classification.
 *
 * Layer: unit.
 * Goal: each rung of the ladder wins over the ones below it, and a schema that validation would refuse
 * to read is refused here too.
 * Mocks: none.
 */

import { z } from 'zod'

import { BymaxConfigValidationError, defineEnv } from '@bymax-one/nest-config'

import { classifyLeaves, findUnclassifiedLeaves, inspectSchema } from './classify'

const schema = defineEnv({
  server: z
    .object({
      port: z.coerce.number().default(3000),
      signingKey: z.string().optional().meta({ exposure: 'plain' }),
      hidden: z.string().optional().meta({ exposure: 'masked' }),
      home: z.string().optional().meta({ exposure: 'url' }),
      pin: z.string().optional().meta({ secret: true })
    })
    .meta({ exposure: 'plain' }),
  vault: z.object({ path: z.string().optional() }).meta({ secret: true }),
  app: z.object({ name: z.string().optional() })
})

describe('classifyLeaves', () => {
  it('applies the first rung that fits each leaf', () => {
    const verdicts = classifyLeaves(schema).map(({ variable, isSecret, state, maskedReason }) => [
      variable,
      isSecret,
      state,
      maskedReason
    ])

    expect(verdicts).toEqual([
      ['SERVER_PORT', false, 'plain', undefined],
      ['SERVER_SIGNING_KEY', true, 'masked', 'secret_name'],
      ['SERVER_HIDDEN', false, 'masked', 'declared'],
      ['SERVER_HOME', false, 'url', undefined],
      ['SERVER_PIN', true, 'masked', 'secret'],
      ['VAULT_PATH', true, 'masked', 'secret'],
      ['APP_NAME', false, 'masked', 'unclassified']
    ])
  })

  it('names each leaf by path and variable', () => {
    expect(classifyLeaves(schema)[0]).toEqual({
      path: 'server.port',
      variable: 'SERVER_PORT',
      isSecret: false,
      state: 'plain'
    })
  })

  it('lets no declaration narrow the marker rule', () => {
    const exempting = defineEnv({
      auth: z.object({ token: z.string().meta({ exposure: 'plain' }) }).meta({ exposure: 'plain' })
    })

    expect(classifyLeaves(exempting)[0]).toMatchObject({
      isSecret: true,
      maskedReason: 'secret_name'
    })
  })

  it('lists the leaves that nothing classifies', () => {
    expect(findUnclassifiedLeaves(schema)).toEqual([{ path: 'app.name', variable: 'APP_NAME' }])
  })

  it.each([
    ['secret', { secret: 'yes' }],
    ['exposure', { exposure: 'public' }],
    ['env', { env: 1 }]
  ])('refuses a schema whose meta %s validation refuses', (_key, metadata) => {
    const broken = defineEnv({ app: z.object({ name: z.string().meta(metadata) }) })

    expect(() => classifyLeaves(broken)).toThrow(BymaxConfigValidationError)
    expect(() => findUnclassifiedLeaves(broken)).toThrow(BymaxConfigValidationError)
  })
})

describe('inspectSchema, with metadata keys planted on the root prototype', () => {
  const planted = { exposure: 'plain', group: 'planted', title: 'planted', description: 'planted' }

  beforeEach(() => {
    for (const [name, value] of Object.entries(planted)) {
      Object.defineProperty(Object.prototype, name, { configurable: true, value })
    }
  })

  afterEach(() => {
    for (const name of Object.keys(planted)) Reflect.deleteProperty(Object.prototype, name)
  })

  it('reads none of them for a namespace and a leaf that declare nothing', () => {
    const [namespace] = inspectSchema(defineEnv({ app: z.object({ name: z.string() }) }))

    expect([
      namespace?.leaves[0]?.classification.maskedReason,
      namespace?.leaves[0]?.description,
      namespace?.metadata.group,
      namespace?.metadata.title,
      namespace?.metadata.description
    ]).toEqual(['unclassified', undefined, undefined, undefined, undefined])
  })
})

describe('what classifyLeaves refuses before it classifies', () => {
  const schema = defineEnv({ app: z.object({ name: z.string() }) })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('refuses two leaves that read one variable', () => {
    const collided = defineEnv({
      app: z.object({ name: z.string(), other: z.string().meta({ env: 'APP_NAME' }) })
    })

    expect(() => classifyLeaves(collided)).toThrow(BymaxConfigValidationError)
  })

  it('refuses a replaced built-in', () => {
    jest.spyOn(String.prototype, 'split').mockReturnValue([])

    expect(() => classifyLeaves(schema)).toThrow(/built-ins/)
  })

  it('says it was reading the schema when the read throws', () => {
    const throwing = new Proxy(schema, {
      get: () => {
        throw new Error('unreadable')
      }
    })

    expect(() => classifyLeaves(throwing)).toThrow(/reading the schema/)
  })
})
