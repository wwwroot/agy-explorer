import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { access, lstat, readdir, readFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { invalidateDirectoryCache } from './fs-tree.ts'

const execFileAsync = promisify(execFile)

export interface GitStatusEntry {
  path: string
  xy: string
}

export interface GitStatusResult {
  isRepo: boolean
  branch?: string
  entries: GitStatusEntry[]
}

export interface GitDiffResult {
  isRepo: boolean
  untracked: boolean
  binary: boolean
  truncated: boolean
  additions: number
  deletions: number
  diff: string
}

export interface GitHeadBaselineResult {
  isRepo: boolean
  isTracked: boolean
  repoRoot?: string
  relPath?: string
  headText: string | null
  binary?: boolean
}

const gitCache = new Map<string, { at: number; data: GitStatusResult }>()
const inFlightGitStatus = new Map<string, Promise<GitStatusResult>>()
const subReposCache = new Map<string, { at: number; repos: string[] }>()
const GIT_CACHE_TTL_MS = 5_000
const SUB_REPOS_CACHE_TTL_MS = 30_000
const SUB_REPOS_MAX_DEPTH = 2
const SUB_REPOS_MAX_DIRS = 200
const SUB_REPOS_MAX_REPOS = 12
const SUB_REPOS_TIME_BUDGET_MS = 400
const SUB_REPOS_GIT_CONCURRENCY = 3

function comparableKey(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

export function invalidateGitStatusCache(dir?: string): void {
  if (!dir) {
    gitCache.clear()
    return
  }
  const target = comparableKey(dir)
  if (!target) {
    gitCache.clear()
    return
  }
  for (const key of Array.from(gitCache.keys())) {
    const norm = comparableKey(key)
    if (norm === target || norm.startsWith(`${target}/`) || target.startsWith(`${norm}/`)) {
      gitCache.delete(key)
    }
  }
}

const IGNORED_SCAN_DIRS = new Set([
  'node_modules',
  '.agent',
  '.git',
  'dist',
  'target',
  'build',
  '.system_generated',
  '.cache',
  '.dsh',
  '.gemini',
  '.vscode',
  '.idea',
])

function parsePorcelainLines(stdout: string, prefix = ''): { branch?: string; entries: GitStatusEntry[] } {
  let branch: string | undefined
  const entries: GitStatusEntry[] = []

  for (const rawLine of stdout.split('\n')) {
    const line = rawLine.replace(/\r$/, '')
    if (!line) continue
    if (line.startsWith('## ')) {
      const branchMatch = line.slice(3).match(/^([^.\s]+)/)
      if (branchMatch) branch = branchMatch[1]
      continue
    }
    if (line.length < 4) continue
    const xy = line.slice(0, 2)
    let p = line.slice(3).trim()
    if (p.startsWith('"') && p.endsWith('"')) {
      p = p.slice(1, -1)
    }
    if (xy.startsWith('R') || xy.endsWith('R')) {
      const arrowIdx = p.indexOf(' -> ')
      if (arrowIdx !== -1) {
        p = p.slice(arrowIdx + 4).trim()
        if (p.startsWith('"') && p.endsWith('"')) {
          p = p.slice(1, -1)
        }
      }
    }
    const cleanPath = p.replace(/\\/g, '/').replace(/^\.\//, '')
    const cleanPrefix = prefix ? prefix.replace(/\\/g, '/').replace(/\/+$/, '').replace(/^\.\//, '') : ''
    const finalPath = cleanPrefix ? `${cleanPrefix}/${cleanPath}` : cleanPath
    entries.push({ path: finalPath, xy })
  }

  return { branch, entries }
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await access(p)
    return true
  } catch {
    return false
  }
}

/**
 * Non-blocking breadth-first scan for nested git repositories with strict directory,
 * count, depth, and wall-clock budgets so multi-project parent folders never freeze Node.
 */
async function findSubReposAsync(root: string): Promise<string[]> {
  const cacheKey = comparableKey(root)
  const now = Date.now()
  const cached = subReposCache.get(cacheKey)
  if (cached && now - cached.at < SUB_REPOS_CACHE_TTL_MS) {
    return cached.repos
  }

  const deadline = now + SUB_REPOS_TIME_BUDGET_MS
  const repos: string[] = []
  const queue: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 1 }]
  let scannedDirs = 0

  while (queue.length > 0 && repos.length < SUB_REPOS_MAX_REPOS && scannedDirs < SUB_REPOS_MAX_DIRS) {
    if (Date.now() > deadline) break
    const current = queue.shift()!
    scannedDirs++

    let entries
    try {
      entries = await readdir(current.dir, { withFileTypes: true })
    } catch {
      continue
    }

    for (const ent of entries) {
      if (repos.length >= SUB_REPOS_MAX_REPOS || Date.now() > deadline) break
      if (!ent.isDirectory() || ent.name.startsWith('.') || IGNORED_SCAN_DIRS.has(ent.name)) {
        continue
      }
      const full = join(current.dir, ent.name)
      if (await pathExists(join(full, '.git'))) {
        repos.push(full)
      } else if (current.depth < SUB_REPOS_MAX_DEPTH && scannedDirs + queue.length < SUB_REPOS_MAX_DIRS) {
        queue.push({ dir: full, depth: current.depth + 1 })
      }
    }
  }

  subReposCache.set(cacheKey, { at: Date.now(), repos })
  return repos
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let nextIdx = 0
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++
      results[idx] = await fn(items[idx]!)
    }
  })
  await Promise.all(workers)
  return results
}

