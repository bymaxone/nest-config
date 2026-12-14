/**
 * @fileoverview Test-title gate — fails when a test title is derived from a value imported from a
 * mutated source file.
 * @layer scripts
 *
 * The mutation run records which tests cover a mutant by their full names, and runs a mutant against
 * those names. A title built from a value of a mutated file changes with the mutant, so the recorded
 * name selects no test.
 *
 * What it reads, in every spec of `src/`: the title of `it`, `test` and `describe`, and the table of
 * `.each`. Of a literal or tagged-template table it reads every column the title could print; a table
 * built by an expression is read whole. Columns are left out only for a title that is one literal,
 * written in the call or as the initializer of the constant of the spec that it names: any other
 * title is taken to print every column. A file counts as mutated when the `mutate` globs of
 * `stryker.config.json` select it, or when it re-exports one that does.
 *
 * The limit: the reading is static, stays within one spec and follows names, not the values a call
 * passes. A title or a table is read for the imported names themselves and for what takes a value
 * from them in one of these forms: a `const`, `let` or `var` initializer, destructured or not; a
 * default of a parameter or of a destructured name, even where every call overrides it; a function
 * declaration; the variable of a `for...of` or `for...in`; and the first parameter of a `forEach`,
 * `map` or `flatMap` callback that is written in place, or that is a function the spec declares
 * under the name passed. No other route is followed, such as a helper file, a later assignment, an
 * imported or aliased title constant, a wrapped, aliased or overloaded callback, a function stored in
 * an array or property, or the parameter of an `.each` callback.
 *
 * Usage: node scripts/check-test-titles.mjs [--root <dir>]
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, matchesGlob, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

const SELF_NAME = '@bymax-one/nest-config'
/** The array methods whose callback takes an element as its first parameter. */
const ITERATORS = new Set(['forEach', 'map', 'flatMap'])
const TEST_FUNCTIONS = new Set(['it', 'test', 'describe', 'fit', 'xit', 'xtest', 'xdescribe'])

const rootFlag = process.argv.indexOf('--root')
const root = resolve(
  rootFlag === -1 ? fileURLToPath(new URL('..', import.meta.url)) : process.argv[rootFlag + 1]
)
const { mutate } = JSON.parse(readFileSync(join(root, 'stryker.config.json'), 'utf8'))

/** Parses one file of the tree. */
function parse(path) {
  return ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
}

/** Tells whether the `mutate` globs, read in order, select `path`. */
function isMutated(path) {
  const name = relative(root, path)
  return mutate.reduce((selected, glob) => {
    const negated = glob.startsWith('!')
    return matchesGlob(name, negated ? glob.slice(1) : glob) ? !negated : selected
  }, false)
}

/** The file of the tree that `specifier`, written in `from`, names, or `undefined` for a package. */
function resolveModule(from, specifier) {
  const own = specifier === SELF_NAME || specifier.startsWith(`${SELF_NAME}/`)
  if (!own && !specifier.startsWith('.')) return undefined
  const base = own
    ? join(root, 'src', specifier.slice(SELF_NAME.length))
    : resolve(dirname(from), specifier)
  return [`${base}.ts`, join(base, 'index.ts')].find((path) => existsSync(path))
}

/** Tells whether the values `path` exports can change under mutation. */
function carriesMutants(path, seen = new Set()) {
  if (path === undefined || seen.has(path)) return false
  seen.add(path)
  if (isMutated(path)) return true
  return parse(path).statements.some(
    (statement) =>
      ts.isExportDeclaration(statement) &&
      !statement.isTypeOnly &&
      statement.moduleSpecifier !== undefined &&
      carriesMutants(resolveModule(path, statement.moduleSpecifier.text), seen)
  )
}

/** The identifiers `source` declares through imports of a mutated file. */
function importedNames(source) {
  const names = []
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || statement.importClause === undefined) continue
    const { isTypeOnly, name, namedBindings } = statement.importClause
    const path = resolveModule(source.fileName, statement.moduleSpecifier.text)
    if (isTypeOnly || !carriesMutants(path)) continue
    if (name) names.push(name)
    if (namedBindings === undefined) continue
    if (ts.isNamespaceImport(namedBindings)) names.push(namedBindings.name)
    else for (const e of namedBindings.elements) if (!e.isTypeOnly) names.push(e.name)
  }
  return names
}

/**
 * The declaration an identifier reads, as the compiler scopes it: two bindings that share a name are
 * two symbols. A shorthand property reads the binding, not the property it declares.
 */
function symbolOf(node, checker) {
  const { parent } = node
  return ts.isShorthandPropertyAssignment(parent) && parent.name === node
    ? checker.getShorthandAssignmentValueSymbol(parent)
    : checker.getSymbolAtLocation(node)
}

/**
 * Tells whether a node is a function kept as data, such as a thunk in a table: nothing calls it to
 * build a title.
 */
function isStoredFunction(node) {
  if (!ts.isArrowFunction(node) && !ts.isFunctionExpression(node)) return false
  const { parent } = node
  return ts.isArrayLiteralExpression(parent) || ts.isPropertyAssignment(parent)
}

