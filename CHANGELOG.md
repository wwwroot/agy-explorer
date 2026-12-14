# Changelog

All notable changes to `agy-explorer` are documented in this file.

## [1.0.0] - 2026-12-15

### Added
- **Files tab:** Live-synced workspace file tree (`fs.watch`), compact folders, Git status badges, file operations, OS reveal (Windows, macOS, Linux), desktop drag-and-drop upload, `@mention` copy/drag to chat, and an inline CodeMirror 6 editor with `HEAD` diff gutters and hunk revert.
- **Search tab:** Workspace find and replace with Case (`Aa`), Whole Word (`ab`), Regex (`.*`), include/exclude globs, `.gitignore` filtering, context-centered match snippets, live replace previews, and jump-to-line editing.
- **Git tab:** Multi-repo detection up to 3 levels deep, AI commit message drafting (`flash_lite`, skips lockfiles/minified files, matches recent commit style, local fallback), Commit/Push/Sync/Amend, Stash Changes (with Apply/Pop/Drop), Undo Last Commit, AI Session (stage or revert files touched by the active chat), and a commit Graph with diff viewer.
- **Tasks tab:** Auto-detects runnable scripts from `package.json`, `Makefile`, `Cargo.toml`, `pyproject.toml`, and `composer.json` up to 3 levels deep, plus a custom command bar with a workspace folder picker, live log streaming, cross-platform Stop/Restart, and Send Error to Chat.
- **Tools tab:** Built-in HTTP client via Node `fetch()` with saved collections, masked `.env*` viewer with `.env.example` missing-key check, read-only SQLite query runner, per-workspace auto-saving Notes + Prompt Library, and workspace `TODO`/`FIXME`/`BUG`/`HACK`/`NOTE` scanner.
- **Chat integration:** Bundled `agy-explorer` skill and CLI helper so Antigravity can save API requests, workspace notes, and prompt snippets directly from chat.
- **Persistent settings:** Zoom (`75%` to `135%`), row density, motion toggle, hidden files, theme sync, and language (`en`, `id`, `zh`) applied across all five tabs.
