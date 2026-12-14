import { watch, type FSWatcher } from 'node:fs'
import { invalidateDirectoryCache } from './fs-tree.ts'
import { invalidateGitStatusCache } from './git-status.ts'

type ChangeListener = (event: { seq: number; watching: boolean }) => void

interface DirWatcher {
  watcher: FSWatcher
  pending: Set<string>
  timer: ReturnType<typeof setTimeout> | null
  seq: number
  lastActivityAt: number
  listeners: Set<ChangeListener>
}

const dirWatchers = new Map<string, DirWatcher>()
const EVENT_COALESCE_MS = 120
const WATCH_IDLE_TTL_MS = 90_000
const IDLE_SWEEP_MS = 30_000

const IGNORED_SEGMENT = /(^|\/)(\.git|node_modules|\.dsh|\.gemini|__pycache__|\.cache|\.next|\.turbo|\.pnpm-store|\.venv)(\/|$)/i
const IGNORED_FILE = /(\.swp|\.swx|\.tmp|\/4913|~|\.crswap|\.DS_Store|Thumbs\.db|\.idea\/workspace\.xml)$/i

function isNoise(relativePath: string): boolean {
  const normalised = relativePath.replace(/\\/g, '/')
  if (!normalised) return false
  return IGNORED_SEGMENT.test(normalised) || IGNORED_FILE.test(normalised)
}

function normalizeDirPath(d: string): string {
  return d.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

function absoluteOf(baseDir: string, relativePath: string): string {
  return `${baseDir.replace(/[\\/]+$/, '')}/${relativePath.replace(/^[\\/]+/, '')}`
}

function createWatchHandle(dir: string, listener: (eventType: string, filename: string | Buffer | null) => void): FSWatcher {
  try {
    return watch(dir, { recursive: true }, listener)
  } catch {
    return watch(dir, listener)
  }
}

function ensureDirWatcher(dir: string): { norm: string; entry: DirWatcher | undefined } {
  const norm = normalizeDirPath(dir)
  let entry = dirWatchers.get(norm)
  if (!entry) {
    try {
      const watcher = createWatchHandle(dir, (_eventType, filename) => {
        const relativePath = filename ? String(filename) : ''

        if (relativePath) {
          const changed = absoluteOf(dir, relativePath)
          invalidateDirectoryCache(changed)
          const lastSep = Math.max(changed.lastIndexOf('/'), changed.lastIndexOf('\\'))
          if (lastSep > 0) invalidateDirectoryCache(changed.slice(0, lastSep))
        }

        if (relativePath && isNoise(relativePath)) return

        const current = dirWatchers.get(norm)
        if (!current) return
        if (relativePath) current.pending.add(relativePath)

        if (current.timer) clearTimeout(current.timer)
        current.timer = setTimeout(() => {
          const target = dirWatchers.get(norm)
          if (!target) return
          target.timer = null
          target.seq += 1
          target.pending.clear()
          invalidateGitStatusCache(dir)
          for (const listener of target.listeners) {
            try {
              listener({ seq: target.seq, watching: true })
            } catch {}
          }
        }, EVENT_COALESCE_MS)
      })
      watcher.on('error', () => {})
      entry = {
        watcher,
        pending: new Set(),
        timer: null,
        seq: 0,
        lastActivityAt: Date.now(),
        listeners: new Set(),
      }
      dirWatchers.set(norm, entry)
    } catch (err) {
      console.warn('[agy-explorer] watch failed on', dir, err)
    }
  } else {
    entry.lastActivityAt = Date.now()
  }
  return { norm, entry }
}

function closeDirWatcher(norm: string, entry: DirWatcher): void {
  if (entry.timer) clearTimeout(entry.timer)
  entry.listeners.clear()
  try {
    entry.watcher.close()
  } catch {}
  dirWatchers.delete(norm)
}

export function createFsWatcherServer(): {
  pollChanges: (dir: string, sinceSeq?: number) => { seq: number; changed: boolean; watching: boolean }
  subscribe: (dir: string, listener: ChangeListener) => { seq: number; watching: boolean; unsubscribe: () => void }
  close: () => void
} {
  const sweepTimer = setInterval(() => {
    const now = Date.now()
    for (const [norm, entry] of dirWatchers.entries()) {
      if (entry.listeners.size === 0 && now - entry.lastActivityAt > WATCH_IDLE_TTL_MS) {
        closeDirWatcher(norm, entry)
      }
    }
  }, IDLE_SWEEP_MS)
  sweepTimer.unref()

  return {
    pollChanges: (dir: string, sinceSeq?: number) => {
      const { entry } = ensureDirWatcher(dir)
      if (!entry) {
        return { seq: 0, changed: false, watching: false }
      }
      const changed = typeof sinceSeq === 'number' && Number.isFinite(sinceSeq) && entry.seq !== sinceSeq
      return { seq: entry.seq, changed, watching: true }
    },

    subscribe: (dir: string, listener: ChangeListener) => {
      const { entry } = ensureDirWatcher(dir)
      if (!entry) {
        return { seq: 0, watching: false, unsubscribe: () => {} }
      }
      entry.listeners.add(listener)
      entry.lastActivityAt = Date.now()
      return {
        seq: entry.seq,
        watching: true,
        unsubscribe: () => {
          entry.listeners.delete(listener)
          entry.lastActivityAt = Date.now()
        },
      }
    },

    close: () => {
      clearInterval(sweepTimer)
      for (const [norm, entry] of Array.from(dirWatchers.entries())) {
        closeDirWatcher(norm, entry)
      }
      dirWatchers.clear()
    },
  }
}
