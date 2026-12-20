// ME — Fridge & pantry: what you have, which drawer it's in, how long it's
// been there, and what to use soon. Quick to fill in when you put food away.
import { rows, byId, create, update, remove } from './store.js';
import { esc, icon, toast, toastError, openSheet, busy } from './ui.js';
import { today, addDays, diffDays, friendlyDate } from './dates.js';
import { parseIngredientLine, formatQty, normName } from './ingredients.js';
import { foodTabs, categoryOptions, unitDatalist, pref, shopLabel } from './foodutil.js';
import { listItems } from './lists.js';
import { useSoonDays, cookSomethingCard, bindCookSomething, rememberPlace, restockStaples } from './foodloop.js';
import { suggestUseBy, placeFor } from './foodlogic.js';

let filter = '';

/** {label, cls, days} for an expiry date. */
export function expiryInfo(d) {
  if (!d) return null;
  const n = diffDays(d, today());
  if (n < 0) return { label: n === -1 ? 'Expired yesterday' : `Expired ${-n} days ago`, cls: 'exp-bad', days: n };
  if (n === 0) return { label: 'Use today', cls: 'exp-soon', days: n };
  if (n === 1) return { label: 'Use by tomorrow', cls: 'exp-soon', days: n };
  if (n <= useSoonDays()) return { label: `Use within ${n} days`, cls: 'exp-soon', days: n };
  return { label: `Use by ${friendlyDate(d)}`, cls: 'exp-ok', days: n };
}

/** Items expiring within the use-soon window (or already expired), soonest first. */
export const useSoon = () => rows('PantryItems').filter(p => p.expiry_date && diffDays(p.expiry_date, today()) <= useSoonDays())
  .sort((a, b) => a.expiry_date.localeCompare(b.expiry_date));

const places = () => listItems('StorageLocations').filter(l => !l.archived);
const spotsOf = (placeId) => { const l = placeId && byId('StorageLocations', placeId); return Array.isArray(l?.spots) ? l.spots.filter(Boolean) : []; };
/** When it went in: the date you gave, or the day it was added to ME. */
const putIn = (p) => p.added_on || (p.created_at ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date(p.created_at)) : null);

function inFor(p) {
  const d = putIn(p); if (!d) return '';
  const n = diffDays(today(), d);
  return n <= 0 ? 'in today' : n === 1 ? 'in since yesterday' : `in ${n} days`;
}

export function pantryRow(p) {
  const e = expiryInfo(p.expiry_date);
  const bits = [];
  const q = formatQty(p.quantity, p.unit); if (q) bits.push(esc(p.unit ? q : '× ' + q));
  if (e) bits.push(`<span class="${e.cls}">${esc(e.label)}</span>`);
  const inf = inFor(p); if (inf) bits.push(esc(inf));
  if (p.opened_on) bits.push(`opened ${esc(friendlyDate(p.opened_on).toLowerCase())}`);
  if (p.note) bits.push(esc(p.note));
  return `<div class="gitem">
    <button class="gmain" data-popen="${esc(p.id)}"><span class="gname">${esc(p.name)}${p.staple ? ' <span class="badge" title="Staple: goes on the grocery list when it runs out">staple</span>' : ''}</span>
      ${bits.length ? `<span class="gmeta">${bits.join(' · ')}</span>` : ''}</button>
    <button class="btn ghost sm-btn" data-pused="${esc(p.id)}" aria-label="Used: ${esc(p.name)}">${icon('check')} Used</button></div>`;
}

export function bindPantryRows(root) {
  root.querySelectorAll('[data-popen]').forEach(b => b.addEventListener('click', () => openPantryEditor(b.dataset.popen)));
  root.querySelectorAll('[data-pused]').forEach(b => b.addEventListener('click', () => openUsed(b.dataset.pused)));
}

// ---------------------------------------------------------------------------
// Used: one, some, or all gone (staples go back on the grocery list)
// ---------------------------------------------------------------------------
async function allGone(p) {
  try {
    const undo = await remove('PantryItems', p.id);
    const [listed] = await restockStaples([p]);
    toast(listed ? `${p.name} used up, added to grocery${listed.supermarket_id ? ` (${shopLabel(listed.supermarket_id)})` : ''}` : `${p.name} used up`,
      { action: 'Undo', onAction: async () => { try { await undo(); if (listed) await remove('GroceryItems', listed.id); } catch (e) { toastError(e); } } });
  } catch (e) { toastError(e); }
}

