import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readdir, readFile, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { invalidateDirectoryCache } from './fs-tree.ts'
import { invalidateGitStatusCache } from './git-status.ts'
import { ExplorerError } from './wire.ts'

const execFileAsync = promisify(execFile)

export interface GitScmFileEntry {
  path: string
  absPath: string
  origPath?: string
  status: string
  xy: string
}

export interface GitBranchInfo {
  name: string
  current: boolean
  hash?: string
}

export interface GitRefItem {
  name: string
  hash: string
  kind: 'branch' | 'remote' | 'tag'
  current?: boolean
}

export interface GitRefsResult {
  branches: GitRefItem[]
  remotes: GitRefItem[]
  tags: GitRefItem[]
}

export interface GitStashEntry {
  ref: string
  message: string
  timestamp: number
}

export interface GitScmState {
  isRepo: boolean
  repoRoot: string
  repoName: string
  repoRelPath: string
  remoteWebUrl: string | null
  repos: Array<{ path: string; name: string; relPath: string }>
  branch: string
  oid: string
  upstream: string | null
  ahead: number
  behind: number
  detached: boolean
  merge: GitScmFileEntry[]
  staged: GitScmFileEntry[]
  changes: GitScmFileEntry[]
  branches: GitBranchInfo[]
  stashes: GitStashEntry[]
}

export interface GitGraphRef {
  kind: 'head' | 'branch' | 'remote' | 'tag'
  name: string
}

export interface GitGraphCommit {
  hash: string
  shortHash: string
  parents: string[]
  refs: GitGraphRef[]
  author: string
  timestamp: number
  subject: string
}

export interface GitCommitDetail {
  hash: string
  shortHash: string
  parents: string[]
  author: string
  email: string
  timestamp: number
  subject: string
  body: string
  remoteWebUrl: string | null
  totalAdditions: number
  totalDeletions: number
  files: Array<{ status: string; path: string; additions: number; deletions: number }>
}

export interface AiSessionChangesResult {
  conversationId: string
  available: boolean
  files: string[]
}

const SKIP_REPO_SCAN_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  'target',
  'vendor',
  '.venv',
  'venv',
  '__pycache__',
])

async function runGit(
  cwd: string,
  args: string[],
  options: { timeout?: number; maxBuffer?: number } = {}
): Promise<{ stdout: string; stderr: string }> {
  try {
    return await execFileAsync('git', ['-c', 'core.quotePath=false', ...args], {
      cwd,
      encoding: 'utf-8',
      timeout: options.timeout ?? 15000,
      maxBuffer: options.maxBuffer ?? 10 * 1024 * 1024,
      windowsHide: true,
    })
  } catch (err: unknown) {
    const e = err as { stderr?: string; stdout?: string; message?: string }
    const detail = (e.stderr || e.stdout || e.message || 'git command failed').trim()
    throw new ExplorerError('git-error', detail, 400)
  }
}

export async function discoverGitRepos(rootDir: string): Promise<Array<{ path: string; name: string; relPath: string }>> {
  const normRoot = resolve(rootDir)
  const repos: Array<{ path: string; name: string; relPath: string }> = []

  if (existsSync(join(normRoot, '.git'))) {
    repos.push({ path: normRoot, name: basename(normRoot) || normRoot, relPath: '.' })
  } else {
    try {
      const { stdout } = await execFileAsync('git', ['rev-parse', '--show-toplevel'], {
        cwd: normRoot,
        encoding: 'utf-8',
        timeout: 2000,
        windowsHide: true,
      })
      const top = stdout.trim()
      if (top && existsSync(join(top, '.git'))) {
        repos.push({ path: resolve(top), name: basename(top) || top, relPath: '.' })
      }
    } catch {}
  }

  const scan = async (dir: string, depth: number) => {
    if (depth > 3 || repos.length >= 24) return
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const ent of entries) {
      if (!ent.isDirectory() || SKIP_REPO_SCAN_DIRS.has(ent.name)) continue
      const full = join(dir, ent.name)
      if (existsSync(join(full, '.git'))) {
        repos.push({
          path: full,
          name: ent.name,
          relPath: relative(normRoot, full).replace(/\\/g, '/'),
        })
      } else if (depth < 3) {
        await scan(full, depth + 1)
      }
    }
  }

  await scan(normRoot, 1)
  return repos
}

export async function resolveGitRepoRoot(rootDir: string, requestedRepo?: string): Promise<{
  repoRoot: string | null
  repos: Array<{ path: string; name: string; relPath: string }>
}> {
  const repos = await discoverGitRepos(rootDir)
  if (repos.length === 0) {
    return { repoRoot: null, repos: [] }
  }
  if (requestedRepo) {
    const targetLower = resolve(requestedRepo).toLowerCase()
    const match = repos.find((r) => resolve(r.path).toLowerCase() === targetLower || r.relPath === requestedRepo)
    if (match) return { repoRoot: match.path, repos }
  }
  return { repoRoot: repos[0].path, repos }
}

