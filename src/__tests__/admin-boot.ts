/**
 * Shared arrangement of the admin specs: one schema object registered with both the configuration
 * module and the admin module.
 *
 * Layer: test support.
 */

import { Test } from '@nestjs/testing'
import type { TestingModule } from '@nestjs/testing'

import { BymaxConfigModule } from '@bymax-one/nest-config'
import type { EnvSchema, EnvShape } from '@bymax-one/nest-config'

import { BymaxConfigAdminModule } from '../admin/admin.module'
import type { BymaxConfigAdminForRootOptions } from '../admin/admin.module-definition'

/** Compile both modules over a source. */
export function bootAdmin<TShape extends EnvShape>(
  schema: EnvSchema<TShape>,
  source: Record<string, string | undefined>,
  options: Omit<BymaxConfigAdminForRootOptions, 'schema'> = {}
): Promise<TestingModule> {
  const widened = schema as EnvSchema
  return Test.createTestingModule({
    imports: [
      BymaxConfigModule.forRoot({ schema: widened, source }),
      BymaxConfigAdminModule.forRoot({ ...options, schema: widened })
    ]
  }).compile()
}
