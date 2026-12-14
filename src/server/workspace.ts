import { execFile } from 'node:child_process'
import { existsSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, normalize, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { ExplorerError } from './wire.ts'

const execFileAsync = promisify(execFile)

const CONV_ID_RE = /^[a-zA-Z0-9._-]+$/
const METADATA_TTL_MS = 30_000
const METADATA_ERROR_TTL_MS = 10_000
const KNOWN_ROOTS_MAX_CONVS = 40
const metadataCache = new Map<string, { at: number; ttl: number; roots: string[] }>()
const inFlightMetadata = new Map<string, Promise<string[]>>()
const knownRootsByConv = new Map<string, { at: number; roots: string[] }>()

function normalizeComparablePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

export function isPluginRuntimeDir(dirPath: string): boolean {
  const norm = normalizeComparablePath(dirPath)
  return (
    norm.endsWith('/sidecars/explorer') ||
    norm.endsWith('/sidecars/explorer/dist') ||
    norm.endsWith('/plugins/agy-explorer')
  )
}

function isDirectory(p: string): boolean {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

function mergeUniqueDirRoots(...groups: Array<string[] | undefined>): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const group of groups) {
    if (!group) continue
    for (const raw of group) {
      if (!raw) continue
      const parsed = uriToFsPath(raw)
      if (!parsed || isPluginRuntimeDir(parsed) || !isDirectory(parsed)) continue
      const key = normalizeComparablePath(parsed)
      if (!key || seen.has(key)) continue
      seen.add(key)
      out.push(parsed)
    }
  }
  return out
}

function rememberConversationRoots(conversationId: string, roots: string[]): void {
  if (!conversationId || roots.length === 0) return
  knownRootsByConv.delete(conversationId)
  knownRootsByConv.set(conversationId, { at: Date.now(), roots })
  if (knownRootsByConv.size > KNOWN_ROOTS_MAX_CONVS) {
    const oldestKey = knownRootsByConv.keys().next().value
    if (oldestKey) knownRootsByConv.delete(oldestKey)
  }
}

export function uriToFsPath(input: string): string {
  const trimmed = input.trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('file://')) {
    try {
      return normalize(fileURLToPath(trimmed))
    } catch {
      return normalize(trimmed.slice(7))
    }
  }
  if (trimmed === '~' || trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    const rest = trimmed.length > 1 ? trimmed.slice(2) : ''
    return normalize(resolve(homedir(), rest))
  }
  return normalize(trimmed)
}

export function isPathWithin(targetPath: string, rootPath: string): boolean {
  const rel = relative(resolve(rootPath), resolve(targetPath))
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))
}

function tryRealpath(p: string): string | null {
  try {
    return realpathSync(p)
  } catch {
    return null
  }
}

export function isRealPathWithin(targetPath: string, rootPath: string): boolean {
  const resolvedRoot = tryRealpath(rootPath) ?? resolve(rootPath)
  if (existsSync(targetPath)) {
    const resolvedTarget = tryRealpath(targetPath)
    if (!resolvedTarget) return false
    return isPathWithin(resolvedTarget, resolvedRoot)
  }
  const parent = dirname(targetPath)
  const resolvedParent = tryRealpath(parent)
  if (resolvedParent) {
    return isPathWithin(resolvedParent, resolvedRoot)
  }
  return isPathWithin(targetPath, rootPath)
}

async function fetchConversationRoots(conversationId: string): Promise<string[]> {
  if (!conversationId || !CONV_ID_RE.test(conversationId)) return []
  const cached = metadataCache.get(conversationId)
  const now = Date.now()
  if (cached && now - cached.at < cached.ttl) {
    return cached.roots
  }

  const pending = inFlightMetadata.get(conversationId)
  if (pending) {
    return pending
  }

  const exe = process.env.ANTIGRAVITY_AGENTAPI_EXE?.trim()
  if (!exe && !process.env.ANTIGRAVITY_LS_ADDRESS) {
    return []
  }

  const file = exe || 'agentapi'
  const baseName = basename(file).toLowerCase()
  const prefix = exe && !baseName.startsWith('agentapi') ? ['agentapi'] : []

  const task = (async (): Promise<string[]> => {
    try {
      const { stdout } = await execFileAsync(file, [...prefix, 'get-conversation-metadata', conversationId], {
        encoding: 'utf-8',
        timeout: 2500,
        maxBuffer: 2 * 1024 * 1024,
        windowsHide: true,
      })
      const parsed = stdout.trim() ? JSON.parse(stdout) : null
      const meta =
        parsed?.response?.conversationMetadata?.metadata ??
        parsed?.response?.conversation_metadata?.metadata ??
        parsed?.conversationMetadata?.metadata ??
        parsed?.metadata
      const rawUris: unknown[] = Array.isArray(meta?.workspaceUris)
        ? meta.workspaceUris
        : Array.isArray(meta?.workspace_uris)
          ? meta.workspace_uris
          : []
      const roots = mergeUniqueDirRoots(
        rawUris.filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
      )

      metadataCache.set(conversationId, { at: Date.now(), ttl: METADATA_TTL_MS, roots })
      if (roots.length > 0) {
        rememberConversationRoots(conversationId, roots)
      }
      return roots
    } catch {
      metadataCache.set(conversationId, { at: Date.now(), ttl: METADATA_ERROR_TTL_MS, roots: [] })
      return []
    } finally {
      inFlightMetadata.delete(conversationId)
    }
  })()

  inFlightMetadata.set(conversationId, task)
  return task
}