function normalizeRemoteWebUrl(rawUrl: string): string | null {
  const url = rawUrl.trim()
  if (!url) return null
  const sshMatch = /^git@([^:]+):(.+?)(?:\.git)?$/i.exec(url)
  if (sshMatch) {
    return `https://${sshMatch[1]}/${sshMatch[2]}`
  }
  const httpsMatch = /^(https?:\/\/.+?)(?:\.git)?$/i.exec(url)
  if (httpsMatch) {
    return httpsMatch[1]
  }
  return null
}

async function getRemoteWebUrl(repoRoot: string): Promise<string | null> {
  try {
    const { stdout } = await runGit(repoRoot, ['remote', 'get-url', 'origin'], { timeout: 2000 })
    return normalizeRemoteWebUrl(stdout)
  } catch {
    return null
  }
}

async function computeSingleRepoScmState(
  repoRoot: string,
  repoName: string,
  repoRelPath: string,
  allRepos: Array<{ path: string; name: string; relPath: string }>
): Promise<GitScmState> {
  const [{ stdout: statusOut }, branchesOut, remoteWebUrl, stashOut] = await Promise.all([
    runGit(repoRoot, ['status', '--porcelain=v2', '--branch', '-unormal']),
    runGit(repoRoot, ['branch', '--format=%(refname:short)%09%(HEAD)%09%(objectname:short)']).catch(() => ({
      stdout: '',
      stderr: '',
    })),
    getRemoteWebUrl(repoRoot),
    runGit(repoRoot, ['stash', 'list', '--format=%gd%x09%ct%x09%s']).catch(() => ({
      stdout: '',
      stderr: '',
    })),
  ])

  let branch = ''
  let oid = ''
  let upstream: string | null = null
  let ahead = 0
  let behind = 0
  let detached = false

  const merge: GitScmFileEntry[] = []
  const staged: GitScmFileEntry[] = []
  const changes: GitScmFileEntry[] = []

  const lines = statusOut.split(/\r?\n/)
  for (const line of lines) {
    if (!line) continue
    if (line.startsWith('# branch.oid ')) {
      oid = line.slice('# branch.oid '.length).trim()
    } else if (line.startsWith('# branch.head ')) {
      const headVal = line.slice('# branch.head '.length).trim()
      if (headVal === '(detached)') {
        detached = true
        branch = oid ? oid.slice(0, 7) : 'HEAD'
      } else {
        branch = headVal
      }
    } else if (line.startsWith('# branch.upstream ')) {
      upstream = line.slice('# branch.upstream '.length).trim()
    } else if (line.startsWith('# branch.ab ')) {
      const m = /\+(\d+)\s+-(\d+)/.exec(line)
      if (m) {
        ahead = Number.parseInt(m[1], 10) || 0
        behind = Number.parseInt(m[2], 10) || 0
      }
    } else if (line.startsWith('u ')) {
      const parts = line.split(' ')
      const xy = parts[1] || 'UU'
      const relPath = parts.slice(10).join(' ')
      merge.push({ path: relPath, absPath: join(repoRoot, relPath), status: 'U', xy })
    } else if (line.startsWith('1 ')) {
      const parts = line.split(' ')
      const xy = parts[1] || '..'
      const relPath = parts.slice(8).join(' ')
      const x = xy[0] || '.'
      const y = xy[1] || '.'
      if (x !== '.') staged.push({ path: relPath, absPath: join(repoRoot, relPath), status: x, xy })
      if (y !== '.') changes.push({ path: relPath, absPath: join(repoRoot, relPath), status: y, xy })
    } else if (line.startsWith('2 ')) {
      const tabIdx = line.indexOf('\t')
      const left = tabIdx >= 0 ? line.slice(0, tabIdx) : line
      const origPath = tabIdx >= 0 ? line.slice(tabIdx + 1) : undefined
      const parts = left.split(' ')
      const xy = parts[1] || 'R.'
      const relPath = parts.slice(9).join(' ')
      const x = xy[0] || '.'
      const y = xy[1] || '.'
      if (x !== '.') staged.push({ path: relPath, absPath: join(repoRoot, relPath), origPath, status: x, xy })
      if (y !== '.') changes.push({ path: relPath, absPath: join(repoRoot, relPath), origPath, status: y, xy })
    } else if (line.startsWith('? ')) {
      const relPath = line.slice(2)
      changes.push({ path: relPath, absPath: join(repoRoot, relPath), status: '?', xy: '??' })
    }
  }

  const branches: GitBranchInfo[] = branchesOut.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [name, headMark, hash] = l.split('\t')
      return { name: name || '', current: headMark === '*', hash: hash || undefined }
    })
    .filter((b) => b.name.length > 0)

  const stashes: GitStashEntry[] = stashOut.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [ref, tsRaw, ...msgParts] = l.split('\t')
      return {
        ref: ref || '',
        timestamp: Number.parseInt(tsRaw || '0', 10) || 0,
        message: msgParts.join('\t').trim() || ref || 'stash',
      }
    })
    .filter((s) => s.ref.length > 0)

  return {
    isRepo: true,
    repoRoot,
    repoName,
    repoRelPath,
    remoteWebUrl,
    repos: allRepos,
    branch,
    oid,
    upstream,
    ahead,
    behind,
    detached,
    merge,
    staged,
    changes,
    branches,
    stashes,
  }
}

