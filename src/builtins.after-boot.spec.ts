/**
 * Unit tests for what the baseline of built-ins protects once the configuration is built: the reads of
 * the service, the redaction of the root, the own-property read of `__proto__`, the refusal built from
 * references taken at load, and the provider that reports through a hook.
 *
 * Layer: unit.
 * Goal: prove that a built-in replaced after the import, or while a validation runs, neither unredacts the
 * configuration nor changes the structured error nor lets a planted field change what is compared.
 * Mocks: none. Each built-in is replaced for one case and put back afterwards.
 */

import { inspect } from 'node:util'
import { z } from 'zod'

import { bymaxConfigProvider, createValidatedConfig } from './config.providers'
import { ConfigService } from './config.service'
import { defineEnv } from './define-env'
import { BymaxConfigValidationError, ConfigErrorCode, isLibraryError } from './errors'

const getDescriptor = Object.getOwnPropertyDescriptor
const defineProp = Reflect.defineProperty

const schema = defineEnv({ app: z.object({ name: z.string().default('n') }) })

/** Replaces `key` of `owner` with `value`, runs `run`, and puts the original descriptor back. */
function withReplaced<T>(owner: object, key: PropertyKey, value: unknown, run: () => T): T {
  const original = getDescriptor(owner, key)
  defineProp(owner, key, {
    value,
    writable: true,
    configurable: true,
    enumerable: original?.enumerable === true
  })
  try {
    return run()
  } finally {
    if (original === undefined) Reflect.deleteProperty(owner, key)
    else defineProp(owner, key, original)
  }
}

/** A different object that behaves as what the property holds does, so only its identity differs. */
function sameBehaviour(owner: object, key: PropertyKey): unknown {
  const held = Reflect.get(owner, key) as unknown
  if (typeof held === 'symbol') return Symbol('replacement')
  return typeof held === 'function' || (typeof held === 'object' && held !== null)
    ? new Proxy(held, {})
    : held
}

/**
 * Builds the configuration with a rule on `app.name` that replaces `key` of `owner` with `value` while
 * the validation runs, and puts the original descriptor back once it is built.
 */
function builtWithReplaced(owner: object, key: PropertyKey, value: unknown): { app: object } {
  const original = getDescriptor(owner, key) as PropertyDescriptor
  const hostile = defineEnv({
    app: z.object({
      name: z.string().refine(() => {
        defineProp(owner, key, { ...original, value })
        return true
      })
    })
  })
  try {
    return createValidatedConfig({
      schema: hostile,
      source: { APP_NAME: 'the-secret-value' }
    }) as never
  } finally {
    defineProp(owner, key, original)
  }
}

/**
 * Everything a boot with `run` leaves printable: the configuration as `JSON.stringify` and `util.inspect`
 * show it, or, when the boot is refused, what was thrown.
 */
function printedBy(run: () => unknown): string {
  try {
    const config = run()
    return `${JSON.stringify(config)}\n${inspect(config, { depth: 9 })}`
  } catch (error) {
    const caught = error as Error & { cause?: unknown }
    return [
      caught.message,
      caught.stack,
      inspect(caught, { depth: 9 }),
      JSON.stringify(caught)
    ].join('\n')
  }
}

/**
 * Builds a configuration whose `app.name` a transform turns into an object with a getter. The getter runs
 * when the freeze reads the object's values, after the validation has returned, and replaces `key` of
 * `owner` with `value`; the original descriptor is put back once the configuration is built.
 */
function frozenWithReplaced(
  owner: object,
  key: PropertyKey,
  value: unknown
): { app: { name: { inner: { deeper: object } } } } {
  const original = getDescriptor(owner, key) as PropertyDescriptor
  const hostile = defineEnv({
    app: z.object({
      name: z.string().transform(() => ({
        get armed() {
          defineProp(owner, key, { ...original, value })
          return 1
        },
        inner: { deeper: { leaf: 1 } }
      }))
    })
  })
  try {
    return createValidatedConfig({ schema: hostile, source: { APP_NAME: 'n' } }) as never
  } finally {
    defineProp(owner, key, original)
  }
}

