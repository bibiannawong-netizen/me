// ME — your own lists: supermarkets, categories, meal slots and storage places.
// Add, rename, reorder and delete. Deleting asks where related items should go,
// and can always be undone.
import { rows, byId, create, createMany, update, reorder, removeFromList, countReferences } from './store.js';
import { esc, icon, toast, toastError, openSheet, busy } from './ui.js';

export const CATEGORY_SCOPES = [
  ['task', 'To-Do'], ['event', 'Calendar'], ['note', 'Notes'], ['grocery', 'Grocery'], ['pantry', 'Fridge']
];

export const COLOURS = ['#2D5A3D', '#B8860B', '#C4445A', '#2563A8', '#6B5B9E', '#B85C00', '#2A7F7A', '#7D6E5B'];

const LISTS = {
  supermarkets: {
    table: 'Supermarkets', title: 'Supermarkets', one: 'supermarket', icon: 'cart',
    intro: 'Where you shop. Grocery items and recipe ingredients can be assigned to one.',
    usedBy: 'grocery items and ingredients', emoji: true,
    starters: [
      ['Tesco', '🔵', 1], ["Sainsbury's", '🟠', 1], ['Waitrose', '🍃', 1], ['Lidl', '🟡', 1], ['Aldi', '🔷', 1],
      ['Morrisons', '🟢', 1], ['M&S', '🖤', 1], ['Poundland', '🟣', 1], ['Amazon', '📦', 1], ['Saver', '💛', 1],
      ['Co-op', '🔹', 0], ['Asian supermarket', '🏮', 0], ['Local market', '🧺', 0]
    ].map(([name, emoji, on]) => ({ name, emoji, on: !!on }))
  },
  categories: {
    table: 'Categories', title: 'Categories', one: 'category', icon: 'book', scoped: true, colour: true,
    intro: 'Labels for tasks, events, notes, grocery items and fridge items. Each section has its own set.',
    usedBy: 'items',
    starters: {
      task: ['Home', 'Admin & bills', 'Errands', 'Shopping'],
      event: ['Bills', 'Trips', 'Appointments', 'Social'],
      note: ['General', 'House info', 'Recipes & food', 'Ideas'],
      grocery: ['Fruit & veg', 'Meat & fish', 'Dairy & eggs', 'Bakery', 'Cupboard', 'Frozen', 'Household'],
      pantry: ['Fruit & veg', 'Meat & fish', 'Dairy & eggs', 'Leftovers', 'Sauces & condiments']
    }
  },
  'meal-slots': {
    table: 'MealSlots', title: 'Meal slots', one: 'meal slot', icon: 'food', time: true,
    intro: 'The meals you plan each day, in the order they appear in the meal planner.',
    usedBy: 'planned meals',
    starters: [['Breakfast', '08:00', 0], ['Lunch', '12:30', 1], ['Dinner', '19:00', 1], ['Snack', '', 0]]
      .map(([name, default_time, on]) => ({ name, default_time, on: !!on }))
  },
  storage: {
    table: 'StorageLocations', title: 'Storage places', one: 'storage place', icon: 'fridge',
    intro: 'Where food is kept, for your fridge and pantry list.',
    usedBy: 'fridge and pantry items', spots: true,
    starters: [['Fridge', 1], ['Freezer', 1], ['Cupboard', 1], ['Spice rack', 0], ['Fruit bowl', 0]]
      .map(([name, on]) => ({ name, on: !!on }))
  }
};

export const LIST_KEYS = Object.keys(LISTS);
export const listMeta = (key) => LISTS[key];

/** Items of a list (optionally one category scope), in display order. */
export function listItems(table, scope) {
  return rows(table)
    .filter(r => !scope || r.scope === scope)
    .sort((a, b) => (a.sort_order ?? 1e9) - (b.sort_order ?? 1e9) || String(a.name).localeCompare(String(b.name)));
}