export async function getAllGitScmStates(rootDir: string): Promise<GitScmState[]> {
  const repos = await discoverGitRepos(rootDir)
  if (repos.length === 0) return []
  const results = await Promise.all(
    repos.map((r) =>
      computeSingleRepoScmState(r.path, r.name, r.relPath, repos).catch(() => null)
    )
  )
  return results.filter((s): s is GitScmState => s !== null)
}

export async function getGitScmState(rootDir: string, requestedRepo?: string): Promise<GitScmState> {
  const { repoRoot, repos } = await resolveGitRepoRoot(rootDir, requestedRepo)
  if (!repoRoot) {
    return {
      isRepo: false,
      repoRoot: resolve(rootDir),
      repoName: basename(resolve(rootDir)),
      repoRelPath: '.',
      remoteWebUrl: null,
      repos: [],
      branch: '',
      oid: '',
      upstream: null,
      ahead: 0,
      behind: 0,
      detached: false,
      merge: [],
      staged: [],
      changes: [],
      branches: [],
      stashes: [],
    }
  }
  const meta = repos.find((r) => resolve(r.path).toLowerCase() === resolve(repoRoot).toLowerCase())
  return computeSingleRepoScmState(
    repoRoot,
    meta?.name || basename(repoRoot),
    meta?.relPath || '.',
    repos
  )
}

export async function getGitRefs(repoRoot: string): Promise<GitRefsResult> {
  const { stdout } = await runGit(repoRoot, [
    'for-each-ref',
    '--sort=-committerdate',
    '--format=%(refname)%09%(refname:short)%09%(objectname:short)%09%(HEAD)',
    'refs/heads',
    'refs/remotes',
    'refs/tags',
  ]).catch(() => ({ stdout: '', stderr: '' }))

  const branches: GitRefItem[] = []
  const remotes: GitRefItem[] = []
  const tags: GitRefItem[] = []

  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue
    const [full = '', shortName = '', hash = '', headMark = ''] = line.split('\t')
    if (!shortName) continue
    if (full.startsWith('refs/heads/')) {
      branches.push({ name: shortName, hash, kind: 'branch', current: headMark === '*' })
    } else if (full.startsWith('refs/remotes/')) {
      remotes.push({ name: shortName, hash, kind: 'remote' })
    } else if (full.startsWith('refs/tags/')) {
      tags.push({ name: shortName, hash, kind: 'tag' })
    }
  }

  return { branches, remotes, tags }
}

export async function gitStageFiles(repoRoot: string, paths?: string[]): Promise<void> {
  if (!paths || paths.length === 0) {
    await runGit(repoRoot, ['add', '-A'])
  } else {
    await runGit(repoRoot, ['add', '--', ...paths])
  }
  invalidateGitStatusCache(repoRoot)
}

export async function gitUnstageFiles(repoRoot: string, paths?: string[]): Promise<void> {
  try {
    if (!paths || paths.length === 0) {
      await runGit(repoRoot, ['reset', 'HEAD'])
    } else {
      await runGit(repoRoot, ['reset', 'HEAD', '--', ...paths])
    }
  } catch {
    // Fallback for unborn HEAD (initial commit)
    if (!paths || paths.length === 0) {
      await runGit(repoRoot, ['rm', '--cached', '-r', '.'])
    } else {
      await runGit(repoRoot, ['rm', '--cached', '--', ...paths])
    }
  }
  invalidateGitStatusCache(repoRoot)
}

export async function gitDiscardFile(repoRoot: string, relPath: string, untracked = false): Promise<void> {
  const fullPath = resolve(repoRoot, relPath)
  if (!fullPath.toLowerCase().startsWith(resolve(repoRoot).toLowerCase())) {
    throw new ExplorerError('forbidden', 'path escapes repository root', 403)
  }

  if (untracked) {
    await rm(fullPath, { recursive: true, force: true })
  } else {
    try {
      await runGit(repoRoot, ['restore', '--worktree', '--', relPath])
    } catch {
      await runGit(repoRoot, ['checkout', '--', relPath])
    }
  }
  invalidateGitStatusCache(repoRoot)
  invalidateDirectoryCache(dirname(fullPath))
}

