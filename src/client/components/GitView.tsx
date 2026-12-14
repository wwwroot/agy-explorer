import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import styles from '../explorer.module.css'
import {
  apiGitCommit,
  apiGitDiscard,
  apiGitGenerateMessage,
  apiGitPush,
  apiGitStage,
  apiGitStashApply,
  apiGitStashDrop,
  apiGitStashPop,
  apiGitStashPush,
  apiGitSync,
  apiGitUndoLastCommit,
  apiGitUnstage,
  fetchAllGitScmStates,
  fetchGitAiSession,
  type GitScmFileEntry,
  type GitScmState,
  type GitStashEntry,
  type RequestContext,
} from '../utils/api'
import { FileIcon } from '../utils/file-icons'
import { GitCommitGraph } from './GitCommitGraph'

interface GitViewProps {
  activeRoot: string | null
  requestCtx: RequestContext
  refreshSeq: number
  onGitMutated: () => void
  onOpenFile: (absPath: string, mode: 'edit' | 'diff') => void
  onOpenHistoricalDiff: (title: string, relPath: string, diffText: string) => void
}

type CommitActionMode = 'commit-push' | 'commit' | 'commit-sync' | 'amend'

function splitDirAndName(relPath: string): { name: string; dir: string } {
  const norm = relPath.replace(/\\/g, '/')
  const idx = norm.lastIndexOf('/')
  if (idx === -1) return { name: norm, dir: '' }
  return { name: norm.slice(idx + 1), dir: norm.slice(0, idx) }
}

function statusClass(status: string): string {
  switch (status) {
    case 'M':
      return styles.gitM
    case 'A':
    case '?':
      return styles.gitU
    case 'U':
      return styles.gitConflict
    case 'D':
      return styles.gitD
    case 'R':
    case 'C':
      return styles.gitR
    default:
      return ''
  }
}

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      className={`${styles.gitChevronSvg} ${open ? styles.chevronOpen : ''}`}
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M6 4L10 8L6 12"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function SparklesIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M6.5 2L7.7 5.3L11 6.5L7.7 7.7L6.5 11L5.3 7.7L2 6.5L5.3 5.3L6.5 2Z"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
      <path
        d="M11.8 9.2L12.4 10.9L14.1 11.5L12.4 12.1L11.8 13.8L11.2 12.1L9.5 11.5L11.2 10.9L11.8 9.2Z"
        fill="currentColor"
      />
    </svg>
  )
}

