import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defineConfig } from '../../../examples/react/virtualized-rows/node_modules/vite/dist/node/index.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const repoRoot = path.resolve(__dirname, '../../..')
const litPkgNodeModules = path.resolve(
  repoRoot,
  'packages/lit-table/node_modules',
)
const toPosix = (p) => p.replace(/\\/g, '/')

const tableCoreEntry = process.env.TABLE_CORE_ENTRY
  ? path.resolve(process.env.TABLE_CORE_ENTRY)
  : path.resolve(repoRoot, 'packages/table-core/dist/index.js')
const tableCoreDistDir = path.dirname(tableCoreEntry)

const litTableEntry = process.env.LIT_TABLE_ENTRY
  ? path.resolve(process.env.LIT_TABLE_ENTRY)
  : path.resolve(repoRoot, 'packages/lit-table/dist/index.js')
const litTableDistDir = path.dirname(litTableEntry)

const outDir = process.env.E2E_OUT_DIR
  ? path.resolve(process.env.E2E_OUT_DIR)
  : path.resolve(__dirname, 'dist')

const minify = process.env.E2E_MINIFY !== '0'

const litPkgImporter = path.resolve(
  repoRoot,
  'packages/lit-table/src/index.ts',
)

const resolveLitFromPkg = {
  name: 'resolve-lit-from-pkg',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (
      source === 'lit' ||
      source.startsWith('lit/') ||
      source === '@lit/context' ||
      source.startsWith('@lit/context/') ||
      source === '@tanstack/lit-store' ||
      source.startsWith('@tanstack/lit-store/')
    ) {
      if (importer !== litPkgImporter) {
        return this.resolve(source, litPkgImporter, {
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
  plugins: [resolveLitFromPkg],
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
  },
  resolve: {
    conditions: ['browser', 'production', 'module', 'import', 'default'],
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
        find: /^@tanstack\/lit-table$/,
        replacement: toPosix(litTableEntry),
      },
      {
        find: /^@tanstack\/lit-table\/([^/]+)$/,
        replacement: `${toPosix(litTableDistDir)}/$1.js`,
      },
      {
        find: /^@tanstack\/lit-store$/,
        replacement: toPosix(
          path.resolve(litPkgNodeModules, '@tanstack/lit-store/dist/index.js'),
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
        find: /^@lit\/context$/,
        replacement: toPosix(
          path.resolve(litPkgNodeModules, '@lit/context/index.js'),
        ),
      },
      {
        find: /^lit$/,
        replacement: toPosix(path.resolve(litPkgNodeModules, 'lit/index.js')),
      },
      {
        find: /^lit\/(.+)$/,
        replacement: `${toPosix(path.resolve(litPkgNodeModules, 'lit'))}/$1`,
      },
    ],
    dedupe: [
      'lit',
      'lit-html',
      'lit-element',
      '@lit/reactive-element',
      '@lit/context',
      '@tanstack/lit-store',
      '@tanstack/table-core',
      '@tanstack/store',
    ],
  },
  build: {
    outDir,
    emptyOutDir: true,
    minify,
    sourcemap: false,
  },
})
