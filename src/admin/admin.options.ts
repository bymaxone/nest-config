/**
 * @fileoverview The options of the admin module, their token, and the refusal of options that cannot
 * be used.
 * @layer Types
 */

import { ConfigErrorCode, guarded, libraryError, readOption } from '@bymax-one/nest-config/internal'
import type { ConfigIssue, EnvSchema } from '@bymax-one/nest-config/internal'

import { append, includes, isInteger, keys } from './captured'
import type { ValueLimits } from './value-view'

/** Injection token for the options of `BymaxConfigAdminModule`. */
export const BYMAX_CONFIG_ADMIN_OPTIONS = Symbol('BYMAX_CONFIG_ADMIN_OPTIONS')

/** Registration options of `BymaxConfigAdminModule`. */
export interface BymaxConfigAdminModuleOptions {
  /** The schema object that validated `BYMAX_CONFIG`: the same object, not an equal one. */
  readonly schema: EnvSchema
  /** Longest plain string shown, 1 to 4096. Defaults to 256. */
  readonly maxValueLength?: number | null | undefined
  /** Longest plain list shown, 1 to 1000. Defaults to 50. */
  readonly maxListItems?: number | null | undefined
}

/** The options as the module uses them. */
export interface AdminSettings {
  readonly schema: EnvSchema
  readonly limits: ValueLimits
}

const KNOWN: readonly string[] = ['schema', 'maxValueLength', 'maxListItems']

const invalid = (path: string, message: string): ConfigIssue => ({
  path,
  variable: '(options)',
  code: ConfigErrorCode.INVALID,
  message
})

/** A limit, or its default when the option is absent. A value outside its range is an issue. */
function limitOf(
  options: object,
  name: 'maxValueLength' | 'maxListItems',
  [fallback, highest]: readonly [number, number],
  issues: ConfigIssue[]
): number {
  const value: unknown = readOption(options, name) ?? fallback
  if (isInteger(value) && (value as number) >= 1 && (value as number) <= highest) {
    return value as number
  }
  append(issues, invalid(name, `must be an integer from 1 to ${highest}`))
  return fallback
}

/** The schema, when it has the shape of one `defineEnv` returns. */
function schemaIn(options: object, issues: ConfigIssue[]): EnvSchema {
  const schema: unknown = readOption(options, 'schema')
  const shape: unknown =
    typeof schema === 'object' && schema !== null ? readOption(schema, 'shape') : undefined
  if (typeof shape !== 'object' || shape === null) {
    append(issues, invalid('schema', 'must be a schema produced by defineEnv'))
  }
  return schema as EnvSchema
}

/** Keys the module does not read, which a misspelled option would be. */
function unknownKeys(options: object): ConfigIssue[] {
  const issues: ConfigIssue[] = []
  const held = keys(options)
  for (let at = 0; at < held.length; at += 1) {
    const key = held[at] as string
    if (includes(KNOWN, key)) continue
    append(issues, {
      path: key,
      variable: '(options)',
      code: ConfigErrorCode.UNKNOWN_KEY,
      message: 'is not an option of BymaxConfigAdminModule; a misspelled option is ignored'
    })
  }
  return issues
}

/**
 * Read and check the options of the admin module.
 *
 * @param options - What the host passed, or its factory returned.
 * @returns The schema and the limits.
 * @throws {TypeError} When `options` is not an object.
 * @throws {BymaxConfigValidationError} With every unusable or unknown option.
 */
export function readAdminOptions(options: unknown): AdminSettings {
  if (typeof options !== 'object' || options === null) {
    throw new TypeError(
      `BymaxConfigAdminModule: options must be an object, received ${options === null ? 'null' : typeof options}`
    )
  }
  return guarded('reading the options of BymaxConfigAdminModule', () => {
    const issues = unknownKeys(options)
    const schema = schemaIn(options, issues)
    const maxValueLength = limitOf(options, 'maxValueLength', [256, 4096], issues)
    const maxListItems = limitOf(options, 'maxListItems', [50, 1000], issues)
    if (issues.length > 0) throw libraryError(issues)
    return { schema, limits: { maxValueLength, maxListItems } }
  })
}
