/**
 * Source scan for the writes that grow a list through an ordinary assignment.
 *
 * Layer: unit.
 * Goal: prove that every file under `src` is scanned, and that no `.push(`, `.unshift(`, `.splice(` or
 * indexed assignment remains outside the spec files except those the library has argued for. Such a write
 * runs a setter that Array.prototype or Object.prototype inherits, which can drop or replace what a
 * refusal records; `append` from `./captured` defines the element instead, and no inherited setter sees it.
 * Mocks: none. The scan reads the source text.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const SOURCE_ROOT = __dirname
const SHAPE = /\.(?:push|unshift|splice)\(|[\w$)\]]\[[^\]]+\]\s*(?:\+|-|\*|\|\||&&|\?\?)?=(?!=)/

/** Every file under `src` that is not a spec, as a path relative to `src`. */
function sourceFiles(dir: string, prefix = ''): string[] {
  const found: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory())
      found.push(...sourceFiles(join(dir, entry.name), `${prefix}${entry.name}/`))
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts'))
      found.push(`${prefix}${entry.name}`)
  }
  return found.sort()
}

/** The lines of code (not comments) of a file that hold one of the shapes, as `file:line`. */
function hitsOf(file: string): string[] {
  const lines = readFileSync(join(SOURCE_ROOT, file), 'utf8').split('\n')
  const hits: string[] = []
  lines.forEach((line, at) => {
    const code = line.trim()
    if (code.startsWith('//') || code.startsWith('*') || code.startsWith('/*')) return
    if (SHAPE.test(code.replace(/\/\/.*$/, ''))) hits.push(`${file}:${at + 1}`)
  })
  return hits
}

/** The writes the library has argued for, by file and with the count it expects. */
const EXEMPT: Readonly<Record<string, { readonly count: number; readonly reason: string }>> = {
  'testing/create-test-config.ts': {
    count: 4,
    reason:
      'the testing entry reaches the library only through ./internal, which does not export append; the overrides it lists are a test fixture, and the source it fills has a null prototype'
  },
  'testing/placeholder-synthesizer.ts': {
    count: 2,
    reason:
      'the testing entry reaches the library only through ./internal, which does not export append; the formats list only picks a placeholder, and the source it fills has a null prototype'
  }
}

describe('list writes in src', () => {
  const files = sourceFiles(SOURCE_ROOT)

  it('scans every source file, including those below a directory', () => {
    /**
     * Scenario: the source tree is listed.
     * Expectation: the files the scan must reach are in it, below a directory too, and no spec is.
     */
    expect(files).toContain('prototype-accessors.ts')
    expect(files).toContain('builtins.ts')
    expect(files).toContain('testing/create-test-config.ts')
    expect(files.every((file) => !file.endsWith('.spec.ts'))).toBe(true)
  })

  it('recognises each write shape and leaves a declaration or a comparison alone', () => {
    /**
     * Scenario: the shape is tried on the writes it must find and on lines that only look alike.
     * Expectation: every write matches, and no type annotation, destructuring or comparison does.
     */
    const writes = [
      'into[into.length] = name',
      'list.push(name)',
      'list.unshift(name)',
      'list.splice(0, 0, name)',
      'counts[at] += 1',
      'cache[key] ??= value'
    ]
    const lookalikes = [
      'const found: string[] = []',
      'const [first] = values',
      'if (list[at] === name) return',
      'for (const [key, value] of entries) count += 1'
    ]

    expect(writes.filter((line) => !SHAPE.test(line))).toEqual([])
    expect(lookalikes.filter((line) => SHAPE.test(line))).toEqual([])
  })

  it('holds no list write outside the files argued for, and exactly the argued count in those', () => {
    /**
     * Scenario: every source file is scanned for the write shapes.
     * Expectation: a file outside the exemptions has none, and an exempt file has exactly its count.
     */
    const unexpected: string[] = []
    const counted: Record<string, number> = {}
    for (const file of files) {
      const hits = hitsOf(file)
      if (file in EXEMPT) counted[file] = hits.length
      else unexpected.push(...hits)
    }

    expect(unexpected).toEqual([])
    expect(counted).toEqual(
      Object.fromEntries(Object.entries(EXEMPT).map(([file, { count }]) => [file, count]))
    )
  })
})
