/**
 * Unit tests for the BYMAX_CONFIG provider factory.
 *
 * Layer: unit.
 * Goal: prove the factory validates once, freezes the output, defaults the
 * source to process.env while using a custom source verbatim, forwards the
 * strict flag, and enforces the fail-fast contract: the observability hook runs
 * exactly once before the throw and can never suppress or replace the error,
 * even when the hook itself throws.
 * Mocks: process.env is replaced with a controlled object and restored; the
 * real environment values are never mutated.
 */

import { ConsoleLogger, Logger } from '@nestjs/common'
import { z } from 'zod'

import type { BymaxConfigModuleOptions } from './config.options'
import { bymaxConfigProvider, createValidatedConfig } from './config.providers'
import { defineEnv } from './define-env'
import { BymaxConfigValidationError, ConfigErrorCode } from './errors'

const schema = defineEnv({
  server: z.object({ port: z.coerce.number().int().min(1) })
})

/** Preserve the real environment reference so each test restores it verbatim. */
const realEnv = process.env

/**
 * Replace process.env with a controlled record for one test.
 *
 * Reassigns the reference rather than mutating the real environment, so the
 * original values are untouched and restored in afterEach.
 *
 * @param values - The stubbed environment record.
 */
function stubProcessEnv(values: Record<string, string | undefined>): void {
  process.env = values as NodeJS.ProcessEnv
}

afterEach(() => {
  process.env = realEnv
})

