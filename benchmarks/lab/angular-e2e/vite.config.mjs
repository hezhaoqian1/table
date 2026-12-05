import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defineConfig } from '../../../examples/react/virtualized-rows/node_modules/vite/dist/node/index.js'
import angular from '../../../packages/angular-table/node_modules/@analogjs/vite-plugin-angular/src/index.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const repoRoot = path.resolve(__dirname, '../../..')
const toPosix = (p) => p.replace(/\\/g, '/')

const tableCoreEntry = process.env.TABLE_CORE_ENTRY
  ? path.resolve(process.env.TABLE_CORE_ENTRY)
  : path.resolve(repoRoot, 'packages/table-core/dist/index.js')
const tableCoreDistDir = path.dirname(tableCoreEntry)

const angularTableEntry = process.env.ANGULAR_TABLE_ENTRY
  ? path.resolve(process.env.ANGULAR_TABLE_ENTRY)
  : path.resolve(
      repoRoot,
      'packages/angular-table/dist/fesm2022/tanstack-angular-table.mjs',
    )

const outDir = process.env.E2E_OUT_DIR
  ? path.resolve(process.env.E2E_OUT_DIR)
  : path.resolve(__dirname, 'dist')

const minify = process.env.E2E_MINIFY !== '0'

const angularPkgImporter = path.resolve(
  repoRoot,
  'packages/angular-table/src/index.ts',
)

const resolveAngularFromPkg = {
  name: 'resolve-angular-from-pkg',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (
      source === '@angular/core' ||
      source.startsWith('@angular/') ||
      source === 'rxjs' ||
      source.startsWith('rxjs/') ||
      source === 'tslib' ||
      source === '@tanstack/angular-store' ||
      source.startsWith('@tanstack/angular-store/')
    ) {
      if (importer !== angularPkgImporter) {
        return this.resolve(source, angularPkgImporter, {
          ...options,
          skipSelf: true,
        })
      }
    }
    return null
  },
}

export default defineConfig({
  root: __dirname,
  base: './',
  plugins: [
    resolveAngularFromPkg,
    angular({
      workspaceRoot: __dirname,
      tsconfig: path.resolve(__dirname, 'tsconfig.json'),
      jit: false,
      disableTypeChecking: false,
    }),
  ],
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
    ngDevMode: 'false',
    ngI18nClosureMode: 'false',
  },
  resolve: {
    alias: [
      {
        find: /^@tanstack\/table-core$/,
        replacement: toPosix(tableCoreEntry),
      },
      {
        find: /^@tanstack\/table-core\/([^/]+)$/,
        replacement: `${toPosix(tableCoreDistDir)}/$1.js`,
      },
      {
        find: /^@tanstack\/angular-table$/,
        replacement: toPosix(angularTableEntry),
      },
      {
        find: /^@tanstack\/store$/,
        replacement: toPosix(
          path.resolve(
            repoRoot,
            'packages/table-core/node_modules/@tanstack/store',
          ),
        ),
      },
    ],
    dedupe: [
      '@angular/core',
      '@angular/common',
      '@angular/platform-browser',
      'rxjs',
      '@tanstack/table-core',
      '@tanstack/store',
      '@tanstack/angular-store',
    ],
  },
  build: {
    outDir,
    emptyOutDir: true,
    minify,
    sourcemap: false,
  },
})
