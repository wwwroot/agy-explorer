import { execFile } from 'node:child_process'
import { timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import {
  copyEntries,
  createDirectory,
  createNewFile,
  duplicateEntry,
  moveEntries,
  readFileText,
  removeEntry,
  renameEntry,
  restoreEntryFromTrash,
  writeFileText,
  writeUploadBuffer,
} from './fs-operations.ts'
import { replaceInFiles, searchContent, searchDirectory } from './fs-search.ts'
import { listDirectory, listDirectoryBatch } from './fs-tree.ts'
import { createFsWatcherServer } from './fs-watch.ts'
import { getGitDiff, getGitHeadBaseline, getGitStatus, invalidateGitStatusCache, restoreGitEntry } from './git-status.ts'
import {
  generateCommitMessage,
  getAiSessionModifiedFiles,
  getAllGitScmStates,
  getGitCommitDetail,
  getGitCommitFileDiff,
  getGitCommitGraph,
  getGitRefs,
  getGitScmState,
  gitCheckoutBranch,
  gitCommit,
  gitDiscardFile,
  gitFetch,
  gitPull,
  gitPush,
  gitStageFiles,
  gitStashApply,
  gitStashDrop,
  gitStashPop,
  gitStashPush,
  gitSync,
  gitUndoLastCommit,
  gitUnstageFiles,
} from './git-scm.ts'
import { nativeDrag } from './native-drag.ts'
import { executeHttpRequest, loadSavedApiRequests, saveApiRequests, type SavedApiRequest } from './api-client.ts'
import { revealEntry } from './reveal.ts'
import {
  clearFinishedTaskRuns,
  discoverWorkspaceTasks,
  getTaskRun,
  killAllRunningTasks,
  listTaskRuns,
  startTaskRun,
  stopTaskRun,
  type TaskSource,
} from './tasks.ts'
import {
  discoverEnvAndDbFiles,
  loadWorkspaceNotes,
  querySqliteReadOnly,
  saveWorkspaceNotes,
  scanWorkspaceTodos,
  type PromptSnippet,
} from './workspace-tools.ts'
import { ExplorerError, readBodyBuffer, readJsonBody, writeError, writeJson, writeOk } from './wire.ts'
import { resolveAuthorizedTarget, resolveWorkspaceRoots } from './workspace.ts'
import { createWsLiveServer, rejectWsUpgrade } from './ws-live.ts'

const execFileAsync = promisify(execFile)

const BIND_HOST = '127.0.0.1'
const PORT = (() => {
  const raw = process.env.ANTIGRAVITY_SIDECAR_WEB_PORT?.trim()
  if (!raw) return 0
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0
})()
const UI_TOKEN = process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN?.trim() || ''

const DIST_DIR = dirname(fileURLToPath(import.meta.url))
const SIDECAR_DIR = dirname(DIST_DIR)
const PLUGIN_DIR = dirname(dirname(SIDECAR_DIR))

function tokensMatch(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf-8')
  const bb = Buffer.from(b, 'utf-8')
  if (ba.length !== bb.length) return false
  return timingSafeEqual(ba, bb)
}

function validateRequestToken(req: IncomingMessage, url: URL): boolean {
  if (!UI_TOKEN) return true
  const headerToken = req.headers['x-sidecar-token']
  const candidate = Array.isArray(headerToken) ? headerToken[0] : headerToken
  if (typeof candidate === 'string' && tokensMatch(candidate.trim(), UI_TOKEN)) {
    return true
  }
  const queryToken = url.searchParams.get('token')?.trim()
  if (queryToken && tokensMatch(queryToken, UI_TOKEN)) {
    return true
  }
  return false
}

function resolvePreloadScript(): string {
  const candidates = [
    process.env.ANTIGRAVITY_APP_DATA_DIR
      ? join(process.env.ANTIGRAVITY_APP_DATA_DIR, 'lib', 'node_modules', 'sidecar_sdk', 'preload.js')
      : '',
    join(homedir(), '.gemini', 'antigravity', 'lib', 'node_modules', 'sidecar_sdk', 'preload.js'),
  ].filter(Boolean)

  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) {
        return readFileSync(candidate, 'utf-8')
      }
    } catch {}
  }

  return `(() => {
  if (window.sidecar) return;
  const params = new URLSearchParams(window.location.search);
  const token = params.get('token') || '';
  const convId = params.get('conversationId') || '';
  window.sidecar = {
    conversationId: convId || null,
    fetch(url, options = {}) {
      const headers = new Headers(options.headers || {});
      if (token) headers.set('X-Sidecar-Token', token);
      return fetch(url, { ...options, headers });
    },
    async getWorkspaceUris() { return []; },
    onWorkspaceChange() { return () => {}; },
    agent: {
      async sendMessage() { throw new Error('Antigravity host bridge unavailable in standalone mode'); },
      async newConversation() { throw new Error('Antigravity host bridge unavailable in standalone mode'); },
      async getConversationMetadata() { return {}; }
    },
    ui: {
      toggleAuxPane() { return false; },
      addArtifactComment() { return false; }
    }
  };
})();\n`
}

const PRELOAD_JS = resolvePreloadScript()

function renderIndexHtml(url: URL): string {
  const indexPath = join(SIDECAR_DIR, 'index.html')
  let html = readFileSync(indexPath, 'utf-8')
  const qs = new URLSearchParams()
  const reqToken = url.searchParams.get('token')?.trim() || UI_TOKEN
  const convId = url.searchParams.get('conversationId')?.trim() || process.env.ANTIGRAVITY_CONVERSATION_ID?.trim() || ''
  if (reqToken) qs.set('token', reqToken)
  if (convId) qs.set('conversationId', convId)
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  html = html
    .replace('href="/styles.css"', `href="/styles.css${suffix}"`)
    .replace('src="/preload.js"', `src="/preload.js${suffix}"`)
    .replace('src="/main.js"', `src="/main.js${suffix}"`)
  return html
}