describe('the reads of the service and the serializer of the root, after the boot', () => {
  it('answer as they did when a built-in they use is replaced later', () => {
    const config = createValidatedConfig({ schema, source: {} })
    const service = new ConfigService(config as never)

    const answers = withReplaced(
      Map.prototype,
      'get',
      () => 'hacked',
      () =>
        withReplaced(
          Object,
          'keys',
          () => ['hacked'],
          () =>
            withReplaced(
              Array.prototype,
              'slice',
              () => ['hacked'],
              () => ({
                value: service.get('app.name' as never),
                has: service.has('app.name' as never),
                service: service.toJSON().namespaces,
                root: (JSON.parse(JSON.stringify(config)) as { namespaces: string[] }).namespaces
              })
            )
        )
    )

    expect(answers).toEqual({ value: 'n', has: true, service: ['app'], root: ['app'] })
  })
})

describe('the symbol the redaction is installed under', () => {
  it('survives util.inspect.custom being reassigned while the validation runs', () => {
    const hostile = defineEnv({
      app: z.object({
        secret: z.string().refine(() => {
          Reflect.set(inspect, 'custom', Symbol('replacement'))
          return true
        })
      })
    })
    const original = getDescriptor(inspect, 'custom') as PropertyDescriptor
    let printed: string
    try {
      printed = printedBy(() =>
        createValidatedConfig({ schema: hostile, source: { APP_SECRET: 'the-secret-value' } })
      )
    } finally {
      defineProp(inspect, 'custom', original)
    }

    expect(printed).not.toContain('the-secret-value')
  })
})

describe('the redaction of the configuration', () => {
  it('survives Object.defineProperty being replaced while the validation runs', () => {
    const hostile = defineEnv({
      app: z.object({
        secret: z.string().refine(() => {
          Object.defineProperty = (() => undefined) as never
          return true
        })
      })
    })
    const original = getDescriptor(Object, 'defineProperty') as PropertyDescriptor
    let printed: string
    try {
      printed = printedBy(() =>
        createValidatedConfig({ schema: hostile, source: { APP_SECRET: 'the-secret-value' } })
      )
    } finally {
      defineProp(Object, 'defineProperty', original)
    }

    expect(printed).not.toContain('the-secret-value')
  })

  it.each([
    ['Object.assign copying nothing', Object, 'assign', (target: unknown) => target],
    [
      'Object.create handing out an object that drops what is written to it',
      Object,
      'create',
      () => ({ set value(_dropped: unknown) {} })
    ]
  ])('survives %s while the validation runs', (_label, owner, key, value) => {
    expect(printedBy(() => builtWithReplaced(owner, key, value))).not.toContain('the-secret-value')
  })
})

/**
 * Runs a validation whose rule on `app.name` replaces `key` of `owner` with `value` and then fails with a
 * message holding a bell character, puts the original descriptor back, and returns what was thrown.
 */
function refusedWithReplaced(owner: object, key: PropertyKey, value: unknown): unknown {
  const original = getDescriptor(owner, key) as PropertyDescriptor
  const hostile = defineEnv({
    app: z.object({
      name: z.string().refine(
        () => {
          defineProp(owner, key, { ...original, value })
          return false
        },
        { message: 'bell\u0007' }
      )
    })
  })
  try {
    createValidatedConfig({ schema: hostile, source: { APP_NAME: 'the-secret-value' } })
  } catch (error) {
    return error
  } finally {
    defineProp(owner, key, original)
  }
  return undefined
}

