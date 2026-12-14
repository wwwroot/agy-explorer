import React, { useEffect, useRef, useState } from 'react'
import styles from '../explorer.module.css'
import { useI18n } from '../i18n'
import type { CompactSegment, GitStatusCode } from '../utils/api'
import { ChevronIcon, FileIcon, FolderIcon } from '../utils/file-icons'

interface ExplorerRowProps {
  path: string
  name: string
  isDir: boolean
  depth: number
  expanded?: boolean
  selected: boolean
  hidden?: boolean
  broken?: boolean
  deleted?: boolean
  isCut?: boolean
  dragging?: boolean
  nativeDragEnabled?: boolean
  compactChain?: CompactSegment[]
  subPathText?: string
  gitCode?: GitStatusCode | 'CONFLICT'
  renaming: boolean
  dropTarget?: boolean
  rootPath: string
  onSelectAndClick: (path: string, isDir: boolean, e: React.MouseEvent) => void
  onDoubleClick: (path: string, isDir: boolean) => void
  onContextMenu: (e: React.MouseEvent, path: string, isDir: boolean) => void
  onCommitRename: (targetPath: string, nextName: string) => void
  onCancelRename: () => void
  onCopyMention: (path: string) => void
  onQuickPreview?: (path: string) => void
  onPointerDownRow?: (e: React.PointerEvent, path: string, isDir: boolean) => void
  onDragStartRow: (e: React.DragEvent, path: string, isDir: boolean) => void
  onDragOverDir?: (e: React.DragEvent, path: string) => void
  onDragLeaveDir?: (e: React.DragEvent, path: string) => void
  onDropOnDir?: (e: React.DragEvent, path: string) => void
  rowRefCallback?: (path: string, el: HTMLDivElement | null) => void
}

function gitStatusClasses(code?: GitStatusCode | 'CONFLICT'): { badgeClass: string; labelClass: string; display: string } {
  switch (code) {
    case 'M':
      return { badgeClass: styles.gitM, labelClass: styles.labelGitM, display: 'M' }
    case '?':
      return { badgeClass: styles.gitU, labelClass: styles.labelGitU, display: 'U' }
    case 'A':
      return { badgeClass: styles.gitA, labelClass: styles.labelGitA, display: 'A' }
    case 'D':
      return { badgeClass: styles.gitD, labelClass: styles.labelGitD, display: 'D' }
    case 'R':
    case 'C':
      return { badgeClass: styles.gitR, labelClass: styles.labelGitR, display: code }
    case 'U':
    case 'CONFLICT':
      return { badgeClass: styles.gitConflict, labelClass: styles.labelGitConflict, display: '!' }
    default:
      return { badgeClass: '', labelClass: '', display: '' }
  }
}

