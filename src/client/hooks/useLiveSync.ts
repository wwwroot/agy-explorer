import { useEffect, useRef, useState } from 'react'
import { buildLiveWsUrl, fetchLiveChanges, type RequestContext } from '../utils/api'

const FOCUS_THROTTLE_MS = 2500
const CHANGES_POLL_MS = 2500
const WS_HEARTBEAT_MS = 25_000
const WS_RECONNECT_INITIAL_MS = 1500
const ERROR_BACKOFF_MAX_MS = 15_000

interface WsLiveMessage {
  type?: string
  seq?: number
  watching?: boolean
}

export function useLiveSync(
  dir: string | null,
  ctx: RequestContext,
  onSync: () => void
): { connected: boolean } {
  const [connected, setConnected] = useState(false)
  const syncRef = useRef(onSync)
  syncRef.current = onSync
  const lastFocusRefreshRef = useRef(0)

  useEffect(() => {
    if (!dir || typeof window === 'undefined') {
      setConnected(false)
      return
    }

    const isHidden = () => document.visibilityState === 'hidden'

    let closed = false
    let seq: number | undefined = undefined
    let ws: WebSocket | null = null
    let wsConfirmed = false
    let wsFallbackToPolling = false
    let wsHeartbeatTimer: ReturnType<typeof setInterval> | null = null
    let wsReconnectTimer: ReturnType<typeof setTimeout> | null = null
    let wsReconnectMs = WS_RECONNECT_INITIAL_MS

    let pollTimer: ReturnType<typeof setTimeout> | null = null
    let inFlight: AbortController | null = null
    let pollBackoffMs = CHANGES_POLL_MS
    let wasHidden = isHidden()

    const clearWsTimers = () => {
      if (wsHeartbeatTimer) {
        clearInterval(wsHeartbeatTimer)
        wsHeartbeatTimer = null
      }
      if (wsReconnectTimer) {
        clearTimeout(wsReconnectTimer)
        wsReconnectTimer = null
      }
    }

    const closeWs = () => {
      clearWsTimers()
      const current = ws
      ws = null
      if (current) {
        current.onopen = null
        current.onmessage = null
        current.onerror = null
        current.onclose = null
        try {
          if (current.readyState === WebSocket.CONNECTING || current.readyState === WebSocket.OPEN) {
            current.close(1000, 'suspend')
          }
        } catch {}
      }
    }

    const stopPolling = () => {
      if (pollTimer) {
        clearTimeout(pollTimer)
        pollTimer = null
      }
      inFlight?.abort()
      inFlight = null
    }

    const scheduleNextPoll = (delayMs: number) => {
      if (closed || !wsFallbackToPolling || isHidden()) return
      if (pollTimer) clearTimeout(pollTimer)
      pollTimer = setTimeout(() => {
        void poll()
      }, delayMs)
    }

    const poll = async () => {
      if (closed || !wsFallbackToPolling || isHidden()) return
      if (inFlight) return

      const ac = new AbortController()
      inFlight = ac
      try {
        const res = await fetchLiveChanges(dir, seq, ctx, ac.signal)
        if (closed || !wsFallbackToPolling || isHidden()) return
        const prevSeq = seq
        seq = res.seq
        pollBackoffMs = CHANGES_POLL_MS
        setConnected(Boolean(res.watching))
        if (res.changed || (prevSeq !== undefined && res.seq !== prevSeq)) {
          syncRef.current()
        }
        scheduleNextPoll(CHANGES_POLL_MS)
      } catch {
        if (closed || !wsFallbackToPolling || isHidden()) return
        setConnected(false)
        pollBackoffMs = Math.min(Math.max(pollBackoffMs * 2, CHANGES_POLL_MS), ERROR_BACKOFF_MAX_MS)
        scheduleNextPoll(pollBackoffMs)
      } finally {
        if (inFlight === ac) {
          inFlight = null
        }
      }
    }

    const startPolling = () => {
      if (closed || isHidden()) return
      wsFallbackToPolling = true
      closeWs()
      void poll()
    }

    const scheduleWsReconnect = () => {
      if (closed || wsFallbackToPolling || isHidden()) return
      if (wsReconnectTimer) clearTimeout(wsReconnectTimer)
      const delay = wsReconnectMs
      wsReconnectMs = Math.min(wsReconnectMs * 2, ERROR_BACKOFF_MAX_MS)
      wsReconnectTimer = setTimeout(() => {
        wsReconnectTimer = null
        startWs()
      }, delay)
    }

    const startWs = () => {
      if (closed || isHidden()) return
      if (wsFallbackToPolling || typeof WebSocket === 'undefined') {
        startPolling()
        return
      }
      if (ws && (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN)) {
        return
      }

      closeWs()
      let socket: WebSocket
      try {
        socket = new WebSocket(buildLiveWsUrl(dir, ctx))
      } catch {
        startPolling()
        return
      }
      ws = socket
      let receivedReady = false

      socket.onopen = () => {
        if (closed || ws !== socket) return
        wsHeartbeatTimer = setInterval(() => {
          if (ws === socket && socket.readyState === WebSocket.OPEN) {
            try {
              socket.send('{"type":"ping"}')
            } catch {}
          }
        }, WS_HEARTBEAT_MS)
      }

      socket.onmessage = (event) => {
        if (closed || ws !== socket) return
        let payload: WsLiveMessage | null = null
        try {
          payload = JSON.parse(String(event.data)) as WsLiveMessage
        } catch {
          return
        }
        if (!payload || typeof payload.type !== 'string') return

        if (payload.type === 'ready') {
          receivedReady = true
          wsConfirmed = true
          wsReconnectMs = WS_RECONNECT_INITIAL_MS
          stopPolling()
          if (typeof payload.seq === 'number') {
            const prevSeq = seq
            seq = payload.seq
            if (prevSeq !== undefined && prevSeq !== payload.seq) {
              syncRef.current()
            }
          }
          setConnected(Boolean(payload.watching ?? true))
        } else if (payload.type === 'change') {
          if (typeof payload.seq === 'number') {
            seq = payload.seq
          }
          syncRef.current()
        }
      }

      socket.onerror = () => {

      }

      socket.onclose = () => {
        if (ws === socket) {
          ws = null
        }
        clearWsTimers()
        if (closed) return
        setConnected(false)
        if (document.visibilityState === 'hidden') return

        if (!wsConfirmed && !receivedReady) {

          startPolling()
        } else {
          scheduleWsReconnect()
        }
      }
    }

    const handleVisibilityChange = () => {
      if (closed) return
      if (document.visibilityState === 'hidden') {
        wasHidden = true
        closeWs()
        stopPolling()
        setConnected(false)
        return
      }

      const returningFromHidden = wasHidden
      wasHidden = false
      const now = Date.now()
      if (returningFromHidden || now - lastFocusRefreshRef.current >= FOCUS_THROTTLE_MS) {
        lastFocusRefreshRef.current = now
        syncRef.current()
      }
      if (wsFallbackToPolling) {
        void poll()
      } else {
        wsReconnectMs = WS_RECONNECT_INITIAL_MS
        startWs()
      }
    }

    const handleFocus = () => {
      if (closed || document.visibilityState === 'hidden') return
      const now = Date.now()
      if (now - lastFocusRefreshRef.current >= FOCUS_THROTTLE_MS) {
        lastFocusRefreshRef.current = now
        syncRef.current()
      }
      if (wsFallbackToPolling) {
        void poll()
      } else if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        wsReconnectMs = WS_RECONNECT_INITIAL_MS
        startWs()
      }
    }

    if (document.visibilityState !== 'hidden') {
      startWs()
    }

    window.addEventListener('focus', handleFocus)
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      closed = true
      setConnected(false)
      closeWs()
      stopPolling()
      window.removeEventListener('focus', handleFocus)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [dir, ctx.conversationId, ctx.workspaceRoot])

  return { connected }
}
