/**
 * Table tests of the secret-name rule.
 *
 * Layer: unit.
 * Goal: every marker matches in the position it counts in, and the names that only resemble one do not.
 * Mocks: none.
 */

import {
  hasSecretMarker,
  SECRET_NAME_MARKERS_ANYWHERE,
  SECRET_NAME_MARKERS_LAST
} from './secret-markers'

describe('hasSecretMarker', () => {
  it.each(SECRET_NAME_MARKERS_ANYWHERE.map((marker) => [marker]))(
    'matches %s first, in the middle and last',
    (marker) => {
      expect([
        hasSecretMarker(`${marker}_X`),
        hasSecretMarker(`A_${marker}_X`),
        hasSecretMarker(`A_${marker}`),
        hasSecretMarker(marker)
      ]).toEqual([true, true, true, true])
    }
  )

  it.each(SECRET_NAME_MARKERS_LAST.map((marker) => [marker]))(
    'matches %s as the last token only',
    (marker) => {
      expect([
        hasSecretMarker(`A_${marker}`),
        hasSecretMarker(marker),
        hasSecretMarker(`${marker}_A`),
        hasSecretMarker(`A_${marker}_B`)
      ]).toEqual([true, true, false, false])
    }
  )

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

  it.each(['PASS2X', 'PA2SS'])(
    'keeps the digits inside a word, so %s carries no marker',
    (name) => {
      expect(hasSecretMarker(name)).toBe(false)
    }
  )
})
