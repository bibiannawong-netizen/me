// ME — starts the app: sign-in, the app shell, navigation and sync.
import { getToken, clearLocal } from './session.js';
import { api } from './api.js';
import * as store from './store.js';
import { esc, icon, toast, openSheet } from './ui.js';
import { renderSignIn } from './signin.js';
import { home } from './home.js';
import { food } from './food.js';
import { openGroceryEditor } from './grocery.js';
import { openPantryEditor } from './fridge.js';
import { openMealEditor } from './mealplan.js';
import { openNewRecipe } from './recipes.js';
import { todo, openTaskEditor } from './tasks.js';
import { projects, projectPage } from './projects.js';
import { ideas, openIdeaCapture } from './ideas.js';
import { calendar, openEventEditor } from './calendar.js';
import { today } from './dates.js';
import { more, profile, devices, trash, about } from './more.js';
import { notifications } from './notify.js';
import { backups } from './backups.js';
import { notes, openNoteEditor } from './notes.js';
import { lists } from './lists.js';
import { shareSetup } from './share.js';

const root = document.getElementById('app');

const TABS = [
  ['home', '#/home', 'Home', 'home'],
  ['todo', '#/todo', 'To-Do', 'todo'],
  ['calendar', '#/calendar', 'Calendar', 'calendar'],
  ['food', '#/food/plan', 'Food', 'food'],
  ['more', '#/more', 'More', 'more']
];