async function setLeft(p, left) {
  if (left <= 0) return allGone(p);
  const before = p.quantity;
  try {
    await update('PantryItems', p.id, { quantity: left }, { force: true });
    toast(`${p.name}: ${formatQty(left, p.unit)} left`, { action: 'Undo', onAction: () => update('PantryItems', p.id, { quantity: before }, { force: true }).catch(toastError) });
  } catch (e) { toastError(e); }
}

export function openUsed(id) {
  const p = byId('PantryItems', id); if (!p) return;
  const q = Number(p.quantity);
  const counted = Number.isFinite(q) && q > 1;
  const { sheet, close } = openSheet(`<h2>Used ${esc(p.name)}</h2>
    <p class="muted" style="margin-bottom:12px">${p.quantity != null ? `You have ${esc(formatQty(p.quantity, p.unit))}.` : 'How much is left?'}${p.staple ? ' It\'s a staple, so when it\'s all gone it goes on your grocery list.' : ''}</p>
    <div class="used-opts">
      ${counted && !p.unit ? `<button class="btn block" data-one>Used 1 <span class="muted">(${esc(formatQty(q - 1, p.unit))} left)</span></button>` : ''}
      ${counted && p.unit ? `<button class="btn block" data-half>Used about half <span class="muted">(${esc(formatQty(Math.round(q / 2 * 100) / 100, p.unit))} left)</span></button>` : ''}
      <form class="used-some" id="f-left"><label for="u-left">Some left</label>
        <input class="input sm num" id="u-left" type="number" inputmode="decimal" min="0" step="any" value="${counted ? q - 1 : ''}" aria-label="Amount left">
        <span class="muted">${esc(p.unit || '')}</span><button class="btn" type="submit">Save</button></form>
      <button class="btn danger block" data-gone>${icon('check')} All gone</button>
    </div>
    <button class="btn ghost block" style="margin-top:8px" data-close>Cancel</button>`, { label: `Used ${p.name}` });
  sheet.querySelector('[data-one]')?.addEventListener('click', () => { close(); setLeft(p, q - 1); });
  sheet.querySelector('[data-half]')?.addEventListener('click', () => { close(); setLeft(p, Math.round(q / 2 * 100) / 100); });
  sheet.querySelector('[data-gone]').addEventListener('click', () => { close(); allGone(p); });
  sheet.querySelector('#f-left').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = sheet.querySelector('#u-left').value;
    if (v === '') return;
    close(); setLeft(p, Number(v));
  });
}

