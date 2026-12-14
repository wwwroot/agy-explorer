import { useCallback, useEffect, useMemo, useState } from 'react'
import styles from '../explorer.module.css'
import { copyToClipboard } from '../utils/actions'
import {
  apiGitFetch,
  apiGitPull,
  apiGitPush,
  fetchGitCommitDetail,
  fetchGitCommitFileDiff,
  fetchGitGraph,
  fetchGitRefs,
  type GitCommitDetail,
  type GitGraphCommit,
  type GitRefsResult,
  type GitScmState,
  type RequestContext,
} from '../utils/api'

interface GitCommitGraphProps {
  repos: GitScmState[]
  selectedRepoRoot: string
  onSelectRepo: (repoRoot: string) => void
  expanded: boolean
  onToggleExpanded: () => void
  refreshSeq: number
  requestCtx: RequestContext
  onGitMutated: () => void
  onOpenHistoricalDiff?: (title: string, relPath: string, diffText: string) => void
}

const LANE_COLORS = ['#c084fc', '#38bdf8', '#34d399', '#fbbf24', '#fb7185', '#22d3ee', '#f97316', '#818cf8']
const LANE_WIDTH = 13
const ROW_HEIGHT = 26

interface GraphEdge {
  fromLane: number
  toLane: number
  color: string
  isMerge: boolean
}

interface GraphRowLayout {
  commit: GitGraphCommit
  lane: number
  color: string
  passThroughLanes: Array<{ lane: number; color: string }>
  outgoingEdges: GraphEdge[]
  maxLane: number
}

function computeGraphLayout(commits: GitGraphCommit[]): GraphRowLayout[] {
  const lanes: Array<string | null> = []
  const laneColorIdx: number[] = []
  let nextColor = 0

  const allocColor = () => {
    const c = nextColor % LANE_COLORS.length
    nextColor++
    return c
  }

  const rows: GraphRowLayout[] = []

  for (const commit of commits) {
    let myLane = lanes.indexOf(commit.hash)
    if (myLane === -1) {
      const empty = lanes.indexOf(null)
      if (empty !== -1) {
        myLane = empty
        lanes[myLane] = commit.hash
        laneColorIdx[myLane] = allocColor()
      } else {
        myLane = lanes.length
        lanes.push(commit.hash)
        laneColorIdx.push(allocColor())
      }
    }

    const myColor = LANE_COLORS[laneColorIdx[myLane] ?? 0]

    const incomingDuplicateLanes: number[] = []
    for (let i = 0; i < lanes.length; i++) {
      if (i !== myLane && lanes[i] === commit.hash) {
        incomingDuplicateLanes.push(i)
        lanes[i] = null
      }
    }

    const passThroughLanes: Array<{ lane: number; color: string }> = []
    for (let i = 0; i < lanes.length; i++) {
      if (i !== myLane && lanes[i] !== null) {
        passThroughLanes.push({ lane: i, color: LANE_COLORS[laneColorIdx[i] ?? 0] })
      }
    }

    const outgoingEdges: GraphEdge[] = []
    if (commit.parents.length === 0) {
      lanes[myLane] = null
    } else {
      const firstParent = commit.parents[0]
      const existingFirst = lanes.findIndex((h, idx) => idx !== myLane && h === firstParent)
      if (existingFirst !== -1) {
        lanes[myLane] = null
        outgoingEdges.push({ fromLane: myLane, toLane: existingFirst, color: myColor, isMerge: false })
      } else {
        lanes[myLane] = firstParent
        outgoingEdges.push({ fromLane: myLane, toLane: myLane, color: myColor, isMerge: false })
      }

      for (let pIdx = 1; pIdx < commit.parents.length; pIdx++) {
        const parentHash = commit.parents[pIdx]
        let targetLane = lanes.indexOf(parentHash)
        if (targetLane === -1) {
          const empty = lanes.indexOf(null)
          if (empty !== -1) {
            targetLane = empty
            lanes[targetLane] = parentHash
            laneColorIdx[targetLane] = allocColor()
          } else {
            targetLane = lanes.length
            lanes.push(parentHash)
            laneColorIdx.push(allocColor())
          }
        }
        outgoingEdges.push({
          fromLane: myLane,
          toLane: targetLane,
          color: LANE_COLORS[laneColorIdx[targetLane] ?? 0],
          isMerge: true,
        })
      }
    }

    while (lanes.length > 0 && lanes[lanes.length - 1] === null) {
      lanes.pop()
      laneColorIdx.pop()
    }

    const maxLane = Math.max(
      myLane,
      ...passThroughLanes.map((p) => p.lane),
      ...outgoingEdges.map((e) => Math.max(e.fromLane, e.toLane)),
      ...incomingDuplicateLanes,
      0
    )

    rows.push({ commit, lane: myLane, color: myColor, passThroughLanes, outgoingEdges, maxLane })
  }

  return rows
}

