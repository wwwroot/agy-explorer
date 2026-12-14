export interface CompactSegment {
  name: string
  path: string
}

export interface FsEntry {
  name: string
  path: string
  isDir: boolean
  hidden: boolean
  isSymlink: boolean
  broken: boolean
  deleted?: boolean
  compact?: boolean
  compactName?: string
  compactPath?: string
  compactChain?: CompactSegment[]
}

export interface FsListing {
  path: string
  entries: FsEntry[]
  truncated: boolean
}

export type GitStatusCode = 'M' | 'A' | 'D' | 'R' | 'C' | 'U' | '?'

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

export interface SearchMatch {
  name: string
  path: string
  relativePath: string
  isDir: boolean
  hidden: boolean
}

export interface SearchResult {
  matches: SearchMatch[]
  truncated: boolean
  scanned: number
}

export interface ContentSearchMatch {
  name: string
  path: string
  relativePath: string
  line: number
  column: number
  matchLength?: number
  lineText: string
}

export interface ContentSearchResult {
  query: string
  matches: ContentSearchMatch[]
  totalMatches: number
  filesSearched: number
  truncated: boolean
}

export interface ReplaceInFilesResult {
  filesModified: number
  totalReplacements: number
  modifiedPaths: string[]
}

export type TaskSource = 'npm' | 'pnpm' | 'yarn' | 'bun' | 'make' | 'cargo' | 'python' | 'composer' | 'custom'

export interface WorkspaceTask {
  id: string
  name: string
  command: string
  detail: string
  source: TaskSource
  cwd: string
  projectName: string
  projectRelPath: string
}

export interface WorkspaceFolderOption {
  path: string
  relPath: string
  name: string
  isProject: boolean
}

export type TaskRunStatus = 'running' | 'success' | 'error' | 'stopped'

export interface TaskRunSnapshot {
  id: string
  label: string
  command: string
  cwd: string
  source: TaskSource
  status: TaskRunStatus
  exitCode: number | null
  startedAt: number
  finishedAt: number | null
  output: string
  truncated: boolean
}

export interface SavedApiRequest {
  id: string
  name: string
  method: string
  url: string
  headers: Array<{ key: string; value: string; enabled: boolean }>
  body: string
  updatedAt: number
}

export interface ApiProxyResponse {
  status: number
  statusText: string
  ok: boolean
  durationMs: number
  sizeBytes: number
  headers: Record<string, string>
  body: string
  contentType: string
}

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

export interface GitHeadBaselineResult {
  isRepo: boolean
  isTracked: boolean
  repoRoot?: string
  relPath?: string
  headText: string | null
  binary?: boolean
}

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
  stashes?: GitStashEntry[]
}

export interface AiSessionChangesResult {
  conversationId: string
  available: boolean
  files: string[]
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

export interface FileMediaPreview {
  mime: string
  dataUrl: string
}

export interface ReadFileResult {
  path: string
  text: string
  size: number
  mtimeMs?: number
  binary: boolean
  media?: FileMediaPreview
}

export interface WriteFileResult {
  path: string
  size: number
  mtimeMs: number
}

export interface WorkspaceCapabilities {
  nativeDrag: boolean
}

export interface WorkspaceInfo {
  roots: string[]
  activeRoot: string
  defaultRoot: string
  capabilities?: WorkspaceCapabilities
}

export interface NativeDragResult {
  ok: boolean
  outcome?: 'dropped' | 'canceled' | 'error'
  reason?: string
  effect?: number
  hresult?: number
  attached?: boolean
  count?: number
}

export interface SidecarBridge {
  conversationId: string | null
  fetch: (url: string, options?: RequestInit) => Promise<Response>
  getWorkspaceUris?: () => Promise<string[]>
  onWorkspaceChange?: (cb: (uris: string[]) => void) => () => void
  agent?: {
    sendMessage: (message: string, conversationId?: string) => Promise<unknown>
    newConversation?: (message: string, model?: string) => Promise<unknown>
    getConversationMetadata?: (conversationId?: string) => Promise<unknown>
  }
  ui?: {
    toggleAuxPane?: (request: Record<string, unknown>) => boolean
    addArtifactComment?: (request: Record<string, unknown>) => boolean
  }
}

declare global {
  interface Window {
    sidecar?: SidecarBridge
  }
}

export interface RequestContext {
  conversationId?: string | null
  workspaceRoot?: string | null
  workspaceRoots?: string[] | null
}

export function getSearchToken(): string {
  if (typeof window === 'undefined') return ''
  return new URLSearchParams(window.location.search).get('token')?.trim() || ''
}

export function getConversationId(explicit?: string | null): string {
  if (explicit?.trim()) return explicit.trim()
  if (typeof window !== 'undefined') {
    const fromBridge = window.sidecar?.conversationId
    if (fromBridge?.trim()) return fromBridge.trim()
    const fromQuery = new URLSearchParams(window.location.search).get('conversationId')
    if (fromQuery?.trim()) return fromQuery.trim()
  }
  return ''
}

const DEFAULT_FETCH_TIMEOUT_MS = 12_000

export function isAbortError(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { name?: string }).name === 'AbortError')
}

