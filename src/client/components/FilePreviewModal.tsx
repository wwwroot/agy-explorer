import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import styles from '../explorer.module.css'
import { useClosingSnapshot, usePresence } from '../hooks/usePresence'
import { useI18n } from '../i18n'
import { formatMention } from '../utils/actions'
import {
  apiWriteFile,
  fetchGitHeadBaseline,
  type GitDiffResult,
  type GitHeadBaselineResult,
  type ReadFileResult,
  type RequestContext,
} from '../utils/api'
import { buildLineChangeMap, computeLineDiffHunks } from '../utils/line-diff'
import { MarkdownPreview } from '../utils/markdown'
import { CodeEditor } from './CodeEditor'

export interface LineRange {
  start: number
  end: number
}

export interface FileDiffState {
  loading: boolean
  error: string | null
  data: GitDiffResult | null
}

export interface FilePreviewState {
  path: string
  relativePath: string
  loading: boolean
  error: string | null
  data: ReadFileResult | null
  isDeleted?: boolean
  hasGitChange?: boolean
  initialTab?: 'preview' | 'code' | 'edit' | 'diff'
  initialRange?: LineRange | null
  diff?: FileDiffState | null
}

interface FilePreviewModalProps {
  preview: FilePreviewState | null
  activeRoot?: string | null
  requestCtx?: RequestContext
  enableMotion?: boolean
  onClose: () => void
  onRequestDiff?: (path: string) => void
  onFileSaved?: (path: string, content: string, mtimeMs: number) => void
  onReloadFile?: (path: string) => void
}

const MAX_INTERACTIVE_LINES = 4000

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function estimateTokens(text: string): number {
  if (!text) return 0
  return Math.max(1, Math.ceil(text.length / 4))
}

export function formatTokenEstimate(tokens: number): string {
  if (tokens < 1000) return `${tokens}`
  return `${(tokens / 1000).toFixed(1)}k`
}

export function formatLineRangeLabel(range: LineRange): string {
  return range.start === range.end ? `L${range.start}` : `L${range.start}-${range.end}`
}

export function formatMentionWithRange(relativePath: string, range: LineRange | null): string {
  const base = formatMention(relativePath)
  if (!range) return base
  return `${base}#${formatLineRangeLabel(range)}`
}

export function extractLineRangeText(text: string, range: LineRange | null): string {
  if (!range) return text
  const lines = text.split(/\r?\n/)
  const startIdx = Math.max(0, range.start - 1)
  const endIdx = Math.min(lines.length, range.end)
  return lines.slice(startIdx, endIdx).join('\n')
}

function classifyDiffLine(line: string): 'meta' | 'hunk' | 'add' | 'del' | 'context' {
  if (
    line.startsWith('diff --git ') ||
    line.startsWith('index ') ||
    line.startsWith('--- ') ||
    line.startsWith('+++ ') ||
    line.startsWith('new file mode') ||
    line.startsWith('deleted file mode')
  ) {
    return 'meta'
  }
  if (line.startsWith('@@ ')) return 'hunk'
  if (line.startsWith('+')) return 'add'
  if (line.startsWith('-')) return 'del'
  return 'context'
}

interface ParsedDiffRow {
  kind: 'meta' | 'hunk' | 'add' | 'del' | 'context'
  oldNum: number | null
  newNum: number | null
  text: string
}

function parseDiffRows(diffText: string): ParsedDiffRow[] {
  const rawLines = diffText.split(/\r?\n/)
  const rows: ParsedDiffRow[] = []
  let oldLine = 0
  let newLine = 0

  for (const line of rawLines) {
    const kind = classifyDiffLine(line)
    if (kind === 'hunk') {
      const match = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/.exec(line)
      if (match) {
        oldLine = Number.parseInt(match[1], 10)
        newLine = Number.parseInt(match[2], 10)
      }
      rows.push({ kind, oldNum: null, newNum: null, text: line })
      continue
    }
    if (kind === 'meta') {
      rows.push({ kind, oldNum: null, newNum: null, text: line })
      continue
    }
    if (kind === 'add') {
      rows.push({ kind, oldNum: null, newNum: newLine || null, text: line })
      newLine += 1
      continue
    }
    if (kind === 'del') {
      rows.push({ kind, oldNum: oldLine || null, newNum: null, text: line })
      oldLine += 1
      continue
    }
    rows.push({ kind, oldNum: oldLine || null, newNum: newLine || null, text: line })
    if (oldLine > 0) oldLine += 1
    if (newLine > 0) newLine += 1
  }

  return rows
}

