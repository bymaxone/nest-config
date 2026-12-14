/**
 * @fileoverview The built package against the capability contract: no published file refers to
 * the package that defines it, and the contribution carries the version of this package.
 * @layer Test
 */

import 'reflect-metadata'

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { BymaxConfigModule, defineEnv } from '@bymax-one/nest-config'
import type { Type } from '@nestjs/common'
import { ModulesContainer, NestFactory } from '@nestjs/core'

import { version } from '../../package.json'

const DIST = join(__dirname, '..', '..', 'dist')

const published = readdirSync(DIST, { recursive: true, encoding: 'utf8' }).filter((file) =>
  /\.(?:m?js|d\.m?ts)$/.test(file)
)

describe('the published package', () => {
  it('holds no reference to nest-core in its JavaScript or declarations', () => {
    expect(published).toEqual(expect.arrayContaining(['index.mjs', 'index.d.ts']))
    expect(
      published.filter((file) => readFileSync(join(DIST, file), 'utf8').includes('nest-core'))
    ).toEqual([])
  })

  it('contributes the version of the package it was built from', async () => {
    const root: Type = class Root {}
    const app = await NestFactory.createApplicationContext(
      { module: root, imports: [BymaxConfigModule.forRoot({ schema: defineEnv({}), source: {} })] },
      { logger: false, abortOnError: false }
    )
    const versions = [...app.get(ModulesContainer).values()].flatMap((module) =>
      [...module.providers.values()]
        .map(({ instance }) => instance as { contributeCapabilities?: () => { version: string } })
        .filter((instance) => typeof instance?.contributeCapabilities === 'function')
        .map((instance) => instance.contributeCapabilities?.().version)
    )
    await app.close()

    expect(versions).toEqual([version])
  })
})
