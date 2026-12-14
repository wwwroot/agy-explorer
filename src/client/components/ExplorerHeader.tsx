import { useLayoutEffect, useRef, useState } from 'react'
import styles from '../explorer.module.css'
import { useI18n } from '../i18n'
import type { GitStatusResult } from '../utils/api'

export type ExplorerTab = 'files' | 'search' | 'git' | 'tasks' | 'tools'

interface ExplorerHeaderProps {
  activeTab: ExplorerTab
  onSelectTab: (tab: ExplorerTab) => void
  roots: string[]
  activeRoot: string | null
  onSelectRoot: (root: string) => void
  git: GitStatusResult | null
  showGitBadges: boolean
  liveConnected: boolean
  searchOpen: boolean
  changedOnly: boolean
  changedCount: number
  runningTaskCount?: number
  optionsOpen: boolean
  onNewFile: () => void
  onNewFolder: () => void
  onToggleSearch: () => void
  onToggleChangedOnly: () => void
  onCollapseAll: () => void
  onRefresh: () => void
  onToggleOptions: (anchorEl: HTMLElement) => void
}

function baseName(p: string): string {
  const parts = p.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] || p
}

export function ExplorerHeader({
  activeTab,
  onSelectTab,
  roots,
  activeRoot,
  onSelectRoot,
  git,
  searchOpen,
  changedOnly,
  changedCount,
  runningTaskCount = 0,
  optionsOpen,
  onNewFile,
  onNewFolder,
  onToggleSearch,
  onToggleChangedOnly,
  onCollapseAll,
  onRefresh,
  onToggleOptions,
}: ExplorerHeaderProps) {
  const { t } = useI18n()
  const rootTitle = activeRoot ? baseName(activeRoot) : t('filesSection')
  const tabsRef = useRef<HTMLDivElement | null>(null)
  const tabBtnRefs = useRef<Partial<Record<ExplorerTab, HTMLButtonElement | null>>>({})
  const [indicator, setIndicator] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  })

  useLayoutEffect(() => {
    const update = () => {
      const btn = tabBtnRefs.current[activeTab]
      if (!btn) return
      setIndicator({ left: btn.offsetLeft, width: btn.offsetWidth, ready: true })
    }
    update()
    const container = tabsRef.current
    if (!container || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(update)
    ro.observe(container)
    return () => ro.disconnect()
  }, [activeTab, changedCount, runningTaskCount])

  return (
    <div className={styles.headerContainer}>
      <header className={styles.header}>
        <div className={styles.headerTitleWrap}>
          <div ref={tabsRef} className={styles.headerTabs} role="tablist" aria-label="Explorer views">
            <span
              className={styles.headerTabIndicator}
              aria-hidden="true"
              style={{
                transform: `translateX(${indicator.left}px)`,
                width: `${indicator.width}px`,
                opacity: indicator.ready ? 1 : 0,
              }}
            />
            <button
              ref={(el) => { tabBtnRefs.current.files = el }}
              type="button"
              role="tab"
              aria-selected={activeTab === 'files'}
              className={`${styles.headerTabBtn} ${activeTab === 'files' ? styles.headerTabBtnActive : ''}`}
              onClick={() => onSelectTab('files')}
              title={activeRoot || rootTitle}
            >
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M2.2 3.8C2.2 3.25 2.65 2.8 3.2 2.8H6.1L7.3 4.1H12.8C13.35 4.1 13.8 4.55 13.8 5.1V12.2C13.8 12.75 13.35 13.2 12.8 13.2H3.2C2.65 13.2 2.2 12.75 2.2 12.2V3.8Z"
                  stroke="currentColor"
                  strokeWidth="1.35"
                />
              </svg>
              <span>Files</span>
            </button>

            <button
              ref={(el) => { tabBtnRefs.current.search = el }}
              type="button"
              role="tab"
              aria-selected={activeTab === 'search'}
              className={`${styles.headerTabBtn} ${activeTab === 'search' ? styles.headerTabBtnActive : ''}`}
              onClick={() => onSelectTab('search')}
              title="Search & Replace"
            >
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <circle cx="7" cy="7" r="4.3" stroke="currentColor" strokeWidth="1.4" />
                <path d="M10.4 10.4L13.6 13.6" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
              </svg>
              <span>Search</span>
            </button>

            <button
              ref={(el) => { tabBtnRefs.current.git = el }}
              type="button"
              role="tab"
              aria-selected={activeTab === 'git'}
              className={`${styles.headerTabBtn} ${activeTab === 'git' ? styles.headerTabBtnActive : ''}`}
              onClick={() => onSelectTab('git')}
              title={git?.branch ? `Source Control (${git.branch})` : 'Source Control'}
            >
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <circle cx="4.5" cy="3.5" r="1.8" stroke="currentColor" strokeWidth="1.35" />
                <circle cx="11.5" cy="6.5" r="1.8" stroke="currentColor" strokeWidth="1.35" />
                <circle cx="4.5" cy="12.5" r="1.8" stroke="currentColor" strokeWidth="1.35" />
                <path
                  d="M4.5 5.3V10.7M6.3 3.5H9.4C10.55 3.5 11.5 4.45 11.5 5.6"
                  stroke="currentColor"
                  strokeWidth="1.35"
                />
              </svg>
              <span>Git</span>
              {changedCount > 0 && (
                <span className={styles.headerTabBadge}>{changedCount > 99 ? '99+' : changedCount}</span>
              )}
            </button>

            <button
              ref={(el) => { tabBtnRefs.current.tasks = el }}
              type="button"
              role="tab"
              aria-selected={activeTab === 'tasks'}
              className={`${styles.headerTabBtn} ${activeTab === 'tasks' ? styles.headerTabBtnActive : ''}`}
              onClick={() => onSelectTab('tasks')}
              title="Tasks & Script Runner"
            >
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M3 4L6.5 7.5L3 11M8 11H13" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span>Tasks</span>
              {runningTaskCount > 0 && (
                <span className={styles.headerTabBadge}>{runningTaskCount}</span>
              )}
            </button>

            <button
              ref={(el) => { tabBtnRefs.current.tools = el }}
              type="button"
              role="tab"
              aria-selected={activeTab === 'tools'}
              className={`${styles.headerTabBtn} ${activeTab === 'tools' ? styles.headerTabBtnActive : ''}`}
              onClick={() => onSelectTab('tools')}
              title="Tools (API, Env & DB, Notes, TODOs)"
            >
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <rect x="2.2" y="2.2" width="4.6" height="4.6" rx="1.1" stroke="currentColor" strokeWidth="1.35" />
                <rect x="9.2" y="2.2" width="4.6" height="4.6" rx="1.1" stroke="currentColor" strokeWidth="1.35" />
                <rect x="2.2" y="9.2" width="4.6" height="4.6" rx="1.1" stroke="currentColor" strokeWidth="1.35" />
                <rect x="9.2" y="9.2" width="4.6" height="4.6" rx="1.1" stroke="currentColor" strokeWidth="1.35" />
              </svg>
              <span>Tools</span>
            </button>
          </div>
        </div>

        <div className={styles.headerActions}>
          {activeTab === 'files' && (
            <>
              <button
                type="button"
                className={styles.iconBtn}
                title={t('newFile')}
                aria-label={t('newFile')}
                onClick={onNewFile}
                disabled={!activeRoot}
              >
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M9.5 2H4C3.45 2 3 2.45 3 3V13C3 13.55 3.45 14 4 14H12C12.55 14 13 13.55 13 13V5.5L9.5 2Z" stroke="currentColor" strokeWidth="1.3" />
                  <path d="M8 7.5V11.5M6 9.5H10" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
                </svg>
              </button>

              <button
                type="button"
                className={styles.iconBtn}
                title={t('newFolder')}
                aria-label={t('newFolder')}
                onClick={onNewFolder}
                disabled={!activeRoot}
              >
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M2 3.5C2 2.95 2.45 2.5 3 2.5H6.2L7.5 4H13C13.55 4 14 4.45 14 5V12.5C14 13.05 13.55 13.5 13 13.5H3C2.45 13.5 2 13.05 2 12.5V3.5Z" stroke="currentColor" strokeWidth="1.3" />
                  <path d="M8 6.8V10.8M6 8.8H10" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
                </svg>
              </button>

              {git?.isRepo && (
                <button
                  type="button"
                  className={`${styles.iconBtn} ${styles.filterBtn} ${changedOnly ? styles.iconBtnActive : ''}`}
                  title={t('gitFilterChangedOnly', { count: changedCount })}
                  aria-label={t('gitFilterChangedOnly', { count: changedCount })}
                  aria-pressed={changedOnly}
                  onClick={onToggleChangedOnly}
                  disabled={!activeRoot}
                >
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <circle cx="4.5" cy="4" r="1.7" stroke="currentColor" strokeWidth="1.3" />
                    <circle cx="4.5" cy="12" r="1.7" stroke="currentColor" strokeWidth="1.3" />
                    <circle cx="11.5" cy="7.5" r="1.7" stroke="currentColor" strokeWidth="1.3" />
                    <path d="M4.5 5.7V10.3M6.2 4H9C10.4 4 11.5 5.1 11.5 6.5V5.8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
                  </svg>
                  {changedCount > 0 && <span className={styles.filterCountBadge}>{changedCount > 99 ? '99+' : changedCount}</span>}
                </button>
              )}

              <button
                type="button"
                className={`${styles.iconBtn} ${searchOpen ? styles.iconBtnActive : ''}`}
                title={t('searchFiles')}
                aria-label={t('searchFiles')}
                onClick={onToggleSearch}
                disabled={!activeRoot}
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.4" />
                  <path d="M10.5 10.5L13.5 13.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                </svg>
              </button>

              <button
                type="button"
                className={styles.iconBtn}
                title={t('collapseAll')}
                aria-label={t('collapseAll')}
                onClick={onCollapseAll}
                disabled={!activeRoot}
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M4 3H12M5 7L8 10L11 7M5 13L8 10L11 13" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            </>
          )}

          <button
            type="button"
            className={styles.iconBtn}
            title={t('refresh')}
            aria-label={t('refresh')}
            onClick={onRefresh}
            disabled={!activeRoot}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M13.2 8A5.2 5.2 0 1 1 11.7 4.3M13.5 2.5V5.2H10.8"
                stroke="currentColor"
                strokeWidth="1.35"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>

          <button
            type="button"
            className={`${styles.iconBtn} ${optionsOpen ? styles.iconBtnActive : ''}`}
            title={t('optionsTitle')}
            aria-label={t('optionsTitle')}
            onClick={(e) => onToggleOptions(e.currentTarget)}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M6.8 2.2H9.2L9.6 3.8C10.1 4 10.6 4.3 11 4.6L12.6 4.1L13.8 6.2L12.5 7.3C12.6 7.8 12.6 8.2 12.5 8.7L13.8 9.8L12.6 11.9L11 11.4C10.6 11.7 10.1 12 9.6 12.2L9.2 13.8H6.8L6.4 12.2C5.9 12 5.4 11.7 5 11.4L3.4 11.9L2.2 9.8L3.5 8.7C3.4 8.2 3.4 7.8 3.5 7.3L2.2 6.2L3.4 4.1L5 4.6C5.4 4.3 5.9 4 6.4 3.8L6.8 2.2Z"
                stroke="currentColor"
                strokeWidth="1.2"
                strokeLinejoin="round"
              />
              <circle cx="8" cy="8" r="1.9" stroke="currentColor" strokeWidth="1.2" />
            </svg>
          </button>
        </div>
      </header>

      {roots.length > 1 && (
        <div className={styles.multiRootBar}>
          <span className={styles.multiRootLabel}>Workspace</span>
          <select
            className={styles.rootSelect}
            value={activeRoot || roots[0] || ''}
            onChange={(e) => onSelectRoot(e.target.value)}
            title={t('rootSwitcher')}
            aria-label={t('rootSwitcher')}
          >
            {roots.map((r) => (
              <option key={r} value={r} title={r}>
                {baseName(r)}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  )
}