export async function gitCommit(
  repoRoot: string,
  message: string,
  options: { amend?: boolean; stageAllIfNone?: boolean } = {}
): Promise<{ output: string }> {
  const trimmed = message.trim()
  if (!trimmed) {
    throw new ExplorerError('bad-request', 'commit message cannot be empty', 400)
  }

  if (options.stageAllIfNone) {
    const { stdout } = await runGit(repoRoot, ['diff', '--cached', '--name-only'])
    if (!stdout.trim()) {
      await runGit(repoRoot, ['add', '-A'])
    }
  }

  const args = ['commit', '-m', trimmed]
  if (options.amend) args.push('--amend')
  const { stdout, stderr } = await runGit(repoRoot, args, { timeout: 25000 })
  invalidateGitStatusCache(repoRoot)
  return { output: (stdout || stderr).trim() }
}

export async function gitPush(repoRoot: string): Promise<{ output: string }> {
  try {
    const { stdout, stderr } = await runGit(repoRoot, ['push'], { timeout: 45000 })
    invalidateGitStatusCache(repoRoot)
    return { output: (stdout || stderr || 'Pushed successfully').trim() }
  } catch (err) {
    // If no upstream set, try push -u origin HEAD
    const msg = err instanceof Error ? err.message : String(err)
    if (msg.includes('has no upstream branch') || msg.includes('set-upstream')) {
      const { stdout, stderr } = await runGit(repoRoot, ['push', '-u', 'origin', 'HEAD'], { timeout: 45000 })
      invalidateGitStatusCache(repoRoot)
      return { output: (stdout || stderr || 'Pushed and set upstream').trim() }
    }
    throw err
  }
}

export async function gitPull(repoRoot: string): Promise<{ output: string }> {
  const { stdout, stderr } = await runGit(repoRoot, ['pull'], { timeout: 45000 })
  invalidateGitStatusCache(repoRoot)
  invalidateDirectoryCache(repoRoot)
  return { output: (stdout || stderr || 'Pulled successfully').trim() }
}

export async function gitFetch(repoRoot: string): Promise<{ output: string }> {
  const { stdout, stderr } = await runGit(repoRoot, ['fetch', '--all', '--prune'], { timeout: 45000 })
  invalidateGitStatusCache(repoRoot)
  return { output: (stdout || stderr || 'Fetched successfully').trim() }
}

export async function gitSync(repoRoot: string): Promise<{ output: string }> {
  const pullRes = await gitPull(repoRoot)
  const pushRes = await gitPush(repoRoot)
  return { output: [pullRes.output, pushRes.output].filter(Boolean).join('\n') || 'Synced' }
}

export async function gitCheckoutBranch(repoRoot: string, branch: string, createNew = false): Promise<{ output: string }> {
  const clean = branch.trim()
  if (!clean) throw new ExplorerError('bad-request', 'branch name is required', 400)
  const args = createNew ? ['checkout', '-b', clean] : ['checkout', clean]
  const { stdout, stderr } = await runGit(repoRoot, args, { timeout: 20000 })
  invalidateGitStatusCache(repoRoot)
  invalidateDirectoryCache(repoRoot)
  return { output: (stdout || stderr).trim() }
}

export async function gitUndoLastCommit(repoRoot: string): Promise<{ output: string }> {
  const { stdout, stderr } = await runGit(repoRoot, ['reset', '--soft', 'HEAD~1'], { timeout: 20000 })
  invalidateGitStatusCache(repoRoot)
  return { output: (stdout || stderr || 'Undid last commit').trim() }
}

export async function gitStashPush(
  repoRoot: string,
  message?: string,
  includeUntracked = true
): Promise<{ output: string; message: string }> {
  let label = (message || '').trim()
  if (!label) {
    const { stdout: statusShort } = await runGit(repoRoot, ['status', '--short'])
    label = statusShort.trim() ? buildHeuristicCommitMessage(statusShort) : 'WIP stash'
  }
  const args = ['stash', 'push']
  if (includeUntracked) args.push('-u')
  args.push('-m', label)
  const { stdout, stderr } = await runGit(repoRoot, args, { timeout: 25000 })
  invalidateGitStatusCache(repoRoot)
  invalidateDirectoryCache(repoRoot)
  return { output: (stdout || stderr || 'Stashed changes').trim(), message: label }
}

export async function gitStashPop(repoRoot: string, ref?: string): Promise<{ output: string }> {
  const args = ['stash', 'pop']
  if (ref?.trim()) args.push(ref.trim())
  const { stdout, stderr } = await runGit(repoRoot, args, { timeout: 25000 })
  invalidateGitStatusCache(repoRoot)
  invalidateDirectoryCache(repoRoot)
  return { output: (stdout || stderr || 'Popped stash').trim() }
}

export async function gitStashApply(repoRoot: string, ref?: string): Promise<{ output: string }> {
  const args = ['stash', 'apply']
  if (ref?.trim()) args.push(ref.trim())
  const { stdout, stderr } = await runGit(repoRoot, args, { timeout: 25000 })
  invalidateGitStatusCache(repoRoot)
  invalidateDirectoryCache(repoRoot)
  return { output: (stdout || stderr || 'Applied stash').trim() }
}