describe('createValidatedConfig', () => {
  it('returns a deep-frozen validated config on success', () => {
    /**
     * Success path immutability.
     *
     * A valid source must yield the coerced, typed config deep-frozen so no
     * consumer can mutate configuration after bootstrap; a write to a leaf
     * throws under strict mode.
     */
    const config = createValidatedConfig({ schema, source: { SERVER_PORT: '3000' } })

    expect(config.server.port).toBe(3000)
    expect(Object.isFrozen(config)).toBe(true)
    expect(Object.isFrozen(config.server)).toBe(true)
    expect(() => {
      ;(config.server as { port: number }).port = 1
    }).toThrow(TypeError)
  })

  it('uses a custom source verbatim in preference to process.env', () => {
    /**
     * Custom source precedence.
     *
     * When a source is supplied it is authoritative; process.env must not shadow
     * or override it, so a conflicting environment value is ignored.
     */
    stubProcessEnv({ SERVER_PORT: '9999' })

    const config = createValidatedConfig({ schema, source: { SERVER_PORT: '3000' } })

    expect(config.server.port).toBe(3000)
  })

  it('does not merge process.env into a custom source', () => {
    /**
     * No env fallback merge.
     *
     * A custom source is used exactly as given: a key present only in
     * process.env must not backfill a missing leaf, so validation fails rather
     * than silently borrowing the environment value.
     */
    stubProcessEnv({ SERVER_PORT: '3000' })

    expect(() => createValidatedConfig({ schema, source: {} })).toThrow(BymaxConfigValidationError)
  })

  it('defaults the source to process.env when none is supplied', () => {
    /**
     * Default source.
     *
     * Omitting source falls back to process.env, the standard bootstrap case;
     * the stubbed environment drives the parsed result.
     */
    stubProcessEnv({ SERVER_PORT: '7000' })

    const config = createValidatedConfig({ schema })

    expect(config.server.port).toBe(7000)
  })

  it('forwards the strict flag into the validator', () => {
    /**
     * Strict flag propagation.
     *
     * With strict enabled, a prefixed variable that matches no declared leaf is
     * an unknown-key violation; without it the same source is accepted. This
     * proves the option reaches the validator instead of being dropped.
     */
    const source = { SERVER_PORT: '3000', SERVER_DEBUG: 'on' }

    let thrown: unknown
    try {
      createValidatedConfig({ schema, source, strict: true })
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBeInstanceOf(BymaxConfigValidationError)
    expect(
      (thrown as BymaxConfigValidationError).issues.some(
        (issue) => issue.code === ConfigErrorCode.UNKNOWN_KEY
      )
    ).toBe(true)
    expect(createValidatedConfig({ schema, source }).server.port).toBe(3000)
  })
})

describe('createValidatedConfig and a strict that is not a boolean', () => {
  const SENTINEL = 'SeNtInEl-strict-4e7c'
  const lax = { SERVER_PORT: '3000', SERVER_PORTT: 'typo' }

  it.each([
    { label: 'the number 1', value: 1, type: 'number' },
    { label: 'NaN', value: Number.NaN, type: 'number' },
    { label: 'an empty string', value: '', type: 'string' },
    { label: 'the string "true"', value: 'true', type: 'string' },
    { label: 'a secret-shaped string', value: SENTINEL, type: 'string' },
    { label: 'an object', value: {}, type: 'object' }
  ])(
    'refuses strict $label instead of reading it as lax, naming only its type',
    ({ value, type }) => {
      const call = () => createValidatedConfig({ schema, source: lax, strict: value as never })

      expect(call).toThrow(TypeError)
      expect(call).toThrow(`createValidatedConfig: strict must be a boolean, received ${type}`)
      expect(call).not.toThrow(new RegExp(SENTINEL))
    }
  )

  it('reads strict once, so an accessor that changes its answer cannot pass the check and then run lax', () => {
    let reads = 0
    const options = {
      schema,
      source: lax,
      get strict() {
        reads += 1
        return reads === 1
      }
    }

    expect(() => createValidatedConfig(options)).toThrow(BymaxConfigValidationError)
    expect(reads).toBe(1)
  })

  it.each([true, false, null, undefined])('still accepts %s for strict', (value) => {
    const run = () => createValidatedConfig({ schema, source: lax, strict: value })

    if (value === true) expect(run).toThrow(BymaxConfigValidationError)
    else expect(run()).toBeDefined()
  })
})

/** The factory the module registers for BYMAX_CONFIG, typed for a direct call. */
const provide = bymaxConfigProvider.useFactory as (
  options: BymaxConfigModuleOptions
) => Promise<unknown>

/** The error a failing provider rejects with, or the test fails. */
async function rejection(options: BymaxConfigModuleOptions): Promise<BymaxConfigValidationError> {
  try {
    await provide(options)
  } catch (error) {
    expect(error).toBeInstanceOf(BymaxConfigValidationError)
    return error as BymaxConfigValidationError
  }
  throw new Error('the provider was expected to reject')
}

describe('the BYMAX_CONFIG provider factory and the validation hook', () => {
  it('resolves with the frozen config and never calls the hook on success', async () => {
    /** The hook is for failures only. */
    const hook = jest.fn()

    const config = (await provide({
      schema,
      source: { SERVER_PORT: '8080' },
      onValidationError: hook
    })) as { server: { port: number } }

    expect(config.server.port).toBe(8080)
    expect(Object.isFrozen(config)).toBe(true)
    expect(hook).not.toHaveBeenCalled()
  })

  it('invokes the hook once with the issues, then rejects with the validation error', async () => {
    /**
     * Fail-fast with observability.
     *
     * On failure the hook receives the exact structured issue list once, and the
     * BymaxConfigValidationError still reaches the caller: the hook observes, it does not
     * decide the outcome.
     */
    const hook = jest.fn()

    const error = await rejection({ schema, source: {}, onValidationError: hook })

    expect(hook).toHaveBeenCalledTimes(1)
    expect(hook).toHaveBeenCalledWith(error.issues)
    expect(error.cause).toBeUndefined()
  })

  it('waits for an asynchronous hook to finish before the boot fails', async () => {
    /**
     * The hook's work belongs to the boot path. An asynchronous hook that ships the
     * issues to a log sink is awaited, so the process does not go on to fail, and exit,
     * while the report is still in flight.
     */
    const order: string[] = []
    const hook = jest.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      order.push('hook finished')
    })

    await rejection({ schema, source: {}, onValidationError: hook })
    order.push('boot failed')

    expect(order).toEqual(['hook finished', 'boot failed'])
  })

  it('keeps the validation error and records a rejecting hook as its cause', async () => {
    /**
     * A hook that rejects does not replace the failure. The boot fails with the original
     * validation error, unchanged in class, code, issues and message, and the hook's error
     * is attached as its `cause`, a non-enumerable property so that `code` and `issues`
     * stay the only own enumerable ones.
     */
    const hookError = new Error('hook exploded')
    const control = await rejection({ schema, source: {} })

    const error = await rejection({
      schema,
      source: {},
      onValidationError: async () => {
        throw hookError
      }
    })
    expect(error.cause).toBe(hookError)
    expect(Object.getOwnPropertyDescriptor(error, 'cause')).toEqual({
      value: hookError,
      writable: false,
      enumerable: false,
      configurable: false
    })
    expect(error.message).toBe(control.message)
    expect(error.issues).toEqual(control.issues)
    expect(error.code).toBe(ConfigErrorCode.VALIDATION)
    expect(Object.keys(error).sort()).toEqual(['code', 'issues'])
  })

  it('records a synchronously throwing hook as the cause as well', async () => {
    /** Same contract for a hook that throws before returning, with any thrown value. */
    const error = await rejection({
      schema,
      source: {},
      onValidationError: () => {
        throw 'plain string'
      }
    })

    expect(error.cause).toBe('plain string')
  })

  it('refuses a schema that cannot be read with the library error and reports it to the hook', async () => {
    /**
     * Reading the schema runs the host's code (here a namespace whose metadata throws). The
     * failure is refused as a BymaxConfigValidationError with the original as its cause, so the
     * hook sees it once like any other validation failure.
     */
    const namespace = z.object({ port: z.string() })
    const failure = new RangeError('meta failed')
    Object.defineProperty(namespace, 'meta', {
      value: () => {
        throw failure
      }
    })
    const hook = jest.fn()

    const error = await rejection({
      schema: defineEnv({ server: namespace }),
      source: { SERVER_PORT: 'x' },
      onValidationError: hook
    })

    expect(error.cause).toBe(failure)
    expect(error.issues[0]?.message).toBe(
      'reading the schema threw RangeError; its message is withheld because it can carry the value'
    )
    expect(hook).toHaveBeenCalledTimes(1)
  })

  it('does not call the hook for an error that is not a validation error', async () => {
    /** A refused option is a TypeError for the caller to fix, not an issue list to report. */
    const hook = jest.fn()

    await expect(
      provide({
        schema,
        source: { SERVER_PORT: '1' },
        strict: 'yes',
        onValidationError: hook
      } as never)
    ).rejects.toThrow(TypeError)

    expect(hook).not.toHaveBeenCalled()
  })
})