const ROUTES = [
  [/^#\/home$/, home],
  [/^#\/todo(?:\/(\w+))?$/, todo, (m) => ({ view: m[1] })],
  [/^#\/projects$/, projects],
  [/^#\/projects\/([\w-]+)$/, projectPage, (m) => ({ id: m[1] })],
  [/^#\/ideas$/, ideas],
  [/^#\/calendar(?:\/([\w-]+))?$/, calendar, (m) => ({ mode: m[1] === 'agenda' ? 'agenda' : 'month', month: m[1] !== 'agenda' ? m[1] : undefined })],
  [/^#\/food(?:\/(\w+))?(?:\/([\w-]+))?$/, food, (m) => ({ sub: m[1], arg: m[2] })],
  [/^#\/more$/, more],
  [/^#\/more\/profile$/, profile],
  [/^#\/more\/devices$/, devices],
  [/^#\/more\/trash$/, trash],
  [/^#\/more\/about$/, about],
  [/^#\/more\/notifications$/, notifications],
  [/^#\/more\/backups$/, backups],
  [/^#\/more\/share$/, shareSetup],
  [/^#\/notes$/, notes],
  [/^#\/more\/lists\/([\w-]+)(?:\/(\w+))?$/, lists, (m) => ({ key: m[1], scope: m[2] })]
];

let current = null;   // { view, params }
let unsub = null;

// ---------------------------------------------------------------------------
// Shell
// ---------------------------------------------------------------------------
function renderShell() {
  root.innerHTML = `
    <div class="shell">
      <nav class="sidebar" aria-label="Main">
        <div class="brand">ME <span>✦</span></div>
        ${TABS.map(t => `<a href="${t[1]}" data-tab="${t[0]}">${icon(t[3])}<span>${t[2]}</span></a>`).join('')}
        <button class="btn quick" data-quick>${icon('plus')} Quick add</button>
      </nav>
      <div class="main-col">
        <header class="topbar">
          <button class="back" hidden aria-label="Back">${icon('back')}</button>
          <h1 id="page-title">ME</h1>
          <button class="sync" data-sync aria-label="Sync status"><span class="dot"></span><span class="label"></span></button>
        </header>
        <main class="view" id="view" tabindex="-1"></main>
      </div>
      <nav class="tabbar" aria-label="Main">
        ${TABS.map(t => `<a href="${t[1]}" data-tab="${t[0]}">${icon(t[3])}<span>${t[2]}</span></a>`).join('')}
      </nav>
      <button class="fab" data-quick aria-label="Quick add">${icon('plus')}</button>
    </div>`;
  root.querySelectorAll('[data-quick]').forEach(b => b.addEventListener('click', openQuickAdd));
  root.querySelector('[data-sync]').addEventListener('click', () => store.sync());
  root.querySelector('.back').addEventListener('click', () => { if (current?.view.back) location.hash = current.view.back; });
  window.addEventListener('scroll', () => root.querySelector('.topbar')?.classList.toggle('scrolled', window.scrollY > 4), { passive: true });
  updateSyncBadge(store.getState());
}

function updateSyncBadge(s) {
  const el = root.querySelector('[data-sync]');
  if (!el) return;
  el.dataset.state = s.status;
  let label = { idle: '', syncing: 'Syncing', offline: 'Offline', error: 'Sync problem' }[s.status] || '';
  if (s.queued) label = `${s.status === 'syncing' ? 'Sending' : 'Offline'} · ${s.queued} waiting`;
  el.querySelector('.label').textContent = label;
  el.title = s.status === 'error' ? (s.lastError?.message || 'Sync problem') : label || 'Up to date';
}

function openQuickAdd() {
  const items = [
    ['todo', 'Task', ''], ['calendar', 'Event', ''], ['bulb', 'Idea', ''], ['note', 'Note', ''], ['cart', 'Grocery item', ''],
    ['fridge', 'Fridge item', ''], ['food', 'Meal', ''], ['book', 'Recipe', '']
  ];
  const { sheet, close } = openSheet(`<h2>Quick add</h2><div class="list">${items.map(i => i[2]
    ? `<div class="row" style="cursor:default;opacity:.6"><span class="icon">${icon(i[0])}</span>
      <span class="body"><span class="title">${esc(i[1])}</span></span><span class="badge">${esc(i[2])}</span></div>`
    : `<button class="row" data-add="${i[0]}"><span class="icon">${icon(i[0])}</span>
      <span class="body"><span class="title">${esc(i[1])}</span></span>${icon('chevron', 'chev')}</button>`).join('')}</div>
    <button class="btn block" style="margin-top:12px" data-close>Close</button>`, { label: 'Quick add' });
  const go = { note: () => openNoteEditor(null), todo: () => openTaskEditor(null, { due_date: today() }),
    calendar: () => openEventEditor(null, { start_date: today() }), bulb: () => openIdeaCapture(),
    cart: () => openGroceryEditor(null), fridge: () => openPantryEditor(null), food: () => openMealEditor(null, { date: today() }),
    book: () => openNewRecipe() };
  sheet.querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', () => { close(); go[b.dataset.add](); }));
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------
async function route() {
  const hash = location.hash || '#/home';
  let match = null;
  for (const [re, view, params] of ROUTES) {
    const m = hash.match(re);
    if (m) { match = { view, params: params ? params(m) : {} }; break; }
  }
  if (!match) { location.replace('#/home'); return; }
  current = match;
  const { view } = match;
  const appName = /fridge\.html$/.test(location.pathname) ? 'ME Fridge' : 'ME';
  document.title = view.title === 'Home' ? appName : (appName === 'ME Fridge' && view.tab === 'food' ? appName : `${view.title} · ${appName}`);
  root.querySelector('#page-title').textContent = view.title;
  const back = root.querySelector('.back');
  back.hidden = !view.back;
  root.querySelectorAll('[data-tab]').forEach(a => {
    if (a.dataset.tab === view.tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  const main = root.querySelector('#view');
  window.scrollTo(0, 0);
  await view.render(main, match.params);
}

/** Re-draws live views when data arrives, unless you're in the middle of typing or a sheet is open. */
function onStoreChange(s) {
  updateSyncBadge(s);
  if (!current?.view.live) return;
  const main = root.querySelector('#view');
  if (document.querySelector('.scrim')) return;
  const active = document.activeElement;
  let refocus = null;
  if (active && main.contains(active) && /INPUT|TEXTAREA|SELECT/.test(active.tagName)) {
    // Don't redraw under someone typing; an emptied quick-add box is fine, and keeps its focus.
    if (active.tagName !== 'INPUT' || active.value || !active.id) return;
    refocus = active.id;
  }
  current.view.render(main, current.params);
  if (refocus) document.getElementById(refocus)?.focus();
}

// ---------------------------------------------------------------------------
// Start-up, sign-in and sign-out
// ---------------------------------------------------------------------------
async function startApp({ fresh = false } = {}) {
  renderShell();
  unsub?.(); unsub = store.subscribe(onStoreChange);
  window.removeEventListener('hashchange', route);
  if (fresh) {
    root.querySelector('#view').innerHTML = '<div class="card"><div class="empty"><span class="spinner" style="display:inline-block"></span><p style="margin-top:10px">Loading your home…</p></div></div>';
    try { await store.bootstrap(); } catch (e) {
      if (e.code === 'AUTH') return;
      root.querySelector('#view').innerHTML = `<div class="card"><h3>Couldn't load your data</h3><p>${esc(e.message)}</p>
        <button class="btn primary" style="margin-top:12px" onclick="location.reload()">Try again</button></div>`;
      return;
    }
  }
  window.addEventListener('hashchange', route); // only navigate once data is ready
  await route();
  store.startSync();
}

function showSignIn() {
  store.stopSync(); unsub?.(); unsub = null;
  window.removeEventListener('hashchange', route);
  current = null;
  renderSignIn(root, () => { if (!location.hash || location.hash === '#/') location.hash = '#/home'; startApp({ fresh: true }); });
}

async function signOut() {
  try { await api('auth.signOut'); } catch { /* signing out locally anyway */ }
  clearLocal(); store.resetState(); showSignIn();
  toast('Signed out');
}

window.addEventListener('me:sign-out', signOut);
// Changes saved inside a pop-up are drawn once it closes.
window.addEventListener('me:sheet-closed', () => setTimeout(() => onStoreChange(store.getState()), 0));
window.addEventListener('me:auth-lost', () => {
  if (!current) return;
  clearLocal(); store.resetState(); showSignIn();
  toast('Please sign in again.');
});

function boot() {
  if (!getToken()) return showSignIn();
  const hadCache = store.loadCache();
  startApp({ fresh: !hadCache }); // with a cached copy the app appears instantly, then refreshes
}

// Offline support and instant start-up: cache the app's own files.
if ('serviceWorker' in navigator && location.protocol === 'https:' || location.hostname === 'localhost') {
  navigator.serviceWorker?.register('./sw.js').then(reg => {
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) {
          toast('A new version of ME is ready', { action: 'Update', onAction: () => location.reload(), ms: 15000 });
        }
      });
    });
  }).catch(() => { /* app still works without it */ });
}

boot();
