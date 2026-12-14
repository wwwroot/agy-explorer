import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ExplorerContextMenu, type ContextMenuState } from './components/ExplorerContextMenu'
import { ExplorerDeleteModal } from './components/ExplorerDeleteModal'
import { ExplorerEmptyContextMenu, type EmptyContextMenuState } from './components/ExplorerEmptyContextMenu'
import { ExplorerHeader, type ExplorerTab } from './components/ExplorerHeader'
import { GitView } from './components/GitView'
import { SearchView } from './components/SearchView'
import { TasksView } from './components/TasksView'
import { ToolsView } from './components/ToolsView'
import { ExplorerOptionsModal } from './components/ExplorerOptionsModal'
import { ExplorerRow } from './components/ExplorerRow'
import { ExplorerSearch, type SearchMode } from './components/ExplorerSearch'
import {
  extractLineRangeText,
  FilePreviewModal,
  formatMentionWithRange,
  type FilePreviewState,
  type LineRange,
} from './components/FilePreviewModal'
import { InlineCreateRow, TreeNode, type CreatingState } from './components/TreeNode'
import styles from './explorer.module.css'
import { useKeyboardNav, type VisibleNodeItem } from './hooks/useKeyboardNav'
import { useLiveSync } from './hooks/useLiveSync'
import { useClosingSnapshot, usePresence } from './hooks/usePresence'
import { ExplorerI18nProvider, useI18n } from './i18n'
import {
  buildMentionForPath,
  copyToClipboard,
  hasExternalFiles,
  normalizeSeparators,
  openInAntigravityTab,
  toListingKey,
  toRelativePath,
  uploadDroppedFiles,
  writeDragOutEntries,
  type DragOutEntry,
} from './utils/actions'
import {
  apiCancelNativeDrag,
  apiCopyEntries,
  apiCreateFile,
  apiCreateFolder,
  apiDeleteEntry,
  apiDuplicateEntry,
  apiMoveEntries,
  apiRenameEntry,
  apiRestoreEntry,
  apiRevealEntry,
  apiSaveServerOptions,
  apiStartNativeDrag,
  fetchContentSearchResults,
  fetchDirectoryBatch,
  fetchDirectoryTree,
  fetchGitDiff,
  fetchGitStatus,
  fetchReadFile,
  fetchSearchResults,
  fetchServerOptions,
  fetchWorkspaceInfo,
  getConversationId,
  isAbortError,
  type ContentSearchMatch,
  type FsEntry,
  type FsListing,
  type GitStatusCode,
  type GitStatusResult,
  type SearchMatch,
  type WorkspaceInfo,
} from './utils/api'
import { loadExplorerOptions, saveExplorerOptions, type ExplorerOptions } from './utils/options'

function uriToPathClient(input: string): string {
  const trimmed = input.trim()
  if (!trimmed.startsWith('file://')) return trimmed
  try {
    const parsed = new URL(trimmed)
    let p = decodeURIComponent(parsed.pathname)
    if (/^\/[A-Za-z]:/.test(p)) {
      p = p.slice(1)
    }
    return p
  } catch {
    return trimmed.replace(/^file:\/\/\/?/, '')
  }
}

function sameListing(a: FsListing | undefined, b: FsListing): boolean {
  if (!a) return false
  if (a.path !== b.path || a.truncated !== b.truncated || a.entries.length !== b.entries.length) {
    return false
  }
  for (let i = 0; i < a.entries.length; i++) {
    const ea = a.entries[i]!
    const eb = b.entries[i]!
    if (
      ea.name !== eb.name ||
      ea.path !== eb.path ||
      ea.isDir !== eb.isDir ||
      ea.hidden !== eb.hidden ||
      ea.isSymlink !== eb.isSymlink ||
      ea.broken !== eb.broken ||
      ea.compactPath !== eb.compactPath ||
      ea.compactName !== eb.compactName
    ) {
      return false
    }
  }
  return true
}

function parentDirOf(fsPath: string): string {
  const norm = normalizeSeparators(fsPath).replace(/\/+$/, '')
  const idx = norm.lastIndexOf('/')
  if (idx <= 0) return fsPath
  const parent = norm.slice(0, idx)
  if (/^[A-Za-z]:$/.test(parent)) return `${parent}/`
  return parent
}

function baseNameOf(fsPath: string): string {
  const norm = normalizeSeparators(fsPath).replace(/\/+$/, '')
  const idx = norm.lastIndexOf('/')
  return idx >= 0 ? norm.slice(idx + 1) : norm
}

const GIT_PRIORITY: Record<GitStatusCode, number> = {
  U: 7,
  M: 6,
  D: 5,
  A: 4,
  R: 3,
  C: 2,
  '?': 1,
}

function xyToStatusCode(xy: string): GitStatusCode | null {
  if (!xy || xy === '!!') return null
  if (xy === '??') return '?'
  if (xy.includes('U') || xy === 'AA' || xy === 'DD') return 'U'
  if (xy.includes('M')) return 'M'
  if (xy.includes('D')) return 'D'
  if (xy.includes('A')) return 'A'
  if (xy.includes('R')) return 'R'
  if (xy.includes('C')) return 'C'
  return 'M'
}

interface GitDirPrefix {
  prefix: string
  code: GitStatusCode
}

function buildGitStatusMap(
  git: GitStatusResult | null,
  rootPath: string | null
): { map: Map<string, GitStatusCode>; dirPrefixes: GitDirPrefix[] } {
  const map = new Map<string, GitStatusCode>()
  const dirPrefixes: GitDirPrefix[] = []
  if (!git || !git.isRepo || !rootPath) return { map, dirPrefixes }

  const normRoot = normalizeSeparators(rootPath).replace(/\/+$/, '')
  const normRootLower = normRoot.toLowerCase()
  const seenDirPrefixes = new Set<string>()

  for (const item of git.entries || []) {
    const code = xyToStatusCode(item.xy)
    if (!code || !item.path) continue

    const rawNormalized = normalizeSeparators(item.path)
    const isDirectDirEntry = rawNormalized.endsWith('/')
    const rel = rawNormalized.replace(/^\/+/, '').replace(/\/+$/, '')
    const absLower = `${normRootLower}/${rel.toLowerCase()}`
    const existingFile = map.get(absLower)
    if (!existingFile || GIT_PRIORITY[code] > GIT_PRIORITY[existingFile]) {
      map.set(absLower, code)
    }

    if (isDirectDirEntry && !seenDirPrefixes.has(absLower)) {
      seenDirPrefixes.add(absLower)
      dirPrefixes.push({ prefix: absLower, code })
    }

    // Bubble dirty indicator up to parent directories within workspace root
    let cur = absLower
    for (let guard = 0; guard < 30; guard++) {
      const parent = parentDirOf(cur).replace(/\/+$/, '').toLowerCase()
      if (!parent || parent === cur || !parent.startsWith(normRootLower)) break
      const existing = map.get(parent)
      if (!existing || GIT_PRIORITY[code] > GIT_PRIORITY[existing]) {
        map.set(parent, code)
      }
      if (parent === normRootLower) break
      cur = parent
    }
  }
  return { map, dirPrefixes }
}

function lookupGitStatus(
  absPath: string,
  map: Map<string, GitStatusCode>,
  dirPrefixes: ReadonlyArray<GitDirPrefix>
): GitStatusCode | undefined {
  const key = toListingKey(absPath)
  const direct = map.get(key)
  if (direct) return direct
  for (const { prefix, code } of dirPrefixes) {
    if (key === prefix || key.startsWith(`${prefix}/`)) {
      return code
    }
  }
  return undefined
}

function formatSnippet(relativePath: string, text: string, range: LineRange | null = null): string {
  const ext = relativePath.split('.').pop()?.toLowerCase() || ''
  const selected = extractLineRangeText(text, range)
  const trimmed = selected.length > 16000 ? `${selected.slice(0, 16000)}\n... (truncated)` : selected
  const mention = formatMentionWithRange(relativePath, range)
  return `${mention}\n\`\`\`${ext}\n${trimmed}\n\`\`\``
}

const TREE_STATE_STORAGE_KEY = 'agy_explorer_tree_state_v1'

interface PersistedTreeState {
  expandedByRoot: Record<string, string[]>
}

function loadPersistedTreeState(): PersistedTreeState {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { expandedByRoot: {} }
    }
    const raw = window.localStorage.getItem(TREE_STATE_STORAGE_KEY)
    if (!raw) return { expandedByRoot: {} }
    const parsed = JSON.parse(raw) as { expandedByRoot?: Record<string, unknown> }
    const cleaned: Record<string, string[]> = {}
    if (parsed && typeof parsed.expandedByRoot === 'object' && parsed.expandedByRoot) {
      for (const [k, v] of Object.entries(parsed.expandedByRoot).slice(0, 25)) {
        if (Array.isArray(v)) {
          cleaned[k] = v.filter((item): item is string => typeof item === 'string').slice(0, 300)
        }
      }
    }
    return { expandedByRoot: cleaned }
  } catch {
    return { expandedByRoot: {} }
  }
}

function saveExpandedForRoot(rootKey: string, expanded: string[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return
    const state = loadPersistedTreeState()
    const next: Record<string, string[]> = { ...state.expandedByRoot }
    next[rootKey] = expanded.slice(0, 300)
    const keys = Object.keys(next)
    if (keys.length > 25) {
      for (const oldKey of keys.slice(0, keys.length - 25)) {
        if (oldKey !== rootKey) delete next[oldKey]
      }
    }
    window.localStorage.setItem(TREE_STATE_STORAGE_KEY, JSON.stringify({ expandedByRoot: next }))
  } catch {}
}

function highlightLineMatch(lineText: string, query: string, caseSensitive: boolean): React.ReactNode {
  const q = query.trim()
  if (!q) return lineText
  const hay = caseSensitive ? lineText : lineText.toLowerCase()
  const needle = caseSensitive ? q : q.toLowerCase()
  const idx = hay.indexOf(needle)
  if (idx === -1) return lineText
  return (
    <>
      {lineText.slice(0, idx)}
      <mark className={styles.contentMatchHighlight}>{lineText.slice(idx, idx + q.length)}</mark>
      {lineText.slice(idx + q.length)}
    </>
  )
}

