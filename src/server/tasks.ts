import { spawn, type ChildProcess } from 'node:child_process'
import { access, readdir, readFile } from 'node:fs/promises'
import { basename, join, relative, resolve } from 'node:path'
import { ExplorerError } from './wire.ts'

export type TaskSource = 'npm' | 'pnpm' | 'yarn' | 'bun' | 'make' | 'cargo' | 'python' | 'composer' | 'custom'

export interface WorkspaceTask {
  id: string
  name: string
  command: string
  detail: string
  source: TaskSource
  cwd: string
  projectName: string
  projectRelPath: string
}

export interface WorkspaceFolderOption {
  path: string
  relPath: string
  name: string
  isProject: boolean
}

export type TaskRunStatus = 'running' | 'success' | 'error' | 'stopped'

export interface TaskRunSnapshot {
  id: string
  label: string
  command: string
  cwd: string
  source: TaskSource
  status: TaskRunStatus
  exitCode: number | null
  startedAt: number
  finishedAt: number | null
  output: string
  truncated: boolean
}

interface InternalTaskRun extends TaskRunSnapshot {
  proc: ChildProcess | null
}

const IGNORED_TASK_DIRS = new Set([
  'node_modules',
  '.git',
  '.next',
  '.nuxt',
  'dist',
  'build',
  'out',
  'target',
  '.venv',
  'venv',
  '__pycache__',
  'vendor',
  '.cache',
  'coverage',
])

const MAX_OUTPUT_BYTES = 120_000
const MAX_STORED_RUNS = 16

const activeRuns = new Map<string, InternalTaskRun>()
let runSeq = 0

function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '')
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await access(p)
    return true
  } catch {
    return false
  }
}

async function detectNodePackageManager(dir: string): Promise<'pnpm' | 'yarn' | 'bun' | 'npm'> {
  if (await fileExists(join(dir, 'pnpm-lock.yaml'))) return 'pnpm'
  if (await fileExists(join(dir, 'yarn.lock'))) return 'yarn'
  if ((await fileExists(join(dir, 'bun.lockb'))) || (await fileExists(join(dir, 'bun.lock')))) return 'bun'
  return 'npm'
}