function isNotGitRepoError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const stderr = 'stderr' in err && typeof err.stderr === 'string' ? err.stderr : ''
  const msg = 'message' in err && typeof err.message === 'string' ? err.message : ''
  const combined = `${stderr}\n${msg}`.toLowerCase()
  return combined.includes('not a git repository')
}

async function computeGitStatus(cwd: string): Promise<GitStatusResult> {
  try {
    let stdout = ''
    try {
      const res = await execFileAsync(
        'git',
        ['-c', 'core.quotePath=false', 'status', '--porcelain', '-b', '-unormal', '--ignored=matching'],
        { cwd, maxBuffer: 10 * 1024 * 1024, timeout: 2500, windowsHide: true }
      )
      stdout = res.stdout
    } catch (err) {
      if (isNotGitRepoError(err)) {
        throw err
      }
      const res = await execFileAsync(
        'git',
        ['-c', 'core.quotePath=false', 'status', '--porcelain', '-b', '-unormal'],
        { cwd, maxBuffer: 10 * 1024 * 1024, timeout: 2500, windowsHide: true }
      )
      stdout = res.stdout
    }

    const parsed = parsePorcelainLines(stdout)
    const data: GitStatusResult = {
      isRepo: true,
      branch: parsed.branch,
      entries: parsed.entries,
    }
    gitCache.set(cwd, { at: Date.now(), data })
    return data
  } catch {}

  try {
    const subRepos = await findSubReposAsync(cwd)
    if (subRepos.length > 0) {
      const allEntries: GitStatusEntry[] = []
      const subResults = await mapWithConcurrency(
        subRepos,
        SUB_REPOS_GIT_CONCURRENCY,
        async (repoDir) => {
          const rel = relative(cwd, repoDir).replace(/\\/g, '/')
          try {
            const { stdout } = await execFileAsync(
              'git',
              ['-c', 'core.quotePath=false', 'status', '--porcelain', '-b', '-unormal'],
              { cwd: repoDir, maxBuffer: 5 * 1024 * 1024, timeout: 2000, windowsHide: true }
            )
            return parsePorcelainLines(stdout, rel).entries
          } catch {
            return []
          }
        }
      )

      for (const res of subResults) {
        allEntries.push(...res)
      }

      const data: GitStatusResult = {
        isRepo: true,
        entries: allEntries,
      }
      gitCache.set(cwd, { at: Date.now(), data })
      return data
    }
  } catch {}

  const fallback: GitStatusResult = { isRepo: false, entries: [] }
  gitCache.set(cwd, { at: Date.now(), data: fallback })
  return fallback
}

export async function getGitStatus(cwd: string): Promise<GitStatusResult> {
  const now = Date.now()
  const cached = gitCache.get(cwd)
  if (cached && now - cached.at < GIT_CACHE_TTL_MS) {
    return cached.data
  }

  const key = comparableKey(cwd)
  const existing = inFlightGitStatus.get(key)
  if (existing) {
    return existing
  }

  const task = computeGitStatus(cwd).finally(() => {
    inFlightGitStatus.delete(key)
  })
  inFlightGitStatus.set(key, task)
  return task
}