function ExplorerInner({
  options,
  onUpdateOptions,
}: {
  options: ExplorerOptions
  onUpdateOptions: (next: ExplorerOptions) => void
}) {
  const { t } = useI18n()

  const [activeTab, setActiveTab] = useState<ExplorerTab>('files')
  const [searchMounted, setSearchMounted] = useState(false)
  const [gitMounted, setGitMounted] = useState(false)
  const [tasksMounted, setTasksMounted] = useState(false)
  const [toolsMounted, setToolsMounted] = useState(false)
  const [gitRefreshSeq, setGitRefreshSeq] = useState(0)
  const [runningTaskCount, setRunningTaskCount] = useState(0)
  const [roots, setRoots] = useState<string[]>([])
  const [activeRoot, setActiveRoot] = useState<string | null>(null)
  const [nativeDragEnabled, setNativeDragEnabled] = useState(false)
  const [listings, setListings] = useState<Record<string, FsListing>>({})
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set())
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set())
  const [draggingPaths, setDraggingPaths] = useState<string[]>([])
  const [git, setGit] = useState<GitStatusResult | null>(null)
  const [changedOnly, setChangedOnly] = useState(false)

  const [searchOpen, setSearchOpen] = useState(false)
  const [searchMode, setSearchMode] = useState<SearchMode>('name')
  const [searchQuery, setSearchQuery] = useState('')
  const [searchCaseSensitive, setSearchCaseSensitive] = useState(false)
  const [searchRespectGitignore, setSearchRespectGitignore] = useState(true)
  const [searchFileGlob, setSearchFileGlob] = useState('')
  const [searchMatches, setSearchMatches] = useState<SearchMatch[]>([])
  const [contentMatches, setContentMatches] = useState<ContentSearchMatch[]>([])
  const [contentFilesSearched, setContentFilesSearched] = useState<number | undefined>(undefined)
  const [searchTruncated, setSearchTruncated] = useState(false)
  const [searchLoading, setSearchLoading] = useState(false)

  const [optionsOpen, setOptionsOpen] = useState(false)
  const [optionsAnchorRect, setOptionsAnchorRect] = useState<DOMRect | null>(null)

  const [renamingPath, setRenamingPath] = useState<string | null>(null)
  const [creating, setCreating] = useState<CreatingState | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<{ path: string; name: string; isDir: boolean } | null>(null)
  const [clipboard, setClipboard] = useState<{ mode: 'copy' | 'cut'; paths: string[] } | null>(null)
  const [preview, setPreview] = useState<FilePreviewState | null>(null)

  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)
  const [emptyContextMenu, setEmptyContextMenu] = useState<EmptyContextMenuState | null>(null)

  const [dropRootActive, setDropRootActive] = useState(false)
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null)

  const [toast, setToast] = useState<{
    text: string
    isError?: boolean
    actionLabel?: string
    onAction?: () => void
  } | null>(null)
  const [treeError, setTreeError] = useState<string | null>(null)
  const [workspaceReady, setWorkspaceReady] = useState(false)
  const [reloadNonce, setReloadNonce] = useState(0)
  const searchPresence = usePresence(searchOpen, options.enableMotion, 150)
  const toastPresence = usePresence(Boolean(toast), options.enableMotion, 160)
  const activeToast = useClosingSnapshot(toast, toastPresence.mounted)
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const rowRefs = useRef(new Map<string, HTMLDivElement>())
  const rootRef = useRef<HTMLDivElement>(null)
  const activeRootRef = useRef<string | null>(activeRoot)
  activeRootRef.current = activeRoot
  const expandedDirsRef = useRef(expandedDirs)
  expandedDirsRef.current = expandedDirs
  const listingsRef = useRef(listings)
  listingsRef.current = listings
  const preChangedFilterExpandedRef = useRef<Set<string> | null>(null)
  const workspaceReqSeqRef = useRef(0)
  const workspaceAbortRef = useRef<AbortController | null>(null)
  const treeReqSeqRef = useRef(0)
  const treeAbortRef = useRef<AbortController | null>(null)
  const gitReqSeqRef = useRef(0)
  const gitAbortRef = useRef<AbortController | null>(null)
  const lastWorkspaceSigRef = useRef<string | null>(null)
  const selectionAnchorRef = useRef<string | null>(null)
  const suppressNextClickUntilRef = useRef(0)
  const activeNativeDragRef = useRef(false)
  const ignoreExternalDropUntilRef = useRef(0)
  const nativeDragAbortRef = useRef<AbortController | null>(null)

  const draggingPathSet = useMemo(() => new Set(draggingPaths), [draggingPaths])

  useEffect(() => {
    return () => {
      workspaceAbortRef.current?.abort()
      treeAbortRef.current?.abort()
      gitAbortRef.current?.abort()
      nativeDragAbortRef.current?.abort()
      void apiCancelNativeDrag()
    }
  }, [])

  const conversationId = getConversationId()
  const reqCtx = useMemo(
    () => ({ conversationId: conversationId || undefined, workspaceRoot: activeRoot || undefined }),
    [conversationId, activeRoot]
  )

  const showToast = useCallback(
    (text: string, isError = false, action?: { label: string; onClick: () => void }) => {
      setToast({ text, isError, actionLabel: action?.label, onAction: action?.onClick })
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
      toastTimerRef.current = setTimeout(() => setToast(null), action ? 6000 : 2600)
    },
    []
  )

  useEffect(() => {
    let cancelled = false
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null
    let initialResolved = false
    lastWorkspaceSigRef.current = null

    const applyHintUris = async (uris?: string[], force = false) => {
      const hintRoots = (uris || []).map(uriToPathClient).filter(Boolean)
      const sig = hintRoots.map(toListingKey).join('|')
      if (!force && uris !== undefined && lastWorkspaceSigRef.current === sig) {
        return
      }
      const seq = ++workspaceReqSeqRef.current
      initialResolved = true
      if (fallbackTimer) {
        clearTimeout(fallbackTimer)
        fallbackTimer = null
      }

      workspaceAbortRef.current?.abort()
      const ac = new AbortController()
      workspaceAbortRef.current = ac

      const fetchInfoWithRetry = async (attempt = 0): Promise<WorkspaceInfo> => {
        try {
          return await fetchWorkspaceInfo(
            {
              conversationId,
              workspaceRoot: hintRoots[0],
              workspaceRoots: hintRoots.length > 0 ? hintRoots : undefined,
            },
            ac.signal
          )
        } catch (err) {
          if (cancelled || seq !== workspaceReqSeqRef.current || isAbortError(err) || attempt >= 1) {
            throw err
          }
          await new Promise((resolve) => setTimeout(resolve, 350))
          if (cancelled || seq !== workspaceReqSeqRef.current || ac.signal.aborted) {
            throw err
          }
          return fetchInfoWithRetry(attempt + 1)
        }
      }

      try {
        const info = await fetchInfoWithRetry()
        if (cancelled || seq !== workspaceReqSeqRef.current) return
        if (uris !== undefined) {
          lastWorkspaceSigRef.current = sig
        }
        const resolvedRoots = info.roots.length > 0 ? info.roots : hintRoots
        setRoots(resolvedRoots)
        setNativeDragEnabled(Boolean(info.capabilities?.nativeDrag))
        setTreeError(null)
        setWorkspaceReady(true)
        setActiveRoot((prev) => {
          if (prev && resolvedRoots.some((r) => toListingKey(r) === toListingKey(prev))) {
            return prev
          }
          return info.activeRoot || resolvedRoots[0] || null
        })
      } catch (err) {
        if (cancelled || seq !== workspaceReqSeqRef.current || isAbortError(err)) return
        lastWorkspaceSigRef.current = null
        const message = err instanceof Error ? err.message : String(err)
        setWorkspaceReady(true)
        setTreeError(message)
        showToast(message, true)
      }
    }

    const isEmbedded = typeof window !== 'undefined' && window.parent !== window
    const unsub = window.sidecar?.onWorkspaceChange?.((uris) => {
      void applyHintUris(uris)
    })

    const handleVisibilityResync = () => {
      if (cancelled || document.visibilityState === 'hidden') return
      if (isEmbedded && typeof window.sidecar?.getWorkspaceUris === 'function') {
        window.sidecar
          .getWorkspaceUris()
          .then((uris) => {
            if (!cancelled && uris && uris.length > 0) {
              void applyHintUris(uris)
            }
          })
          .catch(() => {})
      } else if (lastWorkspaceSigRef.current === null && !activeRootRef.current) {
        void applyHintUris(undefined, true)
      }
    }
    document.addEventListener('visibilitychange', handleVisibilityResync)

    if (isEmbedded && typeof window.sidecar?.getWorkspaceUris === 'function') {

      fallbackTimer = setTimeout(() => {
        if (!cancelled && !initialResolved) {
          void applyHintUris(undefined, true)
        }
      }, 250)

      window.sidecar
        .getWorkspaceUris()
        .then((uris) => {
          if (cancelled) return
          if (uris && uris.length > 0) {
            void applyHintUris(uris)
          } else if (!initialResolved) {
            void applyHintUris(undefined, true)
          }
        })
        .catch(() => {
          if (!cancelled && !initialResolved) {
            void applyHintUris(undefined, true)
          }
        })
    } else {
      void applyHintUris(undefined, true)
    }

    return () => {
      cancelled = true
      workspaceAbortRef.current?.abort()
      if (fallbackTimer) clearTimeout(fallbackTimer)
      document.removeEventListener('visibilitychange', handleVisibilityResync)
      unsub?.()
    }
  }, [conversationId, reloadNonce, showToast])

  const refreshGitStatus = useCallback(
    async (explicitRoot?: string) => {
      const targetRoot = explicitRoot || activeRootRef.current
      if (!targetRoot) return

      gitAbortRef.current?.abort()
      const ac = new AbortController()
      gitAbortRef.current = ac
      const seq = ++gitReqSeqRef.current

      try {
        const gitRes = await fetchGitStatus(
          targetRoot,
          { conversationId, workspaceRoot: targetRoot },
          ac.signal
        )
        if (seq !== gitReqSeqRef.current) return
        if (activeRootRef.current && toListingKey(targetRoot) !== toListingKey(activeRootRef.current)) {
          return
        }
        setGit(gitRes)
      } catch (err) {
        if (isAbortError(err)) return

      }
    },
    [conversationId]
  )

  const refreshTreeAndGit = useCallback(
    async (explicitRoot?: string, dirsOverride?: string[]) => {
      const targetRoot = explicitRoot || activeRootRef.current
      if (!targetRoot) return

      const dirsToFetch = dirsOverride ?? [targetRoot, ...Array.from(expandedDirsRef.current)]
      const targetKey = toListingKey(targetRoot)
      const isInitialLoad = !listingsRef.current[targetKey]

      treeAbortRef.current?.abort()
      const ac = new AbortController()
      treeAbortRef.current = ac
      const seq = ++treeReqSeqRef.current

      void refreshGitStatus(targetRoot)

      const fetchBatchWithRetry = async (attempt = 0): Promise<Record<string, FsListing>> => {
        try {
          return await fetchDirectoryBatch(
            dirsToFetch,
            { conversationId, workspaceRoot: targetRoot },
            ac.signal
          )
        } catch (err) {
          if (
            seq !== treeReqSeqRef.current ||
            isAbortError(err) ||
            !isInitialLoad ||
            attempt >= 1
          ) {
            throw err
          }
          await new Promise((resolve) => setTimeout(resolve, 350))
          if (seq !== treeReqSeqRef.current || ac.signal.aborted) {
            throw err
          }
          return fetchBatchWithRetry(attempt + 1)
        }
      }

      try {
        const batch = await fetchBatchWithRetry()
        if (seq !== treeReqSeqRef.current) return
        if (activeRootRef.current && toListingKey(targetRoot) !== toListingKey(activeRootRef.current)) {
          return
        }

        let hasRootListing = false
        setListings((prev) => {
          let changed = false
          const next = { ...prev }
          for (const [dirPath, listing] of Object.entries(batch)) {
            const key = toListingKey(listing.path || dirPath)
            if (key === targetKey) hasRootListing = true
            if (!sameListing(prev[key], listing)) {
              next[key] = listing
              changed = true
            }
          }
          return changed ? next : prev
        })

        if (hasRootListing || Object.keys(batch).length > 0) {
          setTreeError(null)
        } else {
          setTreeError(`Unable to read directory "${targetRoot}"`)
        }
      } catch (err) {
        if (seq !== treeReqSeqRef.current || isAbortError(err)) return
        if (activeRootRef.current && toListingKey(targetRoot) !== toListingKey(activeRootRef.current)) {
          return
        }
        const message = err instanceof Error ? err.message : String(err)
        setTreeError(message)
        showToast(message, true)
      }
    },
    [conversationId, refreshGitStatus, showToast]
  )

  useEffect(() => {
    activeRootRef.current = activeRoot
    if (!activeRoot) return
    const saved = loadPersistedTreeState().expandedByRoot[toListingKey(activeRoot)] || []
    setExpandedDirs(new Set(saved))
    setChangedOnly(false)
    preChangedFilterExpandedRef.current = null
    setClipboard(null)
    setSelectedPath(null)
    setSelectedPaths(new Set())
    selectionAnchorRef.current = null
    setListings({})
    setGit(null)
    setTreeError(null)
    void refreshTreeAndGit(activeRoot, [activeRoot, ...saved.slice(0, 60)])
    return () => {
      treeAbortRef.current?.abort()
      gitAbortRef.current?.abort()
    }
  }, [activeRoot, refreshTreeAndGit])

  useEffect(() => {
    if (!activeRoot || changedOnly) return
    const timer = setTimeout(() => {
      saveExpandedForRoot(toListingKey(activeRoot), Array.from(expandedDirs))
    }, 200)
    return () => clearTimeout(timer)
  }, [activeRoot, expandedDirs, changedOnly])

  const { connected: liveConnected } = useLiveSync(activeRoot, reqCtx, () => {
    void refreshTreeAndGit()
  })

  useEffect(() => {
    if (!searchOpen || !activeRoot) return
    const q = searchQuery.trim()
    if (!q) {
      setSearchMatches([])
      setContentMatches([])
      setContentFilesSearched(undefined)
      setSearchTruncated(false)
      setSearchLoading(false)
      return
    }

    let cancelled = false
    setSearchLoading(true)
    const timer = setTimeout(() => {
      if (searchMode === 'content') {
        fetchContentSearchResults(
          activeRoot,
          q,
          {
            includeHidden: options.showHiddenFiles,
            caseSensitive: searchCaseSensitive,
            respectGitignore: searchRespectGitignore,
            fileGlob: searchFileGlob,
          },
          reqCtx
        )
          .then((res) => {
            if (cancelled) return
            setContentMatches(res.matches)
            setContentFilesSearched(res.filesSearched)
            setSearchTruncated(res.truncated)
            setSearchLoading(false)
          })
          .catch((err) => {
            if (cancelled) return
            setSearchLoading(false)
            showToast(err instanceof Error ? err.message : String(err), true)
          })
      } else {
        fetchSearchResults(activeRoot, q, options.showHiddenFiles, reqCtx, searchRespectGitignore)
          .then((res) => {
            if (cancelled) return
            setSearchMatches(res.matches)
            setContentFilesSearched(undefined)
            setSearchTruncated(res.truncated)
            setSearchLoading(false)
          })
          .catch((err) => {
            if (cancelled) return
            setSearchLoading(false)
            showToast(err instanceof Error ? err.message : String(err), true)
          })
      }
    }, 180)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [
    searchOpen,
    searchMode,
    searchQuery,
    searchCaseSensitive,
    searchRespectGitignore,
    searchFileGlob,
    activeRoot,
    options.showHiddenFiles,
    reqCtx,
    showToast,
  ])

  const groupedContentMatches = useMemo(() => {
    const groups: Array<{
      path: string
      name: string
      relativePath: string
      items: ContentSearchMatch[]
    }> = []
    const byPath = new Map<string, number>()
    for (const m of contentMatches) {
      const idx = byPath.get(m.path)
      if (idx === undefined) {
        byPath.set(m.path, groups.length)
        groups.push({ path: m.path, name: m.name, relativePath: m.relativePath, items: [m] })
      } else {
        groups[idx]!.items.push(m)
      }
    }
    return groups
  }, [contentMatches])

  const loadDirIfNeeded = useCallback(
    async (dirPath: string) => {
      try {
        const listing = await fetchDirectoryTree(dirPath, reqCtx)
        const key = toListingKey(listing.path || dirPath)
        setListings((prev) => (sameListing(prev[key], listing) ? prev : { ...prev, [key]: listing }))
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), true)
      }
    },
    [reqCtx, showToast]
  )

  const toggleDir = useCallback(
    (dirPath: string, forceExpand?: boolean) => {
      setExpandedDirs((prev) => {
        const next = new Set(prev)
        const shouldOpen = forceExpand !== undefined ? forceExpand : !next.has(dirPath)
        if (shouldOpen) {
          next.add(dirPath)
          if (!listings[toListingKey(dirPath)] && !entryLookupRef.current.get(dirPath)?.deleted) {
            void loadDirIfNeeded(dirPath)
          }
        } else {
          next.delete(dirPath)
        }
        return next
      })
    },
    [listings, loadDirIfNeeded]
  )

  const handleCollapseAll = useCallback(() => {
    setExpandedDirs(new Set())
  }, [])

  const { map: rawGitStatusMap, dirPrefixes: gitDirPrefixes } = useMemo(
    () => buildGitStatusMap(git, activeRoot),
    [git, activeRoot]
  )
  const gitStatusMap = useMemo(
    () => (options.showGitBadges ? rawGitStatusMap : new Map<string, GitStatusCode>()),
    [rawGitStatusMap, options.showGitBadges]
  )
  const changedCount = useMemo(
    () => (git?.isRepo ? (git.entries || []).filter((e) => xyToStatusCode(e.xy) !== null).length : 0),
    [git]
  )

  const virtualDeletedByParent = useMemo(() => {
    const byParent = new Map<string, FsEntry[]>()
    if (!activeRoot || !git?.isRepo) return byParent

    const sep = activeRoot.includes('\\') ? '\\' : '/'
    const cleanRoot = activeRoot.replace(/[\\/]+$/, '')
    const addedKeys = new Set<string>()

    const addVirtualEntry = (parentKey: string, entry: FsEntry) => {
      const entryKey = toListingKey(entry.path)
      if (addedKeys.has(entryKey)) return
      addedKeys.add(entryKey)
      const list = byParent.get(parentKey) || []
      list.push(entry)
      byParent.set(parentKey, list)
    }

    for (const item of git.entries || []) {
      if (xyToStatusCode(item.xy) !== 'D' || !item.path) continue
      const parts = normalizeSeparators(item.path).split('/').filter(Boolean)
      if (parts.length === 0) continue

      let parentPath = cleanRoot
      for (let i = 0; i < parts.length; i++) {
        const seg = parts[i]!
        const isDir = i < parts.length - 1
        const entryPath = `${parentPath}${sep}${seg}`
        const parentKey = toListingKey(parentPath)
        const entryKey = toListingKey(entryPath)

        const parentListing = listings[parentKey]
        const existsOnDisk = Boolean(
          parentListing?.entries.some((e) => toListingKey(e.path) === entryKey)
        )

        if (!existsOnDisk) {
          addVirtualEntry(parentKey, {
            name: seg,
            path: entryPath,
            isDir,
            hidden: seg.startsWith('.'),
            isSymlink: false,
            broken: false,
            deleted: true,
          })
        }

        parentPath = entryPath
      }
    }

    return byParent
  }, [activeRoot, git, listings])

  const disableChangedOnly = useCallback(() => {
    setChangedOnly(false)
    if (preChangedFilterExpandedRef.current !== null) {
      setExpandedDirs(preChangedFilterExpandedRef.current)
      preChangedFilterExpandedRef.current = null
    }
  }, [])

  const handleToggleChangedOnly = useCallback(async () => {
    if (changedOnly) {
      disableChangedOnly()
      return
    }
    preChangedFilterExpandedRef.current = new Set(expandedDirsRef.current)
    setChangedOnly(true)
    if (!activeRoot || !git?.isRepo) return

    const sep = activeRoot.includes('\\') ? '\\' : '/'
    const cleanRoot = activeRoot.replace(/[\\/]+$/, '')
    const ancestorKeys = new Set<string>()
    const ancestorPaths: string[] = []

    for (const item of git.entries || []) {
      if (xyToStatusCode(item.xy) === null || !item.path) continue
      const parts = normalizeSeparators(item.path).split('/').filter(Boolean)
      for (let i = 1; i < parts.length; i++) {
        if (ancestorPaths.length >= 200) break
        const relDir = parts.slice(0, i).join(sep)
        const absDir = `${cleanRoot}${sep}${relDir}`
        const key = toListingKey(absDir)
        if (!ancestorKeys.has(key)) {
          ancestorKeys.add(key)
          ancestorPaths.push(absDir)
        }
      }
      if (ancestorPaths.length >= 200) break
    }

    let mergedListings = listings
    const missing = ancestorPaths.filter((p) => !listings[toListingKey(p)])
    if (missing.length > 0) {
      try {
        const batch = await fetchDirectoryBatch(missing, reqCtx)
        if (activeRootRef.current && toListingKey(activeRoot) !== toListingKey(activeRootRef.current)) {
          return
        }
        const nextListings = { ...listings }
        for (const [dirPath, listing] of Object.entries(batch)) {
          nextListings[toListingKey(listing.path || dirPath)] = listing
        }
        mergedListings = nextListings
        setListings(nextListings)
      } catch {}
    }

    const deletedParentKeys = new Set<string>()
    for (const item of git.entries || []) {
      if (xyToStatusCode(item.xy) !== 'D' || !item.path) continue
      const parts = normalizeSeparators(item.path).split('/').filter(Boolean)
      let parentPath = cleanRoot
      for (let i = 0; i < parts.length; i++) {
        const entryPath = `${parentPath}${sep}${parts[i]!}`
        const parentKey = toListingKey(parentPath)
        const entryKey = toListingKey(entryPath)
        const parentListing = mergedListings[parentKey]
        if (!parentListing?.entries.some((e) => toListingKey(e.path) === entryKey)) {
          deletedParentKeys.add(parentKey)
        }
        parentPath = entryPath
      }
    }

    const rootEntryList = mergedListings[toListingKey(activeRoot)]?.entries || []
    const toExpand: string[] = []
    const walkExpand = (entries: FsEntry[]) => {
      for (const ent of entries) {
        if (!ent.isDir) continue
        const uncompact = deletedParentKeys.has(toListingKey(ent.path))
        const eff = options.compactFolders && !uncompact && ent.compactPath ? ent.compactPath : ent.path
        const key = toListingKey(eff)
        if (rawGitStatusMap.has(key)) {
          toExpand.push(eff)
          const sub = mergedListings[key]
          if (sub) walkExpand(sub.entries)
        }
      }
    }
    walkExpand(rootEntryList)

    for (const absDir of ancestorPaths) {
      const key = toListingKey(absDir)
      if (!mergedListings[key] && rawGitStatusMap.has(key)) {
        toExpand.push(absDir)
      }
    }

    if (toExpand.length > 0) {
      setExpandedDirs((prev) => {
        const next = new Set(prev)
        for (const dir of toExpand) next.add(dir)
        return next
      })
    }
  }, [changedOnly, disableChangedOnly, activeRoot, git, listings, reqCtx, options.compactFolders, rawGitStatusMap])

  const mergeEntriesWithDeleted = useCallback(
    (dirPath: string, diskEntries: FsEntry[]): FsEntry[] => {
      if (!changedOnly) return diskEntries
      const extraDeleted = virtualDeletedByParent.get(toListingKey(dirPath)) || []
      if (extraDeleted.length === 0) return diskEntries
      const seen = new Set(diskEntries.map((e) => e.name.toLowerCase()))
      const combined = [...diskEntries]
      for (const delEntry of extraDeleted) {
        if (!seen.has(delEntry.name.toLowerCase())) {
          seen.add(delEntry.name.toLowerCase())
          combined.push(delEntry)
        }
      }
      combined.sort((a, b) => {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
        return a.name.toLowerCase().localeCompare(b.name.toLowerCase())
      })
      return combined
    },
    [changedOnly, virtualDeletedByParent]
  )

  const rootListing = activeRoot ? listings[toListingKey(activeRoot)] : undefined
  const visibleRootEntries = useMemo(() => {
    if (!rootListing) return []
    const combined = mergeEntriesWithDeleted(activeRoot!, rootListing.entries)
    return combined.filter((e) => {
      if (!options.showHiddenFiles && !changedOnly && e.hidden) return false
      if (changedOnly) {
        const uncompact = virtualDeletedByParent.has(toListingKey(e.path))
        const eff = options.compactFolders && !uncompact && e.compactPath ? e.compactPath : e.path
        return Boolean(e.deleted) || Boolean(lookupGitStatus(eff, rawGitStatusMap, gitDirPrefixes))
      }
      return true
    })
  }, [
    rootListing,
    activeRoot,
    mergeEntriesWithDeleted,
    options.showHiddenFiles,
    changedOnly,
    virtualDeletedByParent,
    options.compactFolders,
    rawGitStatusMap,
    gitDirPrefixes,
  ])

  // Flatten visible items for keyboard navigation
  const visibleItems = useMemo<VisibleNodeItem[]>(() => {
    if (searchOpen && searchQuery.trim()) {
      if (searchMode === 'content') {
        return groupedContentMatches.map((g) => ({
          path: g.path,
          parentPath: activeRoot,
          isDir: false,
        }))
      }
      return searchMatches.map((m) => ({
        path: m.path,
        parentPath: activeRoot,
        isDir: m.isDir,
      }))
    }
    const items: VisibleNodeItem[] = []
    const walk = (dirPath: string, entries: FsEntry[], parentPath: string | null) => {
      const combined = mergeEntriesWithDeleted(dirPath, entries)
      for (const entry of combined) {
        if (!options.showHiddenFiles && !changedOnly && entry.hidden) continue
        const uncompact = changedOnly && virtualDeletedByParent.has(toListingKey(entry.path))
        const effectivePath =
          options.compactFolders && !uncompact && entry.compactPath ? entry.compactPath : entry.path
        if (changedOnly && !entry.deleted && !lookupGitStatus(effectivePath, rawGitStatusMap, gitDirPrefixes)) continue
        items.push({ path: effectivePath, parentPath, isDir: entry.isDir })
        if (entry.isDir && expandedDirs.has(effectivePath)) {
          const sub = listings[toListingKey(effectivePath)]
          walk(effectivePath, sub ? sub.entries : [], effectivePath)
        }
      }
    }
    if (rootListing && activeRoot) {
      walk(activeRoot, rootListing.entries, null)
    }
    return items
  }, [
    searchOpen,
    searchMode,
    searchQuery,
    searchMatches,
    groupedContentMatches,
    activeRoot,
    rootListing,
    mergeEntriesWithDeleted,
    options.showHiddenFiles,
    options.compactFolders,
    changedOnly,
    virtualDeletedByParent,
    rawGitStatusMap,
    gitDirPrefixes,
    expandedDirs,
    listings,
  ])

  const entryLookup = useMemo(() => {
    const map = new Map<string, { name: string; isDir: boolean; deleted?: boolean }>()
    for (const listing of Object.values(listings)) {
      for (const e of listing.entries) {
        const eff = options.compactFolders && e.compactPath ? e.compactPath : e.path
        const effName = options.compactFolders && e.compactName ? e.compactName : e.name
        map.set(eff, { name: effName, isDir: e.isDir })
        map.set(e.path, { name: e.name, isDir: e.isDir })
      }
    }
    for (const list of virtualDeletedByParent.values()) {
      for (const e of list) {
        if (!map.has(e.path)) {
          map.set(e.path, { name: e.name, isDir: e.isDir, deleted: true })
        }
      }
    }
    for (const m of searchMatches) {
      map.set(m.path, { name: m.name, isDir: m.isDir })
    }
    return map
  }, [listings, virtualDeletedByParent, searchMatches, options.compactFolders])
  const entryLookupRef = useRef(entryLookup)
  entryLookupRef.current = entryLookup

  const handleRequestPreviewDiff = useCallback(
    async (filePath: string) => {
      if (!activeRoot) return
      setPreview((prev) =>
        prev && prev.path === filePath
          ? { ...prev, diff: { loading: true, error: null, data: null } }
          : prev
      )
      try {
        const diffData = await fetchGitDiff(activeRoot, filePath, reqCtx)
        setPreview((prev) =>
          prev && prev.path === filePath
            ? { ...prev, diff: { loading: false, error: null, data: diffData } }
            : prev
        )
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        setPreview((prev) =>
          prev && prev.path === filePath
            ? { ...prev, diff: { loading: false, error: msg, data: null } }
            : prev
        )
      }
    },
    [activeRoot, reqCtx]
  )

  const handleOpenQuickPreview = useCallback(
    async (filePath: string, initialTab?: 'preview' | 'code' | 'edit' | 'diff', initialRange?: LineRange | null) => {
      if (!activeRoot) return
      const rel = toRelativePath(activeRoot, filePath)
      const isDeleted = Boolean(entryLookupRef.current.get(filePath)?.deleted)
      const hasGitChange = isDeleted || Boolean(lookupGitStatus(filePath, rawGitStatusMap, gitDirPrefixes))
      const effectiveInitialTab = isDeleted ? 'diff' : initialTab
      setPreview({
        path: filePath,
        relativePath: rel,
        loading: !isDeleted,
        error: null,
        data: null,
        isDeleted,
        hasGitChange,
        initialTab: effectiveInitialTab,
        initialRange: initialRange ?? null,
        diff: effectiveInitialTab === 'diff' ? { loading: true, error: null, data: null } : null,
      })

      if (effectiveInitialTab === 'diff') {
        void handleRequestPreviewDiff(filePath)
      }

      if (isDeleted) {
        return
      }

      try {
        const data = await fetchReadFile(filePath, reqCtx)
        setPreview((prev) =>
          prev && prev.path === filePath
            ? { ...prev, loading: false, error: null, data }
            : prev
        )
      } catch (err) {
        setPreview((prev) =>
          prev && prev.path === filePath
            ? {
                ...prev,
                loading: false,
                error: err instanceof Error ? err.message : String(err),
                data: null,
              }
            : prev
        )
      }
    },
    [activeRoot, reqCtx, rawGitStatusMap, gitDirPrefixes, handleRequestPreviewDiff]
  )

  const handleOpenInTab = useCallback(
    (filePath: string) => {
      if (openInAntigravityTab(filePath)) {
        showToast(t('openedTab'))
      } else {
        void handleOpenQuickPreview(filePath)
      }
    },
    [handleOpenQuickPreview, showToast, t]
  )

  const copyWithToast = useCallback(
    async (text: string, successMessage: string): Promise<boolean> => {
      const ok = await copyToClipboard(text)
      showToast(ok ? successMessage : t('copyFailed'), !ok)
      return ok
    },
    [showToast, t]
  )

  const handleCopyMention = useCallback(
    async (targetPath: string) => {
      if (!activeRoot) return
      const mention = buildMentionForPath(activeRoot, targetPath)
      await copyWithToast(mention, t('copiedMention', { mention }))
    },
    [activeRoot, copyWithToast, t]
  )

  const readTextSnippet = useCallback(
    async (targetPath: string): Promise<string | null> => {
      if (!activeRoot) return null
      try {
        const file = await fetchReadFile(targetPath, reqCtx)
        if (file.binary) {
          showToast(t('previewBinary', { size: `${file.size} B` }), true)
          return null
        }
        const rel = toRelativePath(activeRoot, targetPath)
        return formatSnippet(rel, file.text)
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), true)
        return null
      }
    },
    [activeRoot, reqCtx, showToast, t]
  )

  const handleCopyFileSnippet = useCallback(
    async (targetPath: string) => {
      const snippet = await readTextSnippet(targetPath)
      if (!snippet) return
      await copyWithToast(snippet, t('copiedText'))
    },
    [copyWithToast, readTextSnippet, t]
  )

  const resolveCreationDir = useCallback((): string | null => {
    if (!activeRoot) return null
    if (!selectedPath) return activeRoot
    const info = entryLookup.get(selectedPath)
    if (info?.isDir) return selectedPath
    const parent = parentDirOf(selectedPath)
    return parent || activeRoot
  }, [activeRoot, selectedPath, entryLookup])

  const startCreateInDir = useCallback(
    (dirPath: string, kind: 'file' | 'folder') => {
      if (activeRoot && dirPath.toLowerCase() !== activeRoot.toLowerCase()) {
        setExpandedDirs((prev) => {
          const next = new Set(prev)
          next.add(dirPath)
          return next
        })
        if (!listings[toListingKey(dirPath)]) {
          void loadDirIfNeeded(dirPath)
        }
      }
      setCreating({ parentPath: dirPath, kind })
    },
    [activeRoot, listings, loadDirIfNeeded]
  )

  const handleCommitCreate = useCallback(
    async (parentPath: string, kind: 'file' | 'folder', name: string) => {
      setCreating(null)
      try {
        const res =
          kind === 'file' ? await apiCreateFile(parentPath, name, reqCtx) : await apiCreateFolder(parentPath, name, reqCtx)
        await refreshTreeAndGit()
        setSelectedPath(res.path)
        if (kind === 'file') {
          openInAntigravityTab(res.path)
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), true)
      }
    },
    [reqCtx, refreshTreeAndGit, showToast]
  )

  const handleCommitRename = useCallback(
    async (targetPath: string, nextName: string) => {
      setRenamingPath(null)
      try {
        const res = await apiRenameEntry(targetPath, nextName, reqCtx)
        setExpandedDirs((prev) => {
          if (!prev.has(targetPath)) return prev
          const next = new Set(prev)
          next.delete(targetPath)
          next.add(res.newPath)
          return next
        })
        await refreshTreeAndGit()
        setSelectedPath(res.newPath)
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), true)
      }
    },
    [reqCtx, refreshTreeAndGit, showToast]
  )

  const handleRestore = useCallback(
    async (targetPath: string, prefer: 'trash' | 'git' = 'trash') => {
      try {
        await apiRestoreEntry(targetPath, prefer, reqCtx)
        await refreshTreeAndGit()
        setSelectedPath(targetPath)
        showToast(t('restoredItem', { name: baseNameOf(targetPath) }))
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), true)
      }
    },
    [reqCtx, refreshTreeAndGit, showToast, t]
  )

  const handleConfirmDelete = useCallback(
    async (targetPath: string) => {
      try {
        const res = await apiDeleteEntry(targetPath, reqCtx)
        setDeleteTarget(null)
        if (selectedPath === targetPath) {
          setSelectedPath(null)
        }
        await refreshTreeAndGit()
        if (res.trashed) {
          showToast(t('movedToTrash', { name: baseNameOf(targetPath) }), false, {
            label: t('undoBtn'),
            onClick: () => {
              setToast(null)
              void handleRestore(targetPath, 'trash')
            },
          })
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), true)
      }
    },
    [reqCtx, selectedPath, refreshTreeAndGit, showToast, t, handleRestore]
  )

  const selectSinglePath = useCallback((path: string | null) => {
    setSelectedPath(path)
    setSelectedPaths(path ? new Set([path]) : new Set())
    selectionAnchorRef.current = path
  }, [])

  const cutPathsSet = useMemo(
    () => (clipboard?.mode === 'cut' ? new Set(clipboard.paths) : new Set<string>()),
    [clipboard]
  )

  const resolveClipboardTargets = useCallback(
    (explicitPath?: string): string[] => {
      const candidates =
        explicitPath && !selectedPaths.has(explicitPath)
          ? [explicitPath]
          : selectedPaths.size > 0
            ? Array.from(selectedPaths)
            : explicitPath
              ? [explicitPath]
              : selectedPath
                ? [selectedPath]
                : []
      const clean = candidates.filter((p) => !entryLookupRef.current.get(p)?.deleted)
      // Drop children whose ancestor directory is also selected
      const sorted = [...clean].sort((a, b) => a.length - b.length)
      const topOnly: string[] = []
      for (const p of sorted) {
        const key = toListingKey(p)
        if (!topOnly.some((anc) => key.startsWith(`${toListingKey(anc)}/`))) {
          topOnly.push(p)
        }
      }
      return topOnly
    },
    [selectedPaths, selectedPath]
  )

  const handleSetClipboard = useCallback(
    (mode: 'copy' | 'cut', explicitPath?: string) => {
      const targets = resolveClipboardTargets(explicitPath)
      if (targets.length === 0) return
      setClipboard({ mode, paths: targets })
      showToast(
        mode === 'cut'
          ? t('copiedToClipboardCut', { count: targets.length })
          : t('copiedToClipboardCopy', { count: targets.length })
      )
    },
    [resolveClipboardTargets, showToast, t]
  )

  const handlePasteIntoDir = useCallback(
    async (destDir: string) => {
      if (!clipboard || clipboard.paths.length === 0) return
      try {
        const res =
          clipboard.mode === 'cut'
            ? await apiMoveEntries(clipboard.paths, destDir, reqCtx)
            : await apiCopyEntries(clipboard.paths, destDir, reqCtx)

        if (activeRoot && destDir.toLowerCase() !== activeRoot.toLowerCase()) {
          setExpandedDirs((prev) => {
            if (prev.has(destDir)) return prev
            const next = new Set(prev)
            next.add(destDir)
            return next
          })
        }
        if (clipboard.mode === 'cut') {
          setClipboard(null)
        }
        await refreshTreeAndGit()
        if (res.results.length > 0) {
          selectSinglePath(res.results[0]!.destPath)
        }
        showToast(t('pastedItems', { count: res.results.length }))
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), true)
      }
    },
    [clipboard, reqCtx, activeRoot, refreshTreeAndGit, selectSinglePath, showToast, t]
  )

  const handleDuplicate = useCallback(
    async (targetPath: string) => {
      if (entryLookupRef.current.get(targetPath)?.deleted) return
      try {
        const res = await apiDuplicateEntry(targetPath, reqCtx)
        await refreshTreeAndGit()
        selectSinglePath(res.destPath)
        showToast(t('duplicatedItem', { name: baseNameOf(res.destPath) }))
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), true)
      }
    },
    [reqCtx, refreshTreeAndGit, selectSinglePath, showToast, t]
  )

  const handleCopyAbsolutePath = useCallback(
    async (targetPath: string) => {
      await copyWithToast(targetPath, t('copiedText'))
    },
    [copyWithToast, t]
  )

  const handleCopyRelativePath = useCallback(
    async (targetPath: string) => {
      if (!activeRoot) return
      const rel = normalizeSeparators(toRelativePath(activeRoot, targetPath))
      await copyWithToast(rel, t('copiedText'))
    },
    [activeRoot, copyWithToast, t]
  )

  const handleReveal = useCallback(
    async (targetPath: string) => {
      try {
        await apiRevealEntry(targetPath, reqCtx)
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), true)
      }
    },
    [reqCtx, showToast]
  )

  const handleSelectAndClick = useCallback(
    (path: string, isDir: boolean, e: React.MouseEvent) => {
      if (Date.now() < suppressNextClickUntilRef.current) {
        return
      }

      if (e.shiftKey) {
        const anchor = selectionAnchorRef.current || selectedPath
        const anchorIdx = anchor ? visibleItems.findIndex((item) => item.path === anchor) : -1
        const targetIdx = visibleItems.findIndex((item) => item.path === path)
        if (anchorIdx !== -1 && targetIdx !== -1) {
          const start = Math.min(anchorIdx, targetIdx)
          const end = Math.max(anchorIdx, targetIdx)
          const range = new Set(visibleItems.slice(start, end + 1).map((item) => item.path))
          setSelectedPaths(range)
          setSelectedPath(path)
          return
        }
      }

      if (e.ctrlKey || e.metaKey) {
        setSelectedPaths((prev) => {
          const next = new Set(prev)
          if (selectedPath && !next.has(selectedPath)) {
            next.add(selectedPath)
          }
          if (next.has(path)) {
            next.delete(path)
          } else {
            next.add(path)
          }
          return next
        })
        setSelectedPath(path)
        selectionAnchorRef.current = path
        return
      }

      selectSinglePath(path)
      if (isDir) {
        toggleDir(path)
      } else if (options.singleClickAction === 'mention') {
        void handleCopyMention(path)
      }
    },
    [selectedPath, visibleItems, selectSinglePath, toggleDir, options.singleClickAction, handleCopyMention]
  )

  const resolveDragEntriesForRow = useCallback(
    (path: string, isDir: boolean): DragOutEntry[] => {
      if (selectedPaths.size > 1 && selectedPaths.has(path)) {
        const ordered: DragOutEntry[] = []
        const seen = new Set<string>()
        for (const item of visibleItems) {
          if (selectedPaths.has(item.path) && !seen.has(item.path)) {
            seen.add(item.path)
            ordered.push({ path: item.path, isDir: item.isDir })
          }
        }
        for (const p of selectedPaths) {
          if (!seen.has(p)) {
            seen.add(p)
            const info = entryLookup.get(p)
            ordered.push({ path: p, isDir: p === path ? isDir : Boolean(info?.isDir) })
          }
        }
        if (ordered.length > 0) return ordered
      }
      return [{ path, isDir }]
    },
    [selectedPaths, visibleItems, entryLookup]
  )

  const beginNativeOsDrag = useCallback(
    async (entries: DragOutEntry[]) => {
      const paths = entries.map((item) => item.path).filter(Boolean)
      if (paths.length === 0) return

      nativeDragAbortRef.current?.abort()
      const controller = new AbortController()
      nativeDragAbortRef.current = controller

      activeNativeDragRef.current = true
      setDropRootActive(false)
      setDropTargetPath(null)
      setDraggingPaths(paths)

      const label = paths.length === 1 ? baseNameOf(paths[0]!) : `${paths.length} items`
      try {
        await apiStartNativeDrag(paths, label, reqCtx, controller.signal)
      } catch (err) {
        if (!controller.signal.aborted) {
          const msg = err instanceof Error ? err.message : String(err)
          if (msg) showToast(msg, true)
        }
      } finally {
        ignoreExternalDropUntilRef.current = Date.now() + 300
        activeNativeDragRef.current = false
        setDraggingPaths([])
        if (nativeDragAbortRef.current === controller) {
          nativeDragAbortRef.current = null
        }
      }
    },
    [reqCtx, showToast]
  )

  const handlePointerDownRow = useCallback(
    (e: React.PointerEvent, path: string, isDir: boolean) => {
      if (!nativeDragEnabled || !activeRoot) return
      if (e.button !== 0 || (e.buttons & 1) !== 1) return
      if (renamingPath || creating || deleteTarget || preview || contextMenu || emptyContextMenu) return
      const targetEl = e.target as HTMLElement | null
      if (targetEl?.closest('button, input, textarea, select, a, [data-no-drag]')) return

      const startX = e.clientX
      const startY = e.clientY
      const pointerId = e.pointerId
      let settled = false

      const cleanup = () => {
        if (settled) return
        settled = true
        window.removeEventListener('pointermove', onMove, true)
        window.removeEventListener('pointerup', onEnd, true)
        window.removeEventListener('pointercancel', onEnd, true)
        window.removeEventListener('blur', onBlur)
      }

      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return
        if ((ev.buttons & 1) !== 1) {
          cleanup()
          return
        }
        const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY)
        if (dist < 4) return
        cleanup()
        try {
          window.getSelection()?.removeAllRanges()
        } catch {}
        suppressNextClickUntilRef.current = Date.now() + 300
        if (!selectedPaths.has(path)) {
          selectSinglePath(path)
        }
        const entries = resolveDragEntriesForRow(path, isDir)
        void beginNativeOsDrag(entries)
      }

      const onEnd = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return
        cleanup()
      }

      const onBlur = (ev: FocusEvent) => {
        if (ev.target === window) {
          cleanup()
        }
      }

      window.addEventListener('pointermove', onMove, true)
      window.addEventListener('pointerup', onEnd, true)
      window.addEventListener('pointercancel', onEnd, true)
      window.addEventListener('blur', onBlur)
    },
    [
      nativeDragEnabled,
      activeRoot,
      renamingPath,
      creating,
      deleteTarget,
      preview,
      contextMenu,
      emptyContextMenu,
      selectedPaths,
      selectSinglePath,
      resolveDragEntriesForRow,
      beginNativeOsDrag,
    ]
  )

  const handleDoubleClick = useCallback(
    (path: string, isDir: boolean) => {
      if (!isDir) {
        if (entryLookup.get(path)?.deleted) {
          void handleOpenQuickPreview(path, 'diff')
        } else {
          handleOpenInTab(path)
        }
      }
    },
    [entryLookup, handleOpenInTab, handleOpenQuickPreview]
  )

  const handleFocusRow = useCallback((path: string) => {
    const el = rowRefs.current.get(path)
    if (el) {
      el.focus({ preventScroll: true })
      el.scrollIntoView({ block: 'nearest' })
    }
  }, [])

  const registerRowRef = useCallback((path: string, el: HTMLDivElement | null) => {
    if (el) {
      rowRefs.current.set(path, el)
    } else {
      rowRefs.current.delete(path)
    }
  }, [])

  const handleKeyDown = useKeyboardNav({
    visibleItems,
    selectedPath,
    expandedDirs,
    disabled: Boolean(renamingPath || creating || deleteTarget || preview || optionsOpen),
    onSelect: selectSinglePath,
    onToggleDir: toggleDir,
    onActivateFile: (path) => {
      if (entryLookup.get(path)?.deleted) {
        void handleOpenQuickPreview(path, 'diff')
      } else {
        handleOpenInTab(path)
      }
    },
    onStartRename: (path) => {
      if (!entryLookup.get(path)?.deleted) setRenamingPath(path)
    },
    onStartDelete: (path) => {
      const info = entryLookup.get(path)
      if (info?.deleted) return
      setDeleteTarget({
        path,
        name: info?.name || baseNameOf(path),
        isDir: Boolean(info?.isDir),
      })
    },
    onCopy: () => handleSetClipboard('copy'),
    onCut: () => handleSetClipboard('cut'),
    onPaste: () => {
      const dir = resolveCreationDir()
      if (dir && clipboard) void handlePasteIntoDir(dir)
    },
    onDuplicate: (path) => void handleDuplicate(path),
    onClearClipboard: () => {
      if (clipboard) setClipboard(null)
    },
    onOpenSearch: () => setSearchOpen(true),
    onFocusPath: handleFocusRow,
  })

  const densityClass =
    options.density === 'compact'
      ? styles.densityCompact
      : options.density === 'relaxed'
        ? styles.densityRelaxed
        : styles.densityNormal

  const canAcceptExternalDrop = (dataTransfer: DataTransfer | null): boolean => {
    if (activeNativeDragRef.current) return false
    if (Date.now() < ignoreExternalDropUntilRef.current) return false
    return hasExternalFiles(dataTransfer)
  }

  const handleViewportDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!activeRoot || !canAcceptExternalDrop(e.dataTransfer)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    setDropRootActive(true)
  }

  const handleViewportDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    setDropRootActive(false)
    setDropTargetPath(null)
    if (!activeRoot || !canAcceptExternalDrop(e.dataTransfer)) return
    e.preventDefault()
    const { count, failed } = await uploadDroppedFiles(activeRoot, e.dataTransfer, reqCtx)
    await refreshTreeAndGit()
    showToast(
      failed > 0 ? t('uploadedPartial', { count, failed }) : t('uploadedCount', { count }),
      failed > 0 && count === 0
    )
  }

  const handleDropOnDir = async (e: React.DragEvent, dirPath: string) => {
    if (!canAcceptExternalDrop(e.dataTransfer)) return
    e.preventDefault()
    e.stopPropagation()
    setDropRootActive(false)
    setDropTargetPath(null)
    const { count, failed } = await uploadDroppedFiles(dirPath, e.dataTransfer, reqCtx)
    await refreshTreeAndGit()
    showToast(
      failed > 0 ? t('uploadedPartial', { count, failed }) : t('uploadedCount', { count }),
      failed > 0 && count === 0
    )
  }

  const isCreatingAtRoot =
    creating !== null && activeRoot !== null && creating.parentPath.toLowerCase() === activeRoot.toLowerCase()

  const renderLoadErrorState = (errorText: string) => (
    <div className={styles.emptyState}>
      <div>{t('loadFailed', { error: errorText })}</div>
      <div style={{ marginTop: 10 }}>
        <button
          type="button"
          className={styles.btn}
          onClick={() => {
            setTreeError(null)
            if (activeRoot) {
              void refreshTreeAndGit(activeRoot, [activeRoot])
            } else {
              setReloadNonce((n) => n + 1)
            }
          }}
        >
          {t('retry')}
        </button>
      </div>
    </div>
  )

  const handleOpenHistoricalDiff = useCallback((title: string, relPath: string, diffText: string) => {
    const lines = diffText.split(/\r?\n/)
    let additions = 0
    let deletions = 0
    for (const l of lines) {
      if (l.startsWith('+') && !l.startsWith('+++')) additions++
      else if (l.startsWith('-') && !l.startsWith('---')) deletions++
    }
    setPreview({
      path: title,
      relativePath: relPath,
      loading: false,
      error: null,
      data: null,
      isDeleted: true,
      hasGitChange: true,
      initialTab: 'diff',
      initialRange: null,
      diff: {
        loading: false,
        error: null,
        data: {
          isRepo: true,
          untracked: false,
          binary: false,
          truncated: false,
          additions,
          deletions,
          diff: diffText,
        },
      },
    })
  }, [])

  return (
    <div
      ref={rootRef}
      className={`${styles.root} ${densityClass}`}
      data-motion={options.enableMotion ? 'on' : 'off'}
      style={{ '--explorer-scale': options.scale } as React.CSSProperties}
      onKeyDown={handleKeyDown}
      tabIndex={-1}
    >
      <ExplorerHeader
        activeTab={activeTab}
        onSelectTab={(tab) => {
          if (tab === 'search') setSearchMounted(true)
          if (tab === 'git') setGitMounted(true)
          if (tab === 'tasks') setTasksMounted(true)
          if (tab === 'tools') setToolsMounted(true)
          setActiveTab(tab)
        }}
        roots={roots}
        activeRoot={activeRoot}
        onSelectRoot={(r) => setActiveRoot(r)}
        git={git}
        showGitBadges={options.showGitBadges}
        liveConnected={liveConnected}
        searchOpen={searchOpen}
        changedOnly={changedOnly}
        changedCount={changedCount}
        runningTaskCount={runningTaskCount}
        optionsOpen={optionsOpen}
        onNewFile={() => {
          const dir = resolveCreationDir()
          if (dir) startCreateInDir(dir, 'file')
        }}
        onNewFolder={() => {
          const dir = resolveCreationDir()
          if (dir) startCreateInDir(dir, 'folder')
        }}
        onToggleSearch={() => {
          setSearchOpen((prev) => {
            if (prev) setSearchQuery('')
            return !prev
          })
        }}
        onToggleChangedOnly={() => void handleToggleChangedOnly()}
        onCollapseAll={handleCollapseAll}
        onRefresh={() => {
          void refreshTreeAndGit()
          setGitRefreshSeq((n) => n + 1)
        }}
        onToggleOptions={(el) => {
          setOptionsAnchorRect(el.getBoundingClientRect())
          setOptionsOpen((prev) => !prev)
        }}
      />

      {searchMounted && (
        <div
          className={styles.tabPaneKeepAlive}
          style={{ display: activeTab === 'search' ? 'flex' : 'none' }}
        >
          <SearchView
            activeRoot={activeRoot}
            requestCtx={reqCtx}
            includeHidden={options.showHiddenFiles}
            refreshSeq={gitRefreshSeq}
            onFilesMutated={() => {
              void refreshTreeAndGit()
              setGitRefreshSeq((n) => n + 1)
            }}
            onOpenFile={(absPath, mode, range) => void handleOpenQuickPreview(absPath, mode, range)}
          />
        </div>
      )}

      {gitMounted && (
        <div
          className={styles.tabPaneKeepAlive}
          style={{ display: activeTab === 'git' ? 'flex' : 'none' }}
        >
          <GitView
            activeRoot={activeRoot}
            requestCtx={reqCtx}
            refreshSeq={gitRefreshSeq}
            onGitMutated={() => void refreshTreeAndGit()}
            onOpenFile={(absPath, mode) => void handleOpenQuickPreview(absPath, mode)}
            onOpenHistoricalDiff={handleOpenHistoricalDiff}
          />
        </div>
      )}

      {tasksMounted && (
        <div
          className={styles.tabPaneKeepAlive}
          style={{ display: activeTab === 'tasks' ? 'flex' : 'none' }}
        >
          <TasksView
            activeRoot={activeRoot}
            requestCtx={reqCtx}
            refreshSeq={gitRefreshSeq}
            onRunningCountChange={setRunningTaskCount}
          />
        </div>
      )}

      {toolsMounted && (
        <div
          className={styles.tabPaneKeepAlive}
          style={{ display: activeTab === 'tools' ? 'flex' : 'none' }}
        >
          <ToolsView
            activeRoot={activeRoot}
            requestCtx={reqCtx}
            refreshSeq={gitRefreshSeq}
            onOpenFile={(absPath, mode, range) => void handleOpenQuickPreview(absPath, mode, range)}
          />
        </div>
      )}

      <div
        className={styles.tabPaneKeepAlive}
        style={{ display: activeTab === 'files' ? 'flex' : 'none' }}
      >
          {searchPresence.mounted && (
        <div className={`${styles.searchRegion} ${searchPresence.closing ? styles.searchRegionClosing : ''}`}>
          <ExplorerSearch
            query={searchQuery}
            mode={searchMode}
            caseSensitive={searchCaseSensitive}
            respectGitignore={searchRespectGitignore}
            fileGlob={searchFileGlob}
            matchCount={searchMode === 'content' ? contentMatches.length : searchMatches.length}
            filesSearched={searchMode === 'content' ? contentFilesSearched : undefined}
            truncated={searchTruncated}
            loading={searchLoading}
            onChange={setSearchQuery}
            onChangeMode={setSearchMode}
            onToggleCaseSensitive={() => setSearchCaseSensitive((v) => !v)}
            onToggleRespectGitignore={() => setSearchRespectGitignore((v) => !v)}
            onChangeFileGlob={setSearchFileGlob}
            onClose={() => {
              setSearchOpen(false)
              setSearchQuery('')
            }}
          />
        </div>
      )}

      <div
        className={`${styles.treeViewport} ${dropRootActive ? styles.treeViewportDropRoot : ''}`}
        role="tree"
        onContextMenu={(e) => {
          if (e.target === e.currentTarget && activeRoot) {
            e.preventDefault()
            setContextMenu(null)
            setEmptyContextMenu({ x: e.clientX, y: e.clientY })
          }
        }}
        onDragOver={handleViewportDragOver}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDropRootActive(false)
        }}
        onDrop={handleViewportDrop}
      >
        {!activeRoot ? (
          treeError ? (
            renderLoadErrorState(treeError)
          ) : (
            <div className={styles.emptyState}>{workspaceReady ? t('noWorkspace') : t('loading')}</div>
          )
        ) : searchOpen && searchQuery.trim() ? (
          searchMode === 'content' ? (
            contentMatches.length === 0 && !searchLoading ? (
              <div className={styles.emptyState}>{t('noSearchResults')}</div>
            ) : (
              groupedContentMatches.map((group) => (
                <div key={group.path} className={styles.contentGroup}>
                  <ExplorerRow
                    path={group.path}
                    name={group.name}
                    isDir={false}
                    depth={0}
                    selected={selectedPath === group.path || selectedPaths.has(group.path)}
                    dragging={draggingPathSet.has(group.path)}
                    nativeDragEnabled={nativeDragEnabled}
                    subPathText={
                      group.relativePath.includes('/')
                        ? group.relativePath.slice(0, group.relativePath.lastIndexOf('/'))
                        : undefined
                    }
                    gitCode={
                      options.showGitBadges ? lookupGitStatus(group.path, rawGitStatusMap, gitDirPrefixes) : undefined
                    }
                    renaming={renamingPath === group.path}
                    rootPath={activeRoot}
                    onSelectAndClick={handleSelectAndClick}
                    onDoubleClick={(p) => handleOpenInTab(p)}
                    onContextMenu={(e, p, isDir) => {
                      e.preventDefault()
                      e.stopPropagation()
                      setEmptyContextMenu(null)
                      if (!selectedPaths.has(p)) {
                        selectSinglePath(p)
                      } else {
                        setSelectedPath(p)
                      }
                      setContextMenu({ x: e.clientX, y: e.clientY, path: p, isDir })
                    }}
                    onCommitRename={(p, n) => void handleCommitRename(p, n)}
                    onCancelRename={() => setRenamingPath(null)}
                    onCopyMention={(p) => void handleCopyMention(p)}
                    onQuickPreview={(p) => void handleOpenQuickPreview(p)}
                    onPointerDownRow={handlePointerDownRow}
                    onDragStartRow={(e, p, isDir) =>
                      writeDragOutEntries(e.dataTransfer, activeRoot, resolveDragEntriesForRow(p, isDir))
                    }
                    rowRefCallback={registerRowRef}
                  />
                  {group.items.map((m) => (
                    <button
                      key={`${m.path}:${m.line}:${m.column}`}
                      type="button"
                      className={styles.contentMatchRow}
                      onClick={() => void handleOpenQuickPreview(m.path, 'code', { start: m.line, end: m.line })}
                      title={`${m.relativePath}:${m.line}`}
                    >
                      <span className={styles.contentMatchLineNum}>{m.line}</span>
                      <span className={styles.contentMatchSnippet}>
                        {highlightLineMatch(m.lineText.trimStart(), searchQuery, searchCaseSensitive)}
                      </span>
                    </button>
                  ))}
                </div>
              ))
            )
          ) : searchMatches.length === 0 && !searchLoading ? (
            <div className={styles.emptyState}>{t('noSearchResults')}</div>
          ) : (
            searchMatches.map((match) => (
              <ExplorerRow
                key={match.path}
                path={match.path}
                name={match.name}
                isDir={match.isDir}
                depth={0}
                expanded={expandedDirs.has(match.path)}
                selected={selectedPath === match.path || selectedPaths.has(match.path)}
                dragging={draggingPathSet.has(match.path)}
                nativeDragEnabled={nativeDragEnabled}
                hidden={match.hidden}
                subPathText={
                  match.relativePath.includes('/')
                    ? match.relativePath.slice(0, match.relativePath.lastIndexOf('/'))
                    : undefined
                }
                gitCode={
                  options.showGitBadges ? lookupGitStatus(match.path, rawGitStatusMap, gitDirPrefixes) : undefined
                }
                renaming={renamingPath === match.path}
                rootPath={activeRoot}
                onSelectAndClick={handleSelectAndClick}
                onDoubleClick={(p, isDir) => {
                  if (isDir) {
                    setSearchOpen(false)
                    setSearchQuery('')
                    toggleDir(p, true)
                    selectSinglePath(p)
                  } else {
                    handleOpenInTab(p)
                  }
                }}
                onContextMenu={(e, p, isDir) => {
                  e.preventDefault()
                  e.stopPropagation()
                  setEmptyContextMenu(null)
                  if (!selectedPaths.has(p)) {
                    selectSinglePath(p)
                  } else {
                    setSelectedPath(p)
                  }
                  setContextMenu({ x: e.clientX, y: e.clientY, path: p, isDir })
                }}
                onCommitRename={(p, n) => void handleCommitRename(p, n)}
                onCancelRename={() => setRenamingPath(null)}
                onCopyMention={(p) => void handleCopyMention(p)}
                onQuickPreview={(p) => void handleOpenQuickPreview(p)}
                onPointerDownRow={handlePointerDownRow}
                onDragStartRow={(e, p, isDir) =>
                  writeDragOutEntries(e.dataTransfer, activeRoot, resolveDragEntriesForRow(p, isDir))
                }
                rowRefCallback={registerRowRef}
              />
            ))
          )
        ) : (
          <>
            {isCreatingAtRoot && creating && (
              <InlineCreateRow
                depth={0}
                kind={creating.kind}
                onCommit={(name) => void handleCommitCreate(activeRoot, creating.kind, name)}
                onCancel={() => setCreating(null)}
              />
            )}

            {!rootListing ? (
              treeError ? (
                renderLoadErrorState(treeError)
              ) : (
                <div className={styles.emptyState}>{t('loading')}</div>
              )
            ) : visibleRootEntries.length === 0 && !isCreatingAtRoot ? (
              changedOnly ? (
                <div className={styles.emptyState}>
                  <div>{t('gitNoChangedFiles')}</div>
                  <div style={{ marginTop: 10 }}>
                    <button type="button" className={styles.btn} onClick={disableChangedOnly}>
                      {t('gitShowAllFiles')}
                    </button>
                  </div>
                </div>
              ) : (
                <div className={styles.emptyState}>{t('emptyFolder')}</div>
              )
            ) : (
              visibleRootEntries.map((entry) => (
                <TreeNode
                  key={entry.path}
                  entry={entry}
                  depth={0}
                  rootPath={activeRoot}
                  listings={listings}
                  expandedDirs={expandedDirs}
                  selectedPath={selectedPath}
                  selectedPaths={selectedPaths}
                  cutPaths={cutPathsSet}
                  draggingPaths={draggingPathSet}
                  nativeDragEnabled={nativeDragEnabled}
                  renamingPath={renamingPath}
                  creating={creating}
                  dropTargetPath={dropTargetPath}
                  showHiddenFiles={options.showHiddenFiles}
                  compactFolders={options.compactFolders}
                  showGitBadges={options.showGitBadges}
                  changedOnly={changedOnly}
                  enableMotion={options.enableMotion}
                  gitStatusMap={gitStatusMap}
                  rawGitStatusMap={rawGitStatusMap}
                  gitDirPrefixes={gitDirPrefixes}
                  virtualDeletedByParent={virtualDeletedByParent}
                  onSelectAndClick={handleSelectAndClick}
                  onDoubleClick={handleDoubleClick}
                  onContextMenu={(e, p, isDir) => {
                    e.preventDefault()
                    e.stopPropagation()
                    setEmptyContextMenu(null)
                    if (!selectedPaths.has(p)) {
                      selectSinglePath(p)
                    } else {
                      setSelectedPath(p)
                    }
                    setContextMenu({ x: e.clientX, y: e.clientY, path: p, isDir })
                  }}
                  onCommitRename={(p, n) => void handleCommitRename(p, n)}
                  onCancelRename={() => setRenamingPath(null)}
                  onCommitCreate={(parentPath, kind, name) => void handleCommitCreate(parentPath, kind, name)}
                  onCancelCreate={() => setCreating(null)}
                  onCopyMention={(p) => void handleCopyMention(p)}
                  onQuickPreview={(p) => void handleOpenQuickPreview(p)}
                  onPointerDownRow={handlePointerDownRow}
                  onDragStartRow={(e, p, isDir) =>
                    writeDragOutEntries(e.dataTransfer, activeRoot, resolveDragEntriesForRow(p, isDir))
                  }
                  onDragOverDir={(e, p) => {
                    if (!canAcceptExternalDrop(e.dataTransfer)) return
                    e.preventDefault()
                    e.stopPropagation()
                    e.dataTransfer.dropEffect = 'copy'
                    setDropRootActive(false)
                    setDropTargetPath(p)
                  }}
                  onDragLeaveDir={(e, p) => {
                    e.stopPropagation()
                    setDropTargetPath((cur) => (cur === p ? null : cur))
                  }}
                  onDropOnDir={(e, p) => void handleDropOnDir(e, p)}
                  rowRefCallback={registerRowRef}
                />
              ))
            )}

            {rootListing?.truncated && <div className={styles.truncatedBanner}>{t('truncatedWarning')}</div>}
          </>
        )}

        {dropRootActive && <div className={styles.dropBanner}>{t('dropHereHint')}</div>}
        {draggingPaths.length > 0 && (
          <div className={styles.dragBanner}>
            {draggingPaths.length === 1
              ? t('draggingItem', { name: baseNameOf(draggingPaths[0]!) })
              : t('draggingItems', { count: draggingPaths.length })}
          </div>
        )}
      </div>
      </div>

      <ExplorerContextMenu
        menu={contextMenu}
        menuHasGitChange={Boolean(
          contextMenu && !contextMenu.isDir && lookupGitStatus(contextMenu.path, rawGitStatusMap, gitDirPrefixes)
        )}
        menuIsDeleted={Boolean(contextMenu && entryLookup.get(contextMenu.path)?.deleted)}
        canPaste={Boolean(clipboard && clipboard.paths.length > 0)}
        enableMotion={options.enableMotion}
        onClose={() => setContextMenu(null)}
        onOpenTab={handleOpenInTab}
        onQuickPreview={(p) => void handleOpenQuickPreview(p)}
        onQuickDiff={(p) => void handleOpenQuickPreview(p, 'diff')}
        onRestore={(p) => void handleRestore(p, 'trash')}
        onCut={(p) => handleSetClipboard('cut', p)}
        onCopy={(p) => handleSetClipboard('copy', p)}
        onPaste={(p, isDir) => {
          const destDir = isDir ? p : parentDirOf(p) || activeRoot
          if (destDir) void handlePasteIntoDir(destDir)
        }}
        onDuplicate={(p) => void handleDuplicate(p)}
        onCopyPath={(p) => void handleCopyAbsolutePath(p)}
        onCopyRelativePath={(p) => void handleCopyRelativePath(p)}
        onCopyMention={(p) => void handleCopyMention(p)}
        onCopySnippet={(p) => void handleCopyFileSnippet(p)}
        onNewFileInDir={(dir) => startCreateInDir(dir, 'file')}
        onNewFolderInDir={(dir) => startCreateInDir(dir, 'folder')}
        onRename={(p) => setRenamingPath(p)}
        onDelete={(p, isDir) => {
          const info = entryLookup.get(p)
          setDeleteTarget({ path: p, name: info?.name || baseNameOf(p), isDir })
        }}
        onReveal={(p) => void handleReveal(p)}
      />

      <ExplorerEmptyContextMenu
        menu={emptyContextMenu}
        showHiddenFiles={options.showHiddenFiles}
        canPaste={Boolean(clipboard && clipboard.paths.length > 0)}
        enableMotion={options.enableMotion}
        onClose={() => setEmptyContextMenu(null)}
        onNewFile={() => activeRoot && startCreateInDir(activeRoot, 'file')}
        onNewFolder={() => activeRoot && startCreateInDir(activeRoot, 'folder')}
        onPaste={() => activeRoot && void handlePasteIntoDir(activeRoot)}
        onRefresh={() => void refreshTreeAndGit()}
        onCollapseAll={handleCollapseAll}
        onToggleHidden={() => onUpdateOptions({ ...options, showHiddenFiles: !options.showHiddenFiles })}
        onRevealRoot={() => activeRoot && void handleReveal(activeRoot)}
      />

      <ExplorerOptionsModal
        open={optionsOpen}
        anchorRect={optionsAnchorRect}
        options={options}
        onChange={onUpdateOptions}
        onClose={() => setOptionsOpen(false)}
      />

      <ExplorerDeleteModal
        target={deleteTarget}
        enableMotion={options.enableMotion}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
      />

      <FilePreviewModal
        preview={preview}
        activeRoot={activeRoot}
        requestCtx={reqCtx}
        enableMotion={options.enableMotion}
        onClose={() => setPreview(null)}
        onRequestDiff={(p) => void handleRequestPreviewDiff(p)}
        onFileSaved={(savedPath, savedText, mtimeMs) => {
          setPreview((prev) =>
            prev && prev.path === savedPath && prev.data
              ? {
                  ...prev,
                  hasGitChange: true,
                  diff: null,
                  data: {
                    ...prev.data,
                    text: savedText,
                    size: new Blob([savedText]).size,
                    mtimeMs,
                  },
                }
              : prev
          )
          void refreshTreeAndGit()
          setGitRefreshSeq((n) => n + 1)
        }}
        onReloadFile={(p) => void handleOpenQuickPreview(p, 'edit')}
      />

      {toastPresence.mounted && activeToast && (
        <div
          className={`${styles.toast} ${activeToast.isError ? styles.toastError : ''} ${activeToast.actionLabel ? styles.toastInteractive : ''} ${toastPresence.closing ? styles.toastClosing : ''}`}
        >
          <span>{activeToast.text}</span>
          {activeToast.actionLabel && activeToast.onAction && (
            <button type="button" className={styles.toastActionBtn} onClick={activeToast.onAction}>
              {activeToast.actionLabel}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

export function ExplorerView() {
  const [options, setOptions] = useState<ExplorerOptions>(() => loadExplorerOptions())

  useEffect(() => {
    let cancelled = false
    fetchServerOptions()
      .then((remote) => {
        if (cancelled || !remote) return
        setOptions((prev) => {
          const merged: ExplorerOptions = {
            scale:
              typeof remote.scale === 'number' && Number.isFinite(remote.scale)
                ? Math.max(0.75, Math.min(1.35, Math.round(remote.scale * 100) / 100))
                : prev.scale,
            density: remote.density === 'compact' || remote.density === 'relaxed' ? remote.density : 'normal',
            enableMotion: typeof remote.enableMotion === 'boolean' ? remote.enableMotion : prev.enableMotion,
            showHiddenFiles:
              typeof remote.showHiddenFiles === 'boolean' ? remote.showHiddenFiles : prev.showHiddenFiles,
            showGitBadges: typeof remote.showGitBadges === 'boolean' ? remote.showGitBadges : prev.showGitBadges,
            compactFolders:
              typeof remote.compactFolders === 'boolean' ? remote.compactFolders : prev.compactFolders,
            singleClickAction: remote.singleClickAction === 'mention' ? 'mention' : 'select',
            language:
              remote.language === 'en' ||
              remote.language === 'id' ||
              remote.language === 'zh' ||
              remote.language === 'auto'
                ? remote.language
                : prev.language,
          }
          saveExplorerOptions(merged)
          return merged
        })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  const updateOptions = useCallback((next: ExplorerOptions) => {
    setOptions(next)
    saveExplorerOptions(next)
    void apiSaveServerOptions(next as unknown as Record<string, unknown>).catch(() => {})
  }, [])

  return (
    <ExplorerI18nProvider language={options.language}>
      <ExplorerInner options={options} onUpdateOptions={updateOptions} />
    </ExplorerI18nProvider>
  )
}
