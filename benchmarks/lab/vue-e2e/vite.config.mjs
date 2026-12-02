import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defineConfig } from '../../../examples/react/virtualized-rows/node_modules/vite/dist/node/index.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const repoRoot = path.resolve(__dirname, '../../..')
const vuePkgNodeModules = path.resolve(
  repoRoot,
  'packages/vue-table/node_modules',
)
const vueEntry = path.resolve(
  vuePkgNodeModules,
  'vue/dist/vue.runtime.esm-bundler.js',
)

const toPosix = (p) => p.replace(/\\/g, '/')

const tableCoreEntry = process.env.TABLE_CORE_ENTRY
  ? path.resolve(process.env.TABLE_CORE_ENTRY)
  : path.resolve(repoRoot, 'packages/table-core/dist/index.js')
const tableCoreDistDir = path.dirname(tableCoreEntry)

const vueTableEntry = process.env.VUE_TABLE_ENTRY
  ? path.resolve(process.env.VUE_TABLE_ENTRY)
  : path.resolve(repoRoot, 'packages/vue-table/dist/index.js')
const vueTableDistDir = path.dirname(vueTableEntry)

const outDir = process.env.E2E_OUT_DIR
  ? path.resolve(process.env.E2E_OUT_DIR)
  : path.resolve(__dirname, 'dist')

const minify = process.env.E2E_MINIFY !== '0'

export default defineConfig({
  root: __dirname,
  base: './',
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
    __VUE_OPTIONS_API__: JSON.stringify(false),
    __VUE_PROD_DEVTOOLS__: JSON.stringify(false),
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: JSON.stringify(false),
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
        find: /^@tanstack\/vue-table$/,
        replacement: toPosix(vueTableEntry),
      },
      {
        find: /^@tanstack\/vue-table\/([^/]+)$/,
        replacement: `${toPosix(vueTableDistDir)}/$1.js`,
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
        find: /^vue$/,
        replacement: toPosix(vueEntry),
      },
    ],
    dedupe: ['vue', '@tanstack/table-core', '@tanstack/store'],
  },
  build: {
    outDir,
    emptyOutDir: true,
    minify,
    sourcemap: false,
  },
})
