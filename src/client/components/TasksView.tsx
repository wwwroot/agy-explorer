import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import styles from '../explorer.module.css'
import { copyToClipboard, sendToConversation } from '../utils/actions'
import {
  apiClearFinishedTaskRuns,
  apiStartTaskRun,
  apiStopTaskRun,
  fetchTaskRun,
  fetchWorkspaceTasks,
  type RequestContext,
  type TaskRunSnapshot,
  type WorkspaceFolderOption,
  type WorkspaceTask,
} from '../utils/api'

interface TasksViewProps {
  activeRoot: string | null
  requestCtx: RequestContext
  refreshSeq: number
  onRunningCountChange?: (count: number) => void
}

function formatDuration(startedAt: number, finishedAt: number | null): string {
  const ms = Math.max(0, (finishedAt ?? Date.now()) - startedAt)
  if (ms < 1000) return `${ms}ms`
  const sec = ms / 1000
  if (sec < 60) return `${sec.toFixed(1)}s`
  const min = Math.floor(sec / 60)
  const rem = Math.round(sec % 60)
  return `${min}m ${rem}s`
}

export function TasksView({
  activeRoot,
  requestCtx,
  refreshSeq,
  onRunningCountChange,
}: TasksViewProps) {
  const [tasks, setTasks] = useState<WorkspaceTask[]>([])
  const [folders, setFolders] = useState<WorkspaceFolderOption[]>([])
  const [selectedCwd, setSelectedCwd] = useState<string>('')
  const [folderMenuOpen, setFolderMenuOpen] = useState(false)
  const [folderQuery, setFolderQuery] = useState('')
  const [runs, setRuns] = useState<TaskRunSnapshot[]>([])
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null)
  const [filter, setFilter] = useState('')
  const [customCmd, setCustomCmd] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [collapsedProjects, setCollapsedProjects] = useState<Record<string, boolean>>({})

  const logRef = useRef<HTMLPreElement | null>(null)
  const folderMenuRef = useRef<HTMLDivElement | null>(null)

  const showNotice = useCallback((msg: string) => {
    setNotice(msg)
    window.setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 3000)
  }, [])

  const loadTasks = useCallback(async () => {
    if (!activeRoot) return
    setLoading(true)
    try {
      const data = await fetchWorkspaceTasks(activeRoot, requestCtx)
      setTasks(data.tasks)
      setFolders(data.folders || [])
      setSelectedCwd((prev) =>
        prev && (data.folders || []).some((f) => f.path === prev) ? prev : activeRoot
      )
      setRuns(data.runs)
      setError(null)
      setSelectedRunId((prev) =>
        prev && data.runs.some((r) => r.id === prev) ? prev : data.runs[0]?.id ?? null
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [activeRoot, requestCtx])

  useEffect(() => {
    void loadTasks()
  }, [loadTasks, refreshSeq])

  useEffect(() => {
    if (!folderMenuOpen) return
    const onPointer = (e: MouseEvent) => {
      if (folderMenuRef.current && !folderMenuRef.current.contains(e.target as Node)) {
        setFolderMenuOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFolderMenuOpen(false)
    }
    window.addEventListener('mousedown', onPointer)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onPointer)
      window.removeEventListener('keydown', onKey)
    }
  }, [folderMenuOpen])

  const selectedFolder = useMemo(
    () => folders.find((f) => f.path === selectedCwd) ?? folders[0] ?? null,
    [folders, selectedCwd]
  )

  const filteredFolders = useMemo(() => {
    const q = folderQuery.trim().toLowerCase()
    if (!q) return folders
    return folders.filter(
      (f) => f.relPath.toLowerCase().includes(q) || f.name.toLowerCase().includes(q)
    )
  }, [folders, folderQuery])

  const runningRuns = useMemo(() => runs.filter((r) => r.status === 'running'), [runs])

  useEffect(() => {
    onRunningCountChange?.(runningRuns.length)
  }, [runningRuns.length, onRunningCountChange])

  useEffect(() => {
    if (runningRuns.length === 0) return
    const timer = window.setInterval(() => {
      void Promise.all(
        runningRuns.map((r) => fetchTaskRun(r.id).catch(() => null))
      ).then((updated) => {
        const map = new Map<string, TaskRunSnapshot>()
        for (const u of updated) {
          if (u) map.set(u.id, u)
        }
        if (map.size === 0) return
        setRuns((prev) => prev.map((r) => map.get(r.id) ?? r))
      })
    }, 450)
    return () => window.clearInterval(timer)
  }, [runningRuns])

  const selectedRun = useMemo(
    () => runs.find((r) => r.id === selectedRunId) ?? runs[0] ?? null,
    [runs, selectedRunId]
  )

  useEffect(() => {
    const el = logRef.current
    if (!el || !selectedRun || selectedRun.status !== 'running') return
    el.scrollTop = el.scrollHeight
  }, [selectedRun?.output, selectedRun?.status])

  const handleRunTask = useCallback(
    async (cwd: string, command: string, label: string, source: WorkspaceTask['source']) => {
      setError(null)
      try {
        const run = await apiStartTaskRun(cwd, command, { label, source }, requestCtx)
        setRuns((prev) => [run, ...prev.filter((r) => r.id !== run.id)])
        setSelectedRunId(run.id)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    },
    [requestCtx]
  )

  const handleStopRun = useCallback(async (runId: string) => {
    try {
      const updated = await apiStopTaskRun(runId)
      setRuns((prev) => prev.map((r) => (r.id === updated.id ? updated : r)))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [])

  const handleClearFinished = useCallback(async () => {
    try {
      const res = await apiClearFinishedTaskRuns()
      setRuns(res.runs)
      setSelectedRunId((prev) =>
        prev && res.runs.some((r) => r.id === prev) ? prev : res.runs[0]?.id ?? null
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [])

  const handleSendToChat = useCallback(
    async (run: TaskRunSnapshot) => {
      const tailLines = (run.output || '(no output)').split(/\r?\n/).slice(-80).join('\n').trim()
      const header =
        run.status === 'error'
          ? `Task \`${run.command}\` failed (exit code ${run.exitCode ?? 'unknown'}) in \`${run.cwd}\`. Help me diagnose and fix this:`
          : `Output from task \`${run.command}\` (${run.status}) in \`${run.cwd}\`:`
      const message = `${header}\n\n\`\`\`text\n${tailLines}\n\`\`\``
      const sent = await sendToConversation(message)
      if (sent) {
        showNotice('Sent task output to Antigravity chat')
      } else {
        await copyToClipboard(message)
        showNotice('Copied task output to clipboard')
      }
    },
    [showNotice]
  )

  const filteredTasks = useMemo(() => {
    const q = filter.trim().toLowerCase()
    if (!q) return tasks
    return tasks.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.command.toLowerCase().includes(q) ||
        t.projectName.toLowerCase().includes(q) ||
        t.source.toLowerCase().includes(q)
    )
  }, [tasks, filter])

  const groupedTasks = useMemo(() => {
    const map = new Map<string, { key: string; label: string; relPath: string; items: WorkspaceTask[] }>()
    for (const t of filteredTasks) {
      let grp = map.get(t.projectRelPath)
      if (!grp) {
        grp = {
          key: t.projectRelPath,
          label: t.projectRelPath === '.' ? t.projectName : `${t.projectName} (${t.projectRelPath})`,
          relPath: t.projectRelPath,
          items: [],
        }
        map.set(t.projectRelPath, grp)
      }
      grp.items.push(t)
    }
    return Array.from(map.values())
  }, [filteredTasks])

  if (!activeRoot) {
    return <div className={styles.gitEmptyState}>No workspace open</div>
  }

  return (
    <div className={styles.sideTabView}>
      <div className={styles.searchPanelControls}>
        <div className={styles.searchInputRow}>
          <input
            type="text"
            className={styles.searchPanelInput}
            placeholder="Filter tasks…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <button
            type="button"
            className={styles.gitToolbarBtn}
            onClick={() => void loadTasks()}
            disabled={loading}
            title="Refresh tasks"
            aria-label="Refresh tasks"
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M13 8A5 5 0 1 1 11.5 4.4M13.3 2.5V5.3H10.5" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>

        <form
          className={styles.searchReplaceRow}
          onSubmit={(e) => {
            e.preventDefault()
            const cmd = customCmd.trim()
            if (!cmd) return
            const targetCwd = selectedCwd || activeRoot
            const targetLabel =
              selectedFolder && selectedFolder.relPath !== '.'
                ? `${selectedFolder.name}: ${cmd}`
                : cmd
            setCustomCmd('')
            void handleRunTask(targetCwd, cmd, targetLabel, 'custom')
          }}
        >
          <div ref={folderMenuRef} className={styles.taskCmdInputWrap}>
            <button
              type="button"
              className={`${styles.taskFolderTrigger} ${selectedFolder && selectedFolder.relPath !== '.' ? styles.taskFolderTriggerScoped : ''}`}
              onClick={() => {
                setFolderMenuOpen((v) => !v)
                setFolderQuery('')
              }}
              title={
                selectedFolder
                  ? `Working directory: ${selectedFolder.relPath === '.' ? 'Workspace root' : selectedFolder.relPath}`
                  : 'Select working directory'
              }
              aria-label="Select working directory"
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M2.2 3.8C2.2 3.25 2.65 2.8 3.2 2.8H6.1L7.3 4.1H12.8C13.35 4.1 13.8 4.55 13.8 5.1V12.2C13.8 12.75 13.35 13.2 12.8 13.2H3.2C2.65 13.2 2.2 12.75 2.2 12.2V3.8Z"
                  stroke="currentColor"
                  strokeWidth="1.35"
                />
              </svg>
              {selectedFolder && selectedFolder.relPath !== '.' && (
                <span className={styles.taskFolderChip}>{selectedFolder.name}</span>
              )}
            </button>
            <input
              type="text"
              className={styles.taskCmdInput}
              placeholder={
                selectedFolder && selectedFolder.relPath !== '.'
                  ? `Run command in ${selectedFolder.relPath}…`
                  : 'Run custom command in workspace…'
              }
              value={customCmd}
              onChange={(e) => setCustomCmd(e.target.value)}
            />
            {folderMenuOpen && (
              <div className={styles.taskFolderDropdown}>
                <input
                  type="text"
                  className={styles.searchFilterInput}
                  placeholder="Filter folders…"
                  value={folderQuery}
                  onChange={(e) => setFolderQuery(e.target.value)}
                  autoFocus
                />
                <div className={styles.taskFolderList}>
                  {filteredFolders.map((folder) => (
                    <button
                      key={folder.path}
                      type="button"
                      className={`${styles.taskFolderItem} ${folder.path === (selectedCwd || activeRoot) ? styles.taskFolderItemActive : ''}`}
                      onClick={() => {
                        setSelectedCwd(folder.path)
                        setFolderMenuOpen(false)
                      }}
                      title={folder.path}
                    >
                      <span className={styles.taskFolderPath}>
                        {folder.relPath === '.' ? `${folder.name} (root)` : folder.relPath}
                      </span>
                      {folder.isProject && folder.relPath !== '.' && (
                        <span className={styles.taskSourceBadge}>project</span>
                      )}
                    </button>
                  ))}
                  {filteredFolders.length === 0 && (
                    <div className={styles.taskFolderEmpty}>No matching folders</div>
                  )}
                </div>
              </div>
            )}
          </div>
          <button
            type="submit"
            className={styles.searchReplaceAllBtn}
            disabled={!customCmd.trim()}
          >
            Run
          </button>
        </form>
      </div>

      {error && <div className={styles.gitErrorBanner}>{error}</div>}
      {notice && <div className={styles.gitNoticeBanner}>{notice}</div>}

      <div className={styles.sideTabBody}>
        {!loading && groupedTasks.length === 0 && (
          <div className={styles.gitEmptyState}>
            {tasks.length === 0
              ? 'No package.json, Makefile, Cargo.toml, or pyproject.toml scripts detected'
              : 'No matching tasks'}
          </div>
        )}

        {groupedTasks.map((group) => {
          const isOpen = !collapsedProjects[group.key]
          return (
            <div key={group.key} className={styles.searchFileGroup}>
              <div
                className={styles.searchFileHeader}
                onClick={() => setCollapsedProjects((prev) => ({ ...prev, [group.key]: !prev[group.key] }))}
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 16 16"
                  fill="none"
                  className={`${styles.gitChevron} ${isOpen ? styles.gitChevronOpen : ''}`}
                  aria-hidden="true"
                >
                  <path d="M6 4.2L10.2 8L6 11.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span className={styles.repoSubTitle}>{group.label}</span>
                <span className={styles.gitGroupCount}>{group.items.length}</span>
              </div>

              <div className={`${styles.collapseAnim} ${isOpen ? styles.collapseAnimOpen : ''}`}>
                <div className={styles.collapseAnimInner}>
                  <div className={styles.searchMatchList}>
                    {group.items.map((task) => {
                      const activeRun = runningRuns.find(
                        (r) => r.command === task.command && r.cwd === task.cwd
                      )
                      return (
                        <div
                          key={task.id}
                          className={styles.taskRow}
                          title={`${task.command}\n${task.detail}`}
                          onClick={() => {
                            if (activeRun) {
                              setSelectedRunId(activeRun.id)
                            } else {
                              void handleRunTask(task.cwd, task.command, `${task.projectName}: ${task.name}`, task.source)
                            }
                          }}
                        >
                          <span className={styles.taskSourceBadge}>{task.source}</span>
                          <span className={styles.gitFileNameWrap}>
                            <span className={styles.gitFileName}>{task.name}</span>
                            <span className={styles.gitFileDir}>{task.detail}</span>
                          </span>
                          <div className={styles.taskRowActions} onClick={(e) => e.stopPropagation()}>
                            {activeRun ? (
                              <button
                                type="button"
                                className={`${styles.gitMiniBtn} ${styles.taskStopBtn}`}
                                onClick={() => void handleStopRun(activeRun.id)}
                                title="Stop task"
                                aria-label="Stop task"
                              >
                                <svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                                  <rect x="3.5" y="3.5" width="9" height="9" rx="1.5" />
                                </svg>
                              </button>
                            ) : (
                              <button
                                type="button"
                                className={styles.gitMiniBtn}
                                onClick={() =>
                                  void handleRunTask(
                                    task.cwd,
                                    task.command,
                                    `${task.projectName}: ${task.name}`,
                                    task.source
                                  )
                                }
                                title={`Run ${task.command}`}
                                aria-label={`Run ${task.name}`}
                              >
                                <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                                  <path d="M4.5 3L13 8L4.5 13V3Z" />
                                </svg>
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </div>
            </div>
          )
        })}
      </div>

      {runs.length > 0 && selectedRun && (
        <div className={styles.taskOutputPane}>
          <div className={styles.taskRunTabs}>
            <div className={styles.taskRunTabList}>
              {runs.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className={`${styles.taskRunPill} ${selectedRun.id === r.id ? styles.taskRunPillActive : ''}`}
                  onClick={() => setSelectedRunId(r.id)}
                  title={`${r.command} (${r.status})`}
                >
                  <span className={`${styles.taskStatusDot} ${styles[`taskStatus_${r.status}`] || ''}`} />
                  <span className={styles.taskRunPillLabel}>{r.label}</span>
                </button>
              ))}
            </div>
            <button
              type="button"
              className={styles.gitMiniBtn}
              onClick={() => void handleClearFinished()}
              title="Clear finished runs"
              aria-label="Clear finished runs"
            >
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M4.5 4.5L11.5 11.5M11.5 4.5L4.5 11.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
              </svg>
            </button>
          </div>

          <div className={styles.taskOutputToolbar}>
            <span className={styles.taskOutputMeta} title={selectedRun.command}>
              {selectedRun.status === 'running'
                ? 'Running…'
                : `${selectedRun.status} (exit ${selectedRun.exitCode ?? '-'}) · ${formatDuration(selectedRun.startedAt, selectedRun.finishedAt)}`}
            </span>
            <div className={styles.taskOutputActions}>
              {selectedRun.status === 'running' ? (
                <button
                  type="button"
                  className={styles.taskActionBtn}
                  onClick={() => void handleStopRun(selectedRun.id)}
                >
                  Stop
                </button>
              ) : (
                <button
                  type="button"
                  className={styles.taskActionBtn}
                  onClick={() =>
                    void handleRunTask(selectedRun.cwd, selectedRun.command, selectedRun.label, selectedRun.source)
                  }
                >
                  Restart
                </button>
              )}
              <button
                type="button"
                className={styles.taskActionBtn}
                onClick={() => {
                  void copyToClipboard(selectedRun.output || '')
                  showNotice('Copied task log')
                }}
              >
                Copy
              </button>
              <button
                type="button"
                className={`${styles.taskActionBtn} ${selectedRun.status === 'error' ? styles.taskActionBtnError : ''}`}
                onClick={() => void handleSendToChat(selectedRun)}
                title="Send task output to Antigravity chat"
              >
                {selectedRun.status === 'error' ? 'Send Error to Chat' : 'Send to Chat'}
              </button>
            </div>
          </div>

          <pre ref={logRef} className={styles.taskOutputLog}>
            {selectedRun.output || (selectedRun.status === 'running' ? 'Starting…' : '(no output)')}
          </pre>
        </div>
      )}
    </div>
  )
}
