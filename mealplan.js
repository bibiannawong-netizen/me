// ME — Meal planner: a Monday-to-Sunday week with your own meal slots.
// Meals link to recipes (or are just a name, like "Takeaway").
import { rows, byId, create, update, remove, createMany } from './store.js';
import { esc, icon, toast, toastError, openSheet, busy } from './ui.js';
import { today, addDays, startOfWeek, friendlyDate, WEEKDAYS_LONG, weekday, MONTHS } from './dates.js';
import { foodTabs } from './foodutil.js';
import { listItems } from './lists.js';
import { openNeeds, openUseUp } from './foodloop.js';

let scrolledWeek = null;
const activeSlots = () => listItems('MealSlots').filter(s => !s.archived);
export const mealsOn = (d) => rows('MealPlan').filter(m => m.date === d);
export const mealTitle = (m) => (m.recipe_id && byId('Recipes', m.recipe_id)?.title) || m.title || 'Meal';

function weekLabel(ws) {
  const we = addDays(ws, 6);
  const [, m1, d1] = ws.split('-').map(Number), [, m2, d2] = we.split('-').map(Number);
  return m1 === m2 ? `${d1}–${d2} ${MONTHS[m1 - 1]}` : `${d1} ${MONTHS[m1 - 1].slice(0, 3)} – ${d2} ${MONTHS[m2 - 1].slice(0, 3)}`;
}

function mealChip(m) {
  return `<button class="meal ${m.cooked_at ? 'is-cooked' : ''}" data-meal="${esc(m.id)}">
    ${m.recipe_id && byId('Recipes', m.recipe_id) ? icon('book') : ''}<span>${esc(mealTitle(m))}</span>${m.cooked_at ? icon('check') : ''}</button>`;
}

const dayName = (d) => WEEKDAYS_LONG[weekday(d)];

/**
 * One full-width row per meal slot: "Lunch · What to eat?" or the planned meal.
 * Tap it to plan or change that meal. Used by the week view and Home.
 */
export function slotRows(d, slots, meals) {
  return slots.map(s => {
    const here = meals.filter(m => m.slot_id === s.id);
    if (here.length > 1) {
      return `<div class="wslot"><span class="wslot-name">${esc(s.name)}</span><span class="wslot-meals">${here.map(mealChip).join('')}
        <button class="meal add" data-add="${d}|${esc(s.id)}" aria-label="Add another ${esc(s.name)} on ${esc(friendlyDate(d))}">${icon('plus')}</button></span></div>`;
    }
    const m = here[0];
    const label = `${dayName(d)} ${s.name}: ${m ? mealTitle(m) : 'nothing planned yet'}`;
    return `<button class="wslot-row ${m ? 'has-meal' : ''} ${m?.cooked_at ? 'is-cooked' : ''}" ${m ? `data-meal="${esc(m.id)}"` : `data-add="${d}|${esc(s.id)}"`} aria-label="${esc(label)}">
      <span class="wslot-name">${esc(s.name)}</span>
      <span class="wslot-what">${m ? `${m.recipe_id && byId('Recipes', m.recipe_id) ? icon('book') : ''}<span>${esc(mealTitle(m))}</span>${m.cooked_at ? icon('check') : ''}`
        : '<span class="muted">What to eat?</span>'}</span>
      ${m ? '' : icon('plus', 'wslot-plus')}</button>`;
  }).join('');
}

export function bindSlotRows(root) {
  root.querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', () => {
    const [date, slot_id] = b.dataset.add.split('|'); openMealEditor(null, { date, slot_id });
  }));
  root.querySelectorAll('[data-meal]').forEach(b => b.addEventListener('click', () => openMealEditor(b.dataset.meal)));
}