async function sidecarFetch(url: string, init: RequestInit = {}, timeoutMs = DEFAULT_FETCH_TIMEOUT_MS): Promise<Response> {
  const token = getSearchToken()
  const headers = new Headers(init.headers || {})
  if (token && !headers.has('X-Sidecar-Token')) {
    headers.set('X-Sidecar-Token', token)
  }

  const controller = new AbortController()
  const externalSignal = init.signal
  let timedOut = false
  const onExternalAbort = () => controller.abort(externalSignal?.reason)
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason)
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true })
    }
  }
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true
          controller.abort(new Error('Request timed out'))
        }, timeoutMs)
      : null

  try {
    const reqInit: RequestInit = { ...init, headers, signal: controller.signal }
    if (window.sidecar?.fetch) {
      return await window.sidecar.fetch(url, reqInit)
    }
    return await fetch(url, reqInit)
  } catch (err) {
    if (timedOut) {
      throw new Error('Request timed out')
    }
    if (externalSignal?.aborted) {
      const abortErr = new Error('Request aborted')
      abortErr.name = 'AbortError'
      throw abortErr
    }
    throw err
  } finally {
    if (timer) clearTimeout(timer)
    externalSignal?.removeEventListener('abort', onExternalAbort)
  }
}

async function parseJsonResponse<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (!res.ok || (data && data.ok === false)) {
    const message =
      (data && typeof data.message === 'string' && data.message) ||
      (data && typeof data.error === 'string' && data.error) ||
      `HTTP ${res.status}`
    throw new Error(message)
  }
  return data as T
}

function buildUrl(path: string, params: Record<string, string | number | boolean | undefined | null>): string {
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      qs.set(k, String(v))
    }
  }
  const convId = getConversationId()
  if (convId && !qs.has('conversationId')) {
    qs.set('conversationId', convId)
  }
  const token = getSearchToken()
  if (token) {
    qs.set('token', token)
  }
  const str = qs.toString()
  return str ? `${path}?${str}` : path
}

export async function fetchServerOptions(): Promise<Record<string, unknown> | null> {
  const url = buildUrl('/api/options', {})
  const res = await sidecarFetch(url)
  const data = await parseJsonResponse<{ options: Record<string, unknown> | null }>(res)
  return data.options ?? null
}

export async function apiSaveServerOptions(options: Record<string, unknown>): Promise<void> {
  const res = await sidecarFetch('/api/options', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ options }),
  })
  await parseJsonResponse(res)
}

export async function fetchWorkspaceInfo(
  ctx: RequestContext = {},
  signal?: AbortSignal
): Promise<WorkspaceInfo> {
  const qs = new URLSearchParams()
  const convId = getConversationId(ctx.conversationId)
  if (convId) qs.set('conversationId', convId)
  if (ctx.workspaceRoot) qs.set('workspaceRoot', ctx.workspaceRoot)
  if (ctx.workspaceRoots) {
    for (const r of ctx.workspaceRoots) {
      if (r?.trim()) qs.append('workspaceRoots', r.trim())
    }
  }
  const token = getSearchToken()
  if (token) qs.set('token', token)
  const query = qs.toString()
  const url = query ? `/api/workspace?${query}` : '/api/workspace'
  const res = await sidecarFetch(url, { signal }, 10_000)
  const data = await parseJsonResponse<WorkspaceInfo>(res)
  return {
    roots: Array.isArray(data.roots) ? data.roots : [],
    activeRoot: data.activeRoot,
    defaultRoot: data.defaultRoot,
    capabilities: {
      nativeDrag: Boolean(data.capabilities?.nativeDrag),
    },
  }
}

export async function fetchDirectoryTree(
  dir: string,
  ctx: RequestContext = {},
  signal?: AbortSignal
): Promise<FsListing> {
  const url = buildUrl('/api/tree', {
    dir,
    conversationId: getConversationId(ctx.conversationId),
    workspaceRoot: ctx.workspaceRoot,
  })
  const res = await sidecarFetch(url, { signal })
  const data = await parseJsonResponse<{ listing: FsListing }>(res)
  return data.listing
}

