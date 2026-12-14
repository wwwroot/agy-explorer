import React, { useEffect, useRef, useState } from 'react'
import styles from '../explorer.module.css'
import { useI18n } from '../i18n'
import type { FsEntry, FsListing, GitStatusCode } from '../utils/api'
import { toListingKey } from '../utils/actions'
import { FileIcon, FolderIcon } from '../utils/file-icons'
import { ExplorerRow } from './ExplorerRow'

export interface CreatingState {
  parentPath: string
  kind: 'file' | 'folder'
}

interface TreeNodeProps {
  entry: FsEntry
  depth: number
  rootPath: string
  listings: Record<string, FsListing>
  expandedDirs: Set<string>
  selectedPath: string | null
  selectedPaths: Set<string>
  cutPaths?: Set<string>
  draggingPaths: Set<string>
  nativeDragEnabled: boolean
  renamingPath: string | null
  creating: CreatingState | null
  dropTargetPath: string | null
  showHiddenFiles: boolean
  compactFolders: boolean
  showGitBadges: boolean
  changedOnly?: boolean
  enableMotion: boolean
  gitStatusMap: Map<string, GitStatusCode>
  rawGitStatusMap?: Map<string, GitStatusCode>
  gitDirPrefixes?: ReadonlyArray<{ prefix: string; code: GitStatusCode }>
  virtualDeletedByParent?: Map<string, FsEntry[]>
  onSelectAndClick: (path: string, isDir: boolean, e: React.MouseEvent) => void
  onDoubleClick: (path: string, isDir: boolean) => void
  onContextMenu: (e: React.MouseEvent, path: string, isDir: boolean) => void
  onCommitRename: (targetPath: string, nextName: string) => void
  onCancelRename: () => void
  onCommitCreate: (parentPath: string, kind: 'file' | 'folder', name: string) => void
  onCancelCreate: () => void
  onCopyMention: (path: string) => void
  onQuickPreview: (path: string) => void
  onPointerDownRow?: (e: React.PointerEvent, path: string, isDir: boolean) => void
  onDragStartRow: (e: React.DragEvent, path: string, isDir: boolean) => void
  onDragOverDir: (e: React.DragEvent, path: string) => void
  onDragLeaveDir: (e: React.DragEvent, path: string) => void
  onDropOnDir: (e: React.DragEvent, path: string) => void
  rowRefCallback: (path: string, el: HTMLDivElement | null) => void
}

export function InlineCreateRow({
  depth,
  kind,
  onCommit,
  onCancel,
}: {
  depth: number
  kind: 'file' | 'folder'
  onCommit: (name: string) => void
  onCancel: () => void
}) {
  const { t } = useI18n()
  const [value, setValue] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const committedRef = useRef(false)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const submit = () => {
    if (committedRef.current) return
    committedRef.current = true
    const trimmed = value.trim()
    if (trimmed) {
      onCommit(trimmed)
    } else {
      onCancel()
    }
  }

  return (
    <div className={styles.inlineInputRow} style={{ paddingLeft: 8 + depth * 14 }}>
      <span className={styles.chevronSlot} />
      <span className={styles.iconSlot}>
        {kind === 'folder' ? <FolderIcon open={false} name={value || 'folder'} /> : <FileIcon name={value || 'file.txt'} />}
      </span>
      <input
        ref={inputRef}
        type="text"
        className={styles.inlineInput}
        value={value}
        placeholder={kind === 'folder' ? t('newFolderPrompt') : t('newFilePrompt')}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            submit()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            committedRef.current = true
            onCancel()
          }
        }}
        onBlur={submit}
      />
    </div>
  )
}

