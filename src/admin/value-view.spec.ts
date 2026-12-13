/**
 * What is shown of each kind of value.
 *
 * Layer: integration.
 * Goal: URL parts, lists, limits, values that cannot be represented, and every place a credential can
 * sit in a value declared plain or url.
 * Mocks: none. Sources are in-test records.
 */

import { z } from 'zod'

import { defineEnv } from '@bymax-one/nest-config'

import { bootAdmin } from '../__tests__/admin-boot'
import { ConfigDescriptionService } from './description.service'

/** The service of a booted application. */
const serviceFor = async (
  ...args: Parameters<typeof bootAdmin>
): Promise<ConfigDescriptionService> => (await bootAdmin(...args)).get(ConfigDescriptionService)

/**
 * A connection string of a database, joined here so that a secret scanner does not read this file as
 * holding one. Every value in it is made up.
 */
const dsn = (scheme: string, rest: string): string => `${scheme}:${rest}`

const list = z.string().transform((value) => value.split(' '))

const schema = defineEnv({
  app: z
    .object({
      target: z.string().optional().meta({ exposure: 'url' }),
      text: z.string().optional(),
      list: list.optional(),
      made: z.string().transform(makeValue).optional(),
      madeUrl: z.string().transform(makeValue).optional().meta({ exposure: 'url' })
    })
    .meta({ exposure: 'plain' })
})

/** A validated value of the kind the source text names. */
function makeValue(kind: string): unknown {
  const made: Record<string, unknown> = {
    object: { a: 1 },
    map: new Map([['a', 1]]),
    date: new Date(0),
    bigint: 1n,
    function: () => 1,
    symbol: Symbol('s'),
    nested: [['a']],
    holes: [null],
    nan: Number.NaN,
    infinite: [Number.POSITIVE_INFINITY],
    accessor: Object.defineProperty([1], 0, { get: () => 1 }),
    mixed: ['a', 1, true],
    number: 7,
    empty: []
  }
  return made[kind]
}

/** The description of one variable over one source value. */
async function of(
  name: string,
  value: string,
  limits: { maxValueLength?: number; maxListItems?: number } = {}
): Promise<unknown> {
  const service = await serviceFor(schema, { [name]: value }, limits)
  return service.describeVariable(name)
}

describe('a url leaf', () => {
  it('shows the protocol, host, port and path only', async () => {
    const described = await of(
      'APP_TARGET',
      dsn('postgresql', '//user:pass@db.internal:5432/app?sslmode=require&password=x#frag')
    )

    expect(described).toMatchObject({
      state: 'url',
      url: { protocol: 'postgresql:', host: 'db.internal', port: 5432, pathname: '/app' }
    })
    expect(Object.keys(described as object)).not.toContain('value')
  })

  it('shows no port and an empty path when the URL names neither', async () => {
    expect(await of('APP_TARGET', 'https://example.test/')).toMatchObject({
      url: { protocol: 'https:', host: 'example.test', port: null, pathname: '' }
    })
  })

  it.each([
    'not a url',
    dsn('jdbc:postgresql', '//user:pass@db/app'),
    'sqlserver://db;user=a;password=b',
    'https://db.internal/app;password=b',
    dsn('postgres', '//user:12/pa@db.internal/app')
  ])('masks %s as credentials', async (value) => {
    const described = await of('APP_TARGET', value)

    expect(described).toMatchObject({ state: 'masked', maskedReason: 'credentials' })
    expect(Object.keys(described as object)).not.toContain('url')
  })

  it('masks a value that is not a string as unrepresentable', async () => {
    expect(await of('APP_MADE_URL', 'number')).toMatchObject({
      state: 'masked',
      maskedReason: 'unrepresentable'
    })
  })

  it('stays a url with no parts when unset', async () => {
    const service = await serviceFor(schema, {})

    expect(service.describeVariable('APP_TARGET')).toEqual(
      expect.objectContaining({ state: 'url', isSet: false })
    )
    expect(Object.keys(service.describeVariable('APP_TARGET') ?? {})).not.toContain('url')
  })
})

