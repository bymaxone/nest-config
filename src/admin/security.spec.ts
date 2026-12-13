/**
 * The three guarantees of the admin subpath, each over generated cases.
 *
 * Layer: integration, security.
 * Goal: a secret never leaves; userinfo, query and fragment never leave through a URL that carries
 * credentials or is declared url; an unclassified leaf is masked. Nothing a host passes exempts a
 * marked name, and no built-in replaced after load changes what is shown.
 * Mocks: none, apart from the replaced built-ins, which are restored.
 */

import { z } from 'zod'

import { defineEnv } from '@bymax-one/nest-config'

import { bootAdmin } from '../__tests__/admin-boot'
import { classifyLeaves } from './classify'
import { ConfigDescriptionService } from './description.service'

/** The service of a booted application. */
const serviceFor = async (
  ...args: Parameters<typeof bootAdmin>
): Promise<ConfigDescriptionService> => (await bootAdmin(...args)).get(ConfigDescriptionService)

const SENTINEL = 'Zq7xVn2Lp9Ks4Wd8Rt3Yb6Hm1Jc5Fg0'
const list = z.string().transform((value) => value.split(','))

/** Everything the service can say, as one text. */
function everything(service: ConfigDescriptionService): string {
  const whole = service.describeConfig()
  const each = whole.groups.flatMap((group) =>
    group.variables.map((variable) => service.describeVariable(variable.name))
  )
  return JSON.stringify([whole, each])
}

/** Every run of eight characters of a text. */
const runs = (text: string): string[] =>
  Array.from({ length: text.length - 7 }, (_unused, at) => text.slice(at, at + 8))

describe('a secret never leaves', () => {
  it('shows no eight characters of a secret or marked value', async () => {
    const declared = z.object({
      pin: z.string().meta({ secret: true }),
      pins: list.meta({ secret: true }),
      apiKey: z.string().meta({ exposure: 'plain' }),
      signingKeys: list.meta({ exposure: 'plain' }),
      dbPassword: z.string().meta({ exposure: 'url' })
    })
    const schema = defineEnv({
      auth: declared.meta({ exposure: 'plain' }),
      vault: z.object({ path: z.string(), more: list }).meta({ secret: true })
    })
    const source = Object.fromEntries(
      classifyLeaves(schema).map(({ variable }) => [variable, SENTINEL])
    )

    const text = everything(await serviceFor(schema, source))

    expect(runs(SENTINEL).filter((run) => text.includes(run))).toEqual([])
  })
})

describe('userinfo, query and fragment never leave a URL with credentials', () => {
  const [user, pass, query, fragment] = ['userSENTINEL', 'passSENTINEL', 'qSENTINEL', 'fSENTINEL']
  const address = `https://${user}:${pass}@host.test/p?t=${query}#${fragment}`
  const schema = defineEnv({
    open: z
      .object({
        one: z.string(),
        many: list,
        link: z.string().meta({ exposure: 'url' }),
        fallback: z.string().default(address)
      })
      .meta({ exposure: 'plain' }),
    linked: z.object({
      one: z.string().meta({ exposure: 'url' }),
      many: list.meta({ exposure: 'plain' })
    })
  })

  it('shows none of the four parts', async () => {
    const service = await serviceFor(schema, {
      OPEN_ONE: address,
      OPEN_MANY: `a,${address}`,
      OPEN_LINK: address,
      LINKED_ONE: address,
      LINKED_MANY: address
    })

    const text = everything(service)

    expect([user, pass, query, fragment].filter((part) => text.includes(part))).toEqual([])
    expect(text).toContain('host.test')
  })
})

describe('an unclassified leaf is masked', () => {
  const kinds = [
    z.string().default(SENTINEL),
    z.coerce.number().default(918273645),
    z.stringbool().default(true),
    list.default([SENTINEL]),
    z.string().optional()
  ]

  it('gives every unannotated leaf neither a value nor URL parts', async () => {
    const shape = Object.fromEntries(
      Array.from({ length: 30 }, (_unused, at) => [`leaf${at}`, kinds[at % kinds.length]!])
    )
    const service = await serviceFor(defineEnv({ any: z.object(shape) }), {})

    const variables = service.describeConfig().groups.flatMap((group) => group.variables)

    expect(variables).toHaveLength(30)
    for (const variable of variables) {
      expect(variable).toMatchObject({ state: 'masked', maskedReason: 'unclassified' })
      expect(Object.keys(variable)).not.toEqual(expect.arrayContaining(['value']))
      expect(Object.keys(variable)).not.toEqual(expect.arrayContaining(['url']))
    }
    expect(everything(service)).not.toContain(SENTINEL)
    expect(everything(service)).not.toContain('918273645')
  })
})

describe('nothing exempts a marked name', () => {
  it('masks it under every admin option and declaration', async () => {
    const schema = defineEnv({
      auth: z.object({ token: z.string().meta({ exposure: 'plain' }) }).meta({ exposure: 'plain' })
    })

    const service = await serviceFor(
      schema,
      { AUTH_TOKEN: SENTINEL },
      { maxValueLength: 4096, maxListItems: 1000, isGlobal: true }
    )

    expect(service.describeVariable('AUTH_TOKEN')).toMatchObject({ maskedReason: 'secret_name' })
    expect(everything(service)).not.toContain(SENTINEL)
  })
})

describe('a declaration that would exempt a secret', () => {
  it.each([
    ['secret: false', { secret: false }],
    ['secret with exposure plain', { secret: true, exposure: 'plain' }]
  ])('refuses %s at boot', async (_label, metadata) => {
    const schema = defineEnv({ auth: z.object({ token: z.string().meta(metadata) }) })

    await expect(serviceFor(schema, { AUTH_TOKEN: SENTINEL })).rejects.toThrow(/meta\(\{ secret/)
  })
})

describe('built-ins replaced after load', () => {
  const schema = defineEnv({
    app: z.object({ link: z.string() }).meta({ exposure: 'plain' })
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('refuses to boot with a replaced string or array method', async () => {
    jest.spyOn(String.prototype, 'split').mockReturnValue([])

    await expect(serviceFor(schema, { APP_LINK: 'a' })).rejects.toThrow(/built-ins/)
  })

  it('still finds userinfo when the URL getters are replaced', async () => {
    jest.spyOn(URL.prototype, 'password', 'get').mockReturnValue('')
    jest.spyOn(URL.prototype, 'username', 'get').mockReturnValue('')

    const service = await serviceFor(schema, { APP_LINK: `https://u:${SENTINEL}@h.test/` })

    jest.restoreAllMocks()
    expect(service.describeVariable('APP_LINK')).toMatchObject({ state: 'url' })
    expect(everything(service)).not.toContain(SENTINEL)
  })
})
