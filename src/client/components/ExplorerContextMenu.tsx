import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import styles from '../explorer.module.css'
import { useClosingSnapshot, usePresence } from '../hooks/usePresence'
import { useI18n } from '../i18n'

export interface ContextMenuState {
  x: number
  y: number
  path: string
  isDir: boolean
}

interface ExplorerContextMenuProps {
  menu: ContextMenuState | null
  menuHasGitChange?: boolean
  menuIsDeleted?: boolean
  canPaste?: boolean
  enableMotion?: boolean
  onClose: () => void
  onOpenTab: (path: string) => void
  onQuickPreview: (path: string) => void
  onQuickDiff?: (path: string) => void
  onRestore?: (path: string) => void
  onCut?: (path: string) => void
  onCopy?: (path: string) => void
  onPaste?: (targetPath: string, isDir: boolean) => void
  onDuplicate?: (path: string) => void
  onCopyPath?: (path: string) => void
  onCopyRelativePath?: (path: string) => void
  onCopyMention: (path: string) => void
  onCopySnippet: (path: string) => void
  onNewFileInDir: (dirPath: string) => void
  onNewFolderInDir: (dirPath: string) => void
  onRename: (path: string) => void
  onDelete: (path: string, isDir: boolean) => void
  onReveal: (path: string) => void
}