export async function gitStashDrop(repoRoot: string, ref: string): Promise<{ output: string }> {
  const clean = ref.trim()
  if (!clean) throw new ExplorerError('bad-request', 'stash ref is required', 400)
  const { stdout, stderr } = await runGit(repoRoot, ['stash', 'drop', clean], { timeout: 15000 })
  invalidateGitStatusCache(repoRoot)
  return { output: (stdout || stderr || 'Dropped stash').trim() }
}

function getAppDataDir(): string {
  return process.env.ANTIGRAVITY_APP_DATA_DIR?.trim() || join(homedir(), '.gemini', 'antigravity')
}

const WRITE_TOOL_NAMES = new Set([
  'write_file',
  'edit_file',
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content',
  'pulse_mutate',
  'create_file',
  'patch_file',
])

function tryParseJsonString(val: unknown): unknown {
  if (typeof val !== 'string') return val
  const t = val.trim()
  if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']')) || (t.startsWith('"') && t.endsWith('"'))) {
    try {
      return JSON.parse(t)
    } catch {
      return val
    }
  }
  return val
}

function extractPathsFromObject(obj: unknown, out: Set<string>, depth = 0): void {
  if (!obj || depth > 6) return
  const unwrapped = tryParseJsonString(obj)
  if (!unwrapped || typeof unwrapped === 'string') return
  if (Array.isArray(unwrapped)) {
    for (const item of unwrapped) extractPathsFromObject(item, out, depth + 1)
    return
  }
  if (typeof unwrapped === 'object') {
    const rec = unwrapped as Record<string, unknown>
    for (const key of ['Path', 'path', 'TargetFile', 'target_file', 'file_path', 'filePath', 'to']) {
      const v = tryParseJsonString(rec[key])
      if (typeof v === 'string' && v.trim().length > 0) {
        out.add(v.trim())
      }
    }
    if (rec.operations) extractPathsFromObject(rec.operations, out, depth + 1)
    if (rec.Arguments) extractPathsFromObject(rec.Arguments, out, depth + 1)
    if (rec.args) extractPathsFromObject(rec.args, out, depth + 1)
  }
}

export async function getAiSessionModifiedFiles(
  conversationId: string | undefined,
  repoRoot: string
): Promise<AiSessionChangesResult> {
  const convId = (conversationId || process.env.ANTIGRAVITY_CONVERSATION_ID || '').trim()
  if (!convId || !/^[a-zA-Z0-9_-]{8,128}$/.test(convId)) {
    return { conversationId: convId, available: false, files: [] }
  }

  const logsDir = join(getAppDataDir(), 'brain', convId, '.system_generated', 'logs')
  const transcriptPath = existsSync(join(logsDir, 'transcript.jsonl'))
    ? join(logsDir, 'transcript.jsonl')
    : join(logsDir, 'transcript_full.jsonl')

  if (!existsSync(transcriptPath)) {
    return { conversationId: convId, available: false, files: [] }
  }

  let raw = ''
  try {
    raw = await readFile(transcriptPath, 'utf-8')
  } catch {
    return { conversationId: convId, available: false, files: [] }
  }

  const rawPaths = new Set<string>()
  const lines = raw.split(/\r?\n/)
  for (const line of lines) {
    if (!line.trim()) continue
    if (
      !line.includes('write_file') &&
      !line.includes('edit_file') &&
      !line.includes('pulse_mutate') &&
      !line.includes('replace_file_content') &&
      !line.includes('write_to_file')
    ) {
      continue
    }
    try {
      const entry = JSON.parse(line) as Record<string, unknown>
      const calls = Array.isArray(entry.tool_calls) ? entry.tool_calls : [entry]
      for (const call of calls) {
        if (!call || typeof call !== 'object') continue
        const rec = call as Record<string, unknown>
        const toolName = String(
          tryParseJsonString(rec.name ?? rec.tool_name ?? rec.toolName ?? '')
        ).toLowerCase()
        const argsObj = tryParseJsonString(rec.args) as Record<string, unknown> | undefined
        const mcpTool = argsObj ? String(tryParseJsonString(argsObj.ToolName ?? '')).toLowerCase() : ''

        if (WRITE_TOOL_NAMES.has(toolName) || (toolName === 'call_mcp_tool' && mcpTool === 'pulse_mutate')) {
          extractPathsFromObject(argsObj ?? rec, rawPaths)
        }
      }
    } catch {}
  }

  const normRepo = resolve(repoRoot)
  const normRepoLower = normRepo.toLowerCase()
  const matchedRel = new Set<string>()

  for (const candidate of rawPaths) {
    const clean = candidate.replace(/\\/g, '/')
    const candidatesAbs: string[] = []
    if (/^[a-zA-Z]:\/|^\//.test(clean)) {
      candidatesAbs.push(resolve(candidate))
    } else {
      candidatesAbs.push(resolve(normRepo, candidate))
      const repoName = basename(normRepo).toLowerCase()
      const marker = `/${repoName}/`
      const idx = (`/${clean.toLowerCase()}`).indexOf(marker)
      if (idx >= 0) {
        const sub = clean.slice(idx + marker.length - 1)
        if (sub) candidatesAbs.push(resolve(normRepo, sub))
      }
    }

    for (const abs of candidatesAbs) {
      const absLower = abs.toLowerCase()
      if (absLower.startsWith(normRepoLower + '\\') || absLower.startsWith(normRepoLower + '/')) {
        const rel = relative(normRepo, abs).replace(/\\/g, '/')
        if (rel && !rel.startsWith('..')) {
          matchedRel.add(rel)
        }
      }
    }
  }

  return {
    conversationId: convId,
    available: true,
    files: Array.from(matchedRel),
  }
}

