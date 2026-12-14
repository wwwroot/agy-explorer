import { useEffect, useRef } from 'react'
import styles from '../explorer.module.css'
import { useI18n } from '../i18n'

export type SearchMode = 'name' | 'content'

interface ExplorerSearchProps {
  query: string
  mode: SearchMode
  caseSensitive: boolean
  respectGitignore: boolean
  fileGlob: string
  matchCount: number
  filesSearched?: number
  truncated: boolean
  loading: boolean
  onChange: (value: string) => void
  onChangeMode: (mode: SearchMode) => void
  onToggleCaseSensitive: () => void
  onToggleRespectGitignore: () => void
  onChangeFileGlob: (glob: string) => void
  onClose: () => void
}

export function ExplorerSearch({
  query,
  mode,
  caseSensitive,
  respectGitignore,
  fileGlob,
  matchCount,
  filesSearched,
  truncated,
  loading,
  onChange,
  onChangeMode,
  onToggleCaseSensitive,
  onToggleRespectGitignore,
  onChangeFileGlob,
  onClose,
}: ExplorerSearchProps) {
  const { t } = useI18n()
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  return (
    <div className={styles.searchPanel}>
      <div className={styles.searchBar}>
        <div className={styles.searchInputWrap}>
          <svg className={styles.searchIcon} width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.4" />
            <path d="M10.5 10.5L13.5 13.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
          <input
            ref={inputRef}
            type="text"
            className={styles.searchInput}
            value={query}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                onClose()
              }
            }}
            placeholder={mode === 'content' ? t('searchContentPlaceholder') : t('searchPlaceholder')}
            aria-label={mode === 'content' ? t('searchContentPlaceholder') : t('searchPlaceholder')}
          />
          {query.trim() && (
            <span className={styles.searchCount}>
              {loading
                ? '...'
                : truncated
                  ? t('searchTruncated', { count: matchCount })
                  : t('searchMatches', { count: matchCount })}
            </span>
          )}
        </div>

        {query && (
          <button
            type="button"
            className={styles.iconBtn}
            title={t('clearSearch')}
            aria-label={t('clearSearch')}
            onClick={() => {
              onChange('')
              inputRef.current?.focus()
            }}
          >
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M4 4L12 12M12 4L4 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        )}

        <button
          type="button"
          className={styles.iconBtn}
          title={t('closeSearch')}
          aria-label={t('closeSearch')}
          onClick={onClose}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M4 4L12 12M12 4L4 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
      </div>

      <div className={styles.searchOptionsRow}>
        <div className={styles.searchModeSwitch} role="tablist" aria-label={t('searchModeLabel')}>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'name'}
            className={`${styles.searchModeBtn} ${mode === 'name' ? styles.searchModeBtnActive : ''}`}
            onClick={() => {
              onChangeMode('name')
              inputRef.current?.focus()
            }}
          >
            {t('searchModeFiles')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'content'}
            className={`${styles.searchModeBtn} ${mode === 'content' ? styles.searchModeBtnActive : ''}`}
            onClick={() => {
              onChangeMode('content')
              inputRef.current?.focus()
            }}
          >
            {t('searchModeContent')}
          </button>
        </div>

        <div className={styles.searchOptionTools}>
          {mode === 'content' && (
            <>
              <input
                type="text"
                className={styles.searchGlobInput}
                value={fileGlob}
                onChange={(e) => onChangeFileGlob(e.target.value)}
                placeholder="*.ts"
                title={t('searchGlobTitle')}
                aria-label={t('searchGlobTitle')}
              />
              <button
                type="button"
                className={`${styles.searchFlagBtn} ${caseSensitive ? styles.searchFlagBtnActive : ''}`}
                onClick={onToggleCaseSensitive}
                title={t('searchCaseSensitive')}
                aria-pressed={caseSensitive}
              >
                Aa
              </button>
            </>
          )}
          <button
            type="button"
            className={`${styles.searchFlagBtn} ${respectGitignore ? styles.searchFlagBtnActive : ''}`}
            onClick={onToggleRespectGitignore}
            title={t('searchRespectGitignore')}
            aria-pressed={respectGitignore}
          >
            .gitignore
          </button>
        </div>
      </div>

      {mode === 'content' && query.trim() && !loading && typeof filesSearched === 'number' && (
        <div className={styles.searchSubMeta}>{t('searchFilesScanned', { files: filesSearched })}</div>
      )}
    </div>
  )
}
