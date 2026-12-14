export type LineChangeKind = 'added' | 'modified' | 'deleted'

export interface LineDiffHunk {
  kind: LineChangeKind
  startLine: number
  endLine: number
  oldLines: string[]
  newLines: string[]
  newStartIdx: number
  newCount: number
}

function splitLines(text: string): string[] {
  if (!text) return []
  const normalized = text.replace(/\r\n/g, '\n')
  const lines = normalized.split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop()
  }
  return lines
}

export function computeLineDiffHunks(
  headText: string | null,
  currentText: string,
  options: { isRepo: boolean; isTracked: boolean }
): LineDiffHunk[] {
  if (!options.isRepo) return []

  const newLines = splitLines(currentText)
  if (!options.isTracked || headText === null) {
    if (newLines.length === 0) return []
    return [
      {
        kind: 'added',
        startLine: 1,
        endLine: newLines.length,
        oldLines: [],
        newLines,
        newStartIdx: 0,
        newCount: newLines.length,
      },
    ]
  }

  const oldLines = splitLines(headText)

  let prefix = 0
  const minLen = Math.min(oldLines.length, newLines.length)
  while (prefix < minLen && oldLines[prefix] === newLines[prefix]) {
    prefix++
  }

  let oldEnd = oldLines.length
  let newEnd = newLines.length
  while (oldEnd > prefix && newEnd > prefix && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
    oldEnd--
    newEnd--
  }

  const a = oldLines.slice(prefix, oldEnd)
  const b = newLines.slice(prefix, newEnd)
  const n = a.length
  const m = b.length

  if (n === 0 && m === 0) return []
  if (n === 0) {
    return [
      {
        kind: 'added',
        startLine: prefix + 1,
        endLine: prefix + m,
        oldLines: [],
        newLines: b,
        newStartIdx: prefix,
        newCount: m,
      },
    ]
  }
  if (m === 0) {
    const anchor = Math.max(1, Math.min(prefix, newLines.length))
    return [
      {
        kind: 'deleted',
        startLine: anchor,
        endLine: anchor,
        oldLines: a,
        newLines: [],
        newStartIdx: prefix,
        newCount: 0,
      },
    ]
  }

  const maxD = Math.min(n + m, 4000)
  if (n + m > 16000) {
    return [
      {
        kind: 'modified',
        startLine: prefix + 1,
        endLine: prefix + m,
        oldLines: a,
        newLines: b,
        newStartIdx: prefix,
        newCount: m,
      },
    ]
  }

  const offset = maxD
  const v = new Int32Array(2 * maxD + 1)
  const trace: Int32Array[] = []
  let foundD = -1

  outer: for (let d = 0; d <= maxD; d++) {
    trace.push(v.slice())
    for (let k = -d; k <= d; k += 2) {
      let x: number
      if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) {
        x = v[offset + k + 1]
      } else {
        x = v[offset + k - 1] + 1
      }
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) {
        x++
        y++
      }
      v[offset + k] = x
      if (x >= n && y >= m) {
        foundD = d
        break outer
      }
    }
  }

  if (foundD < 0) {
    return [
      {
        kind: 'modified',
        startLine: prefix + 1,
        endLine: prefix + m,
        oldLines: a,
        newLines: b,
        newStartIdx: prefix,
        newCount: m,
      },
    ]
  }

  const ops: Array<'eq' | 'del' | 'ins'> = []
  let x = n
  let y = m
  for (let d = foundD; d > 0; d--) {
    const prev = trace[d]
    const k = x - y
    let prevK: number
    if (k === -d || (k !== d && prev[offset + k - 1] < prev[offset + k + 1])) {
      prevK = k + 1
    } else {
      prevK = k - 1
    }
    const prevX = prev[offset + prevK]
    const prevY = prevX - prevK
    while (x > prevX && y > prevY) {
      ops.push('eq')
      x--
      y--
    }
    if (x === prevX) {
      ops.push('ins')
      y--
    } else {
      ops.push('del')
      x--
    }
  }
  while (x > 0 && y > 0) {
    ops.push('eq')
    x--
    y--
  }
  ops.reverse()

  const hunks: LineDiffHunk[] = []
  let oldIdx = prefix
  let newIdx = prefix
  let i = 0
  while (i < ops.length) {
    if (ops[i] === 'eq') {
      oldIdx++
      newIdx++
      i++
      continue
    }
    const startOld = oldIdx
    const startNew = newIdx
    let delCount = 0
    let insCount = 0
    while (i < ops.length && ops[i] !== 'eq') {
      if (ops[i] === 'del') {
        delCount++
        oldIdx++
      } else {
        insCount++
        newIdx++
      }
      i++
    }
    const hunkOld = oldLines.slice(startOld, startOld + delCount)
    const hunkNew = newLines.slice(startNew, startNew + insCount)

    if (delCount > 0 && insCount > 0) {
      hunks.push({
        kind: 'modified',
        startLine: startNew + 1,
        endLine: startNew + insCount,
        oldLines: hunkOld,
        newLines: hunkNew,
        newStartIdx: startNew,
        newCount: insCount,
      })
    } else if (insCount > 0) {
      hunks.push({
        kind: 'added',
        startLine: startNew + 1,
        endLine: startNew + insCount,
        oldLines: [],
        newLines: hunkNew,
        newStartIdx: startNew,
        newCount: insCount,
      })
    } else {
      const anchor = Math.max(1, Math.min(startNew, newLines.length))
      hunks.push({
        kind: 'deleted',
        startLine: anchor,
        endLine: anchor,
        oldLines: hunkOld,
        newLines: [],
        newStartIdx: startNew,
        newCount: 0,
      })
    }
  }

  return hunks
}

export function buildLineChangeMap(hunks: LineDiffHunk[]): Map<number, LineDiffHunk> {
  const map = new Map<number, LineDiffHunk>()
  for (const hunk of hunks) {
    if (hunk.kind === 'deleted') {
      if (!map.has(hunk.startLine)) {
        map.set(hunk.startLine, hunk)
      }
      continue
    }
    for (let ln = hunk.startLine; ln <= hunk.endLine; ln++) {
      map.set(ln, hunk)
    }
  }
  return map
}
