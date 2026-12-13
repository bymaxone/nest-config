/**
 * @fileoverview Refuses a spec that runs the library while Jest collects it: at the top level, in a
 * `describe` body or in an `.each` table. A mutant that throws there stops the whole suite from
 * running, so a mutation run records a runtime error, outside the score, instead of a failed
 * assertion. Calls are followed through the helpers declared in the same file, not through the
 * helpers of another one.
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
const LIBRARY = /^(\.\.?\/|@bymax-one\/nest-config)/

/** A sibling module that holds no code of the library. */
const DATA_ONLY = /\.(data|types)$/

/** The identifier a call chain starts from: `a` in `a.b(c)`. */
function rootName(node: ts.Node): string {
  if (ts.isIdentifier(node)) return node.text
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

/** Whether a node mentions one of the names. */
function mentions(node: ts.Node, names: ReadonlySet<string>): boolean {
  if (ts.isIdentifier(node) && names.has(node.text)) return true
  return ts.forEachChild(node, (child) => mentions(child, names) || undefined) ?? false
}

/** Adds the file's own helpers whose body reaches one of the names, in declaration order. */
function addHelpers(file: ts.SourceFile, names: Set<string>): void {
  for (const statement of file.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name && statement.body) {
      if (mentions(statement.body, names)) names.add(statement.name.text)
    }
    if (!ts.isVariableStatement(statement)) continue
    for (const { name, initializer } of statement.declarationList.declarations) {
      if (!initializer || !ts.isArrowFunction(initializer)) continue
      if (mentions(initializer.body, names)) names.add(name.getText(file))
    }
  }
}

/** Whether a function is the body of a `describe`, which Jest runs during collection. */
function isDescribeBody(node: ts.Node): boolean {
  return ts.isCallExpression(node.parent) && rootName(node.parent.expression) === 'describe'
}

/** Each library call a spec evaluates during collection, as `line name`. */
function collectionCalls(source: string): string[] {
  const file = ts.createSourceFile('spec.ts', source, ts.ScriptTarget.Latest, true)
  const names = importedNames(file)
  addHelpers(file, names)
  const found: string[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionLike(node) && !isDescribeBody(node)) return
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

describe('what counts as running during collection', () => {
  it.each([
    ['a top-level call', 'const value = build()', ['2 build']],
    ['a call in a describe body', "describe('a', () => {\n  build()\n})", ['3 build']],
    ['a call in an each table', "it.each([build()])('a', (value) => value)", ['2 build']],
    ['a constructor', 'const value = new build()', ['2 build']],
    ['a helper of the file', 'const make = () => build()\nconst value = make()', ['3 make']],
    ['a declared helper', 'function make() { return build() }\nmake()', ['3 make']]
  ])('reports %s', (_label, source, expected) => {
    expect(collectionCalls(IMPORT + source)).toEqual(expected)
  })

  it.each([
    ['a call inside a test', "it('a', () => build())"],
    ['a call inside a hook', 'beforeAll(() => build())'],
    ['a row built inside the test', "it.each([() => build()])('a', (make) => make())"],
    ['a helper that no one calls during collection', 'const make = () => build()']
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
  it('run no library code while they are collected', () => {
    const files = [...specFiles('src'), ...specFiles('test')]
    const offenders = files.flatMap((path) =>
      collectionCalls(readFileSync(join(ROOT, path), 'utf8')).map((call) => `${path}:${call}`)
    )

    expect(files.length).toBeGreaterThan(50)
    expect(offenders).toEqual([])
  })
})
