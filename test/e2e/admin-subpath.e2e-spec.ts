/**
 * End-to-end specs for the `./admin` subpath against the built artifact.
 *
 * Layer: e2e.
 * Goal: verify that `BymaxConfigAdminModule` from `@bymax-one/nest-config/admin` reads the
 * configuration, the provenance record and the schema record the root entry produced, and that the
 * root bundle does not import the subpath.
 *
 * Each entry point is a separate bundle, so a record kept in two copies of the shared runtime is
 * visible only against `dist`; the unit suite resolves through `tsconfig` paths and sees one copy.
 *
 * Mocks: none. Exercises `@nestjs/testing` end to end, no network port bound.
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { Test } from '@nestjs/testing'
import { BymaxConfigModule } from '@bymax-one/nest-config'
import { BymaxConfigAdminModule, ConfigDescriptionService } from '@bymax-one/nest-config/admin'
import { configTestingModule } from '@bymax-one/nest-config/testing'

import { envSchema } from './fixtures/env.schema'
import { validSource } from './fixtures/valid-source'

describe('admin subpath (built artifact)', () => {
  /**
   * The root module and the admin module meet through the shared runtime, so a second copy of it
   * fails here with a missing schema record.
   */
  it('describes a configuration the root module validated', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        BymaxConfigModule.forRoot({ schema: envSchema, source: validSource }),
        BymaxConfigAdminModule.forRoot({ schema: envSchema })
      ]
    }).compile()

    const description = moduleRef.get(ConfigDescriptionService).describeConfig()

    expect(description.totals.variables).toBeGreaterThan(0)

    await moduleRef.close()
  })

  /**
   * A configuration built by the testing subpath carries the same record.
   */
  it('describes a configuration the testing module validated', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        configTestingModule(envSchema),
        BymaxConfigAdminModule.forRoot({ schema: envSchema })
      ]
    }).compile()

    const description = moduleRef.get(ConfigDescriptionService).describeConfig()

    expect(description.totals.variables).toBeGreaterThan(0)

    await moduleRef.close()
  })

  /**
   * An application that does not import the subpath does not load it.
   */
  it('keeps the root bundle free of an import of the admin subpath', () => {
    const root = readFileSync(resolve(process.cwd(), 'dist/index.mjs'), 'utf8')

    expect(root).not.toMatch(/['"](@bymax-one\/nest-config\/admin|\.\/admin[/'"])/)
  })
})
