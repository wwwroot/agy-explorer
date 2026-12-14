import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')
const DIST_DIR = join(ROOT, 'sidecars', 'explorer', 'dist')
const NATIVE_HELPER_CS = join(ROOT, 'native', 'agy-explorer-helper.cs')
const NATIVE_HELPER_MANIFEST = join(ROOT, 'native', 'agy-explorer-helper.manifest')
const NATIVE_HELPER_EXE = join(DIST_DIR, 'agy-explorer-helper.exe')

function findWin32Csc() {
  const sysRoot = process.env.SystemRoot || 'C:\\Windows'
  const candidates = [
    join(sysRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    join(sysRoot, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

function buildNativeWin32DragHelper() {
  if (process.platform !== 'win32' || !existsSync(NATIVE_HELPER_CS)) {
    return
  }
  const csc = findWin32Csc()
  if (!csc) {
    console.warn('[build] csc.exe (.NET Framework 4) not found; skipping agy-explorer-helper.exe')
    return
  }
  const args = [
    '/nologo',
    '/optimize+',
    '/target:exe',
    '/platform:anycpu',
    ...(existsSync(NATIVE_HELPER_MANIFEST) ? [`/win32manifest:${NATIVE_HELPER_MANIFEST}`] : []),
    `/out:${NATIVE_HELPER_EXE}`,
    '/r:System.dll',
    '/r:System.Drawing.dll',
    '/r:System.Windows.Forms.dll',
    '/r:System.Web.Extensions.dll',
    NATIVE_HELPER_CS,
  ]
  execFileSync(csc, args, { stdio: 'inherit' })
  console.log('[build] Compiled Agy Explorer Helper:', NATIVE_HELPER_EXE)
}

rmSync(DIST_DIR, { recursive: true, force: true })
mkdirSync(DIST_DIR, { recursive: true })

await esbuild.build({
  entryPoints: [join(ROOT, 'src', 'server', 'main.ts')],
  outfile: join(DIST_DIR, 'server.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  sourcemap: false,
  logLevel: 'info',
})

await esbuild.build({
  entryPoints: [join(ROOT, 'src', 'server', 'cli.ts')],
  outfile: join(DIST_DIR, 'cli.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  sourcemap: false,
  logLevel: 'info',
})

await esbuild.build({
  entryPoints: [join(ROOT, 'src', 'client', 'index.tsx')],
  outfile: join(DIST_DIR, 'main.js'),
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: ['es2022', 'chrome115'],
  jsx: 'automatic',
  loader: {
    '.module.css': 'local-css',
  },
  minify: true,
  sourcemap: false,
  logLevel: 'info',
})

const emittedCss = join(DIST_DIR, 'main.css')
const targetCss = join(DIST_DIR, 'styles.css')
if (existsSync(emittedCss)) {
  renameSync(emittedCss, targetCss)
}

buildNativeWin32DragHelper()

console.log('[build] Built agy-explorer sidecar dist assets in', DIST_DIR)