// ---------------------------------------------------------------------------
// The screen: a map of your fridge, freezer and cupboards
// ---------------------------------------------------------------------------
export const fridge = {
  title: 'Food', tab: 'food', live: true,
  render(main) {
    const all = rows('PantryItems');
    const pl = places();
    if (filter && filter !== 'soon' && !pl.some(l => l.id === filter)) filter = '';
    const soon = useSoon();
    const sortP = (a, b) => String(a.expiry_date || '9999').localeCompare(String(b.expiry_date || '9999')) || a.name.localeCompare(b.name);
    const unplaced = all.filter(p => !p.location_id || !byId('StorageLocations', p.location_id));
    const placeCards = [...pl.map(l => ({ l, items: all.filter(p => p.location_id === l.id) })), ...(unplaced.length ? [{ l: { id: 'none', name: 'Somewhere else' }, items: unplaced }] : [])]
      .filter(c => c.items.length && (!filter || filter === c.l.id));

    const card = ({ l, items }) => {
      const spots = spotsOf(l.id);
      const groups = [...spots.map(s => [s, items.filter(p => p.spot === s)]), ['', items.filter(p => !p.spot || !spots.includes(p.spot))]].filter(([, x]) => x.length);
      return `<section class="fmap card"><h3 class="fmap-h" aria-level="2">${icon('fridge')} ${esc(l.name)} <span class="muted">${items.length}</span></h3>
        ${groups.map(([s, x]) => `<div class="fspot">${spots.length ? `<div class="fspot-h">${esc(s || (groups.length > 1 ? 'Anywhere' : ''))}</div>` : ''}
          <div class="list flat">${x.slice().sort(sortP).map(pantryRow).join('')}</div></div>`).join('')}</section>`;
    };

    main.innerHTML = `${foodTabs('fridge')}
      <button class="btn primary block fridge-add" data-addfood>${icon('plus')} Put food in</button>
      ${all.length ? `<div class="chips" role="group" aria-label="Filter">
        <button class="chip" data-f="" aria-pressed="${!filter}">All <span class="count">${all.length}</span></button>
        ${soon.length ? `<button class="chip chip-alert" data-f="soon" aria-pressed="${filter === 'soon'}">Use soon <span class="count">${soon.length}</span></button>` : ''}
        ${pl.map(l => { const n = all.filter(p => p.location_id === l.id).length;
          return n ? `<button class="chip" data-f="${esc(l.id)}" aria-pressed="${filter === l.id}">${esc(l.name)} <span class="count">${n}</span></button>` : ''; }).join('')}
      </div>` : ''}
      ${filter ? '' : cookSomethingCard(3)}
      ${filter === 'soon' ? `<section class="fmap card"><h3 class="fmap-h" aria-level="2">Use soon <span class="muted">${soon.length}</span></h3>
          <div class="list flat">${soon.map(pantryRow).join('')}</div></section>` : placeCards.map(card).join('')}
      ${!all.length ? `<div class="card"><div class="empty"><div class="icon">🧊</div><div class="title">Nothing tracked yet</div>
        <p>Tap <strong>Put food in</strong> whenever you put food away: what it is, how much, which drawer, and when to use it by.</p>
        ${pl.length ? '' : '<p style="margin-top:8px"><a href="#/more/lists/storage">Set up your storage places</a> first.</p>'}</div></div>` : ''}
      ${pl.length && !pl.some(l => spotsOf(l.id).length) ? '<p class="hint" style="margin-top:10px">Tip: add drawers and shelves to your fridge in <a href="#/more/lists/storage">More → Storage places</a>.</p>' : ''}`;

    main.querySelectorAll('[data-f]').forEach(b => b.addEventListener('click', () => { filter = b.dataset.f; fridge.render(main); }));
    main.querySelector('[data-addfood]').addEventListener('click', () => openPantryEditor(null));
    bindPantryRows(main); bindCookSomething(main);
  }
};

