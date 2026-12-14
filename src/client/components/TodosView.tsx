import { useCallback, useEffect, useMemo, useState } from 'react'
import styles from '../explorer.module.css'
import { copyToClipboard, sendToConversation } from '../utils/actions'
import { fetchWorkspaceTodos, type RequestContext, type TodoItem } from '../utils/api'
import type { LineRange } from './FilePreviewModal'

interface TodosViewProps {
  activeRoot: string | null
  requestCtx: RequestContext
  refreshSeq: number
  onOpenFile: (absPath: string, mode: 'code' | 'edit', range?: LineRange) => void
}

const TAG_FILTERS = ['ALL', 'TODO', 'FIXME', 'BUG', 'HACK', 'NOTE'] as const

export function TodosView({ activeRoot, requestCtx, refreshSeq, onOpenFile }: TodosViewProps) {
  const [items, setItems] = useState<TodoItem[]>([])
  const [filesScanned, setFilesScanned] = useState(0)
  const [truncated, setTruncated] = useState(false)
  const [tagFilter, setTagFilter] = useState<(typeof TAG_FILTERS)[number]>('ALL')
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const showNotice = useCallback((msg: string) => {
    setNotice(msg)
    window.setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 2500)
  }, [])

  const loadTodos = useCallback(async () => {
    if (!activeRoot) return
    setLoading(true)
    try {
      const data = await fetchWorkspaceTodos(activeRoot, requestCtx)
      setItems(data.items)
      setFilesScanned(data.filesScanned)
      setTruncated(data.truncated)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [activeRoot, requestCtx])

  useEffect(() => {
    void loadTodos()
  }, [loadTodos, refreshSeq])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return items.filter((item) => {
      if (tagFilter !== 'ALL' && item.tag !== tagFilter) return false
      if (!q) return true
      return (
        item.text.toLowerCase().includes(q) ||
        item.relativePath.toLowerCase().includes(q) ||
        item.tag.toLowerCase().includes(q)
      )
    })
  }, [items, tagFilter, query])

  const handleAskAi = useCallback(
    async (item: TodoItem) => {
      const msg = `Resolve this ${item.tag} in \`${item.relativePath}\` (line ${item.line}):\n\n> ${item.text}`
      const sent = await sendToConversation(msg)
      if (sent) {
        showNotice(`Sent ${item.tag} to Antigravity chat`)
      } else {
        await copyToClipboard(msg)
        showNotice('Copied to clipboard')
      }
    },
    [showNotice]
  )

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
            placeholder="Filter TODOs, FIXMEs, or file…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button
            type="button"
            className={styles.gitToolbarBtn}
            onClick={() => void loadTodos()}
            disabled={loading}
            title="Rescan workspace TODOs"
            aria-label="Rescan workspace TODOs"
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M13 8A5 5 0 1 1 11.5 4.4M13.3 2.5V5.3H10.5" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>

        <div className={styles.apiPillGroup}>
          {TAG_FILTERS.map((tag) => (
            <button
              key={tag}
              type="button"
              className={`${styles.taskActionBtn} ${tagFilter === tag ? styles.searchToggleBtnActive : ''}`}
              onClick={() => setTagFilter(tag)}
            >
              {tag}
            </button>
          ))}
        </div>

        <div className={styles.searchSummaryBar}>
          <span>
            {loading
              ? 'Scanning workspace…'
              : `${filtered.length}${truncated ? '+' : ''} marker${filtered.length === 1 ? '' : 's'} (${filesScanned} files)`}
          </span>
        </div>
      </div>

      {error && <div className={styles.gitErrorBanner}>{error}</div>}
      {notice && <div className={styles.gitNoticeBanner}>{notice}</div>}

      <div className={styles.sideTabBody}>
        {!loading && filtered.length === 0 && (
          <div className={styles.gitEmptyState}>No TODO / FIXME / BUG / HACK markers found</div>
        )}

        {filtered.map((item) => (
          <div
            key={`${item.path}:${item.line}:${item.tag}`}
            className={styles.todoRow}
            onClick={() => onOpenFile(item.path, 'code', { start: item.line, end: item.line })}
            title={`${item.relativePath}:${item.line}`}
          >
            <div className={styles.todoRowTop}>
              <span className={`${styles.todoTagBadge} ${styles[`todoTag_${item.tag}`] || ''}`}>{item.tag}</span>
              <span className={styles.todoFileMeta}>{item.relativePath}:{item.line}</span>
              <div className={styles.taskRowActions} onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  className={styles.taskActionBtn}
                  onClick={() => void handleAskAi(item)}
                  title="Ask Antigravity to resolve"
                >
                  Fix
                </button>
              </div>
            </div>
            <div className={styles.todoText}>{item.text}</div>
          </div>
        ))}
      </div>
    </div>
  )
}
