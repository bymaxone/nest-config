/**
 * Table tests of the secret-name rule.
 *
 * Layer: unit.
 * Goal: every marker matches in the position it counts in, and the names that only resemble one do not.
 * Mocks: none.
 */

import {
  COPY_WORDS,
  hasSecretMarker,
  SECRET_NAME_MARKERS_ANYWHERE,
  SECRET_NAME_MARKERS_LAST
} from './secret-markers'

// Written out rather than read from the exported lists: a test title built from a value under test
// is renamed by a mutant of that value, and the merge of a sharded mutation run refuses the name.
const ANYWHERE = [
  'SECRET',
  'SECRETS',
  'PASSWORD',
  'PASSWORDS',
  'PASSWD',
  'PASS',
  'PWD',
  'PASSPHRASE',
  'PEPPER',
  'SALT',
  'CREDENTIAL',
  'CREDENTIALS',
  'PRIVATE',
  'AUTH',
  'DSN',
  'CONNECTION_STRING',
  'CONNECTIONSTRING'
]

const LAST = ['KEY', 'KEYS', 'TOKEN', 'TOKENS']

describe('hasSecretMarker', () => {
  it.each(ANYWHERE)('matches %s first, in the middle and last', (marker) => {
    expect([
      hasSecretMarker(`${marker}_X`),
      hasSecretMarker(`A_${marker}_X`),
      hasSecretMarker(`A_${marker}`),
      hasSecretMarker(marker)
    ]).toEqual([true, true, true, true])
  })

  it.each(LAST)('matches %s as the last token only', (marker) => {
    expect([
      hasSecretMarker(`A_${marker}`),
      hasSecretMarker(marker),
      hasSecretMarker(`${marker}_A`),
      hasSecretMarker(`A_${marker}_B`)
    ]).toEqual([true, true, false, false])
  })

  it.each([
    'JWT_SECRET',
    'JWT_SECRET_PREVIOUS',
    'SMTP_PASSWORD',
    'STORAGE_SECRET_ACCESS_KEY',
    'MFA_ENCRYPTION_KEY',
    'MFA_PREVIOUS_ENCRYPTION_KEYS',
    'METRICS_AUTH_TOKEN',
    'API_KEY_PEPPER'
  ])('matches %s', (name) => {
    expect(hasSecretMarker(name)).toBe(true)
  })

  it.each(['A', ''])(
    'reads no character planted past the end of a name, such as "%s"',
    (planted) => {
      const name = 'API_KEY'
      const past = [name.length, name.length + 1]
      for (const index of past) {
        Object.defineProperty(Object.prototype, index, { configurable: true, value: planted })
      }
      try {
        expect(hasSecretMarker(name)).toBe(true)
      } finally {
        for (const index of past) Reflect.deleteProperty(Object.prototype, index)
      }
    }
  )

  it('takes no word from before the first when every word names a copy', () => {
    Object.defineProperty(Object.prototype, '-1', { configurable: true, value: 'KEY' })
    try {
      expect(hasSecretMarker('OLD')).toBe(false)
    } finally {
      Reflect.deleteProperty(Object.prototype, '-1')
    }
  })

  it.each(['API_KEYS_ENABLED', 'STORAGE_ACCESS_KEY_ID', 'ACCESS_TOKEN_TTL_SECONDS', 'KEY_PREFIX'])(
    'does not match %s',
    (name) => {
      expect(hasSecretMarker(name)).toBe(false)
    }
  )

  it.each([
    'DB_PASS',
    'DB_PWD',
    'SENTRY_DSN',
    'DB_CONNECTION_STRING',
    'APP_CONNECTIONSTRING',
    'APIKEY',
    'JWTSECRET',
    'JWT_KEY_CURRENT',
    'SIGNING_KEY_PREVIOUS_2',
    'HASH_SALT',
    'REDIS_AUTH',
    'db_password',
    'api-key',
    'smtp.password',
    'API_KEY2',
    'JWT_SECRET2',
    'SMTP_PASSWORD1',
    'DB_PWD01',
    'TOKEN2_PREVIOUS'
  ])('matches the spelling %s', (name) => {
    expect(hasSecretMarker(name)).toBe(true)
  })

  it.each([
    'SECRETARY_NAME',
    'AUTHOR_NAME',
    'PASSIVE_MODE',
    'KEY_ROTATION_DAYS',
    'CURRENT',
    '',
    '__'
  ])('does not match %j, which ends no word with a marker that counts there', (name) => {
    expect(hasSecretMarker(name)).toBe(false)
  })

  it('exports exactly the markers tested here', () => {
    expect([SECRET_NAME_MARKERS_ANYWHERE, SECRET_NAME_MARKERS_LAST]).toStrictEqual([ANYWHERE, LAST])
  })

  it('exports lists that cannot be changed', () => {
    expect([
      Object.isFrozen(SECRET_NAME_MARKERS_ANYWHERE),
      Object.isFrozen(SECRET_NAME_MARKERS_LAST)
    ]).toEqual([true, true])
  })
})