export async function discoverWorkspaceTasks(
  rootDir: string
): Promise<{ tasks: WorkspaceTask[]; folders: WorkspaceFolderOption[] }> {
  const normRoot = resolve(rootDir)
  const tasks: WorkspaceTask[] = []
  const folders: WorkspaceFolderOption[] = []
  const queue: Array<{ dir: string; depth: number }> = [{ dir: normRoot, depth: 0 }]
  let scannedDirs = 0

  while (queue.length > 0 && tasks.length < 300 && scannedDirs < 300) {
    const { dir, depth } = queue.shift()!
    scannedDirs++
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }

    const fileSet = new Set<string>()
    let hasGitDir = false
    for (const ent of entries) {
      if (ent.isFile()) {
        fileSet.add(ent.name)
      } else if (ent.isDirectory()) {
        if (ent.name === '.git') {
          hasGitDir = true
        } else if (depth < 3 && !ent.name.startsWith('.') && !IGNORED_TASK_DIRS.has(ent.name)) {
          queue.push({ dir: join(dir, ent.name), depth: depth + 1 })
        }
      }
    }

    const rel = relative(normRoot, dir).replace(/\\/g, '/') || '.'
    const projectName = rel === '.' ? basename(normRoot) : basename(dir)
    const isProject =
      hasGitDir ||
      fileSet.has('package.json') ||
      fileSet.has('Makefile') ||
      fileSet.has('makefile') ||
      fileSet.has('Cargo.toml') ||
      fileSet.has('pyproject.toml') ||
      fileSet.has('composer.json')

    if (depth <= 2 || isProject) {
      folders.push({ path: dir, relPath: rel, name: projectName, isProject })
    }

    if (fileSet.has('package.json')) {
      try {
        const raw = await readFile(join(dir, 'package.json'), 'utf-8')
        const pkg = JSON.parse(raw) as { name?: string; scripts?: Record<string, string> }
        if (pkg.scripts && typeof pkg.scripts === 'object') {
          const pm = await detectNodePackageManager(dir)
          const labelName = typeof pkg.name === 'string' && pkg.name.trim() ? pkg.name.trim() : projectName
          for (const [name, scriptCmd] of Object.entries(pkg.scripts)) {
            if (!name || typeof scriptCmd !== 'string') continue
            const command = pm === 'yarn' ? `yarn ${name}` : `${pm} run ${name}`
            tasks.push({
              id: `${rel}:pkg:${name}`,
              name,
              command,
              detail: scriptCmd,
              source: pm,
              cwd: dir,
              projectName: labelName,
              projectRelPath: rel,
            })
          }
        }
      } catch {}
    }

    const makefileName = fileSet.has('Makefile') ? 'Makefile' : fileSet.has('makefile') ? 'makefile' : null
    if (makefileName) {
      try {
        const raw = await readFile(join(dir, makefileName), 'utf-8')
        const seen = new Set<string>()
        for (const line of raw.split(/\r?\n/)) {
          const m = /^([a-zA-Z0-9][a-zA-Z0-9._-]*)\s*:(?!=)/.exec(line)
          if (!m) continue
          const target = m[1]!
          if (target.startsWith('.') || seen.has(target)) continue
          seen.add(target)
          tasks.push({
            id: `${rel}:make:${target}`,
            name: target,
            command: `make ${target}`,
            detail: `Makefile target: ${target}`,
            source: 'make',
            cwd: dir,
            projectName,
            projectRelPath: rel,
          })
        }
      } catch {}
    }

    if (fileSet.has('Cargo.toml')) {
      for (const [name, command] of [
        ['build', 'cargo build'],
        ['check', 'cargo check'],
        ['test', 'cargo test'],
        ['run', 'cargo run'],
      ] as const) {
        tasks.push({
          id: `${rel}:cargo:${name}`,
          name,
          command,
          detail: command,
          source: 'cargo',
          cwd: dir,
          projectName,
          projectRelPath: rel,
        })
      }
    }

    if (fileSet.has('pyproject.toml')) {
      try {
        const raw = await readFile(join(dir, 'pyproject.toml'), 'utf-8')
        if (/\[tool\.pytest/.test(raw) || /\bpytest\b/.test(raw)) {
          tasks.push({
            id: `${rel}:py:pytest`,
            name: 'pytest',
            command: 'pytest',
            detail: 'Run Python test suite',
            source: 'python',
            cwd: dir,
            projectName,
            projectRelPath: rel,
          })
        }
      } catch {}
    }

    if (fileSet.has('composer.json')) {
      try {
        const raw = await readFile(join(dir, 'composer.json'), 'utf-8')
        const comp = JSON.parse(raw) as { scripts?: Record<string, unknown> }
        if (comp.scripts && typeof comp.scripts === 'object') {
          for (const name of Object.keys(comp.scripts)) {
            if (!name || name.startsWith('pre-') || name.startsWith('post-')) continue
            tasks.push({
              id: `${rel}:composer:${name}`,
              name,
              command: `composer run-script ${name}`,
              detail: `composer script: ${name}`,
              source: 'composer',
              cwd: dir,
              projectName,
              projectRelPath: rel,
            })
          }
        }
      } catch {}
    }
  }

  folders.sort((a, b) => {
    if (a.relPath === '.') return -1
    if (b.relPath === '.') return 1
    if (a.isProject !== b.isProject) return a.isProject ? -1 : 1
    return a.relPath.localeCompare(b.relPath)
  })

  return { tasks, folders }
}

function toSnapshot(run: InternalTaskRun): TaskRunSnapshot {
  return {
    id: run.id,
    label: run.label,
    command: run.command,
    cwd: run.cwd,
    source: run.source,
    status: run.status,
    exitCode: run.exitCode,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    output: run.output,
    truncated: run.truncated,
  }
}