export async function fetchDirectoryBatch(
  paths: string[],
  ctx: RequestContext = {},
  signal?: AbortSignal
): Promise<Record<string, FsListing>> {
  const res = await sidecarFetch(
    '/api/batch-tree',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        paths,
        conversationId: getConversationId(ctx.conversationId),
        workspaceRoot: ctx.workspaceRoot || undefined,
      }),
    },
    12_000
  )
  const data = await parseJsonResponse<{ listings: Record<string, FsListing> }>(res)
  return data.listings || {}
}

export async function fetchGitStatus(
  cwd: string,
  ctx: RequestContext = {},
  signal?: AbortSignal
): Promise<GitStatusResult> {
  const url = buildUrl('/api/git-status', {
    cwd,
    conversationId: getConversationId(ctx.conversationId),
    workspaceRoot: ctx.workspaceRoot,
  })
  const res = await sidecarFetch(url, { signal }, 10_000)
  const data = await parseJsonResponse<{ git: GitStatusResult }>(res)
  return data.git
}

export async function fetchGitDiff(
  root: string,
  filePath: string,
  ctx: RequestContext = {}
): Promise<GitDiffResult> {
  const url = buildUrl('/api/git-diff', {
    root,
    path: filePath,
    conversationId: getConversationId(ctx.conversationId),
    workspaceRoot: ctx.workspaceRoot,
  })
  const res = await sidecarFetch(url)
  const data = await parseJsonResponse<{ diff: GitDiffResult }>(res)
  return data.diff
}

export async function fetchGitHeadBaseline(
  root: string,
  filePath: string,
  ctx: RequestContext = {}
): Promise<GitHeadBaselineResult> {
  const url = buildUrl('/api/git-head-baseline', {
    root,
    path: filePath,
    conversationId: getConversationId(ctx.conversationId),
    workspaceRoot: ctx.workspaceRoot,
  })
  const res = await sidecarFetch(url)
  const data = await parseJsonResponse<{ baseline: GitHeadBaselineResult }>(res)
  return data.baseline
}

export async function fetchGitScmState(
  root: string,
  repo?: string,
  ctx: RequestContext = {},
  signal?: AbortSignal
): Promise<GitScmState> {
  const url = buildUrl('/api/git-scm', {
    root,
    repo,
    conversationId: getConversationId(ctx.conversationId),
    workspaceRoot: ctx.workspaceRoot,
  })
  const res = await sidecarFetch(url, { signal })
  const data = await parseJsonResponse<{ scm: GitScmState }>(res)
  return data.scm
}

export async function fetchAllGitScmStates(
  root: string,
  ctx: RequestContext = {},
  signal?: AbortSignal
): Promise<GitScmState[]> {
  const url = buildUrl('/api/git-scm-all', {
    root,
    conversationId: getConversationId(ctx.conversationId),
    workspaceRoot: ctx.workspaceRoot,
  })
  const res = await sidecarFetch(url, { signal })
  const data = await parseJsonResponse<{ repos: GitScmState[] }>(res)
  return data.repos
}

export async function fetchGitRefs(
  repo: string,
  ctx: RequestContext = {}
): Promise<GitRefsResult> {
  const url = buildUrl('/api/git-refs', {
    repo,
    conversationId: getConversationId(ctx.conversationId),
    workspaceRoot: ctx.workspaceRoot,
  })
  const res = await sidecarFetch(url)
  const data = await parseJsonResponse<{ refs: GitRefsResult }>(res)
  return data.refs
}

export async function apiGitStage(repo: string, paths?: string[], ctx: RequestContext = {}): Promise<void> {
  const res = await sidecarFetch('/api/git-stage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      repo,
      paths,
      conversationId: getConversationId(ctx.conversationId),
      workspaceRoot: ctx.workspaceRoot,
    }),
  })
  await parseJsonResponse(res)
}

export async function apiGitUnstage(repo: string, paths?: string[], ctx: RequestContext = {}): Promise<void> {
  const res = await sidecarFetch('/api/git-unstage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      repo,
      paths,
      conversationId: getConversationId(ctx.conversationId),
      workspaceRoot: ctx.workspaceRoot,
    }),
  })
  await parseJsonResponse(res)
}

export async function apiGitDiscard(
  repo: string,
  path: string,
  untracked = false,
  ctx: RequestContext = {}
): Promise<void> {
  const res = await sidecarFetch('/api/git-discard', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      repo,
      path,
      untracked,
      conversationId: getConversationId(ctx.conversationId),
      workspaceRoot: ctx.workspaceRoot,
    }),
  })
  await parseJsonResponse(res)
}

