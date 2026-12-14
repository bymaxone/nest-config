/**
 * @fileoverview Tests for the test-title gate: a title that carries a value of a mutated source file
 * fails, and a title that only uses one in its body or in an unprinted column passes.
 * @layer scripts
 *
 * Each case runs the real command against a throwaway tree and reads its exit status.
 */

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const SCRIPT = fileURLToPath(new URL('./check-test-titles.mjs', import.meta.url))
const MUTATE = ['src/**/*.ts', '!src/**/*.spec.ts', '!src/**/index.ts', '!src/**/*.data.ts']

const roots = []
after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

/** Runs the gate on a tree holding `files`, beside a Stryker config that selects `MUTATE`. */
function run(files) {
  const root = mkdtempSync(join(tmpdir(), 'test-titles-'))
  roots.push(root)
  const all = {
    'stryker.config.json': JSON.stringify({ mutate: MUTATE }),
    'src/lists.ts': "export const BASELINE = [{ name: 'a' }]\nexport const MARKERS = ['KEY']\n",
    'src/index.ts': "export { MARKERS } from './lists'\n",
    'src/cases.data.ts': "export const CASES = ['a']\n",
    ...files
  }
  for (const [path, source] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), source)
  }
  return spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' })
}

/** A spec that imports both lists, followed by `body`. */
const spec = (body) => ({
  'src/probe.spec.ts': `import { BASELINE, MARKERS } from './lists'\n${body}\n`
})