describe('a password with an unencoded query or fragment delimiter', () => {
  it.each([
    ['APP_TARGET', 'redis://admin:9876?tail@cache.internal:6379'],
    ['APP_TARGET', 'redis://admin:9876#tail@cache.internal:6379'],
    ['APP_TARGET', 'https://token?tail@api.example.test'],
    ['APP_TEXT', dsn('postgres', '//user:p@hunter2?x@db.internal/app')],
    ['APP_TEXT', dsn('postgres', '//user:p@hunter2#x@db.internal/app')],
    ['APP_TARGET', 'redis://admin:9876/pw@db.internal/..'],
    ['APP_TARGET', 'https:admin:9876/pw@db.internal/%2e%2e'],
    ['APP_TARGET', String.raw`https://admin:9876\pw@db.internal\..`],
    ['APP_TEXT', dsn('postgres', '//user:p@hunter2/x@db.internal/..')]
  ])('masks %s holding %j', async (name, value) => {
    const described = await of(name, value)

    expect(described).toMatchObject({ state: 'masked', maskedReason: 'credentials' })
    expect(described).not.toHaveProperty('url')
  })
})

describe('a URL whose query or password puts an @ past the host', () => {
  /** Without userinfo, an `@` in the query and a token after it. */
  const atInQuery = 'http://h?x=a@b&token=S'
  /** An unencoded `/` in a password. */
  const slashInPassword = dsn('http', '//u:pa/ss@h/db')

  it.each([
    ['APP_TARGET', atInQuery],
    ['APP_TEXT', atInQuery],
    ['APP_LIST', atInQuery],
    ['APP_TARGET', slashInPassword],
    ['APP_TEXT', slashInPassword],
    ['APP_LIST', slashInPassword]
  ])('masks %s holding %j and shows none of it', async (name, value) => {
    const described = await of(name, value)

    expect(described).toMatchObject({ state: 'masked', maskedReason: 'credentials' })
    expect(JSON.stringify(described)).not.toMatch(/token=S|pa\/ss/)
  })
})

/** A split password whose `@` sits in a segment that parsing removes. */
const dotSegment = 'https://admin:9876/pw@db.internal/..'

/** The spellings the URL parser reads as the same text: it trims the ends and drops tabs and line breaks. */
const paddedSpellings = [
  ...[' ', '\t\n ', '\u0000\u001f'].map((lead) => lead + dotSegment),
  `${dotSegment}  `,
  ...Array.from({ length: dotSegment.indexOf('@') + 1 }, (_, at) =>
    ['\t', '\n', '\r'].map((gap) => dotSegment.slice(0, at) + gap + dotSegment.slice(at))
  ).flat()
]

describe('a split password spelled with characters the URL parser ignores', () => {
  it.each(paddedSpellings)('masks %j', async (value) => {
    const described = await of('APP_TARGET', value)

    expect(described).toMatchObject({ state: 'masked', maskedReason: 'credentials' })
    expect(described).not.toHaveProperty('url')
  })
})

describe('a credential written without //, under a plain leaf', () => {
  it.each([
    'user:hunter2hunter2@host:5432/db',
    'postgres:/u:hunter2@h/db',
    String.raw`postgres:\\u:hunter2@h/db`,
    'host=h user=u password=hunter2',
    ['Server=h', 'Uid=u', 'Pwd = hunter2', ''].join(';'),
    'AccountName=a;AccountKey=hunter2==',
    'https://h.test/a?token=hunter2'
  ])('masks %j alone and inside a list', async (value) => {
    const masked = { state: 'masked', maskedReason: 'credentials' }

    expect(await of('APP_TEXT', value)).toMatchObject(masked)
    expect(await of('APP_LIST', value.split(' ').join(''))).toMatchObject(masked)
  })

  it('shows an e-mail address that no : precedes', async () => {
    expect(await of('APP_TEXT', 'Bymax <no-reply@example.test>')).toMatchObject({ state: 'plain' })
  })
})