async function execAgentApi(args: string[], options: { projectId?: string } = {}): Promise<unknown> {
  const exe = process.env.ANTIGRAVITY_AGENTAPI_EXE?.trim()
  if (!exe && !process.env.ANTIGRAVITY_LS_ADDRESS) {
    throw new ExplorerError('unavailable', 'agentapi is not configured in this environment', 503)
  }
  const file = exe || 'agentapi'
  const base = basename(file).toLowerCase()
  const execArgs = exe && !base.startsWith('agentapi') ? ['agentapi', ...args] : args
  const env = { ...process.env }
  if (options.projectId) {
    env.ANTIGRAVITY_PROJECT_ID = options.projectId
  }
  const { stdout } = await execFileAsync(file, execArgs, {
    encoding: 'utf-8',
    timeout: 15000,
    maxBuffer: 4 * 1024 * 1024,
    env,
    windowsHide: true,
  })
  return stdout.trim() ? JSON.parse(stdout) : {}
}

function sendAsset(res: ServerResponse, filePath: string, contentType: string): void {
  if (!existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Not found')
    return
  }
  const buf = readFileSync(filePath)
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': buf.length,
    'Cache-Control': 'no-cache',
  })
  res.end(buf)
}

function getOptionsFilePath(): string {
  const baseDir =
    process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR?.trim() ||
    join(homedir(), '.gemini', 'antigravity', 'sidecar_data', 'agy-explorer', 'explorer', 'data')
  return join(baseDir, 'options.json')
}

