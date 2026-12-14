import { defineConfig } from 'tsup'

import manifest from './package.json' with { type: 'json' }

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    'internal/index': 'src/internal/index.ts',
    'testing/index': 'src/testing/index.ts',
    'admin/index': 'src/admin/index.ts'
  },
  format: ['esm'],
  define: { __PACKAGE_VERSION__: JSON.stringify(manifest.version) },
  dts: true,
  tsconfig: 'tsconfig.build.json',
  outDir: 'dist',
  outExtension: () => ({ js: '.mjs' }),
  // The package's own subpaths lead the list. Entry points are separate bundles,
  // so a module two of them reach by a relative path is copied into each, and a
  // copied class is a different injection token and a different `instanceof`
  // target. Keeping the specifier external makes the shared runtime a single
  // bundle both entries import.
  external: [/^@bymax-one\/nest-config\//, /^@nestjs\//, 'reflect-metadata', 'zod'],
  target: 'node26',
  clean: false,
  splitting: false,
  treeshake: true,
  sourcemap: false,
  minify: false
})
