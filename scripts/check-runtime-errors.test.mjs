/**
 * @fileoverview Tests for the runtime-error tripwire: the ceiling passes, one above it fails, and a
 * report it cannot read fails.
 * @layer scripts
 */

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const SCRIPT = fileURLToPath(new URL('./check-runtime-errors.mjs', import.meta.url))
const root = mkdtempSync(join(tmpdir(), 'runtime-errors-'))
after(() => rmSync(root, { recursive: true, force: true }))

/** Runs the tripwire on a report file holding `content`, named by `MUTATION_REPORT`. */
function run(content) {
  const report = join(root, 'report.json')
  writeFileSync(report, content)
  return spawnSync(process.execPath, [SCRIPT], {
    encoding: 'utf8',
    env: { ...process.env, MUTATION_REPORT: report }
  })
}

/** A report with `errors` runtime errors and one killed mutant, spread over two files. */
function report(errors) {
  const mutants = Array.from({ length: errors }, () => ({ status: 'RuntimeError' }))
  return JSON.stringify({
    files: { 'src/a.ts': { mutants }, 'src/b.ts': { mutants: [{ status: 'Killed' }] } }
  })
}

test('passes at the ceiling of 25 runtime errors', () => {
  const { status, stdout } = run(report(25))

  assert.equal(status, 0)
  assert.match(stdout, /25 RuntimeError/)
})

test('fails at 26 runtime errors', () => {
  const { status, stderr } = run(report(26))

  assert.equal(status, 1)
  assert.match(stderr, /26 RuntimeError/)
})

test('fails on a report with no mutant and on one that is not a report', () => {
  for (const content of ['{"files":{}}', '{}', 'not json']) {
    assert.equal(run(content).status, 1, content)
  }
})

test('fails when no report is named', () => {
  const env = { ...process.env }
  delete env.MUTATION_REPORT

  assert.equal(spawnSync(process.execPath, [SCRIPT], { env }).status, 1)
})

test('the full mutation workflow runs the tripwire on the merged report', () => {
  const workflow = readFileSync(
    new URL('../.github/workflows/mutation-full.yml', import.meta.url),
    'utf8'
  )

  assert.match(workflow, /^ {6}post-merge-command: node scripts\/check-runtime-errors\.mjs$/m)
})
