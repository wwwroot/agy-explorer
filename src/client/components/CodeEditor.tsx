import { useEffect, useMemo, useRef, useState } from 'react'
import { EditorState, RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state'
import {
  EditorView,
  GutterMarker,
  drawSelection,
  gutter,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { HighlightStyle, bracketMatching, indentOnInput, syntaxHighlighting } from '@codemirror/language'
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search'
import { tags } from '@lezer/highlight'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { css } from '@codemirror/lang-css'
import { html } from '@codemirror/lang-html'
import { markdown } from '@codemirror/lang-markdown'
import { python } from '@codemirror/lang-python'
import { rust } from '@codemirror/lang-rust'
import { sql } from '@codemirror/lang-sql'
import { yaml } from '@codemirror/lang-yaml'
import { cpp } from '@codemirror/lang-cpp'
import { go } from '@codemirror/lang-go'
import { buildLineChangeMap, computeLineDiffHunks, type LineChangeKind, type LineDiffHunk } from '../utils/line-diff'
import type { LineRange } from './FilePreviewModal'
import styles from '../explorer.module.css'

export interface CodeEditorProps {
  value: string
  filePath: string
  headText: string | null
  isRepo: boolean
  isTracked: boolean
  readOnly?: boolean
  initialLine?: number | null
  onChange: (nextValue: string) => void
  onSave?: () => void
  onSelectionRangeChange?: (range: LineRange | null) => void
  onHunksSummaryChange?: (summary: { added: number; modified: number; deleted: number }) => void
}

const setGitHunksEffect = StateEffect.define<Map<number, LineDiffHunk>>()

class GitGutterMarker extends GutterMarker {
  readonly kind: LineChangeKind
  readonly hunk: LineDiffHunk

  constructor(hunk: LineDiffHunk) {
    super()
    this.kind = hunk.kind
    this.hunk = hunk
  }

  eq(other: GitGutterMarker): boolean {
    return (
      other.kind === this.kind &&
      other.hunk.startLine === this.hunk.startLine &&
      other.hunk.endLine === this.hunk.endLine &&
      other.hunk.oldLines.length === this.hunk.oldLines.length
    )
  }

  toDOM(): HTMLElement {
    const el = document.createElement('div')
    el.className = `agy-git-gutter-mark agy-git-gutter-${this.kind}`
    el.title =
      this.kind === 'added'
        ? 'Added line (click to inspect/revert)'
        : this.kind === 'modified'
          ? 'Modified line (click to inspect/revert)'
          : 'Deleted lines here (click to inspect/revert)'
    return el
  }
}

const gitHunkMapField = StateField.define<Map<number, LineDiffHunk>>({
  create() {
    return new Map()
  },
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setGitHunksEffect)) {
        return effect.value
      }
    }
    return value
  },
})

function languageForPath(filePath: string): Extension[] {
  const lower = filePath.toLowerCase()
  const ext = lower.split('.').pop() || ''
  switch (ext) {
    case 'ts':
      return [javascript({ typescript: true })]
    case 'tsx':
      return [javascript({ typescript: true, jsx: true })]
    case 'js':
    case 'mjs':
    case 'cjs':
      return [javascript()]
    case 'jsx':
      return [javascript({ jsx: true })]
    case 'json':
    case 'jsonc':
      return [json()]
    case 'css':
    case 'scss':
    case 'less':
      return [css()]
    case 'html':
    case 'htm':
    case 'xml':
    case 'svg':
      return [html()]
    case 'md':
    case 'mdx':
    case 'markdown':
      return [markdown()]
    case 'py':
    case 'pyw':
      return [python()]
    case 'rs':
      return [rust()]
    case 'sql':
      return [sql()]
    case 'yml':
    case 'yaml':
      return [yaml()]
    case 'c':
    case 'h':
    case 'cpp':
    case 'cc':
    case 'cxx':
    case 'hpp':
    case 'cs':
      return [cpp()]
    case 'go':
      return [go()]
    default:
      return []
  }
}

const agyHighlightStyle = HighlightStyle.define([
  { tag: [tags.keyword, tags.modifier, tags.operatorKeyword], color: '#c084fc' },
  { tag: [tags.string, tags.special(tags.string)], color: '#86efac' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: '#fdba74' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: 'var(--agy-muted)', fontStyle: 'italic' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: '#60a5fa' },
  { tag: [tags.typeName, tags.className, tags.namespace], color: '#fcd34d' },
  { tag: [tags.propertyName, tags.attributeName], color: '#7dd3fc' },
  { tag: [tags.tagName], color: '#f87171' },
  { tag: [tags.operator, tags.punctuation], color: 'var(--agy-muted)' },
  { tag: [tags.heading], color: '#60a5fa', fontWeight: '700' },
  { tag: [tags.link, tags.url], color: 'var(--agy-accent)', textDecoration: 'underline' },
])

