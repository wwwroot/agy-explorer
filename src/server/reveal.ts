import { spawn } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { dirname, normalize, resolve } from 'node:path'
import { ExplorerError } from './wire.ts'

function launchDetached(command: string, args: string[], verbatim = false): void {
  try {
    const child = spawn(command, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
      windowsVerbatimArguments: verbatim,
    })
    child.on('error', (err) => {
      console.warn(`[agy-explorer] reveal command failed (${command}):`, err.message)
    })
    child.unref()
  } catch (err) {
    console.warn('[agy-explorer] reveal spawn error:', err)
  }
}

export async function revealEntry(targetPath: string): Promise<void> {
  if (typeof targetPath !== 'string' || !targetPath.trim()) {
    throw new ExplorerError('bad-request', 'path is required', 400)
  }
  const absolute = normalize(resolve(targetPath))
  let isDirectory = false
  try {
    isDirectory = (await stat(absolute)).isDirectory()
  } catch {
    throw new ExplorerError('not-found', `path does not exist: ${absolute}`, 404)
  }

  if (process.platform === 'win32') {
    const winPath = absolute.replace(/\//g, '\\')
    if (/^[a-zA-Z]:\\?$/.test(winPath)) {
      const root = winPath.endsWith('\\') ? winPath : `${winPath}\\`
      launchDetached('explorer.exe', [`"${root}"`], true)
    } else {
      const clean = winPath.replace(/\\+$/, '').replace(/"/g, '""')
      launchDetached('explorer.exe', [`/select,"${clean}"`], true)
    }
    return
  }
  if (process.platform === 'darwin') {
    launchDetached('open', ['-R', absolute])
    return
  }
  launchDetached('xdg-open', [isDirectory ? absolute : dirname(absolute)])
}