export function FilePreviewModal({
  preview,
  activeRoot,
  requestCtx,
  enableMotion = true,
  onClose,
  onRequestDiff,
  onFileSaved,
  onReloadFile,
}: FilePreviewModalProps) {
  const { t } = useI18n()
  const [range, setRange] = useState<LineRange | null>(null)
  const [anchorLine, setAnchorLine] = useState<number | null>(null)
  const [viewMode, setViewMode] = useState<'preview' | 'code' | 'edit' | 'diff'>('code')
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [draftText, setDraftText] = useState('')
  const [baseMtimeMs, setBaseMtimeMs] = useState<number | undefined>(undefined)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saveConflict, setSaveConflict] = useState(false)
  const [savedFlash, setSavedFlash] = useState(false)
  const [baseline, setBaseline] = useState<GitHeadBaselineResult | null>(null)
  const [hunkSummary, setHunkSummary] = useState<{ added: number; modified: number; deleted: number }>({
    added: 0,
    modified: 0,
    deleted: 0,
  })
  const targetLineRef = useRef<HTMLDivElement | null>(null)
  const { mounted, closing } = usePresence(Boolean(preview), enableMotion, 155)
  const activePreview = useClosingSnapshot(preview, mounted)

  const ext = useMemo(() => {
    if (!activePreview) return ''
    return activePreview.path.split('.').pop()?.toLowerCase() || ''
  }, [activePreview])

  const isMarkdown = ext === 'md' || ext === 'markdown' || ext === 'mdx'
  const isSvg = ext === 'svg'
  const hasRichPreview = Boolean(
    activePreview?.data &&
      ((isMarkdown && !activePreview.data.binary) ||
        (isSvg && activePreview.data.media) ||
        (activePreview.data.binary && activePreview.data.media))
  )

  const diskText = activePreview?.data && !activePreview.data.binary ? activePreview.data.text : ''
  const isDirty = Boolean(activePreview?.data && !activePreview.data.binary && draftText !== diskText)

  useEffect(() => {
    if (!preview) return
    setRange(preview.initialRange ?? null)
    setAnchorLine(preview.initialRange?.start ?? null)
    setSaveError(null)
    setSaveConflict(false)
    setSavedFlash(false)
    setBaseline(null)
    if (preview.initialTab) {
      setViewMode(preview.initialTab)
    } else if (isMarkdown || isSvg) {
      setViewMode('preview')
    } else {
      setViewMode('code')
    }
  }, [preview?.path, preview?.initialTab, preview?.initialRange, isMarkdown, isSvg])

  useEffect(() => {
    if (!preview?.data || preview.data.binary) return
    setDraftText(preview.data.text)
    setBaseMtimeMs(preview.data.mtimeMs)
    setSaveConflict(false)
    setSaveError(null)
  }, [preview?.path, preview?.data?.text, preview?.data?.mtimeMs, preview?.data?.binary])

  useEffect(() => {
    if (!preview || !activeRoot || preview.isDeleted) return
    let cancelled = false
    fetchGitHeadBaseline(activeRoot, preview.path, requestCtx)
      .then((res) => {
        if (!cancelled) setBaseline(res)
      })
      .catch(() => {
        if (!cancelled) setBaseline(null)
      })
    return () => {
      cancelled = true
    }
  }, [preview?.path, preview?.isDeleted, activeRoot, requestCtx])

  useEffect(() => {
    if (!preview?.data || preview.loading || viewMode !== 'code' || !preview.initialRange) return
    requestAnimationFrame(() => {
      targetLineRef.current?.scrollIntoView({ block: 'center' })
    })
  }, [preview?.data, preview?.loading, preview?.initialRange, viewMode])

  useEffect(() => {
    if (!preview || viewMode !== 'diff') return
    if (!preview.diff && onRequestDiff) {
      onRequestDiff(preview.path)
    }
  }, [preview, viewMode, onRequestDiff])

  const requestClose = useCallback(() => {
    if (isDirty) {
      const ok = window.confirm('You have unsaved changes. Discard and close?')
      if (!ok) return
    }
    onClose()
  }, [isDirty, onClose])

  useEffect(() => {
    if (!preview) return
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && viewMode !== 'edit') {
        requestClose()
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [preview, viewMode, requestClose])

  const handleSave = useCallback(
    async (force = false) => {
      if (!activePreview || saving || !activePreview.data || activePreview.data.binary) return
      setSaving(true)
      setSaveError(null)
      try {
        const res = await apiWriteFile(
          activePreview.path,
          draftText,
          { expectedMtimeMs: baseMtimeMs, force },
          requestCtx
        )
        setBaseMtimeMs(res.mtimeMs)
        setSaveConflict(false)
        setSavedFlash(true)
        window.setTimeout(() => setSavedFlash(false), 1600)
        onFileSaved?.(activePreview.path, draftText, res.mtimeMs)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (msg.toLowerCase().includes('conflict') || msg.toLowerCase().includes('changed on disk')) {
          setSaveConflict(true)
          setSaveError('File changed on disk (e.g. by AI or external tool). Reload or Overwrite.')
        } else {
          setSaveError(msg)
        }
      } finally {
        setSaving(false)
      }
    },
    [activePreview, saving, draftText, baseMtimeMs, requestCtx, onFileSaved]
  )

  const lines = useMemo(() => {
    if (!activePreview?.data || activePreview.data.binary) return []
    return activePreview.data.text.split(/\r?\n/)
  }, [activePreview?.data])

  const readOnlyLineChangeMap = useMemo(() => {
    if (!baseline?.isRepo || !activePreview?.data || activePreview.data.binary) return new Map()
    const hunks = computeLineDiffHunks(baseline.headText, activePreview.data.text, {
      isRepo: baseline.isRepo,
      isTracked: baseline.isTracked,
    })
    return buildLineChangeMap(hunks)
  }, [baseline, activePreview?.data])

  const selectedText = useMemo(() => {
    if (!activePreview?.data || activePreview.data.binary) return ''
    const src = viewMode === 'edit' ? draftText : activePreview.data.text
    return extractLineRangeText(src, range)
  }, [activePreview?.data, draftText, viewMode, range])

  const diffRows = useMemo(() => {
    const raw = activePreview?.diff?.data?.diff || ''
    if (!raw) return []
    return parseDiffRows(raw)
  }, [activePreview?.diff?.data?.diff])

  const tokenCount = useMemo(() => {
    if (viewMode === 'diff') {
      return estimateTokens(activePreview?.diff?.data?.diff || '')
    }
    return estimateTokens(selectedText)
  }, [viewMode, activePreview?.diff?.data?.diff, selectedText])

  if (!mounted || !activePreview) return null

  const fileName = activePreview.path.split(/[\\/]/).pop() || activePreview.path
  const isPureBinaryImage = Boolean(activePreview.data?.binary && activePreview.data?.media)
  const canToggleRich = Boolean(activePreview.data && !activePreview.data.binary && (isMarkdown || isSvg))
  const canSendOrCopyCode = Boolean(activePreview.data && !activePreview.data.binary)
  const canEdit = Boolean(activePreview.data && !activePreview.data.binary && !activePreview.isDeleted)
  const showDiffTab = Boolean(activePreview.hasGitChange || activePreview.diff || viewMode === 'diff')
  const showTabs = canToggleRich || isPureBinaryImage || showDiffTab || canEdit
  const showVisualPreview = Boolean(
    viewMode === 'preview' &&
      activePreview.data &&
      ((isPureBinaryImage && activePreview.data.media) || hasRichPreview)
  )
  const interactiveLinesEnabled = lines.length > 0 && lines.length <= MAX_INTERACTIVE_LINES
  const diffReady = Boolean(
    activePreview.diff?.data && !activePreview.diff.data.binary && activePreview.diff.data.diff.trim().length > 0
  )

  const subParts: string[] = []
  if (activePreview.data) {
    subParts.push(formatBytes(viewMode === 'edit' ? new Blob([draftText]).size : activePreview.data.size))
  }
  if (viewMode !== 'diff' && canSendOrCopyCode) {
    const lineCount = viewMode === 'edit' ? draftText.split(/\r?\n/).length : lines.length
    subParts.push(t('previewLinesCount', { count: lineCount }))
  }
  if (viewMode === 'diff' ? diffReady : canSendOrCopyCode) {
    subParts.push(t('previewTokens', { tokens: formatTokenEstimate(tokenCount) }))
  }

  const handleLineClick = (lineNum: number, shiftKey: boolean) => {
    if (shiftKey && anchorLine !== null) {
      const start = Math.min(anchorLine, lineNum)
      const end = Math.max(anchorLine, lineNum)
      setRange({ start, end })
      return
    }
    if (range && range.start === lineNum && range.end === lineNum) {
      setRange(null)
      setAnchorLine(null)
      return
    }
    setAnchorLine(lineNum)
    setRange({ start: lineNum, end: lineNum })
  }

  return (
    <div
      className={`${styles.modalBackdrop} ${isFullscreen ? styles.modalBackdropFullscreen : ''} ${closing ? styles.modalBackdropClosing : ''}`}
      role="dialog"
      aria-modal="true"
      onClick={() => !closing && requestClose()}
    >
      <div
        className={`${styles.previewCard} ${isFullscreen ? styles.previewCardFullscreen : ''} ${closing ? styles.modalCardClosing : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.previewHeader}>
          <div className={styles.previewTitleWrap}>
            <div className={styles.previewTitleRow}>
              <div className={styles.previewTitle} title={activePreview.relativePath}>
                {fileName}
              </div>
              {isDirty && <span className={styles.dirtyDot} title="Unsaved changes" />}
              {activePreview.isDeleted && (
                <span className={styles.previewDeletedBadge}>{t('previewDeletedBadge')}</span>
              )}
            </div>
            {subParts.length > 0 && <div className={styles.previewSub}>{subParts.join(' · ')}</div>}
          </div>

          <div className={styles.previewHeaderActions}>
            {showTabs && (
              <div className={styles.segmentedControl} role="tablist" aria-label={t('previewModeLabel')}>
                {(canToggleRich || isPureBinaryImage) && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === 'preview'}
                    className={`${styles.segmentedBtn} ${viewMode === 'preview' ? styles.segmentedBtnActive : ''}`}
                    onClick={() => setViewMode('preview')}
                  >
                    {t('previewModeRendered')}
                  </button>
                )}
                {!isPureBinaryImage && !activePreview.isDeleted && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === 'code'}
                    className={`${styles.segmentedBtn} ${viewMode === 'code' ? styles.segmentedBtnActive : ''}`}
                    onClick={() => setViewMode('code')}
                  >
                    {t('previewModeCode')}
                  </button>
                )}
                {canEdit && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === 'edit'}
                    className={`${styles.segmentedBtn} ${viewMode === 'edit' ? styles.segmentedBtnActive : ''}`}
                    onClick={() => setViewMode('edit')}
                  >
                    Edit
                  </button>
                )}
                {showDiffTab && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === 'diff'}
                    className={`${styles.segmentedBtn} ${viewMode === 'diff' ? styles.segmentedBtnActive : ''}`}
                    onClick={() => setViewMode('diff')}
                  >
                    {t('previewModeDiff')}
                  </button>
                )}
              </div>
            )}

            <button
              type="button"
              className={`${styles.iconBtn} ${isFullscreen ? styles.iconBtnActive : ''}`}
              onClick={() => setIsFullscreen((prev) => !prev)}
              title={isFullscreen ? t('previewRestoreSize') : t('previewMaximize')}
              aria-label={isFullscreen ? t('previewRestoreSize') : t('previewMaximize')}
              aria-pressed={isFullscreen}
            >
              {isFullscreen ? (
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path
                    d="M10 6H13.5M10 6V2.5M10 6L13.5 2.5M6 10H2.5M6 10V13.5M6 10L2.5 13.5"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              ) : (
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path
                    d="M10 2.5H13.5V6M13.5 2.5L9.5 6.5M6 13.5H2.5V10M2.5 13.5L6.5 9.5"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              )}
            </button>

            <button type="button" className={styles.iconBtn} onClick={requestClose} title={t('close')} aria-label={t('close')}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M4 4L12 12M12 4L4 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        </div>

        {viewMode === 'edit' && canEdit && (
          <div className={styles.editorToolbar}>
            <div className={styles.editorToolbarLeft}>
              {baseline?.isRepo && (
                <div className={styles.diffStatsRow} title="Uncommitted git line changes vs HEAD">
                  {hunkSummary.added > 0 && <span className={styles.diffStatAdd}>+{hunkSummary.added}</span>}
                  {hunkSummary.modified > 0 && <span className={styles.diffStatMod}>~{hunkSummary.modified}</span>}
                  {hunkSummary.deleted > 0 && <span className={styles.diffStatDel}>-{hunkSummary.deleted}</span>}
                  {hunkSummary.added === 0 && hunkSummary.modified === 0 && hunkSummary.deleted === 0 && (
                    <span className={styles.previewHint}>Clean vs HEAD</span>
                  )}
                </div>
              )}
              {savedFlash && <span className={styles.savedBadge}>Saved</span>}
            </div>
            <div className={styles.editorToolbarRight}>
              {isDirty && (
                <button
                  type="button"
                  className={styles.editorSecondaryBtn}
                  onClick={() => {
                    setDraftText(diskText)
                    setSaveConflict(false)
                    setSaveError(null)
                  }}
                  disabled={saving}
                >
                  Discard
                </button>
              )}
              <button
                type="button"
                className={styles.editorSaveBtn}
                onClick={() => void handleSave(false)}
                disabled={saving || !isDirty}
                title="Save file (Ctrl+S)"
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        )}

        {saveError && (
          <div className={styles.editorConflictBar}>
            <span>{saveError}</span>
            {saveConflict && (
              <div className={styles.editorConflictActions}>
                <button
                  type="button"
                  className={styles.editorSecondaryBtn}
                  onClick={() => {
                    setSaveConflict(false)
                    setSaveError(null)
                    onReloadFile?.(activePreview.path)
                  }}
                >
                  Reload Disk
                </button>
                <button
                  type="button"
                  className={styles.editorDangerBtn}
                  onClick={() => void handleSave(true)}
                >
                  Overwrite
                </button>
              </div>
            )}
          </div>
        )}

        {viewMode === 'diff' && activePreview.diff?.data && (
          <div className={styles.previewToolbar}>
            <div className={styles.diffStatsRow}>
              <span className={styles.diffStatAdd}>+{activePreview.diff.data.additions}</span>
              <span className={styles.diffStatDel}>-{activePreview.diff.data.deletions}</span>
              {activePreview.diff.data.untracked && <span className={styles.diffTag}>{t('diffUntrackedBadge')}</span>}
              {activePreview.diff.data.truncated && <span className={styles.diffTag}>{t('diffTruncatedBadge')}</span>}
            </div>
            <span className={styles.previewHint}>{t('previewModeDiffHint')}</span>
          </div>
        )}

        {viewMode === 'code' && !activePreview.loading && !activePreview.error && canSendOrCopyCode && !showVisualPreview && (
          <div className={styles.previewToolbar}>
            {range ? (
              <div className={styles.previewRangeBadge}>
                <span>
                  {t('previewSelectedRange', {
                    range: formatLineRangeLabel(range),
                    lines: range.end - range.start + 1,
                    tokens: formatTokenEstimate(tokenCount),
                  })}
                </span>
                <button
                  type="button"
                  className={styles.previewClearBtn}
                  onClick={() => {
                    setRange(null)
                    setAnchorLine(null)
                  }}
                >
                  {t('clearSelection')}
                </button>
              </div>
            ) : (
              <span className={styles.previewHint}>
                {interactiveLinesEnabled
                  ? t('previewLinePickerHint')
                  : t('previewLargeFileFallback', { count: lines.length })}
              </span>
            )}
          </div>
        )}

        <div className={`${styles.previewBody} ${viewMode === 'edit' ? styles.previewBodyEditor : ''}`}>
          <div key={viewMode} className={`${styles.panelFadeIn} ${viewMode === 'edit' ? styles.editorFill : ''}`}>
            {viewMode === 'diff' ? (
              activePreview.diff?.loading ? (
                <div className={styles.previewStatusText}>{t('loading')}</div>
              ) : activePreview.diff?.error ? (
                <div className={styles.previewStatusText}>{activePreview.diff.error}</div>
              ) : activePreview.diff?.data?.binary ? (
                <div className={styles.previewStatusText}>{t('diffBinary')}</div>
              ) : !diffReady ? (
                <div className={styles.previewStatusText}>{t('diffEmpty')}</div>
              ) : (
                <div className={styles.diffLines}>
                  {diffRows.map((row, idx) => {
                    const lineClass =
                      row.kind === 'add'
                        ? styles.diffAddLine
                        : row.kind === 'del'
                          ? styles.diffDelLine
                          : row.kind === 'hunk'
                            ? styles.diffHunkLine
                            : row.kind === 'meta'
                              ? styles.diffMetaLine
                              : styles.diffContextLine
                    return (
                      <div key={idx} className={`${styles.diffLineRow} ${lineClass}`}>
                        <span className={styles.diffGutterNum}>{row.oldNum ?? ''}</span>
                        <span className={styles.diffGutterNum}>{row.newNum ?? ''}</span>
                        <span className={styles.diffLineText}>{row.text.length > 0 ? row.text : ' '}</span>
                      </div>
                    )
                  })}
                </div>
              )
            ) : activePreview.loading ? (
              <div className={styles.previewStatusText}>{t('loading')}</div>
            ) : activePreview.error ? (
              <div className={styles.previewStatusText}>{activePreview.error}</div>
            ) : viewMode === 'edit' && canEdit ? (
              <CodeEditor
                value={draftText}
                filePath={activePreview.path}
                headText={baseline?.headText ?? null}
                isRepo={Boolean(baseline?.isRepo)}
                isTracked={Boolean(baseline?.isTracked)}
                initialLine={activePreview.initialRange?.start ?? null}
                onChange={setDraftText}
                onSave={() => void handleSave(false)}
                onSelectionRangeChange={setRange}
                onHunksSummaryChange={setHunkSummary}
              />
            ) : showVisualPreview && activePreview.data?.media ? (
              <div className={styles.previewImageStage}>
                <img
                  src={activePreview.data.media.dataUrl}
                  alt={fileName}
                  className={`${styles.previewImage} ${isFullscreen ? styles.previewImageFullscreen : ''}`}
                />
              </div>
            ) : showVisualPreview && isMarkdown && activePreview.data ? (
              <div className={styles.previewMarkdownWrap}>
                <MarkdownPreview text={activePreview.data.text} />
              </div>
            ) : activePreview.data?.binary ? (
              <div className={styles.previewStatusText}>
                {t('previewBinary', { size: formatBytes(activePreview.data.size) })}
              </div>
            ) : interactiveLinesEnabled ? (
              <div className={styles.previewCodeLines}>
                {lines.map((lineText, idx) => {
                  const lineNum = idx + 1
                  const inRange = Boolean(range && lineNum >= range.start && lineNum <= range.end)
                  const isScrollTarget = Boolean(
                    activePreview.initialRange && lineNum === activePreview.initialRange.start
                  )
                  const lineHunk = readOnlyLineChangeMap.get(lineNum)
                  const gutterClass =
                    lineHunk?.kind === 'added'
                      ? styles.previewGitAdd
                      : lineHunk?.kind === 'modified'
                        ? styles.previewGitMod
                        : lineHunk?.kind === 'deleted'
                          ? styles.previewGitDel
                          : ''
                  return (
                    <div
                      key={lineNum}
                      ref={isScrollTarget ? targetLineRef : undefined}
                      className={`${styles.previewLineRow} ${inRange ? styles.previewLineRowSelected : ''} ${gutterClass}`}
                    >
                      <button
                        type="button"
                        className={styles.previewLineNum}
                        onClick={(e) => handleLineClick(lineNum, e.shiftKey)}
                        title={t('previewLineNumberTooltip', { line: lineNum })}
                      >
                        {lineNum}
                      </button>
                      <span className={styles.previewLineCode}>{lineText.length > 0 ? lineText : ' '}</span>
                    </div>
                  )
                })}
              </div>
            ) : (
              <pre className={styles.previewRawPre}>{activePreview.data?.text || ''}</pre>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
