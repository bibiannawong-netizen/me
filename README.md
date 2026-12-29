# ME

Your personal household app: to-dos, calendar, meals, grocery list, recipes, fridge and notes.

- **App:** plain HTML, CSS and JavaScript, hosted free on GitHub Pages. No build step. All files sit at the top level of this repository.
- **Back end:** Google Apps Script (the `.gs` files and `appsscript.json` here are its source, kept for reference). Your data lives in a private Google Sheet called *ME — Data*.

## Files

| File | What it is |
|---|---|
| `index.html`, `manifest.webmanifest`, `sw.js`, `*.png` | The installable app shell and icons |
| `app.css` | Design system (cream, sage, gold) |
| `config.js` | **The one setting:** your Apps Script Web app URL |
| `api.js`, `session.js` | Talking to the back end, device sign-in |
| `store.js` | Working copy of your data, background sync, safe saving |
| `ui.js` | Icons, toasts, sheets, confirmations, London dates |
| `main.js` | Start-up, navigation, sign-in and sign-out |
| `signin.js`, `home.js`, `placeholders.js`, `more.js` | One file per screen |
| `reminders.js`, `notify.js` | Reminders on tasks and events; the Notifications screen |
| `food.js`, `mealplan.js`, `grocery.js`, `recipes.js`, `fridge.js`, `foodutil.js` | The Food tab: Plan, Grocery, Recipes, Fridge |
| `backups.js` | More → Backups & export (restore, JSON and CSV downloads) |
| `foodlogic.js`, `foodloop.js` | What do we need?, Put away, Use up after cooking, Cook something |
| `ingredients.js` | Reads ingredient lines and pasted recipes (English and Chinese) |
| `Schema.gs` | Every table and column (add-only) |
| `Db.gs` | Reading and writing the Sheet |
| `Auth.gs` | Email codes, sessions, devices |
| `Api.gs` | Data and sync actions |
| `Notify.gs` | Reminders, overdue alerts, morning and weekly emails (the 5-minute ticker) |
| `Food.gs` | Recipe import from links, saving recipes with ingredients, bulk clear |
| `share.js`, `Share.gs` | Share to ME: the phone set-up screen, the inbox of shared recipes, reading links and post captions |
| `cook.js` | Cooking mode (big text, screen kept on) |
| `Backup.gs` | The Backups screen: list, back up now, preview, restore |
| `Setup.gs` | Setup, migrations, nightly backup |
| `Code.gs` | Web app entry point and routes |

## ME Fridge (second home-screen icon)

`fridge.html` is the same app with its own name, icon (`fridge-*.png`) and manifest (`fridge.webmanifest`), and it opens straight on the fridge. On iPhone: open `…/me/fridge.html` in Safari → Share → Add to Home Screen. An iPhone keeps each home-screen app's sign-in separate, so sign in once inside ME Fridge.

Fridge items record which drawer or shelf they're in (`spot`, chosen from the storage place's `spots` list in More → Lists → Storage places), the day they went in (`added_on`) and whether they're a `staple` (when it's all gone, it goes back on the grocery list). Use-by suggestions come from `suggestUseBy` in `foodlogic.js`.

## Rules this code follows

- The Google Sheet is the only source of truth. The device keeps a cached copy so the app opens instantly.
- Every record has a permanent ID, a version (for safe edits from two devices) and soft delete (30-day trash).
- Schema changes only ever **add** tabs or columns. A backup is taken automatically before each one.
- Deploying new code never touches your data.

## Updating

- **App files:** upload the changed files and bump `VERSION` in `sw.js`. Open the app twice to pick up the update.
- **Back end:** update the code in Apps Script, then *Deploy → Manage deployments → Edit → Version: New version → Deploy*. The URL stays the same.

## Backups and restore

- Every night (03:00–04:00 London time) the whole *ME — Data* sheet is copied to the **ME Backups** folder in Drive. 30 nightly copies are kept, plus one a month for a year.
- **More → Backups & export** lists them. Tap one to compare it with now, then **Restore**. Your profile and signed-in devices are not touched, and your current data is backed up first ("Before a restore"), so a restore can be undone.
- After a restore, every device reloads its data automatically on its next sync.
- If the app itself is broken, you can still open any backup in Drive: it's an ordinary Google Sheet.

## Offline

- The app opens and shows everything without a connection.
- Grocery ticks made offline are kept on the device and sent when you're back online ("Offline · N waiting" in the top corner). Everything else needs a connection.

## Scheduled jobs

| Job | When | What |
|---|---|---|
| `nightly` | 03:00–04:00 | Backup, empty the 30-day trash, tidy sign-in records, old email log, orphan reminders |
| `ticker` | every 5 minutes | Reminders, overdue alerts, morning email, weekly summary |

Run `installTriggers` from the Apps Script editor if either is ever missing. If Google asks for permission after an update, run `authorize` once and click Allow.

## Checks

Every release was tested against an imitation of Apps Script (server logic, including the clock changes) and in an iPhone-sized browser, including an automated accessibility audit (WCAG 2 AA) of every screen.
