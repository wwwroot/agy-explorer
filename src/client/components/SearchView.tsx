import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import styles from '../explorer.module.css'
import {
  apiReplaceInFiles,
  fetchContentSearchResults,
  type ContentSearchMatch,
  type RequestContext,
} from '../utils/api'
import { FileIcon } from '../utils/file-icons'
import type { LineRange } from './FilePreviewModal'

interface SearchViewProps {
  activeRoot: string | null
  requestCtx: RequestContext
  includeHidden: boolean
  refreshSeq: number
  onFilesMutated: () => void
  onOpenFile: (absPath: string, mode: 'code' | 'edit', range?: LineRange) => void
}

interface FileMatchGroup {
  path: string
  name: string
  relativePath: string
  dir: string
  matches: ContentSearchMatch[]
}

function splitDirAndName(relPath: string): { name: string; dir: string } {
  const norm = relPath.replace(/\\/g, '/')
  const idx = norm.lastIndexOf('/')
  if (idx === -1) return { name: norm, dir: '' }
  return { name: norm.slice(idx + 1), dir: norm.slice(0, idx) }
}

export function SearchView({
  activeRoot,
  requestCtx,
  includeHidden,
  refreshSeq,
  onFilesMutated,
  onOpenFile,
}: SearchViewProps) {
  const [query, setQuery] = useState('')
  const [replacement, setReplacement] = useState('')
  const [showReplace, setShowReplace] = useState(false)
  const [showFilters, setShowFilters] = useState(false)
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [wholeWord, setWholeWord] = useState(false)
  const [useRegex, setUseRegex] = useState(false)
  const [respectGitignore, setRespectGitignore] = useState(true)
  const [includeGlob, setIncludeGlob] = useState('')
  const [excludeGlob, setExcludeGlob] = useState('')

  const [matches, setMatches] = useState<ContentSearchMatch[]>([])
  const [filesSearched, setFilesSearched] = useState(0)
  const [truncated, setTruncated] = useState(false)
  const [loading, setLoading] = useState(false)
  const [replacing, setReplacing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [collapsedFiles, setCollapsedFiles] = useState<Record<string, boolean>>({})

  const searchSeqRef = useRef(0)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const showNotice = useCallback((msg: string) => {
    setNotice(msg)
    window.setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 3000)
  }, [])

  const runSearch = useCallback(async () => {
    const trimmed = query.trim()
    if (!activeRoot || !trimmed) {
      setMatches([])
      setFilesSearched(0)
      setTruncated(false)
      setError(null)
      setLoading(false)
      return
    }
    const seq = ++searchSeqRef.current
    setLoading(true)
    setError(null)
    try {
      const res = await fetchContentSearchResults(
        activeRoot,
        trimmed,
        {
          includeHidden,
          caseSensitive,
          respectGitignore,
          fileGlob: includeGlob || undefined,
          excludeGlob: excludeGlob || undefined,
          regex: useRegex,
          wholeWord,
          maxResults: 400,
        },
        requestCtx
      )
      if (seq !== searchSeqRef.current) return
      setMatches(res.matches)
      setFilesSearched(res.filesSearched)
      setTruncated(res.truncated)
    } catch (err) {
      if (seq !== searchSeqRef.current) return
      setError(err instanceof Error ? err.message : String(err))
      setMatches([])
    } finally {
      if (seq === searchSeqRef.current) setLoading(false)
    }
  }, [
    activeRoot,
    query,
    includeHidden,
    caseSensitive,
    respectGitignore,
    includeGlob,
    excludeGlob,
    useRegex,
    wholeWord,
    requestCtx,
  ])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runSearch()
    }, 220)
    return () => window.clearTimeout(timer)
  }, [runSearch, refreshSeq])

  const grouped = useMemo<FileMatchGroup[]>(() => {
    const map = new Map<string, FileMatchGroup>()
    for (const m of matches) {
      let grp = map.get(m.path)
      if (!grp) {
        const { name, dir } = splitDirAndName(m.relativePath)
        grp = { path: m.path, name, relativePath: m.relativePath, dir, matches: [] }
        map.set(m.path, grp)
      }
      grp.matches.push(m)
    }
    return Array.from(map.values())
  }, [matches])

  const handleReplace = useCallback(
    async (filePaths?: string[]) => {
      if (!activeRoot || !query.trim() || replacing) return
      const targetFilesCount = filePaths ? filePaths.length : grouped.length
      if (targetFilesCount === 0) return
      const label = filePaths
        ? `Replace occurrences of "${query}" with "${replacement}" in "${splitDirAndName(filePaths[0]!).name}"?`
        : `Replace occurrences of "${query}" with "${replacement}" across ${targetFilesCount} file${targetFilesCount === 1 ? '' : 's'}?`
      if (!window.confirm(label)) return

      setReplacing(true)
      setError(null)
      try {
        const res = await apiReplaceInFiles(
          activeRoot,
          query,
          replacement,
          {
            filePaths,
            includeHidden,
            caseSensitive,
            respectGitignore,
            fileGlob: includeGlob || undefined,
            excludeGlob: excludeGlob || undefined,
            regex: useRegex,
            wholeWord,
          },
          requestCtx
        )
        showNotice(
          `Replaced ${res.totalReplacements} occurrence${res.totalReplacements === 1 ? '' : 's'} in ${res.filesModified} file${res.filesModified === 1 ? '' : 's'}`
        )
        onFilesMutated()
        await runSearch()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setReplacing(false)
      }
    },
    [
      activeRoot,
      query,
      replacement,
      replacing,
      grouped.length,
      includeHidden,
      caseSensitive,
      respectGitignore,
      includeGlob,
      excludeGlob,
      useRegex,
      wholeWord,
      requestCtx,
      showNotice,
      onFilesMutated,
      runSearch,
    ]
  )

  const renderLineSnippet = (m: ContentSearchMatch) => {
    const start = Math.max(0, m.column - 1)
    const len = Math.max(1, m.matchLength ?? query.trim().length)
    const windowStart = start > 32 ? start - 22 : 0
    const prefix = windowStart > 0 ? '…' : ''
    const before = m.lineText.slice(windowStart, start)
    const matched = m.lineText.slice(start, start + len)
    const after = m.lineText.slice(start + len)
    return (
      <span className={styles.searchLineSnippet}>
        {prefix && <span className={styles.searchSnippetEllipsis}>{prefix}</span>}
        <span>{before}</span>
        <mark className={showReplace ? styles.searchHitStrike : styles.searchHitMark}>{matched}</mark>
        {showReplace && <span className={styles.searchHitReplace}>{replacement}</span>}
        <span>{after}</span>
      </span>
    )
  }

  if (!activeRoot) {
    return <div className={styles.gitEmptyState}>No workspace open</div>
  }

  return (
    <div className={styles.sideTabView}>
      <div className={styles.searchPanelControls}>
        <div className={styles.searchInputRow}>
          <button
            type="button"
            className={styles.searchExpandBtn}
            onClick={() => setShowReplace((v) => !v)}
            title={showReplace ? 'Hide Replace' : 'Toggle Replace'}
            aria-label="Toggle Replace"
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 16 16"
              fill="none"
              className={`${styles.gitChevron} ${showReplace ? styles.gitChevronOpen : ''}`}
              aria-hidden="true"
            >
              <path d="M6 4.2L10.2 8L6 11.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>

          <div className={styles.searchFieldWrap}>
            <input
              ref={inputRef}
              type="text"
              className={styles.searchPanelInput}
              placeholder="Search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void runSearch()
              }}
            />
            <div className={styles.searchInlineToggles}>
              <button
                type="button"
                className={`${styles.searchToggleBtn} ${caseSensitive ? styles.searchToggleBtnActive : ''}`}
                onClick={() => setCaseSensitive((v) => !v)}
                title="Match Case"
              >
                Aa
              </button>
              <button
                type="button"
                className={`${styles.searchToggleBtn} ${wholeWord ? styles.searchToggleBtnActive : ''}`}
                onClick={() => setWholeWord((v) => !v)}
                title="Match Whole Word"
              >
                ab
              </button>
              <button
                type="button"
                className={`${styles.searchToggleBtn} ${useRegex ? styles.searchToggleBtnActive : ''}`}
                onClick={() => setUseRegex((v) => !v)}
                title="Use Regular Expression"
              >
                .*
              </button>
            </div>
          </div>

          <button
            type="button"
            className={`${styles.gitToolbarBtn} ${showFilters ? styles.searchToggleBtnActive : ''}`}
            onClick={() => setShowFilters((v) => !v)}
            title="Toggle Search Details (Include / Exclude)"
            aria-label="Toggle Search Details"
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="3.5" cy="8" r="1.2" fill="currentColor" />
              <circle cx="8" cy="8" r="1.2" fill="currentColor" />
              <circle cx="12.5" cy="8" r="1.2" fill="currentColor" />
            </svg>
          </button>
        </div>

        <div className={`${styles.collapseAnim} ${showReplace ? styles.collapseAnimOpen : ''}`}>
          <div className={styles.collapseAnimInner}>
            <div className={styles.searchReplaceRow}>
              <input
                type="text"
                className={styles.searchPanelInput}
                placeholder="Replace"
                value={replacement}
                onChange={(e) => setReplacement(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    void handleReplace()
                  }
                }}
              />
              <button
                type="button"
                className={styles.searchReplaceAllBtn}
                disabled={replacing || loading || grouped.length === 0 || !query.trim()}
                onClick={() => void handleReplace()}
                title="Replace All (Ctrl+Enter)"
              >
                {replacing ? '…' : 'Replace All'}
              </button>
            </div>
          </div>
        </div>

        <div className={`${styles.collapseAnim} ${showFilters ? styles.collapseAnimOpen : ''}`}>
          <div className={styles.collapseAnimInner}>
            <div className={styles.searchFilterGrid}>
              <input
                type="text"
                className={styles.searchFilterInput}
                placeholder="Files to include (e.g. *.ts, src/**)"
                value={includeGlob}
                onChange={(e) => setIncludeGlob(e.target.value)}
              />
              <input
                type="text"
                className={styles.searchFilterInput}
                placeholder="Files to exclude (e.g. *.min.js, dist)"
                value={excludeGlob}
                onChange={(e) => setExcludeGlob(e.target.value)}
              />
              <label className={styles.searchCheckboxLabel}>
                <input
                  type="checkbox"
                  checked={respectGitignore}
                  onChange={(e) => setRespectGitignore(e.target.checked)}
                />
                <span>Respect .gitignore</span>
              </label>
            </div>
          </div>
        </div>

        <div className={styles.searchSummaryBar}>
          <span>
            {!query.trim()
              ? 'Type to search across workspace'
              : loading
                ? 'Searching…'
                : `${matches.length}${truncated ? '+' : ''} result${matches.length === 1 ? '' : 's'} in ${grouped.length} file${grouped.length === 1 ? '' : 's'} (${filesSearched} scanned)`}
          </span>
          {query.trim() && (
            <button
              type="button"
              className={styles.gitMiniBtn}
              onClick={() => void runSearch()}
              title="Refresh search"
              aria-label="Refresh search"
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M13 8A5 5 0 1 1 11.5 4.4M13.3 2.5V5.3H10.5" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          )}
        </div>
      </div>

      {error && <div className={styles.gitErrorBanner}>{error}</div>}
      {notice && <div className={styles.gitNoticeBanner}>{notice}</div>}

      <div className={styles.sideTabBody}>
        {query.trim() && !loading && grouped.length === 0 && !error && (
          <div className={styles.gitEmptyState}>No results found</div>
        )}

        {grouped.map((group) => {
          const isOpen = !collapsedFiles[group.path]
          return (
            <div key={group.path} className={styles.searchFileGroup}>
              <div
                className={styles.searchFileHeader}
                onClick={() => setCollapsedFiles((prev) => ({ ...prev, [group.path]: !prev[group.path] }))}
                title={group.relativePath}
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
                <span className={styles.gitFileIcon}>
                  <FileIcon name={group.name} />
                </span>
                <span className={styles.gitFileNameWrap}>
                  <span className={styles.gitFileName}>{group.name}</span>
                  {group.dir && <span className={styles.gitFileDir}>{group.dir}</span>}
                </span>
                <div className={styles.gitRowHoverActions} onClick={(e) => e.stopPropagation()}>
                  {showReplace && (
                    <button
                      type="button"
                      className={styles.gitMiniBtn}
                      onClick={() => void handleReplace([group.path])}
                      title={`Replace in ${group.name}`}
                      disabled={replacing}
                    >
                      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                        <path d="M3 5H11M11 5L8.5 2.5M11 5L8.5 7.5M13 11H5M5 11L7.5 8.5M5 11L7.5 13.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                  )}
                </div>
                <span className={styles.gitGroupCount}>{group.matches.length}</span>
              </div>

              <div className={`${styles.collapseAnim} ${isOpen ? styles.collapseAnimOpen : ''}`}>
                <div className={styles.collapseAnimInner}>
                  <div className={styles.searchMatchList}>
                    {group.matches.map((m) => (
                      <div
                        key={`${m.path}:${m.line}:${m.column}`}
                        className={styles.searchMatchRow}
                        onClick={() => onOpenFile(m.path, 'code', { start: m.line, end: m.line })}
                        title={`${m.relativePath}:${m.line}:${m.column}`}
                      >
                        <span className={styles.searchLineNum}>{m.line}</span>
                        {renderLineSnippet(m)}
                        <div className={styles.gitRowHoverActions} onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className={styles.gitMiniBtn}
                            onClick={() => onOpenFile(m.path, 'edit', { start: m.line, end: m.line })}
                            title="Edit file"
                            aria-label="Edit file"
                          >
                            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                              <path d="M11.5 2.5L13.5 4.5L5.2 12.8L2.5 13.5L3.2 10.8L11.5 2.5Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
                            </svg>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
