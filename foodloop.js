// ME — the connected food screens: "What do we need?" from the meal plan,
// "Put away" after shopping, "Use up" after cooking, and "Cook something".
import { rows, byId, createMany, update, removeMany } from './store.js';
import { esc, icon, toast, toastError, openSheet, busy } from './ui.js';
import { today, addDays, endOfWeek, startOfWeek, friendlyDate } from './dates.js';
import { formatQty, normName } from './ingredients.js';
import { neededFor, classifyNeeds, placeFor, cookedUsage, rankRecipes } from './foodlogic.js';
import { shopOptions, suggestShop, pref } from './foodutil.js';
import { listItems } from './lists.js';
import { notifySettings } from './reminders.js';

export const useSoonDays = () => Math.max(1, Number(notifySettings().food?.useSoonDays) || 3);
const places = () => listItems('StorageLocations').filter(l => !l.archived);
/** Puts used-up staples back on the grocery list (skipping ones already there). Returns the new grocery items. */
export async function restockStaples(items) {
  const open = new Set(rows('GroceryItems').filter(g => !g.purchased).map(g => normName(g.name)));
  const add = [];
  for (const p of items) {
    if (!p?.staple || open.has(normName(p.name))) continue;
    open.add(normName(p.name));
    add.push({ name: p.name, quantity: p.quantity ?? null, unit: p.unit || null, supermarket_id: suggestShop(p.name) || null,
      purchased: false, source_type: 'pantry', source_id: p.id });
  }
  return add.length ? createMany('GroceryItems', add) : [];
}

export function rememberPlace(name, placeId) {
  if (!name || !placeId) return;
  const m = pref.get('placeFor', {}); m[normName(name)] = placeId; pref.set('placeFor', m);
}

// ---------------------------------------------------------------------------
// 1. What do we need?
// ---------------------------------------------------------------------------
const RANGES = () => {
  const t = today(), ew = endOfWeek(t), nw = addDays(startOfWeek(t), 7);
  return [['rest', 'Rest of this week', t, ew], ['seven', 'Next 7 days', t, addDays(t, 6)], ['next', 'Next week', nw, addDays(nw, 6)]];
};