function findNearestGitRepo(filePath: string, rootDir: string): string | null {
  const normRoot = resolve(rootDir)
  const normRootLower = normRoot.toLowerCase()
  let cur = resolve(dirname(filePath))

  for (let guard = 0; guard < 32; guard++) {
    if (existsSync(join(cur, '.git'))) {
      return cur
    }
    if (cur.toLowerCase() === normRootLower) break
    const parent = dirname(cur)
    if (parent === cur || !parent.toLowerCase().startsWith(normRootLower)) break
    cur = parent
  }

  return existsSync(join(normRoot, '.git')) ? normRoot : null
}

function countDiffStats(diffText: string): { additions: number; deletions: number } {
  let additions = 0
  let deletions = 0
  for (const line of diffText.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---')) continue
    if (line.startsWith('+')) additions++
    else if (line.startsWith('-')) deletions++
  }
  return { additions, deletions }
}

const MAX_DIFF_BYTES = 512 * 1024

export async function getGitDiff(rootDir: string, filePath: string): Promise<GitDiffResult> {
  const repoRoot = findNearestGitRepo(filePath, rootDir)
  if (!repoRoot) {
    return { isRepo: false, untracked: false, binary: false, truncated: false, additions: 0, deletions: 0, diff: '' }
  }

  const relInRepo = relative(repoRoot, filePath).replace(/\\/g, '/')
  if (!relInRepo || relInRepo.startsWith('..')) {
    return { isRepo: true, untracked: false, binary: false, truncated: false, additions: 0, deletions: 0, diff: '' }
  }

  let diffText = ''
  try {
    const res = await execFileAsync(
      'git',
      ['diff', 'HEAD', '--no-color', '-M', '--', relInRepo],
      { cwd: repoRoot, maxBuffer: 4 * 1024 * 1024, timeout: 4000, windowsHide: true }
    )
    diffText = res.stdout
  } catch {
    try {
      const [cached, unstaged] = await Promise.all([
        execFileAsync('git', ['diff', '--cached', '--no-color', '-M', '--', relInRepo], {
          cwd: repoRoot,
          maxBuffer: 2 * 1024 * 1024,
          timeout: 3500,
          windowsHide: true,
        }).then((r) => r.stdout).catch(() => ''),
        execFileAsync('git', ['diff', '--no-color', '-M', '--', relInRepo], {
          cwd: repoRoot,
          maxBuffer: 2 * 1024 * 1024,
          timeout: 3500,
          windowsHide: true,
        }).then((r) => r.stdout).catch(() => ''),
      ])
      diffText = [cached, unstaged].filter(Boolean).join('\n')
    } catch {}
  }

  let untracked = false
  let binary = /^Binary files .* differ$/m.test(diffText)

  if (!diffText.trim()) {
    try {
      const statusRes = await execFileAsync(
        'git',
        ['status', '--porcelain', '-uall', '--', relInRepo],
        { cwd: repoRoot, maxBuffer: 1024 * 1024, timeout: 3000, windowsHide: true }
      )
      let porcelain = statusRes.stdout.trim()
      if (!porcelain) {
        const allRes = await execFileAsync(
          'git',
          ['status', '--porcelain', '-uall'],
          { cwd: repoRoot, maxBuffer: 4 * 1024 * 1024, timeout: 3000, windowsHide: true }
        )
        const targetLower = relInRepo.toLowerCase()
        for (const rawLine of allRes.stdout.split('\n')) {
          const line = rawLine.replace(/\r$/, '')
          if (line.length < 4) continue
          let p = line.slice(3).trim()
          if (p.startsWith('"') && p.endsWith('"')) p = p.slice(1, -1)
          const arrow = p.indexOf(' -> ')
          if (arrow !== -1) p = p.slice(arrow + 4).trim()
          if (p.replace(/\\/g, '/').toLowerCase() === targetLower) {
            porcelain = line.trim()
            if (!line.startsWith('??')) {
              const retry = await execFileAsync(
                'git',
                ['diff', 'HEAD', '--no-color', '-M', '--', p],
                { cwd: repoRoot, maxBuffer: 4 * 1024 * 1024, timeout: 4000, windowsHide: true }
              ).then((r) => r.stdout).catch(() => '')
              if (retry.trim()) {
                diffText = retry
                binary = /^Binary files .* differ$/m.test(diffText)
              }
            }
            break
          }
        }
      }

      if (!diffText.trim() && porcelain.startsWith('??')) {
        untracked = true
        const info = await lstat(filePath)
        if (info.isFile()) {
          if (info.size > MAX_DIFF_BYTES) {
            return {
              isRepo: true,
              untracked: true,
              binary: false,
              truncated: true,
              additions: 0,
              deletions: 0,
              diff: `--- /dev/null\n+++ b/${relInRepo}\n@@ -0,0 +1,1 @@\n+ (New file exceeds ${MAX_DIFF_BYTES} bytes diff preview limit)`,
            }
          }
          const raw = await readFile(filePath)
          const sample = raw.subarray(0, Math.min(raw.length, 4096))
          if (sample.includes(0)) {
            binary = true
          } else {
            const text = raw.toString('utf-8')
            const fileLines = text.length === 0 ? [] : text.replace(/\r\n/g, '\n').split('\n')
            const body = fileLines.map((l) => `+${l}`).join('\n')
            diffText = `--- /dev/null\n+++ b/${relInRepo}\n@@ -0,0 +1,${fileLines.length} @@\n${body}`
          }
        }
      }
    } catch {}
  }

  let truncated = false
  if (Buffer.byteLength(diffText, 'utf-8') > MAX_DIFF_BYTES) {
    diffText = diffText.slice(0, MAX_DIFF_BYTES)
    truncated = true
  }

  const { additions, deletions } = binary ? { additions: 0, deletions: 0 } : countDiffStats(diffText)
  return {
    isRepo: true,
    untracked,
    binary,
    truncated,
    additions,
    deletions,
    diff: binary ? '' : diffText,
  }
}