const refused = {
  'a table mapped from an imported list':
    "it.each(MARKERS.map((m) => [m]))('matches %s', () => {})",
  'an imported list as the table': "describe.each(MARKERS)('marker %s', () => {})",
  'a local table that reads an imported value':
    "const ROWS = [[BASELINE[0].name, 1]] as const\nit.each(ROWS)('keeps %s', () => {})",
  'a named column of an object row':
    "it.each([{ name: MARKERS[0], size: 1 }])('keeps $name', () => {})",
  'an object row printed whole': "it.each([{ name: MARKERS[0] }])('keeps %o', () => {})",
  'a template title': 'it(`keeps ${MARKERS[0]}`, () => {})',
  'a name derived through a const': "const FIRST = MARKERS[0]\ntest('keeps ' + FIRST, () => {})",
  'a modifier chain': "it.only.each(MARKERS)('keeps %s', () => {})",
  'a loop over an imported list': 'for (const m of MARKERS) {\n  it(`keeps ${m}`, () => {})\n}',
  'a forEach over an imported list': 'MARKERS.forEach((m) => {\n  it(`keeps ${m}`, () => {})\n})',
  'a tagged template table': "it.each`\n  name\n  ${MARKERS[0]}\n`('keeps $name', () => {})",
  'a quoted key of an object row': "it.each([{ 'name': MARKERS[0] }])('keeps $name', () => {})",
  'a table built by a mapper that reads an imported value':
    "it.each(['a'].map((k) => [k, MARKERS[0]]))('keeps %s %s', () => {})",
  'a local table built by such a mapper':
    "const ROWS = ['a'].map((k) => [k + MARKERS[0]])\nit.each(ROWS)('keeps %s', () => {})",
  'a local arrow called by a title':
    'const label = (i) => MARKERS[i]\nit(`keeps ${label(0)}`, () => {})',
  'a function declared below the title that calls it':
    'it(label(), () => {})\nfunction label() {\n  return MARKERS[0]\n}',
  'a table whose name a later block declares again':
    "describe('a', () => {\n  const ROWS = [[MARKERS[0]]]\n  it.each(ROWS)('keeps %s', () => {})\n})\ndescribe('b', () => {\n  const ROWS = [['x']]\n  it.each(ROWS)('keeps %s', () => {})\n})",
  'a shorthand property of an object row':
    "const name = MARKERS[0]\nit.each([{ name }])('keeps $name', () => {})",
  'a name destructured from an imported value':
    'const [first] = MARKERS\nit(`keeps ${first}`, () => {})',
  'a member of a namespace import':
    "import * as lists from './lists'\nit('keeps ' + lists.MARKERS[0], () => {})",
  'a map that declares the tests': 'MARKERS.map((m) => it(`keeps ${m}`, () => {}))',
  'a flatMap that declares the tests': 'MARKERS.flatMap((m) => it(`keeps ${m}`, () => {}))',
  'a for...in over an imported object':
    'for (const key in BASELINE[0]) {\n  it(`keeps ${key}`, () => {})\n}',
  'a parameter default of a declared function':
    'function label(m = MARKERS[0]) {\n  return m\n}\nit(`keeps ${label()}`, () => {})',
  'a default of a destructured name':
    'const { key = MARKERS[0] } = {}\nit(`keeps ${key}`, () => {})',
  'a declared function passed to a map':
    'function declare(m) {\n  it(`keeps ${m}`, () => {})\n}\nMARKERS.map(declare)',
  'a const arrow passed to a forEach':
    'const declare = (m) => it(`keeps ${m}`, () => {})\nMARKERS.forEach(declare)',
  'a positional placeholder in a title held in a constant':
    "const TITLE = 'marker %s'\nit.each(MARKERS)(TITLE, () => {})",
  'a named column in a title held in a constant':
    "const TITLE = 'keeps $name'\nit.each([{ name: MARKERS[0] }])(TITLE, () => {})",
  'a column under a computed key':
    "const key = 'name'\nit.each([{ [key]: MARKERS[0] }])('keeps $name', () => {})",
  'a column named with a letter outside ASCII':
    "it.each([{ é: MARKERS[0] }])('keeps $é', () => {})",
  'a title constant read through a non-null assertion':
    "const TITLE = 'marker %s'\nit.each(MARKERS)(TITLE!, () => {})",
  'a column whose name is not an identifier':
    "it.each([{ 'env-key': MARKERS[0] }])('keeps $env-key', () => {})",
  'a tagged column whose name is not an identifier':
    "it.each`\n  env-key\n  ${MARKERS[0]}\n`('keeps $env-key', () => {})",
  'a row printed through %O': "it.each(MARKERS)('keeps %O', () => {})",
  'a tagged column whose heading holds a space':
    "it.each`\n  env key\n  ${MARKERS[0]}\n`('keeps $envkey', () => {})",
  'an array row in a table that is not all arrays':
    "it.each([['a', MARKERS[0]], 'b'])('keeps %s', () => {})",
  'a row printed by a second %#': "it.each(MARKERS)('keeps %# %#', () => {})",
  'a placeholder written with an escape': "it.each(MARKERS)('keeps \\u0025s', () => {})",
  'a title built from two literals': "it.each(MARKERS)('keeps %' + 's', () => {})",
  'a title built around a substitution': "it.each(MARKERS)(`keeps ${'%'}s`, () => {})",
  'a cell after a spread in its row':
    "it.each([[...[], 'a', MARKERS[0]]])('keeps %s %s', () => {})",
  'a property that a row spreads in': "it.each([{ ...{ a: MARKERS[0] } }])('keeps $a', () => {})",
  'a printed key that a spread overwrites':
    "it.each([{ name: 'a', ...{ name: MARKERS[0] } }])('keeps $name', () => {})",
  'a printed key that a computed property overwrites':
    "it.each([{ name: 'a', ['name']: MARKERS[0] }])('keeps $name', () => {})",
  'a row printed by a reference longer than its key':
    "it.each([{ name: 'a', value: MARKERS[0] }])('keeps $names', () => {})",
  'a row printed by a path into a dotted key':
    "it.each([{ 'a.b': 'x', value: MARKERS[0] }])('keeps $a.b', () => {})",
  'a tagged row printed by a reference that is no column':
    "it.each`\n  name | value\n  ${'a'} | ${MARKERS[0]}\n`('keeps $names', () => {})",
  'a tagged column named by a title built from two literals':
    "it.each`\n  name\n  ${MARKERS[0]}\n`('keeps $' + 'name', () => {})",
  'a key that a shorter key is the start of':
    "it.each([{ a: 'x', 'a-b': MARKERS[0] }])('keeps $a-b', () => {})",
  'a key that holds a pattern character':
    "it.each([{ 'a+b': MARKERS[0] }])('keeps $a+b', () => {})",
  'a cell past the count, appended by a second %#':
    "it.each([['a', 'b', MARKERS[0]]])('keeps %# %#', () => {})"
}

for (const [name, body] of Object.entries(refused)) {
  test(`refuses ${name}`, () => {
    const { status, stderr } = run(spec(body))

    assert.equal(status, 1, stderr)
    assert.match(stderr, /src\/probe\.spec\.ts:\d+/)
  })
}

