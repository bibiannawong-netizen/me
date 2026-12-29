// ME — More → Backups & export: nightly copies in your Google Drive, a backup
// on demand, previewing and restoring a backup, and downloading your data.
import { api } from './api.js';
import { rows, byId, sync, bootstrap, getState } from './store.js';
import { APP_VERSION } from './config.js';
import { esc, icon, toast, toastError, openSheet, busy, confirmDialog, relativeTime, TZ } from './ui.js';

export const TABLE_NAMES = {
  Tasks: 'Tasks', Subtasks: 'Subtasks', Events: 'Events', Reminders: 'Reminders', Ideas: 'Ideas', Projects: 'Projects',
  Notes: 'Notes', GroceryItems: 'Grocery list', Recipes: 'Recipes', SharedRecipes: 'Shared recipes', RecipeIngredients: 'Recipe ingredients', MealPlan: 'Meal plan',
  PantryItems: 'Fridge & pantry', Supermarkets: 'Supermarkets', Categories: 'Categories', MealSlots: 'Meal slots',
  StorageLocations: 'Storage places', Settings: 'Settings'
};
const CSV_TABLES = ['Tasks', 'Events', 'GroceryItems', 'PantryItems', 'Recipes', 'RecipeIngredients', 'MealPlan', 'Notes', 'Ideas', 'Projects', 'Supermarkets', 'Categories'];

const stamp = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const when = (iso) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const REASON = { nightly: 'Nightly', manual: 'Made by you', 'before restore': 'Before a restore' };

export const backups = {
  title: 'Backups & export', tab: 'more', back: '#/more',
  async render(main) {
    main.innerHTML = `
      <div class="card">
        <p>Every night ME copies all your data to the <strong>ME Backups</strong> folder in your Google Drive. It keeps the last 30 nights, plus one a month for a year.</p>
        <p class="muted" id="b-last" style="margin-top:6px">Last backup: checking…</p>
        <button class="btn primary block" style="margin-top:12px" data-now>${icon('shield')} Back up now</button>
      </div>
      <div class="section-title">Your backups</div>
      <div class="list" id="b-list"><div class="row" style="cursor:default"><span class="spinner"></span></div></div>
      <div class="section-title">Download your data</div>
      <div class="card">
        <button class="btn block" data-json>${icon('copy')} Everything (JSON file)</button>
        <p class="hint">A complete copy you can keep anywhere.</p>
        <div class="field" style="margin-top:14px"><label for="b-csv">One list as a spreadsheet (CSV)</label>
          <div class="quickadd sm"><select class="input" id="b-csv">${CSV_TABLES.map(t => `<option value="${t}">${esc(TABLE_NAMES[t])} (${rows(t).length})</option>`).join('')}</select>
            <button class="btn" data-csv>Download</button></div>
          <p class="hint">Opens in Excel, Numbers or Google Sheets.</p></div>
      </div>`;
    main.querySelector('[data-now]').addEventListener('click', (e) => busy(e.currentTarget, async () => {
      try { await api('backup.now'); toast('Backup saved to your Drive'); await loadList(main); } catch (err) { toastError(err); }
    }));
    main.querySelector('[data-json]').addEventListener('click', (e) => busy(e.currentTarget, () => exportJson().catch(toastError)));
    main.querySelector('[data-csv]').addEventListener('click', () => exportCsv(main.querySelector('#b-csv').value).catch(toastError));
    await loadList(main);
  }
};

async function loadList(main) {
  const box = main.querySelector('#b-list');
  try {
    const d = await api('backup.list');
    if (!main.isConnected) return;
    main.querySelector('#b-last').textContent = 'Last backup: ' + (d.lastBackupAt ? relativeTime(d.lastBackupAt) : 'tonight (the first one)');
    box.innerHTML = d.items.length ? d.items.map(b => `<button class="row" data-b="${esc(b.id)}"><span class="icon">${icon('shield')}</span>
      <span class="body"><span class="title">${esc(when(b.created))}</span><span class="sub" style="display:block">${esc(REASON[b.reason] || b.reason)}</span></span>${icon('chevron', 'chev')}</button>`).join('')
      : '<div class="row" style="cursor:default"><span class="body"><span class="sub">No backups yet. The first one is made tonight, or tap Back up now.</span></span></div>';
    box.querySelectorAll('[data-b]').forEach(b => b.addEventListener('click', () => openPreview(b.dataset.b, main)));
  } catch (e) { box.innerHTML = `<div class="row" style="cursor:default"><span class="body"><span class="sub">${esc(e.message)}</span></span></div>`; }
}