function getSafeEnvOrCwdRoots(): string[] {
  const envWorkspace = process.env.ANTIGRAVITY_WORKSPACE_DIR?.trim()
  if (envWorkspace) {
    const candidate = uriToFsPath(envWorkspace)
    if (candidate && !isPluginRuntimeDir(candidate) && isDirectory(candidate)) {
      return [candidate]
    }
  }
  const cwd = process.cwd()
  if (!isPluginRuntimeDir(cwd) && isDirectory(cwd)) {
    return [cwd]
  }
  return []
}

export async function resolveWorkspaceRoots(
  conversationId?: string,
  hintRoot?: string,
  hintRoots?: string[]
): Promise<string[]> {
  const convId = conversationId?.trim() || process.env.ANTIGRAVITY_CONVERSATION_ID?.trim() || ''
  const hinted = mergeUniqueDirRoots(hintRoot ? [hintRoot] : undefined, hintRoots)
  // Host workspace-change pushes the authoritative active workspace folders in real time,
  // even across project switches without reloading the iframe. Skip agentapi completely!
  if (hinted.length > 0) {
    if (convId) rememberConversationRoots(convId, hinted)
    return hinted
  }

  const convRoots = await fetchConversationRoots(convId)
  if (convRoots.length > 0) {
    return convRoots
  }

  const remembered = convId ? knownRootsByConv.get(convId)?.roots : undefined
  if (remembered && remembered.length > 0) {
    const validRemembered = mergeUniqueDirRoots(remembered)
    if (validRemembered.length > 0) {
      return validRemembered
    }
  }

  return getSafeEnvOrCwdRoots()
}

export async function resolveAuthorizedTarget(
  targetInput: string | undefined | null,
  options: { conversationId?: string; workspaceRoot?: string } = {}
): Promise<{ target: string; root: string; roots: string[] }> {
  const convId = options.conversationId?.trim() || process.env.ANTIGRAVITY_CONVERSATION_ID?.trim() || ''
  const rawHint = options.workspaceRoot ? uriToFsPath(options.workspaceRoot) : undefined
  const validHint = rawHint && !isPluginRuntimeDir(rawHint) && isDirectory(rawHint) ? rawHint : undefined

  // Fast path: when the host already supplied a valid workspaceRoot, authorize directly
  // without spawning `agentapi get-conversation-metadata` on every tree/git/file call.
  if (validHint) {
    if (convId) {
      const prev = knownRootsByConv.get(convId)?.roots
      rememberConversationRoots(convId, mergeUniqueDirRoots([validHint], prev))
    }
    const fastRoots = mergeUniqueDirRoots([validHint], convId ? knownRootsByConv.get(convId)?.roots : undefined)
    if (!targetInput || !targetInput.trim()) {
      return { target: validHint, root: validHint, roots: fastRoots }
    }
    const parsedTarget = uriToFsPath(targetInput)
    const resolvedTarget = isAbsolute(parsedTarget)
      ? normalize(parsedTarget)
      : normalize(resolve(validHint, parsedTarget))
    const fastMatched = fastRoots.find((r) => isRealPathWithin(resolvedTarget, r))
    if (fastMatched) {
      return { target: resolvedTarget, root: fastMatched, roots: fastRoots }
    }
  }

  const convRoots = await fetchConversationRoots(convId)
  const remembered = convId ? knownRootsByConv.get(convId)?.roots : undefined
  const roots = mergeUniqueDirRoots(validHint ? [validHint] : undefined, convRoots, remembered)
  if (roots.length === 0) {
    roots.push(...getSafeEnvOrCwdRoots())
  }
  if (roots.length === 0) {
    throw new ExplorerError('no-workspace', 'no authorized workspace root available', 400)
  }

  let activeRoot = roots[0]!
  if (validHint) {
    const matchingRoot = roots.find((r) => isPathWithin(validHint, r))
    if (matchingRoot) {
      activeRoot = validHint
    }
  }

  if (!targetInput || !targetInput.trim()) {
    return { target: activeRoot, root: activeRoot, roots }
  }

  const parsedTarget = uriToFsPath(targetInput)
  const resolvedTarget = isAbsolute(parsedTarget)
    ? normalize(parsedTarget)
    : normalize(resolve(activeRoot, parsedTarget))

  const matchedRoot = roots.find((r) => isRealPathWithin(resolvedTarget, r))
  if (!matchedRoot) {
    throw new ExplorerError('forbidden', `access denied: path outside workspace (${resolvedTarget})`, 403)
  }

  return { target: resolvedTarget, root: matchedRoot, roots }
}

export function assertSingleSegmentName(name: string): void {
  if (
    typeof name !== 'string' ||
    !name ||
    name === '.' ||
    name === '..' ||
    name.includes('/') ||
    name.includes('\\') ||
    /[\x00-\x1f\x7f]/.test(name)
  ) {
    throw new ExplorerError('bad-request', 'name must be a single valid path segment', 400)
  }
}