async function callConversationService<T>(method: string, body: Record<string, unknown>): Promise<T> {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS?.trim()
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN?.trim()
  if (!addr || !csrf) {
    throw new Error('Antigravity Language Server address or CSRF token is unavailable')
  }
  const url = `http://${addr}/product.v1.ConversationService/${method}`
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Connect-Protocol-Version': '1',
      'x-antigravity-csrf-token': csrf,
    },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`ConversationService/${method} failed (${res.status}): ${text.slice(0, 200)}`)
  }
  return (await res.json()) as T
}

function cleanGeneratedCommitMessage(raw: string): string {
  let text = raw.trim()
  text = text.replace(/^\[H\]\s*/i, '')
  text = text.replace(/^```[a-z]*\s*/i, '').replace(/\s*```$/i, '').trim()
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    text = text.slice(1, -1).trim()
  }
  return text
}

async function readAssistantReplyFromTranscript(convId: string): Promise<string> {
  const logsDir = join(getAppDataDir(), 'brain', convId, '.system_generated', 'logs')
  const candidates = [join(logsDir, 'transcript.jsonl'), join(logsDir, 'transcript_full.jsonl')]
  for (const p of candidates) {
    if (!existsSync(p)) continue
    try {
      const content = await readFile(p, 'utf-8')
      const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0)
      for (let i = lines.length - 1; i >= 0; i--) {
        try {
          const obj = JSON.parse(lines[i]) as Record<string, unknown>
          const source = String(obj.source ?? obj.role ?? obj.author ?? '').toLowerCase()
          const type = String(obj.type ?? '').toLowerCase()
          const isModelReply =
            (source === 'model' && (type === 'planner_response' || type === 'assistant' || type === 'response')) ||
            source.includes('assistant') ||
            source.includes('agent')
          if (isModelReply) {
            const text =
              typeof obj.content === 'string'
                ? obj.content
                : typeof obj.response === 'string'
                  ? obj.response
                  : typeof obj.text === 'string'
                    ? obj.text
                    : typeof obj.message === 'string'
                      ? obj.message
                      : Array.isArray(obj.parts)
                        ? obj.parts
                            .map((pt) =>
                              typeof pt === 'object' && pt && 'text' in pt ? String((pt as { text: unknown }).text) : ''
                            )
                            .join('\n')
                        : ''
            if (text.trim()) return text.trim()
          }
        } catch {}
      }
    } catch {}
  }
  return ''
}

function buildHeuristicCommitMessage(statusShort: string): string {
  const lines = statusShort
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  if (lines.length === 0) return 'chore: update workspace files'

  const files = lines.map((l) => {
    const parts = l.split(/\s+/)
    const code = parts[0] || 'M'
    const file = parts.slice(1).join(' ').replace(/^"|"$/g, '')
    return { code, file }
  })

  const allNew = files.every((f) => f.code.includes('?') || f.code.includes('A'))
  const allDeleted = files.every((f) => f.code.includes('D'))
  const type = allNew ? 'feat' : allDeleted ? 'chore' : 'chore'

  const names = files.slice(0, 3).map((f) => basename(f.file))
  const suffix = files.length > 3 ? ` and ${files.length - 3} more` : ''
  const verb = allNew ? 'add' : allDeleted ? 'remove' : 'update'
  return `${type}: ${verb} ${names.join(', ')}${suffix}`
}

