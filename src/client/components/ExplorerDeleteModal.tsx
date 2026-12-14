import { useEffect, useState } from 'react'
import styles from '../explorer.module.css'
import { useClosingSnapshot, usePresence } from '../hooks/usePresence'
import { useI18n } from '../i18n'
import { FileIcon, FolderIcon } from '../utils/file-icons'

interface ExplorerDeleteModalProps {
  target: { path: string; name: string; isDir: boolean } | null
  enableMotion?: boolean
  onCancel: () => void
  onConfirm: (path: string) => Promise<void>
}

export function ExplorerDeleteModal({
  target,
  enableMotion = true,
  onCancel,
  onConfirm,
}: ExplorerDeleteModalProps) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const { mounted, closing } = usePresence(Boolean(target), enableMotion, 155)
  const activeTarget = useClosingSnapshot(target, mounted)

  useEffect(() => {
    setBusy(false)
  }, [target?.path])

  useEffect(() => {
    if (!target) return
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onCancel()
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [target, busy, onCancel])

  if (!mounted || !activeTarget) return null

  return (
    <div
      className={`${styles.modalBackdrop} ${closing ? styles.modalBackdropClosing : ''}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="agy-delete-title"
      onClick={() => !busy && !closing && onCancel()}
    >
      <div
        className={`${styles.modalCard} ${closing ? styles.modalCardClosing : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.modalHeader}>
          <div className={styles.modalHeaderLeft}>
            <span className={styles.modalIconDanger} aria-hidden="true">
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
                <path
                  d="M2.5 4.2H13.5M6 2.2H10M5.2 4.2V12.5C5.2 13.05 5.65 13.5 6.2 13.5H9.8C10.35 13.5 10.8 13.05 10.8 12.5V4.2"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <div id="agy-delete-title" className={styles.modalTitle}>
              {t('deleteTitle')}
            </div>
          </div>
          <button
            type="button"
            className={styles.iconBtn}
            onClick={() => !busy && !closing && onCancel()}
            aria-label={t('close')}
            disabled={busy}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M4 4L12 12M12 4L4 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className={styles.modalBody}>
          <div className={styles.modalDesc}>{t('deletePrompt', { name: activeTarget.name })}</div>

          <div className={styles.modalTargetChip} title={activeTarget.path}>
            <span className={styles.iconSlot}>
              {activeTarget.isDir ? (
                <FolderIcon open={false} name={activeTarget.name} />
              ) : (
                <FileIcon name={activeTarget.name} />
              )}
            </span>
            <span className={styles.modalTargetName}>{activeTarget.name}</span>
          </div>

          {activeTarget.isDir && <div className={styles.modalCalloutDanger}>{t('deleteFolderHint')}</div>}
        </div>

        <div className={styles.modalFooter}>
          <button type="button" className={styles.btn} onClick={onCancel} disabled={busy || closing}>
            {t('cancel')}
          </button>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnDanger}`}
            disabled={busy || closing}
            autoFocus
            onClick={async () => {
              setBusy(true)
              try {
                await onConfirm(activeTarget.path)
              } finally {
                setBusy(false)
              }
            }}
          >
            {busy ? t('deleting') : t('confirmDelete')}
          </button>
        </div>
      </div>
    </div>
  )
}
