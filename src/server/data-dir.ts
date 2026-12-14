import { homedir } from 'node:os'
import { join } from 'node:path'

export function getSharedDataFilePath(filename: string): string {
  const baseDir =
    process.env.AGY_EXPLORER_DATA_DIR?.trim() ||
    join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-explorer')
  return join(baseDir, filename)
}