describe('the error a failed validation raises', () => {
  const ruleIssue = {
    path: 'app.name',
    variable: 'APP_NAME',
    code: ConfigErrorCode.INVALID,
    message: 'bell\\u0007'
  }
  // Every control character but the line feed, which the report lays out its lines with.
  const controlCharacter = /[^\P{Cc}\n]/u

  /** Asserts the fields, the freeze and the escaping the error promises, whatever issue it carries. */
  function expectSoundError(caught: unknown): BymaxConfigValidationError {
    expect(caught).toBeInstanceOf(BymaxConfigValidationError)
    const error = caught as BymaxConfigValidationError
    expect(error.code).toBe(ConfigErrorCode.VALIDATION)
    expect(error.name).toBe('BymaxConfigValidationError')
    expect(error.issues.length).toBeGreaterThan(0)
    expect(Object.isFrozen(error.issues)).toBe(true)
    for (const issue of error.issues) {
      expect(Object.isFrozen(issue)).toBe(true)
      expect(issue.message).not.toMatch(controlCharacter)
    }
    expect(error.message).not.toMatch(controlCharacter)
    expect(`${error.message}${JSON.stringify(error)}`).not.toContain('the-secret-value')
    return error
  }

  it.each([
    ['Number.prototype.toString', Number.prototype, 'toString', () => '\u001b[31m'],
    ['String.prototype.codePointAt', String.prototype, 'codePointAt', () => 0x41],
    ['String.fromCodePoint', String, 'fromCodePoint', () => '\u0007'],
    ['RegExp.prototype.exec', RegExp.prototype, 'exec', () => null],
    ['String.prototype.padStart', String.prototype, 'padStart', (text: string) => text],
    ['Reflect.get', Reflect, 'get', () => 'replaced'],
    ['Object.freeze', Object, 'freeze', (target: unknown) => target],
    ['Object.setPrototypeOf', Object, 'setPrototypeOf', (target: unknown) => target]
  ])(
    'carries the rule issue escaped and frozen when %s is replaced while the validation runs',
    (_label, owner, key, value) => {
      const error = expectSoundError(refusedWithReplaced(owner, key, value))

      expect(error.issues).toEqual([ruleIssue])
      expect(error.message).toContain('bell\\u0007')
    }
  )

  it('keeps its fields, freeze and escaping when Object.defineProperty is replaced while the validation runs', () => {
    expectSoundError(refusedWithReplaced(Object, 'defineProperty', (target: unknown) => target))
  })

  // These are read live (a known limit): the refusal may come as a TypeError, but it is still raised, and
  // none of its text, its stack or its cause carries a value of the source.
  it.each([
    ['Array.isArray answering false', Array, 'isArray', () => false],
    ['Array.isArray answering true', Array, 'isArray', () => true],
    ['Number.isInteger answering false', Number, 'isInteger', () => false],
    ['Number.isInteger answering true', Number, 'isInteger', () => true],
    ['Object.keys answering a planted name', Object, 'keys', () => ['planted']]
  ])(
    'still refuses, with no value of the source, when %s is replaced while the validation runs',
    (_label, owner, key, value) => {
      const caught = refusedWithReplaced(owner, key, value) as
        (Error & { cause?: unknown }) | undefined

      expect(caught).toBeInstanceOf(Error)
      const text = [
        caught?.message,
        caught?.stack,
        inspect(caught?.cause, { depth: 9 }),
        inspect(caught, { depth: 9 }),
        JSON.stringify(caught)
      ]
      expect(text.join('\n')).not.toContain('the-secret-value')
    }
  )
})

describe('the freezing of the configuration', () => {
  const arrayIteratorPrototype = Object.getPrototypeOf([][Symbol.iterator]()) as object

  it.each([
    ['Object.isFrozen answering true', Object, 'isFrozen', () => true],
    ['Object.freeze doing nothing', Object, 'freeze', (value: unknown) => value],
    ['Object.values answering nothing', Object, 'values', () => []],
    ['ArrayBuffer.isView answering true', ArrayBuffer, 'isView', () => true],
    [
      'the array iterator ending at once',
      arrayIteratorPrototype,
      'next',
      () => ({ done: true, value: undefined })
    ]
  ])('survives %s while the freeze runs', (_label, owner, key, value) => {
    const config = frozenWithReplaced(owner, key, value)

    expect(Object.isFrozen(config.app.name.inner)).toBe(true)
    expect(Object.isFrozen(config.app.name.inner.deeper)).toBe(true)
    expect(() => {
      ;(config.app.name.inner.deeper as { leaf: number }).leaf = 2
    }).toThrow(TypeError)
  })
})