export async function apiGitCommit(
  repo: string,
  message: string,
  options: { amend?: boolean; stageAllIfNone?: boolean } = {},
  ctx: RequestContext = {}
): Promise<{ output: string }> {
  const res = await sidecarFetch(
    '/api/git-commit',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repo,
        message,
        amend: options.amend,
        stageAllIfNone: options.stageAllIfNone,
        conversationId: getConversationId(ctx.conversationId),
        workspaceRoot: ctx.workspaceRoot,
      }),
    },
    30000
  )
  return parseJsonResponse<{ output: string }>(res)
}

export async function apiGitPush(repo: string, ctx: RequestContext = {}): Promise<{ output: string }> {
  const res = await sidecarFetch(
    '/api/git-push',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repo,
        conversationId: getConversationId(ctx.conversationId),
        workspaceRoot: ctx.workspaceRoot,
      }),
    },
    50000
  )
  return parseJsonResponse<{ output: string }>(res)
}

export async function apiGitPull(repo: string, ctx: RequestContext = {}): Promise<{ output: string }> {
  const res = await sidecarFetch(
    '/api/git-pull',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repo,
        conversationId: getConversationId(ctx.conversationId),
        workspaceRoot: ctx.workspaceRoot,
      }),
    },
    50000
  )
  return parseJsonResponse<{ output: string }>(res)
}

export async function apiGitFetch(repo: string, ctx: RequestContext = {}): Promise<{ output: string }> {
  const res = await sidecarFetch(
    '/api/git-fetch',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repo,
        conversationId: getConversationId(ctx.conversationId),
        workspaceRoot: ctx.workspaceRoot,
      }),
    },
    50000
  )
  return parseJsonResponse<{ output: string }>(res)
}

export async function apiGitSync(repo: string, ctx: RequestContext = {}): Promise<{ output: string }> {
  const res = await sidecarFetch(
    '/api/git-sync',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repo,
        conversationId: getConversationId(ctx.conversationId),
        workspaceRoot: ctx.workspaceRoot,
      }),
    },
    60000
  )
  return parseJsonResponse<{ output: string }>(res)
}

export async function apiGitCheckout(
  repo: string,
  branch: string,
  createNew = false,
  ctx: RequestContext = {}
): Promise<{ output: string }> {
  const res = await sidecarFetch('/api/git-checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      repo,
      branch,
      createNew,
      conversationId: getConversationId(ctx.conversationId),
      workspaceRoot: ctx.workspaceRoot,
    }),
  })
  return parseJsonResponse<{ output: string }>(res)
}

export async function apiGitUndoLastCommit(
  repo: string,
  ctx: RequestContext = {}
): Promise<{ output: string }> {
  const res = await sidecarFetch('/api/git-undo-commit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      repo,
      conversationId: getConversationId(ctx.conversationId),
      workspaceRoot: ctx.workspaceRoot,
    }),
  })
  return parseJsonResponse<{ output: string }>(res)
}

export async function apiGitStashPush(
  repo: string,
  message?: string,
  includeUntracked = true,
  ctx: RequestContext = {}
): Promise<{ output: string; message: string }> {
  const res = await sidecarFetch('/api/git-stash-push', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      repo,
      message,
      includeUntracked,
      conversationId: getConversationId(ctx.conversationId),
      workspaceRoot: ctx.workspaceRoot,
    }),
  })
  return parseJsonResponse<{ output: string; message: string }>(res)
}

export async function apiGitStashPop(
  repo: string,
  ref?: string,
  ctx: RequestContext = {}
): Promise<{ output: string }> {
  const res = await sidecarFetch('/api/git-stash-pop', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      repo,
      ref,
      conversationId: getConversationId(ctx.conversationId),
      workspaceRoot: ctx.workspaceRoot,
    }),
  })
  return parseJsonResponse<{ output: string }>(res)
}

export async function apiGitStashApply(
  repo: string,
  ref?: string,
  ctx: RequestContext = {}
): Promise<{ output: string }> {
  const res = await sidecarFetch('/api/git-stash-apply', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      repo,
      ref,
      conversationId: getConversationId(ctx.conversationId),
      workspaceRoot: ctx.workspaceRoot,
    }),
  })
  return parseJsonResponse<{ output: string }>(res)
}

export async function apiGitStashDrop(
  repo: string,
  ref: string,
  ctx: RequestContext = {}
): Promise<{ output: string }> {
  const res = await sidecarFetch('/api/git-stash-drop', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      repo,
      ref,
      conversationId: getConversationId(ctx.conversationId),
      workspaceRoot: ctx.workspaceRoot,
    }),
  })
  return parseJsonResponse<{ output: string }>(res)
}

