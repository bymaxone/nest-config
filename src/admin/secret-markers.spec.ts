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

  it.each(['API_KEYS_ENABLED', 'STORAGE_ACCESS_KEY_ID', 'ACCESS_TOKEN_TTL_SECONDS', 'KEY_PREFIX'])(
    'does not match %s',
    (name) => {
      expect(hasSecretMarker(name)).toBe(false)
    }
  )

  it('compares whole tokens, case-sensitively', () => {
    expect([
      hasSecretMarker('SECRETARY_NAME'),
      hasSecretMarker('MONKEY'),
      hasSecretMarker('jwt_secret')
    ]).toEqual([false, false, false])
  })

  it('exports lists that cannot be changed', () => {
    expect([
      Object.isFrozen(SECRET_NAME_MARKERS_ANYWHERE),
      Object.isFrozen(SECRET_NAME_MARKERS_LAST)
    ]).toEqual([true, true])
  })
})