function AutoGrowMessageInput({
  value,
  placeholder,
  disabled,
  hasText,
  onChange,
  onSubmitShortcut,
}: {
  value: string
  placeholder: string
  disabled: boolean
  hasText: boolean
  onChange: (next: string) => void
  onSubmitShortcut: () => void
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.max(30, el.scrollHeight)}px`
  }, [value])

  return (
    <textarea
      ref={ref}
      className={`${styles.gitMessageInput} ${hasText ? styles.gitMessageInputCompactBtn : ''}`}
      rows={1}
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault()
          onSubmitShortcut()
        }
      }}
      disabled={disabled}
    />
  )
}

export function GitView({
  activeRoot,
  requestCtx,
  refreshSeq,
  onGitMutated,
  onOpenFile,
  onOpenHistoricalDiff,
}: GitViewProps) {
  const [repos, setRepos] = useState<GitScmState[]>([])
  const [loading, setLoading] = useState(false)
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false)
  const [busyRepo, setBusyRepo] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [messagesByRepo, setMessagesByRepo] = useState<Record<string, string>>({})
  const [commitModeByRepo, setCommitModeByRepo] = useState<Record<string, CommitActionMode>>({})
  const [commitMenuState, setCommitMenuState] = useState<{
    repoRoot: string
    top: number
    right: number
    openUp: boolean
  } | null>(null)
  const [generatingRepo, setGeneratingRepo] = useState<string | null>(null)
  const [aiFilesByRepo, setAiFilesByRepo] = useState<Record<string, string[]>>({})
  const [expandedRepos, setExpandedRepos] = useState<Record<string, boolean>>({})
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})

  const [changesSectionOpen, setChangesSectionOpen] = useState(true)
  const [graphSectionOpen, setGraphSectionOpen] = useState(false)
  const [graphRepoRoot, setGraphRepoRoot] = useState<string>('')
  const [graphRefreshSeq, setGraphRefreshSeq] = useState(0)

  const showNotice = useCallback((msg: string) => {
    setNotice(msg)
    window.setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 3000)
  }, [])

  const loadAllRepos = useCallback(async () => {
    if (!activeRoot) return
    setLoading(true)
    try {
      const list = await fetchAllGitScmStates(activeRoot, requestCtx)
      setRepos(list)
      setError(null)
      if (list.length > 0) {
        setGraphRepoRoot((prev) => (prev && list.some((r) => r.repoRoot === prev) ? prev : list[0].repoRoot))
        void Promise.all(
          list.map(async (r) => {
            try {
              const session = await fetchGitAiSession(r.repoRoot, requestCtx)
              return [r.repoRoot, session.available ? session.files : []] as const
            } catch {
              return [r.repoRoot, [] as string[]] as const
            }
          })
        ).then((entries) => {
          setAiFilesByRepo(Object.fromEntries(entries))
        })
      } else {
        setAiFilesByRepo({})
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
      setHasLoadedOnce(true)
    }
  }, [activeRoot, requestCtx])

  useEffect(() => {
    void loadAllRepos()
  }, [loadAllRepos, refreshSeq])

  useEffect(() => {
    if (!commitMenuState) return
    const close = () => setCommitMenuState(null)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('click', close)
    window.addEventListener('keydown', onKey)
    window.addEventListener('scroll', close, true)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', close, true)
    }
  }, [commitMenuState])

  const anyExpanded = repos.some((r) => Boolean(expandedRepos[r.repoRoot]))

  const handleToggleExpandAllRepos = () => {
    if (!changesSectionOpen) {
      setChangesSectionOpen(true)
    }
    if (anyExpanded) {
      setExpandedRepos({})
    } else {
      const nextRepos: Record<string, boolean> = {}
      for (const r of repos) {
        nextRepos[r.repoRoot] = true
      }
      setExpandedRepos(nextRepos)
      setCollapsedGroups({})
    }
  }

  const runRepoAction = useCallback(
    async (repoRoot: string, fn: () => Promise<void>, refreshGraph = false) => {
      if (busyRepo) return
      setBusyRepo(repoRoot)
      setError(null)
      try {
        await fn()
        await loadAllRepos()
        onGitMutated()
        if (refreshGraph) setGraphRefreshSeq((n) => n + 1)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusyRepo(null)
      }
    },
    [busyRepo, loadAllRepos, onGitMutated]
  )

  const handleGenerateMessage = useCallback(
    async (repo: GitScmState) => {
      if (generatingRepo) return
      setGeneratingRepo(repo.repoRoot)
      setError(null)
      try {
        const res = await apiGitGenerateMessage(repo.repoRoot, requestCtx)
        setMessagesByRepo((prev) => ({ ...prev, [repo.repoRoot]: res.message }))
        showNotice(
          res.source === 'antigravity'
            ? `Generated for ${repo.repoName} (Antigravity AI)`
            : `Generated for ${repo.repoName} (local summary)`
        )
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setGeneratingRepo(null)
      }
    },
    [generatingRepo, requestCtx, showNotice]
  )

  const handleCommitAction = useCallback(
    async (repo: GitScmState, explicitMode?: CommitActionMode) => {
      const mode = explicitMode ?? commitModeByRepo[repo.repoRoot] ?? 'commit-push'
      const msg = (messagesByRepo[repo.repoRoot] || '').trim()
      if (!msg) {
        setError(`Enter a commit message for ${repo.repoName} or click Generate.`)
        return
      }
      await runRepoAction(
        repo.repoRoot,
        async () => {
          await apiGitCommit(
            repo.repoRoot,
            msg,
            {
              amend: mode === 'amend',
              stageAllIfNone: repo.staged.length === 0,
            },
            requestCtx
          )
          setMessagesByRepo((prev) => ({ ...prev, [repo.repoRoot]: '' }))
          if (mode === 'commit-push') {
            await apiGitPush(repo.repoRoot, requestCtx)
            showNotice(`${repo.repoName}: Committed & pushed`)
          } else if (mode === 'commit-sync') {
            await apiGitSync(repo.repoRoot, requestCtx)
            showNotice(`${repo.repoName}: Committed & synced`)
          } else {
            showNotice(mode === 'amend' ? `${repo.repoName}: Amended` : `${repo.repoName}: Committed`)
          }
        },
        true
      )
    },
    [commitModeByRepo, messagesByRepo, runRepoAction, requestCtx, showNotice]
  )

  const handleDiscard = useCallback(
    (repo: GitScmState, entry: GitScmFileEntry) => {
      const isUntracked = entry.status === '?'
      const ok = window.confirm(
        isUntracked
          ? `Delete untracked file "${entry.path}" permanently?`
          : `Discard working tree changes in "${entry.path}"?`
      )
      if (!ok) return
      void runRepoAction(repo.repoRoot, () => apiGitDiscard(repo.repoRoot, entry.path, isUntracked, requestCtx))
    },
    [runRepoAction, requestCtx]
  )

  const handleUndoLastCommit = useCallback(
    (repo: GitScmState) => {
      const ok = window.confirm(
        `Undo last commit on "${repo.repoName}" (${repo.branch || 'HEAD'})? Changes will remain staged.`
      )
      if (!ok) return
      void runRepoAction(
        repo.repoRoot,
        async () => {
          await apiGitUndoLastCommit(repo.repoRoot, requestCtx)
          showNotice(`${repo.repoName}: Undid last commit`)
        },
        true
      )
    },
    [runRepoAction, requestCtx, showNotice]
  )

  const handleStashPush = useCallback(
    (repo: GitScmState) => {
      const customMsg = (messagesByRepo[repo.repoRoot] || '').trim()
      void runRepoAction(repo.repoRoot, async () => {
        const res = await apiGitStashPush(repo.repoRoot, customMsg || undefined, true, requestCtx)
        if (customMsg) setMessagesByRepo((prev) => ({ ...prev, [repo.repoRoot]: '' }))
        showNotice(`${repo.repoName}: Stashed (${res.message})`)
      })
    },
    [messagesByRepo, runRepoAction, requestCtx, showNotice]
  )

  const handleStashDrop = useCallback(
    (repo: GitScmState, stash: GitStashEntry) => {
      const ok = window.confirm(`Drop ${stash.ref} ("${stash.message}") permanently?`)
      if (!ok) return
      void runRepoAction(repo.repoRoot, async () => {
        await apiGitStashDrop(repo.repoRoot, stash.ref, requestCtx)
        showNotice(`${repo.repoName}: Dropped ${stash.ref}`)
      })
    },
    [runRepoAction, requestCtx, showNotice]
  )

  const handleRevertAiChanges = useCallback(
    (repo: GitScmState, aiEntries: GitScmFileEntry[], stagedPaths: string[]) => {
      const ok = window.confirm(
        `Revert ${aiEntries.length} AI-modified file${aiEntries.length === 1 ? '' : 's'} in "${repo.repoName}"?`
      )
      if (!ok) return
      void runRepoAction(repo.repoRoot, async () => {
        if (stagedPaths.length > 0) {
          await apiGitUnstage(repo.repoRoot, stagedPaths, requestCtx)
        }
        for (const entry of aiEntries) {
          await apiGitDiscard(repo.repoRoot, entry.path, entry.status === '?', requestCtx)
        }
        showNotice(`${repo.repoName}: Reverted ${aiEntries.length} AI change${aiEntries.length === 1 ? '' : 's'}`)
      })
    },
    [runRepoAction, requestCtx, showNotice]
  )

  if (!activeRoot) {
    return <div className={styles.gitEmptyState}>No workspace open</div>
  }

  const toggleGroupKey = (key: string) =>
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }))

  const renderFileRow = (
    repo: GitScmState,
    entry: GitScmFileEntry,
    section: 'merge' | 'staged' | 'changes'
  ) => {
    const { name, dir } = splitDirAndName(entry.path)
    const displayStatus = entry.status === '?' ? 'U' : entry.status
    const dirDisplay = repo.repoRelPath !== '.' ? (dir ? `${repo.repoRelPath}/${dir}` : repo.repoRelPath) : dir

    return (
      <div
        key={`${repo.repoRoot}-${section}-${entry.path}`}
        className={styles.gitFileRow}
        onClick={() => onOpenFile(entry.absPath, entry.status === '?' ? 'edit' : 'diff')}
        title={entry.path}
      >
        <span className={styles.gitFileIcon}>
          <FileIcon name={name} />
        </span>

        <span className={styles.gitFileNameWrap}>
          <span className={styles.gitFileName}>{name}</span>
          {dirDisplay && <span className={styles.gitFileDir}>{dirDisplay}</span>}
        </span>

        <div className={styles.gitRowHoverActions} onClick={(e) => e.stopPropagation()}>
          {entry.status !== 'D' && (
            <button
              type="button"
              className={styles.gitMiniBtn}
              onClick={() => onOpenFile(entry.absPath, 'edit')}
              title="Edit file"
              aria-label="Edit file"
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M11.5 2.5L13.5 4.5L5.2 12.8L2.5 13.5L3.2 10.8L11.5 2.5Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
              </svg>
            </button>
          )}
          {section === 'changes' && (
            <>
              <button
                type="button"
                className={styles.gitMiniBtn}
                onClick={() => handleDiscard(repo, entry)}
                title="Discard changes"
                aria-label="Discard changes"
                disabled={Boolean(busyRepo)}
              >
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M4.5 6.5H10C11.9 6.5 13.5 8.1 13.5 10C13.5 11.9 11.9 13.5 10 13.5H7.5M4.5 6.5L7 4M4.5 6.5L7 9" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              <button
                type="button"
                className={styles.gitMiniBtn}
                onClick={() =>
                  void runRepoAction(repo.repoRoot, () => apiGitStage(repo.repoRoot, [entry.path], requestCtx))
                }
                title="Stage changes"
                aria-label="Stage changes"
                disabled={Boolean(busyRepo)}
              >
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M8 3.5V12.5M3.5 8H12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
              </button>
            </>
          )}
          {section === 'staged' && (
            <button
              type="button"
              className={styles.gitMiniBtn}
              onClick={() =>
                void runRepoAction(repo.repoRoot, () => apiGitUnstage(repo.repoRoot, [entry.path], requestCtx))
              }
              title="Unstage changes"
              aria-label="Unstage changes"
              disabled={Boolean(busyRepo)}
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M3.5 8H12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </button>
          )}
          {section === 'merge' && (
            <button
              type="button"
              className={styles.gitMiniBtn}
              onClick={() =>
                void runRepoAction(repo.repoRoot, () => apiGitStage(repo.repoRoot, [entry.path], requestCtx))
              }
              title="Mark resolved (Stage)"
              aria-label="Mark resolved"
              disabled={Boolean(busyRepo)}
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M3.5 8.5L6.5 11.5L12.5 4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          )}
        </div>

        <span className={`${styles.gitStatusLetter} ${statusClass(entry.status)}`}>{displayStatus}</span>
      </div>
    )
  }

  return (
    <div className={styles.gitShell}>
      {error && <div className={styles.gitTopBannerError}>{error}</div>}
      {notice && <div className={styles.gitTopBannerNotice}>{notice}</div>}

      <div className={styles.gitAccordionStack}>
        <section
          className={`${styles.changesSectionRoot} ${
            changesSectionOpen ? styles.changesSectionExpanded : styles.changesSectionCollapsed
          }`}
        >
          <div className={styles.gitSectionHeader} onClick={() => setChangesSectionOpen((v) => !v)}>
            <ChevronIcon open={changesSectionOpen} />
            <span className={styles.gitGroupTitle}>Changes</span>

            <div className={styles.graphHeaderTools} onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                className={styles.gitToolbarBtn}
                onClick={handleToggleExpandAllRepos}
                title={anyExpanded ? 'Collapse All Repositories' : 'Expand All Repositories'}
                aria-label={anyExpanded ? 'Collapse All Repositories' : 'Expand All Repositories'}
              >
                {anyExpanded ? (
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="M3.5 3H12.5M5 6.8L8 9.6L11 6.8M5 13.2L8 10.4L11 13.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                ) : (
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="M3.5 3H12.5M5 8.8L8 6L11 8.8M5 10.6L8 13.4L11 10.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </button>
            </div>
          </div>

          <div className={`${styles.sectionBodyAnim} ${changesSectionOpen ? styles.sectionBodyAnimOpen : ''}`}>
            <div className={styles.changesScrollBody}>
              {loading && !hasLoadedOnce ? (
                <div className={styles.gitEmptyState}>Scanning Git repositories…</div>
              ) : repos.length === 0 ? (
                <div className={styles.gitEmptyState}>
                  <div>No Git repositories detected</div>
                  <span className={styles.previewHint}>Initialize a repo or open a folder containing .git</span>
                </div>
              ) : (
                repos.map((repo) => {
                  const isRepoExpanded = Boolean(expandedRepos[repo.repoRoot])
                  const totalPending = repo.merge.length + repo.staged.length + repo.changes.length
                  const isDirty = totalPending > 0
                  const msg = messagesByRepo[repo.repoRoot] || ''
                  const hasText = msg.length > 0
                  const mode = commitModeByRepo[repo.repoRoot] ?? 'commit-push'
                  const isGenerating = generatingRepo === repo.repoRoot
                  const isBusy = busyRepo === repo.repoRoot

                  const showSyncPrimary = !isDirty && (repo.behind > 0 || repo.ahead > 0)
                  const syncParts: string[] = []
                  if (repo.behind > 0) syncParts.push(`${repo.behind}↓`)
                  if (repo.ahead > 0) syncParts.push(`${repo.ahead}↑`)

                  const commitBtnLabel =
                    mode === 'commit-push'
                      ? 'Commit & Push'
                      : mode === 'commit-sync'
                        ? 'Commit & Sync'
                        : mode === 'amend'
                          ? 'Commit (Amend)'
                          : 'Commit'

                  return (
                    <div key={repo.repoRoot} className={styles.repoCard}>
                      <div
                        className={styles.repoCardHeader}
                        onClick={() => {
                          setExpandedRepos((prev) => (prev[repo.repoRoot] ? {} : { [repo.repoRoot]: true }))
                          setGraphRepoRoot(repo.repoRoot)
                        }}
                        title={repo.repoRoot}
                      >
                        <ChevronIcon open={isRepoExpanded} />
                        <span className={styles.repoCardName}>{repo.repoName}</span>

                        <div className={styles.repoCardMeta} onClick={(e) => e.stopPropagation()}>
                          {totalPending > 0 && <span className={styles.gitGroupCount}>{totalPending}</span>}
                          <span className={styles.repoBranchText} title={`Branch: ${repo.branch}`}>
                            {repo.branch}
                            {isDirty ? '*' : ''}
                          </span>

                          {(repo.behind > 0 || repo.ahead > 0) && (
                            <button
                              type="button"
                              className={styles.repoSyncMini}
                              onClick={() =>
                                void runRepoAction(
                                  repo.repoRoot,
                                  async () => {
                                    await apiGitSync(repo.repoRoot, requestCtx)
                                    showNotice(`${repo.repoName}: Synced`)
                                  },
                                  true
                                )
                              }
                              disabled={Boolean(busyRepo)}
                              title="Sync Changes"
                            >
                              {repo.behind}↓ {repo.ahead}↑
                            </button>
                          )}

                          <button
                            type="button"
                            className={styles.gitToolbarBtn}
                            onClick={() => void handleCommitAction(repo, 'commit')}
                            disabled={Boolean(busyRepo) || !msg.trim()}
                            title="Commit"
                            aria-label="Commit"
                          >
                            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                              <path d="M3.2 8.5L6.5 11.8L12.8 4.2" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                          </button>
                          <button
                            type="button"
                            className={styles.gitToolbarBtn}
                            onClick={() => void loadAllRepos()}
                            disabled={loading}
                            title="Refresh"
                            aria-label="Refresh"
                          >
                            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                              <path d="M13 8A5 5 0 1 1 11.5 4.4M13.3 2.5V5.3H10.5" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                          </button>
                        </div>
                      </div>

                      <div className={`${styles.collapseAnim} ${isRepoExpanded ? styles.collapseAnimOpen : ''}`}>
                        <div className={styles.collapseAnimInner}>
                          <div className={styles.repoCardBody}>
                            <div className={styles.gitMessageWrap}>
                              <AutoGrowMessageInput
                                value={msg}
                                placeholder={`Message (Ctrl+Enter to commit on "${repo.branch || 'HEAD'}")`}
                                disabled={isBusy || isGenerating}
                                hasText={hasText}
                                onChange={(val) =>
                                  setMessagesByRepo((prev) => ({ ...prev, [repo.repoRoot]: val }))
                                }
                                onSubmitShortcut={() => void handleCommitAction(repo)}
                              />
                              <button
                                type="button"
                                className={`${styles.gitGenerateBtn} ${hasText ? styles.gitGenerateBtnIconOnly : ''}`}
                                onClick={() => void handleGenerateMessage(repo)}
                                disabled={isGenerating || isBusy || totalPending === 0}
                                title="Generate commit message with Antigravity AI"
                                aria-label="Generate commit message"
                              >
                                {!hasText && <span>{isGenerating ? '…' : 'Generate'}</span>}
                                <SparklesIcon />
                              </button>
                            </div>

                            {showSyncPrimary ? (
                              <button
                                type="button"
                                className={styles.gitSyncPrimaryBtn}
                                onClick={() =>
                                  void runRepoAction(
                                    repo.repoRoot,
                                    async () => {
                                      await apiGitSync(repo.repoRoot, requestCtx)
                                      showNotice(`${repo.repoName}: Synced`)
                                    },
                                    true
                                  )
                                }
                                disabled={Boolean(busyRepo)}
                              >
                                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                                  <path d="M13 8A5 5 0 1 1 11.5 4.4M13.3 2.5V5.3H10.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                                </svg>
                                <span>{isBusy ? 'Syncing…' : `Sync Changes ${syncParts.join(' ')}`}</span>
                              </button>
                            ) : (
                              <div className={styles.gitCommitRow}>
                                <button
                                  type="button"
                                  className={styles.gitCommitPrimaryBtn}
                                  onClick={() => void handleCommitAction(repo)}
                                  disabled={Boolean(busyRepo) || isGenerating || !msg.trim() || (!isDirty && mode !== 'amend')}
                                >
                                  {mode === 'commit-push' && (
                                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                                      <path d="M8 12.5V3.5M8 3.5L4.5 7M8 3.5L11.5 7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                                    </svg>
                                  )}
                                  {mode === 'commit-sync' && (
                                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                                      <path d="M13 8A5 5 0 1 1 11.5 4.4M13.3 2.5V5.3H10.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                                    </svg>
                                  )}
                                  {mode === 'commit' && (
                                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                                      <path d="M3.2 8.5L6.5 11.8L12.8 4.2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                                    </svg>
                                  )}
                                  <span>{isBusy ? 'Working…' : commitBtnLabel}</span>
                                </button>
                                <div className={styles.gitCommitMenuWrap}>
                                  <button
                                    type="button"
                                    className={styles.gitCommitDropBtn}
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      if (commitMenuState?.repoRoot === repo.repoRoot) {
                                        setCommitMenuState(null)
                                        return
                                      }
                                      const rect = e.currentTarget.getBoundingClientRect()
                                      const spaceBelow = window.innerHeight - rect.bottom
                                      const openUp = spaceBelow < 220
                                      setCommitMenuState({
                                        repoRoot: repo.repoRoot,
                                        top: openUp ? rect.top - 4 : rect.bottom + 4,
                                        right: Math.max(8, window.innerWidth - rect.right),
                                        openUp,
                                      })
                                    }}
                                    aria-label="Commit action options"
                                  >
                                    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                                      <path d="M4.5 6.2L8 9.8L11.5 6.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                                    </svg>
                                  </button>
                                </div>
                              </div>
                            )}

                            {(() => {
                              const aiPaths = aiFilesByRepo[repo.repoRoot]
                              if (!aiPaths || aiPaths.length === 0) return null
                              const aiSet = new Set(aiPaths.map((p) => p.replace(/\\/g, '/').toLowerCase()))
                              const byPath = new Map<string, GitScmFileEntry>()
                              for (const e of repo.changes) {
                                if (aiSet.has(e.path.replace(/\\/g, '/').toLowerCase())) byPath.set(e.path, e)
                              }
                              for (const e of repo.staged) {
                                if (aiSet.has(e.path.replace(/\\/g, '/').toLowerCase()) && !byPath.has(e.path)) {
                                  byPath.set(e.path, e)
                                }
                              }
                              const aiDirtyEntries = Array.from(byPath.values())
                              if (aiDirtyEntries.length === 0) return null
                              const aiUnstagedPaths = repo.changes
                                .filter((e) => aiSet.has(e.path.replace(/\\/g, '/').toLowerCase()))
                                .map((e) => e.path)
                              const aiStagedPaths = repo.staged
                                .filter((e) => aiSet.has(e.path.replace(/\\/g, '/').toLowerCase()))
                                .map((e) => e.path)

                              return (
                                <div className={styles.repoSubGroup}>
                                  <div
                                    className={styles.repoSubHeader}
                                    onClick={() => toggleGroupKey(`${repo.repoRoot}:ai`)}
                                  >
                                    <ChevronIcon open={!collapsedGroups[`${repo.repoRoot}:ai`]} />
                                    <span className={styles.repoSubTitle}>AI Session</span>
                                    <div className={styles.gitGroupActions} onClick={(e) => e.stopPropagation()}>
                                      <button
                                        type="button"
                                        className={styles.gitMiniBtn}
                                        onClick={() => handleRevertAiChanges(repo, aiDirtyEntries, aiStagedPaths)}
                                        title="Revert AI changes"
                                        aria-label="Revert AI changes"
                                        disabled={Boolean(busyRepo)}
                                      >
                                        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                                          <path d="M4.5 6.5H10C11.9 6.5 13.5 8.1 13.5 10C13.5 11.9 11.9 13.5 10 13.5H7.5M4.5 6.5L7 4M4.5 6.5L7 9" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
                                        </svg>
                                      </button>
                                      {aiUnstagedPaths.length > 0 && (
                                        <button
                                          type="button"
                                          className={styles.gitMiniBtn}
                                          onClick={() =>
                                            void runRepoAction(repo.repoRoot, async () => {
                                              await apiGitStage(repo.repoRoot, aiUnstagedPaths, requestCtx)
                                              showNotice(`${repo.repoName}: Staged ${aiUnstagedPaths.length} AI change${aiUnstagedPaths.length === 1 ? '' : 's'}`)
                                            })
                                          }
                                          title="Stage AI changes"
                                          aria-label="Stage AI changes"
                                          disabled={Boolean(busyRepo)}
                                        >
                                          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                                            <path d="M8 3.5V12.5M3.5 8H12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                                          </svg>
                                        </button>
                                      )}
                                    </div>
                                    <span className={styles.gitGroupCount}>{aiDirtyEntries.length}</span>
                                  </div>
                                  <div
                                    className={`${styles.collapseAnim} ${
                                      !collapsedGroups[`${repo.repoRoot}:ai`] ? styles.collapseAnimOpen : ''
                                    }`}
                                  >
                                    <div className={styles.collapseAnimInner}>
                                      <div className={styles.gitGroupListIndented}>
                                        {aiDirtyEntries.map((e) =>
                                          renderFileRow(
                                            repo,
                                            e,
                                            aiUnstagedPaths.includes(e.path) ? 'changes' : 'staged'
                                          )
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              )
                            })()}

                            {repo.merge.length > 0 && (
                              <div className={styles.repoSubGroup}>
                                <div
                                  className={styles.repoSubHeader}
                                  onClick={() => toggleGroupKey(`${repo.repoRoot}:merge`)}
                                >
                                  <ChevronIcon open={!collapsedGroups[`${repo.repoRoot}:merge`]} />
                                  <span className={styles.repoSubTitle}>Merge Changes</span>
                                  <span className={styles.gitGroupCount}>{repo.merge.length}</span>
                                </div>
                                <div
                                  className={`${styles.collapseAnim} ${
                                    !collapsedGroups[`${repo.repoRoot}:merge`] ? styles.collapseAnimOpen : ''
                                  }`}
                                >
                                  <div className={styles.collapseAnimInner}>
                                    <div className={styles.gitGroupListIndented}>
                                      {repo.merge.map((e) => renderFileRow(repo, e, 'merge'))}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            )}

                            {repo.staged.length > 0 && (
                              <div className={styles.repoSubGroup}>
                                <div
                                  className={styles.repoSubHeader}
                                  onClick={() => toggleGroupKey(`${repo.repoRoot}:staged`)}
                                >
                                  <ChevronIcon open={!collapsedGroups[`${repo.repoRoot}:staged`]} />
                                  <span className={styles.repoSubTitle}>Staged Changes</span>
                                  <div className={styles.gitGroupActions} onClick={(e) => e.stopPropagation()}>
                                    <button
                                      type="button"
                                      className={styles.gitMiniBtn}
                                      onClick={() =>
                                        void runRepoAction(repo.repoRoot, () =>
                                          apiGitUnstage(repo.repoRoot, undefined, requestCtx)
                                        )
                                      }
                                      title="Unstage all"
                                      disabled={Boolean(busyRepo)}
                                    >
                                      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                                        <path d="M3.5 8H12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                                      </svg>
                                    </button>
                                  </div>
                                  <span className={styles.gitGroupCount}>{repo.staged.length}</span>
                                </div>
                                <div
                                  className={`${styles.collapseAnim} ${
                                    !collapsedGroups[`${repo.repoRoot}:staged`] ? styles.collapseAnimOpen : ''
                                  }`}
                                >
                                  <div className={styles.collapseAnimInner}>
                                    <div className={styles.gitGroupListIndented}>
                                      {repo.staged.map((e) => renderFileRow(repo, e, 'staged'))}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            )}

                            {repo.changes.length > 0 && (
                              <div className={styles.repoSubGroup}>
                                <div
                                  className={styles.repoSubHeader}
                                  onClick={() => toggleGroupKey(`${repo.repoRoot}:changes`)}
                                >
                                  <ChevronIcon open={!collapsedGroups[`${repo.repoRoot}:changes`]} />
                                  <span className={styles.repoSubTitle}>Changes</span>
                                  <div className={styles.gitGroupActions} onClick={(e) => e.stopPropagation()}>
                                    <button
                                      type="button"
                                      className={styles.gitMiniBtn}
                                      onClick={() =>
                                        void runRepoAction(repo.repoRoot, () =>
                                          apiGitStage(repo.repoRoot, undefined, requestCtx)
                                        )
                                      }
                                      title="Stage all"
                                      disabled={Boolean(busyRepo)}
                                    >
                                      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                                        <path d="M8 3.5V12.5M3.5 8H12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                                      </svg>
                                    </button>
                                  </div>
                                  <span className={styles.gitGroupCount}>{repo.changes.length}</span>
                                </div>
                                <div
                                  className={`${styles.collapseAnim} ${
                                    !collapsedGroups[`${repo.repoRoot}:changes`] ? styles.collapseAnimOpen : ''
                                  }`}
                                >
                                  <div className={styles.collapseAnimInner}>
                                    <div className={styles.gitGroupListIndented}>
                                      {repo.changes.map((e) => renderFileRow(repo, e, 'changes'))}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            )}

                            {(repo.stashes?.length ?? 0) > 0 && (
                              <div className={styles.repoSubGroup}>
                                <div
                                  className={styles.repoSubHeader}
                                  onClick={() => toggleGroupKey(`${repo.repoRoot}:stashes`)}
                                >
                                  <ChevronIcon open={!collapsedGroups[`${repo.repoRoot}:stashes`]} />
                                  <span className={styles.repoSubTitle}>Stashes</span>
                                  <span className={styles.gitGroupCount}>{repo.stashes?.length ?? 0}</span>
                                </div>
                                <div
                                  className={`${styles.collapseAnim} ${
                                    !collapsedGroups[`${repo.repoRoot}:stashes`] ? styles.collapseAnimOpen : ''
                                  }`}
                                >
                                  <div className={styles.collapseAnimInner}>
                                    <div className={styles.gitGroupListIndented}>
                                      {(repo.stashes || []).map((stash) => (
                                        <div
                                          key={`${repo.repoRoot}-${stash.ref}`}
                                          className={styles.gitFileRow}
                                          title={`${stash.ref}: ${stash.message}`}
                                        >
                                          <span className={styles.gitFileNameWrap}>
                                            <span className={styles.gitFileName}>{stash.message}</span>
                                            <span className={styles.gitFileDir}>{stash.ref}</span>
                                          </span>
                                          <div className={styles.gitRowHoverActions} onClick={(e) => e.stopPropagation()}>
                                            <button
                                              type="button"
                                              className={styles.gitMiniBtn}
                                              onClick={() =>
                                                void runRepoAction(repo.repoRoot, async () => {
                                                  await apiGitStashApply(repo.repoRoot, stash.ref, requestCtx)
                                                  showNotice(`${repo.repoName}: Applied ${stash.ref}`)
                                                })
                                              }
                                              title="Apply stash"
                                              aria-label="Apply stash"
                                              disabled={Boolean(busyRepo)}
                                            >
                                              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                                                <path d="M8 3V11M4.5 7.5L8 11L11.5 7.5M3 13H13" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
                                              </svg>
                                            </button>
                                            <button
                                              type="button"
                                              className={styles.gitMiniBtn}
                                              onClick={() =>
                                                void runRepoAction(repo.repoRoot, async () => {
                                                  await apiGitStashPop(repo.repoRoot, stash.ref, requestCtx)
                                                  showNotice(`${repo.repoName}: Popped ${stash.ref}`)
                                                })
                                              }
                                              title="Pop stash"
                                              aria-label="Pop stash"
                                              disabled={Boolean(busyRepo)}
                                            >
                                              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                                                <path d="M8 12V4M4.5 7.5L8 4L11.5 7.5M3 13.5H13" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
                                              </svg>
                                            </button>
                                            <button
                                              type="button"
                                              className={styles.gitMiniBtn}
                                              onClick={() => handleStashDrop(repo, stash)}
                                              title="Drop stash"
                                              aria-label="Drop stash"
                                              disabled={Boolean(busyRepo)}
                                            >
                                              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                                                <path d="M4.5 4.5L11.5 11.5M11.5 4.5L4.5 11.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                                              </svg>
                                            </button>
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </div>
        </section>

        <GitCommitGraph
          repos={repos}
          selectedRepoRoot={graphRepoRoot}
          onSelectRepo={setGraphRepoRoot}
          expanded={graphSectionOpen}
          onToggleExpanded={() => setGraphSectionOpen((v) => !v)}
          refreshSeq={graphRefreshSeq + refreshSeq}
          requestCtx={requestCtx}
          onGitMutated={() => {
            void loadAllRepos()
            onGitMutated()
          }}
          onOpenHistoricalDiff={onOpenHistoricalDiff}
        />
      </div>

      {commitMenuState && (
        <div
          className={styles.gitDropdownMenuFixed}
          style={{
            top: commitMenuState.top,
            right: commitMenuState.right,
            transform: commitMenuState.openUp ? 'translateY(-100%)' : undefined,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {(
            [
              ['commit-push', 'Commit & Push'],
              ['commit', 'Commit'],
              ['commit-sync', 'Commit & Sync'],
              ['amend', 'Commit (Amend)'],
            ] as Array<[CommitActionMode, string]>
          ).map(([m, label]) => {
            const activeMode = commitModeByRepo[commitMenuState.repoRoot] ?? 'commit-push'
            return (
              <button
                key={m}
                type="button"
                className={`${styles.gitDropdownItem} ${activeMode === m ? styles.gitDropdownItemActive : ''}`}
                onClick={() => {
                  setCommitModeByRepo((prev) => ({ ...prev, [commitMenuState.repoRoot]: m }))
                  setCommitMenuState(null)
                }}
              >
                {label}
              </button>
            )
          })}
          {(() => {
            const targetRepo = repos.find((r) => r.repoRoot === commitMenuState.repoRoot)
            if (!targetRepo) return null
            const targetDirty =
              targetRepo.merge.length + targetRepo.staged.length + targetRepo.changes.length > 0
            return (
              <>
                <div className={styles.gitDropdownDivider} />
                <button
                  type="button"
                  className={styles.gitDropdownItem}
                  disabled={Boolean(busyRepo) || !targetDirty}
                  onClick={() => {
                    setCommitMenuState(null)
                    handleStashPush(targetRepo)
                  }}
                >
                  Stash Changes
                </button>
                <button
                  type="button"
                  className={styles.gitDropdownItem}
                  disabled={Boolean(busyRepo) || !targetRepo.oid}
                  onClick={() => {
                    setCommitMenuState(null)
                    handleUndoLastCommit(targetRepo)
                  }}
                >
                  Undo Last Commit
                </button>
              </>
            )
          })()}
        </div>
      )}
    </div>
  )
}