export async function apiGitGenerateMessage(
  repo: string,
  ctx: RequestContext = {}
): Promise<{ message: string; source: 'antigravity' | 'heuristic' }> {
  const res = await sidecarFetch(
    '/api/git-generate-message',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repo,
        conversationId: getConversationId(ctx.conversationId),
        workspaceRoot: ctx.workspaceRoot,
      }),
    },
    35000
  )
  return parseJsonResponse<{ message: string; source: 'antigravity' | 'heuristic' }>(res)
}

export async function fetchGitAiSession(
  repo: string,
  ctx: RequestContext = {}
): Promise<AiSessionChangesResult> {
  const url = buildUrl('/api/git-ai-session', {
    repo,
    conversationId: getConversationId(ctx.conversationId),
    workspaceRoot: ctx.workspaceRoot,
  })
  const res = await sidecarFetch(url)
  const data = await parseJsonResponse<{ session: AiSessionChangesResult }>(res)
  return data.session
}

export async function fetchGitGraph(
  repo: string,
  options: { branch?: string; refs?: string[]; limit?: number; skip?: number } = {},
  ctx: RequestContext = {}
): Promise<{ commits: GitGraphCommit[]; hasMore: boolean }> {
  const url = buildUrl('/api/git-graph', {
    repo,
    branch: options.branch,
    refs: options.refs && options.refs.length > 0 ? options.refs.join(',') : undefined,
    limit: options.limit,
    skip: options.skip,
    conversationId: getConversationId(ctx.conversationId),
    workspaceRoot: ctx.workspaceRoot,
  })
  const res = await sidecarFetch(url)
  return parseJsonResponse<{ commits: GitGraphCommit[]; hasMore: boolean }>(res)
}

export async function fetchGitCommitDetail(
  repo: string,
  hash: string,
  ctx: RequestContext = {}
): Promise<GitCommitDetail> {
  const url = buildUrl('/api/git-commit-detail', {
    repo,
    hash,
    conversationId: getConversationId(ctx.conversationId),
    workspaceRoot: ctx.workspaceRoot,
  })
  const res = await sidecarFetch(url)
  const data = await parseJsonResponse<{ detail: GitCommitDetail }>(res)
  return data.detail
}

export async function fetchGitCommitFileDiff(
  repo: string,
  hash: string,
  filePath: string,
  ctx: RequestContext = {}
): Promise<string> {
  const url = buildUrl('/api/git-commit-file-diff', {
    repo,
    hash,
    path: filePath,
    conversationId: getConversationId(ctx.conversationId),
    workspaceRoot: ctx.workspaceRoot,
  })
  const res = await sidecarFetch(url)
  const data = await parseJsonResponse<{ diff: string }>(res)
  return data.diff
}

export async function fetchSearchResults(
  root: string,
  query: string,
  includeHidden: boolean,
  ctx: RequestContext = {},
  respectGitignore = false
): Promise<SearchResult> {
  const url = buildUrl('/api/search', {
    root,
    query,
    mode: 'name',
    includeHidden,
    respectGitignore,
    maxResults: 200,
    conversationId: getConversationId(ctx.conversationId),
    workspaceRoot: ctx.workspaceRoot,
  })
  const res = await sidecarFetch(url)
  const data = await parseJsonResponse<{ result: SearchResult }>(res)
  return data.result
}

export async function fetchContentSearchResults(
  root: string,
  query: string,
  options: {
    includeHidden: boolean
    caseSensitive: boolean
    respectGitignore: boolean
    fileGlob?: string
    excludeGlob?: string
    regex?: boolean
    wholeWord?: boolean
    maxResults?: number
  },
  ctx: RequestContext = {}
): Promise<ContentSearchResult> {
  const url = buildUrl('/api/search', {
    root,
    query,
    mode: 'content',
    includeHidden: options.includeHidden,
    caseSensitive: options.caseSensitive,
    respectGitignore: options.respectGitignore,
    fileGlob: options.fileGlob?.trim() || undefined,
    excludeGlob: options.excludeGlob?.trim() || undefined,
    regex: options.regex || undefined,
    wholeWord: options.wholeWord || undefined,
    maxResults: options.maxResults ?? 200,
    conversationId: getConversationId(ctx.conversationId),
    workspaceRoot: ctx.workspaceRoot,
  })
  const res = await sidecarFetch(url, {}, 15_000)
  const data = await parseJsonResponse<{ result: ContentSearchResult }>(res)
  return data.result
}