async function openPreview(id, main) {
  const { sheet, close } = openSheet('<h2>Backup</h2><p class="muted"><span class="spinner" style="display:inline-block"></span> Opening the backup…</p>', { label: 'Backup' });
  let p;
  try { p = await api('backup.preview', { id }); } catch (e) { sheet.innerHTML = `<div class="grabber"></div><h2>Backup</h2><p>${esc(e.message)}</p><button class="btn block" data-close style="margin-top:12px">Close</button>`; return; }
  if (!sheet.isConnected) return;
  const tables = Object.keys(TABLE_NAMES).filter(t => t in p.counts);
  const changed = tables.filter(t => p.counts[t] !== p.current[t]);
  sheet.innerHTML = `<div class="grabber"></div><h2>${esc(when(p.created))}</h2>
    <p class="muted" style="margin-bottom:10px">${esc(REASON[p.reason] || p.reason)}. ${changed.length ? `${changed.length} list${changed.length === 1 ? ' differs' : 's differ'} from now.` : 'The same number of items as now.'}</p>
    <table class="btable"><thead><tr><th>List</th><th>In backup</th><th>Now</th></tr></thead><tbody>
      ${tables.filter(t => p.counts[t] || p.current[t]).map(t => `<tr class="${p.counts[t] !== p.current[t] ? 'diff' : ''}"><td>${esc(TABLE_NAMES[t])}</td><td>${p.counts[t]}</td><td>${p.current[t]}</td></tr>`).join('')}
    </tbody></table>
    <p class="hint" style="margin-top:10px">Restoring replaces your lists with this backup's. Your profile and signed-in devices stay as they are. ME backs up your current data first, so you can undo it.</p>
    <div class="btn-row" style="margin-top:14px"><button class="btn" data-close>Close</button><button class="btn danger" data-restore>Restore</button></div>`;
  sheet.querySelector('[data-restore]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (!await confirmDialog({ title: 'Restore this backup?', message: `Everything goes back to how it was on ${when(p.created)}. Your current data is backed up first.`, confirmLabel: 'Restore', danger: true })) return;
    busy(btn, async () => {
      try {
        await api('backup.restore', { id });
        await bootstrap();
        close(); toast('Restored. To undo, restore the “Before a restore” backup.', { ms: 8000 });
        if (main.isConnected) loadList(main);
      } catch (err) { toastError(err); }
    });
  });
}

// ---------------------------------------------------------------------------
// Downloads
// ---------------------------------------------------------------------------
async function deliver(name, text, type) {
  const file = new File([text], name, { type });
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
  if (ios && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export async function exportJson() {
  await sync();
  if (getState().status === 'offline') toast('You\'re offline, so this is the copy on this device.', { ms: 5000 });
  const tables = {};
  Object.keys(getState().tables).forEach(t => { tables[t] = rows(t).filter(r => !r._pending).map(({ _queued, _pending, ...r }) => r); });
  const data = { app: 'ME', version: APP_VERSION, exportedAt: new Date().toISOString(), timeZone: TZ, tables };
  await deliver(`ME export ${stamp()}.json`, JSON.stringify(data, null, 2), 'application/json');
}

const REF = { category_id: ['Categories', 'name'], supermarket_id: ['Supermarkets', 'name'], preferred_supermarket_id: ['Supermarkets', 'name'],
  location_id: ['StorageLocations', 'name'], recipe_id: ['Recipes', 'title'], slot_id: ['MealSlots', 'name'], project_id: ['Projects', 'title'],
  task_id: ['Tasks', 'title'] };
const SKIP = new Set(['created_by', 'updated_by', 'version', 'deleted_at', '_queued', '_pending']);

function csvCell(v) {
  if (v == null) return '';
  let s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;      // spreadsheets must never treat a value as a formula
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function toCsv(table) {
  const list = rows(table).filter(r => !r._pending);
  const keys = [];
  list.forEach(r => Object.keys(r).forEach(k => { if (!SKIP.has(k) && !keys.includes(k)) keys.push(k); }));
  const cols = [];
  keys.forEach(k => { cols.push(k); if (REF[k]) cols.push(k.replace(/_id$/, '') + '_name'); });
  const lines = [cols.join(',')];
  list.forEach(r => lines.push(cols.map(c => {
    if (c.endsWith('_name') && !(c in r)) { const k = c.replace(/_name$/, '_id'); const ref = REF[k]; const x = ref && r[k] && byId(ref[0], r[k]); return csvCell(x ? x[ref[1]] : ''); }
    return csvCell(r[c]);
  }).join(',')));
  return '﻿' + lines.join('\r\n');
}

export async function exportCsv(table) {
  await deliver(`ME ${TABLE_NAMES[table]} ${stamp()}.csv`, toCsv(table), 'text/csv');
}
