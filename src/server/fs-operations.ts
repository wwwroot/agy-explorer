import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { access, cp, lstat, mkdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { invalidateDirectoryCache } from './fs-tree.ts'
import { assertSingleSegmentName, isPathWithin } from './workspace.ts'
import { ExplorerError } from './wire.ts'

const execFileAsync = promisify(execFile)

function encodePsCommand(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64')
}

const WIN_TRASH_CMD = encodePsCommand(`
$p = $env:AGY_TRASH_TARGET
Add-Type -AssemblyName Microsoft.VisualBasic
if (Test-Path -LiteralPath $p -PathType Container) {
  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, 'OnlyErrorDialogs', 'SendToRecycleBin')
} elseif (Test-Path -LiteralPath $p -PathType Leaf) {
  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin')
} else {
  exit 3
}
`)

const WIN_RESTORE_TRASH_CMD = encodePsCommand(`
$target = [System.IO.Path]::GetFullPath($env:AGY_RESTORE_TARGET).TrimEnd('\\', '/')
$dir = ([System.IO.Path]::GetDirectoryName($target) + '').TrimEnd('\\', '/')
$name = [System.IO.Path]::GetFileName($target)
$stem = [System.IO.Path]::GetFileNameWithoutExtension($target)
$ext = [System.IO.Path]::GetExtension($target)
$sh = New-Object -ComObject Shell.Application
$rb = $sh.NameSpace(10)
$best = $null
$bestTime = [DateTime]::MinValue
foreach ($item in $rb.Items()) {
  $oDir = ($rb.GetDetailsOf($item, 1) + '').TrimEnd('\\', '/')
  if (-not [string]::Equals($oDir, $dir, [System.StringComparison]::OrdinalIgnoreCase)) { continue }
  $oName = $rb.GetDetailsOf($item, 0) + ''
  $iPath = $item.Path + ''
  $iExt = [System.IO.Path]::GetExtension($iPath)
  $match = [string]::Equals($oName, $name, [System.StringComparison]::OrdinalIgnoreCase)
  if (-not $match -and -not [string]::IsNullOrEmpty($ext)) {
    $match = [string]::Equals($oName, $stem, [System.StringComparison]::OrdinalIgnoreCase) -and [string]::Equals($iExt, $ext, [System.StringComparison]::OrdinalIgnoreCase)
  }
  if (-not $match) { continue }
  $t = [DateTime]::MinValue
  try {
    if ([System.IO.File]::Exists($iPath)) { $t = [System.IO.File]::GetCreationTimeUtc($iPath) }
    elseif ([System.IO.Directory]::Exists($iPath)) { $t = [System.IO.Directory]::GetCreationTimeUtc($iPath) }
  } catch {}
  if ($null -eq $best -or $t -ge $bestTime) {
    $best = $item
    $bestTime = $t
  }
}
if ($null -eq $best) { exit 4 }
try { $best.InvokeVerb('undelete') } catch {}
if (-not (Test-Path -LiteralPath $target)) {
  foreach ($v in $best.Verbs()) {
    $vn = ($v.Name + '').Replace('&', '').Trim()
    if ($vn -in @('Restore', 'Undelete', 'Pulihkan')) {
      $v.DoIt()
      break
    }
  }
}
for ($i = 0; $i -lt 15; $i++) {
  if (Test-Path -LiteralPath $target) { exit 0 }
  Start-Sleep -Milliseconds 40
}
exit 5
`)

export async function createNewFile(dirPath: string, name: string): Promise<{ path: string }> {
  assertSingleSegmentName(name)
  const fullPath = join(dirPath, name)
  try {
    await access(fullPath)
    throw new ExplorerError('already-exists', `file "${name}" already exists`, 409)
  } catch (err) {
    if (err instanceof ExplorerError) throw err
  }
  await writeFile(fullPath, '', { flag: 'wx' })
  invalidateDirectoryCache(dirPath)
  return { path: fullPath }
}

export async function createDirectory(dirPath: string, name: string): Promise<{ path: string }> {
  assertSingleSegmentName(name)
  const fullPath = join(dirPath, name)
  try {
    await access(fullPath)
    throw new ExplorerError('already-exists', `directory "${name}" already exists`, 409)
  } catch (err) {
    if (err instanceof ExplorerError) throw err
  }
  await mkdir(fullPath, { recursive: true })
  invalidateDirectoryCache(dirPath)
  return { path: fullPath }
}

export async function renameEntry(targetPath: string, newName: string): Promise<{ oldPath: string; newPath: string }> {
  assertSingleSegmentName(newName)
  const parent = dirname(targetPath)
  const newPath = join(parent, newName)
  if (targetPath === newPath) return { oldPath: targetPath, newPath }

  try {
    await access(newPath)
    throw new ExplorerError('already-exists', `destination "${newName}" already exists`, 409)
  } catch (err) {
    if (err instanceof ExplorerError) throw err
  }

  await rename(targetPath, newPath)
  invalidateDirectoryCache(parent)
  return { oldPath: targetPath, newPath }
}

function splitNameStemAndExt(name: string, isDir: boolean): { stem: string; ext: string } {
  if (isDir) {
    return { stem: name, ext: '' }
  }
  const dot = name.lastIndexOf('.')
  if (dot <= 0) {
    return { stem: name, ext: '' }
  }
  return { stem: name.slice(0, dot), ext: name.slice(dot) }
}

async function resolveUniqueDestPath(
  destDir: string,
  baseName: string,
  isDir: boolean,
  alwaysSuffix: boolean
): Promise<string> {
  if (!alwaysSuffix) {
    const direct = join(destDir, baseName)
    if (!existsSync(direct)) {
      return direct
    }
  }

  const { stem, ext } = splitNameStemAndExt(baseName, isDir)
  const firstCandidate = join(destDir, `${stem} copy${ext}`)
  if (!existsSync(firstCandidate)) {
    return firstCandidate
  }

  for (let i = 2; i <= 999; i++) {
    const candidate = join(destDir, `${stem} copy ${i}${ext}`)
    if (!existsSync(candidate)) {
      return candidate
    }
  }
  return join(destDir, `${stem} copy ${Date.now()}${ext}`)
}

export async function duplicateEntry(targetPath: string): Promise<{ sourcePath: string; destPath: string }> {
  const fullSource = resolve(targetPath)
  const st = await lstat(fullSource)
  const parent = dirname(fullSource)
  const destPath = await resolveUniqueDestPath(parent, basename(fullSource), st.isDirectory(), true)
  await cp(fullSource, destPath, { recursive: true, force: false, errorOnExist: true })
  invalidateDirectoryCache(parent)
  return { sourcePath: fullSource, destPath }
}

export async function copyEntries(
  sources: string[],
  destDir: string
): Promise<{ results: Array<{ sourcePath: string; destPath: string }> }> {
  const fullDestDir = resolve(destDir)
  const destStat = await lstat(fullDestDir)
  if (!destStat.isDirectory()) {
    throw new ExplorerError('bad-request', 'destination must be a directory', 400)
  }

  const results: Array<{ sourcePath: string; destPath: string }> = []
  for (const rawSrc of sources) {
    const fullSrc = resolve(rawSrc)
    const st = await lstat(fullSrc)
    if (st.isDirectory() && isPathWithin(fullDestDir, fullSrc)) {
      throw new ExplorerError('bad-request', `cannot copy "${basename(fullSrc)}" into itself`, 400)
    }
    const destPath = await resolveUniqueDestPath(fullDestDir, basename(fullSrc), st.isDirectory(), false)
    await cp(fullSrc, destPath, { recursive: true, force: false, errorOnExist: true })
    results.push({ sourcePath: fullSrc, destPath })
  }

  invalidateDirectoryCache(fullDestDir)
  return { results }
}

export async function moveEntries(
  sources: string[],
  destDir: string
): Promise<{ results: Array<{ sourcePath: string; destPath: string }> }> {
  const fullDestDir = resolve(destDir)
  const destStat = await lstat(fullDestDir)
  if (!destStat.isDirectory()) {
    throw new ExplorerError('bad-request', 'destination must be a directory', 400)
  }

  const planned: Array<{ fullSrc: string; destPath: string }> = []
  for (const rawSrc of sources) {
    const fullSrc = resolve(rawSrc)
    const st = await lstat(fullSrc)
    if (st.isDirectory() && isPathWithin(fullDestDir, fullSrc)) {
      throw new ExplorerError('bad-request', `cannot move "${basename(fullSrc)}" into itself`, 400)
    }
    if (dirname(fullSrc).toLowerCase() === fullDestDir.toLowerCase()) {
      continue
    }
    const destPath = join(fullDestDir, basename(fullSrc))
    if (existsSync(destPath)) {
      throw new ExplorerError('already-exists', `"${basename(fullSrc)}" already exists in destination`, 409)
    }
    planned.push({ fullSrc, destPath })
  }

  const results: Array<{ sourcePath: string; destPath: string }> = []
  for (const item of planned) {
    try {
      await rename(item.fullSrc, item.destPath)
    } catch (err) {
      if (err && typeof err === 'object' && 'code' in err && err.code === 'EXDEV') {
        await cp(item.fullSrc, item.destPath, { recursive: true, force: false, errorOnExist: true })
        await rm(item.fullSrc, { recursive: true, force: true })
      } else {
        throw err
      }
    }
    invalidateDirectoryCache(dirname(item.fullSrc))
    results.push({ sourcePath: item.fullSrc, destPath: item.destPath })
  }

  invalidateDirectoryCache(fullDestDir)
  return { results }
}

export async function removeEntry(targetPath: string): Promise<{ trashed: boolean }> {
  const parent = dirname(targetPath)
  const fullTarget = resolve(targetPath)
  const st = await lstat(fullTarget)

  if (process.platform === 'win32') {
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', WIN_TRASH_CMD],
      {
        env: { ...process.env, AGY_TRASH_TARGET: fullTarget },
        timeout: 15000,
        windowsHide: true,
      }
    )
    invalidateDirectoryCache(parent)
    return { trashed: true }
  }

  if (st.isDirectory()) {
    await rm(fullTarget, { recursive: true, force: true })
  } else {
    await unlink(fullTarget)
  }
  invalidateDirectoryCache(parent)
  return { trashed: false }
}

