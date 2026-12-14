import { execFile } from 'node:child_process'
import { mkdir, open, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { getSharedDataFilePath } from './data-dir.ts'
import { ExplorerError } from './wire.ts'

const execFileAsync = promisify(execFile)

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.next',
  '.nuxt',
  'dist',
  'build',
  'out',
  'target',
  '.venv',
  'venv',
  '__pycache__',
  'vendor',
  '.cache',
  'coverage',
])

export interface EnvEntry {
  key: string
  value: string
  line: number
}

export interface EnvFileInfo {
  path: string
  relativePath: string
  name: string
  entries: EnvEntry[]
  missingFromExample: string[]
}

export interface SqliteFileInfo {
  path: string
  relativePath: string
  name: string
  sizeBytes: number
}

export interface SqliteQueryResult {
  columns: string[]
  rows: Array<Record<string, unknown>>
  rowCount: number
}

export interface TodoItem {
  tag: 'TODO' | 'FIXME' | 'BUG' | 'HACK' | 'NOTE'
  text: string
  path: string
  relativePath: string
  name: string
  line: number
}

export interface PromptSnippet {
  id: string
  title: string
  body: string
}

export interface WorkspaceNotesData {
  note: string
  snippets: PromptSnippet[]
  updatedAt: number
}

function parseEnvContent(content: string): EnvEntry[] {
  const entries: EnvEntry[] = []
  const lines = content.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!.trim()
    if (!raw || raw.startsWith('#')) continue
    const cleaned = raw.startsWith('export ') ? raw.slice(7).trim() : raw
    const eq = cleaned.indexOf('=')
    if (eq <= 0) continue
    const key = cleaned.slice(0, eq).trim()
    let value = cleaned.slice(eq + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    if (key) {
      entries.push({ key, value, line: i + 1 })
    }
  }
  return entries
}

export async function discoverEnvAndDbFiles(
  rootDir: string
): Promise<{ envFiles: EnvFileInfo[]; dbFiles: SqliteFileInfo[] }> {
  const normRoot = resolve(rootDir)
  const rawEnvFiles: Array<{ path: string; relativePath: string; name: string; dir: string; entries: EnvEntry[] }> = []
  const dbFiles: SqliteFileInfo[] = []
  const queue: Array<{ dir: string; depth: number }> = [{ dir: normRoot, depth: 0 }]
  let scannedDirs = 0

  while (queue.length > 0 && scannedDirs < 350) {
    const { dir, depth } = queue.shift()!
    scannedDirs++
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }

    for (const ent of entries) {
      const fullPath = join(dir, ent.name)
      if (ent.isDirectory()) {
        if (depth < 3 && !ent.name.startsWith('.') && !IGNORED_DIRS.has(ent.name)) {
          queue.push({ dir: fullPath, depth: depth + 1 })
        }
        continue
      }
      if (!ent.isFile()) continue
      const lower = ent.name.toLowerCase()
      const relPath = relative(normRoot, fullPath).replace(/\\/g, '/')

      if (lower === '.env' || lower.startsWith('.env.')) {
        try {
          const st = await stat(fullPath)
          if (st.size <= 256_000) {
            const text = await readFile(fullPath, 'utf-8')
            rawEnvFiles.push({
              path: fullPath,
              relativePath: relPath,
              name: ent.name,
              dir,
              entries: parseEnvContent(text),
            })
          }
        } catch {}
      } else if (lower.endsWith('.sqlite') || lower.endsWith('.sqlite3') || lower.endsWith('.db')) {
        try {
          const st = await stat(fullPath)
          if (st.size > 0) {
            dbFiles.push({
              path: fullPath,
              relativePath: relPath,
              name: ent.name,
              sizeBytes: st.size,
            })
          }
        } catch {}
      }
    }
  }

  const exampleKeysByDir = new Map<string, Set<string>>()
  for (const f of rawEnvFiles) {
    if (f.name.toLowerCase().includes('example') || f.name.toLowerCase().includes('sample')) {
      exampleKeysByDir.set(f.dir, new Set(f.entries.map((e) => e.key)))
    }
  }

  const envFiles: EnvFileInfo[] = rawEnvFiles
    .map((f) => {
      const exampleKeys = exampleKeysByDir.get(f.dir)
      const isExample = f.name.toLowerCase().includes('example') || f.name.toLowerCase().includes('sample')
      const present = new Set(f.entries.map((e) => e.key))
      const missingFromExample =
        !isExample && exampleKeys
          ? Array.from(exampleKeys).filter((k) => !present.has(k))
          : []
      return {
        path: f.path,
        relativePath: f.relativePath,
        name: f.name,
        entries: f.entries,
        missingFromExample,
      }
    })
    .sort((a, b) => a.relativePath.localeCompare(b.relativePath))

  dbFiles.sort((a, b) => a.relativePath.localeCompare(b.relativePath))
  return { envFiles, dbFiles }
}

