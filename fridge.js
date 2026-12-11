// ME — Fridge & pantry: what you have, where it is, and what to use soon.
import { rows, byId, create, update, remove } from './store.js';
import { esc, icon, toast, toastError, openSheet, busy } from './ui.js';
import { today, addDays, diffDays, friendlyDate } from './dates.js';
import { parseIngredientLine, formatQty } from './ingredients.js';
import { foodTabs, categoryOptions, unitDatalist, pref } from './foodutil.js';
import { listItems } from './lists.js';
import { useSoonDays, cookSomethingCard, bindCookSomething, rememberPlace } from './foodloop.js';

let filter = '';

/** {label, cls, days} for an expiry date. */
export function expiryInfo(d) {
  if (!d) return null;
  const n = diffDays(d, today());
  if (n < 0) return { label: n === -1 ? 'Expired yesterday' : `Expired ${-n} days ago`, cls: 'exp-bad', days: n };
  if (n === 0) return { label: 'Use today', cls: 'exp-soon', days: n };
  if (n === 1) return { label: 'Use by tomorrow', cls: 'exp-soon', days: n };
  if (n <= useSoonDays()) return { label: `Use within ${n} days`, cls: 'exp-soon', days: n };
  return { label: `Best before ${friendlyDate(d)}`, cls: 'exp-ok', days: n };
}

/** Items expiring within USE_SOON_DAYS (or already expired), soonest first. */
export const useSoon = () => rows('PantryItems').filter(p => p.expiry_date && diffDays(p.expiry_date, today()) <= useSoonDays())
  .sort((a, b) => a.expiry_date.localeCompare(b.expiry_date));

const places = () => listItems('StorageLocations').filter(l => !l.archived);

export function pantryRow(p) {
  const e = expiryInfo(p.expiry_date);
  const bits = [];
  const q = formatQty(p.quantity, p.unit); if (q) bits.push(esc(q));
  if (e) bits.push(`<span class="${e.cls}">${esc(e.label)}</span>`);
  if (p.opened_on) bits.push(`opened ${esc(friendlyDate(p.opened_on).toLowerCase())}`);
  if (p.note) bits.push(esc(p.note));
  return `<div class="gitem">
    <button class="gmain" data-popen="${esc(p.id)}"><span class="gname">${esc(p.name)}</span>${bits.length ? `<span class="gmeta">${bits.join(' · ')}</span>` : ''}</button>
    <button class="btn ghost sm-btn" data-pused="${esc(p.id)}" aria-label="Used up: ${esc(p.name)}">${icon('check')} Used</button></div>`;
}

export function bindPantryRows(root) {
  root.querySelectorAll('[data-popen]').forEach(b => b.addEventListener('click', () => openPantryEditor(b.dataset.popen)));
  root.querySelectorAll('[data-pused]').forEach(b => b.addEventListener('click', async () => {
    const p = byId('PantryItems', b.dataset.pused); if (!p) return;
    try { const undo = await remove('PantryItems', p.id); toast(`${p.name} used up`, { action: 'Undo', onAction: () => undo().catch(toastError) }); }
    catch (e) { toastError(e); }
  }));
}