export function ExplorerContextMenu({
  menu,
  menuHasGitChange = false,
  menuIsDeleted = false,
  canPaste = false,
  enableMotion = true,
  onClose,
  onOpenTab,
  onQuickPreview,
  onQuickDiff,
  onRestore,
  onCut,
  onCopy,
  onPaste,
  onDuplicate,
  onCopyPath,
  onCopyRelativePath,
  onCopyMention,
  onCopySnippet,
  onNewFileInDir,
  onNewFolderInDir,
  onRename,
  onDelete,
  onReveal,
}: ExplorerContextMenuProps) {
  const { t } = useI18n()
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 })
  const { mounted, closing } = usePresence(Boolean(menu), enableMotion, 120)
  const activeMenu = useClosingSnapshot(menu, mounted)

  useLayoutEffect(() => {
    if (!menu) return
    const el = ref.current
    const width = el ? el.offsetWidth : 225
    const height = el ? el.offsetHeight : 320
    const left = Math.max(6, Math.min(menu.x, window.innerWidth - width - 8))
    const top = Math.max(6, Math.min(menu.y, window.innerHeight - height - 8))
    setPos({ left, top })
  }, [menu])

  useEffect(() => {
    if (!menu) return
    const handleOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose()
      }
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', handleOutside)
    window.addEventListener('keydown', handleKey)
    window.addEventListener('blur', onClose)
    return () => {
      window.removeEventListener('mousedown', handleOutside)
      window.removeEventListener('keydown', handleKey)
      window.removeEventListener('blur', onClose)
    }
  }, [menu, onClose])

  if (!mounted || !activeMenu) return null

  const run = (fn: () => void) => {
    onClose()
    fn()
  }

  return (
    <div
      ref={ref}
      className={`${styles.contextMenu} ${closing ? styles.contextMenuClosing : ''}`}
      style={{ left: pos.left, top: pos.top }}
      role="menu"
      onContextMenu={(e) => e.preventDefault()}
    >
      {menuIsDeleted ? (
        <>
          {onRestore && (
            <button type="button" className={styles.menuItem} onClick={() => run(() => onRestore(activeMenu.path))}>
              <span>{t('restoreMenu')}</span>
            </button>
          )}
          {!activeMenu.isDir && onQuickDiff && (
            <button type="button" className={styles.menuItem} onClick={() => run(() => onQuickDiff(activeMenu.path))}>
              <span>{t('quickDiffMenu')}</span>
            </button>
          )}
          <button type="button" className={styles.menuItem} onClick={() => run(() => onCopyMention(activeMenu.path))}>
            <span>{t('mentionForChat')}</span>
          </button>
        </>
      ) : (
        <>
          {activeMenu.isDir ? (
            <>
              <button type="button" className={styles.menuItem} onClick={() => run(() => onNewFileInDir(activeMenu.path))}>
                <span>{t('newFileHere')}</span>
              </button>
              <button type="button" className={styles.menuItem} onClick={() => run(() => onNewFolderInDir(activeMenu.path))}>
                <span>{t('newFolderHere')}</span>
              </button>
              <div className={styles.menuSeparator} />
            </>
          ) : (
            <>
              <button type="button" className={styles.menuItem} onClick={() => run(() => onOpenTab(activeMenu.path))}>
                <span>{t('openTab')}</span>
              </button>
              <button type="button" className={styles.menuItem} onClick={() => run(() => onQuickPreview(activeMenu.path))}>
                <span>{t('previewFile')}</span>
              </button>
              {menuHasGitChange && onQuickDiff && (
                <button type="button" className={styles.menuItem} onClick={() => run(() => onQuickDiff(activeMenu.path))}>
                  <span>{t('quickDiffMenu')}</span>
                </button>
              )}
              <div className={styles.menuSeparator} />
            </>
          )}

          <button type="button" className={styles.menuItem} onClick={() => run(() => onCopyMention(activeMenu.path))}>
            <span>{t('mentionForChat')}</span>
          </button>
          {!activeMenu.isDir && (
            <button type="button" className={styles.menuItem} onClick={() => run(() => onCopySnippet(activeMenu.path))}>
              <span>{t('copySnippetMenu')}</span>
            </button>
          )}
          {onCopyPath && (
            <button type="button" className={styles.menuItem} onClick={() => run(() => onCopyPath(activeMenu.path))}>
              <span>{t('copyPath')}</span>
            </button>
          )}
          {onCopyRelativePath && (
            <button type="button" className={styles.menuItem} onClick={() => run(() => onCopyRelativePath(activeMenu.path))}>
              <span>{t('copyRelativePath')}</span>
            </button>
          )}

          <div className={styles.menuSeparator} />

          {onCut && (
            <button type="button" className={styles.menuItem} onClick={() => run(() => onCut(activeMenu.path))}>
              <span>{t('cut')}</span>
              <span className={styles.menuItemShortcut}>Ctrl+X</span>
            </button>
          )}
          {onCopy && (
            <button type="button" className={styles.menuItem} onClick={() => run(() => onCopy(activeMenu.path))}>
              <span>{t('copy')}</span>
              <span className={styles.menuItemShortcut}>Ctrl+C</span>
            </button>
          )}
          {canPaste && onPaste && (
            <button
              type="button"
              className={styles.menuItem}
              onClick={() => run(() => onPaste(activeMenu.path, activeMenu.isDir))}
            >
              <span>{t('paste')}</span>
              <span className={styles.menuItemShortcut}>Ctrl+V</span>
            </button>
          )}
          {onDuplicate && (
            <button type="button" className={styles.menuItem} onClick={() => run(() => onDuplicate(activeMenu.path))}>
              <span>{t('duplicate')}</span>
              <span className={styles.menuItemShortcut}>Ctrl+D</span>
            </button>
          )}

          <div className={styles.menuSeparator} />

          <button type="button" className={styles.menuItem} onClick={() => run(() => onRename(activeMenu.path))}>
            <span>{t('rename')}</span>
            <span className={styles.menuItemShortcut}>F2</span>
          </button>
          <button
            type="button"
            className={`${styles.menuItem} ${styles.menuItemDanger}`}
            onClick={() => run(() => onDelete(activeMenu.path, activeMenu.isDir))}
          >
            <span>{t('delete')}</span>
            <span className={styles.menuItemShortcut}>Del</span>
          </button>

          <div className={styles.menuSeparator} />

          <button type="button" className={styles.menuItem} onClick={() => run(() => onReveal(activeMenu.path))}>
            <span>{t('revealInOs')}</span>
          </button>
        </>
      )}
    </div>
  )
}
