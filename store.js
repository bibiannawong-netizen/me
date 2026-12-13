// ME — the in-app copy of your data and how it stays in step with the server.
//
// The Google Sheet is always the source of truth. This module keeps a working
// copy in memory (and a cached copy on the device so the app opens instantly),
// applies your changes straight away, sends them to the server, and pulls in
// changes made on your other devices every 30 seconds while the app is open.

import { api, ApiError } from './api.js';
import { APP_VERSION } from './config.js';

const CACHE_KEY = 'me.cache.v1';
const POLL_MS = 30000;

const OUTBOX_KEY = 'me.outbox';
let outbox = (() => { try { return JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]'); } catch { return []; } })();
const saveOutbox = () => { try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(outbox)); } catch { /* fine */ } };

const state = {
  me: null,
  queued: outbox.length,  // changes made offline, waiting to be sent
  tables: {},          // table name -> Map(id -> record)
  serverTime: null,    // server clock at the last successful sync
  lastSyncAt: null,    // device clock at the last successful sync
  status: 'idle',      // idle | syncing | offline | error
  lastError: null,
  sessionId: null
};

const listeners = new Set();
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
let emitQueued = false;
function emit() {
  if (emitQueued) return;
  emitQueued = true;
  queueMicrotask(() => { emitQueued = false; listeners.forEach(fn => { try { fn(state); } catch (e) { console.error(e); } }); });
}

export const getState = () => state;
export const me = () => state.me;

/** Live (not deleted) records of a table, as an array. */
export function rows(table) {
  const m = state.tables[table];
  return m ? [...m.values()] : [];
}
export function byId(table, id) { return state.tables[table]?.get(id) || null; }

// ---------------------------------------------------------------------------
// Device cache
// ---------------------------------------------------------------------------

export function loadCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return false;
    const c = JSON.parse(raw);
    state.me = c.me; state.serverTime = c.serverTime; state.lastSyncAt = c.lastSyncAt; state.sessionId = c.sessionId;
    // After an app update, show the saved copy at once but fetch everything fresh on the first sync,
    // so a copy saved by an older version can never stay out of date.
    if (c.appVersion !== APP_VERSION) state.serverTime = null;
    state.tables = {};
    Object.entries(c.tables || {}).forEach(([t, list]) => { state.tables[t] = new Map(list.map(r => [r.id, r])); });
    reapplyOutbox();
    return !!state.me;
  } catch { return false; }
}

let saveTimer = null;
function saveCache() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      const tables = {};
      Object.entries(state.tables).forEach(([t, m]) => { tables[t] = [...m.values()].filter(r => !r._pending); });
      localStorage.setItem(CACHE_KEY, JSON.stringify({ appVersion: APP_VERSION, me: state.me, serverTime: state.serverTime,
        lastSyncAt: state.lastSyncAt, sessionId: state.sessionId, tables }));
    } catch { /* storage full or unavailable: the app still works, it just opens a little slower */ }
  }, 250);
}

export function resetState() {
  Object.assign(state, { me: null, tables: {}, serverTime: null, lastSyncAt: null, status: 'idle', lastError: null, sessionId: null, queued: 0 });
  outbox = []; saveOutbox();
  emit();
}

// ---------------------------------------------------------------------------
// Applying server data
// ---------------------------------------------------------------------------

function applyRows(table, list) {
  const m = state.tables[table] || (state.tables[table] = new Map());
  list.forEach(r => {
    const cur = m.get(r.id);
    if (r.deleted_at) { m.delete(r.id); return; }
    if (cur && !cur._pending && Number(cur.version) > Number(r.version)) return; // we already have newer
    m.set(r.id, r);
  });
  reapplyOutbox(table);
}

/** Changes still waiting to be sent stay visible on top of what the server says. */
function reapplyOutbox(table) {
  outbox.forEach(o => {
    if (table && o.table !== table) return;
    const m = state.tables[o.table]; const cur = m?.get(o.id);
    if (cur) m.set(o.id, { ...cur, ...o.changes, _queued: true });
  });
}

function refreshMe() {
  if (!state.me) return;
  const mine = byId('Members', state.me.id);
  if (mine) state.me = { ...state.me, display_name: mine.display_name, emoji: mine.emoji, colour: mine.colour, version: mine.version };
}

