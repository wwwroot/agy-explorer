import { resolve } from 'node:path'
import { loadSavedApiRequests, saveApiRequests, type SavedApiRequest } from './api-client.ts'
import { loadWorkspaceNotes, saveWorkspaceNotes, type PromptSnippet } from './workspace-tools.ts'

function readStdin(): Promise<string> {
  return new Promise((res, rej) => {
    let data = ''
    process.stdin.setEncoding('utf-8')
    process.stdin.on('data', (chunk) => {
      data += chunk
    })
    process.stdin.on('end', () => res(data))
    process.stdin.on('error', rej)
  })
}

function parseFlags(argv: string[]): { flags: Record<string, string[]>; stdin: boolean } {
  const flags: Record<string, string[]> = {}
  let stdin = false
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!
    if (token === '--stdin') {
      stdin = true
      continue
    }
    if (token.startsWith('--')) {
      const key = token.slice(2)
      const val = argv[i + 1] ?? ''
      if (i + 1 < argv.length) i++
      if (!flags[key]) flags[key] = []
      flags[key]!.push(val)
    }
  }
  return { flags, stdin }
}

function firstFlag(flags: Record<string, string[]>, key: string): string {
  return flags[key]?.[0] ?? ''
}

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2)
  const { flags, stdin } = parseFlags(rest)
  const payload = stdin ? (JSON.parse((await readStdin()).trim() || '{}') as Record<string, unknown>) : {}

  if (cmd === 'add-api') {
    const method = String(payload.method || firstFlag(flags, 'method') || 'GET').toUpperCase()
    const url = String(payload.url || firstFlag(flags, 'url') || '').trim()
    if (!url) throw new Error('url is required')
    const name =
      String(payload.name || firstFlag(flags, 'name') || '').trim() ||
      `${method} ${url.replace(/^https?:\/\//i, '').slice(0, 36)}`
    const body = String(payload.body ?? firstFlag(flags, 'body') ?? '')

    let headers: Array<{ key: string; value: string; enabled: boolean }> = []
    if (Array.isArray(payload.headers)) {
      headers = payload.headers
        .filter((h): h is Record<string, unknown> => Boolean(h && typeof h === 'object'))
        .map((h) => ({
          key: String(h.key || '').trim(),
          value: String(h.value ?? ''),
          enabled: h.enabled !== false,
        }))
        .filter((h) => h.key.length > 0)
    } else if (flags.header) {
      for (const raw of flags.header) {
        const idx = raw.indexOf(':')
        if (idx > 0) {
          headers.push({
            key: raw.slice(0, idx).trim(),
            value: raw.slice(idx + 1).trim(),
            enabled: true,
          })
        }
      }
    }

    const existing = await loadSavedApiRequests()
    const entry: SavedApiRequest = {
      id: `req_${Date.now().toString(36)}`,
      name,
      method,
      url,
      headers,
      body,
      updatedAt: Date.now(),
    }
    const next = [entry, ...existing.filter((x) => !(x.name === name && x.url === url && x.method === method))]
    await saveApiRequests(next)
    console.log(JSON.stringify({ ok: true, saved: entry }))
    return
  }

  if (cmd === 'list-api') {
    const items = await loadSavedApiRequests()
    console.log(JSON.stringify({ ok: true, items }))
    return
  }

  if (cmd === 'add-note') {
    const workspace = resolve(String(payload.workspace || firstFlag(flags, 'workspace') || process.cwd()))
    const text = String(payload.text ?? firstFlag(flags, 'text') ?? '').trim()
    const mode = String(payload.mode || firstFlag(flags, 'mode') || 'append').toLowerCase()
    if (!text) throw new Error('text is required')
    const current = await loadWorkspaceNotes(workspace)
    const nextNote =
      mode === 'replace' || !current.note.trim() ? text : `${current.note.trimEnd()}\n\n${text}`
    const saved = await saveWorkspaceNotes(workspace, { note: nextNote })
    console.log(JSON.stringify({ ok: true, workspace, note: saved.note }))
    return
  }

  if (cmd === 'get-note') {
    const workspace = resolve(String(payload.workspace || firstFlag(flags, 'workspace') || process.cwd()))
    const data = await loadWorkspaceNotes(workspace)
    console.log(JSON.stringify({ ok: true, workspace, ...data }))
    return
  }

  if (cmd === 'add-prompt') {
    const workspace = resolve(String(payload.workspace || firstFlag(flags, 'workspace') || process.cwd()))
    const title = String(payload.title || firstFlag(flags, 'title') || '').trim()
    const body = String(payload.body || firstFlag(flags, 'body') || '').trim()
    if (!title || !body) throw new Error('title and body are required')
    const current = await loadWorkspaceNotes(workspace)
    const snippet: PromptSnippet = {
      id: `snip_${Date.now().toString(36)}`,
      title,
      body,
    }
    const next = [snippet, ...current.snippets.filter((s) => s.title !== title)]
    await saveWorkspaceNotes(workspace, { snippets: next })
    console.log(JSON.stringify({ ok: true, saved: snippet }))
    return
  }

  throw new Error('Usage: cli.mjs <add-api|list-api|add-note|get-note|add-prompt> [flags | --stdin]')
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }))
  process.exit(1)
})