/** The first tainted name an expression reads, in the functions it calls or declares too. */
function reads(node, scope) {
  if (isStoredFunction(node)) return undefined
  if (ts.isIdentifier(node) && scope.tainted.has(symbolOf(node, scope.checker))) return node.text
  return ts.forEachChild(node, (child) => reads(child, scope))
}

/** Takes the casts, assertions and parentheses off an expression. */
function unwrap(node) {
  let inner = node
  while (
    ts.isAsExpression(inner) ||
    ts.isSatisfiesExpression(inner) ||
    ts.isNonNullExpression(inner) ||
    ts.isParenthesizedExpression(inner)
  ) {
    inner = inner.expression
  }
  return inner
}

/** The expression a table or title names: itself, or the initializer of the constant it is. */
function declaredExpression(node, { constants, checker }) {
  const inner = unwrap(node)
  if (!ts.isIdentifier(inner)) return inner
  const declared = constants.get(symbolOf(inner, checker))
  return declared === undefined ? inner : unwrap(declared)
}

/**
 * What a title can print of a row. It errs toward reading: a part is left out only when the title is
 * one literal that cannot print it, and any other title can print anything.
 */
function printable(title) {
  if (!ts.isStringLiteralLike(title)) {
    return { count: Infinity, fills: true, printed: () => undefined }
  }
  const unescaped = title.text.replaceAll('%%', '')
  // Jest fills a row by position only where the title holds one of these. Otherwise a table of
  // objects is read through the `$` references.
  const fills = /%[#Odfijops]/.test(unescaped)
  // Jest writes the row number over the first `%#` and the first `%$`. Every other conversion it
  // fills takes one `%` outside a `%%` pair.
  const rest = unescaped.replace('%#', '').replace('%$', '')
  // A second `%#` takes no value of its own, and every value of the row is then appended.
  const count = rest.includes('%#') ? Infinity : rest.split('%').length - 1
  return { count, fills, printed: (keys) => printedKeys(title.text, keys) }
}

/**
 * The keys of a row that a title's `$` references print, or `undefined` where one prints the whole
 * row. Jest matches the row's own keys, longest first, runs on over word characters and dots, and
 * prints the whole row when the first segment of that path is no key. Any other `$` stays as written.
 */
function printedKeys(title, keys) {
  const longest = keys.filter(Boolean).sort((a, b) => b.length - a.length)
  if (longest.length === 0) return new Set()
  const names = longest.map((key) => key.replace(/[|\\{}()[\]^$+*?.]/g, '\\$&'))
  const references = new RegExp(`\\$(${names.join('|')})[.\\w]*`, 'g')
  const heads = Array.from(title.matchAll(references), ([match]) => match.slice(1).split('.')[0])
  return heads.every((head) => head !== '' && keys.includes(head)) ? new Set(heads) : undefined
}

/**
 * The parts of one row of a literal table that a title can print. `positional` tells that every row
 * is an array: otherwise Jest passes an array row as a single argument.
 */
function printedCells(row, { count, fills, printed, positional }) {
  if (ts.isArrayLiteralExpression(row)) {
    const whole = !positional || row.elements.some((element) => ts.isSpreadElement(element))
    return whole ? [row] : row.elements.slice(0, count)
  }
  if (!ts.isObjectLiteralExpression(row) || fills) return [row]
  const keys = row.properties.map(({ name }) => name?.text)
  // A spread or a computed property hides which keys the row has.
  const wanted = keys.includes(undefined) ? undefined : printed(keys)
  return wanted === undefined ? [row] : row.properties.filter((_, index) => wanted.has(keys[index]))
}

/** The tainted name a tagged-template table puts into a title. */
function templateReads(table, { printed }, scope) {
  if (!ts.isTemplateExpression(table)) return undefined
  // Jest takes every space out of the headings.
  const columns = table.head.text.replace(/\s/g, '').split('|')
  const wanted = printed(columns)
  for (const [index, { expression }] of table.templateSpans.entries()) {
    const shown = wanted === undefined || wanted.has(columns[index % columns.length])
    const name = shown && reads(expression, scope)
    if (name) return name
  }
  return undefined
}

/** The tainted name that a table puts into its title, or `undefined`. */
function tableReads(table, title, scope) {
  const declared = declaredExpression(title, scope)
  const wanted = printable(declared)
  // A literal with no conversion and no `$` prints nothing of a row.
  if (wanted.count === 0 && !declared.text.includes('$')) return undefined
  if (ts.isTemplateLiteral(table)) return templateReads(table, wanted, scope)
  const expression = declaredExpression(table, scope)
  if (!ts.isArrayLiteralExpression(expression)) return reads(expression, scope)
  const rows = expression.elements.map(unwrap)
  const positional = rows.every((row) => ts.isArrayLiteralExpression(row))
  for (const row of rows) {
    for (const cell of printedCells(row, { ...wanted, positional })) {
      const name = reads(cell, scope)
      if (name !== undefined) return name
    }
  }
  return undefined
}

/** The test function a call declares, with its table, or `undefined` for any other call. */
function testCall(node) {
  if (!ts.isCallExpression(node) || node.arguments.length === 0) return undefined
  let callee = node.expression
  let table
  if (ts.isCallExpression(callee)) {
    table = callee.arguments[0]
    callee = callee.expression
  } else if (ts.isTaggedTemplateExpression(callee)) {
    table = callee.template
    callee = callee.tag
  }
  const names = []
  while (ts.isPropertyAccessExpression(callee)) {
    names.push(callee.name.text)
    callee = callee.expression
  }
  if (!ts.isIdentifier(callee) || !TEST_FUNCTIONS.has(callee.text)) return undefined
  // The call that takes the table (`it.each(rows)`) declares no test by itself.
  if (table === undefined && names[0] === 'each') return undefined
  return { title: node.arguments[0], table }
}

/** Marks every name a binding pattern declares. */
function bind(name, scope) {
  if (ts.isIdentifier(name)) scope.tainted.add(symbolOf(name, scope.checker))
  else name.elements.forEach((element) => element.name && bind(element.name, scope))
}

/** The function a callback argument is: itself, or what the spec declares under its name. */
function callbackOf(argument, { checker }) {
  if (argument === undefined || !ts.isIdentifier(argument)) return argument
  const declared = symbolOf(argument, checker)?.valueDeclaration
  return declared && ts.isVariableDeclaration(declared) ? declared.initializer : declared
}

/** Binds the element parameter of a callback that walks a tainted array. */
function spreadCallback(node, scope) {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return
  const { name, expression } = node.expression
  if (!ITERATORS.has(name.text) || reads(expression, scope) === undefined) return
  const parameter = callbackOf(node.arguments[0], scope)?.parameters?.[0]
  if (parameter) bind(parameter.name, scope)
}

/** Tells whether a node declares a name that may take a value of its own: a constant or a default. */
function isInitialized(node) {
  const declares =
    ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node)
  return declares && node.initializer !== undefined
}