export async function apiReplaceInFiles(
  root: string,
  query: string,
  replacement: string,
  options: {
    filePaths?: string[]
    includeHidden?: boolean
    caseSensitive?: boolean
    respectGitignore?: boolean
    fileGlob?: string
    excludeGlob?: string
    regex?: boolean
    wholeWord?: boolean
  } = {},
  ctx: RequestContext = {}
): Promise<ReplaceInFilesResult> {
  const res = await sidecarFetch(
    '/api/search-replace',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        root,
        query,
        replacement,
        ...options,
        conversationId: getConversationId(ctx.conversationId),
        workspaceRoot: ctx.workspaceRoot,
      }),
    },
    30_000
  )
  const data = await parseJsonResponse<{ result: ReplaceInFilesResult }>(res)
  return data.result
}

export async function fetchWorkspaceTasks(
  root: string,
  ctx: RequestContext = {}
): Promise<{ tasks: WorkspaceTask[]; folders: WorkspaceFolderOption[]; runs: TaskRunSnapshot[] }> {
  const url = buildUrl('/api/tasks', {
    root,
    conversationId: getConversationId(ctx.conversationId),
    workspaceRoot: ctx.workspaceRoot,
  })
  const res = await sidecarFetch(url)
  return parseJsonResponse<{ tasks: WorkspaceTask[]; folders: WorkspaceFolderOption[]; runs: TaskRunSnapshot[] }>(res)
}

export async function apiStartTaskRun(
  cwd: string,
  command: string,
  options: { label?: string; source?: TaskSource } = {},
  ctx: RequestContext = {}
): Promise<TaskRunSnapshot> {
  const res = await sidecarFetch('/api/tasks/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      cwd,
      command,
      label: options.label,
      source: options.source,
      conversationId: getConversationId(ctx.conversationId),
      workspaceRoot: ctx.workspaceRoot,
    }),
  })
  const data = await parseJsonResponse<{ run: TaskRunSnapshot }>(res)
  return data.run
}

export async function fetchTaskRun(runId: string): Promise<TaskRunSnapshot> {
  const url = buildUrl('/api/tasks/run', { runId })
  const res = await sidecarFetch(url)
  const data = await parseJsonResponse<{ run: TaskRunSnapshot }>(res)
  return data.run
}

export async function apiStopTaskRun(runId: string): Promise<TaskRunSnapshot> {
  const res = await sidecarFetch('/api/tasks/stop', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ runId }),
  })
  const data = await parseJsonResponse<{ run: TaskRunSnapshot }>(res)
  return data.run
}

export async function apiClearFinishedTaskRuns(): Promise<{ cleared: number; runs: TaskRunSnapshot[] }> {
  const res = await sidecarFetch('/api/tasks/clear', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })
  return parseJsonResponse<{ cleared: number; runs: TaskRunSnapshot[] }>(res)
}

export async function apiExecuteHttpRequest(payload: {
  method: string
  url: string
  headers?: Array<{ key: string; value: string; enabled?: boolean }>
  body?: string
  timeoutMs?: number
}): Promise<ApiProxyResponse> {
  const res = await sidecarFetch(
    '/api/http-request',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    65_000
  )
  const data = await parseJsonResponse<{ response: ApiProxyResponse }>(res)
  return data.response
}

export async function fetchSavedApiRequests(): Promise<SavedApiRequest[]> {
  const res = await sidecarFetch('/api/http-collections')
  const data = await parseJsonResponse<{ items: SavedApiRequest[] }>(res)
  return data.items
}

export async function apiSaveApiRequests(items: SavedApiRequest[]): Promise<SavedApiRequest[]> {
  const res = await sidecarFetch('/api/http-collections', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items }),
  })
  const data = await parseJsonResponse<{ items: SavedApiRequest[] }>(res)
  return data.items
}

export async function fetchEnvAndDbFiles(
  root: string,
  ctx: RequestContext = {}
): Promise<{ envFiles: EnvFileInfo[]; dbFiles: SqliteFileInfo[] }> {
  const url = buildUrl('/api/env-db', {
    root,
    conversationId: getConversationId(ctx.conversationId),
    workspaceRoot: ctx.workspaceRoot,
  })
  const res = await sidecarFetch(url)
  return parseJsonResponse<{ envFiles: EnvFileInfo[]; dbFiles: SqliteFileInfo[] }>(res)
}

export async function apiQuerySqlite(
  path: string,
  sql: string,
  ctx: RequestContext = {}
): Promise<SqliteQueryResult> {
  const res = await sidecarFetch('/api/sqlite-query', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      path,
      sql,
      conversationId: getConversationId(ctx.conversationId),
      workspaceRoot: ctx.workspaceRoot,
    }),
  })
  const data = await parseJsonResponse<{ result: SqliteQueryResult }>(res)
  return data.result
}