describe('the log event written when the validation fails', () => {
  const multi = defineEnv({
    server: z.object({
      port: z.coerce.number().int().min(1),
      host: z.string().min(40),
      name: z.string()
    })
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('writes one object message with the stable event and the number of issues, before the hook runs', async () => {
    const order: string[] = []
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => {
      order.push('log')
    })
    const hook = jest.fn(() => {
      order.push('hook')
    })

    const thrown = await rejection({
      schema: multi,
      source: { SERVER_HOST: 'short' },
      onValidationError: hook
    })

    expect(thrown.issues).toHaveLength(3)
    expect(error).toHaveBeenCalledTimes(1)
    expect(error).toHaveBeenCalledWith({
      event: 'CONFIG_VALIDATION_FAILED',
      message: 'environment validation failed',
      issues: 3
    })
    expect(order).toEqual(['log', 'hook'])
  })

  it('hands a host-installed logger the BymaxConfig context', async () => {
    /**
     * A host filters and routes by context, which the Nest `Logger` appends as the last argument
     * when it forwards to the installed logger.
     */
    const error = jest.fn()
    Logger.overrideLogger({ log: () => undefined, warn: () => undefined, error })

    try {
      await rejection({ schema: multi, source: { SERVER_HOST: 'short' } })

      expect(error).toHaveBeenCalledWith(expect.any(Object), undefined, 'BymaxConfig')
    } finally {
      Logger.overrideLogger(new ConsoleLogger())
    }
  })

  it('still rejects with the validation error and runs the hook when a host-installed logger throws', async () => {
    /**
     * The override is installed the way a host installs one, through the Nest `Logger`, so the call
     * travels the production forwarding path rather than a replaced method.
     */
    Logger.overrideLogger({
      log: () => undefined,
      warn: () => undefined,
      error: () => {
        throw new Error('log sink down')
      }
    })
    const hook = jest.fn()

    try {
      const thrown = await rejection({
        schema: multi,
        source: { SERVER_HOST: 'short' },
        onValidationError: hook
      })

      expect(thrown.issues).toHaveLength(3)
      expect(hook).toHaveBeenCalledTimes(1)
    } finally {
      Logger.overrideLogger(new ConsoleLogger())
    }
  })

  it('carries no value the source held', async () => {
    const sentinel = 'SeNtInEl-log-8d1f'
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)

    await rejection({ schema: multi, source: { SERVER_HOST: sentinel, SERVER_PORT: sentinel } })

    const message = error.mock.calls[0]?.[0]
    expect(typeof message).toBe('object')
    expect(Object.keys(message as object).sort()).toEqual(['event', 'issues', 'message'])
    expect(JSON.stringify(message)).not.toContain(sentinel)
  })

  it('writes nothing when the source is valid', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)

    await provide({ schema, source: { SERVER_PORT: '8080' } })

    expect(error).not.toHaveBeenCalled()
  })

  it('writes nothing for an error that is not a validation error', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    const failing = defineEnv({ server: z.object({ port: z.coerce.number() }) })

    await expect(provide({ schema: failing, source: {}, strict: 'yes' } as never)).rejects.toThrow(
      TypeError
    )

    expect(error).not.toHaveBeenCalled()
  })
})
