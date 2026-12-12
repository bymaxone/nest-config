/**
 * Unit tests for the limits the metadata walk enforces and the refusals it reports them with.
 *
 * Layer: unit.
 * Goal: prove that each limit passes at its value and refuses one past it, and that every limit
 * refusal carries the empty path, the `(schema)` variable, the invalid code and a message that names the limit.
 * Mocks: none.
 */

import { BymaxConfigValidationError, ConfigErrorCode } from './errors'
import {
  assertContainerDepth,
  assertScanBudget,
  assertWrapperDepth,
  lazyThrewError
} from './source-mapping'

/** The error a call throws, or undefined when it returns. */
function thrownBy(call: () => void): unknown {
  try {
    call()
    return undefined
  } catch (error) {
    return error
  }
}

/** The one issue of a refusal; the case fails when the value is not a validation error with one issue. */
function onlyIssue(error: unknown) {
  if (!(error instanceof BymaxConfigValidationError)) throw new Error('not a validation error')
  expect(error.issues).toHaveLength(1)
  const [issue] = error.issues
  if (issue === undefined) throw new Error('no issue')
  return issue
}

describe.each([
  ['wrapper depth', assertWrapperDepth, 64, 'wrappers deeper than 64'],
  ['container depth', assertContainerDepth, 256, 'containers deeper than 256'],
  ['scan budget', assertScanBudget, 100_000, 'more than 100000 objects']
] as const)('the %s limit', (_label, assertLimit, limit, wording) => {
  it('passes below the limit and at it', () => {
    /**
     * The inclusive side of the boundary.
     *
     * A value one below the limit and a value equal to it are both allowed.
     */
    expect(thrownBy(() => assertLimit(limit - 1))).toBeUndefined()
    expect(thrownBy(() => assertLimit(limit))).toBeUndefined()
  })

  it('refuses one past the limit with a refusal that names it and holds no path', () => {
    /**
     * The exclusive side of the boundary and the shape of the refusal.
     *
     * The refusal is not about one variable, so its path is empty and its variable is `(schema)`.
     */
    const issue = onlyIssue(thrownBy(() => assertLimit(limit + 1)))

    expect(issue.path).toBe('')
    expect(issue.variable).toBe('(schema)')
    expect(issue.code).toBe(ConfigErrorCode.INVALID)
    expect(issue.message).toContain(wording)
  })
})

describe('the refusal of a lazy schema that threw', () => {
  it('holds the empty path, the schema variable and a message that says a lazy schema threw', () => {
    /**
     * Withheld message.
     *
     * The thrown message can carry a value, so the refusal says only that the read threw.
     */
    const issue = onlyIssue(lazyThrewError())

    expect(issue.path).toBe('')
    expect(issue.variable).toBe('(schema)')
    expect(issue.code).toBe(ConfigErrorCode.INVALID)
    expect(issue.message).toContain('a lazy schema threw while it was read')
  })
})
