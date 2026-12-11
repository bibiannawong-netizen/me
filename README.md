# ME

Your personal household app: to-dos, calendar, meals, grocery list, recipes, fridge and notes.

- **App** (this repository's root): plain HTML, CSS and JavaScript, hosted free on GitHub Pages. No build step.
- **Back end** (`api/`): Google Apps Script. Your data lives in a private Google Sheet called *ME — Data*.
- `api/` holds the back-end source, one file per area. The single file you paste into Apps Script is generated from these files.

## Layout

| Path | What it is |
|---|---|
| `index.html`, `manifest.webmanifest`, `sw.js`, `icons/` | The installable app shell |
| `css/app.css` | Design system (cream, sage, gold) |
| `js/config.js` | **The one setting:** your Apps Script Web app URL |
| `js/api.js`, `js/session.js` | Talking to the back end, device sign-in |
| `js/store.js` | Working copy of your data, background sync, safe saving |
| `js/ui.js` | Icons, toasts, sheets, confirmations, London dates |
| `js/views/` | One file per screen |
| `api/Schema.gs` | Every table and column (add-only) |
| `api/Db.gs` | Reading and writing the Sheet |
| `api/Auth.gs` | Email codes, sessions, devices |
| `api/Api.gs` | Data and sync actions |
| `api/Setup.gs` | Setup, migrations, nightly backup |
| `api/Code.gs` | Web app entry point and routes |

## Rules this code follows

- The Google Sheet is the only source of truth. The device keeps a cached copy so the app opens instantly.
- Every record has a permanent ID, a version (for safe edits from two devices) and soft delete (30-day trash).
- Schema changes only ever **add** tabs or columns. A backup is taken automatically before each one.
- Deploying new code never touches your data.

## Updating

- **App files:** upload the changed files to this repository and bump `VERSION` in `sw.js`. Open the app twice to pick up the update.
- **Back end:** paste the new `Code.gs` into Apps Script, then *Deploy → Manage deployments → Edit → Version: New version → Deploy*. The URL stays the same.