export function ExplorerRow({
  path,
  name,
  isDir,
  depth,
  expanded = false,
  selected,
  hidden = false,
  broken = false,
  deleted = false,
  isCut = false,
  dragging = false,
  nativeDragEnabled = false,
  compactChain,
  subPathText,
  gitCode,
  renaming,
  dropTarget = false,
  onSelectAndClick,
  onDoubleClick,
  onContextMenu,
  onCommitRename,
  onCancelRename,
  onCopyMention,
  onQuickPreview,
  onPointerDownRow,
  onDragStartRow,
  onDragOverDir,
  onDragLeaveDir,
  onDropOnDir,
  rowRefCallback,
}: ExplorerRowProps) {
  const { t } = useI18n()
  const [draftName, setDraftName] = useState(name)
  const renameRef = useRef<HTMLInputElement>(null)
  const gitStyle = gitStatusClasses(gitCode)

  useEffect(() => {
    if (renaming) {
      setDraftName(name)
      requestAnimationFrame(() => {
        const input = renameRef.current
        if (!input) return
        input.focus()
        const dot = !isDir ? name.lastIndexOf('.') : -1
        input.setSelectionRange(0, dot > 0 ? dot : name.length)
      })
    }
  }, [renaming, name, isDir])

  const paddingLeft = 8 + depth * 14

  if (renaming) {
    return (
      <div className={styles.inlineInputRow} style={{ paddingLeft }}>
        <span className={styles.chevronSlot}>{isDir ? <ChevronIcon expanded={expanded} /> : null}</span>
        <span className={styles.iconSlot}>
          {isDir ? <FolderIcon open={expanded} name={name} /> : <FileIcon name={name} />}
        </span>
        <input
          ref={renameRef}
          type="text"
          className={styles.inlineInput}
          value={draftName}
          onChange={(e) => setDraftName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              const trimmed = draftName.trim()
              if (trimmed && trimmed !== name) {
                onCommitRename(path, trimmed)
              } else {
                onCancelRename()
              }
            } else if (e.key === 'Escape') {
              e.preventDefault()
              onCancelRename()
            }
          }}
          onBlur={() => {
            const trimmed = draftName.trim()
            if (trimmed && trimmed !== name) {
              onCommitRename(path, trimmed)
            } else {
              onCancelRename()
            }
          }}
        />
      </div>
    )
  }

  return (
    <div
      ref={(el) => rowRefCallback?.(path, el)}
      className={[
        styles.row,
        selected ? styles.rowSelected : '',
        dropTarget ? styles.rowDropTarget : '',
        dragging ? styles.rowDragging : '',
        hidden ? styles.rowHidden : '',
        broken ? styles.rowBroken : '',
        deleted ? styles.rowDeleted : '',
        isCut ? styles.rowCut : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={{ paddingLeft }}
      role="treeitem"
      aria-expanded={isDir ? expanded : undefined}
      aria-selected={selected}
      tabIndex={selected ? 0 : -1}
      draggable={!renaming && !nativeDragEnabled && !deleted}
      onClick={(e) => onSelectAndClick(path, isDir, e)}
      onDoubleClick={() => onDoubleClick(path, isDir)}
      onContextMenu={(e) => onContextMenu(e, path, isDir)}
      onPointerDown={(e) => {
        if (!renaming && !deleted) {
          onPointerDownRow?.(e, path, isDir)
        }
      }}
      onDragStart={(e) => {
        if (deleted) {
          e.preventDefault()
          return
        }
        onDragStartRow(e, path, isDir)
      }}
      onDragOver={isDir ? (e) => onDragOverDir?.(e, path) : undefined}
      onDragLeave={isDir ? (e) => onDragLeaveDir?.(e, path) : undefined}
      onDrop={isDir ? (e) => onDropOnDir?.(e, path) : undefined}
      title={`${path}\n${t('dragToChat')}`}
    >
      {depth > 0 && (
        <span className={styles.guides} aria-hidden="true">
          {Array.from({ length: depth }).map((_, i) => (
            <span key={i} className={styles.guideLine} style={{ left: 15 + i * 14 }} />
          ))}
        </span>
      )}

      <span className={styles.chevronSlot}>{isDir ? <ChevronIcon expanded={expanded} /> : null}</span>

      <span className={styles.iconSlot}>
        {isDir ? <FolderIcon open={expanded} name={name} /> : <FileIcon name={name} />}
      </span>

      <span className={`${styles.labelText} ${gitStyle.labelClass} ${deleted ? styles.labelDeleted : ''}`}>
        {compactChain && compactChain.length > 1
          ? compactChain.map((seg, i) => (
              <React.Fragment key={seg.path}>
                {i > 0 && <span className={styles.compactSeparator}>/</span>}
                <span>{seg.name}</span>
              </React.Fragment>
            ))
          : name}
      </span>

      {subPathText && <span className={styles.rowMetaPath}>{subPathText}</span>}

      <span
        className={styles.rowActions}
        data-no-drag="true"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {!isDir && onQuickPreview && (
          <button
            type="button"
            className={styles.rowActionBtn}
            title={t('previewFile')}
            aria-label={t('previewFile')}
            onClick={() => onQuickPreview(path)}
          >
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M1.5 8C3 4.8 5.4 3.5 8 3.5C10.6 3.5 13 4.8 14.5 8C13 11.2 10.6 12.5 8 12.5C5.4 12.5 3 11.2 1.5 8Z"
                stroke="currentColor"
                strokeWidth="1.3"
              />
              <circle cx="8" cy="8" r="1.8" stroke="currentColor" strokeWidth="1.3" />
            </svg>
          </button>
        )}
        <button
          type="button"
          className={styles.rowActionBtn}
          title={t('mentionForChat')}
          aria-label={t('mentionForChat')}
          onClick={() => onCopyMention(path)}
        >
          <span style={{ fontSize: 11, fontWeight: 700, lineHeight: 1 }}>@</span>
        </button>
      </span>

      {gitStyle.display && <span className={`${styles.gitBadge} ${gitStyle.badgeClass}`}>{gitStyle.display}</span>}
    </div>
  )
}
