import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface NativeDragResult {
  ok: boolean
  outcome?: 'dropped' | 'canceled' | 'error'
  reason?: string
  effect?: number
  hresult?: number
  attached?: boolean
  count?: number
}

export interface NativeDragManagerOptions {
  helperPath?: string | null
  platform?: NodeJS.Platform
}

const HERE = dirname(fileURLToPath(import.meta.url))

export function resolveDefaultHelperPath(): string | null {
  const candidates = [
    join(HERE, 'agy-explorer-helper.exe'),
    resolve(HERE, '..', '..', 'sidecars', 'explorer', 'dist', 'agy-explorer-helper.exe'),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate
    }
  }
  return null
}

interface PendingDrag {
  id: number
  resolve: (result: NativeDragResult) => void
  timer: NodeJS.Timeout
}

export class NativeDragManager {
  private readonly platform: NodeJS.Platform
  private readonly explicitHelperPath: string | null | undefined
  private child: ChildProcess | null = null
  private stdoutBuf = ''
  private nextId = 1
  private ready = false
  private readyPromise: Promise<boolean> | null = null
  private resolveReady: ((ok: boolean) => void) | null = null
  private pending = new Map<number, PendingDrag>()
  private activeDragId: number | null = null
  private disposed = false

  constructor(options: NativeDragManagerOptions = {}) {
    this.platform = options.platform ?? process.platform
    this.explicitHelperPath = options.helperPath
  }

  getHelperPath(): string | null {
    if (this.platform !== 'win32') return null
    if (this.explicitHelperPath !== undefined) {
      return this.explicitHelperPath && existsSync(this.explicitHelperPath) ? this.explicitHelperPath : null
    }
    return resolveDefaultHelperPath()
  }

  isAvailable(): boolean {
    return this.getHelperPath() !== null
  }

  async warmup(): Promise<boolean> {
    if (this.disposed) return false
    const helperPath = this.getHelperPath()
    if (!helperPath) return false
    if (this.child && !this.child.killed && this.child.exitCode === null) {
      if (this.ready) return true
      if (this.readyPromise) return this.readyPromise
    }
    return this.ensureStarted(helperPath)
  }

  private ensureStarted(helperPath: string): Promise<boolean> {
    if (this.ready && this.child && this.child.exitCode === null) {
      return Promise.resolve(true)
    }
    if (this.readyPromise && this.child && this.child.exitCode === null) {
      return this.readyPromise
    }

    this.ready = false
    this.stdoutBuf = ''
    this.readyPromise = new Promise<boolean>((resolvePromise) => {
      let settled = false
      const finishReady = (ok: boolean) => {
        if (settled) return
        settled = true
        clearTimeout(startupTimer)
        this.resolveReady = null
        resolvePromise(ok)
      }
      this.resolveReady = finishReady

      const startupTimer = setTimeout(() => finishReady(false), 3000)
      startupTimer.unref()

      let proc: ChildProcess
      try {
        proc = spawn(helperPath, [], {
          stdio: ['pipe', 'pipe', 'ignore'],
          windowsHide: true,
        })
      } catch {
        finishReady(false)
        return
      }

      this.child = proc
      proc.stdin?.on('error', () => {})

      proc.stdout?.setEncoding('utf-8')
      proc.stdout?.on('data', (chunk: string) => {
        this.stdoutBuf += chunk
        let nl = this.stdoutBuf.indexOf('\n')
        while (nl !== -1) {
          const line = this.stdoutBuf.slice(0, nl).trim()
          this.stdoutBuf = this.stdoutBuf.slice(nl + 1)
          if (line) this.handleLine(line)
          nl = this.stdoutBuf.indexOf('\n')
        }
      })

      proc.once('error', () => {
        finishReady(false)
        this.cleanupChild(proc, 'helper-spawn-error')
      })

      proc.once('exit', () => {
        finishReady(false)
        this.cleanupChild(proc, 'helper-exited')
      })
    })

    return this.readyPromise
  }