async function runSqliteWithNodeBuiltin(dbPath: string, sql: string): Promise<SqliteQueryResult | null> {
  try {
    const modName = 'node:sqlite'
    const mod = (await import(/* @vite-ignore */ modName)) as {
      DatabaseSync?: new (p: string, opts?: { readOnly?: boolean }) => {
        prepare: (q: string) => { all: () => Array<Record<string, unknown>> }
        close: () => void
      }
    }
    if (!mod.DatabaseSync) return null
    const db = new mod.DatabaseSync(dbPath, { readOnly: true })
    try {
      const rows = db.prepare(sql).all().slice(0, 200)
      const columns = rows.length > 0 ? Object.keys(rows[0]!) : []
      return { columns, rows, rowCount: rows.length }
    } finally {
      db.close()
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (msg.includes('Cannot find') || msg.includes('ERR_UNKNOWN_BUILTIN_MODULE') || msg.includes('not found')) {
      return null
    }
    throw err
  }
}

export async function querySqliteReadOnly(dbPath: string, sql: string): Promise<SqliteQueryResult> {
  const trimmed = sql.trim()
  if (!trimmed) {
    throw new ExplorerError('bad-request', 'SQL query is required', 400)
  }
  if (!/^(select|pragma|explain|with)\b/i.test(trimmed)) {
    throw new ExplorerError('bad-request', 'Only read-only SELECT / PRAGMA / WITH queries are allowed', 400)
  }

  const builtinRes = await runSqliteWithNodeBuiltin(dbPath, trimmed)
  if (builtinRes) return builtinRes

  try {
    const { stdout } = await execFileAsync('sqlite3', ['-readonly', '-json', dbPath, trimmed], {
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
    })
    const parsed = stdout.trim() ? (JSON.parse(stdout) as Array<Record<string, unknown>>) : []
    const rows = Array.isArray(parsed) ? parsed.slice(0, 200) : []
    const columns = rows.length > 0 ? Object.keys(rows[0]!) : []
    return { columns, rows, rowCount: rows.length }
  } catch (err) {
    throw new ExplorerError(
      'bad-request',
      `SQLite query failed (requires Node 22.5+ built-in sqlite or sqlite3 CLI): ${err instanceof Error ? err.message : String(err)}`,
      400
    )
  }
}

async function isBinaryQuick(filePath: string): Promise<boolean> {
  let fh
  try {
    fh = await open(filePath, 'r')
    const buf = Buffer.alloc(1024)
    const { bytesRead } = await fh.read(buf, 0, 1024, 0)
    for (let i = 0; i < bytesRead; i++) {
      if (buf[i] === 0) return true
    }
    return false
  } catch {
    return true
  } finally {
    await fh?.close()
  }
}

export async function scanWorkspaceTodos(
  rootDir: string,
  maxItems = 300
): Promise<{ items: TodoItem[]; filesScanned: number; truncated: boolean }> {
  const normRoot = resolve(rootDir)
  const items: TodoItem[] = []
  const queue: string[] = [normRoot]
  let filesScanned = 0
  let truncated = false
  const todoRe = /\b(TODO|FIXME|BUG|HACK|NOTE)\b\s*[:\-]?\s*(.*)/

  while (queue.length > 0 && items.length < maxItems && filesScanned < 2500) {
    const dir = queue.shift()!
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }

    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue
      const fullPath = join(dir, ent.name)
      if (ent.isDirectory()) {
        if (!IGNORED_DIRS.has(ent.name)) queue.push(fullPath)
        continue
      }
      if (!ent.isFile()) continue
      if (/\.(min\.js|map|lock|png|jpg|jpeg|gif|webp|ico|woff2?|ttf|exe|dll|zip|pdf)$/i.test(ent.name)) {
        continue
      }
      filesScanned++
      if (filesScanned >= 2500) {
        truncated = true
        break
      }
      try {
        const st = await stat(fullPath)
        if (st.size === 0 || st.size > 512_000) continue
        if (await isBinaryQuick(fullPath)) continue
        const text = await readFile(fullPath, 'utf-8')
        if (!/(TODO|FIXME|BUG|HACK|NOTE)/.test(text)) continue
        const relPath = relative(normRoot, fullPath).replace(/\\/g, '/')
        const lines = text.split(/\r?\n/)
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i]!
          if (!/(?:\/\/|#|\/\*|\*|<!--|--)\s*.*\b(TODO|FIXME|BUG|HACK|NOTE)\b/.test(line)) continue
          const m = todoRe.exec(line)
          if (!m) continue
          items.push({
            tag: m[1] as TodoItem['tag'],
            text: (m[2] || '').replace(/\*\/|-->/g, '').trim() || line.trim().slice(0, 120),
            path: fullPath,
            relativePath: relPath,
            name: ent.name,
            line: i + 1,
          })
          if (items.length >= maxItems) {
            truncated = true
            break
          }
        }
      } catch {}
    }
  }

  return { items, filesScanned, truncated }
}

