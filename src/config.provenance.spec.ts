/**
 * Integration tests for the provenance the validation records.
 *
 * Layer: integration.
 * Goal: prove that the module provides and exports a frozen, value-free record of which declared
 * variables the source supplied as a non-empty string, that it names declared variables only, that
 * the testing entry records the same thing, and that no source value reaches it.
 * Mocks: none. Sources are in-test records.
 */

import { Inject, Injectable, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { z } from 'zod'

import { BymaxConfigModule } from './config.module'
import { bymaxConfigProvenanceProvider, createValidatedConfig } from './config.providers'
import { BYMAX_CONFIG, BYMAX_CONFIG_PROVENANCE } from './config.tokens'
import type { ConfigProvenance } from './config.tokens'
import { defineEnv } from './define-env'
import { provenanceOf } from './provenance'
import { configTestingModule } from './testing/config-testing.module'
import { createTestConfig } from './testing/create-test-config'
import * as publicApi from './index'

const SENTINEL = 'provenance-sentinel-0123456789-abcdef'

const schema = defineEnv({
  server: z.object({
    port: z.coerce.number().default(3000),
    name: z.string().default('app'),
    token: z.string().optional(),
    pepper: z.string().default('')
  }),
  db: z.object({ url: z.string().meta({ env: 'DATABASE_URL' }) })
})

/** A provider that reads the provenance through its token. */
@Injectable()
class Reader {
  public constructor(
    @Inject(BYMAX_CONFIG_PROVENANCE) public readonly provenance: ConfigProvenance,
    @Inject(BYMAX_CONFIG) public readonly config: unknown
  ) {}
}

/** A module that reads the provenance without importing the config module. */
@Module({ providers: [Reader], exports: [Reader] })
class ReaderModule {}

/** Compile the module over a source and return the reader. */
async function readerFor(source: Record<string, string | undefined>): Promise<Reader> {
  const moduleRef = await Test.createTestingModule({
    imports: [BymaxConfigModule.forRoot({ schema, source }), ReaderModule]
  }).compile()
  return moduleRef.get(Reader, { strict: false })
}

describe('BYMAX_CONFIG_PROVENANCE', () => {
  it('records the declared variables the source held as a non-empty string', async () => {
    /**
     * Supplied versus defaulted.
     *
     * `SERVER_NAME` is supplied; `SERVER_PORT` and `SERVER_TOKEN` are absent and `SERVER_PEPPER` is
     * an empty string, which counts as not supplied.
     */
    const reader = await readerFor({
      DATABASE_URL: 'db',
      SERVER_NAME: 'x',
      SERVER_PEPPER: ''
    })

    expect([...reader.provenance.supplied].sort()).toEqual(['DATABASE_URL', 'SERVER_NAME'])
  })

  it('lists every declared variable, supplied or not, and nothing else', async () => {
    /**
     * Declared set.
     *
     * Variables the schema does not read are neither supplied nor declared, whatever the source holds.
     */
    const reader = await readerFor({
      DATABASE_URL: 'db',
      UNRELATED_FOREIGN: SENTINEL,
      PATH: '/bin'
    })

    expect([...reader.provenance.declared].sort()).toEqual([
      'DATABASE_URL',
      'SERVER_NAME',
      'SERVER_PEPPER',
      'SERVER_PORT',
      'SERVER_TOKEN'
    ])
    expect(reader.provenance.supplied.has('UNRELATED_FOREIGN')).toBe(false)
    expect(reader.provenance.supplied.has('PATH')).toBe(false)
  })

  it('is frozen, and holds no source value', async () => {
    /**
     * Value-free by construction.
     *
     * A sentinel is placed in every source value; it appears nowhere in the record, and the record
     * and its sets cannot be changed.
     */
    const reader = await readerFor({
      DATABASE_URL: SENTINEL,
      SERVER_NAME: SENTINEL,
      SERVER_TOKEN: SENTINEL,
      FOREIGN: SENTINEL
    })

    const text = JSON.stringify([
      [...reader.provenance.supplied],
      [...reader.provenance.declared],
      Object.keys(reader.provenance)
    ])

    expect(text).not.toContain(SENTINEL)
    expect(Object.isFrozen(reader.provenance)).toBe(true)
    expect(() => (reader.provenance.supplied as Set<string>).add('X')).toThrow(TypeError)
    expect(() => (reader.provenance.declared as Set<string>).clear()).toThrow(TypeError)
  })

  it('reads a variable an override renamed under its override name', async () => {
    /**
     * `meta({ env })`.
     *
     * The record names the variable the leaf reads, as the validation does.
     */
    const reader = await readerFor({ DATABASE_URL: 'db' })

    expect(reader.provenance.supplied.has('DATABASE_URL')).toBe(true)
    expect(reader.provenance.declared.has('DB_URL')).toBe(false)
  })

  it('is provided to a module that does not import the config module', async () => {
    /**
     * Global export.
     *
     * The token travels with `BYMAX_CONFIG`: global by default, exported beside it.
     */
    const reader = await readerFor({ DATABASE_URL: 'db' })

    expect(reader.provenance.supplied.has('DATABASE_URL')).toBe(true)
  })

  it('is the record of the very configuration it is injected beside', async () => {
    /**
     * One validation, one record.
     *
     * The record is looked up by the frozen configuration, so the two cannot come from different parses.
     */
    const reader = await readerFor({ DATABASE_URL: 'db' })

    expect(provenanceOf(reader.config as object)).toBe(reader.provenance)
  })
})

describe('provenance outside the module', () => {
  it('is recorded by createValidatedConfig', () => {
    /**
     * Direct call.
     */
    const config = createValidatedConfig({
      schema,
      source: { DATABASE_URL: 'db', SERVER_NAME: 'n' }
    })

    expect([...(provenanceOf(config)?.supplied ?? [])].sort()).toEqual([
      'DATABASE_URL',
      'SERVER_NAME'
    ])
  })

  it('answers undefined for an object that was not validated here', () => {
    /**
     * Unknown objects.
     */
    expect(provenanceOf({})).toBeUndefined()
  })

  it('is recorded by createTestConfig, synthesised and overridden leaves counting as supplied', () => {
    /**
     * Testing entry.
     *
     * Synthesis writes a placeholder for each required leaf, and an override writes its own; both are
     * source values, so both are supplied. A defaulted optional leaf is not.
     */
    const config = createTestConfig(schema, { server: { name: 'override' } })

    const supplied = provenanceOf(config)?.supplied
    expect(supplied?.has('SERVER_NAME')).toBe(true)
    expect(supplied?.has('DATABASE_URL')).toBe(true)
  })

  it('is provided by configTestingModule', async () => {
    /**
     * Testing module.
     */
    const moduleRef = await Test.createTestingModule({
      imports: [configTestingModule(schema, { server: { name: 'n' } }), ReaderModule]
    }).compile()

    const reader = moduleRef.get(Reader, { strict: false })

    expect(reader.provenance.supplied.has('SERVER_NAME')).toBe(true)
    expect(reader.provenance.declared.has('SERVER_PORT')).toBe(true)
  })
})

describe('the provenance provider', () => {
  it('refuses a configuration this module did not validate', () => {
    /**
     * Guard.
     *
     * A graph that replaced `BYMAX_CONFIG` with its own object has no record to inject, and the provider
     * says so instead of handing out an empty one.
     */
    const useFactory: (config: unknown) => unknown = Reflect.get(
      bymaxConfigProvenanceProvider,
      'useFactory'
    )

    expect(() => useFactory({})).toThrow('has no provenance record')
  })
})

describe('public surface', () => {
  it('exports the token from the root entry and only the token', () => {
    /**
     * New public names.
     *
     * The token is public; the lookup helper is not.
     */
    expect(publicApi.BYMAX_CONFIG_PROVENANCE).toBe(BYMAX_CONFIG_PROVENANCE)
    expect(typeof BYMAX_CONFIG_PROVENANCE).toBe('symbol')
    expect(Object.keys(publicApi)).not.toContain('provenanceOf')
  })
})