describe('copy words and digits', () => {
  it.each(['CURRENT', 'PREVIOUS', 'NEXT', 'OLD', 'NEW'])(
    'reads the word before a trailing %s',
    (copy) => {
      expect(hasSecretMarker(`API_KEY_${copy}`)).toBe(true)
    }
  )

  // A version word says which copy of a value a name holds, joined to its number or before it.
  it.each([
    'API_KEY_V2',
    'JWT_KEY_V2',
    'TOKEN_V10',
    'API_KEY_V_2',
    'api-key.v2',
    'KEY_V2_PREVIOUS',
    'KEY_PREVIOUS_V2',
    'KEY_V_2_3',
    'KEYS_V_2_CURRENT',
    'APIKEY_V02'
  ])('reads the word before the version in %s', (name) => {
    expect(hasSecretMarker(name)).toBe(true)
  })

  // Only `V` with digits is a version: not `V` alone, not one glued to a word, not another word.
  it.each([
    'API_KEY_V',
    'API_KEY_V_',
    'API_KEY_V_CURRENT',
    'API_KEY_V_CURRENT_2',
    'API_KEY_V_V2',
    'API_KEYV2',
    'API_KEY_V2B',
    'API_KEY_2V',
    'API_KEY_REV_2',
    'API_KEY_VERSION',
    'V2'
  ])('finds no marker in %s', (name) => {
    expect(hasSecretMarker(name)).toBe(false)
  })

  // Only a word takes a place in the text the anywhere markers are read from.
  it.each(['CONNECTION__STRING', 'CONNECTION_2_STRING', 'connection-.string'])(
    'reads the two words of a marker as neighbours in %s',
    (name) => {
      expect(hasSecretMarker(name)).toBe(true)
    }
  )

  it.each(['PASS2X', 'PA2SS'])(
    'keeps the digits inside a word, so %s carries no marker',
    (name) => {
      expect(hasSecretMarker(name)).toBe(false)
    }
  )
})

// The `Stryker disable` directives of secret-markers.ts call four mutants equivalent. Each puts
// mixed-case text ending in no upper-case letter where a word is read, which holds only while these
// tables look like this.
describe('what the equivalent mutants rest on', () => {
  it('writes every marker and copy word in upper case, so none matches the text a mutant adds', () => {
    const words = [...SECRET_NAME_MARKERS_ANYWHERE, ...SECRET_NAME_MARKERS_LAST, ...COPY_WORDS]

    expect(words.filter((word) => !/^[A-Z]+(_[A-Z]+)*$/.test(word))).toEqual([])
  })

  it('ends no copy word with a last-word marker, so a prefixed copy word stays unmarked', () => {
    const marked = COPY_WORDS.filter((copy) =>
      SECRET_NAME_MARKERS_LAST.some((marker) => copy.endsWith(marker))
    )

    expect(marked).toEqual([])
  })
})
