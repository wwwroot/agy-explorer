import { useCallback, useEffect, useRef, useState } from 'react'
import styles from '../explorer.module.css'
import { copyToClipboard, sendToConversation } from '../utils/actions'
import {
  apiSaveWorkspaceNotes,
  fetchWorkspaceNotes,
  type PromptSnippet,
  type RequestContext,
} from '../utils/api'

interface NotesViewProps {
  activeRoot: string | null
  requestCtx: RequestContext
  refreshSeq?: number
}

export function NotesView({ activeRoot, requestCtx, refreshSeq = 0 }: NotesViewProps) {
  const [note, setNote] = useState('')
  const [snippets, setSnippets] = useState<PromptSnippet[]>([])
  const [adding, setAdding] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newBody, setNewBody] = useState('')
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const saveTimerRef = useRef<number | null>(null)

  const showNotice = useCallback((msg: string) => {
    setNotice(msg)
    window.setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 2500)
  }, [])

  const reloadNotes = useCallback(() => {
    if (!activeRoot || saveTimerRef.current) return
    void fetchWorkspaceNotes(activeRoot, requestCtx)
      .then((data) => {
        setNote(data.note)
        setSnippets(data.snippets)
        setError(null)
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
  }, [activeRoot, requestCtx])

  useEffect(() => {
    reloadNotes()
  }, [reloadNotes, refreshSeq])

  useEffect(() => {
    const onFocus = () => reloadNotes()
    const onVis = () => {
      if (document.visibilityState === 'visible') reloadNotes()
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVis)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [reloadNotes])

  const persistNote = useCallback(
    (nextNote: string) => {
      if (!activeRoot) return
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null
        setSaving(true)
        void apiSaveWorkspaceNotes(activeRoot, { note: nextNote }, requestCtx)
          .catch((err) => setError(err instanceof Error ? err.message : String(err)))
          .finally(() => setSaving(false))
      }, 450)
    },
    [activeRoot, requestCtx]
  )

  const handleAddSnippet = useCallback(async () => {
    if (!activeRoot || !newTitle.trim() || !newBody.trim()) return
    const next: PromptSnippet[] = [
      { id: `snip_${Date.now().toString(36)}`, title: newTitle.trim(), body: newBody.trim() },
      ...snippets,
    ]
    try {
      const saved = await apiSaveWorkspaceNotes(activeRoot, { snippets: next }, requestCtx)
      setSnippets(saved.snippets)
      setNewTitle('')
      setNewBody('')
      setAdding(false)
      showNotice('Saved prompt snippet')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [activeRoot, newTitle, newBody, snippets, requestCtx, showNotice])

  const handleDeleteSnippet = useCallback(
    async (id: string) => {
      if (!activeRoot) return
      const next = snippets.filter((s) => s.id !== id)
      try {
        const saved = await apiSaveWorkspaceNotes(activeRoot, { snippets: next }, requestCtx)
        setSnippets(saved.snippets)
      } catch {}
    },
    [activeRoot, snippets, requestCtx]
  )

  const handleSendText = useCallback(
    async (text: string, label: string) => {
      if (!text.trim()) return
      const sent = await sendToConversation(text.trim())
      if (sent) {
        showNotice(`Sent ${label} to Antigravity chat`)
      } else {
        await copyToClipboard(text.trim())
        showNotice(`Copied ${label} to clipboard`)
      }
    },
    [showNotice]
  )

  if (!activeRoot) {
    return <div className={styles.gitEmptyState}>No workspace open</div>
  }

  return (
    <div className={styles.sideTabView}>
      {error && <div className={styles.gitErrorBanner}>{error}</div>}
      {notice && <div className={styles.gitNoticeBanner}>{notice}</div>}

      <div className={styles.sideTabBody}>
        <div className={styles.notesSection}>
          <div className={styles.notesSectionHeader}>
            <span className={styles.repoSubTitle}>Workspace Scratchpad</span>
            <div className={styles.taskOutputActions}>
              {saving && <span className={styles.taskOutputMeta}>Saving…</span>}
              <button
                type="button"
                className={styles.taskActionBtn}
                disabled={!note.trim()}
                onClick={() => void handleSendText(note, 'note')}
              >
                Send to Chat
              </button>
            </div>
          </div>
          <textarea
            className={styles.notesTextarea}
            placeholder="Jot down workspace notes, architecture reminders, or release checklists…"
            value={note}
            onChange={(e) => {
              setNote(e.target.value)
              persistNote(e.target.value)
            }}
          />
        </div>

        <div className={styles.notesSection}>
          <div className={styles.notesSectionHeader}>
            <span className={styles.repoSubTitle}>Prompt Library ({snippets.length})</span>
            <button
              type="button"
              className={styles.taskActionBtn}
              onClick={() => setAdding((v) => !v)}
            >
              {adding ? 'Cancel' : '+ New Prompt'}
            </button>
          </div>

          <div className={`${styles.collapseAnim} ${adding ? styles.collapseAnimOpen : ''}`}>
            <div className={styles.collapseAnimInner}>
              <div className={styles.notesAddForm}>
                <input
                  type="text"
                  className={styles.searchFilterInput}
                  placeholder="Prompt title (e.g. Security Audit)"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                />
                <textarea
                  className={styles.apiBodyTextarea}
                  placeholder="Prompt instructions to send to Antigravity…"
                  value={newBody}
                  onChange={(e) => setNewBody(e.target.value)}
                />
                <button
                  type="button"
                  className={styles.searchReplaceAllBtn}
                  disabled={!newTitle.trim() || !newBody.trim()}
                  onClick={() => void handleAddSnippet()}
                >
                  Save Prompt
                </button>
              </div>
            </div>
          </div>

          <div className={styles.notesSnippetList}>
            {snippets.length === 0 && !adding && (
              <div className={styles.taskFolderEmpty}>No saved prompts yet</div>
            )}
            {snippets.map((snip) => (
              <div key={snip.id} className={styles.notesSnippetCard}>
                <div className={styles.notesSnippetTop}>
                  <span className={styles.gitFileName}>{snip.title}</span>
                  <div className={styles.taskRowActions}>
                    <button
                      type="button"
                      className={styles.taskActionBtn}
                      onClick={() => void handleSendText(snip.body, `"${snip.title}"`)}
                    >
                      Send
                    </button>
                    <button
                      type="button"
                      className={styles.gitMiniBtn}
                      onClick={() => void handleDeleteSnippet(snip.id)}
                      title="Delete prompt"
                    >
                      ×
                    </button>
                  </div>
                </div>
                <div className={styles.notesSnippetBody}>{snip.body}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
