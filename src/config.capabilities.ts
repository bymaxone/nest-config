/**
 * @fileoverview What this package says about itself to a host that collects capability
 * contributions: the closed list of names, the contributor and the module that registers it.
 *
 * The contract is declared here and not imported, so the published package depends on no other
 * for it, at run time or in its declarations. A spec holds these declarations to the real ones.
 * @layer Module
 */

import { Injectable, Module, SetMetadata } from '@nestjs/common'

/** The version of this package, which the build writes in. */
declare const __PACKAGE_VERSION__: string

/** Every capability name this package can contribute. The list is closed. */
export const BYMAX_CONFIG_CAPABILITIES = Object.freeze(['config'] as const)

/** The metadata key a host reads to find a contributor. */
const CONTRIBUTOR_METADATA = 'bymax-one:capability-contributor'

/** The revision of the contract the contribution is written against. */
const CONTRACT_VERSION = 1

/** One feature a package reports. */
export interface ConfigCapabilityEntry {
  readonly name: string
  readonly isEnabled: boolean
  readonly isPublic?: boolean
}

/** What one contributor says about itself. */
export interface ConfigCapabilityContribution {
  readonly contractVersion: typeof CONTRACT_VERSION
  readonly package: string
  readonly version: string
  readonly capabilities: readonly ConfigCapabilityEntry[]
}

/** A provider that contributes capabilities. */
export interface ConfigCapabilityContributor {
  contributeCapabilities(): ConfigCapabilityContribution
}

/**
 * Built once, from constants: nothing of a configuration, its variables or its paths can reach it.
 * Wiring the module is the only switch, so the capability is on wherever the contributor exists.
 */
const CONTRIBUTION: ConfigCapabilityContribution = Object.freeze({
  contractVersion: CONTRACT_VERSION,
  package: '@bymax-one/nest-config',
  version: __PACKAGE_VERSION__,
  capabilities: Object.freeze(
    BYMAX_CONFIG_CAPABILITIES.map((name) =>
      Object.freeze({ name, isEnabled: true, isPublic: false })
    )
  )
})

/** Contributes the capabilities of this package. */
@SetMetadata(CONTRIBUTOR_METADATA, BYMAX_CONFIG_CAPABILITIES)
@Injectable()
export class ConfigCapabilitiesContributor implements ConfigCapabilityContributor {
  /**
   * Say what this package provides. It is synchronous and never throws.
   *
   * @returns The same frozen contribution on every call.
   */
  public contributeCapabilities(): ConfigCapabilityContribution {
    return CONTRIBUTION
  }
}

/**
 * Registers the contributor. It is a static module, so an application that registers the
 * configuration more than once still holds one contributor: a host refuses a name claimed twice.
 */
@Module({ providers: [ConfigCapabilitiesContributor] })
export class ConfigCapabilitiesModule {}