export const plan = {
  title: 'Food', tab: 'food', live: true,
  render(main, params) {
    const t = today();
    const ws = /^\d{4}-\d{2}-\d{2}$/.test(params.arg || '') ? startOfWeek(params.arg) : startOfWeek(t);
    const slots = activeSlots();
    const days = [...Array(7)].map((_, i) => addDays(ws, i));
    const planned = rows('MealPlan').filter(m => m.date >= ws && m.date <= days[6]);
    const orphan = (m) => !slots.some(s => s.id === m.slot_id);
    const toCopy = [];
    for (const d of days) for (const sl of slots) {
      if (planned.some(m => m.date === d && m.slot_id === sl.id)) continue;
      rows('MealPlan').filter(m => m.date === addDays(d, -7) && m.slot_id === sl.id)
        .forEach(m => toCopy.push({ date: d, slot_id: sl.id, title: m.title, recipe_id: m.recipe_id || null, servings: m.servings ?? null, notes: m.notes || null }));
    }
    main.innerHTML = `${foodTabs('plan')}
      <div class="month-nav">
        <a class="mini" href="#/food/plan/${addDays(ws, -7)}" aria-label="Previous week">${icon('back')}</a>
        <h2 class="month-title">${esc(weekLabel(ws))}</h2>
        <a class="mini" href="#/food/plan/${addDays(ws, 7)}" aria-label="Next week">${icon('chevron')}</a>
        ${ws !== startOfWeek(t) ? `<a class="btn ghost sm-btn" href="#/food/plan">This week</a>` : ''}</div>
      ${!slots.length ? `<div class="card"><div class="empty"><div class="icon">🍽️</div><div class="title">Choose your meal slots</div>
        <p>Breakfast, lunch, dinner, or your own. Then plan meals into them.</p>
        <p style="margin-top:10px"><a class="btn primary" href="#/more/lists/meal-slots">Set up meal slots</a></p></div></div>` : `
      <div class="plan-bar"><span class="muted">${planned.length} meal${planned.length === 1 ? '' : 's'} planned this week</span>
        <span class="plan-actions">${toCopy.length ? `<button class="btn ghost sm-btn" data-copy>${icon('copy')} Copy last week</button>` : ''}
        <button class="btn sm-btn" data-needs>${icon('cart')} What do we need?</button></span></div>
      <div class="week">${days.map(d => {
        const ms = mealsOn(d);
        return `<section class="wday card ${d === t ? 'is-today' : ''} ${d < t ? 'is-past' : ''}">
          <h3 class="wday-h" aria-level="2">${esc(dayName(d))} <span class="muted">${Number(d.slice(8))}</span>${d === t ? ' <span class="badge sage">Today</span>' : ''}</h3>
          ${slotRows(d, slots, ms)}
          ${ms.filter(orphan).length ? `<div class="wslot"><span class="wslot-name">Other</span><span class="wslot-meals">${ms.filter(orphan).map(mealChip).join('')}</span></div>` : ''}
        </section>`;
      }).join('')}</div>`}`;
    if (scrolledWeek !== ws && ws === startOfWeek(t)) {
      scrolledWeek = ws;
      const el = main.querySelector('.wday.is-today');
      if (el && window.innerWidth < 760) requestAnimationFrame(() => window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 140 }));
    } else if (ws !== startOfWeek(t)) scrolledWeek = null;
    bindSlotRows(main);
    main.querySelector('[data-copy]')?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
      try {
        const made = await createMany('MealPlan', toCopy);
        toast(`Copied ${made.length} meal${made.length === 1 ? '' : 's'} into empty slots`, { action: 'Undo', onAction: async () => {
          try { for (const m of made) await remove('MealPlan', m.id); toast('Copy undone'); } catch (ex) { toastError(ex); }
        } });
      } catch (ex) { toastError(ex); }
    }));
    main.querySelector('[data-needs]')?.addEventListener('click', () => openNeeds(ws === startOfWeek(t) ? 'rest' : ws > t ? 'next' : 'rest'));
  }
};