function setStatus(s, err) { state.status = s; state.lastError = err || null; emit(); }

let syncing = null;

/** Full download of everything (first run on a device). */
export async function bootstrap() {
  setStatus('syncing');
  try {
    const d = await api('sync.bootstrap');
    state.me = d.me; state.sessionId = d.sessionId; state.tables = {};
    Object.entries(d.tables).forEach(([t, list]) => applyRows(t, list));
    state.serverTime = d.serverTime; state.lastSyncAt = Date.now();
    refreshMe();
    saveCache(); setStatus('idle');
  } catch (e) { handleSyncError(e); throw e; }
}

/** Pulls only what changed since the last sync. Safe to call often. */
export function sync() {
  if (syncing) return syncing;
  syncing = (async () => {
    if (!state.serverTime) return bootstrap();
    setStatus('syncing');
    try {
      await flushOutbox();
      const d = await api('sync.changes', { since: state.serverTime });
      if (d.reset) { await bootstrap(); return; }   // data was restored from a backup: reload everything
      if (d.changed) Object.entries(d.tables).forEach(([t, list]) => applyRows(t, list));
      state.serverTime = d.serverTime; state.lastSyncAt = Date.now();
      refreshMe(); saveCache(); setStatus('idle');
    } catch (e) { handleSyncError(e); }
  })().finally(() => { syncing = null; });
  return syncing;
}

function handleSyncError(e) {
  if (e instanceof ApiError && e.code === 'OFFLINE') setStatus('offline', e);
  else if (e instanceof ApiError && e.code === 'AUTH') setStatus('idle');
  else setStatus('error', e);
}

let pollTimer = null;
export function startSync() {
  stopSync();
  const tick = () => { if (document.visibilityState === 'visible') sync(); };
  pollTimer = setInterval(tick, POLL_MS);
  document.addEventListener('visibilitychange', tick);
  window.addEventListener('online', tick);
  startSync._cleanup = () => { document.removeEventListener('visibilitychange', tick); window.removeEventListener('online', tick); };
  return sync();
}
export function stopSync() {
  clearInterval(pollTimer); pollTimer = null;
  startSync._cleanup?.(); startSync._cleanup = null;
}

// ---------------------------------------------------------------------------
// Changing data (optimistic: the screen updates first, the server confirms)
// ---------------------------------------------------------------------------

const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = (crypto.getRandomValues(new Uint8Array(1))[0] & 15);
      return (c === 'x' ? r : (r & 3) | 8).toString(16);
    }));

export async function create(table, record) {
  const id = uuid();
  const m = state.tables[table] || (state.tables[table] = new Map());
  m.set(id, { ...record, id, version: 0, _pending: true });
  emit();
  try {
    const saved = await api('data.create', { table, id, record });
    m.set(saved.id, saved); refreshMe(); saveCache(); emit();
    return saved;
  } catch (e) { m.delete(id); emit(); throw e; }
}

/**
 * Saves changes to a record. If it was changed on another device since you
 * opened it, throws ApiError CONFLICT and the screen shows the latest version.
 */
export async function update(table, id, changes, { force = false } = {}) {
  const m = state.tables[table];
  const cur = m?.get(id);
  if (!cur) throw new ApiError('NOT_FOUND', 'That item no longer exists.');
  m.set(id, { ...cur, ...changes, _pending: true }); emit();
  try {
    const saved = await api('data.update', { table, id, version: cur.version, changes, force });
    m.set(id, saved); refreshMe(); saveCache(); emit();
    return saved;
  } catch (e) {
    if (e.code === 'CONFLICT' && e.details?.current) m.set(id, e.details.current);
    else if (e.code === 'NOT_FOUND') m.delete(id);
    else m.set(id, cur);
    refreshMe(); emit();
    throw e;
  }
}

/** Soft delete. Returns a function that undoes it. */
export async function remove(table, id) {
  const m = state.tables[table];
  const cur = m?.get(id);
  if (!cur) return () => {};
  m.delete(id); emit();
  try {
    await api('data.delete', { table, id });
    saveCache();
  } catch (e) { m.set(id, cur); emit(); throw e; }
  return () => restore(table, id);
}

