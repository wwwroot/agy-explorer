import styles from '../explorer.module.css'

interface IconBadgeSpec {
  label: string
  color: string
}

const EXACT_NAME_ICONS: Record<string, IconBadgeSpec> = {
  'package.json': { label: 'npm', color: '#cb3837' },
  'package-lock.json': { label: 'npm', color: '#a53a39' },
  'pnpm-lock.yaml': { label: 'pnpm', color: '#f69220' },
  'yarn.lock': { label: 'yarn', color: '#2c8ebb' },
  'tsconfig.json': { label: 'TS', color: '#3178c6' },
  'vite.config.ts': { label: 'vite', color: '#bd34fe' },
  'vite.config.js': { label: 'vite', color: '#bd34fe' },
  dockerfile: { label: 'dkr', color: '#2496ed' },
  'docker-compose.yml': { label: 'dkr', color: '#2496ed' },
  'docker-compose.yaml': { label: 'dkr', color: '#2496ed' },
  '.gitignore': { label: 'git', color: '#f05032' },
  '.gitattributes': { label: 'git', color: '#f05032' },
  '.env': { label: 'env', color: '#ecd53f' },
  '.env.local': { label: 'env', color: '#ecd53f' },
  '.env.production': { label: 'env', color: '#ecd53f' },
  'readme.md': { label: 'MD', color: '#42a5f5' },
  license: { label: 'LIC', color: '#eab308' },
  'license.md': { label: 'LIC', color: '#eab308' },
  makefile: { label: 'MK', color: '#9ca3af' },
  'cargo.toml': { label: 'RS', color: '#dea584' },
  'go.mod': { label: 'GO', color: '#00add8' },
  'requirements.txt': { label: 'PY', color: '#3776ab' },
  'pyproject.toml': { label: 'PY', color: '#3776ab' },
  'plugin.json': { label: 'AGY', color: '#38bdf8' },
  'sidecar.json': { label: 'AGY', color: '#38bdf8' },
}

const EXT_ICONS: Record<string, IconBadgeSpec> = {
  ts: { label: 'TS', color: '#3178c6' },
  mts: { label: 'TS', color: '#3178c6' },
  cts: { label: 'TS', color: '#3178c6' },
  tsx: { label: 'TX', color: '#06b6d4' },
  js: { label: 'JS', color: '#f7df1e' },
  mjs: { label: 'JS', color: '#f7df1e' },
  cjs: { label: 'JS', color: '#f7df1e' },
  jsx: { label: 'JX', color: '#61dafb' },
  json: { label: '{}', color: '#eab308' },
  jsonc: { label: '{}', color: '#eab308' },
  jsonl: { label: '{}', color: '#ca8a04' },
  md: { label: 'M↓', color: '#42a5f5' },
  mdx: { label: 'MX', color: '#f59e0b' },
  css: { label: '#', color: '#38bdf8' },
  scss: { label: 'S#', color: '#cf649a' },
  less: { label: 'L#', color: '#4f76a8' },
  html: { label: '<>', color: '#e34f26' },
  htm: { label: '<>', color: '#e34f26' },
  svg: { label: 'VG', color: '#ffb13b' },
  png: { label: 'IM', color: '#a855f7' },
  jpg: { label: 'IM', color: '#a855f7' },
  jpeg: { label: 'IM', color: '#a855f7' },
  webp: { label: 'IM', color: '#a855f7' },
  gif: { label: 'IM', color: '#a855f7' },
  ico: { label: 'IM', color: '#a855f7' },
  py: { label: 'PY', color: '#3776ab' },
  rs: { label: 'RS', color: '#dea584' },
  go: { label: 'GO', color: '#00add8' },
  java: { label: 'JV', color: '#ed8b00' },
  kt: { label: 'KT', color: '#7f52ff' },
  c: { label: 'C', color: '#6b9be8' },
  cpp: { label: 'C+', color: '#659ad2' },
  h: { label: 'H', color: '#a78bfa' },
  hpp: { label: 'H+', color: '#a78bfa' },
  cs: { label: 'C#', color: '#68217a' },
  php: { label: 'PH', color: '#8892be' },
  rb: { label: 'RB', color: '#cc342d' },
  sh: { label: 'SH', color: '#4eaa25' },
  bash: { label: 'SH', color: '#4eaa25' },
  ps1: { label: 'PS', color: '#3b82f6' },
  bat: { label: 'BT', color: '#64748b' },
  cmd: { label: 'CM', color: '#64748b' },
  yml: { label: 'YM', color: '#cb171e' },
  yaml: { label: 'YM', color: '#cb171e' },
  toml: { label: 'TM', color: '#9c4221' },
  xml: { label: 'XM', color: '#f97316' },
  sql: { label: 'DB', color: '#22c55e' },
  sqlite: { label: 'DB', color: '#22c55e' },
  db: { label: 'DB', color: '#22c55e' },
  lock: { label: 'LK', color: '#94a3b8' },
  txt: { label: 'TX', color: '#9ca3af' },
  log: { label: 'LG', color: '#9ca3af' },
  pdf: { label: 'PF', color: '#ef4444' },
  zip: { label: 'ZP', color: '#f59e0b' },
  tar: { label: 'TR', color: '#f59e0b' },
  gz: { label: 'GZ', color: '#f59e0b' },
}

