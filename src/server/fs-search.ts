import { open, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { ExplorerError } from './wire.ts'

export interface SearchMatch {
  name: string
  path: string
  relativePath: string
  isDir: boolean
}

export interface SearchResult {
  query: string
  matches: SearchMatch[]
  totalMatches: number
  truncated: boolean
}

export interface ContentSearchMatch {
  name: string
  path: string
  relativePath: string
  line: number
  column: number
  matchLength: number
  lineText: string
}

export interface ContentSearchResult {
  query: string
  matches: ContentSearchMatch[]
  totalMatches: number
  filesSearched: number
  truncated: boolean
}

const IGNORED_SEARCH_DIRS = new Set([
  'node_modules',
  '.agent',
  '.git',
  'dist',
  'target',
  'build',
  '.system_generated',
  '.cache',
  '.dsh',
  '.gemini',
  '.vscode',
  '.idea',
  '__pycache__',
  '.next',
  '.turbo',
  '.venv',
  'coverage',
])

interface GitignoreRule {
  negated: boolean
  dirOnly: boolean
  anchored: boolean
  hasSlash: boolean
  regex: RegExp
}

function globToRegexSource(glob: string): string {
  let out = ''
  let i = 0
  while (i < glob.length) {
    const ch = glob[i]!
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') {
          out += '(?:.*/)?'
          i += 3
          continue
        }
        out += '.*'
        i += 2
        continue
      }
      out += '[^/]*'
      i++
      continue
    }
    if (ch === '?') {
      out += '[^/]'
      i++
      continue
    }
    if ('\\^$.|+()[]{}'.includes(ch)) {
      out += `\\${ch}`
    } else {
      out += ch
    }
    i++
  }
  return out
}

function parseGitignoreLines(content: string): GitignoreRule[] {
  const rules: GitignoreRule[] = []
  for (const rawLine of content.split(/\r?\n/)) {
    let line = rawLine.trim()
    if (!line || line.startsWith('#')) continue

    let negated = false
    if (line.startsWith('!')) {
      negated = true
      line = line.slice(1).trim()
      if (!line) continue
    }

    const dirOnly = line.endsWith('/')
    if (dirOnly) line = line.slice(0, -1)
    const anchored = line.startsWith('/')
    if (anchored) line = line.slice(1)
    if (!line) continue

    const hasSlash = line.includes('/')
    const body = globToRegexSource(line)
    const pattern = anchored || hasSlash ? `^${body}(?:/.*)?$` : `(?:^|/)${body}(?:/.*)?$`
    try {
      rules.push({
        negated,
        dirOnly,
        anchored,
        hasSlash,
        regex: new RegExp(pattern, 'i'),
      })
    } catch {}
  }
  return rules
}

async function loadRootGitignore(rootDir: string): Promise<GitignoreRule[]> {
  try {
    const raw = await readFile(join(rootDir, '.gitignore'), 'utf-8')
    return parseGitignoreLines(raw)
  } catch {
    return []
  }
}

function isIgnoredByRules(relPath: string, isDir: boolean, rules: GitignoreRule[]): boolean {
  if (rules.length === 0) return false
  const norm = relPath.replace(/\\/g, '/').replace(/^\/+/, '')
  let ignored = false
  for (const rule of rules) {
    if (rule.dirOnly && !isDir) continue
    if (rule.regex.test(norm)) {
      ignored = !rule.negated
    }
  }
  return ignored
}

function compileFileGlob(glob?: string): ((name: string, relPath: string) => boolean) | null {
  const raw = glob?.trim().toLowerCase()
  if (!raw) return null
  if (raw.startsWith('*.') && !raw.includes('/') && !raw.slice(2).includes('*')) {
    const ext = raw.slice(1)
    return (name) => name.toLowerCase().endsWith(ext)
  }
  const regex = new RegExp(`^${globToRegexSource(raw)}$`, 'i')
  return (name, relPath) => regex.test(name) || regex.test(relPath)
}

