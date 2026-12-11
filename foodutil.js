// ME — small helpers shared by the Food screens.
import { rows, byId } from './store.js';
import { esc } from './ui.js';
import { listItems } from './lists.js';
import { normName } from './ingredients.js';

export const FOOD_TABS = [['plan', 'Plan'], ['grocery', 'Grocery'], ['recipes', 'Recipes'], ['fridge', 'Fridge']];

export function foodTabs(current) {
  return `<nav class="segmented" aria-label="Food sections">${FOOD_TABS.map(([k, l]) =>
    `<a href="#/food/${k}" ${k === current ? 'aria-current="page"' : ''}>${l}</a>`).join('')}</nav>`;
}

export const shops = () => listItems('Supermarkets').filter(s => !s.archived);
export const shopLabel = (id) => { const s = id && byId('Supermarkets', id); return s ? `${s.emoji ? s.emoji + ' ' : ''}${s.name}` : ''; };

export function shopOptions(selected, { none = 'No shop' } = {}) {
  return `<option value="">${esc(none)}</option>` + shops().map(s =>
    `<option value="${esc(s.id)}" ${s.id === selected ? 'selected' : ''}>${esc((s.emoji ? s.emoji + ' ' : '') + s.name)}</option>`).join('');
}

export function categoryOptions(scope, selected) {
  return '<option value="">No category</option>' + listItems('Categories', scope).filter(c => !c.archived).map(c =>
    `<option value="${esc(c.id)}" ${c.id === selected ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
}

export const UNIT_LIST = ['g', 'kg', 'ml', 'l', 'tsp', 'tbsp', 'cup', 'pack', 'can', 'bottle', 'jar', 'bag', 'bunch', 'piece', 'slice', 'clove', 'pinch', '隻', '個', '片', '條', '包'];
export const unitDatalist = (id) => `<datalist id="${id}">${UNIT_LIST.map(u => `<option value="${esc(u)}">`).join('')}</datalist>`;

/** The shop you last used for something with this name (from the grocery list or recipes). */
export function suggestShop(name) {
  const n = normName(name);
  if (!n) return null;
  const hit = rows('GroceryItems').filter(g => g.supermarket_id && normName(g.name) === n)
    .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))[0];
  if (hit && byId('Supermarkets', hit.supermarket_id)) return hit.supermarket_id;
  const ing = rows('RecipeIngredients').find(i => i.preferred_supermarket_id && normName(i.name) === n);
  return ing && byId('Supermarkets', ing.preferred_supermarket_id) ? ing.preferred_supermarket_id : null;
}

/** Remembered choices on this device (last shop, shopping mode…). */
export const pref = {
  get: (k, d = null) => { try { const v = localStorage.getItem('me.pref.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem('me.pref.' + k, JSON.stringify(v)); } catch { /* fine */ } }
};

/** Only https images are shown. */
export const safeImg = (u) => /^https:\/\/[^\s"'<>]+$/.test(u || '') ? u : '';
