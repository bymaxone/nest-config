/**
 * @fileoverview Refuses a spec that calls the library while Jest collects it. A mutant that throws
 * there stops the whole suite from running, so a mutation run records a runtime error, outside the
 * score, instead of a failed assertion.
 *
 * Only a direct call is read: one of an imported name, written at the top level, in a `describe`
 * body or in an `.each` table. No other function body is entered, so a call made through a helper,
 * a callback or another file is not seen.
 *
 * @layer tests
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import * as ts from 'typescript'

const ROOT = resolve(__dirname, '..')

/** Imports that only compose a schema object: no mutant of them can throw. */
const COMPOSES_ONLY = new Set(['defineEnv'])

/** A specifier that points into this library. */
const LIBRARY = /^(\.\.?(\/|$)|@bymax-one\/nest-config)/

/** A sibling module that holds no code of the library. */
const DATA_ONLY = /\.(data|types)$/

/** The calls whose callback Jest runs during collection. */
const SUITES = new Set(['describe', 'xdescribe', 'fdescribe'])

/** The identifier a call chain starts from: `a` in `a.b(c)` and in `a.b`c`(d)`. */
function rootName(node: ts.Node): string {
  if (ts.isIdentifier(node)) return node.text
  if (ts.isTaggedTemplateExpression(node)) return rootName(node.tag)
  const inner = (node as { expression?: ts.Node }).expression
  return inner === undefined ? '' : rootName(inner)
}

/** The names a file imports from the library as values. */
function importedNames(file: ts.SourceFile): Set<string> {
  const names = new Set<string>()
  for (const statement of file.statements.filter(ts.isImportDeclaration)) {
    const from = (statement.moduleSpecifier as ts.StringLiteral).text
    const clause = statement.importClause
    if (!LIBRARY.test(from) || DATA_ONLY.test(from) || !clause || clause.isTypeOnly) continue
    if (clause.name) names.add(clause.name.text)
    const bound = clause.namedBindings
    if (bound === undefined) continue
    if (ts.isNamespaceImport(bound)) names.add(bound.name.text)
    else for (const element of bound.elements) names.add(element.name.text)
  }
  for (const name of COMPOSES_ONLY) names.delete(name)
  return names
}

/** Whether a function is the body of a suite, which runs while the file is collected. */
function isSuiteBody(node: ts.Node): boolean {
  const { parent } = node
  return ts.isCallExpression(parent) && SUITES.has(rootName(parent.expression))
}

/** Each direct library call a spec makes during collection, as `line name`. */
function collectionCalls(source: string): string[] {
  const file = ts.createSourceFile('spec.ts', source, ts.ScriptTarget.Latest, true)
  const names = importedNames(file)
  const found: string[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionLike(node) && !isSuiteBody(node)) return
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const name = rootName(node.expression)
      const { line } = file.getLineAndCharacterOfPosition(node.getStart(file))
      if (names.has(name)) found.push(`${String(line + 1)} ${name}`)
    }
    ts.forEachChild(node, visit)
  }
  ts.forEachChild(file, visit)
  return found
}

/** The spec files under a directory of the repository. */
function specFiles(directory: string): string[] {
  return readdirSync(join(ROOT, directory), { recursive: true, encoding: 'utf8' })
    .filter((path) => /[.-](spec|test)\.ts$/.test(path))
    .map((path) => join(directory, path))
}

const IMPORT = "import { build } from './build'\n"

describe('what counts as a call during collection', () => {
  it.each([
    ['a top-level call', 'const value = build()', ['2 build']],
    ['a constructor', 'const value = new build()', ['2 build']],
    ['a call in a describe body', "describe('a', () => {\n  build()\n})", ['3 build']],
    ['a call in a table describe', "describe.each([1])('a', () => build())", ['2 build']],
    [
      'a call in a template table describe',
      "describe.each`a\\n${1}`('a', () => build())",
      ['2 build']
    ],
    ['a call in a skipped describe', "xdescribe('a', () => build())", ['2 build']],
    ['a call in a focused describe', "fdescribe('a', () => build())", ['2 build']],
    ['a call in an each table', "it.each([build()])('a', (value) => value)", ['2 build']]
  ])('reports %s', (_label, source, expected) => {
    expect(collectionCalls(IMPORT + source)).toEqual(expected)
  })

  it.each([
    ['a default import', "import api from './api'\napi()", ['2 api']],
    ['a namespace import', "import * as api from './api'\napi.build()", ['2 api']],
    ["an import from '..'", "import { build } from '..'\nbuild()", ['2 build']],
    ["an import from '.'", "import { build } from '.'\nbuild()", ['2 build']]
  ])('reports %s', (_label, source, expected) => {
    expect(collectionCalls(source)).toEqual(expected)
  })

  it.each([
    ['a call inside a test', "it('a', () => build())"],
    ['a call inside a hook', 'beforeAll(() => build())'],
    ['a call inside a table test', "it.each([1])('a', () => build())"],
    ['a call inside a template table test', "it.each`a\\n${1}`('a', () => build())"],
    ['a row built inside the test', "it.each([() => build()])('a', (make) => make())"],
    ['a helper, which is not followed', 'const make = () => build()\nmake()']
  ])('allows %s', (_label, source) => {
    expect(collectionCalls(IMPORT + source)).toEqual([])
  })

  it.each([
    ['a type-only import', "import type { build } from './build'\nbuild()"],
    ['a data module', "import { build } from './build.data'\nbuild()"],
    ['another package', "import { build } from 'zod'\nbuild()"],
    ['a schema composition', "import { defineEnv } from './define-env'\ndefineEnv({})"]
  ])('ignores %s', (_label, source) => {
    expect(collectionCalls(source)).toEqual([])
  })
})

describe('the specs of this repository', () => {
  it('make no direct library call while they are collected', () => {
    const files = [...specFiles('src'), ...specFiles('test')]
    const offenders = files.flatMap((path) =>
      collectionCalls(readFileSync(join(ROOT, path), 'utf8')).map((call) => `${path}:${call}`)
    )

    expect(files.length).toBeGreaterThan(50)
    expect(offenders).toEqual([])
  })
})