export async function searchDirectory(
  rootDir: string,
  query: string,
  maxResults = 250,
  includeHidden = false,
  respectGitignore = false
): Promise<SearchResult> {
  const cleanQuery = query.trim().toLowerCase()
  if (!cleanQuery) {
    return { query, matches: [], totalMatches: 0, truncated: false }
  }

  const isExtensionFilter = cleanQuery.startsWith('*.') && cleanQuery.length > 2
  const extensionTarget = isExtensionFilter ? cleanQuery.slice(1) : ''
  const ignoreRules = respectGitignore ? await loadRootGitignore(rootDir) : []

  const matches: SearchMatch[] = []
  let truncated = false
  let scannedCount = 0
  const maxScanned = 30000
  const queue: string[] = [rootDir]

  while (queue.length > 0 && matches.length < maxResults && scannedCount < maxScanned) {
    const currentDir = queue.shift()!
    let entries
    try {
      entries = await readdir(currentDir, { withFileTypes: true })
    } catch {
      continue
    }

    for (const ent of entries) {
      scannedCount++
      if (scannedCount >= maxScanned) {
        truncated = true
        break
      }

      if (!includeHidden && ent.name.startsWith('.')) {
        continue
      }

      const isDirectory = ent.isDirectory()
      if (isDirectory && IGNORED_SEARCH_DIRS.has(ent.name)) {
        continue
      }

      const fullPath = join(currentDir, ent.name)
      const relPath = relative(rootDir, fullPath).replace(/\\/g, '/')
      if (respectGitignore && isIgnoredByRules(relPath, isDirectory, ignoreRules)) {
        continue
      }

      const nameLower = ent.name.toLowerCase()
      const relLower = relPath.toLowerCase()

      const isMatch = isExtensionFilter
        ? !isDirectory && nameLower.endsWith(extensionTarget)
        : nameLower.includes(cleanQuery) || relLower.includes(cleanQuery)

      if (isMatch) {
        matches.push({
          name: ent.name,
          path: fullPath,
          relativePath: relPath,
          isDir: isDirectory,
        })
        if (matches.length >= maxResults) {
          truncated = true
          break
        }
      }

      if (isDirectory) {
        queue.push(fullPath)
      }
    }
  }

  return {
    query,
    matches,
    totalMatches: matches.length,
    truncated,
  }
}

const MAX_CONTENT_FILE_BYTES = 512 * 1024
const MAX_LINE_SNIPPET_LEN = 240
const CONTENT_CONCURRENCY = 16

async function isBinaryHeader(filePath: string): Promise<boolean> {
  const fh = await open(filePath, 'r')
  try {
    const buf = Buffer.allocUnsafe(1024)
    const { bytesRead } = await fh.read(buf, 0, 1024, 0)
    return buf.subarray(0, bytesRead).includes(0)
  } finally {
    await fh.close()
  }
}

export interface ContentSearchOptions {
  maxResults?: number
  includeHidden?: boolean
  caseSensitive?: boolean
  respectGitignore?: boolean
  fileGlob?: string
  excludeGlob?: string
  regex?: boolean
  wholeWord?: boolean
}

export interface ReplaceInFilesOptions extends ContentSearchOptions {
  filePaths?: string[]
}

export interface ReplaceInFilesResult {
  filesModified: number
  totalReplacements: number
  modifiedPaths: string[]
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function buildSearchRegExp(
  rawQuery: string,
  options: { caseSensitive?: boolean; regex?: boolean; wholeWord?: boolean },
  global = false
): RegExp {
  const source = options.regex ? rawQuery : escapeRegExp(rawQuery)
  const wrapped = options.wholeWord ? `\\b(?:${source})\\b` : source
  const flags = `${global ? 'g' : ''}${options.caseSensitive ? '' : 'i'}`
  try {
    return new RegExp(wrapped, flags)
  } catch (err) {
    throw new ExplorerError(
      'bad-request',
      `invalid regex: ${err instanceof Error ? err.message : String(err)}`,
      400
    )
  }
}

export async function searchContent(
  rootDir: string,
  query: string,
  options: ContentSearchOptions = {}
): Promise<ContentSearchResult> {
  const rawQuery = query.trim()
  if (!rawQuery) {
    return { query, matches: [], totalMatches: 0, filesSearched: 0, truncated: false }
  }

  const maxResults = options.maxResults ?? 200
  const includeHidden = Boolean(options.includeHidden)
  const caseSensitive = Boolean(options.caseSensitive)
  const respectGitignore = options.respectGitignore !== false
  const fileFilter = compileFileGlob(options.fileGlob)
  const excludeFilter = compileFileGlob(options.excludeGlob)
  const ignoreRules = respectGitignore ? await loadRootGitignore(rootDir) : []
  const useRegexMatcher = Boolean(options.regex || options.wholeWord)
  const lineRegex = useRegexMatcher ? buildSearchRegExp(rawQuery, options, false) : null
  const needle = caseSensitive ? rawQuery : rawQuery.toLowerCase()

  const candidateFiles: Array<{ name: string; path: string; relativePath: string }> = []
  let truncated = false
  let scannedCount = 0
  const maxScanned = 25000
  const queue: string[] = [rootDir]

  while (queue.length > 0 && scannedCount < maxScanned && candidateFiles.length < 6000) {
    const currentDir = queue.shift()!
    let entries
    try {
      entries = await readdir(currentDir, { withFileTypes: true })
    } catch {
      continue
    }

    for (const ent of entries) {
      scannedCount++
      if (scannedCount >= maxScanned) {
        truncated = true
        break
      }

      if (!includeHidden && ent.name.startsWith('.')) {
        continue
      }

      const isDirectory = ent.isDirectory()
      if (isDirectory && IGNORED_SEARCH_DIRS.has(ent.name)) {
        continue
      }

      const fullPath = join(currentDir, ent.name)
      const relPath = relative(rootDir, fullPath).replace(/\\/g, '/')
      if (respectGitignore && isIgnoredByRules(relPath, isDirectory, ignoreRules)) {
        continue
      }
      if (excludeFilter && excludeFilter(ent.name, relPath)) {
        continue
      }

      if (isDirectory) {
        queue.push(fullPath)
      } else if (ent.isFile()) {
        if (fileFilter && !fileFilter(ent.name, relPath)) {
          continue
        }
        candidateFiles.push({ name: ent.name, path: fullPath, relativePath: relPath })
        if (candidateFiles.length >= 6000) {
          truncated = true
          break
        }
      }
    }
  }

  const matches: ContentSearchMatch[] = []
  let filesSearched = 0
  let cursor = 0

  const worker = async () => {
    while (cursor < candidateFiles.length && matches.length < maxResults) {
      const idx = cursor++
      const file = candidateFiles[idx]!
      try {
        const st = await stat(file.path)
        if (st.size === 0 || st.size > MAX_CONTENT_FILE_BYTES) continue
        if (await isBinaryHeader(file.path)) continue
        const text = await readFile(file.path, 'utf-8')
        filesSearched++

        const lines = text.split(/\r?\n/)
        let perFileCount = 0
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i]!
          let colIdx = -1
          let matchLen = rawQuery.length
          if (lineRegex) {
            const m = lineRegex.exec(line)
            if (m && m[0].length > 0) {
              colIdx = m.index
              matchLen = m[0].length
            }
          } else {
            const haystack = caseSensitive ? line : line.toLowerCase()
            colIdx = haystack.indexOf(needle)
          }
          if (colIdx !== -1) {
            const clipped =
              line.length > MAX_LINE_SNIPPET_LEN ? `${line.slice(0, MAX_LINE_SNIPPET_LEN)}...` : line
            matches.push({
              name: file.name,
              path: file.path,
              relativePath: file.relativePath,
              line: i + 1,
              column: colIdx + 1,
              matchLength: matchLen,
              lineText: clipped,
            })
            perFileCount++
            if (matches.length >= maxResults) {
              truncated = true
              return
            }
            if (perFileCount >= 25) break
          }
        }
      } catch {}
    }
  }

  const workerCount = Math.min(CONTENT_CONCURRENCY, Math.max(1, candidateFiles.length))
  await Promise.all(Array.from({ length: workerCount }, () => worker()))

  matches.sort((a, b) => {
    const cmp = a.relativePath.localeCompare(b.relativePath)
    return cmp !== 0 ? cmp : a.line - b.line
  })

  return {
    query,
    matches,
    totalMatches: matches.length,
    filesSearched,
    truncated,
  }
}

