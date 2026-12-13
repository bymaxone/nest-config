/**
 * @fileoverview Refuses a spec that runs the library while Jest collects it: at the top level, in a
 * `describe` body or in an `.each` table. A mutant that throws there stops the whole suite from
 * running, so a mutation run records a runtime error, outside the score, instead of a failed
 * assertion.
 *
 * What runs during collection: everything outside a function, plus a function handed to a call,
 * whether written there or passed by name. What does not: the body of a test or a hook, what is
 * handed to them, and a function that is only stored. Calls are followed through the functions of
 * the same file that are declared by name or bound to a variable. Not followed: methods, members
 * of a local object, functions held in an array or an object, and the functions of another file.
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

/** The expression under the parentheses and type operators around it. */
function unwrapped(node: ts.Node): ts.Node {
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node)
  ) {
    return unwrapped(node.expression)
  }
  return node
}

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

/** The functions whose callback Jest runs after collection. */
const RUNS_LATER = new Set(['it', 'test', 'xit', 'fit', 'xtest'])
for (const hook of ['beforeAll', 'beforeEach', 'afterAll', 'afterEach']) RUNS_LATER.add(hook)

/** The name a function is bound to, when it has one. */
function boundName(node: ts.Node): string | undefined {
  if (ts.isFunctionDeclaration(node)) return node.name?.text
  if (!ts.isArrowFunction(node) && !ts.isFunctionExpression(node)) return undefined
  const { parent } = node
  return ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)
    ? parent.name.text
    : undefined
}

/** Whether a call hands its functions to Jest to run after collection. */
function runsLater(call: ts.CallExpression | ts.NewExpression): boolean {
  return RUNS_LATER.has(rootName(call.expression))
}

/** Whether the body of a function is left unread: it runs later, or it is only stored. */
function isDeferred(node: ts.Node): boolean {
  let value = node
  while (unwrapped(value.parent) !== value.parent) value = value.parent
  const { parent } = value
  return !(ts.isCallExpression(parent) || ts.isNewExpression(parent)) || runsLater(parent)
}

/** Whether what a function runs when called mentions one of the names. */
function reaches(node: ts.Node, names: ReadonlySet<string>): boolean {
  if (ts.isIdentifier(node) && names.has(node.text)) return true
  return (
    ts.forEachChild(node, (child) => {
      if (ts.isFunctionLike(child) && isDeferred(child)) return undefined
      return reaches(child, names) || undefined
    }) ?? false
  )
}

/** Adds every named function of the file that reaches one of the names, until none is left. */
function addHelpers(file: ts.SourceFile, names: Set<string>): void {
  let size = -1
  const visit = (node: ts.Node): void => {
    const name = boundName(node)
    if (name !== undefined && reaches(node, names)) names.add(name)
    ts.forEachChild(node, visit)
  }
  while (size !== names.size) {
    size = names.size
    visit(file)
  }
}

/** The name an argument passes a function by: `a` in `f(a)` and in `f(a.b)`. */
function handedName(argument: ts.Node): string {
  const value = unwrapped(argument)
  return ts.isIdentifier(value) || ts.isPropertyAccessExpression(value) ? rootName(value) : ''
}

/** The library names a call runs: the one it starts from and the ones handed to it. */
function namesRunBy(call: ts.CallExpression | ts.NewExpression, names: ReadonlySet<string>) {
  const handed = runsLater(call) ? [] : Array.from(call.arguments ?? [], handedName)
  return [rootName(call.expression), ...handed].filter((name) => names.has(name))
}

/** Each library call a spec evaluates during collection, as `line name`. */
function collectionCalls(source: string): string[] {
  const file = ts.createSourceFile('spec.ts', source, ts.ScriptTarget.Latest, true)
  const names = importedNames(file)
  addHelpers(file, names)
  const found: string[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionLike(node) && isDeferred(node)) return
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const { line } = file.getLineAndCharacterOfPosition(node.getStart(file))
      for (const name of namesRunBy(node, names)) found.push(`${String(line + 1)} ${name}`)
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
    ['a declared helper', 'function make() { return build() }\nmake()', ['3 make']],
    ['a function expression', 'const make = function () { build() }\nmake()', ['3 make']],
    [
      'a helper of a describe body',
      "describe('a', () => {\n  const make = () => build()\n  make()\n})",
      ['4 make']
    ],
    [
      'a helper that calls one declared after it',
      'const outer = () => inner()\nconst inner = () => build()\nouter()',
      ['4 outer']
    ],
    ['a mapped table', "it.each([1].map(() => build()))('a', (value) => value)", ['2 build']],
    ['a generated describe', "[1].forEach(() => describe('a', () => build()))", ['2 build']],
    ['a skipped describe', "xdescribe('a', () => build())", ['2 build']],
    ['a function that calls itself at once', ';(() => build())()', ['2 build']],
    ['a library function handed over', '[1].map(build)', ['2 build']],
    ['a member handed over', '[1].map(build.strict)', ['2 build']],
    ['a non-null wrapped callback', '[1].map((() => build())!)', ['2 build']],
    ['a callback of a constructor', 'new Promise(() => build())', ['2 build']],
    ['a wrapped function handed over', '[1].map(build as () => void)', ['2 build']],
    ['a wrapped callback', '[1].map((() => build()) satisfies () => void)', ['2 build']],
    ['a helper as the body of a describe', "const a = () => build()\ndescribe('a', a)", ['3 a']]
  ])('reports %s', (_label, source, expected) => {
    expect(collectionCalls(IMPORT + source)).toEqual(expected)
  })

  it.each([
    ['a default import', "import api from './api'\napi()", ['2 api']],
    ['a namespace import', "import * as api from './api'\napi.build()", ['2 api']]
  ])('reports %s', (_label, source, expected) => {
    expect(collectionCalls(source)).toEqual(expected)
  })

  it.each(['..', '.'])("reports a call imported from '%s'", (from) => {
    expect(collectionCalls(`import { build } from '${from}'\nbuild()`)).toEqual(['2 build'])
  })

  it.each([
    ['a call inside a test', "it('a', () => build())"],
    ['a call inside a hook', 'beforeAll(() => build())'],
    ['a call inside a table test', "it.each([1])('a', () => build())"],
    ['a helper handed to a hook', 'const setup = () => build()\nbeforeAll(setup)'],
    ['a library function handed to a test', "it('a', build)"],
    ['a row built inside the test', "it.each([() => build()])('a', (make) => make())"],
    ['a helper that no one calls during collection', 'const make = () => build()'],
    ['a helper that only registers tests', "const add = () => it('a', () => build())\nadd()"],
    ['a helper that only returns a factory', 'const make = () => () => build()\nmake()'],
    ['a call inside a template table test', "it.each`a\\n${1}`('a', () => build())"],
    ['a wrapped function that is only stored', 'const make = (() => build()) as () => void']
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