const DEFAULT_SNIPPETS: PromptSnippet[] = []

interface NotesStore {
  byWorkspace: Record<string, string>
  snippets: PromptSnippet[]
  updatedAt: number
}

async function readNotesStore(): Promise<NotesStore> {
  try {
    const raw = await readFile(getSharedDataFilePath('workspace-notes.json'), 'utf-8')
    const parsed = JSON.parse(raw) as Partial<NotesStore>
    return {
      byWorkspace: parsed.byWorkspace && typeof parsed.byWorkspace === 'object' ? parsed.byWorkspace : {},
      snippets: Array.isArray(parsed.snippets) ? parsed.snippets : DEFAULT_SNIPPETS,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    }
  } catch {
    return { byWorkspace: {}, snippets: DEFAULT_SNIPPETS, updatedAt: Date.now() }
  }
}

export async function loadWorkspaceNotes(workspaceRoot: string): Promise<WorkspaceNotesData> {
  const store = await readNotesStore()
  const key = resolve(workspaceRoot).toLowerCase()
  return {
    note: store.byWorkspace[key] || '',
    snippets: store.snippets,
    updatedAt: store.updatedAt,
  }
}

export async function saveWorkspaceNotes(
  workspaceRoot: string,
  payload: { note?: string; snippets?: PromptSnippet[] }
): Promise<WorkspaceNotesData> {
  const store = await readNotesStore()
  const key = resolve(workspaceRoot).toLowerCase()
  if (typeof payload.note === 'string') {
    store.byWorkspace[key] = payload.note
  }
  if (Array.isArray(payload.snippets)) {
    store.snippets = payload.snippets.slice(0, 100)
  }
  store.updatedAt = Date.now()
  const filePath = getSharedDataFilePath('workspace-notes.json')
  await mkdir(dirname(filePath), { recursive: true })
  await writeFile(filePath, JSON.stringify(store, null, 2), 'utf-8')
  return {
    note: store.byWorkspace[key] || '',
    snippets: store.snippets,
    updatedAt: store.updatedAt,
  }
}