function formatRelativeLong(tsSec: number): string {
  if (!tsSec) return ''
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - tsSec)
  if (diff < 60) return 'just now'
  if (diff < 3600) {
    const m = Math.floor(diff / 60)
    return `${m} minute${m === 1 ? '' : 's'} ago`
  }
  if (diff < 86400) {
    const h = Math.floor(diff / 3600)
    return `${h} hour${h === 1 ? '' : 's'} ago`
  }
  if (diff < 2592000) {
    const d = Math.floor(diff / 86400)
    return `${d} day${d === 1 ? '' : 's'} ago`
  }
  if (diff < 31536000) {
    const mo = Math.floor(diff / 2592000)
    return `${mo} month${mo === 1 ? '' : 's'} ago`
  }
  const y = Math.floor(diff / 31536000)
  return `${y} year${y === 1 ? '' : 's'} ago`
}

function formatExactDate(tsSec: number): string {
  if (!tsSec) return ''
  try {
    return new Date(tsSec * 1000).toLocaleString(undefined, {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    })
  } catch {
    return new Date(tsSec * 1000).toLocaleString()
  }
}

export function GitCommitGraph({
  repos,
  selectedRepoRoot,
  onSelectRepo,
  expanded,
  onToggleExpanded,
  refreshSeq,
  requestCtx,
  onGitMutated,
  onOpenHistoricalDiff,
}: GitCommitGraphProps) {
  const activeRepo = useMemo(
    () => repos.find((r) => r.repoRoot === selectedRepoRoot) ?? repos[0] ?? null,
    [repos, selectedRepoRoot]
  )
  const repoRoot = activeRepo?.repoRoot || ''

  const [selectedRefs, setSelectedRefs] = useState<string[]>(['__AUTO__'])
  const [refModalOpen, setRefModalOpen] = useState(false)
  const [draftRefs, setDraftRefs] = useState<string[]>(['__AUTO__'])
  const [refQuery, setRefQuery] = useState('')
  const [refsData, setRefsData] = useState<GitRefsResult | null>(null)

  const [repoModalOpen, setRepoModalOpen] = useState(false)
  const [repoQuery, setRepoQuery] = useState('')

  const [commits, setCommits] = useState<GitGraphCommit[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [syncBusy, setSyncBusy] = useState(false)

  const [activeCommitModal, setActiveCommitModal] = useState<GitGraphCommit | null>(null)
  const [detailCache, setDetailCache] = useState<Record<string, GitCommitDetail>>({})
  const [detailLoadingHash, setDetailLoadingHash] = useState<string | null>(null)
  const [copiedHash, setCopiedHash] = useState<string | null>(null)

  useEffect(() => {
    if (!refModalOpen && !repoModalOpen && !activeCommitModal) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setRefModalOpen(false)
        setRepoModalOpen(false)
        setActiveCommitModal(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [refModalOpen, repoModalOpen, activeCommitModal])

  const ensureDetail = useCallback(
    async (hash: string) => {
      if (!repoRoot || detailCache[hash]) return
      setDetailLoadingHash(hash)
      try {
        const d = await fetchGitCommitDetail(repoRoot, hash, requestCtx)
        setDetailCache((prev) => ({ ...prev, [hash]: d }))
      } catch {} finally {
        setDetailLoadingHash((prev) => (prev === hash ? null : prev))
      }
    },
    [repoRoot, detailCache, requestCtx]
  )

  const loadGraph = useCallback(
    async (skip = 0, append = false) => {
      if (!repoRoot || !expanded) return
      if (append) setLoadingMore(true)
      else setLoading(true)
      setError(null)
      try {
        const res = await fetchGitGraph(
          repoRoot,
          { refs: selectedRefs, limit: 60, skip },
          requestCtx
        )
        setCommits((prev) => (append ? [...prev, ...res.commits] : res.commits))
        setHasMore(res.hasMore)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setLoading(false)
        setLoadingMore(false)
      }
    },
    [repoRoot, expanded, selectedRefs, requestCtx]
  )

  useEffect(() => {
    if (!expanded) return
    void loadGraph(0, false)
  }, [loadGraph, refreshSeq, expanded])

  useEffect(() => {
    setSelectedRefs(['__AUTO__'])
    setDetailCache({})
    setRefsData(null)
    setActiveCommitModal(null)
  }, [repoRoot])

  const openRefModal = useCallback(async () => {
    if (!repoRoot) return
    setDraftRefs(selectedRefs)
    setRefQuery('')
    setRefModalOpen(true)
    try {
      const data = await fetchGitRefs(repoRoot, requestCtx)
      setRefsData(data)
    } catch {
      setRefsData({ branches: [], remotes: [], tags: [] })
    }
  }, [repoRoot, selectedRefs, requestCtx])

  const toggleDraftRef = (refKey: string) => {
    setDraftRefs((prev) => {
      if (refKey === '__ALL__') {
        return prev.includes('__ALL__') ? ['__AUTO__'] : ['__ALL__']
      }
      if (refKey === '__AUTO__') {
        return prev.includes('__AUTO__') ? [] : ['__AUTO__']
      }
      const cleaned = prev.filter((r) => r !== '__ALL__' && r !== '__AUTO__')
      if (cleaned.includes(refKey)) {
        const next = cleaned.filter((r) => r !== refKey)
        return next.length > 0 ? next : ['__AUTO__']
      }
      return [...cleaned, refKey]
    })
  }

  const handleOpenCommitModal = useCallback(
    (commit: GitGraphCommit) => {
      setActiveCommitModal(commit)
      void ensureDetail(commit.hash)
    },
    [ensureDetail]
  )

  const handleOpenCommitFile = useCallback(
    async (hash: string, relPath: string) => {
      if (!onOpenHistoricalDiff || !repoRoot) return
      try {
        const diff = await fetchGitCommitFileDiff(repoRoot, hash, relPath, requestCtx)
        setActiveCommitModal(null)
        onOpenHistoricalDiff(`${hash.slice(0, 7)} · ${relPath}`, relPath, diff)
      } catch {}
    },
    [repoRoot, requestCtx, onOpenHistoricalDiff]
  )

  const runQuickSync = async (kind: 'fetch' | 'pull' | 'push') => {
    if (!repoRoot || syncBusy) return
    setSyncBusy(true)
    try {
      if (kind === 'fetch') await apiGitFetch(repoRoot, requestCtx)
      else if (kind === 'pull') await apiGitPull(repoRoot, requestCtx)
      else await apiGitPush(repoRoot, requestCtx)
      onGitMutated()
      await loadGraph(0, false)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSyncBusy(false)
    }
  }

  const layoutRows = useMemo(() => computeGraphLayout(commits), [commits])
  const globalMaxLane = useMemo(() => {
    let m = 0
    for (const r of layoutRows) {
      if (r.maxLane > m) m = r.maxLane
    }
    return Math.min(m, 7)
  }, [layoutRows])
  const svgWidth = (globalMaxLane + 1) * LANE_WIDTH + 8

  const refButtonLabel = useMemo(() => {
    if (selectedRefs.includes('__ALL__')) return 'All'
    if (selectedRefs.includes('__AUTO__') && selectedRefs.length === 1) return 'Auto'
    if (selectedRefs.length === 1) return selectedRefs[0]
    return `${selectedRefs.length} refs`
  }, [selectedRefs])

  const filteredRefs = useMemo(() => {
    const q = refQuery.trim().toLowerCase()
    const match = (s: string) => !q || s.toLowerCase().includes(q)
    return {
      branches: (refsData?.branches ?? []).filter((r) => match(r.name) || match(r.hash)),
      remotes: (refsData?.remotes ?? []).filter((r) => match(r.name) || match(r.hash)),
      tags: (refsData?.tags ?? []).filter((r) => match(r.name) || match(r.hash)),
    }
  }, [refsData, refQuery])

  const filteredRepos = useMemo(() => {
    const q = repoQuery.trim().toLowerCase()
    if (!q) return repos
    return repos.filter(
      (r) => r.repoName.toLowerCase().includes(q) || r.repoRelPath.toLowerCase().includes(q)
    )
  }, [repos, repoQuery])

  const modalDetail = activeCommitModal ? detailCache[activeCommitModal.hash] : null

  return (
    <section className={`${styles.graphSectionRoot} ${expanded ? styles.graphSectionExpanded : styles.graphSectionCollapsed}`}>
      <div className={styles.gitSectionHeader} onClick={onToggleExpanded}>
        <svg
          className={`${styles.gitChevronSvg} ${expanded ? styles.chevronOpen : ''}`}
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
        <span className={styles.gitGroupTitle}>Graph</span>

        {expanded && activeRepo && (
          <div className={styles.graphHeaderTools} onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className={styles.graphHeaderChip}
              onClick={() => {
                setRepoQuery('')
                setRepoModalOpen(true)
              }}
              title={`Switch repository: ${activeRepo.repoName}`}
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M3 2.5H13V13.5H3V2.5ZM5.5 2.5V13.5"
                  stroke="currentColor"
                  strokeWidth="1.3"
                  strokeLinejoin="round"
                />
              </svg>
              <span className={styles.graphHeaderChipText}>{activeRepo.repoName}</span>
            </button>

            <button
              type="button"
              className={styles.graphHeaderChip}
              onClick={() => void openRefModal()}
              title="Select history item references to view"
            >
              <span>{refButtonLabel}</span>
            </button>

            <button
              type="button"
              className={styles.gitToolbarBtn}
              onClick={() => void runQuickSync('fetch')}
              disabled={syncBusy}
              title="Fetch"
              aria-label="Fetch"
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <circle cx="8" cy="8" r="5" stroke="currentColor" strokeWidth="1.35" />
                <circle cx="8" cy="8" r="1.8" fill="currentColor" />
              </svg>
            </button>
            <button
              type="button"
              className={styles.gitToolbarBtn}
              onClick={() => void runQuickSync('pull')}
              disabled={syncBusy}
              title="Pull"
              aria-label="Pull"
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M8 3V12.5M8 12.5L4.5 9M8 12.5L11.5 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            <button
              type="button"
              className={styles.gitToolbarBtn}
              onClick={() => void runQuickSync('push')}
              disabled={syncBusy}
              title="Push"
              aria-label="Push"
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M8 13V3.5M8 3.5L4.5 7M8 3.5L11.5 7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            <button
              type="button"
              className={styles.gitToolbarBtn}
              onClick={() => void loadGraph(0, false)}
              disabled={loading}
              title="Refresh graph"
              aria-label="Refresh graph"
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M13 8A5 5 0 1 1 11.5 4.4M13.3 2.5V5.3H10.5" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
        )}
      </div>

      <div className={`${styles.sectionBodyAnim} ${expanded ? styles.sectionBodyAnimOpen : ''}`}>
        <div className={styles.graphScrollBody}>
          {loading && commits.length === 0 ? (
            <div className={styles.gitEmptyState}>Loading commit graph…</div>
          ) : error ? (
            <div className={styles.gitErrorBanner}>{error}</div>
          ) : layoutRows.length === 0 ? (
            <div className={styles.gitEmptyState}>No commits yet</div>
          ) : (
            <div className={styles.graphList}>
              {layoutRows.map((row) => {
                const isSelected = activeCommitModal?.hash === row.commit.hash
                const cx = row.lane * LANE_WIDTH + 8
                const cy = ROW_HEIGHT / 2

                return (
                  <div key={row.commit.hash} className={styles.graphRowWrap}>
                    <button
                      type="button"
                      className={`${styles.graphRow} ${isSelected ? styles.graphRowSelected : ''}`}
                      onClick={() => handleOpenCommitModal(row.commit)}
                    >
                      <svg
                        className={styles.graphLaneSvg}
                        width={svgWidth}
                        height={ROW_HEIGHT}
                        viewBox={`0 0 ${svgWidth} ${ROW_HEIGHT}`}
                        aria-hidden="true"
                      >
                        {row.passThroughLanes.map((pt) => {
                          const x = Math.min(pt.lane, 7) * LANE_WIDTH + 8
                          return (
                            <line
                              key={`pt-${pt.lane}`}
                              x1={x}
                              y1={0}
                              x2={x}
                              y2={ROW_HEIGHT}
                              stroke={pt.color}
                              strokeWidth="1.5"
                              strokeOpacity="0.65"
                            />
                          )
                        })}
                        <line x1={cx} y1={0} x2={cx} y2={cy} stroke={row.color} strokeWidth="1.5" strokeOpacity="0.7" />
                        {row.outgoingEdges.map((edge, idx) => {
                          const x1 = Math.min(edge.fromLane, 7) * LANE_WIDTH + 8
                          const x2 = Math.min(edge.toLane, 7) * LANE_WIDTH + 8
                          if (x1 === x2) {
                            return (
                              <line
                                key={`e-${idx}`}
                                x1={x1}
                                y1={cy}
                                x2={x2}
                                y2={ROW_HEIGHT}
                                stroke={edge.color}
                                strokeWidth="1.5"
                                strokeOpacity="0.8"
                              />
                            )
                          }
                          const d = `M ${x1} ${cy} C ${x1} ${ROW_HEIGHT - 2}, ${x2} ${cy + 2}, ${x2} ${ROW_HEIGHT}`
                          return (
                            <path
                              key={`e-${idx}`}
                              d={d}
                              fill="none"
                              stroke={edge.color}
                              strokeWidth="1.5"
                              strokeOpacity="0.8"
                            />
                          )
                        })}
                        <circle
                          cx={cx}
                          cy={cy}
                          r={row.commit.parents.length > 1 ? 3.8 : 3.1}
                          fill={row.commit.parents.length > 1 ? 'var(--agy-bg)' : row.color}
                          stroke={row.color}
                          strokeWidth="1.7"
                        />
                      </svg>

                      <div className={styles.graphRowMain}>
                        <div className={styles.graphRowTop}>
                          <span className={styles.graphSubject}>{row.commit.subject}</span>
                          <span className={styles.graphInlineAuthor}>{row.commit.author}</span>
                        </div>
                      </div>

                      {row.commit.refs.length > 0 && (
                        <div className={styles.graphRefsRight}>
                          {row.commit.refs.slice(0, 2).map((ref, idx) => (
                            <span
                              key={`${ref.kind}-${ref.name}-${idx}`}
                              className={`${styles.graphRefBadge} ${
                                ref.kind === 'head'
                                  ? styles.graphRefHead
                                  : ref.kind === 'tag'
                                    ? styles.graphRefTag
                                    : ref.kind === 'remote'
                                      ? styles.graphRefRemote
                                      : styles.graphRefBranch
                              }`}
                            >
                              {ref.name}
                            </span>
                          ))}
                        </div>
                      )}
                    </button>
                  </div>
                )
              })}

              {hasMore && (
                <button
                  type="button"
                  className={styles.graphLoadMoreBtn}
                  onClick={() => void loadGraph(commits.length, true)}
                  disabled={loadingMore}
                >
                  {loadingMore ? 'Loading…' : 'Load more commits'}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {activeCommitModal && (
        <div
          className={styles.modalBackdrop}
          role="dialog"
          aria-modal="true"
          onClick={() => setActiveCommitModal(null)}
        >
          <div className={styles.commitModalCard} onClick={(e) => e.stopPropagation()}>
            <div className={styles.commitModalTopBar}>
              <div className={styles.commitHoverHeader}>
                <span className={styles.commitHoverAuthor}>
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <circle cx="8" cy="5.5" r="2.6" stroke="currentColor" strokeWidth="1.3" />
                    <path d="M3.2 13.2C3.8 10.7 5.7 9.5 8 9.5C10.3 9.5 12.2 10.7 12.8 13.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
                  </svg>
                  <strong>{modalDetail?.author || activeCommitModal.author}</strong>
                </span>
                <span className={styles.commitHoverDate}>
                  , {formatRelativeLong(activeCommitModal.timestamp)} ({formatExactDate(activeCommitModal.timestamp)})
                </span>
              </div>
              <button
                type="button"
                className={styles.iconBtn}
                onClick={() => setActiveCommitModal(null)}
                aria-label="Close commit details"
              >
                ×
              </button>
            </div>

            <div className={styles.commitModalBody}>
              <div className={styles.commitHoverSubject}>{modalDetail?.subject || activeCommitModal.subject}</div>

              {modalDetail?.body && (
                <div className={styles.commitHoverBody}>
                  {modalDetail.body.split(/\r?\n/).map((line, i) => {
                    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line)
                    if (bullet) {
                      return (
                        <div key={i} className={styles.commitHoverBullet}>
                          <span>•</span>
                          <span>{bullet[1]}</span>
                        </div>
                      )
                    }
                    return line.trim() ? <div key={i}>{line}</div> : <div key={i} style={{ height: 5 }} />
                  })}
                </div>
              )}

              <div className={styles.commitHoverStats}>
                {detailLoadingHash === activeCommitModal.hash && !modalDetail ? (
                  <span className={styles.commitDetailMeta}>Loading commit stats…</span>
                ) : modalDetail ? (
                  <>
                    <span>
                      {modalDetail.files.length} file{modalDetail.files.length === 1 ? '' : 's'} changed,{' '}
                    </span>
                    <span className={styles.diffStatAdd}>{modalDetail.totalAdditions} insertions(+)</span>
                    <span>, </span>
                    <span className={styles.diffStatDel}>{modalDetail.totalDeletions} deletions(-)</span>
                  </>
                ) : (
                  <span className={styles.commitDetailMeta}>No file stats available</span>
                )}
              </div>

              {modalDetail && modalDetail.files.length > 0 && (
                <div className={styles.commitModalFiles}>
                  {modalDetail.files.map((f) => (
                    <button
                      key={f.path}
                      type="button"
                      className={styles.commitFileRow}
                      onClick={() => void handleOpenCommitFile(modalDetail.hash, f.path)}
                      title={`View diff for ${f.path}`}
                    >
                      <span className={styles.commitFileStatus}>{f.status}</span>
                      <span className={styles.commitFilePath}>{f.path}</span>
                      <span className={styles.commitFileStats}>
                        {f.additions > 0 && <span className={styles.diffStatAdd}>+{f.additions}</span>}
                        {f.deletions > 0 && <span className={styles.diffStatDel}>-{f.deletions}</span>}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className={styles.commitHoverFooter}>
              <button
                type="button"
                className={styles.commitHoverLinkBtn}
                onClick={async () => {
                  await copyToClipboard(activeCommitModal.hash)
                  setCopiedHash(activeCommitModal.hash)
                  window.setTimeout(() => setCopiedHash(null), 1400)
                }}
                title="Copy full commit SHA"
              >
                <code>{activeCommitModal.shortHash}</code>
                <span>{copiedHash === activeCommitModal.hash ? '✓' : '⧉'}</span>
              </button>

              {(modalDetail?.remoteWebUrl || activeRepo?.remoteWebUrl) && (
                <>
                  <span className={styles.commitHoverSep}>|</span>
                  <a
                    href={`${modalDetail?.remoteWebUrl || activeRepo?.remoteWebUrl}/commit/${activeCommitModal.hash}`}
                    target="_blank"
                    rel="noreferrer"
                    className={styles.commitHoverLinkBtn}
                  >
                    Open on GitHub
                  </a>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {repoModalOpen && (
        <div
          className={styles.modalBackdrop}
          role="dialog"
          aria-modal="true"
          onClick={() => setRepoModalOpen(false)}
        >
          <div className={styles.repoPickerModal} onClick={(e) => e.stopPropagation()}>
            <div className={styles.repoPickerHeader}>
              <span className={styles.repoPickerTitle}>Select Repository</span>
              <button
                type="button"
                className={styles.iconBtn}
                onClick={() => setRepoModalOpen(false)}
                aria-label="Close repository picker"
              >
                ×
              </button>
            </div>
            {repos.length > 4 && (
              <div className={styles.repoPickerSearchWrap}>
                <input
                  type="text"
                  className={styles.repoPickerSearchInput}
                  placeholder="Filter repositories…"
                  value={repoQuery}
                  onChange={(e) => setRepoQuery(e.target.value)}
                  autoFocus
                />
              </div>
            )}
            <div className={styles.repoPickerList}>
              {filteredRepos.map((r) => {
                const isActive = r.repoRoot === activeRepo?.repoRoot
                return (
                  <button
                    key={r.repoRoot}
                    type="button"
                    className={`${styles.repoPickerRow} ${isActive ? styles.repoPickerRowActive : ''}`}
                    onClick={() => {
                      onSelectRepo(r.repoRoot)
                      setRepoModalOpen(false)
                    }}
                  >
                    <span className={styles.repoPickerCheck}>{isActive ? '✓' : ''}</span>
                    <span className={styles.repoPickerName}>{r.repoName}</span>
                    <span className={styles.repoPickerPath}>
                      {r.repoRelPath !== '.' ? r.repoRelPath : r.branch}
                    </span>
                    <span className={styles.repoPickerBranch}>{r.branch}</span>
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      )}

      {refModalOpen && (
        <div
          className={styles.modalBackdrop}
          role="dialog"
          aria-modal="true"
          onClick={() => setRefModalOpen(false)}
        >
          <div className={styles.refPickerModal} onClick={(e) => e.stopPropagation()}>
            <div className={styles.refPickerTop}>
              <div className={styles.refPickerInputBox}>
                <input
                  type="text"
                  className={styles.refPickerInput}
                  placeholder="Select one/more history item references to view, type to filter"
                  value={refQuery}
                  onChange={(e) => setRefQuery(e.target.value)}
                  autoFocus
                />
                <span className={styles.refPickerCount}>{draftRefs.length} Selected</span>
              </div>
              <button
                type="button"
                className={styles.refPickerOkBtn}
                onClick={() => {
                  setSelectedRefs(draftRefs.length > 0 ? draftRefs : ['__AUTO__'])
                  setRefModalOpen(false)
                }}
              >
                OK
              </button>
            </div>

            <div className={styles.refPickerList}>
              <label className={styles.refPickerRow}>
                <input
                  type="checkbox"
                  className={styles.refCheckbox}
                  checked={draftRefs.includes('__ALL__')}
                  onChange={() => toggleDraftRef('__ALL__')}
                />
                <span className={styles.refPickerName}>All</span>
                <span className={styles.refPickerDesc}>All history item references</span>
              </label>

              <label className={styles.refPickerRow}>
                <input
                  type="checkbox"
                  className={styles.refCheckbox}
                  checked={draftRefs.includes('__AUTO__')}
                  onChange={() => toggleDraftRef('__AUTO__')}
                />
                <span className={styles.refPickerName}>Auto</span>
                <span className={styles.refPickerDesc}>Current history item reference(s)</span>
              </label>

              {filteredRefs.branches.map((b, idx) => (
                <label
                  key={`b-${b.name}`}
                  className={`${styles.refPickerRow} ${idx === 0 ? styles.refPickerGroupFirst : ''}`}
                >
                  <input
                    type="checkbox"
                    className={styles.refCheckbox}
                    checked={draftRefs.includes(b.name)}
                    onChange={() => toggleDraftRef(b.name)}
                  />
                  <span className={styles.refPickerIconSpacer} />
                  <span className={styles.refPickerName}>{b.name}</span>
                  <span className={styles.refPickerDesc}>{b.hash}</span>
                  {idx === 0 && <span className={styles.refPickerGroupTag}>branches</span>}
                </label>
              ))}

              {filteredRefs.remotes.map((r, idx) => (
                <label
                  key={`r-${r.name}`}
                  className={`${styles.refPickerRow} ${idx === 0 ? styles.refPickerGroupFirst : ''}`}
                >
                  <input
                    type="checkbox"
                    className={styles.refCheckbox}
                    checked={draftRefs.includes(r.name)}
                    onChange={() => toggleDraftRef(r.name)}
                  />
                  <span className={styles.refPickerIcon} aria-hidden="true">☁</span>
                  <span className={styles.refPickerName}>{r.name}</span>
                  <span className={styles.refPickerDesc}>Remote branch at {r.hash}</span>
                  {idx === 0 && <span className={styles.refPickerGroupTag}>remote branches</span>}
                </label>
              ))}

              {filteredRefs.tags.map((t, idx) => (
                <label
                  key={`t-${t.name}`}
                  className={`${styles.refPickerRow} ${idx === 0 ? styles.refPickerGroupFirst : ''}`}
                >
                  <input
                    type="checkbox"
                    className={styles.refCheckbox}
                    checked={draftRefs.includes(t.name)}
                    onChange={() => toggleDraftRef(t.name)}
                  />
                  <span className={styles.refPickerIcon} aria-hidden="true">🏷</span>
                  <span className={styles.refPickerName}>{t.name}</span>
                  <span className={styles.refPickerDesc}>Tag at {t.hash}</span>
                  {idx === 0 && <span className={styles.refPickerGroupTag}>tags</span>}
                </label>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
