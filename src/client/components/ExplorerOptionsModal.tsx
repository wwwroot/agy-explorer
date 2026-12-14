import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import styles from '../explorer.module.css'
import { usePresence } from '../hooks/usePresence'
import { useI18n } from '../i18n'
import {
  DEFAULT_OPTIONS,
  SCALE_PRESETS,
  type ExplorerDensity,
  type ExplorerLanguage,
  type ExplorerOptions,
} from '../utils/options'

type OptionsSegment = 'display' | 'behavior' | 'general'

interface ExplorerOptionsModalProps {
  open: boolean
  anchorRect: DOMRect | null
  options: ExplorerOptions
  onChange: (next: ExplorerOptions) => void
  onClose: () => void
}

export function ExplorerOptionsModal({
  open,
  anchorRect,
  options,
  onChange,
  onClose,
}: ExplorerOptionsModalProps) {
  const { t } = useI18n()
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ right: number; top: number }>({ right: 8, top: 42 })
  const [segment, setSegment] = useState<OptionsSegment>('display')
  const { mounted, closing } = usePresence(open, options.enableMotion, 145)

  useLayoutEffect(() => {
    if (!open || !anchorRect) return
    const right = Math.max(8, window.innerWidth - anchorRect.right)
    const top = Math.min(window.innerHeight - 160, anchorRect.bottom + 6)
    setPos({ right, top })
  }, [open, anchorRect])

  useEffect(() => {
    if (!open) return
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
    return () => {
      window.removeEventListener('mousedown', handleOutside)
      window.removeEventListener('keydown', handleKey)
    }
  }, [open, onClose])

  if (!mounted) return null

  const update = <K extends keyof ExplorerOptions>(key: K, value: ExplorerOptions[K]) => {
    onChange({ ...options, [key]: value })
  }

  const segments: Array<{ id: OptionsSegment; label: string }> = [
    { id: 'display', label: t('optSegDisplay') },
    { id: 'behavior', label: t('optSegBehavior') },
    { id: 'general', label: t('optSegGeneral') },
  ]

  const densities: Array<{ id: ExplorerDensity; label: string }> = [
    { id: 'compact', label: t('densityCompact') },
    { id: 'normal', label: t('densityNormal') },
    { id: 'relaxed', label: t('densityRelaxed') },
  ]

  const languages: Array<{ id: ExplorerLanguage; label: string }> = [
    { id: 'auto', label: t('langAuto') },
    { id: 'en', label: 'English' },
    { id: 'id', label: 'Indonesia' },
    { id: 'zh', label: '简体中文' },
  ]

  const shortcuts = [
    { keys: 'Ctrl+F', label: t('shortcutSearch') },
    { keys: 'Space', label: t('shortcutPreview') },
    { keys: 'F2', label: t('shortcutRename') },
    { keys: 'Del', label: t('shortcutDelete') },
    { keys: 'Ctrl+C/X/V', label: t('shortcutClipboard') },
  ]

  return (
    <div
      ref={ref}
      className={`${styles.popover} ${closing ? styles.popoverClosing : ''}`}
      style={{ right: pos.right, top: pos.top }}
      role="dialog"
      aria-label={t('optionsTitle')}
    >
      <div className={styles.popoverHeader}>
        <div className={styles.popoverTitleGroup}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M2 4H14M2 8H14M2 12H14" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            <circle cx="5.5" cy="4" r="1.5" fill="var(--agy-bg)" stroke="currentColor" strokeWidth="1.3" />
            <circle cx="10.5" cy="8" r="1.5" fill="var(--agy-bg)" stroke="currentColor" strokeWidth="1.3" />
            <circle cx="6.5" cy="12" r="1.5" fill="var(--agy-bg)" stroke="currentColor" strokeWidth="1.3" />
          </svg>
          <span>{t('optionsTitle')}</span>
        </div>
        <button type="button" className={styles.iconBtn} onClick={onClose} aria-label={t('close')}>
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M4 4L12 12M12 4L4 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
      </div>

      <div className={styles.popoverSegmentBar}>
        <div className={`${styles.segmentedControl} ${styles.segmentedControlFull}`} role="tablist" aria-label={t('optionsTitle')}>
          {segments.map((seg) => (
            <button
              key={seg.id}
              type="button"
              role="tab"
              aria-selected={segment === seg.id}
              className={`${styles.segmentedBtn} ${styles.segmentedBtnGrow} ${segment === seg.id ? styles.segmentedBtnActive : ''}`}
              onClick={() => setSegment(seg.id)}
            >
              {seg.label}
            </button>
          ))}
        </div>
      </div>

      <div className={styles.popoverBody}>
        <div key={segment} className={styles.panelFadeIn}>
          {segment === 'display' && (
            <>
              <div className={styles.optionGroup}>
                <div className={styles.optionLabelRow}>
                  <span className={styles.optionLabel}>{t('optScale')}</span>
                  <span className={styles.optionValueBadge}>{Math.round(options.scale * 100)}%</span>
                </div>
                <div className={styles.sliderRow}>
                  <input
                    type="range"
                    min={0.75}
                    max={1.35}
                    step={0.05}
                    className={styles.slider}
                    value={options.scale}
                    onChange={(e) => update('scale', Number.parseFloat(e.target.value))}
                  />
                </div>
                <div className={`${styles.segmentedControl} ${styles.segmentedControlFull}`} style={{ marginTop: 8 }}>
                  {SCALE_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className={`${styles.segmentedBtn} ${styles.segmentedBtnGrow} ${Math.abs(options.scale - preset) < 0.01 ? styles.segmentedBtnActive : ''}`}
                      onClick={() => update('scale', preset)}
                    >
                      {Math.round(preset * 100)}%
                    </button>
                  ))}
                </div>
              </div>

              <div className={styles.optionGroup}>
                <span className={styles.optionLabel}>{t('optDensity')}</span>
                <div className={`${styles.segmentedControl} ${styles.segmentedControlFull}`}>
                  {densities.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      className={`${styles.segmentedBtn} ${styles.segmentedBtnGrow} ${options.density === d.id ? styles.segmentedBtnActive : ''}`}
                      onClick={() => update('density', d.id)}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className={styles.settingListCard}>
                <label className={styles.switchRow}>
                  <span className={styles.switchTextWrap}>
                    <span className={styles.switchTitle}>{t('optMotion')}</span>
                    <span className={styles.switchDesc}>{t('optMotionDesc')}</span>
                  </span>
                  <input
                    type="checkbox"
                    className={styles.toggleSwitch}
                    checked={options.enableMotion}
                    onChange={(e) => update('enableMotion', e.target.checked)}
                  />
                </label>
              </div>
            </>
          )}

          {segment === 'behavior' && (
            <>
              <div className={styles.settingListCard} style={{ marginBottom: 12 }}>
                <label className={styles.switchRow}>
                  <span className={styles.switchTextWrap}>
                    <span className={styles.switchTitle}>{t('optCompactFolders')}</span>
                    <span className={styles.switchDesc}>{t('optCompactFoldersDesc')}</span>
                  </span>
                  <input
                    type="checkbox"
                    className={styles.toggleSwitch}
                    checked={options.compactFolders}
                    onChange={(e) => update('compactFolders', e.target.checked)}
                  />
                </label>

                <label className={styles.switchRow}>
                  <span className={styles.switchTextWrap}>
                    <span className={styles.switchTitle}>{t('optHiddenFiles')}</span>
                    <span className={styles.switchDesc}>{t('optHiddenFilesDesc')}</span>
                  </span>
                  <input
                    type="checkbox"
                    className={styles.toggleSwitch}
                    checked={options.showHiddenFiles}
                    onChange={(e) => update('showHiddenFiles', e.target.checked)}
                  />
                </label>

                <label className={styles.switchRow}>
                  <span className={styles.switchTextWrap}>
                    <span className={styles.switchTitle}>{t('optGitBadges')}</span>
                    <span className={styles.switchDesc}>{t('optGitBadgesDesc')}</span>
                  </span>
                  <input
                    type="checkbox"
                    className={styles.toggleSwitch}
                    checked={options.showGitBadges}
                    onChange={(e) => update('showGitBadges', e.target.checked)}
                  />
                </label>
              </div>

              <div className={styles.optionGroup} style={{ marginBottom: 0 }}>
                <span className={styles.optionLabel}>{t('optSingleClick')}</span>
                <div className={`${styles.segmentedControl} ${styles.segmentedControlFull}`}>
                  <button
                    type="button"
                    className={`${styles.segmentedBtn} ${styles.segmentedBtnGrow} ${options.singleClickAction === 'select' ? styles.segmentedBtnActive : ''}`}
                    onClick={() => update('singleClickAction', 'select')}
                  >
                    {t('singleClickSelectShort')}
                  </button>
                  <button
                    type="button"
                    className={`${styles.segmentedBtn} ${styles.segmentedBtnGrow} ${options.singleClickAction === 'mention' ? styles.segmentedBtnActive : ''}`}
                    onClick={() => update('singleClickAction', 'mention')}
                  >
                    {t('singleClickMentionShort')}
                  </button>
                </div>
                <div className={styles.optionHint}>
                  {options.singleClickAction === 'mention' ? t('singleClickMention') : t('singleClickSelect')}
                </div>
              </div>
            </>
          )}

          {segment === 'general' && (
            <>
              <div className={styles.optionGroup}>
                <span className={styles.optionLabel}>{t('optLanguage')}</span>
                <div className={styles.optionGrid2}>
                  {languages.map((lang) => (
                    <button
                      key={lang.id}
                      type="button"
                      className={`${styles.pillBtn} ${options.language === lang.id ? styles.pillBtnActive : ''}`}
                      onClick={() => update('language', lang.id)}
                    >
                      {lang.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className={styles.optionGroup} style={{ marginBottom: 0 }}>
                <span className={styles.optionLabel}>{t('optShortcuts')}</span>
                <div className={styles.shortcutCard}>
                  {shortcuts.map((item) => (
                    <div key={item.keys} className={styles.shortcutRow}>
                      <span className={styles.shortcutDesc}>{item.label}</span>
                      <kbd className={styles.kbdBadge}>{item.keys}</kbd>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      <div className={styles.popoverFooter}>
        <button
          type="button"
          className={`${styles.btn} ${styles.btnSm}`}
          style={{ width: '100%' }}
          onClick={() => onChange({ ...DEFAULT_OPTIONS })}
        >
          {t('optReset')}
        </button>
      </div>
    </div>
  )
}
