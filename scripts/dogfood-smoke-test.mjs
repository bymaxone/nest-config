#!/usr/bin/env node
/**
 * Dogfood smoke test: validates the published package shape before tagging.
 *
 * What this script validates:
 *   1. Build artifacts exist for every subpath (the ESM bundle and its .d.ts)
 *   2. Named exports resolve through `import` for every subpath
 *   3. Named exports resolve through `require` for every subpath
 *   4. The tarball contains only dist/ + meta files (the listing of `PACKAGE_TARBALL`, or an
 *      `npm pack` of the working tree without it)
 *   5. A minimal consumer, scaffolded in an OS temp dir, installs the tarball via a `file:`
 *      dependency, with `--ignore-scripts`, and resolves every subpath with both `import`
 *      and `require` through the published `exports` map
 *
 * Exit codes:
 *   0: all assertions pass
 *   1: one or more assertions failed (details printed to stderr)
 *   2: build artifacts missing (run `pnpm build` first)
 *
 * Usage:
 *   pnpm build && node scripts/dogfood-smoke-test.mjs
 *   PACKAGE_TARBALL=/path/to/package.tgz node scripts/dogfood-smoke-test.mjs
 */

import { existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { resolve, dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { execFileSync, execSync, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const pkg = require(resolve(ROOT, 'package.json'))

// `PACKAGE_TARBALL` names the tarball a release gate has already packed: the package is inspected
// from that file and installed by the consumer from it, not read from the working tree. Without it
// the script inspects `dist/` and packs the working tree, for a run on a developer machine.
const TARBALL = process.env['PACKAGE_TARBALL'] ?? ''
let packageRoot = ROOT
if (TARBALL !== '') {
  // Inside the repository, so Node resolves the peer dependencies from its `node_modules`. It is
  // removed when the process exits, whatever the exit code.
  const extracted = mkdtempSync(join(ROOT, '.dogfood-package-'))
  process.on('exit', () => rmSync(extracted, { recursive: true, force: true }))
  execFileSync('tar', ['-xzf', TARBALL, '-C', extracted, '--strip-components=1'])
  packageRoot = extracted
}

// The subpaths this package publishes, kept in sync with package.json "exports".
const SUBPATHS = ['.', './testing', './admin', './internal']

// Named runtime exports each subpath must resolve to. Type-only exports are
// erased in the emitted JS and so are intentionally absent here; the structural
// checks below (build artifacts, subpath resolution, tarball contents) gate the
// rest of the package shape.
const EXPECTED_EXPORTS = {
  '.': [
    'BymaxConfigModule',
    'ConfigService',
    'BYMAX_CONFIG',
    'BYMAX_CONFIG_OPTIONS',
    'defineEnv',
    'BymaxConfigValidationError',
    'ConfigErrorCode',
    'resolveSourceNames'
  ],
  './testing': ['createTestConfig', 'configTestingModule'],
  './admin': [
    'BymaxConfigAdminModule',
    'ConfigDescriptionService',
    'BYMAX_CONFIG_ADMIN_OPTIONS',
    'hasSecretMarker',
    'SECRET_NAME_MARKERS_ANYWHERE',
    'SECRET_NAME_MARKERS_LAST',
    'classifyLeaves',
    'findUnclassifiedLeaves'
  ],
  './internal': ['BymaxConfigModule', 'ConfigService', 'BYMAX_CONFIG', 'BymaxConfigValidationError']
}

const ALLOWED_TARBALL_PATHS = ['package.json', 'README.md', 'CHANGELOG.md', 'LICENSE', 'dist/']

let failures = 0
let consumerDir
let packOutDir

function fail(msg) {
  console.error(`  FAIL: ${msg}`)
  failures++
}

function pass(msg) {
  console.log(`  PASS: ${msg}`)
}

function section(title) {
  console.log(`\n${title}`)
}

function specifierFor(subpath) {
  return subpath === '.' ? pkg.name : `${pkg.name}${subpath.slice(1)}`
}

/**
 * Resolve a subpath's artifacts from the `exports` map as declared: one declaration file under
 * `types` and one ESM bundle under `default`, which serves `import` and `require` alike.
 */
function distArtifactsFor(subpath) {
  const entry = pkg.exports[subpath]
  const strip = (value, where) => {
    // A clear failure beats `p.replace is not a function`: the shape of the
    // `exports` map is exactly what this script exists to check, so a malformed
    // one has to say which subpath and which condition is wrong.
    if (typeof value !== 'string') {
      console.error(
        `Malformed exports entry for "${subpath}": ${where} is ${JSON.stringify(value)}, expected a path string.`
      )
      process.exit(2)
    }
    return value.replace(/^\.\//, '')
  }
  if (entry === undefined) {
    console.error(
      `Missing exports entry for "${subpath}": expected an object with "types" and "default".`
    )
    process.exit(2)
  }
  return { types: strip(entry.types, 'types'), esm: strip(entry.default, 'default') }
}

function checkBuildArtifacts() {
  section('1. Build artifacts')
  for (const subpath of SUBPATHS) {
    const { types, esm } = distArtifactsFor(subpath)
    for (const f of [types, esm]) {
      const abs = resolve(packageRoot, f)
      if (!existsSync(abs)) {
        console.error(`Missing build artifact: ${f}. Run "pnpm build" first.`)
        process.exit(2)
      }
      pass(f)
    }
  }
}

async function checkNamedExports() {
  for (const subpath of SUBPATHS) {
    const { esm } = distArtifactsFor(subpath)
    const expected = EXPECTED_EXPORTS[subpath]

    section(`2. Named exports through import: ${subpath}`)
    const esmModule = await import(resolve(packageRoot, esm))
    for (const name of expected) {
      if (name in esmModule) pass(`export ${name}`)
      else fail(`Missing export: ${name}`)
    }
    if (expected.length === 0) pass('no named exports declared yet')

    section(`3. Named exports through require: ${subpath}`)
    const requiredModule = require(resolve(packageRoot, esm))
    for (const name of expected) {
      if (name in requiredModule) pass(`required export ${name}`)
      else fail(`Missing export through require: ${name}`)
    }
    if (expected.length === 0) pass('no named exports declared yet')
  }
}

function packTarball() {
  if (TARBALL !== '') {
    // The member names of the file that is published, without the `package/` prefix npm adds.
    const files = execFileSync('tar', ['-tzf', TARBALL], { encoding: 'utf8' })
      .split('\n')
      .map((line) => line.replace(/^package\//, '').trim())
      .filter((line) => line !== '' && line !== 'package')
      .map((path) => ({ path }))
    return { tarballPath: TARBALL, files }
  }
  packOutDir = mkdtempSync(join(tmpdir(), 'dogfood-pack-'))
  const packJson = execSync(`npm pack --json --pack-destination "${packOutDir}"`, {
    cwd: ROOT,
    encoding: 'utf8'
  })
  const [result] = JSON.parse(packJson)
  return { tarballPath: resolve(packOutDir, result.filename), files: result.files }
}

function checkTarballContents(files) {
  section(TARBALL === '' ? '4. Tarball contents (npm pack)' : '4. Tarball contents')
  const unexpectedFiles = files
    .map((f) => f.path)
    .filter((f) => !ALLOWED_TARBALL_PATHS.some((prefix) => f === prefix || f.startsWith(prefix)))
  if (unexpectedFiles.length === 0) {
    pass(`Tarball contains only dist/ + meta files (${files.length} entries)`)
  } else {
    for (const f of unexpectedFiles) fail(`Unexpected file in tarball: ${f}`)
  }
}

function scaffoldConsumer(tarballPath) {
  consumerDir = mkdtempSync(join(tmpdir(), 'dogfood-consumer-'))
  const consumerPkgJson = {
    name: 'dogfood-consumer',
    version: '0.0.1',
    type: 'module',
    dependencies: { [pkg.name]: `file:${tarballPath}` }
  }
  writeFileSync(resolve(consumerDir, 'package.json'), JSON.stringify(consumerPkgJson, null, 2))
  // `--ignore-scripts`: no install script of the package or of anything it pulls in runs here.
  return spawnSync('pnpm', ['install', '--no-frozen-lockfile', '--ignore-scripts'], {
    cwd: consumerDir,
    encoding: 'utf8',
    timeout: 60_000
  })
}

function checkConsumerResolution() {
  const importCalls = SUBPATHS.map((s) => `import(${JSON.stringify(specifierFor(s))})`)
  const importProbe = [
    `Promise.all([${importCalls.join(', ')}])`,
    '.then(() => process.exit(0))',
    '.catch((e) => { console.error(e); process.exit(5) })'
  ].join('')
  const importResult = spawnSync('node', ['--input-type=module', '-e', importProbe], {
    cwd: consumerDir,
    encoding: 'utf8',
    timeout: 30_000
  })
  if (importResult.status === 0) pass('Specifiers resolve through import from consumer cwd')
  else fail(`Consumer import failed (code ${importResult.status}): ${importResult.stderr}`)

  const requireLines = SUBPATHS.map((s) => `require(${JSON.stringify(specifierFor(s))})`).join('\n')
  const requireResult = spawnSync('node', ['--input-type=commonjs', '-e', requireLines], {
    cwd: consumerDir,
    encoding: 'utf8',
    timeout: 30_000
  })
  if (requireResult.status === 0) pass('Specifiers resolve through require from consumer cwd')
  else fail(`Consumer require failed (code ${requireResult.status}): ${requireResult.stderr}`)
}

function checkConsumerInstall() {
  section('5. Consumer file: install smoke (packed tarball)')
  const { tarballPath, files } = packTarball()
  checkTarballContents(files)

  const installResult = scaffoldConsumer(tarballPath)
  if (installResult.status !== 0) {
    fail(`pnpm install in consumer failed: ${installResult.stderr}`)
    return
  }
  pass('pnpm install with packed tarball succeeded')
  checkConsumerResolution()
}

function cleanup() {
  for (const dir of [consumerDir, packOutDir]) {
    if (!dir) continue
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      // Best-effort cleanup: a leftover temp dir does not affect correctness.
    }
  }
}

checkBuildArtifacts()
await checkNamedExports()
try {
  checkConsumerInstall()
} catch (err) {
  fail(`Consumer scaffolding failed: ${err instanceof Error ? err.message : String(err)}`)
} finally {
  cleanup()
}

console.log('')
if (failures === 0) {
  console.log('All dogfood smoke assertions passed.')
  process.exit(0)
} else {
  console.error(`${failures} assertion(s) failed.`)
  process.exit(1)
}
