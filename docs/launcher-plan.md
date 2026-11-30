# Launcher plan

A double-click launcher that updates, starts and stops the dashboard on the PC and the Mac.
Decided 2026-11-30.

## Decisions

| # | Question | Decision |
| --- | --- | --- |
| 1 | Form | `Start Hockey.cmd` (Windows) and `Start Hockey.command` (Mac) at the repo root, both calling `node launcher/run.ts`. A console window shows the logs. No tray app, no installer. |
| 2 | Mode | Production build: `vite build` to `web/dist` (already git-ignored by `dist/`), and Express serves it. No `--watch`. `npm run dev` doesn't change. |
| 3 | Startup | Start Docker Desktop if needed, `docker compose up -d`, start the server, wait for the database, open the browser. No automatic Refresh. |
| 4 | Shutdown stops | The server, plus `docker compose stop`. Docker Desktop keeps running. |
| 5 | Updates | On launch, if `origin/main` has new commits, list them and ask "Install? [Y/n]". |
| 6 | Auto-start at login | No. |
| 7 | Checkout | This one, the dev checkout. A second clone would mean two copies of `.yahoo-token.json` renewing the same token. |
| 8 | Not ready to update | Not on `main`, uncommitted changes, or unpushed commits: print one line (e.g. "Not updating: on branch X"), then build and run what's checked out. Never stash, switch branches or reset. |
| 9 | Update fails | Print the error and the retry command, wait for a key, don't start the app. No automatic rollback, because migrations may already have run. |
| 10 | How to quit | Ctrl+C or close the window. No Quit button. |
| 11 | Port taken | If `/api/status` answers, open the browser and exit. Otherwise fail with "Port 3000 is in use by something else". |
| 12 | Logs | Console only. |
| 13 | Shortcuts | Committed at the repo root. You make a desktop shortcut or alias once. |
| 14 | Port | The launcher runs the server with `API_PORT=3000`. Dev keeps 3001/5173, so both can run at once. |
| 15 | No Docker | `docker` not on PATH: skip every Docker step with one line. Docker Desktop not ready after 2 minutes: fail. |
| 16 | Offline | If `git fetch` fails, print "Couldn't check for updates" and carry on. |
| 17 | Rebuild | Run `vite build` on every launch. Feature branches can have uncommitted edits, so a "last built commit" check would serve stale files. |

## Changes

### `server/index.ts`
- If `web/dist` exists, add `express.static` for it, and send `web/dist/index.html` for any GET that isn't `/api`. Register both after the `/api` routes.
- The port still comes from `API_PORT`; the launcher sets it to 3000.

### `package.json`
- `"build": "vite build"`
- `"start": "node launcher/run.ts"`

### `launcher/run.ts`, in order
1. **Update**
   - `git fetch`. If it fails, print "Couldn't check for updates" and go to step 2.
   - Ready to update means `git branch --show-current` is `main`, `git status --porcelain` is empty, and `git rev-list --count origin/main..HEAD` is 0. If not, print the reason and go to step 2.
   - `git log --oneline HEAD..origin/main`. If it's empty, go to step 2. Otherwise show it and ask "Install? [Y/n]".
   - On yes: note the old `HEAD`, then `git pull --ff-only`. Run `git diff --name-only <old>..HEAD`:
     - `package-lock.json` changed → `npm ci`
     - something under `scraper/` changed → `docker compose build scraper`
2. **Port**: `GET http://127.0.0.1:3000/api/status`. If it answers with JSON, open the browser and exit 0. If something else answers, fail. This runs before Docker and the build, so a second window doesn't rebuild `web/dist` under the one already running.
3. **Docker** (skip it all, with one line, if `docker` isn't on PATH)
   - If `docker info` fails, start Docker Desktop: `C:\Program Files\Docker\Docker\Docker Desktop.exe` on Windows, `open -a Docker` on Mac. Check `docker info` every 2 s, for up to 2 minutes.
   - `docker compose up -d`
4. **Build**: `npm run build`
5. **Start**
   - Start `node --env-file=.env server/index.ts` with `API_PORT=3000`, its output going to this console.
   - Check `/api/status` until `db` is `ok` (up to 60 s).
   - Open `http://localhost:3000` (`start ""` on Windows, `open` on Mac).
6. **Shutdown**: on SIGINT or SIGHUP (closing the window sends SIGHUP on both OSes; Windows allows about 5 s):
   - Kill the server.
   - If Docker is in use, start `docker compose stop` detached and `unref()` it, so it survives the window closing.
7. **Failure**: any step that fails prints its error and the command to rerun, then exits 1.

The check for step 1 (branch, uncommitted changes, unpushed commits → a reason or nothing) is a pure function with a small `node:test` test in `launcher/run.test.ts`. The `npm test` glob only covers `server/**`, so widen it to include `launcher/**`.

### `Start Hockey.cmd`
```bat
@echo off
cd /d "%~dp0"
node launcher/run.ts
if errorlevel 1 pause
```

### `Start Hockey.command`
```sh
#!/bin/sh
cd "$(dirname "$0")"
node launcher/run.ts || { echo "Press Enter to close"; read _; }
```
Commit it as executable: `git update-index --chmod=+x "Start Hockey.command"`.

### `README.md`
- Rewrite "Every day": double-click `Start Hockey` (make a desktop shortcut or alias once), and close the window to stop.
- Add `npm run build` and `npm start` to the Commands table.
- Keep `npm run dev` documented for development.

## Known limits
- Windows Ctrl+C can show "Terminate batch job (Y/N)?" after the launcher has already cleaned up. It's cosmetic.
- `npm ci` can fail on locked files while `npm run dev` is running. That leads to the stop-and-retry path (decision 9).
- No rollback: if an update breaks something, fix it forward or run `git reset --hard <old sha>` yourself.

## Out of scope
Tray or menu-bar app, Quit button, log files, auto-start at login, installer, automatic Refresh.