export function openNeeds(rangeKey = 'rest') {
  const ranges = RANGES();
  const [key, , from, to] = ranges.find(r => r[0] === rangeKey) || ranges[0];
  const needs = classifyNeeds(neededFor({ meals: rows('MealPlan'), recipes: rows('Recipes'), ingredients: rows('RecipeIngredients') }, from, to),
    rows('PantryItems'), rows('GroceryItems'));
  const items = needs.map(n => ({ ...n, on: n.group === 'buy' && !n.optional, shop: n.shop || suggestShop(n.name) || '' }));
  const planned = rows('MealPlan').filter(m => m.date >= from && m.date <= to && !m.cooked_at);
  const noRecipe = planned.filter(m => !m.recipe_id || !byId('Recipes', m.recipe_id)).length;
  const group = (g, title, hint) => {
    const list = items.map((x, k) => [x, k]).filter(([x]) => x.group === g);
    if (!list.length) return '';
    return `<div class="section-title">${esc(title)} <span class="muted">${list.length}</span></div>
      ${hint ? `<p class="hint" style="margin:-4px 2px 8px">${esc(hint)}</p>` : ''}
      <div class="list">${list.map(([x, k]) => `<div class="row add-ing">
        <label class="check"><input type="checkbox" data-on="${k}" ${x.on ? 'checked' : ''}><span><strong>${esc(x.name)}</strong>
          ${x.quantity != null || x.unit ? ` <span class="muted">${esc(formatQty(x.quantity, x.unit))}</span>` : ''}
          <br><span class="hint" style="margin:0">${esc(x.meals.join(', '))}${x.optional ? ' · optional' : ''}${x.match && g === 'have' ? ` · you have: ${x.match.name}${x.match.quantity != null ? ' (' + formatQty(x.match.quantity, x.match.unit) + ')' : ''}` : ''}${x.match && g === 'listed' ? ' · on your list' : ''}</span></span></label>
        <select class="input sm" data-shop="${k}" aria-label="Shop for ${esc(x.name)}">${shopOptions(x.shop, { none: 'Any shop' })}</select></div>`).join('')}</div>`;
  };
  const { sheet, close } = openSheet(`<h2>What do we need?</h2>
    <div class="chips tight" role="group" aria-label="Which days">${ranges.map(([k, l]) => `<button class="chip" data-range="${k}" aria-pressed="${k === key}">${esc(l)}</button>`).join('')}</div>
    <p class="muted" style="margin-bottom:6px">${esc(friendlyDate(from))} to ${esc(/^(Today|Tomorrow)$/.test(friendlyDate(to)) ? friendlyDate(to).toLowerCase() : friendlyDate(to))}: ${planned.length} meal${planned.length === 1 ? '' : 's'} planned${noRecipe ? `, ${noRecipe} without a recipe` : ''}.</p>
    ${items.length ? group('buy', 'Need to buy', '') + group('have', 'Probably have', 'Found in your fridge or pantry. Tick anything you need more of.') + group('listed', 'Already on the list', '')
      : `<div class="card"><div class="empty"><div class="icon">🧺</div><div class="title">Nothing to add</div>
        <p>${planned.length ? 'The meals planned for these days have no recipe ingredients.' : 'No meals planned for these days yet.'}</p></div></div>`}
    <div class="btn-row" style="margin-top:14px"><button class="btn" data-close>Close</button>
      ${items.length ? '<button class="btn primary" data-go>Add to grocery list</button>' : ''}</div>`, { label: 'What do we need?' });
  sheet.querySelectorAll('[data-range]').forEach(b => b.addEventListener('click', () => { close(); openNeeds(b.dataset.range); }));
  sheet.querySelectorAll('[data-on]').forEach(c => c.addEventListener('change', () => { items[Number(c.dataset.on)].on = c.checked; }));
  sheet.querySelectorAll('[data-shop]').forEach(s => s.addEventListener('change', () => { items[Number(s.dataset.shop)].shop = s.value; }));
  sheet.querySelector('[data-go]')?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const pick = items.filter(x => x.on);
    if (!pick.length) { toast('Nothing ticked'); return; }
    try {
      await createMany('GroceryItems', pick.map(x => ({ name: x.name, quantity: x.quantity, unit: x.unit, supermarket_id: x.shop || null,
        note: x.meals.length ? `for ${x.meals.join(', ')}`.slice(0, 200) : null, purchased: false, source_type: 'meal', source_id: x.mealIds[0] })));
      close();
      toast(`Added ${pick.length} item${pick.length === 1 ? '' : 's'} to your grocery list`, { action: 'View', onAction: () => { location.hash = '#/food/grocery'; } });
    } catch (ex) { toastError(ex); }
  }));
}

