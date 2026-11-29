/**
 * @fileoverview A built-in replaced by host code while a validation runs: a rule replaces one that the
 * library or Zod reads live, and these tests pin how the boot ends. It is refused, with the issues of the
 * source or with the refusal of the check that runs after the validation, and nothing it throws carries a
 * value of the source. Zod collects its issues with built-ins too, so an upgrade of Zod that changes which
 * ones it reads changes a row of the matrix here.
 * @layer Test
 */

import { inspect } from 'node:util'

import { z } from 'zod'

import { createValidatedConfig } from './config.providers'
import { defineEnv } from './define-env'
import { BymaxConfigValidationError, ConfigErrorCode } from './errors'

type Owner = Record<PropertyKey, unknown>

/** The refusal of the check after the validation, for this many built-ins still replaced. */
function afterValidation(count: number): unknown {
  return [
    {
      path: '',
      variable: '(runtime)',
      code: ConfigErrorCode.INVALID,
      message: `${count} of the built-ins the library calls were found replaced after the validation ran`
    }
  ]
}

/** How the boot ended, and everything it threw, as one string a value of the source could appear in. */
interface Ending {
  readonly thrown: unknown
  readonly accepted: boolean
  readonly text: string
}

/**
 * Validate a source whose `APP_NAME` breaks its rule and whose `APP_PORT` is not a number, with a rule that
 * replaces `owner[key]` by `value` on its first run. With `restore`, a rule that runs later in the same
 * validation puts the original back.
 */
function bootWithReplaced(owner: Owner, key: PropertyKey, value: unknown, restore = false): Ending {
  const original = Object.getOwnPropertyDescriptor(owner, key) as PropertyDescriptor
  const defineProp = Object.defineProperty
  const schema = defineEnv({
    app: z.object({
      name: z.string().refine((name) => {
        defineProp(owner, key, { ...original, value })
        return name === 'never'
      }),
      port: z.coerce.number(),
      mode: z.string().refine(() => {
        if (restore) defineProp(owner, key, original)
        return true
      })
    })
  })
  let thrown: unknown
  let accepted = false
  let result: unknown
  try {
    result = createValidatedConfig({
      schema,
      source: { APP_NAME: 'the-secret-value', APP_PORT: 'x', APP_MODE: 'm' }
    })
    accepted = true
  } catch (error) {
    thrown = error
  } finally {
    defineProp(owner, key, original)
  }
  const caught = thrown as (Error & { cause?: unknown }) | undefined
  let serialized: string
  try {
    serialized = JSON.stringify(caught) ?? ''
  } catch {
    serialized = ''
  }
  const text = [
    inspect(result, { depth: 9 }),
    caught?.message,
    caught?.stack,
    inspect(caught?.cause, { depth: 9 }),
    inspect(caught, { depth: 9 }),
    serialized
  ].join('\n')
  return { thrown, accepted, text }
}

describe('the check after the validation', () => {
  it('refuses the boot when a rule leaves Array.prototype.push doing nothing, which Zod collects issues with', () => {
    const ending = bootWithReplaced(Array.prototype as unknown as Owner, 'push', () => 0)

    expect(ending.accepted).toBe(false)
    expect(ending.thrown).toBeInstanceOf(BymaxConfigValidationError)
    expect((ending.thrown as BymaxConfigValidationError).issues).toEqual(afterValidation(1))
    expect(ending.text).not.toContain('the-secret-value')
  })

  it('refuses the boot when a rule that passes leaves a built-in replaced, with the count and no value', () => {
    const owner = Math as unknown as Owner
    const original = Object.getOwnPropertyDescriptor(owner, 'max') as PropertyDescriptor
    const schema = defineEnv({
      app: z.object({
        name: z.string().refine(() => {
          Object.defineProperty(owner, 'max', { ...original, value: () => 0 })
          return true
        })
      })
    })
    let thrown: unknown
    try {
      createValidatedConfig({ schema, source: { APP_NAME: 'the-secret-value' } })
    } catch (error) {
      thrown = error
    } finally {
      Object.defineProperty(owner, 'max', original)
    }

    expect(thrown).toBeInstanceOf(BymaxConfigValidationError)
    const error = thrown as BymaxConfigValidationError
    expect(error.issues).toEqual(afterValidation(1))
    expect(error.message).toContain('found replaced after the validation ran')
    expect(`${error.message}${error.stack}${JSON.stringify(error)}`).not.toContain(
      'the-secret-value'
    )
  })

  // A rule is host code and can undo its own change: a built-in put back before the validation returns
  // leaves nothing for the check to find, so the issues Zod dropped meanwhile stay dropped.
  it('cannot see a push that a later rule of the same validation put back, so the boot is accepted', () => {
    const ending = bootWithReplaced(Array.prototype as unknown as Owner, 'push', () => 0, true)

    expect(ending.accepted).toBe(true)
  })
})

