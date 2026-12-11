// ME — the thinking behind the food loop, kept separate from the screens so it
// can be tested on its own: what the week's meals need, what you probably have,
// where bought food goes, what cooking uses up, and what to cook next.
import { normName } from './ingredients.js';

const DAY = 86400000;
const dayDiff = (a, b) => Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / DAY);

// ---------------------------------------------------------------------------
// Units: grams and millilitres add up, kilos and litres are converted.
// ---------------------------------------------------------------------------
const BASE = { g: ['g', 1], kg: ['g', 1000], ml: ['ml', 1], l: ['ml', 1000], 斤: ['g', 600], 兩: ['g', 37.8] };
export function toBase(q, unit) {
  const u = String(unit || '').trim();
  const b = BASE[u.toLowerCase()] || BASE[u];
  if (q == null || q === '') return { q: null, unit: b ? b[0] : u.toLowerCase() };
  return b ? { q: Number(q) * b[1], unit: b[0] } : { q: Number(q), unit: u.toLowerCase() };
}
/** 1500 g -> 1.5 kg for display. */
export function tidy(q, unit) {
  if (q == null) return { q: null, unit };
  if (unit === 'g' && q >= 1000) return { q: Math.round(q / 10) / 100, unit: 'kg' };
  if (unit === 'ml' && q >= 1000) return { q: Math.round(q / 10) / 100, unit: 'l' };
  return { q: Math.round(q * 100) / 100, unit };
}

// ---------------------------------------------------------------------------
// Matching an ingredient with something in the fridge or on the list
// ---------------------------------------------------------------------------
const CJK = /[㐀-鿿]/;
/** True when two food names are (very probably) the same thing. */
export function sameFood(a, b) {
  const x = normName(a), y = normName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (CJK.test(x) || CJK.test(y)) {
    const [s, l] = x.length <= y.length ? [x, y] : [y, x];
    return s.length >= 2 && l.includes(s);
  }
  const wx = x.split(' '), wy = y.split(' ');
  const [short, long] = wx.length <= wy.length ? [wx, wy] : [wy, wx];
  // "soy sauce" ~ "light soy sauce", "egg" ~ "free range egg": same last word, all words present
  return short[short.length - 1] === long[long.length - 1] && short.every(w => long.includes(w));
}

// ---------------------------------------------------------------------------
// 1. Meal plan -> what do we need?
// ---------------------------------------------------------------------------
/**
 * Adds up the ingredients of the recipes planned between from and to
 * (not yet cooked), scaled by each meal's servings.
 * Returns [{key, name, quantity, unit, meals:[title], mealIds:[id], optional, shop}].
 */
export function neededFor({ meals, recipes, ingredients }, from, to) {
  const rById = new Map(recipes.map(r => [r.id, r]));
  const out = new Map();
  meals.filter(m => m.date >= from && m.date <= to && !m.cooked_at && m.recipe_id && rById.has(m.recipe_id))
    .sort((a, b) => a.date.localeCompare(b.date))
    .forEach(m => {
      const r = rById.get(m.recipe_id);
      const factor = m.servings && r.servings ? m.servings / r.servings : 1;
      ingredients.filter(i => i.recipe_id === r.id).forEach(i => {
        const b = toBase(i.quantity != null ? i.quantity * factor : null, i.unit);
        const key = normName(i.name) + '|' + b.unit;
        const cur = out.get(key);
        if (!cur) {
          out.set(key, { key, name: i.name, quantity: b.q, unit: b.unit || null, meals: [r.title], mealIds: [m.id],
            optional: !!i.optional, shop: i.preferred_supermarket_id || null, note: i.note || null });
        } else {
          cur.quantity = cur.quantity != null && b.q != null ? cur.quantity + b.q : (cur.quantity ?? b.q);
          if (!cur.meals.includes(r.title)) cur.meals.push(r.title);
          cur.mealIds.push(m.id);
          cur.optional = cur.optional && !!i.optional;
          cur.shop = cur.shop || i.preferred_supermarket_id || null;
        }
      });
    });
  return [...out.values()].map(n => { const t = tidy(n.quantity, n.unit); return { ...n, quantity: t.q, unit: t.unit || null }; });
}