// ---------------------------------------------------------------------------
export const lists = {
  title: 'Lists', tab: 'more', back: '#/more', live: true,
  render(main, params) {
    const cfg = LISTS[params.key];
    if (!cfg) { location.hash = '#/more'; return; }
    lists.title = cfg.title;
    document.getElementById('page-title').textContent = cfg.title;
    const scope = cfg.scoped ? (CATEGORY_SCOPES.find(s => s[0] === params.scope) || CATEGORY_SCOPES[0])[0] : null;
    const items = listItems(cfg.table, scope);

    main.innerHTML = `
      ${cfg.scoped ? `<nav class="segmented" aria-label="Category sections">${CATEGORY_SCOPES.map(([k, label]) =>
        `<a href="#/more/lists/categories/${k}" ${k === scope ? 'aria-current="page"' : ''}>${esc(label)}</a>`).join('')}</nav>` : ''}
      <p class="muted" style="margin:0 2px 14px">${esc(cfg.intro)}</p>
      ${items.length ? `<div class="list" id="items">${items.map((it, i) => itemRow(cfg, it, i, items.length)).join('')}</div>`
        : starterCard(cfg, scope)}
      <button class="btn block" style="margin-top:14px" data-add>${icon('plus')} Add ${esc(cfg.one)}</button>`;

    main.querySelector('[data-add]').addEventListener('click', () => openEditor(cfg, null, scope));
    main.querySelectorAll('[data-edit]').forEach(b => {
      const open = () => openEditor(cfg, byId(cfg.table, b.dataset.edit), scope);
      b.addEventListener('click', (e) => { if (!e.target.closest('[data-move]')) open(); });
      b.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === b) open(); });
    });
    main.querySelectorAll('[data-move]').forEach(b => b.addEventListener('click', async (e) => {
      e.stopPropagation();
      const ids = items.map(x => x.id);
      const i = ids.indexOf(b.dataset.id), j = i + Number(b.dataset.move);
      if (j < 0 || j >= ids.length) return;
      [ids[i], ids[j]] = [ids[j], ids[i]];
      try { await reorder(cfg.table, ids); } catch (err) { toastError(err); }
    }));
    const form = main.querySelector('#starters');
    if (form) form.addEventListener('submit', (e) => {
      e.preventDefault();
      const picked = [...form.querySelectorAll('input:checked')].map(x => Number(x.value));
      const list = starterList(cfg, scope);
      if (!picked.length) return toast('Tick at least one, or use Add below.');
      busy(form.querySelector('[type=submit]'), async () => {
        try {
          await createMany(cfg.table, picked.map((idx, order) => starterRecord(cfg, list[idx], order, scope)));
          toast(`Added ${picked.length} ${picked.length === 1 ? cfg.one : cfg.title.toLowerCase()}`);
        } catch (err) { toastError(err); }
      });
    });
  }
};

function itemRow(cfg, it, i, n) {
  const lead = cfg.emoji ? `<span class="icon" style="font-size:20px">${esc(it.emoji || '🛍️')}</span>`
    : cfg.colour ? `<span class="icon"><span class="dot" style="background:${esc(it.colour || COLOURS[0])}"></span></span>`
    : `<span class="icon">${icon(cfg.icon)}</span>`;
  const sub = cfg.time && it.default_time ? `<span class="sub" style="display:block">Usually ${esc(it.default_time)}</span>` : '';
  return `<div class="row" data-edit="${esc(it.id)}" role="button" tabindex="0">
    ${lead}<span class="body"><span class="title">${esc(it.name)}</span>${sub}</span>
    <span class="reorder">
      <button class="mini" data-move="-1" data-id="${esc(it.id)}" ${i === 0 ? 'disabled' : ''} aria-label="Move ${esc(it.name)} up">${icon('up')}</button>
      <button class="mini" data-move="1" data-id="${esc(it.id)}" ${i === n - 1 ? 'disabled' : ''} aria-label="Move ${esc(it.name)} down">${icon('down')}</button>
    </span></div>`;
}

function starterList(cfg, scope) {
  return cfg.scoped ? cfg.starters[scope].map(name => ({ name, on: true })) : cfg.starters;
}