export async function fetchWorkspaceTodos(
  root: string,
  ctx: RequestContext = {}
): Promise<{ items: TodoItem[]; filesScanned: number; truncated: boolean }> {
  const url = buildUrl('/api/todos', {
    root,
    conversationId: getConversationId(ctx.conversationId),
    workspaceRoot: ctx.workspaceRoot,
  })
  const res = await sidecarFetch(url, {}, 20_000)
  return parseJsonResponse<{ items: TodoItem[]; filesScanned: number; truncated: boolean }>(res)
}

export async function fetchWorkspaceNotes(
  root: string,
  ctx: RequestContext = {}
): Promise<WorkspaceNotesData> {
  const url = buildUrl('/api/notes', {
    root,
    conversationId: getConversationId(ctx.conversationId),
    workspaceRoot: ctx.workspaceRoot,
  })
  const res = await sidecarFetch(url)
  return parseJsonResponse<WorkspaceNotesData>(res)
}

export async function apiSaveWorkspaceNotes(
  root: string,
  payload: { note?: string; snippets?: PromptSnippet[] },
  ctx: RequestContext = {}
): Promise<WorkspaceNotesData> {
  const res = await sidecarFetch('/api/notes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      root,
      ...payload,
      conversationId: getConversationId(ctx.conversationId),
      workspaceRoot: ctx.workspaceRoot,
    }),
  })
  return parseJsonResponse<WorkspaceNotesData>(res)
}

export async function fetchReadFile(filePath: string, ctx: RequestContext = {}): Promise<ReadFileResult> {
  const url = buildUrl('/api/read-file', {
    path: filePath,
    conversationId: getConversationId(ctx.conversationId),
    workspaceRoot: ctx.workspaceRoot,
  })
  const res = await sidecarFetch(url)
  return parseJsonResponse<ReadFileResult>(res)
}

export async function apiWriteFile(
  filePath: string,
  content: string,
  options: { expectedMtimeMs?: number; force?: boolean } = {},
  ctx: RequestContext = {}
): Promise<WriteFileResult> {
  const res = await sidecarFetch('/api/write-file', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      path: filePath,
      content,
      expectedMtimeMs: options.expectedMtimeMs,
      force: options.force,
      conversationId: getConversationId(ctx.conversationId),
      workspaceRoot: ctx.workspaceRoot,
    }),
  })
  return parseJsonResponse<WriteFileResult>(res)
}

export async function apiCreateFile(dir: string, name: string, ctx: RequestContext = {}): Promise<{ path: string }> {
  const res = await sidecarFetch('/api/new-file', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      dir,
      name,
      conversationId: getConversationId(ctx.conversationId),
      workspaceRoot: ctx.workspaceRoot || undefined,
    }),
  })
  return parseJsonResponse<{ path: string }>(res)
}

export async function apiCreateFolder(dir: string, name: string, ctx: RequestContext = {}): Promise<{ path: string }> {
  const res = await sidecarFetch('/api/mkdir', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      dir,
      name,
      conversationId: getConversationId(ctx.conversationId),
      workspaceRoot: ctx.workspaceRoot || undefined,
    }),
  })
  return parseJsonResponse<{ path: string }>(res)
}

export async function apiRenameEntry(
  target: string,
  newName: string,
  ctx: RequestContext = {}
): Promise<{ oldPath: string; newPath: string }> {
  const res = await sidecarFetch('/api/rename', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      target,
      newName,
      conversationId: getConversationId(ctx.conversationId),
      workspaceRoot: ctx.workspaceRoot || undefined,
    }),
  })
  return parseJsonResponse<{ oldPath: string; newPath: string }>(res)
}

export async function apiDuplicateEntry(
  target: string,
  ctx: RequestContext = {}
): Promise<{ sourcePath: string; destPath: string }> {
  const res = await sidecarFetch('/api/duplicate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      target,
      conversationId: getConversationId(ctx.conversationId),
      workspaceRoot: ctx.workspaceRoot || undefined,
    }),
  })
  return parseJsonResponse<{ sourcePath: string; destPath: string }>(res)
}

export async function apiCopyEntries(
  sources: string[],
  destDir: string,
  ctx: RequestContext = {}
): Promise<{ results: Array<{ sourcePath: string; destPath: string }> }> {
  const res = await sidecarFetch('/api/copy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sources,
      destDir,
      conversationId: getConversationId(ctx.conversationId),
      workspaceRoot: ctx.workspaceRoot || undefined,
    }),
  })
  return parseJsonResponse<{ results: Array<{ sourcePath: string; destPath: string }> }>(res)
}

