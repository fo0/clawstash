---
name: verify
description: Drive the running ClawStash app in a real browser to verify UI/UX changes end-to-end. Use after nontrivial frontend changes, before committing — tests and tsc alone have missed lifecycle/timing bugs in this repo before (see MEMORY.md #286).
---

# Verify ClawStash in a real browser

## Launch

```bash
npm install                # fresh containers start without node_modules
DATABASE_PATH=/tmp/verify.db PORT=3100 npm run dev   # isolated scratch DB, non-default port
# server is up when: curl -s -o /dev/null -w "%{http_code}" http://localhost:3100/ -> 200 (~1-5 s)
```

Use a scratch `DATABASE_PATH` outside the repo — never let a verification run
create or touch `./data/`.

## Drive

Chromium is pre-installed for Playwright in remote sessions
(`/opt/pw-browsers/chromium`; `ls /opt/pw-browsers/`).
The repo does not depend on Playwright — install `playwright-core` into a
scratch dir (NOT the repo) and point `chromium.launch({ executablePath })` at
the pre-installed binary. Do not run `playwright install`.

Look for things as a reader does, by role and name (`getByRole`, `getByLabel`);
class names change. A screen is there once `main h1` is attached. Open the
context with `reducedMotion: 'reduce'`. In every run collect console errors,
page errors and requests to other hosts: all three stay empty.

| Flow | How |
| --- | --- |
| Create | `n`, or button **New stash** and its menu (**New stash**, **From files**, **From clipboard**) → `/new`; field **Name**, `main textarea`, button **Create** → `/stash/<uuid>` |
| Edit | `e` or `/stash/<uuid>/edit`; `Ctrl+S` or **Save vN** → back on the stash |
| Leave unsaved | link **Stashes** → notice **Draft kept**, its **Undo** leads back with the text. No `window.confirm`; the browser asks only on closing or reloading the tab |
| Saved meanwhile | open the editor, type, `PATCH` the same stash over REST, save → **vN was saved meanwhile**: **Show changes**, **Take theirs**, **Keep mine** |
| Tabs of a stash | `1`–`5`, or `?tab=source`, `changes`, `versions`, `details`, `belongs` |
| Search | `/`, `Ctrl+K` or `Alt+K` puts the focus into `#search-field`; typing opens `/search?q=…`, arrows choose, Enter opens; **List \| Map** (`&view=map`) shows the hits on the map |
| Keys | `?` → dialog **Keys**, Esc closes it and nothing below |
| Archive, favorite | `a` (notice with **Undo**), `f` |
| Delete | button **More** (`exact: true`) → **Delete**, a second click on the same item |
| Map, table | `/?view=map`, `/?view=table` (role `grid`); the map draws ties a moment after a write |
| Settings | `/settings`, `/settings/{tokens,backup,agents,storage,mcp,rest,general,about}` |

- Single keys (`n`, `e`, `a`, `/`, `?`) rest in text fields and while a menu is
  open; Esc in a text field never throws text away.
- Look at both themes (`colorScheme: 'light'` / `'dark'` in the context) and at
  390 px: below 1000 px the map has two columns, below 700 px the table has rows
  of two lines.
- Try the way back too: `page.goBack()` keeps scroll place and focus.
- A diagram has to survive a reload: `.mermaid-placeholder svg` after
  `page.reload()` (`MEMORY.md`, #286).
- With `ADMIN_PASSWORD=…` before `npm run dev` the login stands in front.

## Gotchas

- Run `npm run format` (pinned Prettier from node_modules) before judging
  `git status` — hooks/other Prettier versions can reformat files you never
  touched; the pinned run restores them.
- `npm install` with a different npm major may churn `package-lock.json`
  (e.g. `libc` fields). If you added no dependency, `git checkout -- package-lock.json`.
- `next dev` appends a block of rules to `AGENTS.md`. It is not part of any
  change: take it out again when the server has stopped, or run from a copy of
  the repo.
- Stop the server before committing, and only the one this skill started:
  `fuser -k -TERM 3100/tcp` (`lsof` does not see the port in every container).