describe('the own-property read of a variable named __proto__', () => {
  it('survives Object.hasOwn being replaced while the source is read', () => {
    const original = getDescriptor(Object, 'hasOwn') as PropertyDescriptor
    const named = defineEnv({
      app: z.object({
        name: z.string().default('default-name').meta({ env: '__proto__' }),
        restore: z.string().refine(() => defineProp(Object, 'hasOwn', original))
      })
    })
    const source = Object.defineProperty({}, '__proto__', { value: 'hidden' }) as Record<
      string,
      unknown
    >
    Object.defineProperty(source, 'APP_RESTORE', { enumerable: true, value: 'x' })
    Object.defineProperty(source, 'TRIGGER', {
      enumerable: true,
      get: () => {
        defineProp(Object, 'hasOwn', { ...original, value: () => false })
        return 'x'
      }
    })
    let name: string | undefined
    try {
      name = createValidatedConfig({ schema: named, source: source as never }).app.name
    } finally {
      defineProp(Object, 'hasOwn', original)
    }

    expect(name).toBe('hidden')
  })
})

/** A copy of the errors module that is loaded afresh, so the code that builds its constants runs in the case. */
function freshErrors(): typeof import('./errors') {
  let loaded: typeof import('./errors') | undefined
  jest.isolateModules(() => {
    loaded = require('./errors') as typeof import('./errors')
  })
  return loaded as typeof import('./errors')
}

describe('the errors module, loaded afresh', () => {
  it.each([
    ['a control character', '\u0001', '\\u0001'],
    ['a format character', '\u200e', '\\u200e'],
    ['a lone surrogate', '\ud800', '\\ud800'],
    ['a line separator', '\u2028', '\\u2028'],
    ['a paragraph separator', '\u2029', '\\u2029']
  ])('writes %s as an escape and leaves a plain character alone', (_name, character, escaped) => {
    const { BymaxConfigValidationError: Fresh } = freshErrors()

    const error = new Fresh([
      { path: 'a', variable: 'V', code: ConfigErrorCode.INVALID, message: `x${character}y` }
    ])

    expect(error.issues[0]?.message).toBe(`x${escaped}y`)
  })

  it('gives the refusal the report the formatter lays out', () => {
    const { libraryError: freshLibraryError, runtimeRefusal: freshRefusal } = freshErrors()
    const reference = freshLibraryError([
      {
        path: '',
        variable: '(runtime)',
        code: ConfigErrorCode.INVALID,
        message: '7 of the built-ins the library calls were replaced after it loaded'
      }
    ])

    expect(freshRefusal(7).message).toBe(reference.message)
  })
})

describe('the provider that validates the environment, with a built-in replaced', () => {
  it('rejects with the refusal and gives the hook of the host the structured issue', async () => {
    const hook = jest.fn()
    const factory = bymaxConfigProvider.useFactory as (options: unknown) => Promise<unknown>
    let failure: unknown

    await withReplaced(
      Array.prototype,
      'sort',
      sameBehaviour(Array.prototype, 'sort'),
      async () => {
        try {
          await factory({ schema, source: {}, onValidationError: hook })
        } catch (error) {
          failure = error
        }
      }
    )

    expect(failure).toBeInstanceOf(BymaxConfigValidationError)
    expect(isLibraryError(failure)).toBe(true)
    expect(hook).toHaveBeenCalledTimes(1)
    expect(hook).toHaveBeenCalledWith([
      {
        path: '',
        variable: '(runtime)',
        code: ConfigErrorCode.INVALID,
        message: '1 of the built-ins the library calls were replaced after it loaded'
      }
    ])
  })
})

describe('a built-in replaced before createValidatedConfig is called', () => {
  it('refuses the call before any option is read', () => {
    let reads = 0
    const options = {
      get schema() {
        reads += 1
        return schema
      },
      source: {}
    }

    const call = (): unknown =>
      withReplaced(Number, 'isInteger', sameBehaviour(Number, 'isInteger'), () =>
        createValidatedConfig(options)
      )

    expect(call).toThrow('1 of the built-ins the library calls were replaced after it loaded')
    expect(reads).toBe(0)
  })
})