/** Add or edit a planned meal. Pick a recipe or just type a name. */
export function openMealEditor(id, defaults = {}) {
  const m = id ? byId('MealPlan', id) : null;
  const slots = activeSlots();
  const v = m || { date: today(), slot_id: slots.find(s => s.name.toLowerCase() === 'dinner')?.id || slots[0]?.id, ...defaults };
  let recipeId = v.recipe_id || null;
  const recipes = rows('Recipes').sort((a, b) => a.title.localeCompare(b.title));
  const slotName = (id) => byId('MealSlots', id)?.name || 'Meal';
  const heading = v.date && v.slot_id ? `${dayName(v.date)} ${slotName(v.slot_id).toLowerCase()}` : (m ? 'Planned meal' : 'Plan a meal');
  const { sheet, close } = openSheet(`<h2>${esc(heading)}</h2>
    ${v.date ? `<p class="muted" style="margin:-6px 0 12px">${esc(friendlyDate(v.date, { long: true }))}</p>` : ''}
    <form id="f-meal" novalidate>
      <div class="field"><label for="ml-search">What to eat</label>
        <input class="input" id="ml-search" maxlength="200" autocomplete="off" placeholder="Type a dish, e.g. 豉油雞飯, or pick a recipe"
          value="${esc(recipeId ? '' : (v.title || ''))}" ${m ? '' : 'autofocus'}>
        <div id="ml-pick" class="pick"></div></div>
      <details class="fold" ${v.date && v.slot_id ? '' : 'open'}><summary class="muted">Change the day or meal</summary>
      <div class="grid two" style="gap:10px">
        <div class="field"><label for="ml-date">Day</label><input class="input" id="ml-date" type="date" value="${esc(v.date)}"></div>
        <div class="field"><label for="ml-slot">Meal</label><select class="input" id="ml-slot">${slots.map(s =>
          `<option value="${esc(s.id)}" ${s.id === v.slot_id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div></div></details>
      <div class="grid two" style="gap:10px">
        <div class="field"><label for="ml-serv">Servings</label><input class="input" id="ml-serv" type="number" min="1" max="99" value="${v.servings ?? ''}"></div>
        <div class="field"><label for="ml-notes">Notes</label><input class="input" id="ml-notes" maxlength="200" value="${esc(v.notes || '')}"></div></div>
      ${m ? `<label class="check"><input type="checkbox" id="ml-cooked" ${m.cooked_at ? 'checked' : ''}><span>Cooked</span></label>` : ''}
      <div class="error-text" id="ml-err" role="alert"></div>
      <div class="btn-row">${m ? `<button class="btn" type="button" data-del>${icon('trash')} Remove</button>` : '<button class="btn" type="button" data-close>Cancel</button>'}
        <button class="btn primary" type="submit">Save</button></div>
    </form>`, { label: m ? 'Planned meal' : 'Plan a meal' });
  const f = sheet.querySelector('#f-meal'), $ = (s) => f.querySelector(s);
  const pick = $('#ml-pick');
  const drawPick = () => {
    const q = $('#ml-search').value.trim().toLowerCase();
    const chosen = recipeId && byId('Recipes', recipeId);
    if (chosen) {
      pick.innerHTML = `<div class="picked">${icon('book')} <strong>${esc(chosen.title)}</strong>
        <a class="link" href="#/food/recipes/${esc(chosen.id)}" data-close>Open</a><button type="button" class="btn ghost sm-btn" data-unpick>Change</button></div>`;
      $('#ml-search').hidden = true;
      pick.querySelector('[data-unpick]').addEventListener('click', () => { recipeId = null; $('#ml-search').hidden = false; $('#ml-search').focus(); drawPick(); });
      return;
    }
    const hits = recipes.filter(r => !q || r.title.toLowerCase().includes(q)).slice(0, 6);
    pick.innerHTML = hits.length ? hits.map(r => `<button type="button" class="pick-row" data-r="${esc(r.id)}">${icon('book')} ${esc(r.title)}</button>`).join('')
      : (recipes.length ? '<p class="hint">No recipe matches. It will be saved as a meal name.</p>' : '<p class="hint">Type a meal name. Recipes you save will show here too.</p>');
    pick.querySelectorAll('[data-r]').forEach(b => b.addEventListener('click', () => { recipeId = b.dataset.r; drawPick(); }));
  };
  $('#ml-search').addEventListener('input', drawPick);
  drawPick();
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const r = recipeId && byId('Recipes', recipeId);
    const title = r ? r.title : $('#ml-search').value.trim();
    if (!title) { $('#ml-err').textContent = 'Type what you’ll eat, or pick a recipe.'; return; }
    if (!$('#ml-date').value) { $('#ml-err').textContent = 'Choose a day.'; return; }
    const rec = { title, recipe_id: r ? r.id : null, date: $('#ml-date').value, slot_id: $('#ml-slot').value || null,
      servings: Number($('#ml-serv').value) || null, notes: $('#ml-notes').value.trim() || null };
    if (m) { const c = $('#ml-cooked').checked; if (c !== !!m.cooked_at) rec.cooked_at = c ? new Date().toISOString() : null; }
    busy(f.querySelector('[type=submit]'), async () => {
      try {
        if (m) await update('MealPlan', m.id, rec, { force: true }); else await create('MealPlan', rec);
        close(); toast(`Saved for ${dayName(rec.date)} ${slotName(rec.slot_id).toLowerCase()}`);
        if (m && rec.cooked_at && rec.recipe_id) setTimeout(() => openUseUp(m.id), 250);
      } catch (ex) { $('#ml-err').textContent = ex.message; }
    });
  });
  sheet.querySelector('[data-del]')?.addEventListener('click', async () => {
    close();
    try { const undo = await remove('MealPlan', m.id); toast('Meal removed', { action: 'Undo', onAction: () => undo().catch(toastError) }); }
    catch (e) { toastError(e); }
  });
}
