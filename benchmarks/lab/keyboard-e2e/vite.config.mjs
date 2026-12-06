import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defineConfig } from '../../../examples/react/virtualized-rows/node_modules/vite/dist/node/index.js'
import react from '../../../examples/react/virtualized-rows/node_modules/@vitejs/plugin-react/dist/index.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const repoRoot = path.resolve(__dirname, '../../..')
const exampleNodeModules = path.resolve(
  repoRoot,
  'examples/react/virtualized-rows/node_modules',
)

const toPosix = (p) => p.replace(/\\/g, '/')

const tableCoreEntry = process.env.TABLE_CORE_ENTRY
  ? path.resolve(process.env.TABLE_CORE_ENTRY)
  : path.resolve(repoRoot, 'packages/table-core/dist/index.js')
const tableCoreDistDir = path.dirname(tableCoreEntry)

const reactTableEntry = process.env.REACT_TABLE_ENTRY
  ? path.resolve(process.env.REACT_TABLE_ENTRY)
  : path.resolve(repoRoot, 'packages/react-table/dist/index.js')
const reactTableDistDir = path.dirname(reactTableEntry)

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
  plugins: [react()],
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
        find: /^@tanstack\/react-table$/,
        replacement: toPosix(reactTableEntry),
      },
      {
        find: /^@tanstack\/react-table\/([^/]+)$/,
        replacement: `${toPosix(reactTableDistDir)}/$1.js`,
      },
      {
        find: /^@tanstack\/react-virtual$/,
        replacement: toPosix(
          path.resolve(exampleNodeModules, '@tanstack/react-virtual'),
        ),
      },
      {
        find: /^@tanstack\/react-store$/,
        replacement: toPosix(
          path.resolve(
            repoRoot,
            'packages/react-table/node_modules/@tanstack/react-store',
          ),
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
        find: /^react$/,
        replacement: toPosix(path.resolve(exampleNodeModules, 'react')),
      },
      {
        find: /^react\/(.*)$/,
        replacement: `${toPosix(path.resolve(exampleNodeModules, 'react'))}/$1`,
      },
      {
        find: /^react-dom$/,
        replacement: toPosix(path.resolve(exampleNodeModules, 'react-dom')),
      },
      {
        find: /^react-dom\/(.*)$/,
        replacement: `${toPosix(path.resolve(exampleNodeModules, 'react-dom'))}/$1`,
      },
    ],
    dedupe: ['react', 'react-dom', '@tanstack/table-core', '@tanstack/store'],
  },
  build: {
    outDir,
    emptyOutDir: true,
    minify,
    sourcemap: false,
  },
})