describe('a plain leaf', () => {
  it('shows a URL that carries userinfo in the url form', async () => {
    expect(await of('APP_TEXT', 'redis://:hunter22@cache:6379/0')).toMatchObject({
      state: 'url',
      url: { protocol: 'redis:', host: 'cache', port: 6379, pathname: '/0' }
    })
  })

  it('shows a URL without userinfo whole', async () => {
    expect(await of('APP_TEXT', 'https://example.test/a?b=1')).toMatchObject({
      state: 'plain',
      value: 'https://example.test/a?b=1'
    })
  })

  it.each([
    '//user:pass@host',
    dsn('jdbc:postgresql', '//user:pass@db/app'),
    'https://example.test/?next=https://u:p@h',
    'user=a //p@ss'
  ])('masks %s as credentials', async (value) => {
    expect(await of('APP_TEXT', value)).toMatchObject({
      state: 'masked',
      maskedReason: 'credentials'
    })
  })

  it('shows an @ that no // precedes', async () => {
    expect(await of('APP_TEXT', 'ops@example.test // on call')).toMatchObject({ state: 'plain' })
  })

  it('cuts a long string and says so', async () => {
    expect(await of('APP_TEXT', 'abcdef', { maxValueLength: 3 })).toMatchObject({
      value: 'abc',
      isTruncated: true
    })
  })

  it('does not mark a string of exactly the limit as cut', async () => {
    const described = await of('APP_TEXT', 'abc', { maxValueLength: 3 })

    expect(described).toMatchObject({ value: 'abc' })
    expect(Object.keys(described as object)).not.toContain('isTruncated')
  })

  it('looks for credentials before cutting', async () => {
    const value = `${'a'.repeat(40)}//user:pass@host`

    expect(await of('APP_TEXT', value, { maxValueLength: 8 })).toMatchObject({
      maskedReason: 'credentials'
    })
  })

  it('cuts to 256 characters and 50 items by default', async () => {
    expect(await of('APP_TEXT', 'x'.repeat(257))).toMatchObject({ value: 'x'.repeat(256) })
    expect(await of('APP_LIST', Array.from({ length: 51 }, () => 'i').join(' '))).toMatchObject({
      value: Array.from({ length: 50 }, () => 'i'),
      isTruncated: true
    })
  })
})

describe('a plain list', () => {
  it('shows its items', async () => {
    const described = await of('APP_LIST', 'a b', { maxListItems: 2 })

    expect(described).toMatchObject({ state: 'plain', value: ['a', 'b'] })
    expect(Object.keys(described as object)).not.toContain('isTruncated')
  })

  it('cuts long lists and long items', async () => {
    expect(await of('APP_LIST', 'abcd b c', { maxListItems: 2, maxValueLength: 2 })).toMatchObject({
      value: ['ab', 'b'],
      isTruncated: true
    })
    expect(await of('APP_LIST', 'abcd', { maxValueLength: 2 })).toMatchObject({
      value: ['ab'],
      isTruncated: true
    })
  })

  it.each(['a https://u:p@h/x', 'a //u:p@h'])('masks the whole list %j', async (value) => {
    expect(await of('APP_LIST', value, { maxListItems: 1 })).toMatchObject({
      state: 'masked',
      maskedReason: 'credentials'
    })
  })

  it('shows strings, numbers and booleans', async () => {
    expect(await of('APP_MADE', 'mixed')).toMatchObject({ value: ['a', 1, true] })
  })
})

describe('a value that is no plain value', () => {
  it.each([
    'object',
    'map',
    'date',
    'bigint',
    'function',
    'symbol',
    'nested',
    'holes',
    'nan',
    'infinite',
    'accessor'
  ])('masks %s as unrepresentable', async (kind) => {
    expect(await of('APP_MADE', kind)).toMatchObject({
      state: 'masked',
      maskedReason: 'unrepresentable'
    })
  })

  it('shows a number made by a transform', async () => {
    expect(await of('APP_MADE', 'number')).toMatchObject({ state: 'plain', value: 7 })
  })
})

describe('where the shape of a value decides', () => {
  it('counts an empty list as unset', async () => {
    expect(await of('APP_MADE', 'empty')).toMatchObject({ state: 'plain', isSet: false })
  })

  it('shows a short list as exactly its items', async () => {
    const described = (await of('APP_LIST', 'a b')) as { value: unknown }

    expect(described.value).toStrictEqual(['a', 'b'])
  })

  it('does not call an item of exactly the limit truncated', async () => {
    const described = await of('APP_LIST', 'ab', { maxValueLength: 2 })

    expect(described).toMatchObject({ value: ['ab'] })
    expect(Object.keys(described as object)).not.toContain('isTruncated')
  })

  it('shows the URL form of a URL whose userinfo is a user name alone', async () => {
    expect(await of('APP_TEXT', 'https://user@h.test/p')).toMatchObject({
      state: 'url',
      url: { host: 'h.test', pathname: '/p' }
    })
  })

  it('shows a text whose @ comes before its first colon', async () => {
    expect(await of('APP_TEXT', 'me@:x')).toMatchObject({ state: 'plain', value: 'me@:x' })
  })

  it('masks a URL that carries an @ in its path and has no authority', async () => {
    expect(await of('APP_TARGET', 'mailto:ops@example.test')).toMatchObject({
      state: 'masked',
      maskedReason: 'credentials'
    })
  })
})
