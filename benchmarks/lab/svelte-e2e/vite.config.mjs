import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defineConfig } from '../../../examples/react/virtualized-rows/node_modules/vite/dist/node/index.js'
import { svelte } from '../../../packages/svelte-table/node_modules/@sveltejs/vite-plugin-svelte/src/index.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const repoRoot = path.resolve(__dirname, '../../..')
const sveltePkgNodeModules = path.resolve(
  repoRoot,
  'packages/svelte-table/node_modules',
)
const toPosix = (p) => p.replace(/\\/g, '/')

const tableCoreEntry = process.env.TABLE_CORE_ENTRY
  ? path.resolve(process.env.TABLE_CORE_ENTRY)
  : path.resolve(repoRoot, 'packages/table-core/dist/index.js')
const tableCoreDistDir = path.dirname(tableCoreEntry)

const svelteTableEntry = process.env.SVELTE_TABLE_ENTRY
  ? path.resolve(process.env.SVELTE_TABLE_ENTRY)
  : path.resolve(repoRoot, 'packages/svelte-table/dist/index.js')
const svelteTableDistDir = path.dirname(svelteTableEntry)

const outDir = process.env.E2E_OUT_DIR
  ? path.resolve(process.env.E2E_OUT_DIR)
  : path.resolve(__dirname, 'dist')

const minify = process.env.E2E_MINIFY !== '0'

const sveltePkgImporter = path.resolve(
  repoRoot,
  'packages/svelte-table/src/index.ts',
)

const resolveSvelteFromPkg = {
  name: 'resolve-svelte-from-pkg',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (
      source === 'svelte' ||
      source.startsWith('svelte/') ||
      source === '@tanstack/svelte-store' ||
      source.startsWith('@tanstack/svelte-store/')
    ) {
      if (importer !== sveltePkgImporter) {
        return this.resolve(source, sveltePkgImporter, {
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
    resolveSvelteFromPkg,
    svelte({
      configFile: false,
      compilerOptions: {
        runes: true,
      },
    }),
  ],
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
  },
  resolve: {
    conditions: ['browser', 'svelte'],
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
        find: /^@tanstack\/svelte-table$/,
        replacement: toPosix(svelteTableEntry),
      },
      {
        find: /^@tanstack\/svelte-table\/([^/]+)$/,
        replacement: `${toPosix(svelteTableDistDir)}/$1.js`,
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
      'svelte',
      '@tanstack/table-core',
      '@tanstack/store',
      '@tanstack/svelte-store',
    ],
  },
  build: {
    outDir,
    emptyOutDir: true,
    minify,
    sourcemap: false,
  },
})
