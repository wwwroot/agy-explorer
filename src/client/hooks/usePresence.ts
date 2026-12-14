import { useEffect, useState } from 'react'

export interface PresenceState {
  mounted: boolean
  closing: boolean
}

export function usePresence(open: boolean, motionEnabled: boolean, exitDurationMs = 155): PresenceState {
  const [mounted, setMounted] = useState(open)

  useEffect(() => {
    if (open) {
      setMounted(true)
      return
    }
    if (!mounted) return
    if (!motionEnabled || exitDurationMs <= 0) {
      setMounted(false)
      return
    }
    const timer = window.setTimeout(() => {
      setMounted(false)
    }, exitDurationMs)
    return () => window.clearTimeout(timer)
  }, [open, mounted, motionEnabled, exitDurationMs])

  return {
    mounted: open || (mounted && motionEnabled),
    closing: !open && mounted && motionEnabled,
  }
}

export function useClosingSnapshot<T>(value: T | null, mounted: boolean): T | null {
  const [snapshot, setSnapshot] = useState<T | null>(value)

  useEffect(() => {
    if (value !== null) {
      setSnapshot(value)
    } else if (!mounted) {
      setSnapshot(null)
    }
  }, [value, mounted])

  return value ?? (mounted ? snapshot : null)
}
