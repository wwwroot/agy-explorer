import { useCallback, type KeyboardEvent } from 'react'

export interface VisibleNodeItem {
  path: string
  parentPath: string | null
  isDir: boolean
}

interface UseKeyboardNavOptions {
  visibleItems: VisibleNodeItem[]
  selectedPath: string | null
  expandedDirs: Set<string>
  disabled: boolean
  onSelect: (path: string) => void
  onToggleDir: (path: string, expand?: boolean) => void
  onActivateFile: (path: string) => void
  onStartRename: (path: string) => void
  onStartDelete: (path: string) => void
  onCopy?: () => void
  onCut?: () => void
  onPaste?: () => void
  onDuplicate?: (path: string) => void
  onClearClipboard?: () => void
  onOpenSearch: () => void
  onFocusPath?: (path: string) => void
}

export function useKeyboardNav({
  visibleItems,
  selectedPath,
  expandedDirs,
  disabled,
  onSelect,
  onToggleDir,
  onActivateFile,
  onStartRename,
  onStartDelete,
  onCopy,
  onCut,
  onPaste,
  onDuplicate,
  onClearClipboard,
  onOpenSearch,
  onFocusPath,
}: UseKeyboardNavOptions) {
  return useCallback(
    (e: KeyboardEvent<HTMLElement>) => {
      if (disabled) return

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        onOpenSearch()
        return
      }

      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return
      }

      const mod = e.ctrlKey || e.metaKey
      if (mod && !e.altKey) {
        const k = e.key.toLowerCase()
        if (k === 'c' && onCopy) {
          const selText = typeof window !== 'undefined' ? window.getSelection()?.toString() : ''
          if (!selText) {
            e.preventDefault()
            onCopy()
            return
          }
        }
        if (k === 'x' && onCut) {
          e.preventDefault()
          onCut()
          return
        }
        if (k === 'v' && onPaste) {
          e.preventDefault()
          onPaste()
          return
        }
        if (k === 'd' && onDuplicate && selectedPath) {
          e.preventDefault()
          onDuplicate(selectedPath)
          return
        }
      }

      if (e.key === 'Escape' && onClearClipboard) {
        onClearClipboard()
        return
      }

      if (visibleItems.length === 0) return

      const currentIdx = selectedPath ? visibleItems.findIndex((item) => item.path === selectedPath) : -1
      const current = currentIdx >= 0 ? visibleItems[currentIdx] : visibleItems[0]

      const moveTo = (idx: number) => {
        const clamped = Math.max(0, Math.min(visibleItems.length - 1, idx))
        const item = visibleItems[clamped]
        if (!item) return
        onSelect(item.path)
        onFocusPath?.(item.path)
      }

      switch (e.key) {
        case 'ArrowDown': {
          e.preventDefault()
          moveTo(currentIdx < 0 ? 0 : currentIdx + 1)
          break
        }
        case 'ArrowUp': {
          e.preventDefault()
          moveTo(currentIdx < 0 ? 0 : currentIdx - 1)
          break
        }
        case 'Home': {
          e.preventDefault()
          moveTo(0)
          break
        }
        case 'End': {
          e.preventDefault()
          moveTo(visibleItems.length - 1)
          break
        }
        case 'ArrowRight': {
          e.preventDefault()
          if (!current) return
          if (current.isDir) {
            if (!expandedDirs.has(current.path)) {
              onToggleDir(current.path, true)
            } else if (currentIdx + 1 < visibleItems.length) {
              const next = visibleItems[currentIdx + 1]
              if (next && next.parentPath === current.path) {
                onSelect(next.path)
                onFocusPath?.(next.path)
              }
            }
          }
          break
        }
        case 'ArrowLeft': {
          e.preventDefault()
          if (!current) return
          if (current.isDir && expandedDirs.has(current.path)) {
            onToggleDir(current.path, false)
          } else if (current.parentPath) {
            onSelect(current.parentPath)
            onFocusPath?.(current.parentPath)
          }
          break
        }
        case 'Enter': {
          e.preventDefault()
          if (!current) return
          if (current.isDir) {
            onToggleDir(current.path)
          } else {
            onActivateFile(current.path)
          }
          break
        }
        case 'F2': {
          e.preventDefault()
          if (current) {
            onStartRename(current.path)
          }
          break
        }
        case 'Delete': {
          e.preventDefault()
          if (current) {
            onStartDelete(current.path)
          }
          break
        }
      }
    },
    [
      visibleItems,
      selectedPath,
      expandedDirs,
      disabled,
      onSelect,
      onToggleDir,
      onActivateFile,
      onStartRename,
      onStartDelete,
      onCopy,
      onCut,
      onPaste,
      onDuplicate,
      onClearClipboard,
      onOpenSearch,
      onFocusPath,
    ]
  )
}