/** Binds what a node declares from a tainted value: a constant, a default, a function, a loop variable. */
function spread(node, scope) {
  if (isInitialized(node)) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      scope.constants.set(symbolOf(node.name, scope.checker), node.initializer)
    }
    if (reads(node.initializer, scope) !== undefined) bind(node.name, scope)
  }
  if (ts.isFunctionDeclaration(node) && node.name && node.body) {
    if (reads(node.body, scope) !== undefined) bind(node.name, scope)
  }
  const loops = ts.isForOfStatement(node) || ts.isForInStatement(node)
  if (loops && reads(node.expression, scope) !== undefined) {
    node.initializer.declarations?.forEach((declaration) => bind(declaration.name, scope))
  }
  spreadCallback(node, scope)
}

/** Runs `visit` over every node under `node`, itself included. */
function walk(node, visit) {
  visit(node)
  ts.forEachChild(node, (child) => walk(child, visit))
}

/** The declarations of `source` that carry a mutated value, and the initializers of its constants. */
function bindings(source, checker) {
  const scope = { checker, tainted: new Set(), constants: new Map() }
  for (const name of importedNames(source)) bind(name, scope)
  let known
  // Repeated until nothing is added: a declaration may stand below the one that reads it.
  do {
    known = scope.tainted.size
    walk(source, (node) => spread(node, scope))
  } while (scope.tainted.size > known)
  return scope
}

/** Every title of one spec that carries a value of a mutated file. */
function inspect(source, checker) {
  const scope = bindings(source, checker)
  const found = []
  walk(source, (node) => {
    const call = testCall(node)
    if (call) {
      const name =
        reads(call.title, scope) ?? (call.table && tableReads(call.table, call.title, scope))
      const { line } = source.getLineAndCharacterOfPosition(call.title.getStart())
      if (name !== undefined)
        found.push({ file: relative(root, source.fileName), line: line + 1, name })
    }
  })
  return found
}

const specs = readdirSync(join(root, 'src'), { recursive: true })
  .filter((name) => /\.(spec|test)\.ts$/.test(name))
  .sort()
  .map((name) => join(root, 'src', name))
// One program over the specs alone: it scopes their names and resolves no import.
const program = ts.createProgram(specs, { noLib: true, noResolve: true, types: [] })
const checker = program.getTypeChecker()
const problems = specs.flatMap((path) => inspect(program.getSourceFile(path), checker))

if (specs.length === 0) {
  console.error('✖ no spec found under src/, so no title was read')
  process.exitCode = 1
} else if (problems.length > 0) {
  for (const { file, line, name } of problems) {
    console.error(`✖ ${file}:${line} — the title carries "${name}", a value of a mutated file`)
  }
  console.error('\nWrite the expected values in the spec, and assert the import against them.')
  process.exitCode = 1
} else {
  console.log(`Test titles carry no value of a mutated file (${specs.length} specs read).`)
}