function starterRecord(cfg, s, order, scope) {
  const r = { name: s.name, sort_order: order };
  if (cfg.emoji) r.emoji = s.emoji;
  if (cfg.time && s.default_time) r.default_time = s.default_time;
  if (cfg.scoped) { r.scope = scope; r.colour = COLOURS[order % COLOURS.length]; }
  if (cfg.spots) { const sp = defaultSpots(s.name); if (sp.length) r.spots = sp; }
  return r;
}

function starterCard(cfg, scope) {
  const list = starterList(cfg, scope);
  return `<form class="card" id="starters">
    <h3>Start your ${esc(cfg.scoped ? (CATEGORY_SCOPES.find(s => s[0] === scope)[1] + ' categories') : cfg.title.toLowerCase())}</h3>
    <p class="muted" style="margin-bottom:12px">Tick the ones you want. You can rename, reorder or delete them any time.</p>
    <div class="checks">${list.map((s, i) => `
      <label class="check"><input type="checkbox" value="${i}" ${s.on ? 'checked' : ''}>
        <span>${s.emoji ? esc(s.emoji) + ' ' : ''}${esc(s.name)}${s.default_time ? ` <span class="muted">${esc(s.default_time)}</span>` : ''}</span></label>`).join('')}
    </div>
    <button class="btn primary block" type="submit" style="margin-top:14px">Add the ticked ones</button>
  </form>`;
}

// ---------------------------------------------------------------------------
// Add / edit / delete
// ---------------------------------------------------------------------------
const f0name = (item) => item?.name || '';
/** Sensible starting drawers for a storage place. */
export function defaultSpots(name) {
  if (/freez|急凍|冰格/i.test(name)) return ['Top drawer', 'Middle drawer', 'Bottom drawer'];
  if (/fridge|雪櫃|冰箱/i.test(name)) return ['Top shelf', 'Middle shelf', 'Bottom shelf', 'Veg drawer', 'Door'];
  return [];
}