const agyEditorTheme = EditorView.theme({
  '&': {
    height: '100%',
    backgroundColor: 'var(--agy-bg)',
    color: 'var(--agy-fg)',
    fontFamily: 'var(--agy-mono)',
    fontSize: '12px',
  },
  '.cm-scroller': {
    overflow: 'auto',
    fontFamily: 'var(--agy-mono)',
    lineHeight: '1.55',
  },
  '.cm-content': {
    caretColor: 'var(--agy-accent)',
    padding: '8px 0 32px 0',
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'var(--agy-accent)',
    borderLeftWidth: '1.5px',
  },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'color-mix(in srgb, var(--agy-accent) 26%, transparent)',
  },
  '.cm-activeLine': {
    backgroundColor: 'color-mix(in srgb, var(--agy-fg) 4%, transparent)',
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'color-mix(in srgb, var(--agy-fg) 6%, transparent)',
    color: 'var(--agy-fg)',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--agy-surface)',
    color: 'var(--agy-subtle)',
    borderRight: '1px solid var(--agy-border)',
    userSelect: 'none',
  },
  '.cm-lineNumbers .cm-gutterElement': {
    padding: '0 6px 0 8px',
    minWidth: '34px',
    fontSize: '11px',
  },
  '.cm-agy-git-gutter': {
    width: '10px',
    cursor: 'pointer',
  },
  '.cm-agy-git-gutter .cm-gutterElement': {
    padding: '0',
    display: 'flex',
    alignItems: 'stretch',
    justifyContent: 'center',
  },
  '.agy-git-gutter-mark': {
    width: '3px',
    minHeight: '100%',
    borderRadius: '1px',
  },
  '.agy-git-gutter-added': {
    backgroundColor: '#22c55e',
  },
  '.agy-git-gutter-modified': {
    backgroundColor: '#38bdf8',
  },
  '.agy-git-gutter-deleted': {
    width: '0',
    height: '0',
    minHeight: '0',
    marginTop: 'auto',
    borderTop: '4px solid transparent',
    borderBottom: '4px solid transparent',
    borderLeft: '5px solid #ef4444',
    backgroundColor: 'transparent',
  },
  '.cm-panels': {
    backgroundColor: 'var(--agy-elevated)',
    color: 'var(--agy-fg)',
    borderBottom: '1px solid var(--agy-border)',
  },
  '.cm-searchMatch': {
    backgroundColor: 'color-mix(in srgb, #f59e0b 32%, transparent)',
    outline: '1px solid color-mix(in srgb, #f59e0b 65%, transparent)',
  },
  '.cm-searchMatch.cm-searchMatch-selected': {
    backgroundColor: 'color-mix(in srgb, var(--agy-accent) 42%, transparent)',
  },
  '.cm-textfield': {
    backgroundColor: 'var(--agy-bg)',
    color: 'var(--agy-fg)',
    border: '1px solid var(--agy-border)',
    borderRadius: '4px',
    padding: '2px 6px',
    fontSize: '11.5px',
  },
  '.cm-button': {
    backgroundColor: 'var(--agy-surface)',
    color: 'var(--agy-fg)',
    border: '1px solid var(--agy-border)',
    borderRadius: '4px',
    padding: '2px 7px',
    fontSize: '11px',
    backgroundImage: 'none',
  },
})