/** Sorts needs into buy / have / listed, comparing with the fridge and the grocery list. */
export function classifyNeeds(needs, pantry, grocery) {
  const open = grocery.filter(g => !g.purchased);
  return needs.map(n => {
    const listed = open.find(g => sameFood(g.name, n.name));
    if (listed) return { ...n, group: 'listed', match: listed };
    const have = pantry.find(p => sameFood(p.name, n.name));
    if (have) return { ...n, group: 'have', match: have };
    return { ...n, group: 'buy' };
  });
}

// ---------------------------------------------------------------------------
// 2. Grocery -> fridge: where does it go?
// ---------------------------------------------------------------------------
const FROZEN = /frozen|ice cream|冰|凍|冷凍|急凍/i;
const SHELF = /rice|pasta|noodle|flour|sugar|salt|oil|vinegar|sauce|soy|tin|can|beans|lentil|cereal|oats|biscuit|crisps|tea|coffee|spice|stock cube|honey|jam|bread|米|麵|面|粉|糖|鹽|盐|油|醋|醬|酱|豉油|生抽|老抽|罐頭|罐头|茶|咖啡/i;
/** Suggests a storage place: where you kept it before, else a sensible guess. */
export function placeFor(name, places, memory = {}) {
  if (!places.length) return null;
  const known = memory[normName(name)];
  if (known && places.some(p => p.id === known)) return known;
  const find = (re) => places.find(p => re.test(p.name))?.id;
  if (FROZEN.test(name)) return find(/freez|冰格|急凍/i) || places[0].id;
  if (SHELF.test(name)) return find(/cupboard|pantry|shelf|larder|櫃|柜/i) || find(/fridge|雪櫃|冰箱/i) || places[0].id;
  return find(/fridge|雪櫃|冰箱/i) || places[0].id;
}

// ---------------------------------------------------------------------------
// 3. Cooked -> what was used up?
// ---------------------------------------------------------------------------
/**
 * For each recipe ingredient found in the fridge/pantry, suggests:
 *  'used'   — none left (or nothing to measure it by),
 *  'reduce' — some left: newQty,
 *  'keep'   — can't tell; leave it.
 */
export function cookedUsage(recipeIngredients, pantry, factor = 1) {
  const out = [];
  const seen = new Set();
  recipeIngredients.forEach(i => {
    const p = pantry.find(x => !seen.has(x.id) && sameFood(x.name, i.name));
    if (!p) return;
    seen.add(p.id);
    const need = toBase(i.quantity != null ? i.quantity * factor : null, i.unit);
    const have = toBase(p.quantity, p.unit);
    let action = 'keep', newQty = p.quantity;
    if (have.q != null && need.q != null && have.unit === need.unit) {
      const left = have.q - need.q;
      if (left <= 0.0001) { action = 'used'; newQty = 0; }
      else { action = 'reduce'; const b = BASE[String(p.unit || '').toLowerCase()]; newQty = Math.round((b ? left / b[1] : left) * 100) / 100; }
    } else if (have.q == null && !i.optional) {
      action = 'used';
    }
    out.push({ pantry: p, ingredient: i, action, newQty });
  });
  return out;
}

// ---------------------------------------------------------------------------
// 4. Cook something: your recipes ranked by what you have
// ---------------------------------------------------------------------------
/**
 * Ranks recipes by how many of their (non-optional) ingredients you have,
 * counting food you should use soon three times. Recipes with no matches are left out.
 */
export function rankRecipes({ recipes, ingredients, pantry }, today, soonDays = 3) {
  const soonIds = new Set(pantry.filter(p => p.expiry_date && dayDiff(p.expiry_date, today) <= soonDays).map(p => p.id));
  return recipes.map(r => {
    const ings = ingredients.filter(i => i.recipe_id === r.id && !i.optional);
    if (!ings.length) return null;
    const soon = [], have = [], missing = [];
    ings.forEach(i => {
      const p = pantry.find(x => sameFood(x.name, i.name));
      if (!p) missing.push(i.name);
      else if (soonIds.has(p.id)) soon.push(p.name);
      else have.push(p.name);
    });
    if (!soon.length && !have.length) return null;
    const score = soon.length * 3 + have.length + (soon.length + have.length) / ings.length;
    return { recipe: r, soon, have, missing, total: ings.length, score };
  }).filter(Boolean).sort((a, b) => b.score - a.score || a.missing.length - b.missing.length || a.recipe.title.localeCompare(b.recipe.title));
}
