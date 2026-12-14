import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import styles from '../explorer.module.css'
import { useClosingSnapshot, usePresence } from '../hooks/usePresence'
import { useI18n } from '../i18n'

export interface EmptyContextMenuState {
  x: number
  y: number
}

interface ExplorerEmptyContextMenuProps {
  menu: EmptyContextMenuState | null
  showHiddenFiles: boolean
  canPaste?: boolean
  enableMotion?: boolean
  onClose: () => void
  onNewFile: () => void
  onNewFolder: () => void
  onPaste?: () => void
  onRefresh: () => void
  onCollapseAll: () => void
  onToggleHidden: () => void
  onRevealRoot: () => void
}

export function ExplorerEmptyContextMenu({
  menu,
  showHiddenFiles,
  canPaste = false,
  enableMotion = true,
  onClose,
  onNewFile,
  onNewFolder,
  onPaste,
  onRefresh,
  onCollapseAll,
  onToggleHidden,
  onRevealRoot,
}: ExplorerEmptyContextMenuProps) {
  const { t } = useI18n()
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 })
  const { mounted, closing } = usePresence(Boolean(menu), enableMotion, 120)
  const activeMenu = useClosingSnapshot(menu, mounted)

  useLayoutEffect(() => {
    if (!menu) return
    const el = ref.current
    const width = el ? el.offsetWidth : 210
    const height = el ? el.offsetHeight : 210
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
      <button type="button" className={styles.menuItem} onClick={() => run(onNewFile)}>
        <span>{t('newFileHere')}</span>
      </button>
      <button type="button" className={styles.menuItem} onClick={() => run(onNewFolder)}>
        <span>{t('newFolderHere')}</span>
      </button>
      {canPaste && onPaste && (
        <button type="button" className={styles.menuItem} onClick={() => run(onPaste)}>
          <span>{t('paste')}</span>
          <span className={styles.menuItemShortcut}>Ctrl+V</span>
        </button>
      )}
      <div className={styles.menuSeparator} />
      <button type="button" className={styles.menuItem} onClick={() => run(onRefresh)}>
        <span>{t('refresh')}</span>
      </button>
      <button type="button" className={styles.menuItem} onClick={() => run(onCollapseAll)}>
        <span>{t('collapseAll')}</span>
      </button>
      <button type="button" className={styles.menuItem} onClick={() => run(onToggleHidden)}>
        <span>{t('optHiddenFiles')}</span>
        <span className={styles.menuItemShortcut}>{showHiddenFiles ? 'ON' : 'OFF'}</span>
      </button>
      <div className={styles.menuSeparator} />
      <button type="button" className={styles.menuItem} onClick={() => run(onRevealRoot)}>
        <span>{t('revealInOs')}</span>
      </button>
    </div>
  )
}