const FOLDER_ACCENT: Record<string, string> = {
  src: '#3b82f6',
  client: '#06b6d4',
  server: '#10b981',
  components: '#38bdf8',
  hooks: '#a855f7',
  utils: '#f59e0b',
  assets: '#ec4899',
  skills: '#22c55e',
  sidecars: '#38bdf8',
  scripts: '#f97316',
  test: '#14b8a6',
  tests: '#14b8a6',
  dist: '#64748b',
  node_modules: '#64748b',
  '.git': '#f05032',
}

export function getFileBadge(name: string): IconBadgeSpec {
  const lower = name.toLowerCase()
  if (EXACT_NAME_ICONS[lower]) return EXACT_NAME_ICONS[lower]!
  if (lower.startsWith('.env.')) return { label: 'env', color: '#ecd53f' }
  const dot = lower.lastIndexOf('.')
  if (dot > 0 && dot < lower.length - 1) {
    const ext = lower.slice(dot + 1)
    if (EXT_ICONS[ext]) return EXT_ICONS[ext]!
  }
  return { label: '', color: '#9ca3af' }
}

export function FolderIcon({ open, name }: { open: boolean; name: string }) {
  const accent = FOLDER_ACCENT[name.toLowerCase()] || '#dcb67a'
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      {open ? (
        <>
          <path
            d="M1.5 3.5C1.5 2.95 1.95 2.5 2.5 2.5H6L7.3 4H13.5C14.05 4 14.5 4.45 14.5 5V6H2.8L1.5 12.2V3.5Z"
            fill={accent}
            fillOpacity="0.85"
          />
          <path
            d="M2.6 6.2H14.6L13.2 12.7C13.1 13.15 12.7 13.5 12.2 13.5H2C1.45 13.5 1.05 13 1.18 12.45L2.6 6.2Z"
            fill={accent}
          />
        </>
      ) : (
        <path
          d="M1.5 3.5C1.5 2.95 1.95 2.5 2.5 2.5H6.1L7.4 4H13.5C14.05 4 14.5 4.45 14.5 5V12.5C14.5 13.05 14.05 13.5 13.5 13.5H2.5C1.95 13.5 1.5 13.05 1.5 12.5V3.5Z"
          fill={accent}
          fillOpacity="0.92"
        />
      )}
    </svg>
  )
}

export function FileIcon({ name }: { name: string }) {
  const badge = getFileBadge(name)
  if (badge.label) {
    return (
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: 16,
          height: 16,
          fontSize: badge.label.length >= 3 ? '7.5px' : '9px',
          fontWeight: 700,
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
          letterSpacing: '-0.04em',
          color: badge.color,
          lineHeight: 1,
          flexShrink: 0,
        }}
        aria-hidden="true"
      >
        {badge.label}
      </span>
    )
  }

  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3.5 2C2.95 2 2.5 2.45 2.5 3V13C2.5 13.55 2.95 14 3.5 14H12.5C13.05 14 13.5 13.55 13.5 13V5.5L10 2H3.5Z"
        stroke={badge.color}
        strokeWidth="1.2"
        fill="none"
      />
      <path d="M9.5 2V5.5H13" stroke={badge.color} strokeWidth="1.2" />
    </svg>
  )
}

export function ChevronIcon({ expanded }: { expanded: boolean }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 16 16"
      fill="none"
      className={`${styles.chevronSvg} ${expanded ? styles.chevronSvgOpen : ''}`}
      aria-hidden="true"
    >
      <path d="M6 4L10 8L6 12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
