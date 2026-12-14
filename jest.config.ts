import type { Config } from 'jest'

import manifest from './package.json' with { type: 'json' }

const config: Config = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  // What the build writes into the sources, as `tsup.config.ts` does.
  globals: { __PACKAGE_VERSION__: manifest.version },
  rootDir: 'src',
  testMatch: ['**/*.spec.ts', '**/*.test.ts'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  // Mirror the subpath aliases declared in tsconfig.json "paths" so that tests
  // exercise the exact same import specifiers that consumers and the tsup
  // bundler use. Without this, tests would need relative imports while build
  // uses package specifiers, an easy source of drift.
  moduleNameMapper: {
    '^@bymax-one/nest-config$': '<rootDir>/index.ts',
    '^@bymax-one/nest-config/internal$': '<rootDir>/internal/index.ts',
    '^@bymax-one/nest-config/testing$': '<rootDir>/testing/index.ts',
    '^@bymax-one/nest-config/admin$': '<rootDir>/admin/index.ts'
  },
  transform: {
    '^.+\\.ts$': [
      'ts-jest',
      {
        tsconfig: '<rootDir>/../tsconfig.jest.json'
      }
    ]
  },
  collectCoverageFrom: [
    '**/*.ts',
    '!**/*.spec.ts',
    '!**/*.test.ts',
    '!**/__tests__/**',
    '!**/index.ts',
    '!**/*.d.ts'
  ],
  coverageThreshold: {
    global: {
      branches: 100,
      functions: 100,
      lines: 100,
      statements: 100
    }
  },
  coverageReporters: ['text', 'lcov', 'clover'],
  clearMocks: true,
  restoreMocks: true,
  maxWorkers: '50%'
}

export default config
