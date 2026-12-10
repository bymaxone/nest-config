/**
 * @fileoverview Every path that runs Jest here passes `--experimental-vm-modules`: NestJS ships ES
 * modules only, and a Jest process without the flag loads no spec that imports it. Mutation testing
 * does not run on pull requests, so a missing flag on its paths shows only after a merge.
 * @layer scripts
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const FLAG = '--experimental-vm-modules'
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

test('every package script that runs Jest passes the flag to Node', () => {
  const { scripts } = JSON.parse(read('package.json'))
  const jestScripts = Object.values(scripts).filter((command) => /\bjest\b/.test(command))

  assert.notEqual(jestScripts.length, 0)
  for (const command of jestScripts) {
    assert.ok(command.startsWith(`node ${FLAG} node_modules/jest/bin/jest.js`), command)
  }
})

test('the Stryker test runner starts Node with the flag', () => {
  assert.ok(JSON.parse(read('stryker.config.json')).testRunnerNodeArgs.includes(FLAG))
})

test('both mutation workflows hand the flag to the inventory, which runs Jest itself', () => {
  assert.match(
    read('.github/workflows/ci.yml'),
    /^ {6}mutation-inventory-node-options: --experimental-vm-modules$/m
  )
  assert.match(
    read('.github/workflows/mutation-full.yml'),
    /^ {6}inventory-node-options: --experimental-vm-modules$/m
  )
})
