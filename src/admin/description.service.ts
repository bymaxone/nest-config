/**
 * @fileoverview The read-only service of the admin subpath: the description built at module
 * initialisation, and each of its variables by name. It performs no I/O and writes no log.
 * @layer Service
 */

import { matches } from './captured'
import type { Described } from './describe'
import type { ConfigDescription, ConfigVariableDescription } from './types'

/** A variable name the service looks up: at most 128 characters of `A-Z`, `0-9` and `_`. */
const VARIABLE_NAME = /^[A-Z0-9_]{1,128}$/

/**
 * Describes the validated configuration without handing out what may not leave the process.
 *
 * Registered by `BymaxConfigAdminModule`. The description names every variable of the deployment and
 * its internal hosts, so whatever serves it belongs behind a platform administrator's guard.
 *
 * @example
 * ```typescript
 * constructor(private readonly configuration: ConfigDescriptionService) {}
 * ```
 */
export class ConfigDescriptionService {
  readonly #described: Described

  /** @param described - The description built for this process. */
  public constructor(described: Described) {
    this.#described = described
  }

  /**
   * The whole description.
   *
   * @returns The same deep-frozen object on every call.
   */
  public describeConfig(): ConfigDescription {
    return this.#described.description
  }

  /**
   * One variable.
   *
   * @param name - An environment variable name.
   * @returns Its description, or undefined for a name the schema does not declare, a name longer than
   * 128 characters or a name holding other characters.
   */
  public describeVariable(name: string): ConfigVariableDescription | undefined {
    if (typeof name !== 'string' || !matches(VARIABLE_NAME, name)) return undefined
    return this.#described.byName[name]
  }
}