export async function generateCommitMessage(
  repoRoot: string
): Promise<{ message: string; source: 'antigravity' | 'heuristic' }> {
  const { stdout: statusShort } = await runGit(repoRoot, ['status', '--short'])
  if (!statusShort.trim()) {
    throw new ExplorerError('bad-request', 'no changes to generate commit message for', 400)
  }

  const diffExcludes = ['--', '.', ':(exclude)*lock*', ':(exclude)*.lock', ':(exclude)*.min.*', ':(exclude)*.map']
  const [stagedDiff, recentLog] = await Promise.all([
    runGit(repoRoot, ['diff', '--cached', '--no-color', ...diffExcludes]).catch(() =>
      runGit(repoRoot, ['diff', '--cached', '--no-color']).catch(() => ({ stdout: '', stderr: '' }))
    ),
    runGit(repoRoot, ['log', '-n', '5', '--format=%s']).catch(() => ({ stdout: '', stderr: '' })),
  ])

  let diffText = ''
  if (stagedDiff.stdout.trim()) {
    diffText = stagedDiff.stdout
  } else {
    const workingDiff = await runGit(repoRoot, ['diff', '--no-color', ...diffExcludes]).catch(() =>
      runGit(repoRoot, ['diff', '--no-color']).catch(() => ({ stdout: '', stderr: '' }))
    )
    diffText = workingDiff.stdout
  }

  const recentSubjects = recentLog.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 5)

  const truncatedDiff = diffText.length > 12000 ? `${diffText.slice(0, 12000)}\n... [diff truncated]` : diffText

  if (process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN) {
    let tempConvId = ''
    try {
      const prompt = [
        'Write a concise, clear commit message for the git changes below.',
        'Rules:',
        '- Match the style and language of the recent commits if consistent; otherwise use Conventional Commits (e.g. "feat(scope): summary" or "fix: summary").',
        '- Output ONLY the commit message text (1 subject line max 72 chars, optional short bullet body only if multiple distinct changes).',
        '- Do NOT wrap in markdown fences, quotes, or add any preamble/explanation.',
        '- Do NOT call any tools.',
        ...(recentSubjects.length > 0 ? ['', 'Recent commits:', ...recentSubjects.map((s) => `- ${s}`)] : []),
        '',
        'Git status:',
        statusShort.slice(0, 3000),
        '',
        'Git diff:',
        truncatedDiff || '(untracked files only)',
      ].join('\n')

      const created = await callConversationService<{ conversation?: { id?: string } }>('CreateConversation', {
        title: '[agy-explorer] commit-msg',
        model: 'flash_lite',
        tags: ['agy-explorer-ephemeral'],
        prompt: [{ text: prompt }],
      })

      tempConvId = created?.conversation?.id || ''
      if (tempConvId) {
        const deadline = Date.now() + 25_000
        let summaryFallback = ''
        while (Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 450))
          const info = await callConversationService<{
            state?: { runState?: string; summary?: string }
            conversation?: { state?: { runState?: string; summary?: string } }
          }>('GetConversation', { conversationId: tempConvId })
          const state = info.state ?? info.conversation?.state
          if (state?.summary) summaryFallback = state.summary
          if (state?.runState === 'RUN_STATE_IDLE') {
            break
          }
        }

        const reply = await readAssistantReplyFromTranscript(tempConvId)
        const cleaned = cleanGeneratedCommitMessage(reply || summaryFallback)
        if (cleaned) {
          return { message: cleaned, source: 'antigravity' }
        }
      }
    } catch {} finally {
      if (tempConvId) {
        await callConversationService('DeleteConversation', { conversationId: tempConvId }).catch(() => {})
      }
    }
  }

  return {
    message: buildHeuristicCommitMessage(statusShort),
    source: 'heuristic',
  }
}

// ============================================================================
// Read-Only Commit Graph & Commit Detail
// ============================================================================

