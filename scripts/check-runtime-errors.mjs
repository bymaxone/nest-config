/**
 * @fileoverview Runtime-error tripwire — fails the full mutation run when its merged report holds
 * far more `RuntimeError` mutants than an accepted run does.
 * @layer scripts
 *
 * Stryker leaves a `RuntimeError` mutant out of the score, so a run whose workers crash can lose
 * many mutants and still report 100. It is a ceiling on the count and judges no single mutant: an
 * entry per mutant would name a line and break on any edit above it.
 *
 * Usage: MUTATION_REPORT=<report.json> node scripts/check-runtime-errors.mjs
 */

import { readFileSync } from 'node:fs'

/** The count of the last accepted full run (49180033406). Recalibrate when the accepted count changes. */
const LAST_ACCEPTED = 15
const CEILING = LAST_ACCEPTED + 10

/** Reads the report and returns its mutants, refusing a file that holds none. */
function mutants(path) {
  if (!path) throw new Error('MUTATION_REPORT names no report')
  const { files } = JSON.parse(readFileSync(path, 'utf8'))
  const found = Object.values(files ?? {}).flatMap((file) => file.mutants ?? [])
  if (found.length === 0) throw new Error(`${path} holds no mutant`)
  return found
}

try {
  const count = mutants(process.env.MUTATION_REPORT).filter(
    (mutant) => mutant.status === 'RuntimeError'
  ).length
  const summary = `${count} RuntimeError mutants, ceiling ${CEILING} (last accepted ${LAST_ACCEPTED})`
  if (count > CEILING) throw new Error(`${summary}: read the report before accepting this run`)
  console.log(summary)
} catch (error) {
  console.error(`✖ ${error.message}`)
  process.exitCode = 1
}
