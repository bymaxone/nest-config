/**
 * @fileoverview Public surface of `@bymax-one/nest-config/admin`: the module and service that describe
 * the validated configuration without its secrets, and the schema-only helpers for an application's
 * tests.
 * @layer Barrel
 */

export { BymaxConfigAdminModule } from './admin.module'
export type {
  BymaxConfigAdminForRootAsyncOptions,
  BymaxConfigAdminForRootOptions
} from './admin.module-definition'
export { BYMAX_CONFIG_ADMIN_OPTIONS } from './admin.options'
export type { BymaxConfigAdminModuleOptions } from './admin.options'
export { classifyLeaves, findUnclassifiedLeaves } from './classify'
export type { LeafClassification } from './classify'
export { ConfigDescriptionService } from './description.service'
export {
  hasSecretMarker,
  SECRET_NAME_MARKERS_ANYWHERE,
  SECRET_NAME_MARKERS_LAST
} from './secret-markers'
export type {
  ConfigDescription,
  ConfigGroupDescription,
  ConfigMaskedReason,
  ConfigPlainValue,
  ConfigState,
  ConfigUrlDescription,
  ConfigVariableDescription
} from './types'
