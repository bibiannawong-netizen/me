// ME — Grocery list: grouped by your supermarkets in your order, big tick
// boxes, a shopping mode that hides what's bought, and one-tap clearing.
import { rows, byId, me, create, update, remove, removeMany, updateOrQueue } from './store.js';
import { esc, icon, toast, toastError, openSheet, busy } from './ui.js';
import { parseIngredientLine, formatQty } from './ingredients.js';
import { foodTabs, shops, shopLabel, shopOptions, categoryOptions, unitDatalist, suggestShop, pref } from './foodutil.js';
import { listItems } from './lists.js';
import { openPutAway } from './foodloop.js';

let shopFilter = '';

function itemMeta(g) {
  const bits = [];
  const q = formatQty(g.quantity, g.unit);
  if (q) bits.push(esc(g.unit ? q : '× ' + q));
  if (g.note) bits.push(esc(g.note));
  const cat = g.category_id && byId('Categories', g.category_id);
  if (cat) bits.push(`<span class="muted">${esc(cat.name)}</span>`);
  if (g.source_type === 'recipe' && g.source_id && byId('Recipes', g.source_id)) bits.push(`<span class="muted">for ${esc(byId('Recipes', g.source_id).title)}</span>`);
  return bits.join(' · ');
}

export function groceryRow(g) {
  return `<div class="gitem ${g.purchased ? 'is-done' : ''}">
    <button class="tick lg" data-gtick="${esc(g.id)}" aria-pressed="${!!g.purchased}" aria-label="${g.purchased ? 'Not bought' : 'Bought'}: ${esc(g.name)}">${g.purchased ? icon('check') : ''}</button>
    <button class="gmain" data-gopen="${esc(g.id)}"><span class="gname">${esc(g.name)}</span>
      ${itemMeta(g) ? `<span class="gmeta">${itemMeta(g)}</span>` : ''}</button></div>`;
}

export function bindGroceryRows(root) {
  root.querySelectorAll('[data-gtick]').forEach(b => b.addEventListener('click', async () => {
    const g = byId('GroceryItems', b.dataset.gtick); if (!g) return;
    const on = !g.purchased;
    try {
      const saved = await updateOrQueue('GroceryItems', g.id, { purchased: on, purchased_at: on ? new Date().toISOString() : null, purchased_by: on ? me()?.id : null });
      if (saved === null && !sessionStorage.getItem('me.offlineTip')) { sessionStorage.setItem('me.offlineTip', '1'); toast('No signal. Ticks are kept on this phone and sent when you\'re back online.', { ms: 6000 }); }
    } catch (e) { toastError(e); }
  }));
  root.querySelectorAll('[data-gopen]').forEach(b => b.addEventListener('click', () => openGroceryEditor(b.dataset.gopen)));
}

const catOrder = () => Object.fromEntries(listItems('Categories', 'grocery').map((c, i) => [c.id, i]));

function sortItems(list) {
  const co = catOrder();
  return list.sort((a, b) => (a.purchased ? 1 : 0) - (b.purchased ? 1 : 0) ||
    (co[a.category_id] ?? 999) - (co[b.category_id] ?? 999) || String(a.created_at).localeCompare(String(b.created_at)));
}

