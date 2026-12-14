import { useCallback, useEffect, useRef, useState } from 'react'
import styles from '../explorer.module.css'
import { copyToClipboard, sendToConversation } from '../utils/actions'
import {
  apiExecuteHttpRequest,
  apiSaveApiRequests,
  fetchSavedApiRequests,
  type ApiProxyResponse,
  type SavedApiRequest,
} from '../utils/api'

interface ApiClientViewProps {
  refreshSeq?: number
  prefillUrl?: string | null
  onPrefillConsumed?: () => void
}

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'] as const

function prettyBody(raw: string, contentType: string): string {
  if (contentType.includes('json') || raw.trim().startsWith('{') || raw.trim().startsWith('[')) {
    try {
      return JSON.stringify(JSON.parse(raw), null, 2)
    } catch {
      return raw
    }
  }
  return raw
}

export function ApiClientView({ refreshSeq = 0, prefillUrl, onPrefillConsumed }: ApiClientViewProps) {
  const [method, setMethod] = useState<string>('GET')
  const [methodMenuOpen, setMethodMenuOpen] = useState(false)
  const [url, setUrl] = useState('http://localhost:3000')
  const [headers, setHeaders] = useState<Array<{ key: string; value: string; enabled: boolean }>>([
    { key: 'Accept', value: 'application/json', enabled: true },
  ])
  const [body, setBody] = useState('')
  const [reqSection, setReqSection] = useState<'headers' | 'body' | 'saved'>('headers')
  const [resSection, setResSection] = useState<'body' | 'headers'>('body')
  const [response, setResponse] = useState<ApiProxyResponse | null>(null)
  const [saved, setSaved] = useState<SavedApiRequest[]>([])
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const methodMenuRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!methodMenuOpen) return
    const onPointer = (e: MouseEvent) => {
      if (methodMenuRef.current && !methodMenuRef.current.contains(e.target as Node)) {
        setMethodMenuOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMethodMenuOpen(false)
    }
    window.addEventListener('mousedown', onPointer)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onPointer)
      window.removeEventListener('keydown', onKey)
    }
  }, [methodMenuOpen])

  const showNotice = useCallback((msg: string) => {
    setNotice(msg)
    window.setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 2500)
  }, [])

  const reloadSaved = useCallback(() => {
    void fetchSavedApiRequests().then(setSaved).catch(() => {})
  }, [])

  useEffect(() => {
    reloadSaved()
  }, [reloadSaved, refreshSeq])

  useEffect(() => {
    const onFocus = () => reloadSaved()
    const onVis = () => {
      if (document.visibilityState === 'visible') reloadSaved()
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVis)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [reloadSaved])

  useEffect(() => {
    if (prefillUrl) {
      setUrl(prefillUrl)
      onPrefillConsumed?.()
    }
  }, [prefillUrl, onPrefillConsumed])

  const handleSend = useCallback(async () => {
    if (!url.trim() || sending) return
    setSending(true)
    setError(null)
    try {
      const res = await apiExecuteHttpRequest({ method, url, headers, body })
      setResponse(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setResponse(null)
    } finally {
      setSending(false)
    }
  }, [method, url, headers, body, sending])

  const handleSaveCurrent = useCallback(async () => {
    const cleanUrl = url.trim()
    if (!cleanUrl) return
    const name = window.prompt('Request name:', `${method} ${cleanUrl.replace(/^https?:\/\//i, '').slice(0, 32)}`)
    if (!name?.trim()) return
    const item: SavedApiRequest = {
      id: `req_${Date.now().toString(36)}`,
      name: name.trim(),
      method,
      url: cleanUrl,
      headers,
      body,
      updatedAt: Date.now(),
    }
    const next = [item, ...saved]
    try {
      const stored = await apiSaveApiRequests(next)
      setSaved(stored)
      showNotice(`Saved "${item.name}"`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [method, url, headers, body, saved, showNotice])

  const handleDeleteSaved = useCallback(
    async (id: string) => {
      const next = saved.filter((s) => s.id !== id)
      try {
        const stored = await apiSaveApiRequests(next)
        setSaved(stored)
      } catch {}
    },
    [saved]
  )

  const handleSendResponseToChat = useCallback(async () => {
    if (!response) return
    const formatted = prettyBody(response.body, response.contentType).slice(0, 6000)
    const msg = `HTTP \`${method} ${url}\` returned **${response.status} ${response.statusText}** (${response.durationMs}ms). Help me analyze or fix this response:\n\n\`\`\`json\n${formatted}\n\`\`\``
    const sent = await sendToConversation(msg)
    if (sent) {
      showNotice('Sent API response to Antigravity chat')
    } else {
      await copyToClipboard(msg)
      showNotice('Copied API response to clipboard')
    }
  }, [response, method, url, showNotice])

  return (
    <div className={styles.sideTabView}>
      <div className={styles.searchPanelControls}>
        <form
          className={styles.searchReplaceRow}
          onSubmit={(e) => {
            e.preventDefault()
            void handleSend()
          }}
        >
          <div ref={methodMenuRef} className={styles.apiMethodWrap}>
            <button
              type="button"
              className={styles.apiMethodBtn}
              onClick={() => setMethodMenuOpen((v) => !v)}
              aria-label="HTTP Method"
              aria-expanded={methodMenuOpen}
            >
              <span>{method}</span>
              <svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M4.5 6.2L8 9.8L11.5 6.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            {methodMenuOpen && (
              <div className={styles.apiMethodMenu}>
                {HTTP_METHODS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`${styles.gitDropdownItem} ${method === m ? styles.gitDropdownItemActive : ''}`}
                    onClick={() => {
                      setMethod(m)
                      setMethodMenuOpen(false)
                    }}
                  >
                    {m}
                  </button>
                ))}
              </div>
            )}
          </div>
          <input
            type="text"
            className={styles.searchPanelInput}
            placeholder="https://api.example.com/endpoint"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <button type="submit" className={styles.searchReplaceAllBtn} disabled={sending || !url.trim()}>
            {sending ? '…' : 'Send'}
          </button>
        </form>

        <div className={styles.apiSubBar}>
          <div className={styles.apiPillGroup}>
            {(['headers', 'body', 'saved'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                className={`${styles.taskActionBtn} ${reqSection === tab ? styles.searchToggleBtnActive : ''}`}
                onClick={() => setReqSection(tab)}
              >
                {tab === 'headers'
                  ? `Headers (${headers.filter((h) => h.enabled && h.key.trim()).length})`
                  : tab === 'body'
                    ? 'Body'
                    : `Saved (${saved.length})`}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={styles.taskActionBtn}
            onClick={() => void handleSaveCurrent()}
            title="Save request to collection"
          >
            Save
          </button>
        </div>
      </div>

      {error && <div className={styles.gitErrorBanner}>{error}</div>}
      {notice && <div className={styles.gitNoticeBanner}>{notice}</div>}

      <div className={styles.apiEditorArea}>
        {reqSection === 'headers' && (
          <div className={styles.apiHeadersList}>
            {headers.map((h, i) => (
              <div key={i} className={styles.apiHeaderRow}>
                <input
                  type="checkbox"
                  checked={h.enabled}
                  onChange={(e) =>
                    setHeaders((prev) => prev.map((x, idx) => (idx === i ? { ...x, enabled: e.target.checked } : x)))
                  }
                />
                <input
                  type="text"
                  className={styles.searchFilterInput}
                  placeholder="Header"
                  value={h.key}
                  onChange={(e) =>
                    setHeaders((prev) => prev.map((x, idx) => (idx === i ? { ...x, key: e.target.value } : x)))
                  }
                />
                <input
                  type="text"
                  className={styles.searchFilterInput}
                  placeholder="Value"
                  value={h.value}
                  onChange={(e) =>
                    setHeaders((prev) => prev.map((x, idx) => (idx === i ? { ...x, value: e.target.value } : x)))
                  }
                />
                <button
                  type="button"
                  className={styles.gitMiniBtn}
                  onClick={() => setHeaders((prev) => prev.filter((_, idx) => idx !== i))}
                  title="Remove header"
                >
                  ×
                </button>
              </div>
            ))}
            <button
              type="button"
              className={styles.taskActionBtn}
              onClick={() => setHeaders((prev) => [...prev, { key: '', value: '', enabled: true }])}
            >
              + Add Header
            </button>
          </div>
        )}

        {reqSection === 'body' && (
          <textarea
            className={styles.apiBodyTextarea}
            placeholder='{"key": "value"}'
            value={body}
            onChange={(e) => setBody(e.target.value)}
            spellCheck={false}
          />
        )}

        {reqSection === 'saved' && (
          <div className={styles.apiSavedList}>
            {saved.length === 0 ? (
              <div className={styles.gitEmptyState}>No saved requests yet</div>
            ) : (
              saved.map((item) => (
                <div
                  key={item.id}
                  className={styles.toolListRow}
                  onClick={() => {
                    setMethod(item.method)
                    setUrl(item.url)
                    setHeaders(item.headers.length > 0 ? item.headers : [{ key: '', value: '', enabled: true }])
                    setBody(item.body)
                    setReqSection('headers')
                  }}
                >
                  <span className={styles.taskSourceBadge}>{item.method}</span>
                  <span className={styles.gitFileNameWrap}>
                    <span className={styles.gitFileName}>{item.name}</span>
                    <span className={styles.gitFileDir}>{item.url}</span>
                  </span>
                  <button
                    type="button"
                    className={styles.gitMiniBtn}
                    onClick={(e) => {
                      e.stopPropagation()
                      void handleDeleteSaved(item.id)
                    }}
                    title="Delete saved request"
                  >
                    ×
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {response && (
        <div className={styles.taskOutputPane}>
          <div className={styles.taskOutputToolbar}>
            <span className={styles.taskOutputMeta}>
              <strong className={response.ok ? styles.apiStatusOk : styles.apiStatusErr}>
                {response.status} {response.statusText}
              </strong>{' '}
              · {response.durationMs}ms · {(response.sizeBytes / 1024).toFixed(1)} KB
            </span>
            <div className={styles.taskOutputActions}>
              <button
                type="button"
                className={`${styles.taskActionBtn} ${resSection === 'body' ? styles.searchToggleBtnActive : ''}`}
                onClick={() => setResSection('body')}
              >
                Body
              </button>
              <button
                type="button"
                className={`${styles.taskActionBtn} ${resSection === 'headers' ? styles.searchToggleBtnActive : ''}`}
                onClick={() => setResSection('headers')}
              >
                Headers
              </button>
              <button
                type="button"
                className={`${styles.taskActionBtn} ${!response.ok ? styles.taskActionBtnError : ''}`}
                onClick={() => void handleSendResponseToChat()}
              >
                Send to Chat
              </button>
            </div>
          </div>

          <pre className={styles.taskOutputLog}>
            {resSection === 'body'
              ? prettyBody(response.body, response.contentType) || '(empty body)'
              : Object.entries(response.headers)
                  .map(([k, v]) => `${k}: ${v}`)
                  .join('\n') || '(no headers)'}
          </pre>
        </div>
      )}
    </div>
  )
}