export function CodeEditor({
  value,
  filePath,
  headText,
  isRepo,
  isTracked,
  readOnly = false,
  initialLine,
  onChange,
  onSave,
  onSelectionRangeChange,
  onHunksSummaryChange,
}: CodeEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(onChange)
  const onSaveRef = useRef(onSave)
  const onSelRef = useRef(onSelectionRangeChange)
  const [peekHunk, setPeekHunk] = useState<LineDiffHunk | null>(null)

  onChangeRef.current = onChange
  onSaveRef.current = onSave
  onSelRef.current = onSelectionRangeChange

  const hunks = useMemo(
    () => computeLineDiffHunks(headText, value, { isRepo, isTracked }),
    [headText, value, isRepo, isTracked]
  )

  const hunkMap = useMemo(() => buildLineChangeMap(hunks), [hunks])

  useEffect(() => {
    if (!onHunksSummaryChange) return
    let added = 0
    let modified = 0
    let deleted = 0
    for (const h of hunks) {
      if (h.kind === 'added') added += h.newLines.length
      else if (h.kind === 'modified') modified += h.newLines.length
      else deleted += h.oldLines.length
    }
    onHunksSummaryChange({ added, modified, deleted })
  }, [hunks, onHunksSummaryChange])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    const gitGutterExt = gutter({
      class: 'cm-agy-git-gutter',
      markers: (view) => {
        const map = view.state.field(gitHunkMapField)
        const builder = new RangeSetBuilder<GutterMarker>()
        if (map.size === 0) return builder.finish()
        const doc = view.state.doc
        const sortedLines = Array.from(map.keys()).sort((a, b) => a - b)
        for (const lineNum of sortedLines) {
          if (lineNum < 1 || lineNum > doc.lines) continue
          const hunk = map.get(lineNum)
          if (!hunk) continue
          const line = doc.line(lineNum)
          builder.add(line.from, line.from, new GitGutterMarker(hunk))
        }
        return builder.finish()
      },
      domEventHandlers: {
        mousedown(view, line) {
          const lineNum = view.state.doc.lineAt(line.from).number
          const hunk = view.state.field(gitHunkMapField).get(lineNum)
          if (hunk) {
            setPeekHunk((prev) =>
              prev && prev.startLine === hunk.startLine && prev.kind === hunk.kind ? null : hunk
            )
            return true
          }
          return false
        },
      },
    })

    const saveKeymap = keymap.of([
      {
        key: 'Mod-s',
        preventDefault: true,
        run: () => {
          onSaveRef.current?.()
          return true
        },
      },
    ])

    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        gitHunkMapField,
        gitGutterExt,
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        drawSelection(),
        indentOnInput(),
        bracketMatching(),
        highlightSelectionMatches(),
        syntaxHighlighting(agyHighlightStyle),
        agyEditorTheme,
        ...languageForPath(filePath),
        EditorState.readOnly.of(readOnly),
        saveKeymap,
        keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap, ...searchKeymap]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString())
          }
          if (update.selectionSet && onSelRef.current) {
            const sel = update.state.selection.main
            if (sel.empty) {
              onSelRef.current(null)
            } else {
              const start = update.state.doc.lineAt(sel.from).number
              const endPos = sel.to > sel.from ? sel.to - 1 : sel.to
              const end = update.state.doc.lineAt(endPos).number
              onSelRef.current({ start: Math.min(start, end), end: Math.max(start, end) })
            }
          }
        }),
      ],
    })

    const view = new EditorView({ state, parent: host })
    viewRef.current = view

    if (initialLine && initialLine > 0 && initialLine <= view.state.doc.lines) {
      const target = view.state.doc.line(initialLine)
      view.dispatch({
        selection: { anchor: target.from },
        effects: EditorView.scrollIntoView(target.from, { y: 'center' }),
      })
    }

    return () => {
      view.destroy()
      viewRef.current = null
    }
  }, [filePath, readOnly])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const current = view.state.doc.toString()
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      })
    }
  }, [value])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({ effects: setGitHunksEffect.of(hunkMap) })
  }, [hunkMap])

  const handleRevertHunk = (hunk: LineDiffHunk) => {
    const hasCrlf = value.includes('\r\n')
    const eol = hasCrlf ? '\r\n' : '\n'
    const endsWithNewline = value.endsWith('\n')
    const lines = value ? value.replace(/\r\n/g, '\n').split('\n') : []
    if (endsWithNewline && lines.length > 0 && lines[lines.length - 1] === '') {
      lines.pop()
    }
    lines.splice(hunk.newStartIdx, hunk.newCount, ...hunk.oldLines)
    const next = lines.join(eol) + (endsWithNewline && lines.length > 0 ? eol : '')
    onChange(next)
    setPeekHunk(null)
  }

  return (
    <div className={styles.editorShell}>
      {peekHunk && (
        <div className={styles.hunkPeekBar}>
          <div className={styles.hunkPeekHeader}>
            <span className={styles.hunkPeekTitle}>
              {peekHunk.kind === 'added'
                ? `Added L${peekHunk.startLine}${peekHunk.endLine > peekHunk.startLine ? `–${peekHunk.endLine}` : ''}`
                : peekHunk.kind === 'modified'
                  ? `Modified L${peekHunk.startLine}${peekHunk.endLine > peekHunk.startLine ? `–${peekHunk.endLine}` : ''}`
                  : `Deleted ${peekHunk.oldLines.length} line(s) at L${peekHunk.startLine}`}
            </span>
            <div className={styles.hunkPeekActions}>
              {isTracked && !readOnly && (
                <button
                  type="button"
                  className={styles.hunkRevertBtn}
                  onClick={() => handleRevertHunk(peekHunk)}
                >
                  Revert Hunk
                </button>
              )}
              <button
                type="button"
                className={styles.hunkCloseBtn}
                onClick={() => setPeekHunk(null)}
                aria-label="Close hunk preview"
              >
                ×
              </button>
            </div>
          </div>
          {peekHunk.oldLines.length > 0 ? (
            <pre className={styles.hunkPeekCode}>
              {peekHunk.oldLines.map((l) => `- ${l}`).join('\n')}
            </pre>
          ) : (
            <div className={styles.hunkPeekEmpty}>New lines not present in HEAD</div>
          )}
        </div>
      )}
      <div ref={hostRef} className={styles.editorHost} />
    </div>
  )
}
