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
| `foodlogic.js`, `foodloop.js` | What do we need?, Put away, Use up after cooking, Cook something |
| `ingredients.js` | Reads ingredient lines and pasted recipes (English and Chinese) |
| `Schema.gs` | Every table and column (add-only) |
| `Db.gs` | Reading and writing the Sheet |
| `Auth.gs` | Email codes, sessions, devices |
| `Api.gs` | Data and sync actions |
| `Notify.gs` | Reminders, overdue alerts, morning and weekly emails (the 5-minute ticker) |
| `Food.gs` | Recipe import from links, saving recipes with ingredients, bulk clear |
| `Setup.gs` | Setup, migrations, nightly backup |
| `Code.gs` | Web app entry point and routes |

## Rules this code follows

- The Google Sheet is the only source of truth. The device keeps a cached copy so the app opens instantly.
- Every record has a permanent ID, a version (for safe edits from two devices) and soft delete (30-day trash).
- Schema changes only ever **add** tabs or columns. A backup is taken automatically before each one.
- Deploying new code never touches your data.

## Updating

- **App files:** upload the changed files and bump `VERSION` in `sw.js`. Open the app twice to pick up the update.
- **Back end:** update the code in Apps Script, then *Deploy → Manage deployments → Edit → Version: New version → Deploy*. The URL stays the same.