function parseGitRefs(decorate: string): GitGraphRef[] {
  if (!decorate.trim()) return []
  const refs: GitGraphRef[] = []
  for (const raw of decorate.split(',')) {
    const part = raw.trim()
    if (!part) continue
    if (part.startsWith('HEAD -> ')) {
      const name = part.slice('HEAD -> '.length).replace(/^refs\/heads\//, '')
      refs.push({ kind: 'head', name })
    } else if (part === 'HEAD') {
      refs.push({ kind: 'head', name: 'HEAD' })
    } else if (part.startsWith('tag: ')) {
      const name = part.slice('tag: '.length).replace(/^refs\/tags\//, '')
      refs.push({ kind: 'tag', name })
    } else if (part.startsWith('refs/remotes/')) {
      refs.push({ kind: 'remote', name: part.slice('refs/remotes/'.length) })
    } else if (part.startsWith('refs/heads/')) {
      refs.push({ kind: 'branch', name: part.slice('refs/heads/'.length) })
    } else {
      refs.push({ kind: 'branch', name: part })
    }
  }
  return refs
}

export async function getGitCommitGraph(
  repoRoot: string,
  options: { branch?: string; refs?: string[]; limit?: number; skip?: number } = {}
): Promise<{ commits: GitGraphCommit[]; hasMore: boolean }> {
  const limit = Math.min(Math.max(options.limit ?? 80, 10), 250)
  const skip = Math.max(options.skip ?? 0, 0)

  const args = [
    'log',
    '--topo-order',
    '--parents',
    '--decorate=full',
    `-n`,
    String(limit + 1),
    `--skip=${skip}`,
    '--format=%H%x1f%P%x1f%D%x1f%an%x1f%at%x1f%s',
  ]

  const refs = (options.refs || []).map((r) => r.trim()).filter(Boolean)
  if (refs.length > 0) {
    if (refs.includes('__ALL__')) {
      args.push('--all')
    } else if (refs.includes('__AUTO__')) {
      // Current HEAD + upstream if present
      args.push('HEAD')
      try {
        const { stdout: up } = await runGit(repoRoot, ['rev-parse', '--abbrev-ref', '@{u}'], { timeout: 1500 })
        if (up.trim()) args.push(up.trim())
      } catch {
        // no upstream
      }
      for (const r of refs) {
        if (r !== '__AUTO__') args.push(r)
      }
    } else {
      args.push(...refs)
    }
  } else if (options.branch && options.branch !== '__ALL__' && options.branch !== '__AUTO__') {
    args.push(options.branch)
  } else if (options.branch === '__AUTO__') {
    args.push('HEAD')
    try {
      const { stdout: up } = await runGit(repoRoot, ['rev-parse', '--abbrev-ref', '@{u}'], { timeout: 1500 })
      if (up.trim()) args.push(up.trim())
    } catch {
      // no upstream
    }
  } else {
    args.push('--all')
  }

  let stdout = ''
  try {
    const res = await runGit(repoRoot, args, { timeout: 10000 })
    stdout = res.stdout
  } catch {
    return { commits: [], hasMore: false }
  }

  const lines = stdout.split(/\r?\n/).filter((l) => l.length > 0)
  const hasMore = lines.length > limit
  const slice = hasMore ? lines.slice(0, limit) : lines

  const commits: GitGraphCommit[] = slice.map((line) => {
    const [hash = '', parentsRaw = '', decorate = '', author = '', tsRaw = '0', subject = ''] = line.split('\x1f')
    return {
      hash,
      shortHash: hash.slice(0, 7),
      parents: parentsRaw ? parentsRaw.split(' ').filter(Boolean) : [],
      refs: parseGitRefs(decorate),
      author,
      timestamp: Number.parseInt(tsRaw, 10) || 0,
      subject,
    }
  })

  return { commits, hasMore }
}

export async function getGitCommitDetail(repoRoot: string, hash: string): Promise<GitCommitDetail> {
  if (!/^[a-fA-F0-9]{4,40}$/.test(hash)) {
    throw new ExplorerError('bad-request', 'invalid commit hash', 400)
  }

  const [{ stdout: metaOut }, { stdout: numstatOut }, { stdout: statusOut }, remoteWebUrl] = await Promise.all([
    runGit(repoRoot, ['show', '-s', '--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%s%x1f%b', hash]),
    runGit(repoRoot, ['show', '--numstat', '--format=', hash]),
    runGit(repoRoot, ['show', '--name-status', '--format=', hash]),
    getRemoteWebUrl(repoRoot),
  ])

  const [fullHash = hash, parentsRaw = '', author = '', email = '', tsRaw = '0', subject = '', body = ''] =
    metaOut.split('\x1f')

  const statusByPath = new Map<string, string>()
  for (const line of statusOut.split(/\r?\n/)) {
    if (!line.trim()) continue
    const parts = line.split('\t')
    const st = (parts[0] || 'M')[0] || 'M'
    const p = parts[parts.length - 1]
    if (p) statusByPath.set(p, st)
  }

  let totalAdditions = 0
  let totalDeletions = 0
  const files: Array<{ status: string; path: string; additions: number; deletions: number }> = []
  for (const line of numstatOut.split(/\r?\n/)) {
    if (!line.trim()) continue
    const parts = line.split('\t')
    if (parts.length < 3) continue
    const additions = parts[0] === '-' ? 0 : Number.parseInt(parts[0], 10) || 0
    const deletions = parts[1] === '-' ? 0 : Number.parseInt(parts[1], 10) || 0
    totalAdditions += additions
    totalDeletions += deletions
    const filePath = parts.slice(2).join('\t')
    files.push({
      status: statusByPath.get(filePath) || 'M',
      path: filePath,
      additions,
      deletions,
    })
  }

  return {
    hash: fullHash.trim(),
    shortHash: fullHash.trim().slice(0, 7),
    parents: parentsRaw ? parentsRaw.split(' ').filter(Boolean) : [],
    author,
    email,
    timestamp: Number.parseInt(tsRaw, 10) || 0,
    subject,
    body: body.trim(),
    remoteWebUrl,
    totalAdditions,
    totalDeletions,
    files,
  }
}

export async function getGitCommitFileDiff(repoRoot: string, hash: string, relPath: string): Promise<string> {
  if (!/^[a-fA-F0-9]{4,40}$/.test(hash)) {
    throw new ExplorerError('bad-request', 'invalid commit hash', 400)
  }
  const { stdout } = await runGit(repoRoot, ['show', '--no-color', '--format=', hash, '--', relPath], {
    maxBuffer: 4 * 1024 * 1024,
  })
  return stdout
}