function readPersistedOptions(): Record<string, unknown> | null {
  try {
    const file = getOptionsFilePath()
    if (!existsSync(file)) return null
    const raw = readFileSync(file, 'utf-8')
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function writePersistedOptions(data: Record<string, unknown>): void {
  const file = getOptionsFilePath()
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(data, null, 2), 'utf-8')
}

function pickCtx(url: URL, body?: { conversationId?: string; workspaceRoot?: string }) {
  return {
    conversationId: body?.conversationId ?? url.searchParams.get('conversationId') ?? undefined,
    workspaceRoot: body?.workspaceRoot ?? url.searchParams.get('workspaceRoot') ?? undefined,
  }
}

const watcherServer = createFsWatcherServer()
const wsLiveServer = createWsLiveServer(watcherServer)

const server = createServer(async (req, res) => {
  const method = (req.method || 'GET').toUpperCase()
  const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`)
  const pathname = url.pathname
  const startedAt = Date.now()

  res.on('finish', () => {
    const elapsed = Date.now() - startedAt
    if (
      res.statusCode >= 400 ||
      pathname === '/' ||
      pathname === '/index.html' ||
      pathname === '/api/workspace' ||
      elapsed >= 500
    ) {
      console.log(`[agy-explorer] ${method} ${pathname} -> ${res.statusCode} (${elapsed}ms)`)
    }
  })

  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Sidecar-Token, X-Upload-Relative-Path')
  res.setHeader('Access-Control-Expose-Headers', 'Content-Type')

  if (method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return
  }

  try {
    const isReadMethod = method === 'GET' || method === 'HEAD'

    if (isReadMethod && pathname === '/healthz') {
      writeOk(res)
      return
    }

    if (isReadMethod && (pathname === '/' || pathname === '/index.html')) {
      const html = renderIndexHtml(url)
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': Buffer.byteLength(html),
        'Cache-Control': 'no-store',
      })
      res.end(method === 'HEAD' ? undefined : html)
      return
    }

    if (isReadMethod && pathname === '/preload.js') {
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Content-Length': Buffer.byteLength(PRELOAD_JS),
        'Cache-Control': 'no-store',
      })
      res.end(method === 'HEAD' ? undefined : PRELOAD_JS)
      return
    }

    if (isReadMethod && pathname === '/main.js') {
      sendAsset(res, join(DIST_DIR, 'main.js'), 'application/javascript; charset=utf-8')
      return
    }

    if (isReadMethod && pathname === '/styles.css') {
      sendAsset(res, join(DIST_DIR, 'styles.css'), 'text/css; charset=utf-8')
      return
    }

    if (isReadMethod && pathname === '/assets/logo.svg') {
      sendAsset(res, join(PLUGIN_DIR, 'assets', 'logo.svg'), 'image/svg+xml; charset=utf-8')
      return
    }

    const isProtectedRoute = pathname.startsWith('/api/') || pathname.startsWith('/_sidecar/')
    if (isProtectedRoute && !validateRequestToken(req, url)) {
      throw new ExplorerError('unauthorized', 'invalid or missing sidecar token', 401)
    }

    if (pathname === '/_sidecar/send-message' && method === 'POST') {
      const data = await readJsonBody<{ conversationId: string; message: string; title?: string; projectId?: string }>(req)
      const args = ['send-message']
      if (data.title) args.push('--title', data.title)
      args.push(data.conversationId, data.message)
      const result = await execAgentApi(args, { projectId: data.projectId })
      writeJson(res, result)
      return
    }

    if (pathname === '/_sidecar/new-conversation' && method === 'POST') {
      const data = await readJsonBody<{ message: string; model?: string; projectId?: string }>(req)
      const result = await execAgentApi(
        ['new-conversation', '--model', data.model || 'flash', data.message],
        { projectId: data.projectId }
      )
      writeJson(res, result)
      return
    }

    if (pathname === '/_sidecar/get-conversation-metadata' && (method === 'POST' || method === 'GET')) {
      const data =
        method === 'POST'
          ? await readJsonBody<{ conversationId?: string }>(req)
          : { conversationId: url.searchParams.get('conversationId') || undefined }
      const convId = data.conversationId || process.env.ANTIGRAVITY_CONVERSATION_ID || ''
      const result = await execAgentApi(['get-conversation-metadata', convId])
      writeJson(res, result)
      return
    }

    if (pathname === '/api/options' && method === 'GET') {
      const options = readPersistedOptions()
      writeOk(res, { options })
      return
    }

    if (pathname === '/api/options' && method === 'POST') {
      const body = await readJsonBody<{ options?: Record<string, unknown> }>(req)
      if (!body.options || typeof body.options !== 'object') {
        throw new ExplorerError('bad-request', 'missing options object', 400)
      }
      writePersistedOptions(body.options)
      writeOk(res, { saved: true })
      return
    }

    if (pathname === '/api/workspace' && method === 'GET') {
      const ctx = pickCtx(url)
      const extraRoots = url.searchParams.getAll('workspaceRoots').filter((s) => s.trim().length > 0)
      const roots = await resolveWorkspaceRoots(ctx.conversationId, ctx.workspaceRoot, extraRoots)
      const norm = (s: string) => s.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
      const matched = ctx.workspaceRoot
        ? roots.find((r) => norm(r) === norm(ctx.workspaceRoot!))
        : undefined
      const activeRoot = matched || roots[0] || ''
      const nativeDragAvailable = nativeDrag.isAvailable()
      if (nativeDragAvailable) {
        void nativeDrag.warmup()
      }
      writeOk(res, {
        roots,
        activeRoot,
        defaultRoot: roots[0] || '',
        capabilities: {
          nativeDrag: nativeDragAvailable,
        },
      })
      return
    }

    if (pathname === '/api/changes' && method === 'GET') {
      const ctx = pickCtx(url)
      const dirParam = url.searchParams.get('dir') || ctx.workspaceRoot
      const sinceRaw = url.searchParams.get('since')
      const sinceSeq = sinceRaw !== null ? Number.parseInt(sinceRaw, 10) : undefined
      const { target } = await resolveAuthorizedTarget(dirParam, ctx)
      const result = watcherServer.pollChanges(
        target,
        typeof sinceSeq === 'number' && Number.isFinite(sinceSeq) ? sinceSeq : undefined
      )
      writeOk(res, result)
      return
    }

    if (pathname === '/api/events' && method === 'GET') {
      // Deprecated SSE endpoint: return 410 immediately so cached clients do not occupy
      // Chromium's 6-connection HTTP/1.1 pool and switch to WebSocket `/ws` or short polling.
      res.writeHead(410, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify({ ok: false, error: 'gone', message: 'Use WebSocket /ws or /api/changes' }))
      return
    }

    if (pathname === '/api/tree' && method === 'GET') {
      const ctx = pickCtx(url)
      const dirParam = url.searchParams.get('dir') || ctx.workspaceRoot
      const maxEntriesRaw = url.searchParams.get('maxEntries')
      const maxEntries = maxEntriesRaw ? Number.parseInt(maxEntriesRaw, 10) : 2000
      const { target } = await resolveAuthorizedTarget(dirParam, ctx)
      const listing = await listDirectory(target, Number.isFinite(maxEntries) && maxEntries > 0 ? maxEntries : 2000)
      writeOk(res, { listing })
      return
    }

    if (pathname === '/api/batch-tree' && method === 'POST') {
      const body = await readJsonBody<{
        paths?: string[]
        maxEntriesPerDir?: number
        conversationId?: string
        workspaceRoot?: string
      }>(req)
      const ctx = pickCtx(url, body)
      const rawPaths = Array.isArray(body.paths) ? body.paths.filter((p) => typeof p === 'string' && p.trim()) : []
      let firstError: unknown = null
      const authorizedResults = await Promise.all(
        rawPaths.slice(0, 200).map(async (p) => {
          try {
            const { target } = await resolveAuthorizedTarget(p, ctx)
            return target
          } catch (err) {
            if (!firstError) firstError = err
            return null
          }
        })
      )
      const authorizedPaths = authorizedResults.filter((p): p is string => Boolean(p))
      if (rawPaths.length > 0 && authorizedPaths.length === 0 && firstError) {
        throw firstError
      }
      const maxPerDir =
        typeof body.maxEntriesPerDir === 'number' && Number.isFinite(body.maxEntriesPerDir)
          ? body.maxEntriesPerDir
          : 2000
      const listings = await listDirectoryBatch(authorizedPaths, maxPerDir)
      writeOk(res, { listings })
      return
    }

    if (pathname === '/api/git-status' && method === 'GET') {
      const ctx = pickCtx(url)
      const cwdParam = url.searchParams.get('cwd') || ctx.workspaceRoot
      const { target } = await resolveAuthorizedTarget(cwdParam, ctx)
      const git = await getGitStatus(target)
      writeOk(res, { git })
      return
    }

    if (pathname === '/api/git-diff' && method === 'GET') {
      const ctx = pickCtx(url)
      const rootParam = url.searchParams.get('root') || ctx.workspaceRoot
      const fileParam = url.searchParams.get('path')
      if (!fileParam) throw new ExplorerError('bad-request', 'missing path query parameter', 400)
      const { target: rootTarget } = await resolveAuthorizedTarget(rootParam, ctx)
      const { target: fileTarget } = await resolveAuthorizedTarget(fileParam, ctx)
      const diff = await getGitDiff(rootTarget, fileTarget)
      writeOk(res, { diff })
      return
    }

    if (pathname === '/api/git-head-baseline' && method === 'GET') {
      const ctx = pickCtx(url)
      const rootParam = url.searchParams.get('root') || ctx.workspaceRoot
      const fileParam = url.searchParams.get('path')
      if (!fileParam) throw new ExplorerError('bad-request', 'missing path query parameter', 400)
      const { target: rootTarget } = await resolveAuthorizedTarget(rootParam, ctx)
      const { target: fileTarget } = await resolveAuthorizedTarget(fileParam, ctx)
      const baseline = await getGitHeadBaseline(rootTarget, fileTarget)
      writeOk(res, { baseline })
      return
    }

    if (pathname === '/api/git-scm' && method === 'GET') {
      const ctx = pickCtx(url)
      const rootParam = url.searchParams.get('root') || ctx.workspaceRoot
      const repoParam = url.searchParams.get('repo') || undefined
      const { target: rootTarget } = await resolveAuthorizedTarget(rootParam, ctx)
      const scm = await getGitScmState(rootTarget, repoParam)
      writeOk(res, { scm })
      return
    }

    if (pathname === '/api/git-scm-all' && method === 'GET') {
      const ctx = pickCtx(url)
      const rootParam = url.searchParams.get('root') || ctx.workspaceRoot
      const { target: rootTarget } = await resolveAuthorizedTarget(rootParam, ctx)
      const repos = await getAllGitScmStates(rootTarget)
      writeOk(res, { repos })
      return
    }

    if (pathname === '/api/git-refs' && method === 'GET') {
      const ctx = pickCtx(url)
      const repoParam = url.searchParams.get('repo') || ctx.workspaceRoot
      const { target: repoTarget } = await resolveAuthorizedTarget(repoParam, ctx)
      const refs = await getGitRefs(repoTarget)
      writeOk(res, { refs })
      return
    }

    if (pathname === '/api/git-stage' && method === 'POST') {
      const body = await readJsonBody<{ repo: string; paths?: string[]; conversationId?: string; workspaceRoot?: string }>(req)
      const { target: repoTarget } = await resolveAuthorizedTarget(body.repo, pickCtx(url, body))
      await gitStageFiles(repoTarget, body.paths)
      writeOk(res, { staged: true })
      return
    }

    if (pathname === '/api/git-unstage' && method === 'POST') {
      const body = await readJsonBody<{ repo: string; paths?: string[]; conversationId?: string; workspaceRoot?: string }>(req)
      const { target: repoTarget } = await resolveAuthorizedTarget(body.repo, pickCtx(url, body))
      await gitUnstageFiles(repoTarget, body.paths)
      writeOk(res, { unstaged: true })
      return
    }

    if (pathname === '/api/git-discard' && method === 'POST') {
      const body = await readJsonBody<{ repo: string; path: string; untracked?: boolean; conversationId?: string; workspaceRoot?: string }>(req)
      if (!body.path) throw new ExplorerError('bad-request', 'missing path field', 400)
      const { target: repoTarget } = await resolveAuthorizedTarget(body.repo, pickCtx(url, body))
      await gitDiscardFile(repoTarget, body.path, Boolean(body.untracked))
      writeOk(res, { discarded: true })
      return
    }

    if (pathname === '/api/git-commit' && method === 'POST') {
      const body = await readJsonBody<{
        repo: string
        message: string
        amend?: boolean
        stageAllIfNone?: boolean
        conversationId?: string
        workspaceRoot?: string
      }>(req)
      const { target: repoTarget } = await resolveAuthorizedTarget(body.repo, pickCtx(url, body))
      const result = await gitCommit(repoTarget, body.message, {
        amend: body.amend,
        stageAllIfNone: body.stageAllIfNone,
      })
      writeOk(res, result)
      return
    }

    if (pathname === '/api/git-push' && method === 'POST') {
      const body = await readJsonBody<{ repo: string; conversationId?: string; workspaceRoot?: string }>(req)
      const { target: repoTarget } = await resolveAuthorizedTarget(body.repo, pickCtx(url, body))
      const result = await gitPush(repoTarget)
      writeOk(res, result)
      return
    }

    if (pathname === '/api/git-pull' && method === 'POST') {
      const body = await readJsonBody<{ repo: string; conversationId?: string; workspaceRoot?: string }>(req)
      const { target: repoTarget } = await resolveAuthorizedTarget(body.repo, pickCtx(url, body))
      const result = await gitPull(repoTarget)
      writeOk(res, result)
      return
    }

    if (pathname === '/api/git-fetch' && method === 'POST') {
      const body = await readJsonBody<{ repo: string; conversationId?: string; workspaceRoot?: string }>(req)
      const { target: repoTarget } = await resolveAuthorizedTarget(body.repo, pickCtx(url, body))
      const result = await gitFetch(repoTarget)
      writeOk(res, result)
      return
    }

    if (pathname === '/api/git-sync' && method === 'POST') {
      const body = await readJsonBody<{ repo: string; conversationId?: string; workspaceRoot?: string }>(req)
      const { target: repoTarget } = await resolveAuthorizedTarget(body.repo, pickCtx(url, body))
      const result = await gitSync(repoTarget)
      writeOk(res, result)
      return
    }

    if (pathname === '/api/git-checkout' && method === 'POST') {
      const body = await readJsonBody<{
        repo: string
        branch: string
        createNew?: boolean
        conversationId?: string
        workspaceRoot?: string
      }>(req)
      const { target: repoTarget } = await resolveAuthorizedTarget(body.repo, pickCtx(url, body))
      const result = await gitCheckoutBranch(repoTarget, body.branch, Boolean(body.createNew))
      writeOk(res, result)
      return
    }

    if (pathname === '/api/git-undo-commit' && method === 'POST') {
      const body = await readJsonBody<{ repo: string; conversationId?: string; workspaceRoot?: string }>(req)
      const { target: repoTarget } = await resolveAuthorizedTarget(body.repo, pickCtx(url, body))
      const result = await gitUndoLastCommit(repoTarget)
      writeOk(res, result)
      return
    }

    if (pathname === '/api/git-stash-push' && method === 'POST') {
      const body = await readJsonBody<{
        repo: string
        message?: string
        includeUntracked?: boolean
        conversationId?: string
        workspaceRoot?: string
      }>(req)
      const { target: repoTarget } = await resolveAuthorizedTarget(body.repo, pickCtx(url, body))
      const result = await gitStashPush(repoTarget, body.message, body.includeUntracked ?? true)
      writeOk(res, result)
      return
    }

    if (pathname === '/api/git-stash-pop' && method === 'POST') {
      const body = await readJsonBody<{ repo: string; ref?: string; conversationId?: string; workspaceRoot?: string }>(req)
      const { target: repoTarget } = await resolveAuthorizedTarget(body.repo, pickCtx(url, body))
      const result = await gitStashPop(repoTarget, body.ref)
      writeOk(res, result)
      return
    }

    if (pathname === '/api/git-stash-apply' && method === 'POST') {
      const body = await readJsonBody<{ repo: string; ref?: string; conversationId?: string; workspaceRoot?: string }>(req)
      const { target: repoTarget } = await resolveAuthorizedTarget(body.repo, pickCtx(url, body))
      const result = await gitStashApply(repoTarget, body.ref)
      writeOk(res, result)
      return
    }

    if (pathname === '/api/git-stash-drop' && method === 'POST') {
      const body = await readJsonBody<{ repo: string; ref: string; conversationId?: string; workspaceRoot?: string }>(req)
      if (!body.ref) throw new ExplorerError('bad-request', 'missing ref field', 400)
      const { target: repoTarget } = await resolveAuthorizedTarget(body.repo, pickCtx(url, body))
      const result = await gitStashDrop(repoTarget, body.ref)
      writeOk(res, result)
      return
    }

    if (pathname === '/api/git-generate-message' && method === 'POST') {
      const body = await readJsonBody<{ repo: string; conversationId?: string; workspaceRoot?: string }>(req)
      const { target: repoTarget } = await resolveAuthorizedTarget(body.repo, pickCtx(url, body))
      const result = await generateCommitMessage(repoTarget)
      writeOk(res, result)
      return
    }

    if (pathname === '/api/git-ai-session' && method === 'GET') {
      const ctx = pickCtx(url)
      const repoParam = url.searchParams.get('repo') || ctx.workspaceRoot
      const { target: repoTarget } = await resolveAuthorizedTarget(repoParam, ctx)
      const session = await getAiSessionModifiedFiles(ctx.conversationId, repoTarget)
      writeOk(res, { session })
      return
    }

    if (pathname === '/api/git-graph' && method === 'GET') {
      const ctx = pickCtx(url)
      const repoParam = url.searchParams.get('repo') || ctx.workspaceRoot
      const branch = url.searchParams.get('branch') || undefined
      const refsParam = url.searchParams.get('refs') || ''
      const refs = refsParam ? refsParam.split(',').map((s) => s.trim()).filter(Boolean) : undefined
      const limitRaw = url.searchParams.get('limit')
      const skipRaw = url.searchParams.get('skip')
      const limit = limitRaw ? Number.parseInt(limitRaw, 10) : 80
      const skip = skipRaw ? Number.parseInt(skipRaw, 10) : 0
      const { target: repoTarget } = await resolveAuthorizedTarget(repoParam, ctx)
      const graph = await getGitCommitGraph(repoTarget, {
        branch,
        refs,
        limit: Number.isFinite(limit) ? limit : 80,
        skip: Number.isFinite(skip) ? skip : 0,
      })
      writeOk(res, graph)
      return
    }

    if (pathname === '/api/git-commit-detail' && method === 'GET') {
      const ctx = pickCtx(url)
      const repoParam = url.searchParams.get('repo') || ctx.workspaceRoot
      const hash = url.searchParams.get('hash') || ''
      if (!hash) throw new ExplorerError('bad-request', 'missing hash query parameter', 400)
      const { target: repoTarget } = await resolveAuthorizedTarget(repoParam, ctx)
      const detail = await getGitCommitDetail(repoTarget, hash)
      writeOk(res, { detail })
      return
    }

    if (pathname === '/api/git-commit-file-diff' && method === 'GET') {
      const ctx = pickCtx(url)
      const repoParam = url.searchParams.get('repo') || ctx.workspaceRoot
      const hash = url.searchParams.get('hash') || ''
      const filePath = url.searchParams.get('path') || ''
      if (!hash || !filePath) throw new ExplorerError('bad-request', 'missing hash or path query parameter', 400)
      const { target: repoTarget } = await resolveAuthorizedTarget(repoParam, ctx)
      const diff = await getGitCommitFileDiff(repoTarget, hash, filePath)
      writeOk(res, { diff })
      return
    }

    if (pathname === '/api/search' && method === 'GET') {
      const ctx = pickCtx(url)
      const rootParam = url.searchParams.get('root') || ctx.workspaceRoot
      const query = url.searchParams.get('query') || ''
      const mode = url.searchParams.get('mode') === 'content' ? 'content' : 'name'
      const maxResultsRaw = url.searchParams.get('maxResults')
      const maxResults = maxResultsRaw ? Number.parseInt(maxResultsRaw, 10) : 200
      const limit = Number.isFinite(maxResults) && maxResults > 0 ? maxResults : 200
      const includeHidden = url.searchParams.get('includeHidden') === 'true' || url.searchParams.get('includeHidden') === '1'
      const caseSensitive = url.searchParams.get('caseSensitive') === 'true' || url.searchParams.get('caseSensitive') === '1'
      const respectGitignoreParam = url.searchParams.get('respectGitignore')
      const respectGitignore =
        respectGitignoreParam === null
          ? mode === 'content'
          : respectGitignoreParam === 'true' || respectGitignoreParam === '1'
      const fileGlob = url.searchParams.get('fileGlob') || undefined
      const excludeGlob = url.searchParams.get('excludeGlob') || undefined
      const regex = url.searchParams.get('regex') === 'true' || url.searchParams.get('regex') === '1'
      const wholeWord = url.searchParams.get('wholeWord') === 'true' || url.searchParams.get('wholeWord') === '1'
      const { target } = await resolveAuthorizedTarget(rootParam, ctx)

      if (mode === 'content') {
        const result = await searchContent(target, query, {
          maxResults: limit,
          includeHidden,
          caseSensitive,
          respectGitignore,
          fileGlob,
          excludeGlob,
          regex,
          wholeWord,
        })
        writeOk(res, { result })
        return
      }

      const result = await searchDirectory(target, query, limit, includeHidden, respectGitignore)
      writeOk(res, { result })
      return
    }

    if (pathname === '/api/search-replace' && method === 'POST') {
      const body = await readJsonBody<{
        root?: string
        query: string
        replacement: string
        filePaths?: string[]
        includeHidden?: boolean
        caseSensitive?: boolean
        respectGitignore?: boolean
        fileGlob?: string
        excludeGlob?: string
        regex?: boolean
        wholeWord?: boolean
        conversationId?: string
        workspaceRoot?: string
      }>(req)
      const ctx = pickCtx(url, body)
      const { target } = await resolveAuthorizedTarget(body.root || ctx.workspaceRoot, ctx)
      const result = await replaceInFiles(target, body.query, body.replacement ?? '', {
        filePaths: body.filePaths,
        includeHidden: body.includeHidden,
        caseSensitive: body.caseSensitive,
        respectGitignore: body.respectGitignore,
        fileGlob: body.fileGlob,
        excludeGlob: body.excludeGlob,
        regex: body.regex,
        wholeWord: body.wholeWord,
      })
      if (result.filesModified > 0) {
        invalidateGitStatusCache(target)
      }
      writeOk(res, { result })
      return
    }

    if (pathname === '/api/tasks' && method === 'GET') {
      const ctx = pickCtx(url)
      const rootParam = url.searchParams.get('root') || ctx.workspaceRoot
      const { target } = await resolveAuthorizedTarget(rootParam, ctx)
      const { tasks, folders } = await discoverWorkspaceTasks(target)
      writeOk(res, { tasks, folders, runs: listTaskRuns() })
      return
    }

    if (pathname === '/api/tasks/run' && method === 'POST') {
      const body = await readJsonBody<{
        cwd?: string
        command: string
        label?: string
        source?: TaskSource
        conversationId?: string
        workspaceRoot?: string
      }>(req)
      const ctx = pickCtx(url, body)
      const { target } = await resolveAuthorizedTarget(body.cwd || ctx.workspaceRoot, ctx)
      const run = startTaskRun({
        cwd: target,
        command: body.command,
        label: body.label,
        source: body.source,
      })
      writeOk(res, { run })
      return
    }

    if (pathname === '/api/tasks/run' && method === 'GET') {
      const runId = url.searchParams.get('runId') || ''
      if (!runId) throw new ExplorerError('bad-request', 'missing runId query parameter', 400)
      writeOk(res, { run: getTaskRun(runId) })
      return
    }

    if (pathname === '/api/tasks/stop' && method === 'POST') {
      const body = await readJsonBody<{ runId: string }>(req)
      if (!body.runId) throw new ExplorerError('bad-request', 'missing runId field', 400)
      writeOk(res, { run: stopTaskRun(body.runId) })
      return
    }

    if (pathname === '/api/tasks/clear' && method === 'POST') {
      const cleared = clearFinishedTaskRuns()
      writeOk(res, { cleared, runs: listTaskRuns() })
      return
    }

    if (pathname === '/api/http-request' && method === 'POST') {
      const body = await readJsonBody<{
        method: string
        url: string
        headers?: Array<{ key: string; value: string; enabled?: boolean }>
        body?: string
        timeoutMs?: number
      }>(req)
      const response = await executeHttpRequest(body)
      writeOk(res, { response })
      return
    }

    if (pathname === '/api/http-collections' && method === 'GET') {
      const items = await loadSavedApiRequests()
      writeOk(res, { items })
      return
    }

    if (pathname === '/api/http-collections' && method === 'POST') {
      const body = await readJsonBody<{ items: SavedApiRequest[] }>(req)
      const items = await saveApiRequests(Array.isArray(body.items) ? body.items : [])
      writeOk(res, { items })
      return
    }

    if (pathname === '/api/env-db' && method === 'GET') {
      const ctx = pickCtx(url)
      const rootParam = url.searchParams.get('root') || ctx.workspaceRoot
      const { target } = await resolveAuthorizedTarget(rootParam, ctx)
      const data = await discoverEnvAndDbFiles(target)
      writeOk(res, data)
      return
    }

    if (pathname === '/api/sqlite-query' && method === 'POST') {
      const body = await readJsonBody<{
        path: string
        sql: string
        conversationId?: string
        workspaceRoot?: string
      }>(req)
      const { target } = await resolveAuthorizedTarget(body.path, pickCtx(url, body))
      const result = await querySqliteReadOnly(target, body.sql)
      writeOk(res, { result })
      return
    }

    if (pathname === '/api/todos' && method === 'GET') {
      const ctx = pickCtx(url)
      const rootParam = url.searchParams.get('root') || ctx.workspaceRoot
      const { target } = await resolveAuthorizedTarget(rootParam, ctx)
      const data = await scanWorkspaceTodos(target)
      writeOk(res, data)
      return
    }

    if (pathname === '/api/notes' && method === 'GET') {
      const ctx = pickCtx(url)
      const rootParam = url.searchParams.get('root') || ctx.workspaceRoot
      const { target } = await resolveAuthorizedTarget(rootParam, ctx)
      const data = await loadWorkspaceNotes(target)
      writeOk(res, { ...data })
      return
    }

    if (pathname === '/api/notes' && method === 'POST') {
      const body = await readJsonBody<{
        root?: string
        note?: string
        snippets?: PromptSnippet[]
        conversationId?: string
        workspaceRoot?: string
      }>(req)
      const ctx = pickCtx(url, body)
      const { target } = await resolveAuthorizedTarget(body.root || ctx.workspaceRoot, ctx)
      const data = await saveWorkspaceNotes(target, { note: body.note, snippets: body.snippets })
      writeOk(res, { ...data })
      return
    }

    if (pathname === '/api/read-file' && method === 'GET') {
      const ctx = pickCtx(url)
      const fileParam = url.searchParams.get('path')
      if (!fileParam) throw new ExplorerError('bad-request', 'missing path query parameter', 400)
      const maxBytesRaw = url.searchParams.get('maxBytes')
      const maxBytes = maxBytesRaw ? Number.parseInt(maxBytesRaw, 10) : 1024 * 1024 * 2
      const { target } = await resolveAuthorizedTarget(fileParam, ctx)
      const file = await readFileText(target, Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : 1024 * 1024 * 2)
      writeOk(res, { ...file, path: target })
      return
    }

    if (pathname === '/api/write-file' && method === 'POST') {
      const body = await readJsonBody<{
        path: string
        content: string
        expectedMtimeMs?: number
        force?: boolean
        conversationId?: string
        workspaceRoot?: string
      }>(req, 1024 * 1024 * 6)
      if (!body.path) throw new ExplorerError('bad-request', 'missing path field', 400)
      if (typeof body.content !== 'string') throw new ExplorerError('bad-request', 'missing content string', 400)
      const ctx = pickCtx(url, body)
      const { target, roots } = await resolveAuthorizedTarget(body.path, ctx)
      const saved = await writeFileText(target, body.content, {
        expectedMtimeMs: body.expectedMtimeMs,
        force: body.force,
      })
      for (const r of roots) invalidateGitStatusCache(r)
      writeOk(res, saved)
      return
    }

    if (pathname === '/api/new-file' && method === 'POST') {
      const body = await readJsonBody<{ dir: string; name: string; conversationId?: string; workspaceRoot?: string }>(req)
      const { target } = await resolveAuthorizedTarget(body.dir, pickCtx(url, body))
      const created = await createNewFile(target, body.name)
      writeOk(res, { ...created })
      return
    }

    if (pathname === '/api/mkdir' && method === 'POST') {
      const body = await readJsonBody<{ dir: string; name: string; conversationId?: string; workspaceRoot?: string }>(req)
      const { target } = await resolveAuthorizedTarget(body.dir, pickCtx(url, body))
      const created = await createDirectory(target, body.name)
      writeOk(res, { ...created })
      return
    }

    if (pathname === '/api/rename' && method === 'POST') {
      const body = await readJsonBody<{ target: string; newName: string; conversationId?: string; workspaceRoot?: string }>(req)
      const { target } = await resolveAuthorizedTarget(body.target, pickCtx(url, body))
      const renamed = await renameEntry(target, body.newName)
      writeOk(res, { ...renamed })
      return
    }

    if (pathname === '/api/duplicate' && method === 'POST') {
      const body = await readJsonBody<{ target: string; conversationId?: string; workspaceRoot?: string }>(req)
      const ctx = pickCtx(url, body)
      const { target, root } = await resolveAuthorizedTarget(body.target, ctx)
      if (target.toLowerCase() === root.toLowerCase()) {
        throw new ExplorerError('forbidden', 'cannot duplicate workspace root', 403)
      }
      const duplicated = await duplicateEntry(target)
      writeOk(res, { ...duplicated })
      return
    }

    if (pathname === '/api/copy' && method === 'POST') {
      const body = await readJsonBody<{
        sources?: unknown
        destDir: string
        conversationId?: string
        workspaceRoot?: string
      }>(req)
      const ctx = pickCtx(url, body)
      const rawSources = Array.isArray(body.sources)
        ? body.sources.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, 200)
        : []
      if (rawSources.length === 0) {
        throw new ExplorerError('bad-request', 'missing sources for copy', 400)
      }
      const { target: destTarget } = await resolveAuthorizedTarget(body.destDir, ctx)
      const authorizedSources: string[] = []
      for (const s of rawSources) {
        const { target } = await resolveAuthorizedTarget(s, ctx)
        authorizedSources.push(target)
      }
      const copied = await copyEntries(authorizedSources, destTarget)
      writeOk(res, { ...copied })
      return
    }

    if (pathname === '/api/move' && method === 'POST') {
      const body = await readJsonBody<{
        sources?: unknown
        destDir: string
        conversationId?: string
        workspaceRoot?: string
      }>(req)
      const ctx = pickCtx(url, body)
      const rawSources = Array.isArray(body.sources)
        ? body.sources.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, 200)
        : []
      if (rawSources.length === 0) {
        throw new ExplorerError('bad-request', 'missing sources for move', 400)
      }
      const { target: destTarget } = await resolveAuthorizedTarget(body.destDir, ctx)
      const authorizedSources: string[] = []
      for (const s of rawSources) {
        const { target, root } = await resolveAuthorizedTarget(s, ctx)
        if (target.toLowerCase() === root.toLowerCase()) {
          throw new ExplorerError('forbidden', 'cannot move workspace root', 403)
        }
        authorizedSources.push(target)
      }
      const moved = await moveEntries(authorizedSources, destTarget)
      writeOk(res, { ...moved })
      return
    }

    if (pathname === '/api/delete' && method === 'POST') {
      const body = await readJsonBody<{ target: string; conversationId?: string; workspaceRoot?: string }>(req)
      const { target, root } = await resolveAuthorizedTarget(body.target, pickCtx(url, body))
      if (target.toLowerCase() === root.toLowerCase()) {
        throw new ExplorerError('forbidden', 'cannot delete workspace root', 403)
      }
      const result = await removeEntry(target)
      writeOk(res, { deleted: target, trashed: result.trashed })
      return
    }

    if (pathname === '/api/restore' && method === 'POST') {
      const body = await readJsonBody<{
        target: string
        prefer?: 'trash' | 'git'
        conversationId?: string
        workspaceRoot?: string
      }>(req)
      const ctx = pickCtx(url, body)
      const { target, root } = await resolveAuthorizedTarget(body.target, ctx)
      if (target.toLowerCase() === root.toLowerCase()) {
        throw new ExplorerError('forbidden', 'cannot restore workspace root', 403)
      }

      if (body.prefer === 'git') {
        const gitRes = await restoreGitEntry(root, target)
        if (gitRes.restored) {
          writeOk(res, { restored: target, source: 'git' })
          return
        }
        const trashRes = await restoreEntryFromTrash(target)
        if (trashRes.restored) {
          writeOk(res, { restored: target, source: 'trash' })
          return
        }
      } else {
        const trashRes = await restoreEntryFromTrash(target)
        if (trashRes.restored) {
          writeOk(res, { restored: target, source: 'trash' })
          return
        }
        const gitRes = await restoreGitEntry(root, target)
        if (gitRes.restored) {
          writeOk(res, { restored: target, source: 'git' })
          return
        }
      }

      throw new ExplorerError('not-found', 'unable to restore item from Recycle Bin or Git', 404)
    }

    if (pathname === '/api/reveal' && method === 'POST') {
      const body = await readJsonBody<{ target: string; conversationId?: string; workspaceRoot?: string }>(req)
      const { target } = await resolveAuthorizedTarget(body.target, pickCtx(url, body))
      await revealEntry(target)
      writeOk(res, { revealed: target })
      return
    }

    if (pathname === '/api/native-drag' && method === 'POST') {
      const body = await readJsonBody<{
        paths?: unknown
        label?: string
        conversationId?: string
        workspaceRoot?: string
      }>(req)
      const ctx = pickCtx(url, body)
      const rawPaths = Array.isArray(body.paths)
        ? body.paths.filter((p): p is string => typeof p === 'string' && p.trim().length > 0).slice(0, 256)
        : []
      if (rawPaths.length === 0) {
        throw new ExplorerError('bad-request', 'missing paths for native drag', 400)
      }
      const authorizedPaths: string[] = []
      for (const rawPath of rawPaths) {
        const { target } = await resolveAuthorizedTarget(rawPath, ctx)
        authorizedPaths.push(target)
      }
      const controller = new AbortController()
      const onClose = () => {
        if (!res.writableEnded) {
          controller.abort()
        }
      }
      res.on('close', onClose)
      try {
        const label = typeof body.label === 'string' && body.label.trim() ? body.label.trim().slice(0, 80) : undefined
        const result = await nativeDrag.startDrag(authorizedPaths, label, controller.signal)
        if (!res.writableEnded) {
          writeOk(res, { drag: result })
        }
      } finally {
        res.off('close', onClose)
      }
      return
    }

    if (pathname === '/api/native-drag/cancel' && method === 'POST') {
      nativeDrag.cancelActiveDrag()
      writeOk(res, { canceled: true })
      return
    }

    if (pathname === '/api/upload' && method === 'POST') {
      const ctx = pickCtx(url)
      const dirParam = url.searchParams.get('dir') || ctx.workspaceRoot
      const headerRel = req.headers['x-upload-relative-path']
      const relParam = url.searchParams.get('relativePath') || (Array.isArray(headerRel) ? headerRel[0] : headerRel) || ''
      const { target } = await resolveAuthorizedTarget(dirParam, ctx)
      const buf = await readBodyBuffer(req, 25 * 1024 * 1024)
      const uploaded = await writeUploadBuffer(target, relParam, buf)
      writeOk(res, { ...uploaded })
      return
    }

    throw new ExplorerError('not-found', `route not found: ${method} ${pathname}`, 404)
  } catch (err) {
    writeError(res, err)
  }
})

server.on('upgrade', (req, socket, head) => {
  void (async () => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`)
      if (url.pathname !== '/ws') {
        rejectWsUpgrade(socket, 404, 'Not Found')
        return
      }
      if (!validateRequestToken(req, url)) {
        rejectWsUpgrade(socket, 401, 'Unauthorized')
        return
      }
      const ctx = pickCtx(url)
      const dirParam = url.searchParams.get('dir') || ctx.workspaceRoot
      const { target } = await resolveAuthorizedTarget(dirParam, ctx)
      wsLiveServer.handleUpgrade(req, socket, head, target)
    } catch (err) {
      const status = err instanceof ExplorerError ? err.status : 400
      rejectWsUpgrade(socket, status, status === 403 ? 'Forbidden' : 'Bad Request')
    }
  })()
})

function shutdown() {
  killAllRunningTasks()
  nativeDrag.shutdown()
  wsLiveServer.closeAll()
  watcherServer.close()
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 1500).unref()
}

process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)

server.listen(PORT, BIND_HOST, () => {
  const addr = server.address()
  const actualPort = typeof addr === 'object' && addr ? addr.port : PORT
  console.log(`[agy-explorer] sidecar listening on http://${BIND_HOST}:${actualPort}`)
})
