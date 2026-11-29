import js from '@eslint/js'
import tsPlugin from '@typescript-eslint/eslint-plugin'
import tsParser from '@typescript-eslint/parser'
import prettierConfig from 'eslint-config-prettier'
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript'
import { createNodeResolver, importX } from 'eslint-plugin-import-x'
import prettier from 'eslint-plugin-prettier'
import security from 'eslint-plugin-security'
import globals from 'globals'

// Denied packages shared by the production, scripts, and config-file rule sets.
// This is the package's security contract at lint time: never read raw
// environment variables outside src/config.module.ts, never reach for a
// non-node: crypto implementation, and never pull in the id/formatting/http
// libraries the standard library already covers.
const deniedImports = [
  { name: 'dotenv', message: 'process.env is read exactly once in src/config.module.ts.' },
  { name: 'crypto', message: "Use 'node:crypto' with the node: prefix instead." },
  { name: 'bcrypt', message: 'Use node:crypto scrypt instead.' },
  { name: 'argon2', message: 'Use node:crypto scrypt instead.' },
  { name: 'uuid', message: 'Use crypto.randomUUID() from node:crypto instead.' },
  { name: 'nanoid', message: 'Use crypto.randomBytes() from node:crypto instead.' },
  { name: 'crypto-js', message: 'Use node:crypto instead.' },
  { name: 'axios', message: 'Use the global fetch API instead.' },
  { name: 'moment', message: 'Use the Intl API or Date instead.' },
  { name: 'lodash', message: 'Use native Array/Object methods instead.' }
]

// A binding whose name starts with an underscore is unused on purpose.
const unusedVarsOptions = {
  argsIgnorePattern: '^_',
  varsIgnorePattern: '^_',
  caughtErrorsIgnorePattern: '^_'
}

export default [
  // Global ignores: only build artifacts and coverage, NOT config files.
  {
    ignores: ['node_modules/**', 'dist/**', 'coverage/**', 'reports/**', '.stryker-tmp/**']
  },

  // Base recommended config
  js.configs.recommended,

  // TypeScript production files (Node-only library; no DOM, no JSX)
  {
    files: ['src/**/*.ts'],
    ignores: ['**/*.spec.ts', '**/*.test.ts'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        project: './tsconfig.json',
        tsconfigRootDir: import.meta.dirname,
        ecmaVersion: 2022,
        sourceType: 'module'
      },
      globals: {
        ...globals.node
      }
    },
    plugins: {
      '@typescript-eslint': tsPlugin,
      'import-x': importX,
      prettier,
      security
    },
    settings: {
      // The dependency parser is separate from the resolver, and both are
      // required. The resolver answers where a specifier points; the parser
      // answers what that file exports. A graph rule opens each resolved
      // dependency and parses it itself, skipping in silence any extension it
      // cannot map to a parser -- so without this mapping `no-cycle`, `named`
      // and `no-unused-modules` report nothing on a TypeScript project while
      // `--print-config` still shows them enabled.
      'import-x/parsers': {
        '@typescript-eslint/parser': ['.ts']
      },
      // An ordered array of resolver factories, not the named object of the
      // legacy `import-x/resolver` key. import-x ships only the node resolver,
      // so eslint-import-resolver-typescript stays required.
      'import-x/resolver-next': [
        createTypeScriptImportResolver({
          alwaysTryTypes: true,
          project: './tsconfig.json'
        }),
        createNodeResolver({
          extensions: ['.js', '.ts']
        })
      ]
    },
    rules: {
      // TypeScript, strict: zero `any`, explicit return types on exports.
      // The two base rules are off for TypeScript files: the compiler reports an undefined
      // name itself, and `@typescript-eslint/no-unused-vars` replaces the base rule.
      'no-undef': 'off',
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': ['error', unusedVarsOptions],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/explicit-function-return-type': 'error',
      '@typescript-eslint/explicit-module-boundary-types': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        {
          prefer: 'type-imports',
          fixStyle: 'separate-type-imports'
        }
      ],
      '@typescript-eslint/no-empty-function': 'error',

      // Code quality
      'prefer-const': 'error',
      'no-var': 'error',
      'no-empty': 'error',
      'no-console': ['error', { allow: ['warn', 'error'] }],

      // Security: block dynamic code evaluation.
      'no-eval': 'error',
      'no-new-func': 'error',
      'no-implied-eval': 'error',

      // Security: the package-wide denied-import list (see deniedImports above).
      'no-restricted-imports': ['error', { paths: deniedImports }],

      // Security plugin rules
      // Off: the rule has no option and reports any `object[name]` access through a variable, so it
      // cannot tell the index of a counted loop or a key from the library's own list from a name a
      // caller chose.
      // What holds instead: review of every new computed access, and the cases in the specs that
      // plant a name on `Object.prototype`.
      'security/detect-object-injection': 'off',
      'security/detect-non-literal-regexp': 'error',
      'security/detect-possible-timing-attacks': 'error',

      // Import ordering: node: -> external -> internal -> parent/sibling
      'import-x/order': [
        'error',
        {
          groups: ['builtin', 'external', 'internal', ['parent', 'sibling'], 'index'],
          pathGroups: [
            {
              pattern: 'node:*',
              group: 'builtin',
              position: 'before'
            }
          ],
          pathGroupsExcludedImportTypes: ['builtin'],
          'newlines-between': 'always',
          alphabetize: {
            order: 'asc',
            caseInsensitive: true
          }
        }
      ],
      'import-x/no-cycle': 'error',
      'import-x/no-self-import': 'error',

      // Prettier reads from .prettierrc; no inline options to avoid conflicts.
      'prettier/prettier': 'error'
    }
  },

  // Node.js scripts: plain ESM, no TypeScript parser needed.
  {
    files: ['scripts/**/*.mjs', 'scripts/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.node
      }
    },
    plugins: {
      security
    },
    rules: {
      'no-eval': 'error',
      'no-new-func': 'error',
      'no-restricted-imports': ['error', { paths: deniedImports }]
    }
  },

  // Config files (tsup.config.ts, jest.config.ts, etc.): TS parser, no type-aware project.
  {
    files: ['*.config.ts', '*.config.mjs', '*.config.js'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 2022,
        sourceType: 'module'
      },
      globals: {
        ...globals.node
      }
    },
    plugins: {
      security
    },
    rules: {
      'no-eval': 'error',
      'no-new-func': 'error',
      'no-restricted-imports': ['error', { paths: deniedImports }]
    }
  },

  // Test files: Jest + Node globals.
  {
    files: ['**/*.spec.ts', '**/*.test.ts', 'test/**/*.ts'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 2022,
        sourceType: 'module'
      },
      globals: {
        ...globals.jest,
        ...globals.node
      }
    },
    plugins: {
      '@typescript-eslint': tsPlugin
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      // Specs have no public API, and the module-boundary rule below covers their exports.
      '@typescript-eslint/explicit-function-return-type': 'off',
      '@typescript-eslint/explicit-module-boundary-types': 'error',
      '@typescript-eslint/no-unused-vars': ['error', unusedVarsOptions],
      // The two base rules are off for the same reason as in the source block.
      'no-unused-vars': 'off',
      'no-undef': 'off',
      'no-console': 'error'
    }
  },

  // Prettier disables conflicting formatting rules; must be last.
  prettierConfig
]
