---
name: agy-explorer
description: Open or guide the user to the Workspace Explorer side panel (`agy-explorer`), and save API requests, workspace notes, or prompt snippets directly into Explorer's Tools tab when requested.
---

# AGY Explorer

`agy-explorer` adds **Files**, **Search**, **Git**, **Tasks**, and **Tools** (API client, Env & DB, Notes, TODOs) to Antigravity's side pane.

## Open the panel

When the user asks to open the file explorer, browse files visually, or view their saved API requests/notes in the side panel, include this link on its own line:

[Explorer](sidecar://agy-explorer/explorer/)

## Save API requests, notes, or prompts from chat

When the user asks to add an API endpoint to Explorer's API tab, save a note to Explorer's Notes scratchpad, or add a prompt to the Prompt Library, run the bundled CLI helper:

```bash
CLI="$HOME/.gemini/config/plugins/agy-explorer/sidecars/explorer/dist/cli.mjs"
# Windows PowerShell: $CLI = "$env:USERPROFILE\.gemini\config\plugins\agy-explorer\sidecars\explorer\dist\cli.mjs"
```

- **Add API request:**
  `node "$CLI" add-api --name "Login" --method POST --url "http://localhost:3000/api/login" --header "Content-Type: application/json" --body '{"email":"a@b.com"}'`
- **Add or replace workspace note:**
  `node "$CLI" add-note --workspace "<abs-workspace-path>" --text "Next update: refactor auth middleware"` (pass `--mode replace` to overwrite instead of append)
- **Add prompt snippet:**
  `node "$CLI" add-prompt --workspace "<abs-workspace-path>" --title "Release Check" --body "Run typecheck, build, and summarize git diff."`
- **Read existing items:**
  `node "$CLI" list-api` or `node "$CLI" get-note --workspace "<abs-workspace-path>"`
- For complex JSON payloads or multiline text, pipe JSON to `--stdin` (e.g. `add-api --stdin`, `add-note --stdin`, `add-prompt --stdin`).

After running the helper, include `[Explorer](sidecar://agy-explorer/explorer/)` so the user can jump straight to it.
