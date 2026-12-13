/**
 * @fileoverview Dynamic-module definition of BymaxConfigAdminModule: the options token, the method
 * names `forRoot` / `forRootAsync`, and the `isGlobal` extra, which defaults to false.
 * @layer Module
 */

import { ConfigurableModuleBuilder } from '@nestjs/common'

import { bare } from '@bymax-one/nest-config/internal'

import { BYMAX_CONFIG_ADMIN_OPTIONS } from './admin.options'
import type { BymaxConfigAdminModuleOptions } from './admin.options'

/** The generated module class and the types of its registration parameters. */
export const { ConfigurableModuleClass, OPTIONS_TYPE, ASYNC_OPTIONS_TYPE } =
  new ConfigurableModuleBuilder<BymaxConfigAdminModuleOptions>({
    optionsInjectionToken: BYMAX_CONFIG_ADMIN_OPTIONS
  })
    .setClassMethodName('forRoot')
    .setExtras<{ isGlobal: boolean | null | undefined }>(
      { isGlobal: false },
      (definition, extras) => bare({ ...definition, global: extras.isGlobal === true })
    )
    .build()

/** Parameter type of `BymaxConfigAdminModule.forRoot`: the options plus the `isGlobal` extra. */
export type BymaxConfigAdminForRootOptions = typeof OPTIONS_TYPE

/** Parameter type of `BymaxConfigAdminModule.forRootAsync`: async options plus `isGlobal`. */
export type BymaxConfigAdminForRootAsyncOptions = typeof ASYNC_OPTIONS_TYPE
