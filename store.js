// ME — the in-app copy of your data and how it stays in step with the server.
//
// The Google Sheet is always the source of truth. This module keeps a working
// copy in memory (and a cached copy on the device so the app opens instantly),
// applies your changes straight away, sends them to the server, and pulls in
// changes made on your other devices every 30 seconds while the app is open.

import { api, ApiError } from './api.js';

const CACHE_KEY = 'me.cache.v1';
const POLL_MS = 30000;

const state = {
  me: null,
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
    state.tables = {};
    Object.entries(c.tables || {}).forEach(([t, list]) => { state.tables[t] = new Map(list.map(r => [r.id, r])); });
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
      localStorage.setItem(CACHE_KEY, JSON.stringify({ me: state.me, serverTime: state.serverTime,
        lastSyncAt: state.lastSyncAt, sessionId: state.sessionId, tables }));
    } catch { /* storage full or unavailable: the app still works, it just opens a little slower */ }
  }, 250);
}

export function resetState() {
  Object.assign(state, { me: null, tables: {}, serverTime: null, lastSyncAt: null, status: 'idle', lastError: null, sessionId: null });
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
      const d = await api('sync.changes', { since: state.serverTime });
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
