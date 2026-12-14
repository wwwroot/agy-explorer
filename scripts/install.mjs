import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')

const targetArg = process.argv.find((arg) => arg.startsWith('--target='))
const targetDir = targetArg
  ? resolve(targetArg.slice('--target='.length))
  : join(homedir(), '.gemini', 'config', 'plugins', 'agy-explorer')

const distServer = join(ROOT, 'sidecars', 'explorer', 'dist', 'server.mjs')
const distClient = join(ROOT, 'sidecars', 'explorer', 'dist', 'main.js')
const distCss = join(ROOT, 'sidecars', 'explorer', 'dist', 'styles.css')

if (!existsSync(distServer) || !existsSync(distClient) || !existsSync(distCss)) {
  console.error('[install] Missing built dist artifacts. Run `npm run build` first.')
  process.exit(1)
}

mkdirSync(targetDir, { recursive: true })

const targetDistDir = join(targetDir, 'sidecars', 'explorer', 'dist')
if (existsSync(targetDistDir)) {
  for (const name of readdirSync(targetDistDir)) {
    if (name.startsWith('win32-drag-helper.exe') || name.startsWith('agy-explorer-helper.exe.old')) {
      try {
        rmSync(join(targetDistDir, name), { force: true })
      } catch {}
    }
  }
}

const targetHelper = join(targetDistDir, 'agy-explorer-helper.exe')

const items = ['plugin.json', 'assets', 'skills', 'sidecars', 'README.md', 'LICENSE']
for (const item of items) {
  const src = join(ROOT, item)
  if (!existsSync(src)) continue
  try {
    cpSync(src, join(targetDir, item), { recursive: true, force: true })
  } catch (err) {
    if (
      item === 'sidecars' &&
      existsSync(targetHelper) &&
      err &&
      typeof err === 'object' &&
      (('code' in err &&
        (err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'EPIPE' || err.code === 'EACCES')) ||
        ('errno' in err && err.errno === 32))
    ) {
      // Windows locks running .exe files against in-place overwrite, yet allows renaming in the same directory.
      renameSync(targetHelper, `${targetHelper}.old.${Date.now()}`)
      cpSync(src, join(targetDir, item), { recursive: true, force: true })
    } else {
      throw err
    }
  }
}

console.log(`[install] Installed agy-explorer runtime plugin to ${targetDir}`)