function pruneOldRuns(): void {
  if (activeRuns.size <= MAX_STORED_RUNS) return
  const finished = Array.from(activeRuns.values())
    .filter((r) => r.status !== 'running')
    .sort((a, b) => a.startedAt - b.startedAt)
  while (activeRuns.size > MAX_STORED_RUNS && finished.length > 0) {
    const oldest = finished.shift()!
    activeRuns.delete(oldest.id)
  }
}

function appendOutput(run: InternalTaskRun, chunk: Buffer | string): void {
  const clean = stripAnsi(typeof chunk === 'string' ? chunk : chunk.toString('utf-8'))
  if (!clean) return
  run.output += clean
  if (run.output.length > MAX_OUTPUT_BYTES) {
    run.output = run.output.slice(run.output.length - MAX_OUTPUT_BYTES)
    run.truncated = true
  }
}

export function startTaskRun(options: {
  cwd: string
  command: string
  label?: string
  source?: TaskSource
}): TaskRunSnapshot {
  const command = options.command.trim()
  if (!command) {
    throw new ExplorerError('bad-request', 'task command is required', 400)
  }
  const cwd = resolve(options.cwd)
  const id = `task_${Date.now().toString(36)}_${++runSeq}`
  const isWin = process.platform === 'win32'

  const child = spawn(command, {
    cwd,
    shell: true,
    detached: !isWin,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
  })

  const run: InternalTaskRun = {
    id,
    label: (options.label || command).trim(),
    command,
    cwd,
    source: options.source || 'custom',
    status: 'running',
    exitCode: null,
    startedAt: Date.now(),
    finishedAt: null,
    output: '',
    truncated: false,
    proc: child,
  }

  activeRuns.set(id, run)
  pruneOldRuns()

  child.stdout?.on('data', (chunk: Buffer) => appendOutput(run, chunk))
  child.stderr?.on('data', (chunk: Buffer) => appendOutput(run, chunk))
  child.on('error', (err) => {
    appendOutput(run, `\n[spawn error] ${err.message}\n`)
    if (run.status === 'running') {
      run.status = 'error'
      run.exitCode = -1
      run.finishedAt = Date.now()
      run.proc = null
    }
  })
  child.on('close', (code) => {
    if (run.status === 'running') {
      run.status = code === 0 ? 'success' : 'error'
    }
    run.exitCode = code
    run.finishedAt = Date.now()
    run.proc = null
  })

  return toSnapshot(run)
}

function killProcessTree(proc: ChildProcess): void {
  const pid = proc.pid
  if (!pid) return
  if (process.platform === 'win32') {
    const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    })
    killer.unref()
  } else {
    try {
      process.kill(-pid, 'SIGTERM')
    } catch {
      try {
        proc.kill('SIGTERM')
      } catch {}
    }
  }
}

export function stopTaskRun(runId: string): TaskRunSnapshot {
  const run = activeRuns.get(runId)
  if (!run) {
    throw new ExplorerError('not-found', `task run not found: ${runId}`, 404)
  }
  if (run.status === 'running' && run.proc) {
    run.status = 'stopped'
    run.finishedAt = Date.now()
    killProcessTree(run.proc)
    run.proc = null
  }
  return toSnapshot(run)
}

export function getTaskRun(runId: string): TaskRunSnapshot {
  const run = activeRuns.get(runId)
  if (!run) {
    throw new ExplorerError('not-found', `task run not found: ${runId}`, 404)
  }
  return toSnapshot(run)
}

export function listTaskRuns(): TaskRunSnapshot[] {
  return Array.from(activeRuns.values())
    .sort((a, b) => b.startedAt - a.startedAt)
    .map(toSnapshot)
}

export function clearFinishedTaskRuns(): number {
  let cleared = 0
  for (const [id, run] of activeRuns.entries()) {
    if (run.status !== 'running') {
      activeRuns.delete(id)
      cleared++
    }
  }
  return cleared
}

export function killAllRunningTasks(): void {
  for (const run of activeRuns.values()) {
    if (run.status === 'running' && run.proc) {
      killProcessTree(run.proc)
      run.proc = null
      run.status = 'stopped'
      run.finishedAt = Date.now()
    }
  }
}
