/**
 * Unit tests for the descriptors the library reads from objects the host can influence.
 *
 * Layer: unit.
 * Goal: prove that a descriptor is read through its own fields only. A descriptor is an ordinary
 * object, so a `get` or `value` planted on `Object.prototype` is otherwise answered for an accessor
 * or a data property that has no such field of its own.
 * Mocks: none. The plant is a property defined on `Object.prototype` and removed afterwards.
 */

import { z } from 'zod'

import { createValidatedConfig } from './config.providers'
import { ConfigService } from './config.service'
import { defineEnv } from './define-env'
import { BymaxConfigValidationError } from './errors'

/** An accessor descriptor that names neither a getter nor a setter, built without a prototype. */
const EMPTY_ACCESSOR: PropertyDescriptor = Object.assign(Object.create(null), {
  get: undefined,
  set: undefined,
  configurable: true
})

/** Defines `name` on `Object.prototype` and returns the function that removes it. */
function plant(name: string, value: unknown): () => void {
  Reflect.defineProperty(Object.prototype, name, { value, configurable: true, writable: true })
  return () => Reflect.deleteProperty(Object.prototype, name)
}

describe('descriptor fields are read as own fields', () => {
  it('lists a non-enumerable accessor named toJSON as a namespace when a value is planted', () => {
    const root = Object.create(null) as Record<string, unknown>
    Reflect.defineProperty(root, 'toJSON', { get: () => ({ held: 1 }), enumerable: false })
    const unplant = plant('value', (): void => undefined)
    try {
      const service = new ConfigService(root as never)

      expect(service.toJSON().namespaces).toEqual(['toJSON'])
    } finally {
      unplant()
    }
  })

  it('lists a non-enumerable accessor named then as a namespace', () => {
    const root = Object.create(null) as Record<string, unknown>
    Reflect.defineProperty(root, 'then', { get: () => ({ held: 1 }), enumerable: false })

    const service = new ConfigService(root as never)

    expect(service.toJSON().namespaces).toEqual(['then'])
  })

  it('refuses a namespace left as an accessor with neither a getter nor a setter when a value is planted', () => {
    /**
     * Scenario: a rule plants a setter named `then` that removes itself, plants a function `value` on
     * Object.prototype, and leaves the namespace `then` as an accessor with no getter and no setter.
     * Expectation: the root is refused for `then`: an accessor with no function is still an accessor,
     * and the planted `value` does not make it read as a data property.
     */
    const schema = defineEnv({
      then: z.object({
        name: z.string().refine(() => {
          Reflect.defineProperty(Object.prototype, 'then', {
            configurable: true,
            set(this: object) {
              Reflect.deleteProperty(Object.prototype, 'then')
              Reflect.defineProperty(this, 'then', EMPTY_ACCESSOR)
              plant('value', (): void => undefined)
            }
          })
          return true
        })
      })
    })
    try {
      const thrown = (() => {
        try {
          createValidatedConfig({ schema, source: { THEN_NAME: 'ok' } })
        } catch (error) {
          return error as BymaxConfigValidationError
        }
        return undefined
      })()

      expect(thrown).toBeInstanceOf(BymaxConfigValidationError)
      expect(thrown?.issues[0]?.message).toContain('was changed while zod built it, at 1 key: then')
    } finally {
      Reflect.deleteProperty(Object.prototype, 'then')
      Reflect.deleteProperty(Object.prototype, 'value')
    }
  })

  it('lists a name the root reports but holds no descriptor for, as a namespace with no leaves', () => {
    /**
     * Scenario: a root whose own names include one that answers no descriptor, as a Proxy over an
     * extensible target can.
     * Expectation: the service is built, and the name is listed as a namespace with no leaves.
     */
    const root = new Proxy(
      {},
      {
        ownKeys: () => ['ghost'],
        getOwnPropertyDescriptor: () => undefined
      }
    )

    const service = new ConfigService(root as never)

    expect(service.toJSON().namespaces).toEqual(['ghost'])
  })

  it('lists an enumerable data toJSON and then as namespaces, as only the non-enumerable pinned pair is skipped', () => {
    /**
     * Scenario: a root whose own data properties named toJSON and then are enumerable, which the
     * validated root never defines them as.
     * Expectation: both are namespaces of the service.
     */
    const root = Object.create(null) as Record<string, unknown>
    Reflect.defineProperty(root, 'toJSON', { value: () => ({}), enumerable: true })
    Reflect.defineProperty(root, 'then', { value: undefined, enumerable: true })

    const service = new ConfigService(root as never)

    expect(service.toJSON().namespaces).toEqual(['toJSON', 'then'])
  })
})