function openEditor(cfg, item, scope) {
  const isNew = !item;
  let colour = item?.colour || COLOURS[listItems(cfg.table, scope).length % COLOURS.length];
  const { sheet, close } = openSheet(`
    <h2>${isNew ? 'Add' : 'Edit'} ${esc(cfg.one)}</h2>
    <form id="f-item" novalidate>
      <div class="field"><label for="i-name">Name</label>
        <input class="input" id="i-name" maxlength="60" value="${esc(item?.name || '')}" autocomplete="off" autofocus></div>
      ${cfg.emoji ? `<div class="field"><label for="i-emoji">Emoji</label>
        <input class="input" id="i-emoji" maxlength="4" value="${esc(item?.emoji || '')}" style="width:96px;text-align:center;font-size:22px"></div>` : ''}
      ${cfg.time ? `<div class="field"><label for="i-time">Usual time (optional)</label>
        <input class="input" id="i-time" type="time" value="${esc(item?.default_time || '')}" style="width:160px"></div>` : ''}
      ${cfg.spots ? `<div class="field"><label for="i-spots">Drawers and shelves <span class="muted">(one per line, top to bottom)</span></label>
        <textarea class="input" id="i-spots" rows="5" placeholder="Top shelf&#10;Middle shelf&#10;Bottom shelf&#10;Veg drawer&#10;Door">${esc((Array.isArray(item?.spots) ? item.spots : (item ? [] : defaultSpots(f0name(item)))).join('\n'))}</textarea>
        <p class="hint">When you put food in, you tap one of these. Leave empty if you don't need them.</p></div>` : ''}
      ${cfg.colour ? `<div class="field"><label>Colour</label><div class="swatches">${COLOURS.map(c =>
        `<button type="button" class="swatch" style="background:${c}" data-c="${c}" aria-label="Colour ${c}" aria-pressed="${c === colour}"></button>`).join('')}</div></div>` : ''}
      <div class="error-text" id="i-err" role="alert"></div>
      <div class="btn-row" style="margin-top:8px">
        ${isNew ? '<button class="btn" type="button" data-close>Cancel</button>' : `<button class="btn" type="button" data-del>${icon('trash')} Delete</button>`}
        <button class="btn primary" type="submit">${isNew ? 'Add' : 'Save'}</button>
      </div>
    </form>`, { label: `${isNew ? 'Add' : 'Edit'} ${cfg.one}` });

  const f = sheet.querySelector('#f-item');
  f.querySelectorAll('.swatch').forEach(b => b.addEventListener('click', () => {
    colour = b.dataset.c; f.querySelectorAll('.swatch').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  }));
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = f.querySelector('#i-name').value.trim();
    const err = f.querySelector('#i-err');
    if (!name) { err.textContent = 'Please enter a name.'; return; }
    const dup = listItems(cfg.table, scope).find(x => x.id !== item?.id && x.name.trim().toLowerCase() === name.toLowerCase());
    if (dup) { err.textContent = `You already have “${dup.name}”.`; return; }
    const rec = { name };
    if (cfg.emoji) rec.emoji = f.querySelector('#i-emoji').value.trim();
    if (cfg.time) rec.default_time = f.querySelector('#i-time').value || null;
    if (cfg.colour) rec.colour = colour;
    if (cfg.spots) rec.spots = [...new Set(f.querySelector('#i-spots').value.split('\n').map(x => x.trim().slice(0, 40)).filter(Boolean))].slice(0, 20);
    busy(f.querySelector('[type=submit]'), async () => {
      try {
        if (isNew) {
          rec.sort_order = listItems(cfg.table, scope).length;
          if (cfg.scoped) rec.scope = scope;
          await create(cfg.table, rec);
          toast(`Added ${name}`);
        } else {
          await update(cfg.table, item.id, rec);
          toast('Saved');
        }
        close();
      } catch (ex) {
        if (ex.code === 'CONFLICT') { close(); toast('That was changed on another device. Showing the latest — try again.'); }
        else err.textContent = ex.message;
      }
    });
  });
  sheet.querySelector('[data-del]')?.addEventListener('click', () => { close(); askDelete(cfg, item, scope); });
  if (cfg.spots && isNew) {
    const ta = f.querySelector('#i-spots'); let touched = false;
    ta.addEventListener('input', () => { touched = true; });
    f.querySelector('#i-name').addEventListener('input', (e) => { if (!touched) ta.value = defaultSpots(e.target.value).join('\n'); });
  }
}

/** Deletes a list item, asking where related items should go if any use it. */
export async function askDelete(cfg, item, scope) {
  const used = countReferences(cfg.table, item.id);
  if (!used) return doDelete(cfg, item, null);
  const others = listItems(cfg.table, scope).filter(x => x.id !== item.id);
  const { sheet, close } = openSheet(`
    <h2>Delete “${esc(item.name)}”?</h2>
    <p class="muted" style="margin-bottom:14px">${used} ${esc(cfg.usedBy)} ${used === 1 ? 'uses' : 'use'} it. Nothing will be lost: choose where they should go.</p>
    <div class="field"><label for="d-to">Move them to</label>
      <select class="input" id="d-to">
        ${others.map(o => `<option value="${esc(o.id)}">${esc((o.emoji ? o.emoji + ' ' : '') + o.name)}</option>`).join('')}
        <option value="">No ${esc(cfg.one)}</option>
      </select></div>
    <div class="btn-row"><button class="btn" data-close>Cancel</button>
      <button class="btn danger" data-go>Delete and move</button></div>`, { label: 'Delete' });
  sheet.querySelector('[data-go]').addEventListener('click', () => {
    const to = sheet.querySelector('#d-to').value || null;
    close();
    doDelete(cfg, item, to);
  });
}

async function doDelete(cfg, item, moveTo) {
  try {
    const undo = await removeFromList(cfg.table, item.id, moveTo);
    toast(`Deleted ${item.name}`, { action: 'Undo', onAction: async () => {
      try { await undo(); toast(`${item.name} is back`); } catch (e) { toastError(e); }
    } });
  } catch (e) { toastError(e); }
}
