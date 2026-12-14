import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { getSharedDataFilePath } from './data-dir.ts'
import { ExplorerError } from './wire.ts'

export interface SavedApiRequest {
  id: string
  name: string
  method: string
  url: string
  headers: Array<{ key: string; value: string; enabled: boolean }>
  body: string
  updatedAt: number
}

export interface ApiProxyResponse {
  status: number
  statusText: string
  ok: boolean
  durationMs: number
  sizeBytes: number
  headers: Record<string, string>
  body: string
  contentType: string
}

export async function executeHttpRequest(payload: {
  method: string
  url: string
  headers?: Array<{ key: string; value: string; enabled?: boolean }>
  body?: string
  timeoutMs?: number
}): Promise<ApiProxyResponse> {
  const rawUrl = (payload.url || '').trim()
  if (!rawUrl) {
    throw new ExplorerError('bad-request', 'URL is required', 400)
  }
  let parsed: URL
  try {
    parsed = new URL(/^https?:\/\//i.test(rawUrl) ? rawUrl : `http://${rawUrl}`)
  } catch {
    throw new ExplorerError('bad-request', 'Invalid URL', 400)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ExplorerError('bad-request', 'Only http and https URLs are supported', 400)
  }

  const method = (payload.method || 'GET').toUpperCase()
  const hdrs: Record<string, string> = {}
  for (const h of payload.headers || []) {
    if (h.enabled === false) continue
    const k = (h.key || '').trim()
    if (!k) continue
    hdrs[k] = h.value ?? ''
  }

  const hasBody = method !== 'GET' && method !== 'HEAD' && Boolean(payload.body)
  if (hasBody && !Object.keys(hdrs).some((k) => k.toLowerCase() === 'content-type')) {
    const trimmedBody = (payload.body || '').trim()
    if (trimmedBody.startsWith('{') || trimmedBody.startsWith('[')) {
      hdrs['Content-Type'] = 'application/json'
    }
  }

  const controller = new AbortController()
  const timeout = Math.min(Math.max(payload.timeoutMs ?? 20_000, 1000), 60_000)
  const timer = setTimeout(() => controller.abort(), timeout)
  const started = Date.now()

  try {
    const res = await fetch(parsed.toString(), {
      method,
      headers: hdrs,
      body: hasBody ? payload.body : undefined,
      signal: controller.signal,
    })
    const durationMs = Date.now() - started
    const buf = Buffer.from(await res.arrayBuffer())
    const text = buf.length > 512_000 ? `${buf.subarray(0, 512_000).toString('utf-8')}\n... [truncated]` : buf.toString('utf-8')
    const outHeaders: Record<string, string> = {}
    res.headers.forEach((v, k) => {
      outHeaders[k] = v
    })
    return {
      status: res.status,
      statusText: res.statusText,
      ok: res.ok,
      durationMs,
      sizeBytes: buf.length,
      headers: outHeaders,
      body: text,
      contentType: outHeaders['content-type'] || '',
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new ExplorerError('bad-gateway', `Request failed: ${msg}`, 502)
  } finally {
    clearTimeout(timer)
  }
}

export async function loadSavedApiRequests(): Promise<SavedApiRequest[]> {
  try {
    const raw = await readFile(getSharedDataFilePath('api-collections.json'), 'utf-8')
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as SavedApiRequest[]) : []
  } catch {
    return []
  }
}

export async function saveApiRequests(items: SavedApiRequest[]): Promise<SavedApiRequest[]> {
  const filePath = getSharedDataFilePath('api-collections.json')
  await mkdir(dirname(filePath), { recursive: true })
  const clean = items.slice(0, 100)
  await writeFile(filePath, JSON.stringify(clean, null, 2), 'utf-8')
  return clean
}
