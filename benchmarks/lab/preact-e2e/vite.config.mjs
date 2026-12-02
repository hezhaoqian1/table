import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defineConfig } from '../../../examples/react/virtualized-rows/node_modules/vite/dist/node/index.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const repoRoot = path.resolve(__dirname, '../../..')
const preactPkgNodeModules = path.resolve(
  repoRoot,
  'packages/preact-table/node_modules',
)
const preactDir = path.resolve(preactPkgNodeModules, 'preact')

const toPosix = (p) => p.replace(/\\/g, '/')

const tableCoreEntry = process.env.TABLE_CORE_ENTRY
  ? path.resolve(process.env.TABLE_CORE_ENTRY)
  : path.resolve(repoRoot, 'packages/table-core/dist/index.js')
const tableCoreDistDir = path.dirname(tableCoreEntry)

const preactTableEntry = process.env.PREACT_TABLE_ENTRY
  ? path.resolve(process.env.PREACT_TABLE_ENTRY)
  : path.resolve(repoRoot, 'packages/preact-table/dist/index.js')
const preactTableDistDir = path.dirname(preactTableEntry)

const outDir = process.env.E2E_OUT_DIR
  ? path.resolve(process.env.E2E_OUT_DIR)
  : path.resolve(__dirname, 'dist')

const minify = process.env.E2E_MINIFY !== '0'

export default defineConfig({
  root: __dirname,
  base: './',
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
    __DEV__: JSON.stringify(false),
  },
  oxc: {
    jsx: {
      runtime: 'automatic',
      importSource: 'preact',
    },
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
        find: /^@tanstack\/preact-table$/,
        replacement: toPosix(preactTableEntry),
      },
      {
        find: /^@tanstack\/preact-table\/([^/]+)$/,
        replacement: `${toPosix(preactTableDistDir)}/$1.js`,
      },
      {
        find: /^@tanstack\/preact-store$/,
        replacement: toPosix(
          path.resolve(preactPkgNodeModules, '@tanstack/preact-store/dist/index.js'),
        ),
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
        find: /^preact\/jsx-runtime$/,
        replacement: toPosix(path.resolve(preactDir, 'jsx-runtime/dist/jsxRuntime.mjs')),
      },
      {
        find: /^preact\/jsx-dev-runtime$/,
        replacement: toPosix(path.resolve(preactDir, 'jsx-runtime/dist/jsxRuntime.mjs')),
      },
      {
        find: /^preact\/hooks$/,
        replacement: toPosix(path.resolve(preactDir, 'hooks/dist/hooks.mjs')),
      },
      {
        find: /^preact\/compat$/,
        replacement: toPosix(path.resolve(preactDir, 'compat/dist/compat.mjs')),
      },
      {
        find: /^preact$/,
        replacement: toPosix(path.resolve(preactDir, 'dist/preact.mjs')),
      },
    ],
    dedupe: ['preact', '@tanstack/table-core', '@tanstack/store'],
  },
  build: {
    outDir,
    emptyOutDir: true,
    minify,
    sourcemap: false,
  },
})