export async function restoreEntryFromTrash(targetPath: string): Promise<{ restored: boolean }> {
  if (process.platform !== 'win32') {
    return { restored: false }
  }
  const fullTarget = resolve(targetPath)
  try {
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', WIN_RESTORE_TRASH_CMD],
      {
        env: { ...process.env, AGY_RESTORE_TARGET: fullTarget },
        timeout: 15000,
        windowsHide: true,
      }
    )
    invalidateDirectoryCache(dirname(fullTarget))
    invalidateDirectoryCache(fullTarget)
    return { restored: existsSync(fullTarget) }
  } catch {
    return { restored: false }
  }
}

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
}

export interface FileMediaPreview {
  mime: string
  dataUrl: string
}

export async function readFileText(
  filePath: string,
  maxBytes = 1024 * 1024 * 2
): Promise<{ text: string; size: number; mtimeMs: number; binary: boolean; media?: FileMediaPreview }> {
  const ext = extname(filePath).toLowerCase()
  const imageMime = IMAGE_MIME_BY_EXT[ext]
  const effectiveMaxBytes = imageMime ? Math.max(maxBytes, 1024 * 1024 * 5) : maxBytes

  const info = await lstat(filePath)
  if (info.size > effectiveMaxBytes) {
    throw new ExplorerError('payload-too-large', `file exceeds max preview limit of ${effectiveMaxBytes} bytes`, 413)
  }

  const content = await readFile(filePath)
  if (content.length > effectiveMaxBytes) {
    throw new ExplorerError('payload-too-large', `file exceeds max preview limit of ${effectiveMaxBytes} bytes`, 413)
  }

  const sample = content.subarray(0, Math.min(content.length, 4096))
  const binary = sample.includes(0)
  const media = imageMime
    ? {
        mime: imageMime,
        dataUrl: `data:${imageMime};base64,${content.toString('base64')}`,
      }
    : undefined

  return {
    text: binary ? '' : content.toString('utf-8'),
    size: content.length,
    mtimeMs: info.mtimeMs,
    binary,
    ...(media ? { media } : {}),
  }
}