// ---------------------------------------------------------------------------
// Put food in (new) / edit
// ---------------------------------------------------------------------------
export function openPantryEditor(id, defaults = {}) {
  const p = id ? byId('PantryItems', id) : null;
  const pl = places();
  const d0 = today();
  let place = p ? p.location_id || '' : (defaults.location_id ?? (pref.get('lastPlace', '') || pl.find(l => /fridge|雪櫃|冰箱/i.test(l.name))?.id || pl[0]?.id || ''));
  let spot = p ? p.spot || '' : (defaults.spot ?? pref.get('lastSpot:' + place, ''));
  let expiry = p ? p.expiry_date || '' : '';
  let expiryTouched = !!p;
  const v = p || { name: '', ...defaults };
  const { sheet, close } = openSheet(`
    <h2>${p ? 'Edit item' : 'Put food in'}</h2>
    <form id="f-p" novalidate autocomplete="off">
      <div class="field"><label for="pi-name">Food</label><input class="input" id="pi-name" maxlength="200" value="${esc(v.name)}" ${p ? '' : 'autofocus'} placeholder="e.g. 6 eggs, milk 2L, leftover curry"></div>
      <div class="grid two" style="gap:10px">
        <div class="field"><label for="pi-q">How much</label><input class="input" id="pi-q" type="number" inputmode="decimal" min="0" step="any" value="${v.quantity ?? ''}"></div>
        <div class="field"><label for="pi-u">Unit</label><input class="input" id="pi-u" list="units-pi" maxlength="20" value="${esc(v.unit || '')}" placeholder="e.g. g, pack"></div>
      </div>
      <div class="field"><span class="label">Where</span><div class="chips tight" id="pi-place" role="group" aria-label="Storage place"></div></div>
      <div class="field" id="pi-spot-f"><span class="label">Drawer or shelf</span><div class="chips tight" id="pi-spot" role="group" aria-label="Drawer or shelf"></div></div>
      <div class="field"><label for="pi-exp">Use by</label>
        <div class="chips tight" id="pi-exp-chips"></div>
        <input class="input" id="pi-exp" type="date" value="${esc(expiry)}">
        <p class="hint" id="pi-sugg"></p></div>
      <label class="check"><input type="checkbox" id="pi-staple" ${v.staple ? 'checked' : ''}><span><strong>Staple</strong> <span class="muted">· put it on the grocery list when it runs out</span></span></label>
      <details class="fold" ${p && (p.opened_on || p.note || p.category_id || p.added_on) ? 'open' : ''}><summary>More details</summary>
        <div class="grid two" style="gap:10px;margin-top:8px">
          <div class="field"><label for="pi-in">Put in on</label><input class="input" id="pi-in" type="date" value="${esc(p ? putIn(p) || '' : d0)}"></div>
          <div class="field"><label for="pi-open">Opened on</label><input class="input" id="pi-open" type="date" value="${esc(v.opened_on || '')}"></div></div>
        <div class="grid two" style="gap:10px">
          <div class="field"><label for="pi-cat">Category</label><select class="input" id="pi-cat">${categoryOptions('pantry', v.category_id)}</select></div>
          <div class="field"><label for="pi-note">Note</label><input class="input" id="pi-note" maxlength="200" value="${esc(v.note || '')}"></div></div>
      </details>
      <div class="error-text" id="pi-err" role="alert"></div>
      <div class="btn-row">${p ? `<button class="btn" type="button" data-used>${icon('check')} Used</button>` : '<button class="btn" type="submit" data-another>Add + another</button>'}
        <button class="btn primary" type="submit">${p ? 'Save' : 'Add'}</button></div>
      ${unitDatalist('units-pi')}
    </form>`, { label: p ? 'Edit fridge item' : 'Put food in' });
  const f = sheet.querySelector('#f-p'), $ = (s) => f.querySelector(s);

  const placeName = () => byId('StorageLocations', place)?.name || '';
  const drawPlaces = () => {
    $('#pi-place').innerHTML = pl.map(l => `<button type="button" class="chip" data-place="${esc(l.id)}" aria-pressed="${l.id === place}">${esc(l.name)}</button>`).join('')
      + `<button type="button" class="chip" data-place="" aria-pressed="${!place}">Somewhere else</button>`;
    $('#pi-place').querySelectorAll('[data-place]').forEach(b => b.addEventListener('click', () => {
      place = b.dataset.place; spot = pref.get('lastSpot:' + place, ''); drawPlaces(); drawSpots(); drawExpiry();
    }));
  };
  const drawSpots = () => {
    const spots = spotsOf(place);
    if (spot && !spots.includes(spot)) spot = '';
    $('#pi-spot-f').hidden = !spots.length;
    $('#pi-spot').innerHTML = spots.map(s => `<button type="button" class="chip" data-spot="${esc(s)}" aria-pressed="${s === spot}">${esc(s)}</button>`).join('');
    $('#pi-spot').querySelectorAll('[data-spot]').forEach(b => b.addEventListener('click', () => { spot = spot === b.dataset.spot ? '' : b.dataset.spot; drawSpots(); }));
  };
  let expKey = '';
  const drawExpiry = () => {
    const sugg = suggestUseBy($('#pi-name').value, placeName());
    const opts = [[3, '3 days'], [7, 'A week'], [14, '2 weeks'], [30, 'A month']];
    if (sugg && !opts.some(([n]) => n === sugg.days)) opts.unshift([sugg.days, sugg.days >= 60 ? '3 months' : `${sugg.days} days`]);
    if (!expiryTouched) $('#pi-exp').value = sugg ? addDays(d0, sugg.days) : '';
    const key = JSON.stringify([opts, sugg?.days]);
    // Only rebuild the chips when they change, so a tap that lands as the name box loses focus isn't lost.
    if (key !== expKey) {
      expKey = key;
      $('#pi-exp-chips').innerHTML = opts.map(([n, l]) => `<button type="button" class="chip" data-exp="${addDays(d0, n)}">${l}${sugg && sugg.days === n ? ' ✓' : ''}</button>`).join('')
        + '<button type="button" class="chip" data-exp="">No date</button>';
      $('#pi-exp-chips').querySelectorAll('[data-exp]').forEach(b => b.addEventListener('click', () => { $('#pi-exp').value = b.dataset.exp; expiryTouched = true; drawExpiry(); }));
    }
    $('#pi-sugg').textContent = sugg ? `Suggested: ${sugg.why}. The date on the pack wins.` : '';
    $('#pi-exp-chips').querySelectorAll('[data-exp]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.exp === $('#pi-exp').value)));
  };
  drawPlaces(); drawSpots(); drawExpiry();
  $('#pi-exp').addEventListener('change', () => { expiryTouched = true; drawExpiry(); });

  // Typing "6 eggs" fills the amount; a known food picks its usual place and staple setting.
  $('#pi-name').addEventListener('input', () => { if (!p) drawExpiry(); });
  $('#pi-name').addEventListener('change', () => {
    if (p) return;
    const parsed = parseIngredientLine($('#pi-name').value);
    if (parsed.quantity != null && $('#pi-q').value === '') { $('#pi-q').value = parsed.quantity; $('#pi-u').value = parsed.unit || ''; $('#pi-name').value = parsed.name; }
    const guess = placeFor($('#pi-name').value, pl, pref.get('placeFor', {}));
    if (guess && guess !== place && pref.get('placeFor', {})[normName($('#pi-name').value)]) { place = guess; spot = pref.get('lastSpot:' + place, ''); drawPlaces(); drawSpots(); }
    const spotMem = pref.get('spotFor', {})[normName($('#pi-name').value)];
    if (spotMem && spotMem !== spot && spotsOf(place).includes(spotMem)) { spot = spotMem; drawSpots(); }
    if (rows('PantryItems').some(x => x.staple && normName(x.name) === normName($('#pi-name').value))) $('#pi-staple').checked = true;
    drawExpiry();
  });

  let another = false;
  f.querySelector('[data-another]')?.addEventListener('click', () => { another = true; });
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const btn = e.submitter || f.querySelector('.btn.primary');
    const again = another; another = false;
    let name = $('#pi-name').value.trim();
    if (!name) { $('#pi-err').textContent = 'What are you putting in?'; return; }
    let q = $('#pi-q').value === '' ? null : Number($('#pi-q').value), unit = $('#pi-u').value.trim() || null;
    if (!p && q == null) { const parsed = parseIngredientLine(name); if (parsed.quantity != null) { q = parsed.quantity; unit = unit || parsed.unit; name = parsed.name; } }
    const rec = { name, quantity: Number.isFinite(q) ? q : null, unit, location_id: place || null, spot: spot || null,
      expiry_date: $('#pi-exp').value || null, staple: $('#pi-staple').checked,
      added_on: $('#pi-in').value || (p ? null : d0), opened_on: $('#pi-open').value || null,
      category_id: $('#pi-cat').value || null, note: $('#pi-note').value.trim() || null };
    busy(btn, async () => {
      try {
        rememberPlace(rec.name, rec.location_id);
        if (rec.spot) { const m = pref.get('spotFor', {}); m[normName(rec.name)] = rec.spot; pref.set('spotFor', m); }
        pref.set('lastPlace', rec.location_id || ''); pref.set('lastSpot:' + (rec.location_id || ''), rec.spot || '');
        if (p) { await update('PantryItems', p.id, rec, { force: true }); close(); toast('Saved'); return; }
        await create('PantryItems', rec);
        const where = [byId('StorageLocations', rec.location_id)?.name, rec.spot].filter(Boolean).join(', ');
        if (again) {
          toast(`Added ${rec.name}${where ? ' · ' + where : ''}`);
          ['#pi-name', '#pi-q', '#pi-u', '#pi-note', '#pi-open'].forEach(s => { $(s).value = ''; });
          $('#pi-staple').checked = false; $('#pi-err').textContent = ''; expiryTouched = false; drawExpiry();
          $('#pi-name').focus();
        } else { close(); toast(`Added ${rec.name}${where ? ' · ' + where : ''}`); }
      } catch (ex) { $('#pi-err').textContent = ex.message; }
    });
  });
  sheet.querySelector('[data-used]')?.addEventListener('click', () => { close(); openUsed(p.id); });
}