export async function restore(table, id) {
  const r = await api('data.restore', { table, id });
  applyRows(table, [r]); saveCache(); emit();
  return r;
}

// ---------------------------------------------------------------------------
// Lists (supermarkets, categories, meal slots, storage places)
// ---------------------------------------------------------------------------

/** Which fields point at each list — mirrors the server's LIST_REFERENCES. */
export const LIST_REFERENCES = {
  Supermarkets: [['GroceryItems', 'supermarket_id'], ['RecipeIngredients', 'preferred_supermarket_id']],
  Categories: [['Tasks', 'category_id'], ['Events', 'category_id'], ['Notes', 'category_id'],
    ['GroceryItems', 'category_id'], ['PantryItems', 'category_id']],
  MealSlots: [['MealPlan', 'slot_id']],
  StorageLocations: [['PantryItems', 'location_id']],
  Projects: [['Tasks', 'project_id'], ['Ideas', 'project_id']]
};

/** How many records point at a list item, from the copy on this device. */
export function countReferences(table, id) {
  let n = 0;
  (LIST_REFERENCES[table] || []).forEach(([t, f]) => { rows(t).forEach(r => { if (r[f] === id) n++; }); });
  return n;
}

/** Adds several records in one request (e.g. chosen starters). */
export async function createMany(table, records) {
  const items = records.map(record => ({ id: uuid(), record }));
  const m = state.tables[table] || (state.tables[table] = new Map());
  items.forEach(it => m.set(it.id, { ...it.record, id: it.id, version: 0, _pending: true }));
  emit();
  try {
    const saved = await api('data.createMany', { table, records: items });
    applyRows(table, saved); saveCache(); emit();
    return saved;
  } catch (e) { items.forEach(it => m.delete(it.id)); emit(); throw e; }
}

/** Saves a new order: ids in the order they should appear. */
export async function reorder(table, ids) {
  const m = state.tables[table];
  const before = ids.map(id => [id, m.get(id)?.sort_order]);
  ids.forEach((id, i) => { const r = m.get(id); if (r) m.set(id, { ...r, sort_order: i }); });
  emit();
  try { await api('data.reorder', { table, ids }); sync(); }
  catch (e) { before.forEach(([id, so]) => { const r = m.get(id); if (r) m.set(id, { ...r, sort_order: so }); }); emit(); throw e; }
}

/**
 * Deletes a list item. Everything that pointed at it moves to `moveTo`
 * (another item of the same list) or to nothing. Returns an undo function.
 */
export async function removeFromList(table, id, moveTo = null) {
  const res = await api('lists.remove', { table, id, moveTo });
  state.tables[table]?.delete(id);
  res.moved.forEach(mv => {
    const r = state.tables[mv.table]?.get(mv.id);
    if (r) state.tables[mv.table].set(mv.id, { ...r, [mv.field]: moveTo });
  });
  saveCache(); emit(); sync();
  return async () => {
    await api('lists.restore', { table, id, moved: res.moved });
    await sync();
  };
}

// ---------------------------------------------------------------------------
// Tasks and projects
// ---------------------------------------------------------------------------

/** Ticks a task off. For repeating tasks the server creates the next one. */
export async function completeTask(id) {
  const m = state.tables.Tasks; const cur = m?.get(id);
  if (!cur) throw new ApiError('NOT_FOUND', 'That task no longer exists.');
  m.set(id, { ...cur, status: 'done', completed_at: new Date().toISOString(), _pending: true }); emit();
  try {
    const r = await api('tasks.complete', { id, version: cur.version });
    applyRows('Tasks', [r.task].concat(r.next ? [r.next] : []));
    if (r.nextSubtasks?.length) applyRows('Subtasks', r.nextSubtasks);
    if (r.nextReminders?.length) applyRows('Reminders', r.nextReminders);
    saveCache(); emit();
    return r;
  } catch (e) {
    if (e.code === 'CONFLICT' && e.details?.current) m.set(id, e.details.current); else m.set(id, cur);
    emit(); throw e;
  }
}