export async function writeFileText(
  filePath: string,
  content: string,
  options: { expectedMtimeMs?: number; force?: boolean; maxBytes?: number } = {}
): Promise<{ path: string; size: number; mtimeMs: number }> {
  const maxBytes = options.maxBytes ?? 1024 * 1024 * 5
  const byteSize = Buffer.byteLength(content, 'utf-8')
  if (byteSize > maxBytes) {
    throw new ExplorerError('payload-too-large', `file exceeds max write limit of ${maxBytes} bytes`, 413)
  }

  let existingInfo: Awaited<ReturnType<typeof lstat>> | null = null
  try {
    existingInfo = await lstat(filePath)
  } catch {
    existingInfo = null
  }

  if (existingInfo && existingInfo.isDirectory()) {
    throw new ExplorerError('invalid-target', 'cannot write text to a directory', 400)
  }

  if (
    existingInfo &&
    !options.force &&
    typeof options.expectedMtimeMs === 'number' &&
    Number.isFinite(options.expectedMtimeMs) &&
    Math.abs(existingInfo.mtimeMs - options.expectedMtimeMs) > 2
  ) {
    throw new ExplorerError('conflict', 'file changed on disk since it was loaded', 409)
  }

  await writeFile(filePath, content, 'utf-8')
  const updated = await lstat(filePath)
  invalidateDirectoryCache(dirname(filePath))
  return {
    path: filePath,
    size: byteSize,
    mtimeMs: updated.mtimeMs,
  }
}

export async function writeUploadBuffer(
  baseDir: string,
  relativePath: string,
  data: Buffer
): Promise<{ path: string; size: number }> {
  if (!relativePath || relativePath.startsWith('/') || relativePath.startsWith('\\')) {
    throw new ExplorerError('bad-request', 'relativePath must stay within upload target', 400)
  }
  const segments = relativePath.split(/[\\/]/)
  if (segments.some((p) => !p || p === '.' || p === '..')) {
    throw new ExplorerError('bad-request', 'relativePath contains invalid path traversal segments', 400)
  }
  const target = join(baseDir, ...segments)
  const tmp = join(dirname(target), `.${basename(target)}.agy-upload-${randomUUID()}.tmp`)
  await mkdir(dirname(target), { recursive: true })

  try {
    await writeFile(tmp, data, { flag: 'wx' })
    await rename(tmp, target)
    invalidateDirectoryCache(dirname(target))
    return { path: target, size: data.length }
  } catch (err) {
    try {
      await unlink(tmp)
    } catch {}
    throw err
  }
}