export const grocery = {
  title: 'Food', tab: 'food', live: true,
  render(main) {
    const shopping = pref.get('shoppingMode', false);
    const all = rows('GroceryItems');
    const left = all.filter(g => !g.purchased);
    const bought = all.filter(g => g.purchased);
    const shopList = shops();
    if (shopFilter && !shopList.some(s => s.id === shopFilter) && shopFilter !== 'none') shopFilter = '';
    const groups = [...shopList.map(s => ({ id: s.id, label: shopLabel(s.id), items: all.filter(g => g.supermarket_id === s.id) })),
      { id: 'none', label: 'Any shop', items: all.filter(g => !g.supermarket_id || !byId('Supermarkets', g.supermarket_id)) }]
      .filter(gr => gr.items.length && (!shopFilter || shopFilter === gr.id));
    const lastShop = pref.get('lastShop', '');

    main.innerHTML = `${foodTabs('grocery')}
      <form class="quickadd" id="g-qa" autocomplete="off">
        <input class="input" id="g-qa-name" placeholder="Add an item" aria-label="New grocery item" maxlength="200">
        <select class="input sm g-shop" id="g-qa-shop" aria-label="Shop">${shopOptions(shopFilter && shopFilter !== 'none' ? shopFilter : lastShop, { none: 'Any shop' })}</select>
        <button class="btn primary" type="submit" aria-label="Add item">${icon('plus')}</button></form>
      <div class="g-bar">
        <label class="check sm"><input type="checkbox" id="g-mode" ${shopping ? 'checked' : ''}><span>Shopping mode</span></label>
        <span class="muted">${left.length} to buy</span></div>
      ${all.length ? `<div class="chips" role="group" aria-label="Filter by shop">
        <button class="chip" data-shop="" aria-pressed="${!shopFilter}">All <span class="count">${left.length}</span></button>
        ${[...shopList, { id: 'none', name: 'Any shop' }].map(s => {
          const n = left.filter(g => s.id === 'none' ? (!g.supermarket_id || !byId('Supermarkets', g.supermarket_id)) : g.supermarket_id === s.id).length;
          return n ? `<button class="chip" data-shop="${esc(s.id)}" aria-pressed="${shopFilter === s.id}">${esc(s.id === 'none' ? 'Any shop' : shopLabel(s.id))} <span class="count">${n}</span></button>` : '';
        }).join('')}</div>` : ''}
      ${groups.map(gr => {
        const items = sortItems(gr.items.slice()).filter(g => !shopping || !g.purchased);
        const n = gr.items.filter(g => !g.purchased).length;
        if (!items.length) return '';
        return `<section class="gshop"><h3 class="gshop-head" aria-level="2">${esc(gr.label)} <span class="muted">${n ? `${n} left` : 'all bought'}</span></h3>
          <div class="list">${items.map(groceryRow).join('')}</div></section>`;
      }).join('')}
      ${!all.length ? `<div class="card"><div class="empty"><div class="icon">🛒</div><div class="title">Your list is empty</div>
        <p>Add items above, or from a recipe's ingredients.</p>
        ${shopList.length ? '' : '<p style="margin-top:8px"><a href="#/more/lists/supermarkets">Set up your supermarkets</a> to group the list by shop.</p>'}</div></div>` : ''}
      ${all.length && !left.length ? '<div class="card" style="margin-top:12px"><p class="muted">Everything is bought. 🎉</p></div>' : ''}
      ${bought.length ? `<button class="btn primary block" style="margin-top:14px" data-putaway>${icon('fridge')} Put away ${bought.length} bought item${bought.length === 1 ? '' : 's'}</button>` : ''}
      ${bought.length ? `<button class="btn block" style="margin-top:8px" data-clear>${icon('trash')} Clear ${bought.length} bought item${bought.length === 1 ? '' : 's'}</button>` : ''}
      ${unitDatalist('units-g')}`;

    main.querySelector('#g-mode').addEventListener('change', (e) => { pref.set('shoppingMode', e.target.checked); grocery.render(main); });
    main.querySelectorAll('[data-shop]').forEach(b => b.addEventListener('click', () => { shopFilter = b.dataset.shop; grocery.render(main); }));
    const qa = main.querySelector('#g-qa');
    qa.addEventListener('submit', async (e) => {
      e.preventDefault();
      const inp = qa.querySelector('#g-qa-name');
      const text = inp.value.trim(); if (!text) return;
      const p = parseIngredientLine(text);
      const chosen = qa.querySelector('#g-qa-shop').value;
      const shop = chosen || suggestShop(p.name) || null;
      pref.set('lastShop', chosen);
      inp.value = '';
      try {
        await create('GroceryItems', { name: p.name, quantity: p.quantity, unit: p.unit, note: p.note, supermarket_id: shop, purchased: false, source_type: 'manual' });
        if (!chosen && shop) toast(`Added to ${shopLabel(shop)}, where you bought it last time`);
        main.querySelector('#g-qa-name')?.focus();
      } catch (err) { inp.value = text; toastError(err); }
    });
    main.querySelector('[data-putaway]')?.addEventListener('click', openPutAway);
    main.querySelector('[data-clear]')?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
      try {
        const ids = rows('GroceryItems').filter(g => g.purchased).map(g => g.id);
        const undo = await removeMany('GroceryItems', ids);
        toast(`Cleared ${ids.length} bought item${ids.length === 1 ? '' : 's'}`, { action: 'Undo', onAction: () => undo().catch(toastError) });
      } catch (err) { toastError(err); }
    }));
    bindGroceryRows(main);
  }
};

