import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defineConfig } from '../../../examples/react/virtualized-rows/node_modules/vite/dist/node/index.js'
import solid from '../../../packages/solid-table/node_modules/vite-plugin-solid/dist/esm/index.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const repoRoot = path.resolve(__dirname, '../../..')
const solidPkgNodeModules = path.resolve(
  repoRoot,
  'packages/solid-table/node_modules',
)
const solidDir = path.resolve(solidPkgNodeModules, 'solid-js')

const toPosix = (p) => p.replace(/\\/g, '/')

const tableCoreEntry = process.env.TABLE_CORE_ENTRY
  ? path.resolve(process.env.TABLE_CORE_ENTRY)
  : path.resolve(repoRoot, 'packages/table-core/dist/index.js')
const tableCoreDistDir = path.dirname(tableCoreEntry)

const solidTableEntry = process.env.SOLID_TABLE_ENTRY
  ? path.resolve(process.env.SOLID_TABLE_ENTRY)
  : path.resolve(repoRoot, 'packages/solid-table/dist/index.js')
const solidTableDistDir = path.dirname(solidTableEntry)

const outDir = process.env.E2E_OUT_DIR
  ? path.resolve(process.env.E2E_OUT_DIR)
  : path.resolve(__dirname, 'dist')

const minify = process.env.E2E_MINIFY !== '0'

export default defineConfig({
  root: __dirname,
  base: './',
  plugins: [solid()],
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
  },
  resolve: {
    conditions: ['browser', 'solid', 'module', 'import'],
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
        find: /^@tanstack\/solid-table$/,
        replacement: toPosix(solidTableEntry),
      },
      {
        find: /^@tanstack\/solid-table\/([^/]+)$/,
        replacement: `${toPosix(solidTableDistDir)}/$1.js`,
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
      {
        find: /^solid-js\/web$/,
        replacement: toPosix(path.resolve(solidDir, 'web/dist/web.js')),
      },
      {
        find: /^solid-js\/store$/,
        replacement: toPosix(path.resolve(solidDir, 'store/dist/store.js')),
      },
      {
        find: /^solid-js$/,
        replacement: toPosix(path.resolve(solidDir, 'dist/solid.js')),
      },
    ],
    dedupe: ['solid-js', '@tanstack/table-core', '@tanstack/store'],
  },
  build: {
    outDir,
    emptyOutDir: true,
    minify,
    sourcemap: false,
  },
})