export const fridge = {
  title: 'Food', tab: 'food', live: true,
  render(main) {
    const all = rows('PantryItems');
    const pl = places();
    if (filter && filter !== 'soon' && filter !== 'none' && !pl.some(l => l.id === filter)) filter = '';
    const soon = useSoon();
    const sortP = (a, b) => String(a.expiry_date || '9999').localeCompare(String(b.expiry_date || '9999')) || a.name.localeCompare(b.name);
    const groups = filter === 'soon' ? [{ id: 'soon', label: 'Use soon', items: soon }]
      : [...pl.map(l => ({ id: l.id, label: l.name, items: all.filter(p => p.location_id === l.id) })),
        { id: 'none', label: 'Somewhere else', items: all.filter(p => !p.location_id || !byId('StorageLocations', p.location_id)) }]
        .filter(g => g.items.length && (!filter || filter === g.id));
    const last = pref.get('lastPlace', '') || pl[0]?.id || '';

    main.innerHTML = `${foodTabs('fridge')}
      <form class="quickadd" id="p-qa" autocomplete="off">
        <input class="input" id="p-qa-name" placeholder="Add food you have" aria-label="New fridge or pantry item" maxlength="200">
        <select class="input sm g-shop" id="p-qa-place" aria-label="Where it's kept">
          <option value="">Somewhere</option>${pl.map(l => `<option value="${esc(l.id)}" ${l.id === last ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select>
        <button class="btn primary" type="submit" aria-label="Add">${icon('plus')}</button></form>
      ${all.length ? `<div class="chips" role="group" aria-label="Filter">
        <button class="chip" data-f="" aria-pressed="${!filter}">All <span class="count">${all.length}</span></button>
        ${soon.length ? `<button class="chip chip-alert" data-f="soon" aria-pressed="${filter === 'soon'}">Use soon <span class="count">${soon.length}</span></button>` : ''}
        ${pl.map(l => { const n = all.filter(p => p.location_id === l.id).length;
          return n ? `<button class="chip" data-f="${esc(l.id)}" aria-pressed="${filter === l.id}">${esc(l.name)} <span class="count">${n}</span></button>` : ''; }).join('')}
      </div>` : ''}
      ${filter ? '' : cookSomethingCard(3)}
      ${groups.map(g => `<section class="gshop"><h3 class="gshop-head" aria-level="2">${esc(g.label)} <span class="muted">${g.items.length}</span></h3>
        <div class="list">${g.items.slice().sort(sortP).map(pantryRow).join('')}</div></section>`).join('')}
      ${!all.length ? `<div class="card"><div class="empty"><div class="icon">🧊</div><div class="title">Nothing tracked yet</div>
        <p>Add what's in your fridge, freezer and cupboards, with expiry dates, and ME will tell you what to use soon.</p>
        ${pl.length ? '' : '<p style="margin-top:8px"><a href="#/more/lists/storage">Set up your storage places</a> first.</p>'}</div></div>` : ''}`;

    main.querySelectorAll('[data-f]').forEach(b => b.addEventListener('click', () => { filter = b.dataset.f; fridge.render(main); }));
    const qa = main.querySelector('#p-qa');
    qa.addEventListener('submit', async (e) => {
      e.preventDefault();
      const inp = qa.querySelector('#p-qa-name'); const text = inp.value.trim(); if (!text) return;
      const p = parseIngredientLine(text);
      const place = qa.querySelector('#p-qa-place').value || null;
      pref.set('lastPlace', place || '');
      inp.value = '';
      try {
        const saved = await create('PantryItems', { name: p.name, quantity: p.quantity, unit: p.unit, note: p.note, location_id: place });
        rememberPlace(saved.name, place);
        toast(`Added ${saved.name}`, { action: 'Add expiry date', onAction: () => openPantryEditor(saved.id) });
        main.querySelector('#p-qa-name')?.focus();
      } catch (err) { inp.value = text; toastError(err); }
    });
    bindPantryRows(main); bindCookSomething(main);
  }
};

export function openPantryEditor(id, defaults = {}) {
  const p = id ? byId('PantryItems', id) : null;
  const v = p || { name: '', location_id: pref.get('lastPlace', '') || places()[0]?.id || null, ...defaults };
  const d0 = today();
  const { sheet, close } = openSheet(`
    <h2>${p ? 'Edit item' : 'Add to fridge & pantry'}</h2>
    <form id="f-p" novalidate>
      <div class="field"><label for="pi-name">Food</label><input class="input" id="pi-name" maxlength="200" value="${esc(v.name)}" ${p ? '' : 'autofocus'} autocomplete="off"></div>
      <div class="grid two" style="gap:10px">
        <div class="field"><label for="pi-q">Quantity</label><input class="input" id="pi-q" type="number" inputmode="decimal" min="0" step="any" value="${v.quantity ?? ''}"></div>
        <div class="field"><label for="pi-u">Unit</label><input class="input" id="pi-u" list="units-pi" maxlength="20" value="${esc(v.unit || '')}"></div>
      </div>
      <div class="grid two" style="gap:10px">
        <div class="field"><label for="pi-loc">Kept in</label><select class="input" id="pi-loc"><option value="">Somewhere</option>
          ${places().map(l => `<option value="${esc(l.id)}" ${l.id === v.location_id ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div>
        <div class="field"><label for="pi-cat">Category</label><select class="input" id="pi-cat">${categoryOptions('pantry', v.category_id)}</select></div>
      </div>
      <div class="field"><label for="pi-exp">Use by / best before</label>
        <div class="chips tight">${[[3, 'In 3 days'], [7, 'In a week'], [14, 'In 2 weeks'], [30, 'In a month']].map(([n, l]) =>
          `<button type="button" class="chip" data-exp="${addDays(d0, n)}">${l}</button>`).join('')}<button type="button" class="chip" data-exp="">None</button></div>
        <input class="input" id="pi-exp" type="date" value="${esc(v.expiry_date || '')}"></div>
      <div class="field"><label for="pi-open">Opened on (optional)</label>
        <div class="grid two" style="gap:10px"><input class="input" id="pi-open" type="date" value="${esc(v.opened_on || '')}">
          <button type="button" class="btn" data-open-today>Opened today</button></div></div>
      <div class="field"><label for="pi-note">Note (optional)</label><input class="input" id="pi-note" maxlength="200" value="${esc(v.note || '')}"></div>
      <div class="error-text" id="pi-err" role="alert"></div>
      <div class="btn-row">${p ? `<button class="btn" type="button" data-del>${icon('check')} Used up</button>` : '<button class="btn" type="button" data-close>Cancel</button>'}
        <button class="btn primary" type="submit">${p ? 'Save' : 'Add'}</button></div>
      ${unitDatalist('units-pi')}
    </form>`, { label: p ? 'Edit fridge item' : 'Add fridge item' });
  const f = sheet.querySelector('#f-p'), $ = (s) => f.querySelector(s);
  f.querySelectorAll('[data-exp]').forEach(b => b.addEventListener('click', () => { $('#pi-exp').value = b.dataset.exp; }));
  f.querySelector('[data-open-today]').addEventListener('click', () => { $('#pi-open').value = d0; });
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#pi-name').value.trim();
    if (!name) { $('#pi-err').textContent = 'What is it?'; return; }
    const q = $('#pi-q').value === '' ? null : Number($('#pi-q').value);
    const rec = { name, quantity: Number.isFinite(q) ? q : null, unit: $('#pi-u').value.trim() || null, location_id: $('#pi-loc').value || null,
      category_id: $('#pi-cat').value || null, expiry_date: $('#pi-exp').value || null, opened_on: $('#pi-open').value || null, note: $('#pi-note').value.trim() || null };
    busy(f.querySelector('[type=submit]'), async () => {
      try {
        rememberPlace(rec.name, rec.location_id);
        if (p) await update('PantryItems', p.id, rec, { force: true });
        else { await create('PantryItems', rec); pref.set('lastPlace', rec.location_id || ''); }
        close(); toast(p ? 'Saved' : 'Added');
      } catch (ex) { $('#pi-err').textContent = ex.message; }
    });
  });
  sheet.querySelector('[data-del]')?.addEventListener('click', async () => {
    close();
    try { const undo = await remove('PantryItems', p.id); toast(`${p.name} used up`, { action: 'Undo', onAction: () => undo().catch(toastError) }); }
    catch (e) { toastError(e); }
  });
}
