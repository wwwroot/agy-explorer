import { useCallback, useEffect, useState } from 'react'
import styles from '../explorer.module.css'
import { copyToClipboard } from '../utils/actions'
import {
  apiQuerySqlite,
  fetchEnvAndDbFiles,
  type EnvFileInfo,
  type RequestContext,
  type SqliteFileInfo,
  type SqliteQueryResult,
} from '../utils/api'
import type { LineRange } from './FilePreviewModal'

interface EnvDbViewProps {
  activeRoot: string | null
  requestCtx: RequestContext
  refreshSeq: number
  onOpenFile: (absPath: string, mode: 'code' | 'edit', range?: LineRange) => void
}

export function EnvDbView({ activeRoot, requestCtx, refreshSeq, onOpenFile }: EnvDbViewProps) {
  const [envFiles, setEnvFiles] = useState<EnvFileInfo[]>([])
  const [dbFiles, setDbFiles] = useState<SqliteFileInfo[]>([])
  const [loading, setLoading] = useState(false)
  const [revealedKeys, setRevealedKeys] = useState<Record<string, boolean>>({})
  const [collapsedFiles, setCollapsedFiles] = useState<Record<string, boolean>>({})
  const [selectedDb, setSelectedDb] = useState<string>('')
  const [sql, setSql] = useState("SELECT name, type FROM sqlite_master WHERE type IN ('table','view') ORDER BY name;")
  const [queryResult, setQueryResult] = useState<SqliteQueryResult | null>(null)
  const [querying, setQuerying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const showNotice = useCallback((msg: string) => {
    setNotice(msg)
    window.setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 2500)
  }, [])

  const loadData = useCallback(async () => {
    if (!activeRoot) return
    setLoading(true)
    try {
      const data = await fetchEnvAndDbFiles(activeRoot, requestCtx)
      setEnvFiles(data.envFiles)
      setDbFiles(data.dbFiles)
      setSelectedDb((prev) =>
        prev && data.dbFiles.some((d) => d.path === prev) ? prev : data.dbFiles[0]?.path || ''
      )
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [activeRoot, requestCtx])

  useEffect(() => {
    void loadData()
  }, [loadData, refreshSeq])

  const handleRunSql = useCallback(async () => {
    if (!selectedDb || !sql.trim() || querying) return
    setQuerying(true)
    setError(null)
    try {
      const res = await apiQuerySqlite(selectedDb, sql, requestCtx)
      setQueryResult(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setQueryResult(null)
    } finally {
      setQuerying(false)
    }
  }, [selectedDb, sql, querying, requestCtx])

  if (!activeRoot) {
    return <div className={styles.gitEmptyState}>No workspace open</div>
  }

  return (
    <div className={styles.sideTabView}>
      <div className={styles.searchPanelControls}>
        <div className={styles.searchSummaryBar}>
          <span>
            {loading
              ? 'Scanning .env & SQLite files…'
              : `${envFiles.length} .env · ${dbFiles.length} SQLite DB`}
          </span>
          <button
            type="button"
            className={styles.gitMiniBtn}
            onClick={() => void loadData()}
            title="Refresh"
            aria-label="Refresh"
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M13 8A5 5 0 1 1 11.5 4.4M13.3 2.5V5.3H10.5" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
      </div>

      {error && <div className={styles.gitErrorBanner}>{error}</div>}
      {notice && <div className={styles.gitNoticeBanner}>{notice}</div>}

      <div className={styles.sideTabBody}>
        {!loading && envFiles.length === 0 && dbFiles.length === 0 && (
          <div className={styles.gitEmptyState}>No .env or SQLite (.db / .sqlite) files detected</div>
        )}

        {envFiles.map((file) => {
          const isOpen = !collapsedFiles[file.path]
          return (
            <div key={file.path} className={styles.searchFileGroup}>
              <div
                className={styles.searchFileHeader}
                onClick={() => setCollapsedFiles((prev) => ({ ...prev, [file.path]: !prev[file.path] }))}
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
                <span className={styles.taskSourceBadge}>ENV</span>
                <span className={styles.gitFileNameWrap}>
                  <span className={styles.gitFileName}>{file.relativePath}</span>
                </span>
                <button
                  type="button"
                  className={styles.gitMiniBtn}
                  onClick={(e) => {
                    e.stopPropagation()
                    onOpenFile(file.path, 'edit')
                  }}
                  title="Edit file"
                >
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="M11.5 2.5L13.5 4.5L5.2 12.8L2.5 13.5L3.2 10.8L11.5 2.5Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
                  </svg>
                </button>
                <span className={styles.gitGroupCount}>{file.entries.length}</span>
              </div>

              <div className={`${styles.collapseAnim} ${isOpen ? styles.collapseAnimOpen : ''}`}>
                <div className={styles.collapseAnimInner}>
                  {file.missingFromExample.length > 0 && (
                    <div className={styles.envMissingBanner}>
                      Missing vs .env.example: {file.missingFromExample.join(', ')}
                    </div>
                  )}
                  <div className={styles.searchMatchList}>
                    {file.entries.map((entry) => {
                      const kId = `${file.path}:${entry.key}:${entry.line}`
                      const shown = Boolean(revealedKeys[kId])
                      return (
                        <div key={kId} className={styles.toolListRow}>
                          <span className={styles.envKeyName}>{entry.key}</span>
                          <span className={styles.envValueText}>
                            {shown ? entry.value || '(empty)' : '••••••••'}
                          </span>
                          <div className={styles.taskRowActions}>
                            <button
                              type="button"
                              className={styles.taskActionBtn}
                              onClick={() => setRevealedKeys((prev) => ({ ...prev, [kId]: !prev[kId] }))}
                            >
                              {shown ? 'Hide' : 'Show'}
                            </button>
                            <button
                              type="button"
                              className={styles.taskActionBtn}
                              onClick={() => {
                                void copyToClipboard(entry.value)
                                showNotice(`Copied ${entry.key}`)
                              }}
                            >
                              Copy
                            </button>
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

        {dbFiles.length > 0 && (
          <div className={styles.sqliteSection}>
            <div className={styles.sqliteHeaderRow}>
              <span className={styles.taskSourceBadge}>SQLite</span>
              <select
                className={styles.searchFilterInput}
                value={selectedDb}
                onChange={(e) => setSelectedDb(e.target.value)}
              >
                {dbFiles.map((d) => (
                  <option key={d.path} value={d.path}>
                    {d.relativePath} ({(d.sizeBytes / 1024).toFixed(1)} KB)
                  </option>
                ))}
              </select>
            </div>
            <textarea
              className={styles.apiBodyTextarea}
              value={sql}
              onChange={(e) => setSql(e.target.value)}
              placeholder="SELECT * FROM sqlite_master;"
              spellCheck={false}
            />
            <div className={styles.apiSubBar}>
              <span className={styles.taskOutputMeta}>Read-only query (max 200 rows)</span>
              <button
                type="button"
                className={styles.searchReplaceAllBtn}
                disabled={querying || !selectedDb}
                onClick={() => void handleRunSql()}
              >
                {querying ? 'Running…' : 'Run SQL'}
              </button>
            </div>
            {queryResult && (
              <div className={styles.sqliteTableWrap}>
                {queryResult.columns.length === 0 ? (
                  <div className={styles.taskFolderEmpty}>0 rows returned</div>
                ) : (
                  <table className={styles.sqliteTable}>
                    <thead>
                      <tr>
                        {queryResult.columns.map((c) => (
                          <th key={c}>{c}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {queryResult.rows.map((row, idx) => (
                        <tr key={idx}>
                          {queryResult.columns.map((c) => (
                            <td key={c}>{String(row[c] ?? '')}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