export async function replaceInFiles(
  rootDir: string,
  query: string,
  replacement: string,
  options: ReplaceInFilesOptions = {}
): Promise<ReplaceInFilesResult> {
  const rawQuery = query.trim()
  if (!rawQuery) {
    throw new ExplorerError('bad-request', 'search query cannot be empty', 400)
  }

  const globalRegex = buildSearchRegExp(rawQuery, options, true)
  const normRoot = resolve(rootDir)
  const normRootLower = normRoot.toLowerCase()

  let targetPaths: string[]
  if (options.filePaths && options.filePaths.length > 0) {
    targetPaths = []
    for (const p of options.filePaths) {
      const abs = resolve(p)
      const absLower = abs.toLowerCase()
      if (absLower !== normRootLower && !absLower.startsWith(normRootLower + '\\') && !absLower.startsWith(normRootLower + '/')) {
        throw new ExplorerError('forbidden', `path outside workspace root: ${p}`, 403)
      }
      targetPaths.push(abs)
    }
  } else {
    const searchRes = await searchContent(rootDir, rawQuery, { ...options, maxResults: 5000 })
    targetPaths = Array.from(new Set(searchRes.matches.map((m) => m.path)))
  }

  let filesModified = 0
  let totalReplacements = 0
  const modifiedPaths: string[] = []

  for (const filePath of targetPaths) {
    try {
      const st = await stat(filePath)
      if (!st.isFile() || st.size === 0 || st.size > MAX_CONTENT_FILE_BYTES) continue
      if (await isBinaryHeader(filePath)) continue
      const original = await readFile(filePath, 'utf-8')
      let count = 0
      const updated = original.replace(globalRegex, (match, ...args) => {
        if (!match) return match
        count++
        if (!options.regex) return replacement
        const offset = args[args.length - 2] as number
        const fullStr = args[args.length - 1] as string
        const groups = args.slice(0, -2)
        return replacement.replace(/\$([$&`']|\d{1,2})/g, (_, token: string) => {
          if (token === '$') return '$'
          if (token === '&') return match
          if (token === '`') return fullStr.slice(0, offset)
          if (token === "'") return fullStr.slice(offset + match.length)
          const idx = Number.parseInt(token, 10) - 1
          return idx >= 0 && idx < groups.length ? String(groups[idx] ?? '') : `$${token}`
        })
      })
      if (count > 0 && updated !== original) {
        await writeFile(filePath, updated, 'utf-8')
        filesModified++
        totalReplacements += count
        modifiedPaths.push(filePath)
      }
    } catch {}
  }

  return { filesModified, totalReplacements, modifiedPaths }
}