test('refuses a value that reaches the title through a barrel or the package name', () => {
  for (const from of ['.', '@bymax-one/nest-config']) {
    const { status, stderr } = run({
      'src/probe.spec.ts': `import { MARKERS } from '${from}'\nit.each(MARKERS)('keeps %s', () => {})\n`
    })

    assert.equal(status, 1, stderr)
  }
})

const accepted = {
  'a constant title over a table that holds no mutated value':
    "const TITLE = 'marker %s'\nit.each(['x'])(TITLE, () => {})",
  'a local table that stores thunks calling the library':
    "const ROWS = [['a', () => MARKERS]]\nit.each(ROWS.slice(0))('keeps %s', () => {})",
  'a thunk stored under an object key':
    "const ROWS = [{ name: 'a', boot: () => MARKERS }]\nit.each(ROWS.slice(0))('$name', () => {})",
  'a tagged template column that is not printed':
    "it.each`\n  name | value\n  ${'a'} | ${MARKERS[0]}\n`('keeps $name', () => {})",
  'an imported value used only in the body':
    "it('keeps the list', () => {\n  expect(MARKERS).toHaveLength(1)\n})",
  'an imported value in a column the title does not print':
    "it.each([['a', MARKERS[0]]])('keeps %s, 100%%', () => {})",
  'an unprinted column of a row that carries a cast':
    "it.each([['a', MARKERS[0]] as const])('keeps %s', () => {})",
  'an unprinted column after the row number written as %#':
    "it.each([['a', MARKERS[0]]])('case %# %s', () => {})",
  'an unprinted column after the row number written as %$':
    "it.each([['a', MARKERS[0]]])('case %$ %s', () => {})",
  'an unprinted column beside the row index written as $#':
    "it.each([{ name: 'a', value: MARKERS[0] }])('$# keeps $name', () => {})",
  'a tagged unprinted column beside the row index written as $#':
    "it.each`\n  name | value\n  ${'a'} | ${MARKERS[0]}\n`('$# keeps $name', () => {})",
  'an unprinted column beside a key that is not an identifier':
    "it.each([{ 'env-key': 'a', value: MARKERS[0] }])('keeps $env-key', () => {})",
  'an unprinted column beside a dollar that names no key':
    "it.each([{ name: 'a', value: MARKERS[0] }])('costs $5 $name', () => {})",
  'an unprinted column beside a percent sign that fills nothing':
    "it.each([{ name: 'a', value: MARKERS[0] }])('100% of $name', () => {})",
  'an unprinted column beside a path into a printed one':
    "it.each([{ name: { first: 'a' }, value: MARKERS[0] }])('keeps $name.first', () => {})",
  'a named column that is not printed':
    "it.each([{ name: 'a', value: MARKERS[0] }])('keeps $name', () => {})",
  'a title with no placeholder over an imported table': "it.each(MARKERS)('keeps it', () => {})",
  'a property that shares an imported name': "it('keeps ' + process.MARKERS, () => {})",
  'a table whose name a later block binds to an imported value':
    "describe('a', () => {\n  const ROWS = [['x']]\n  it.each(ROWS)('keeps %s', () => {})\n})\ndescribe('b', () => {\n  const ROWS = [MARKERS[0]]\n  it('keeps it', () => ROWS)\n})",
  'a title name that a test body also binds to an imported value':
    "it('keeps the list', () => {\n  const name = MARKERS[0]\n  return name\n})\nfor (const name of ['a']) {\n  it(`keeps ${name}`, () => {})\n}",
  'a parameter that shadows an imported name':
    "for (const value of ['a']) {\n  const label = (MARKERS) => MARKERS\n  it(`keeps ${label(value)}`, () => {})\n}",
  'a default no title reads':
    "function label(m = MARKERS[0]) {\n  return 'x'\n}\nit(label(), () => {})"
}

for (const [name, body] of Object.entries(accepted)) {
  test(`accepts ${name}`, () => {
    const { status, stderr } = run(spec(body))

    assert.equal(status, 0, stderr)
  })
}

test('accepts a value of a file the mutation run leaves alone', () => {
  const { status, stderr } = run({
    'src/probe.spec.ts': "import { CASES } from './cases.data'\nit.each(CASES)('%s', () => {})\n"
  })

  assert.equal(status, 0, stderr)
})

test('fails when there is no spec to read', () => {
  assert.equal(run({}).status, 1)
})