export async function apiMoveEntries(
  sources: string[],
  destDir: string,
  ctx: RequestContext = {}
): Promise<{ results: Array<{ sourcePath: string; destPath: string }> }> {
  const res = await sidecarFetch('/api/move', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sources,
      destDir,
      conversationId: getConversationId(ctx.conversationId),
      workspaceRoot: ctx.workspaceRoot || undefined,
    }),
  })
  return parseJsonResponse<{ results: Array<{ sourcePath: string; destPath: string }> }>(res)
}

export async function apiDeleteEntry(target: string, ctx: RequestContext = {}): Promise<{ trashed: boolean }> {
  const res = await sidecarFetch('/api/delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      target,
      conversationId: getConversationId(ctx.conversationId),
      workspaceRoot: ctx.workspaceRoot || undefined,
    }),
  })
  const data = await parseJsonResponse<{ trashed?: boolean }>(res)
  return { trashed: Boolean(data.trashed) }
}

export async function apiRestoreEntry(
  target: string,
  prefer: 'trash' | 'git' = 'trash',
  ctx: RequestContext = {}
): Promise<{ restored: string; source: 'trash' | 'git' }> {
  const res = await sidecarFetch('/api/restore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      target,
      prefer,
      conversationId: getConversationId(ctx.conversationId),
      workspaceRoot: ctx.workspaceRoot || undefined,
    }),
  })
  return parseJsonResponse<{ restored: string; source: 'trash' | 'git' }>(res)
}

export async function apiRevealEntry(target: string, ctx: RequestContext = {}): Promise<void> {
  const res = await sidecarFetch('/api/reveal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      target,
      conversationId: getConversationId(ctx.conversationId),
      workspaceRoot: ctx.workspaceRoot || undefined,
    }),
  })
  await parseJsonResponse(res)
}

export async function apiStartNativeDrag(
  paths: string[],
  label: string | undefined,
  ctx: RequestContext = {},
  signal?: AbortSignal
): Promise<NativeDragResult> {
  const res = await sidecarFetch(
    '/api/native-drag',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        paths,
        ...(label ? { label } : {}),
        conversationId: getConversationId(ctx.conversationId),
        workspaceRoot: ctx.workspaceRoot || undefined,
      }),
    },
    125_000
  )
  const data = await parseJsonResponse<{ drag?: NativeDragResult }>(res)
  return data.drag ?? { ok: false, reason: 'missing-drag-result' }
}

export async function apiCancelNativeDrag(): Promise<void> {
  try {
    await sidecarFetch(
      '/api/native-drag/cancel',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      },
      2000
    )
  } catch {
    // Ignore cancellation failures on teardown
  }
}

export async function apiUploadFile(
  dir: string,
  relativePath: string,
  file: File,
  ctx: RequestContext = {}
): Promise<{ path: string; size: number }> {
  const url = buildUrl('/api/upload', {
    dir,
    relativePath,
    conversationId: getConversationId(ctx.conversationId),
    workspaceRoot: ctx.workspaceRoot,
  })
  const token = getSearchToken()
  const headers: Record<string, string> = {
    'Content-Type': 'application/octet-stream',
    'X-Upload-Relative-Path': encodeURIComponent(relativePath),
  }
  if (token) {
    headers['X-Sidecar-Token'] = token
  }
  const buf = await file.arrayBuffer()
  // Use native fetch instead of window.sidecar.fetch so binary Content-Type is not overwritten with application/json
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: buf,
  })
  return parseJsonResponse<{ path: string; size: number }>(res)
}

export interface LiveChangesResult {
  seq: number
  changed: boolean
  watching: boolean
}

export function buildLiveWsUrl(dir: string, ctx: RequestContext = {}): string {
  const pathWithQuery = buildUrl('/ws', {
    dir,
    conversationId: getConversationId(ctx.conversationId),
    workspaceRoot: ctx.workspaceRoot,
  })
  if (typeof window === 'undefined') return pathWithQuery
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${window.location.host}${pathWithQuery}`
}

export async function fetchLiveChanges(
  dir: string,
  sinceSeq: number | undefined,
  ctx: RequestContext = {},
  signal?: AbortSignal
): Promise<LiveChangesResult> {
  const url = buildUrl('/api/changes', {
    dir,
    since: sinceSeq,
    conversationId: getConversationId(ctx.conversationId),
    workspaceRoot: ctx.workspaceRoot,
  })
  const res = await sidecarFetch(url, { signal }, 5000)
  return parseJsonResponse<LiveChangesResult>(res)
}