  private handleLine(line: string): void {
    let msg: Record<string, unknown>
    try {
      msg = JSON.parse(line) as Record<string, unknown>
    } catch {
      return
    }
    const type = typeof msg.type === 'string' ? msg.type : ''
    if (type === 'ready') {
      this.ready = true
      this.resolveReady?.(true)
      return
    }
    if (type === 'fatal') {
      this.ready = false
      this.resolveReady?.(false)
      return
    }
    if (type === 'drag-result') {
      const id = typeof msg.id === 'number' ? msg.id : -1
      const pending = this.pending.get(id)
      if (!pending) return
      this.pending.delete(id)
      if (this.activeDragId === id) {
        this.activeDragId = null
      }
      clearTimeout(pending.timer)
      pending.resolve({
        ok: Boolean(msg.ok),
        outcome:
          msg.outcome === 'dropped' || msg.outcome === 'canceled' || msg.outcome === 'error'
            ? msg.outcome
            : undefined,
        reason: typeof msg.reason === 'string' ? msg.reason : undefined,
        effect: typeof msg.effect === 'number' ? msg.effect : undefined,
        hresult: typeof msg.hresult === 'number' ? msg.hresult : undefined,
        attached: typeof msg.attached === 'boolean' ? msg.attached : undefined,
        count: typeof msg.count === 'number' ? msg.count : undefined,
      })
    }
  }

  private cleanupChild(proc: ChildProcess, reason: string): void {
    if (this.child === proc) {
      this.child = null
      this.ready = false
      this.readyPromise = null
      this.activeDragId = null
    }
    for (const [id, item] of this.pending) {
      this.pending.delete(id)
      clearTimeout(item.timer)
      item.resolve({ ok: false, outcome: 'error', reason })
    }
  }

  private writeCommand(payload: Record<string, unknown>): boolean {
    const proc = this.child
    if (!proc || !proc.stdin || proc.stdin.destroyed || proc.exitCode !== null) {
      return false
    }
    try {
      proc.stdin.write(`${JSON.stringify(payload)}\n`)
      return true
    } catch {
      return false
    }
  }

  async startDrag(paths: string[], label?: string, signal?: AbortSignal): Promise<NativeDragResult> {
    if (this.disposed) {
      return { ok: false, reason: 'disposed' }
    }
    if (signal?.aborted) {
      return { ok: true, outcome: 'canceled', effect: 0, reason: 'aborted' }
    }
    const helperPath = this.getHelperPath()
    if (!helperPath) {
      return { ok: false, reason: 'unavailable' }
    }

    const ready = await this.ensureStarted(helperPath)
    if (!ready || !this.child) {
      return { ok: false, reason: 'helper-not-ready' }
    }
    if (signal?.aborted) {
      return { ok: true, outcome: 'canceled', effect: 0, reason: 'aborted' }
    }

    // Cancel stale drag cleanly before starting a new one.
    if (this.activeDragId !== null) {
      this.cancelActiveDrag()
      await new Promise((r) => setTimeout(r, 40))
    }

    const id = this.nextId++
    return new Promise<NativeDragResult>((resolvePromise) => {
      const onAbort = () => {
        if (this.activeDragId === id) {
          this.writeCommand({ type: 'cancel' })
        }
      }
      signal?.addEventListener('abort', onAbort, { once: true })

      const timer = setTimeout(() => {
        if (this.activeDragId === id) {
          this.writeCommand({ type: 'cancel' })
          this.activeDragId = null
        }
        this.pending.delete(id)
        signal?.removeEventListener('abort', onAbort)
        resolvePromise({ ok: false, outcome: 'error', reason: 'drag-timeout' })
      }, 120_000)
      timer.unref()

      this.pending.set(id, {
        id,
        timer,
        resolve: (res) => {
          signal?.removeEventListener('abort', onAbort)
          resolvePromise(res)
        },
      })
      this.activeDragId = id

      const sent = this.writeCommand({
        type: 'drag',
        id,
        paths,
        ...(label ? { label } : {}),
      })
      if (!sent) {
        this.pending.delete(id)
        if (this.activeDragId === id) this.activeDragId = null
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        resolvePromise({ ok: false, outcome: 'error', reason: 'write-failed' })
      }
    })
  }

  cancelActiveDrag(): void {
    if (this.activeDragId !== null) {
      this.writeCommand({ type: 'cancel' })
    }
  }

  shutdown(): void {
    this.disposed = true
    const proc = this.child
    if (proc) {
      this.writeCommand({ type: 'quit' })
      try {
        proc.stdin?.end()
      } catch {}
      setTimeout(() => {
        try {
          if (proc.exitCode === null) proc.kill()
        } catch {}
      }, 250).unref()
    }
    if (proc) {
      this.cleanupChild(proc, 'shutdown')
    }
  }
}

export const nativeDrag = new NativeDragManager()
