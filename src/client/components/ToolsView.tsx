import { useLayoutEffect, useRef, useState } from 'react'
import styles from '../explorer.module.css'
import type { RequestContext } from '../utils/api'
import { ApiClientView } from './ApiClientView'
import { EnvDbView } from './EnvDbView'
import type { LineRange } from './FilePreviewModal'
import { NotesView } from './NotesView'
import { TodosView } from './TodosView'

export type ToolSubTab = 'api' | 'envdb' | 'notes' | 'todos'

interface ToolsViewProps {
  activeRoot: string | null
  requestCtx: RequestContext
  refreshSeq: number
  onOpenFile: (absPath: string, mode: 'code' | 'edit', range?: LineRange) => void
}

const SUB_TABS: Array<{ id: ToolSubTab; label: string }> = [
  { id: 'api', label: 'API' },
  { id: 'envdb', label: 'Env & DB' },
  { id: 'notes', label: 'Notes' },
  { id: 'todos', label: 'TODOs' },
]

export function ToolsView({ activeRoot, requestCtx, refreshSeq, onOpenFile }: ToolsViewProps) {
  const [subTab, setSubTab] = useState<ToolSubTab>('api')
  const [mounted, setMounted] = useState<Record<ToolSubTab, boolean>>({
    api: true,
    envdb: false,
    notes: false,
    todos: false,
  })

  const barRef = useRef<HTMLDivElement | null>(null)
  const btnRefs = useRef<Partial<Record<ToolSubTab, HTMLButtonElement | null>>>({})
  const [indicator, setIndicator] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  })

  useLayoutEffect(() => {
    const update = () => {
      const btn = btnRefs.current[subTab]
      if (!btn) return
      setIndicator({ left: btn.offsetLeft, width: btn.offsetWidth, ready: true })
    }
    update()
    const el = barRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [subTab])

  const selectSubTab = (next: ToolSubTab) => {
    setMounted((prev) => (prev[next] ? prev : { ...prev, [next]: true }))
    setSubTab(next)
  }

  return (
    <div className={styles.sideTabView}>
      <div className={styles.toolsSubBarWrap}>
        <div ref={barRef} className={styles.toolsSubBar} role="tablist" aria-label="Workspace tools">
          <span
            className={styles.toolsSubIndicator}
            aria-hidden="true"
            style={{
              transform: `translateX(${indicator.left}px)`,
              width: `${indicator.width}px`,
              opacity: indicator.ready ? 1 : 0,
            }}
          />
          {SUB_TABS.map((t) => (
            <button
              key={t.id}
              ref={(el) => { btnRefs.current[t.id] = el }}
              type="button"
              role="tab"
              aria-selected={subTab === t.id}
              className={`${styles.toolsSubBtn} ${subTab === t.id ? styles.toolsSubBtnActive : ''}`}
              onClick={() => selectSubTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {mounted.api && (
        <div className={styles.tabPaneKeepAlive} style={{ display: subTab === 'api' ? 'flex' : 'none' }}>
          <ApiClientView refreshSeq={refreshSeq} />
        </div>
      )}

      {mounted.envdb && (
        <div className={styles.tabPaneKeepAlive} style={{ display: subTab === 'envdb' ? 'flex' : 'none' }}>
          <EnvDbView
            activeRoot={activeRoot}
            requestCtx={requestCtx}
            refreshSeq={refreshSeq}
            onOpenFile={onOpenFile}
          />
        </div>
      )}

      {mounted.notes && (
        <div className={styles.tabPaneKeepAlive} style={{ display: subTab === 'notes' ? 'flex' : 'none' }}>
          <NotesView activeRoot={activeRoot} requestCtx={requestCtx} refreshSeq={refreshSeq} />
        </div>
      )}

      {mounted.todos && (
        <div className={styles.tabPaneKeepAlive} style={{ display: subTab === 'todos' ? 'flex' : 'none' }}>
          <TodosView
            activeRoot={activeRoot}
            requestCtx={requestCtx}
            refreshSeq={refreshSeq}
            onOpenFile={onOpenFile}
          />
        </div>
      )}
    </div>
  )
}
