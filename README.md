<div align="center">
  <img src="assets/logo.svg" width="88" height="88" alt="agy-explorer logo" />
  <h1>Antigravity Explorer</h1>
  <p>Workspace explorer, search, inline editor, Git panel, task runner, and dev tools for Google Antigravity.</p>
</div>

---

`agy-explorer` adds a workspace sidebar to Google Antigravity with five tabs: **Files**, **Search**, **Git**, **Tasks**, and **Tools**.

## Quick Install

Requires [Google Antigravity](https://antigravity.google), [Node.js 20+](https://nodejs.org), and optionally [Git](https://git-scm.com).

### Option 1: Let Antigravity install it

Paste this into any Antigravity chat:

```text
Clone https://github.com/wwwroot/agy-explorer, then run npm install, npm run build, and npm run install-plugin inside agy-explorer.
```

### Option 2: Install manually (Windows, macOS, Linux)

```bash
git clone https://github.com/wwwroot/agy-explorer.git
cd agy-explorer
npm install
npm run build
npm run install-plugin
```

Restart Antigravity once, turn on **Explorer** in **Customizations -> Plugins**, and click the **Explorer** icon in the side pane.

---

## Features

### Files
Live-synced file tree (`fs.watch`), compact folders, Git status badges, standard file actions (create, rename, duplicate, cut/copy/paste, trash or Git restore, reveal in OS, desktop drag-and-drop), `@mention` copy or drag to chat, and an inline CodeMirror 6 editor with `HEAD` diff gutters and hunk revert.

### Search
Workspace find and replace with Case (`Aa`), Whole Word (`ab`), Regex (`.*`), include and exclude globs, `.gitignore` support, inline replace previews, and jump-to-line editing.

### Git
Multi-repo detection up to 3 levels deep, AI commit message drafting (`flash_lite`, skips lockfiles and minified files, follows recent commit style, falls back locally when offline), Commit/Push/Sync/Amend, Stash Changes, Undo Last Commit, AI Session (stage or revert files touched by the active chat), and a commit Graph with diff viewer.

### Tasks
Auto-detects scripts in `package.json` (`npm`, `pnpm`, `yarn`, `bun`), `Makefile`, `Cargo.toml`, `pyproject.toml`, and `composer.json` up to 3 levels deep. Includes a custom command bar with a folder picker, live output log, Stop/Restart, and Send Error to Chat.

### Tools
- API: Built-in HTTP client using Node `fetch()` (no CORS limits), saved collections, and Send to Chat.
- Env & DB: Masked `.env*` viewer with missing-key checks against `.env.example`, plus a read-only SQLite query runner.
- Notes: Auto-saving scratchpad per workspace and a reusable Prompt Library.
- TODOs: Scans `TODO`, `FIXME`, `BUG`, `HACK`, and `NOTE` markers with jump-to-line and one-click Fix to chat.

### Chat integration
Ask Antigravity in chat to save an endpoint to the API tab, append to Notes, or store a prompt. The bundled skill and CLI helper write straight into Explorer.

### Settings
Zoom (`75%` to `135%`), row density, motion, hidden files, theme sync, and language (`en`, `id`, `zh`) apply across all five tabs and survive restarts.

---

## Shortcuts

| Shortcut | Where | Action |
| :--- | :--- | :--- |
| `Ctrl+F` | Files / Editor | File search or in-editor find |
| `Ctrl+S` | Editor | Save file |
| `Ctrl+Enter` | Git / Search | Commit changes or Replace All |
| `F2` / `Del` | Files | Rename or delete selected item(s) |
| `Shift+Click` | Code / Tree | Select line range or multiple files |
| `Escape` | Modals / Menus | Close dialog or menu |

---

## Update & Uninstall

```bash
git pull && npm install && npm run build && npm run install-plugin
```

To uninstall, disable **Explorer** in **Customizations -> Plugins** and delete `~/.gemini/config/plugins/agy-explorer`.

---

## License

MIT. See [LICENSE](LICENSE).