export async function restoreGitEntry(rootDir: string, targetPath: string): Promise<{ restored: boolean }> {
  const repoRoot = findNearestGitRepo(targetPath, rootDir)
  if (!repoRoot) {
    return { restored: false }
  }

  const relInRepo = relative(repoRoot, targetPath).replace(/\\/g, '/')
  if (!relInRepo || relInRepo.startsWith('..')) {
    return { restored: false }
  }

  try {
    await execFileAsync(
      'git',
      ['restore', '--source=HEAD', '--staged', '--worktree', '--', relInRepo],
      { cwd: repoRoot, maxBuffer: 2 * 1024 * 1024, timeout: 5000, windowsHide: true }
    )
  } catch {
    try {
      await execFileAsync(
        'git',
        ['checkout', 'HEAD', '--', relInRepo],
        { cwd: repoRoot, maxBuffer: 2 * 1024 * 1024, timeout: 5000, windowsHide: true }
      )
    } catch {
      return { restored: false }
    }
  }

  gitCache.delete(rootDir)
  gitCache.delete(repoRoot)
  invalidateDirectoryCache(dirname(targetPath))
  invalidateDirectoryCache(targetPath)
  return { restored: existsSync(targetPath) }
}

export async function getGitHeadBaseline(
  rootDir: string,
  filePath: string,
  maxBytes = 1024 * 1024 * 2
): Promise<GitHeadBaselineResult> {
  const repoRoot = findNearestGitRepo(filePath, rootDir)
  if (!repoRoot) {
    return { isRepo: false, isTracked: false, headText: null }
  }

  const relPath = relative(repoRoot, filePath).replace(/\\/g, '/')
  if (!relPath || relPath.startsWith('..')) {
    return { isRepo: false, isTracked: false, headText: null }
  }

  try {
    const { stdout } = await execFileAsync('git', ['show', `HEAD:${relPath}`], {
      cwd: repoRoot,
      encoding: 'buffer',
      maxBuffer: maxBytes + 1024,
      timeout: 3000,
      windowsHide: true,
    })
    const buf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout)
    if (buf.length > maxBytes) {
      return { isRepo: true, isTracked: true, repoRoot, relPath, headText: null }
    }
    const sample = buf.subarray(0, Math.min(buf.length, 4096))
    if (sample.includes(0)) {
      return { isRepo: true, isTracked: true, repoRoot, relPath, headText: null, binary: true }
    }
    return {
      isRepo: true,
      isTracked: true,
      repoRoot,
      relPath,
      headText: buf.toString('utf-8'),
    }
  } catch {
    return {
      isRepo: true,
      isTracked: false,
      repoRoot,
      relPath,
      headText: null,
    }
  }
}