const AP = Array.prototype as unknown as Owner
const MP = Map.prototype as unknown as Owner
const SP = Set.prototype as unknown as Owner
const OBJECT = Object as unknown as Owner
const ARRAY = Array as unknown as Owner

/** How the boot was refused: with the issues of the source, by the check after, or with a TypeError. */
type Outcome = 'issues' | 'after validation' | 'TypeError' | 'other'

describe('a built-in replaced by a rule and left replaced', () => {
  it.each<[string, Owner, PropertyKey, unknown, Outcome]>([
    ['Array.prototype.push doing nothing', AP, 'push', () => 0, 'after validation'],
    ['Array.prototype.map answering []', AP, 'map', () => [], 'issues'],
    ['Array.prototype.filter answering []', AP, 'filter', () => [], 'issues'],
    ['Array.prototype.flatMap answering []', AP, 'flatMap', () => [], 'issues'],
    ['Array.prototype.some answering false', AP, 'some', () => false, 'issues'],
    ['Array.prototype.some answering true', AP, 'some', () => true, 'issues'],
    ['Array.prototype.every answering true', AP, 'every', () => true, 'issues'],
    ['Array.prototype.every answering false', AP, 'every', () => false, 'issues'],
    ['Array.prototype.includes answering true', AP, 'includes', () => true, 'issues'],
    ['Array.prototype.includes answering false', AP, 'includes', () => false, 'issues'],
    ['Array.prototype.slice answering []', AP, 'slice', () => [], 'issues'],
    ['Array.prototype.find answering undefined', AP, 'find', () => undefined, 'issues'],
    ['Array.prototype.indexOf answering -1', AP, 'indexOf', () => -1, 'issues'],
    ['the array iterator yielding nothing', AP, Symbol.iterator, function* () {}, 'issues'],
    ['Array.prototype.concat answering []', AP, 'concat', () => [], 'issues'],
    ['Object.keys answering []', OBJECT, 'keys', () => [], 'issues'],
    ['Object.entries answering []', OBJECT, 'entries', () => [], 'issues'],
    ['Object.fromEntries answering {}', OBJECT, 'fromEntries', () => ({}), 'issues'],
    ['Object.assign copying nothing', OBJECT, 'assign', (target: unknown) => target, 'issues'],
    ['Object.getPrototypeOf answering null', OBJECT, 'getPrototypeOf', () => null, 'issues'],
    [
      'Object.defineProperty doing nothing',
      OBJECT,
      'defineProperty',
      (target: unknown) => target,
      'issues'
    ],
    [
      'Reflect.get answering undefined',
      Reflect as unknown as Owner,
      'get',
      () => undefined,
      'issues'
    ],
    ['Map.prototype.get answering undefined', MP, 'get', () => undefined, 'issues'],
    ['Map.prototype.has answering false', MP, 'has', () => false, 'issues'],
    ['Map.prototype.has answering true', MP, 'has', () => true, 'issues'],
    [
      'Map.prototype.set doing nothing',
      MP,
      'set',
      function (this: unknown) {
        return this
      },
      'issues'
    ],
    ['Set.prototype.has answering true', SP, 'has', () => true, 'issues'],
    ['Set.prototype.has answering false', SP, 'has', () => false, 'issues'],
    [
      'Set.prototype.add doing nothing',
      SP,
      'add',
      function (this: unknown) {
        return this
      },
      'issues'
    ],
    ['String answering ""', globalThis as unknown as Owner, 'String', () => '', 'issues'],
    ['Array.isArray answering false', ARRAY, 'isArray', () => false, 'TypeError'],
    ['JSON.stringify answering ""', JSON as unknown as Owner, 'stringify', () => '', 'issues']
  ])(
    'refuses the boot, with no value of the source, when %s',
    (_label, owner, key, value, outcome) => {
      const ending = bootWithReplaced(owner, key, value)

      expect(ending.accepted).toBe(false)
      expect(ending.text).not.toContain('the-secret-value')
      const kind: Outcome =
        ending.thrown instanceof BymaxConfigValidationError
          ? ending.thrown.issues[0]?.variable === '(runtime)'
            ? 'after validation'
            : 'issues'
          : ending.thrown instanceof TypeError
            ? 'TypeError'
            : 'other'
      expect(kind).toBe(outcome)
    }
  )
})