export function openGroceryEditor(id, defaults = {}) {
  const g = id ? byId('GroceryItems', id) : null;
  const v = g || { name: '', purchased: false, supermarket_id: pref.get('lastShop', '') || null, ...defaults };
  const { sheet, close } = openSheet(`
    <h2>${g ? 'Edit item' : 'Add to grocery list'}</h2>
    <form id="f-g" novalidate>
      <div class="field"><label for="gi-name">Item</label><input class="input" id="gi-name" maxlength="200" value="${esc(v.name)}" ${g ? '' : 'autofocus'} autocomplete="off"></div>
      <div class="grid two" style="gap:10px">
        <div class="field"><label for="gi-q">Quantity</label><input class="input" id="gi-q" type="number" inputmode="decimal" min="0" step="any" value="${v.quantity ?? ''}"></div>
        <div class="field"><label for="gi-u">Unit</label><input class="input" id="gi-u" list="units-gi" maxlength="20" value="${esc(v.unit || '')}" placeholder="e.g. g, pack"></div>
      </div>
      <div class="field"><label for="gi-note">Note (optional)</label><input class="input" id="gi-note" maxlength="200" value="${esc(v.note || '')}" placeholder="e.g. the big one, organic"></div>
      <div class="grid two" style="gap:10px">
        <div class="field"><label for="gi-shop">Shop</label><select class="input" id="gi-shop">${shopOptions(v.supermarket_id, { none: 'Any shop' })}</select></div>
        <div class="field"><label for="gi-cat">Category</label><select class="input" id="gi-cat">${categoryOptions('grocery', v.category_id)}</select></div>
      </div>
      ${g ? `<label class="check"><input type="checkbox" id="gi-bought" ${g.purchased ? 'checked' : ''}><span>Bought</span></label>` : ''}
      <div class="error-text" id="gi-err" role="alert"></div>
      <div class="btn-row">${g ? `<button class="btn" type="button" data-del>${icon('trash')} Delete</button>` : '<button class="btn" type="button" data-close>Cancel</button>'}
        <button class="btn primary" type="submit">${g ? 'Save' : 'Add'}</button></div>
      ${unitDatalist('units-gi')}
    </form>`, { label: g ? 'Edit grocery item' : 'Add grocery item' });
  const f = sheet.querySelector('#f-g'), $ = (s) => f.querySelector(s);
  if (!g) $('#gi-name').addEventListener('change', () => { if (!$('#gi-shop').value) { const s = suggestShop($('#gi-name').value); if (s) $('#gi-shop').value = s; } });
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#gi-name').value.trim();
    if (!name) { $('#gi-err').textContent = 'What do you need?'; return; }
    const q = $('#gi-q').value === '' ? null : Number($('#gi-q').value);
    const rec = { name, quantity: Number.isFinite(q) ? q : null, unit: $('#gi-u').value.trim() || null, note: $('#gi-note').value.trim() || null,
      supermarket_id: $('#gi-shop').value || null, category_id: $('#gi-cat').value || null };
    if (g) { const b = $('#gi-bought').checked; if (b !== !!g.purchased) Object.assign(rec, { purchased: b, purchased_at: b ? new Date().toISOString() : null }); }
    busy(f.querySelector('[type=submit]'), async () => {
      try {
        if (g) await update('GroceryItems', g.id, rec, { force: true });
        else { await create('GroceryItems', { ...rec, purchased: false, source_type: 'manual' }); pref.set('lastShop', rec.supermarket_id || ''); }
        close(); toast(g ? 'Saved' : 'Added to your list');
      } catch (ex) { $('#gi-err').textContent = ex.message; }
    });
  });
  sheet.querySelector('[data-del]')?.addEventListener('click', async () => {
    close();
    try { const undo = await remove('GroceryItems', g.id); toast(`Removed “${g.name}”`, { action: 'Undo', onAction: () => undo().catch(toastError) }); }
    catch (e) { toastError(e); }
  });
}