/** Un-ticks a task (and removes an untouched repeat that ticking created). */
export async function reopenTask(id) {
  const m = state.tables.Tasks; const cur = m?.get(id);
  if (!cur) throw new ApiError('NOT_FOUND', 'That task no longer exists.');
  m.set(id, { ...cur, status: 'open', completed_at: null, _pending: true }); emit();
  try {
    const r = await api('tasks.reopen', { id });
    applyRows('Tasks', [r.task]);
    r.removed.forEach(rid => m.delete(rid));
    saveCache(); emit();
    return r;
  } catch (e) { m.set(id, cur); emit(); throw e; }
}

/** Creates a project (and its tasks) from an idea, or from scratch when ideaId is null. */
export async function projectFromIdea(payload) {
  const r = await api('projects.fromIdea', payload);
  applyRows('Projects', [r.project]);
  applyRows('Tasks', r.tasks);
  if (r.idea) applyRows('Ideas', [r.idea]);
  saveCache(); emit();
  return r;
}

// ---------------------------------------------------------------------------
// Food
// ---------------------------------------------------------------------------

/** Saves a recipe and its ingredients in one request. */
export async function saveRecipe({ id, recipe, ingredients }) {
  const cur = id ? byId('Recipes', id) : null;
  const r = await api('recipes.save', { id: id || undefined, version: cur?.version, recipe, ingredients });
  applyRows('Recipes', [r.recipe]);
  applyRows('RecipeIngredients', r.ingredients);
  const m = state.tables.RecipeIngredients;
  r.removed.forEach(rid => m?.delete(rid));
  saveCache(); emit();
  return r;
}

/** Soft-deletes several records at once. Returns a function that undoes it. */
export async function removeMany(table, ids) {
  if (!ids.length) return async () => {};
  const m = state.tables[table];
  const before = ids.map(id => m?.get(id)).filter(Boolean);
  ids.forEach(id => m?.delete(id)); emit();
  try { await api('data.deleteMany', { table, ids }); saveCache(); }
  catch (e) { before.forEach(r => m.set(r.id, r)); emit(); throw e; }
  return async () => { const back = await api('data.restoreMany', { table, ids }); applyRows(table, back); saveCache(); emit(); };
}

// ---------------------------------------------------------------------------
// Offline changes (grocery ticks): kept on the device, sent when back online
// ---------------------------------------------------------------------------

/**
 * Saves a small change. If there is no connection, the change is kept on this
 * device and sent automatically when you're back online.
 */
export async function updateOrQueue(table, id, changes) {
  const m = state.tables[table];
  const cur = m?.get(id);
  if (!cur) throw new ApiError('NOT_FOUND', 'That item no longer exists.');
  m.set(id, { ...cur, ...changes }); emit();
  if (outbox.length) return queue(table, id, changes);   // keep the order of offline changes
  try {
    const saved = await api('data.update', { table, id, version: cur.version, changes, force: true });
    m.set(id, saved); saveCache(); emit();
    return saved;
  } catch (e) {
    if (e.code === 'OFFLINE') return queue(table, id, changes);
    m.set(id, cur); emit(); throw e;
  }
}

function queue(table, id, changes) {
  const same = outbox.find(o => o.table === table && o.id === id);
  if (same) Object.assign(same.changes, changes); else outbox.push({ table, id, changes: { ...changes }, at: Date.now() });
  saveOutbox(); state.queued = outbox.length;
  const m = state.tables[table]; const cur = m?.get(id);
  if (cur) m.set(id, { ...cur, _queued: true });
  saveCache(); setStatus('offline');
  return null;
}

let flushing = null;
/** Sends waiting offline changes, oldest first. Stops quietly if still offline. */
export function flushOutbox() {
  if (flushing) return flushing;
  flushing = (async () => {
    while (outbox.length) {
      const o = outbox[0];
      try {
        const saved = await api('data.update', { table: o.table, id: o.id, changes: o.changes, force: true });
        outbox.shift(); saveOutbox();
        const m = state.tables[o.table]; if (m) m.set(o.id, saved);
      } catch (e) {
        if (e.code === 'OFFLINE') break;
        outbox.shift(); saveOutbox();   // deleted elsewhere or invalid: drop it
      }
    }
    state.queued = outbox.length; saveCache(); emit();
  })().finally(() => { flushing = null; });
  return flushing;
}

if (typeof window !== 'undefined') window.addEventListener('online', () => { if (outbox.length) flushOutbox().then(() => sync()); });