// ---------------------------------------------------------------------------
// 2. Put away what you bought
// ---------------------------------------------------------------------------
export function openPutAway() {
  const pl = places();
  const memory = pref.get('placeFor', {});
  const items = rows('GroceryItems').filter(g => g.purchased).map(g => ({ g, on: true, place: placeFor(g.name, pl, memory) || '', expiry: '' }));
  const d0 = today();
  const { sheet, close } = openSheet(`<h2>Put away</h2>
    <p class="muted" style="margin-bottom:10px">These move from your grocery list to your fridge and pantry. Add a use-by date to anything that goes off.</p>
    ${pl.length ? '' : '<p class="hint"><a href="#/more/lists/storage" data-close>Set up storage places</a> (fridge, freezer, cupboard…) to say where things go.</p>'}
    <div class="list">${items.map((x, k) => `<div class="row putaway">
      <label class="check"><input type="checkbox" data-on="${k}" checked><span><strong>${esc(x.g.name)}</strong>
        ${x.g.quantity != null || x.g.unit ? ` <span class="muted">${esc(formatQty(x.g.quantity, x.g.unit))}</span>` : ''}</span></label>
      <div class="putaway-ctl">
        <select class="input sm" data-place="${k}" aria-label="Where ${esc(x.g.name)} goes"><option value="">Somewhere</option>
          ${pl.map(l => `<option value="${esc(l.id)}" ${l.id === x.place ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select>
        <input class="input sm" type="date" data-exp="${k}" aria-label="Use by for ${esc(x.g.name)}" min="${d0}">
      </div></div>`).join('')}</div>
    <p class="hint">Unticked items are simply cleared from the list.</p>
    <div class="btn-row" style="margin-top:12px"><button class="btn" data-close>Cancel</button><button class="btn primary" data-go>Put away</button></div>`, { label: 'Put away' });
  sheet.querySelectorAll('[data-on]').forEach(c => c.addEventListener('change', () => { items[Number(c.dataset.on)].on = c.checked; }));
  sheet.querySelectorAll('[data-place]').forEach(s => s.addEventListener('change', () => { items[Number(s.dataset.place)].place = s.value; }));
  sheet.querySelectorAll('[data-exp]').forEach(s => s.addEventListener('change', () => { items[Number(s.dataset.exp)].expiry = s.value; }));
  sheet.querySelector('[data-go]').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    try {
      const keep = items.filter(x => x.on);
      const spotFor = pref.get('spotFor', {});
      const made = keep.length ? await createMany('PantryItems', keep.map(x => {
        const spots = byId('StorageLocations', x.place)?.spots || [];
        const spot = spotFor[normName(x.g.name)];
        return { name: x.g.name, quantity: x.g.quantity, unit: x.g.unit, location_id: x.place || null, expiry_date: x.expiry || null,
          spot: spot && spots.includes(spot) ? spot : null, added_on: today(), staple: x.g.source_type === 'pantry',
          note: x.g.note && !/^for /.test(x.g.note) ? x.g.note : null };
      })) : [];
      keep.forEach(x => rememberPlace(x.g.name, x.place));
      const undoList = await removeMany('GroceryItems', items.map(x => x.g.id));
      close();
      toast(`Put away ${keep.length} item${keep.length === 1 ? '' : 's'}`, { action: 'Undo', onAction: async () => {
        try { if (made.length) await removeMany('PantryItems', made.map(m => m.id)); await undoList(); } catch (ex) { toastError(ex); }
      } });
    } catch (ex) { toastError(ex); }
  }));
}

// ---------------------------------------------------------------------------
// 3. After cooking: what did it use up?
// ---------------------------------------------------------------------------
export function openUseUp(mealId) {
  const m = byId('MealPlan', mealId);
  const r = m?.recipe_id && byId('Recipes', m.recipe_id);
  if (!r) return;
  const factor = m.servings && r.servings ? m.servings / r.servings : 1;
  const ings = rows('RecipeIngredients').filter(i => i.recipe_id === r.id);
  const sugg = cookedUsage(ings, rows('PantryItems'), factor);
  if (!sugg.length) return;
  const { sheet, close } = openSheet(`<h2>Update your fridge?</h2>
    <p class="muted" style="margin-bottom:10px">${esc(r.title)} used these. Check what's left.</p>
    <div class="list">${sugg.map((s, k) => `<div class="row useup">
      <span class="body"><span class="title">${esc(s.pantry.name)}</span>
        <span class="sub" style="display:block">had ${esc(s.pantry.quantity != null ? formatQty(s.pantry.quantity, s.pantry.unit) : 'some')} · recipe uses ${esc(s.ingredient.quantity != null ? formatQty(s.ingredient.quantity * factor, s.ingredient.unit) : 'some')}</span></span>
      <select class="input sm" data-act="${k}" aria-label="What's left of ${esc(s.pantry.name)}">
        <option value="used" ${s.action === 'used' ? 'selected' : ''}>All used</option>
        <option value="reduce" ${s.action === 'reduce' ? 'selected' : ''}>Some left</option>
        <option value="keep" ${s.action === 'keep' ? 'selected' : ''}>No change</option></select>
      <input class="input sm num" type="number" min="0" step="any" data-left="${k}" value="${s.newQty ?? ''}" aria-label="Amount left" ${s.action === 'reduce' ? '' : 'hidden'}>
      ${s.pantry.unit ? `<span class="muted" data-unit="${k}" ${s.action === 'reduce' ? '' : 'hidden'}>${esc(s.pantry.unit)}</span>` : ''}</div>`).join('')}</div>
    <div class="btn-row" style="margin-top:12px"><button class="btn" data-close>Skip</button><button class="btn primary" data-go>Update fridge</button></div>`, { label: 'Update your fridge' });
  sheet.querySelectorAll('[data-act]').forEach(s => s.addEventListener('change', () => {
    const k = Number(s.dataset.act); sugg[k].action = s.value;
    sheet.querySelector(`[data-left="${k}"]`).hidden = s.value !== 'reduce';
    const u = sheet.querySelector(`[data-unit="${k}"]`); if (u) u.hidden = s.value !== 'reduce';
  }));
  sheet.querySelectorAll('[data-left]').forEach(i => i.addEventListener('input', () => { sugg[Number(i.dataset.left)].newQty = i.value === '' ? null : Number(i.value); }));
  sheet.querySelector('[data-go]').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    try {
      const gone = sugg.filter(s => s.action === 'used' || (s.action === 'reduce' && s.newQty != null && s.newQty <= 0));
      const less = sugg.filter(s => s.action === 'reduce' && s.newQty != null && s.newQty > 0);
      const before = less.map(s => [s.pantry.id, s.pantry.quantity]);
      for (const s of less) await update('PantryItems', s.pantry.id, { quantity: s.newQty }, { force: true });
      const undoGone = gone.length ? await removeMany('PantryItems', gone.map(s => s.pantry.id)) : null;
      const restocked = await restockStaples(gone.map(s => s.pantry));
      close();
      toast(`Fridge updated: ${gone.length} used up, ${less.length} reduced${restocked.length ? `, ${restocked.length} staple${restocked.length === 1 ? '' : 's'} added to grocery` : ''}`, { action: 'Undo', onAction: async () => {
        try { await undoGone?.(); if (restocked.length) await removeMany('GroceryItems', restocked.map(g => g.id)); for (const [id, q] of before) await update('PantryItems', id, { quantity: q }, { force: true }); } catch (ex) { toastError(ex); }
      } });
    } catch (ex) { toastError(ex); }
  }));
}

// ---------------------------------------------------------------------------
// 4. Cook something
// ---------------------------------------------------------------------------
export const cookIdeas = () => rankRecipes({ recipes: rows('Recipes'), ingredients: rows('RecipeIngredients'), pantry: rows('PantryItems') }, today(), useSoonDays());

export function ideaLine(x) {
  const bits = [];
  if (x.soon.length) bits.push(`<span class="exp-soon">uses ${esc(x.soon.join(', '))}</span>`);
  if (x.have.length) bits.push(`${x.soon.length ? 'and' : 'uses'} ${esc(x.have.join(', '))}`);
  bits.push(x.missing.length ? `need ${x.missing.length} more` : '<strong>you have everything</strong>');
  return `<a class="row" href="#/food/recipes/${esc(x.recipe.id)}"><span class="icon">${icon('book')}</span>
    <span class="body"><span class="title">${esc(x.recipe.title)}</span><span class="sub" style="display:block;white-space:normal">${bits.join(' · ')}</span></span>${icon('chevron', 'chev')}</a>`;
}

export function cookSomethingCard(limit = 3) {
  const ideas = cookIdeas();
  if (!ideas.length) return '';
  return `<div class="section-title">Cook something</div>
    <div class="list">${ideas.slice(0, limit).map(ideaLine).join('')}</div>
    ${ideas.length > limit ? `<button class="btn ghost block" data-all-ideas style="margin-top:6px">See all ${ideas.length} ideas</button>` : ''}`;
}

export function bindCookSomething(root) {
  root.querySelector('[data-all-ideas]')?.addEventListener('click', () => {
    const { sheet } = openSheet(`<h2>Cook something</h2><p class="muted" style="margin-bottom:10px">Your recipes, ranked by what you have. Food to use soon counts most.</p>
      <div class="list">${cookIdeas().map(ideaLine).join('')}</div><button class="btn block" style="margin-top:12px" data-close>Close</button>`, { label: 'Cook something' });
    sheet.querySelectorAll('a.row').forEach(a => a.setAttribute('data-close', ''));
  });
}
