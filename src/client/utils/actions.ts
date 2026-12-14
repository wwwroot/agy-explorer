import { apiUploadFile, getConversationId, type RequestContext } from './api'

export function normalizeSeparators(p: string): string {
  return p.replace(/\\/g, '/')
}

export function toListingKey(p: string): string {
  return normalizeSeparators(p).replace(/\/+$/, '').toLowerCase()
}

export function toRelativePath(rootPath: string, targetPath: string): string {
  const normRoot = normalizeSeparators(rootPath).replace(/\/+$/, '')
  const normTarget = normalizeSeparators(targetPath)
  if (normTarget.toLowerCase().startsWith(`${normRoot.toLowerCase()}/`)) {
    return normTarget.slice(normRoot.length + 1)
  }
  if (normTarget.toLowerCase() === normRoot.toLowerCase()) {
    return '.'
  }
  return normTarget
}

export function formatMention(relOrAbsPath: string): string {
  const normalized = normalizeSeparators(relOrAbsPath)
  if (!normalized || normalized === '.') return ''
  return /\s/.test(normalized) ? `@"${normalized}"` : `@${normalized}`
}

export function buildMentionForPath(rootPath: string, fsPath: string): string {
  const rel = toRelativePath(rootPath, fsPath)
  const fallback = normalizeSeparators(fsPath)
  return formatMention(rel) || (/\s/.test(fallback) ? `@"${fallback}"` : `@${fallback}`)
}

export function toFileUri(fsPath: string): string {
  const normalized = fsPath.replace(/\\/g, '/')
  const raw = /^[A-Za-z]:\//.test(normalized)
    ? `file:///${normalized}`
    : normalized.startsWith('/')
      ? `file://${normalized}`
      : `file:///${normalized}`
  return encodeURI(raw).replace(/#/g, '%23').replace(/\?/g, '%3F')
}

export function openInAntigravityTab(fsPath: string): boolean {
  const toggleAuxPane = window.sidecar?.ui?.toggleAuxPane
  if (typeof toggleAuxPane !== 'function') {
    return false
  }
  try {
    toggleAuxPane({ tabType: 'fileView', uri: toFileUri(fsPath) })
    return true
  } catch {
    return false
  }
}

export async function sendToConversation(message: string): Promise<boolean> {
  const sendMessage = window.sidecar?.agent?.sendMessage
  if (typeof sendMessage !== 'function') {
    return false
  }
  const convId = getConversationId()
  try {
    await sendMessage(message, convId || undefined)
    return true
  } catch {
    return false
  }
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {}

  const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null
  try {
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.setAttribute('readonly', '')
    textarea.style.position = 'fixed'
    textarea.style.top = '0'
    textarea.style.left = '0'
    textarea.style.opacity = '0'
    textarea.style.pointerEvents = 'none'
    document.body.appendChild(textarea)
    textarea.focus({ preventScroll: true })
    textarea.select()
    textarea.setSelectionRange(0, text.length)
    const ok = document.execCommand('copy')
    textarea.remove()
    activeEl?.focus({ preventScroll: true })
    return ok
  } catch {
    activeEl?.focus({ preventScroll: true })
    return false
  }
}

export const CONTEXT_SCOPE_ITEM_MIME = 'application/context-scope-item-cider'
export const AGY_PATH_MIME = 'application/x-agy-path'
export const AGY_MENTION_MIME = 'application/x-agy-mention'

export interface DragOutEntry {
  path: string
  isDir: boolean
}

function toScopeItem(uri: string, isDir: boolean): Record<string, unknown> {
  return isDir ? { directory: { absoluteUri: uri } } : { file: { absoluteUri: uri } }
}

export function writeDragOutEntries(
  dataTransfer: DataTransfer | null,
  rootPath: string,
  entries: DragOutEntry[]
): void {
  if (!dataTransfer) return
  const items = entries.filter((entry) => Boolean(entry.path))
  if (items.length === 0) return

  const uris = items.map((entry) => toFileUri(entry.path))
  const scopeItems = items.map((entry, index) => toScopeItem(uris[index]!, entry.isDir))
  const absolutePaths = items.map((entry) => normalizeSeparators(entry.path))
  const mentions = items.map((entry) => buildMentionForPath(rootPath, entry.path)).filter(Boolean)

  try {

    dataTransfer.effectAllowed = 'all'
    dataTransfer.setData(
      CONTEXT_SCOPE_ITEM_MIME,
      scopeItems.length === 1 ? JSON.stringify(scopeItems[0]) : JSON.stringify(scopeItems)
    )
    dataTransfer.setData('ResourceURLs', JSON.stringify(uris))
    dataTransfer.setData('text/uri-list', uris.join('\r\n'))
    dataTransfer.setData('text/plain', absolutePaths.join('\n'))
    dataTransfer.setData(AGY_PATH_MIME, absolutePaths.join('\n'))

    if (mentions.length > 0) {
      dataTransfer.setData(AGY_MENTION_MIME, `${mentions.join(' ')} `)
    }
  } catch {}
}

export function hasExternalFiles(dataTransfer: DataTransfer | null): boolean {
  if (!dataTransfer) return false
  if (dataTransfer.types?.includes('application/x-agy-path')) return false
  if (dataTransfer.files && dataTransfer.files.length > 0) return true
  return Array.from(dataTransfer.types || []).includes('Files')
}

async function readAllDirectoryEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  const all: FileSystemEntry[] = []
  while (true) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject)
    })
    if (!batch.length) break
    all.push(...batch)
  }
  return all
}

async function collectFileSystemEntry(
  entry: FileSystemEntry,
  prefix: string,
  out: Array<{ file: File; relativePath: string }>
): Promise<void> {
  if (entry.isFile) {
    const fileEntry = entry as FileSystemFileEntry
    const file = await new Promise<File>((resolve, reject) => fileEntry.file(resolve, reject))
    out.push({
      file,
      relativePath: prefix ? `${prefix}/${entry.name}` : entry.name,
    })
    return
  }
  if (entry.isDirectory) {
    const dirEntry = entry as FileSystemDirectoryEntry
    const children = await readAllDirectoryEntries(dirEntry.createReader())
    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name
    for (const child of children) {
      await collectFileSystemEntry(child, nextPrefix, out)
    }
  }
}

export async function extractDroppedFiles(
  dataTransfer: DataTransfer
): Promise<Array<{ file: File; relativePath: string }>> {
  const items = Array.from(dataTransfer.items || [])
  const out: Array<{ file: File; relativePath: string }> = []

  const entries: FileSystemEntry[] = []
  for (const item of items) {
    const webkitEntry = (item as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null })
      .webkitGetAsEntry?.()
    if (webkitEntry) entries.push(webkitEntry)
  }

  if (entries.length > 0) {
    for (const entry of entries) {
      await collectFileSystemEntry(entry, '', out)
    }
    return out
  }

  for (const file of Array.from(dataTransfer.files || [])) {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name
    out.push({ file, relativePath: rel })
  }
  return out
}

export async function uploadDroppedFiles(
  targetDir: string,
  dataTransfer: DataTransfer,
  ctx: RequestContext = {}
): Promise<{ count: number; failed: number }> {
  const files = await extractDroppedFiles(dataTransfer)
  let count = 0
  let failed = 0
  for (const item of files) {
    try {
      await apiUploadFile(targetDir, item.relativePath, item.file, ctx)
      count++
    } catch {
      failed++
    }
  }
  return { count, failed }
}