export function TreeNode({
  entry,
  depth,
  rootPath,
  listings,
  expandedDirs,
  selectedPath,
  selectedPaths,
  cutPaths,
  draggingPaths,
  nativeDragEnabled,
  renamingPath,
  creating,
  dropTargetPath,
  showHiddenFiles,
  compactFolders,
  showGitBadges,
  changedOnly = false,
  enableMotion,
  gitStatusMap,
  rawGitStatusMap,
  gitDirPrefixes,
  virtualDeletedByParent,
  onSelectAndClick,
  onDoubleClick,
  onContextMenu,
  onCommitRename,
  onCancelRename,
  onCommitCreate,
  onCancelCreate,
  onCopyMention,
  onQuickPreview,
  onPointerDownRow,
  onDragStartRow,
  onDragOverDir,
  onDragLeaveDir,
  onDropOnDir,
  rowRefCallback,
}: TreeNodeProps) {
  const { t } = useI18n()
  const hasVirtualChildren = Boolean(changedOnly && virtualDeletedByParent?.has(toListingKey(entry.path)))
  const shouldCompact = compactFolders && !hasVirtualChildren
  const effectivePath = shouldCompact && entry.compactPath ? entry.compactPath : entry.path
  const effectiveName = shouldCompact && entry.compactName ? entry.compactName : entry.name
  const chain = shouldCompact && entry.compactChain ? entry.compactChain : undefined

  const isExpanded = entry.isDir && expandedDirs.has(effectivePath)
  const [renderChildren, setRenderChildren] = useState(isExpanded)
  const [visualOpen, setVisualOpen] = useState(isExpanded)
  const renderChildrenRef = useRef(renderChildren)
  renderChildrenRef.current = renderChildren

  useEffect(() => {
    if (!entry.isDir) return
    if (isExpanded) {
      if (!enableMotion) {
        setRenderChildren(true)
        setVisualOpen(true)
        return
      }
      if (!renderChildrenRef.current) {
        setRenderChildren(true)
        setVisualOpen(false)
      }
      let raf1 = 0
      let raf2 = 0
      raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          setVisualOpen(true)
        })
      })
      return () => {
        cancelAnimationFrame(raf1)
        cancelAnimationFrame(raf2)
      }
    }

    setVisualOpen(false)
    if (!enableMotion || !renderChildrenRef.current) {
      setRenderChildren(false)
      return
    }
    const timer = window.setTimeout(() => {
      setRenderChildren(false)
    }, 220)
    return () => window.clearTimeout(timer)
  }, [entry.isDir, isExpanded, enableMotion])

  const listing = entry.isDir ? (listings[toListingKey(effectivePath)] || listings[effectivePath]) : undefined
  const effectiveGitMap = rawGitStatusMap ?? gitStatusMap
  const isDeletedLoaded = Boolean(entry.deleted)
  const visibleChildren = (() => {
    const baseEntries = listing ? listing.entries : []
    const extraDeleted = changedOnly ? virtualDeletedByParent?.get(toListingKey(effectivePath)) || [] : []
    const seen = new Set(baseEntries.map((c) => c.name.toLowerCase()))
    const combined = [...baseEntries]
    for (const delEntry of extraDeleted) {
      if (!seen.has(delEntry.name.toLowerCase())) {
        seen.add(delEntry.name.toLowerCase())
        combined.push(delEntry)
      }
    }
    if (extraDeleted.length > 0) {
      combined.sort((a, b) => {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
        return a.name.toLowerCase().localeCompare(b.name.toLowerCase())
      })
    }
    return combined.filter((child) => {
      if (!showHiddenFiles && !changedOnly && child.hidden) return false
      if (changedOnly) {
        const childEffPath = compactFolders && child.compactPath ? child.compactPath : child.path
        const key = childEffPath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
        if (child.deleted || effectiveGitMap.has(key)) return true
        if (gitDirPrefixes?.some((p) => key === p.prefix || key.startsWith(`${p.prefix}/`))) return true
        return false
      }
      return true
    })
  })()
  const isCreatingHere =
    creating !== null && creating.parentPath.toLowerCase() === effectivePath.toLowerCase()

  const normEffKey = effectivePath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  const gitCode = showGitBadges
    ? gitStatusMap.get(normEffKey) ||
      gitDirPrefixes?.find((p) => normEffKey === p.prefix || normEffKey.startsWith(`${p.prefix}/`))?.code
    : undefined

  return (
    <div role="none">
      <ExplorerRow
        path={effectivePath}
        name={effectiveName}
        isDir={entry.isDir}
        depth={depth}
        expanded={isExpanded}
        selected={selectedPath === effectivePath || selectedPaths.has(effectivePath)}
        hidden={entry.hidden}
        broken={entry.broken}
        deleted={entry.deleted}
        isCut={Boolean(cutPaths?.has(effectivePath))}
        dragging={draggingPaths.has(effectivePath)}
        nativeDragEnabled={nativeDragEnabled}
        compactChain={chain}
        gitCode={gitCode}
        renaming={renamingPath === effectivePath}
        dropTarget={dropTargetPath === effectivePath}
        rootPath={rootPath}
        onSelectAndClick={onSelectAndClick}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
        onCommitRename={onCommitRename}
        onCancelRename={onCancelRename}
        onCopyMention={onCopyMention}
        onQuickPreview={onQuickPreview}
        onPointerDownRow={onPointerDownRow}
        onDragStartRow={onDragStartRow}
        onDragOverDir={onDragOverDir}
        onDragLeaveDir={onDragLeaveDir}
        onDropOnDir={onDropOnDir}
        rowRefCallback={rowRefCallback}
      />

      {entry.isDir && (
        <div
          className={[
            styles.childrenRegion,
            enableMotion ? styles.childrenRegionMotion : '',
            visualOpen ? styles.childrenRegionOpen : '',
          ]
            .filter(Boolean)
            .join(' ')}
          onTransitionEnd={(e) => {
            if (e.target === e.currentTarget && e.propertyName === 'grid-template-rows' && !isExpanded) {
              setRenderChildren(false)
            }
          }}
        >
          <div className={styles.childrenInner}>
            {renderChildren && (
              <>
                {isCreatingHere && creating && (
                  <InlineCreateRow
                    depth={depth + 1}
                    kind={creating.kind}
                    onCommit={(name) => onCommitCreate(effectivePath, creating.kind, name)}
                    onCancel={onCancelCreate}
                  />
                )}

                {!listing && !isDeletedLoaded ? (
                  <div
                    className={styles.emptyState}
                    style={{ padding: '4px 8px', paddingLeft: 26 + depth * 14, textAlign: 'left', fontSize: 11.5 }}
                  >
                    {t('loading')}
                  </div>
                ) : visibleChildren.length === 0 && !isCreatingHere ? (
                  <div
                    className={styles.emptyState}
                    style={{ padding: '4px 8px', paddingLeft: 26 + depth * 14, textAlign: 'left', fontSize: 11.5 }}
                  >
                    {t('emptyFolder')}
                  </div>
                ) : (
                  visibleChildren.map((child) => (
                    <TreeNode
                      key={child.path}
                      entry={child}
                      depth={depth + 1}
                      rootPath={rootPath}
                      listings={listings}
                      expandedDirs={expandedDirs}
                      selectedPath={selectedPath}
                      selectedPaths={selectedPaths}
                      cutPaths={cutPaths}
                      draggingPaths={draggingPaths}
                      nativeDragEnabled={nativeDragEnabled}
                      renamingPath={renamingPath}
                      creating={creating}
                      dropTargetPath={dropTargetPath}
                      showHiddenFiles={showHiddenFiles}
                      compactFolders={compactFolders}
                      showGitBadges={showGitBadges}
                      changedOnly={changedOnly}
                      enableMotion={enableMotion}
                      gitStatusMap={gitStatusMap}
                      rawGitStatusMap={rawGitStatusMap}
                      gitDirPrefixes={gitDirPrefixes}
                      virtualDeletedByParent={virtualDeletedByParent}
                      onSelectAndClick={onSelectAndClick}
                      onDoubleClick={onDoubleClick}
                      onContextMenu={onContextMenu}
                      onCommitRename={onCommitRename}
                      onCancelRename={onCancelRename}
                      onCommitCreate={onCommitCreate}
                      onCancelCreate={onCancelCreate}
                      onCopyMention={onCopyMention}
                      onQuickPreview={onQuickPreview}
                      onPointerDownRow={onPointerDownRow}
                      onDragStartRow={onDragStartRow}
                      onDragOverDir={onDragOverDir}
                      onDragLeaveDir={onDragLeaveDir}
                      onDropOnDir={onDropOnDir}
                      rowRefCallback={rowRefCallback}
                    />
                  ))
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
