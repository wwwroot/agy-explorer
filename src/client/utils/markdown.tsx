import React from 'react'
import styles from '../explorer.module.css'

function isSafeHref(raw: string): boolean {
  try {
    const u = new URL(raw)
    return u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'mailto:'
  } catch {
    return false
  }
}

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = []
  const tokenRe = /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|\*[^*\n]+\*|_[^_\n]+_|\[[^\]\n]+\]\([^)\n]+\))/g
  let lastIndex = 0
  let match: RegExpExecArray | null
  let idx = 0

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index))
    }
    const token = match[0]!
    const key = `${keyPrefix}-${idx++}`

    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code key={key} className={styles.mdInlineCode}>
          {token.slice(1, -1)}
        </code>
      )
    } else if ((token.startsWith('**') && token.endsWith('**')) || (token.startsWith('__') && token.endsWith('__'))) {
      nodes.push(<strong key={key}>{renderInline(token.slice(2, -2), key)}</strong>)
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      nodes.push(<del key={key}>{renderInline(token.slice(2, -2), key)}</del>)
    } else if ((token.startsWith('*') && token.endsWith('*')) || (token.startsWith('_') && token.endsWith('_'))) {
      nodes.push(<em key={key}>{renderInline(token.slice(1, -1), key)}</em>)
    } else if (token.startsWith('[')) {
      const closeBracket = token.indexOf('](')
      if (closeBracket > 0) {
        const label = token.slice(1, closeBracket)
        const href = token.slice(closeBracket + 2, -1).trim()
        if (isSafeHref(href)) {
          nodes.push(
            <a key={key} className={styles.mdLink} href={href} target="_blank" rel="noreferrer noopener">
              {label}
            </a>
          )
        } else {
          nodes.push(
            <span key={key} className={styles.mdRefLink} title={href}>
              {label}
            </span>
          )
        }
      } else {
        nodes.push(token)
      }
    } else {
      nodes.push(token)
    }
    lastIndex = match.index + token.length
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex))
  }
  return nodes
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return trimmed.split('|').map((cell) => cell.trim())
}

function isTableSeparator(line: string): boolean {
  const cells = splitTableRow(line)
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c))
}

/**
 * Renders Markdown text into pure React elements without HTML injection.
 */
export function MarkdownPreview({ text }: { text: string }) {
  const lines = text.split(/\r?\n/)
  const blocks: React.ReactNode[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]!
    const trimmed = line.trim()

    if (!trimmed) {
      i++
      continue
    }

    const fenceMatch = trimmed.match(/^```([\w.+-]*)\s*$/)
    if (fenceMatch) {
      const lang = fenceMatch[1] || ''
      const codeLines: string[] = []
      i++
      while (i < lines.length && !lines[i]!.trim().startsWith('```')) {
        codeLines.push(lines[i]!)
        i++
      }
      if (i < lines.length) i++
      blocks.push(
        <div key={`code-${blocks.length}`} className={styles.mdCodeBlock}>
          {lang && <div className={styles.mdCodeLang}>{lang}</div>}
          <pre className={styles.mdPre}>
            <code>{codeLines.join('\n')}</code>
          </pre>
        </div>
      )
      continue
    }

    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/)
    if (headingMatch) {
      const level = headingMatch[1]!.length
      const content = renderInline(headingMatch[2]!, `h-${blocks.length}`)
      const headingClass = level <= 2 ? styles.mdH1 : level === 3 ? styles.mdH3 : styles.mdH4
      blocks.push(
        <div key={`h-${blocks.length}`} className={headingClass} role="heading" aria-level={level}>
          {content}
        </div>
      )
      i++
      continue
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${blocks.length}`} className={styles.mdHr} />)
      i++
      continue
    }

    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = []
      while (i < lines.length && lines[i]!.trim().startsWith('>')) {
        quoteLines.push(lines[i]!.trim().replace(/^>\s?/, ''))
        i++
      }
      blocks.push(
        <blockquote key={`bq-${blocks.length}`} className={styles.mdQuote}>
          {renderInline(quoteLines.join(' '), `bq-${blocks.length}`)}
        </blockquote>
      )
      continue
    }

    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]!)) {
      const headers = splitTableRow(trimmed)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i]!.trim().includes('|') && lines[i]!.trim() !== '') {
        rows.push(splitTableRow(lines[i]!))
        i++
      }
      blocks.push(
        <div key={`tbl-${blocks.length}`} className={styles.mdTableWrap}>
          <table className={styles.mdTable}>
            <thead>
              <tr>
                {headers.map((h, hi) => (
                  <th key={hi}>{renderInline(h, `th-${blocks.length}-${hi}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri}>
                  {headers.map((_, ci) => (
                    <td key={ci}>{renderInline(row[ci] ?? '', `td-${blocks.length}-${ri}-${ci}`)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
      continue
    }

    const ulMatch = trimmed.match(/^[-*+]\s+(.*)$/)
    if (ulMatch) {
      const items: React.ReactNode[] = []
      while (i < lines.length) {
        const m = lines[i]!.trim().match(/^[-*+]\s+(.*)$/)
        if (!m) break
        const itemText = m[1]!
        const taskMatch = itemText.match(/^\[( |x|X)\]\s+(.*)$/)
        if (taskMatch) {
          const checked = taskMatch[1]!.toLowerCase() === 'x'
          items.push(
            <li key={items.length} className={styles.mdTaskItem}>
              <input type="checkbox" checked={checked} readOnly aria-label={taskMatch[2]} />
              <span>{renderInline(taskMatch[2]!, `ul-${blocks.length}-${items.length}`)}</span>
            </li>
          )
        } else {
          items.push(<li key={items.length}>{renderInline(itemText, `ul-${blocks.length}-${items.length}`)}</li>)
        }
        i++
      }
      blocks.push(
        <ul key={`ul-${blocks.length}`} className={styles.mdList}>
          {items}
        </ul>
      )
      continue
    }

    const olMatch = trimmed.match(/^\d+\.\s+(.*)$/)
    if (olMatch) {
      const items: React.ReactNode[] = []
      while (i < lines.length) {
        const m = lines[i]!.trim().match(/^\d+\.\s+(.*)$/)
        if (!m) break
        items.push(<li key={items.length}>{renderInline(m[1]!, `ol-${blocks.length}-${items.length}`)}</li>)
        i++
      }
      blocks.push(
        <ol key={`ol-${blocks.length}`} className={styles.mdList}>
          {items}
        </ol>
      )
      continue
    }

    const paraLines: string[] = []
    while (i < lines.length) {
      const cur = lines[i]!.trim()
      if (
        !cur ||
        cur.startsWith('```') ||
        /^#{1,6}\s+/.test(cur) ||
        cur.startsWith('>') ||
        /^[-*+]\s+/.test(cur) ||
        /^\d+\.\s+/.test(cur) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(cur)
      ) {
        break
      }
      paraLines.push(cur)
      i++
    }
    blocks.push(
      <p key={`p-${blocks.length}`} className={styles.mdParagraph}>
        {renderInline(paraLines.join(' '), `p-${blocks.length}`)}
      </p>
    )
  }

  return <div className={styles.mdRoot}>{blocks}</div>
}
