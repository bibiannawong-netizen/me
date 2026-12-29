// ME — Recipe library: import from a link, paste from Instagram (English or
// Chinese), or type one in. Ingredients are proper rows you can edit, scale,
// send to the grocery list, or plan into your week.
import { api } from './api.js';
import { rows, byId, create, createMany, remove, update, saveRecipe } from './store.js';
import { esc, icon, toast, toastError, openSheet, busy } from './ui.js';
import { today, friendlyDate } from './dates.js';
import { parseRecipeText, ingredientLines, formatQty, normName, scaledParts, missingAmount } from './ingredients.js';
import { foodTabs, shopOptions, shopLabel, suggestShop, unitDatalist, safeImg } from './foodutil.js';
import { listItems } from './lists.js';
import { sharedSection, bindShared, markShared, toDraft } from './share.js';
import { openCook } from './cook.js';

let search = '';

export const ingredientsOf = (rid) => rows('RecipeIngredients').filter(i => i.recipe_id === rid)
  .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));

const minutes = (m) => !m ? '' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;

function recipeCard(r) {
  const n = ingredientsOf(r.id).length;
  const img = safeImg(r.image_url);
  const meta = [minutes(r.total_minutes), r.servings ? `serves ${r.servings}` : '', n ? `${n} ingredient${n === 1 ? '' : 's'}` : ''].filter(Boolean);
  return `<a class="recipe" href="#/food/recipes/${esc(r.id)}">
    <span class="recipe-img" ${img ? `style="background-image:url('${esc(img)}')"` : ''}>${img ? '' : '🍲'}</span>
    <span class="recipe-body"><span class="recipe-title">${esc(r.title)}</span>
      ${meta.length ? `<span class="recipe-meta">${esc(meta.join(' · '))}</span>` : ''}
      ${(r.tags || []).length ? `<span class="recipe-tags">${r.tags.slice(0, 3).map(t => `<span class="badge">${esc(t)}</span>`).join('')}</span>` : ''}</span></a>`;
}

export const recipes = {
  title: 'Food', tab: 'food', live: true,
  render(main, params) {
    if (params.arg) return recipePage(main, params.arg);
    const q = search.trim().toLowerCase();
    const all = rows('Recipes').sort((a, b) => a.title.localeCompare(b.title));
    const list = q ? all.filter(r => [r.title, r.cuisine, ...(r.tags || []), ...ingredientsOf(r.id).map(i => i.name)]
      .some(x => String(x || '').toLowerCase().includes(q))) : all;
    main.innerHTML = `${foodTabs('recipes')}
      <div class="toolbar">
        <input class="input search" id="r-search" type="search" placeholder="Search recipes or ingredients" aria-label="Search recipes" value="${esc(search)}">
        <button class="btn primary" data-new>${icon('plus')} Recipe</button></div>
      ${q ? '' : sharedSection()}${!q && all.length && sharedSection() ? '<div class="section-title">Your recipes</div>' : ''}
      ${list.length ? `<div class="recipes">${list.map(recipeCard).join('')}</div>`
        : `<div class="card"><div class="empty"><div class="icon">📖</div>
          <div class="title">${all.length ? 'No recipes match' : 'No recipes yet'}</div>
          <p>${all.length ? 'Try another word.' : 'Import one from a recipe website, paste one from Instagram, or type your own.'}</p>
          ${all.length ? '' : '<p style="margin-top:8px"><a href="#/more/share">Set up sharing from your iPhone</a></p>'}</div></div>`}`;
    bindShared(main, { editor: (d) => openRecipeEditor(null, d), paste: openPaste });
    const s = main.querySelector('#r-search');
    s.addEventListener('input', () => { search = s.value; const pos = s.selectionStart; recipes.render(main, params); const n = main.querySelector('#r-search'); n.focus(); n.setSelectionRange(pos, pos); });
    main.querySelector('[data-new]').addEventListener('click', openNewRecipe);
  }
};

// ---------------------------------------------------------------------------
// Recipe page
// ---------------------------------------------------------------------------
const scaleBy = {};

function recipePage(main, id) {
  const r = byId('Recipes', id);
  if (!r) {
    main.innerHTML = `${foodTabs('recipes')}<div class="card"><div class="empty"><div class="title">This recipe isn't here</div>
      <p>It may have been deleted. Check Recently deleted in More.</p><p><a href="#/food/recipes">All recipes</a></p></div></div>`;
    return;
  }
  const base = r.servings || null;
  const serves = scaleBy[id] || base;
  const factor = base && serves ? serves / base : 1;
  const ings = ingredientsOf(id);
  const noAmount = ings.filter(missingAmount).length;
  const img = safeImg(r.image_url);
  const planned = rows('MealPlan').filter(m => m.recipe_id === id && m.date >= today()).sort((a, b) => a.date.localeCompare(b.date));
  main.innerHTML = `${foodTabs('recipes')}
    <a class="link back-link" href="#/food/recipes">${icon('back')} All recipes</a>
    <article class="card recipe-page">
      ${img ? `<div class="recipe-hero" style="background-image:url('${esc(img)}')" role="img" aria-label="${esc(r.title)}"></div>` : ''}
      <h2 class="recipe-h">${esc(r.title)}</h2>
      <p class="muted">${esc([minutes(r.total_minutes), r.cuisine].filter(Boolean).join(' · '))}
        ${r.url ? ` ${r.total_minutes || r.cuisine ? '· ' : ''}<a href="${esc(/^https?:\/\//.test(r.url) ? r.url : '#')}" target="_blank" rel="noopener noreferrer">Original recipe</a>` : ''}</p>
      ${(r.tags || []).length ? `<p class="recipe-tags">${r.tags.map(t => `<span class="badge">${esc(t)}</span>`).join('')}</p>` : ''}
      <div class="btn-row recipe-act">
        <button class="btn sage" data-cook ${ings.length || r.method_notes ? '' : 'disabled'}>${icon('food')} Cook</button>
        <button class="btn" data-plan>${icon('calendar')} Plan it</button>
        <button class="btn" data-shop ${ings.length ? '' : 'disabled'}>${icon('cart')} Shop</button></div>
      ${planned.length ? `<p class="hint">Planned: ${planned.slice(0, 3).map(m => esc(friendlyDate(m.date))).join(', ')}</p>` : ''}
      <div class="recipe-sec"><h3>Ingredients</h3>
        ${base ? `<span class="stepper"><button class="mini" data-less aria-label="Fewer servings" ${serves <= 1 ? 'disabled' : ''}>−</button>
          <label class="inline">Serves <input class="input sm num" id="r-serves" type="number" inputmode="numeric" min="1" max="99" value="${serves}" aria-label="Servings"></label>
          <button class="mini" data-more aria-label="More servings" ${serves >= 99 ? 'disabled' : ''}>+</button></span>` : ''}</div>
      ${base && serves !== base ? `<p class="hint">Changed from ${esc(base)} servings. Amounts inside the method and cooking times are not changed. <button class="linkish" data-orig>Back to ${esc(base)}</button></p>` : ''}
      ${!base && ings.length ? `<form class="inline-ask" id="f-base"><label for="r-base">How many does this recipe serve? Add it to change the amounts for more or fewer people.</label>
        <span><input class="input sm num" id="r-base" type="number" inputmode="numeric" min="1" max="99"><button class="btn sm-btn" type="submit">Save</button></span></form>` : ''}
      ${noAmount && (base || noAmount < ings.length) ? `<p class="hint">${noAmount === 1 ? '1 ingredient has' : `${noAmount} ingredients have`} no amount, so ${noAmount === 1 ? 'it stays' : 'they stay'} as written. <button class="linkish" data-edit2>Add amounts</button></p>` : ''}
      ${ings.length ? `<ul class="ing-list">${ings.map(i => [i, scaledParts(i, factor)]).map(([i, p]) => `<li><span class="ing-q">${esc(p.qty)}</span>
        <span>${esc(i.name)}${p.note ? ` <span class="muted">${esc(p.note)}</span>` : ''}${i.optional ? ' <span class="badge">optional</span>' : ''}
        ${i.preferred_supermarket_id && shopLabel(i.preferred_supermarket_id) ? ` <span class="muted">· ${esc(shopLabel(i.preferred_supermarket_id))}</span>` : ''}</span></li>`).join('')}</ul>`
        : '<p class="muted">No ingredients yet. Tap Edit to add them.</p>'}
      ${r.method_notes ? `<div class="recipe-sec"><h3>Method</h3></div><div class="method">${esc(r.method_notes)}</div>` : ''}
      <div class="btn-row" style="margin-top:16px"><button class="btn" data-del>${icon('trash')} Delete</button>
        <button class="btn" data-edit>Edit</button></div>
    </article>`;
  const setServes = (n) => { scaleBy[id] = Math.min(99, Math.max(1, n || base)); recipePage(main, id); };
  main.querySelector('#r-serves')?.addEventListener('change', (e) => setServes(Number(e.target.value)));
  main.querySelector('[data-less]')?.addEventListener('click', () => { setServes(serves - 1); main.querySelector('[data-less]')?.focus(); });
  main.querySelector('[data-more]')?.addEventListener('click', () => { setServes(serves + 1); main.querySelector('[data-more]')?.focus(); });
  main.querySelector('[data-orig]')?.addEventListener('click', () => setServes(base));
  main.querySelector('[data-edit2]')?.addEventListener('click', () => openRecipeEditor(id));
  main.querySelector('#f-base')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const n = Number(main.querySelector('#r-base').value);
    if (!(n >= 1 && n <= 99)) return;
    document.activeElement?.blur();
    try { await update('Recipes', id, { servings: n }); toast('Saved. You can now change the servings.'); recipePage(main, id); } catch (ex) { toastError(ex); }
  });
  main.querySelector('[data-cook]').addEventListener('click', () => openCook(id, factor, serves));
  main.querySelector('[data-edit]').addEventListener('click', () => openRecipeEditor(id));
  main.querySelector('[data-plan]').addEventListener('click', () => openPlanRecipe(id, serves));
  main.querySelector('[data-shop]').addEventListener('click', () => openAddToGrocery(id, factor));
  main.querySelector('[data-del]').addEventListener('click', async () => {
    try {
      const undo = await remove('Recipes', id);
      location.hash = '#/food/recipes';
      toast(`Deleted “${r.title}”`, { action: 'Undo', onAction: () => undo().then(() => { location.hash = '#/food/recipes/' + id; }).catch(toastError) });
    } catch (e) { toastError(e); }
  });
}

// ---------------------------------------------------------------------------
// New recipe: import, paste or type
// ---------------------------------------------------------------------------
export function openNewRecipe() {
  const { sheet, close } = openSheet(`<h2>New recipe</h2>
    <div class="list">
      <button class="row" data-how="link"><span class="icon">${icon('link')}</span><span class="body"><span class="title">Import from a link</span>
        <span class="sub" style="display:block">Recipe websites, and public Instagram, TikTok or YouTube posts</span></span>${icon('chevron', 'chev')}</button>
      <button class="row" data-how="paste"><span class="icon">${icon('copy')}</span><span class="body"><span class="title">Paste a recipe</span>
        <span class="sub" style="display:block">From Instagram, TikTok, YouTube or a message. English or 中文</span></span>${icon('chevron', 'chev')}</button>
      <button class="row" data-how="type"><span class="icon">${icon('note')}</span><span class="body"><span class="title">Type it in</span></span>${icon('chevron', 'chev')}</button>
    </div><button class="btn block" style="margin-top:12px" data-close>Cancel</button>`, { label: 'New recipe' });
  sheet.querySelectorAll('[data-how]').forEach(b => b.addEventListener('click', () => {
    close();
    ({ link: openImport, paste: openPaste, type: () => openRecipeEditor(null) })[b.dataset.how]();
  }));
}

function openImport() {
  const { sheet, close } = openSheet(`<h2>Import from a link</h2>
    <form id="f-imp" novalidate>
      <div class="field"><label for="imp-url">Recipe link</label>
        <input class="input" id="imp-url" type="url" inputmode="url" placeholder="https://…" autofocus autocomplete="off"></div>
      <p class="hint">ME reads the recipe on the page, or the post's caption, then shows them to you to check before saving.</p>
      <div class="error-text" id="imp-err" role="alert"></div>
      <div class="btn-row"><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="submit">Import</button></div>
    </form>`, { label: 'Import recipe' });
  const f = sheet.querySelector('#f-imp');
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const url = f.querySelector('#imp-url').value.trim();
    const err = f.querySelector('#imp-err');
    if (!/^https?:\/\//i.test(url)) { err.textContent = 'Paste the full link, starting with https://'; return; }
    busy(f.querySelector('[type=submit]'), async () => {
      try {
        const d = await api('recipes.import', { url });
        close();
        const draft = toDraft(d);
        if (d.text && draft._ings.length) toast('Read from the post\'s caption. Check everything, then save.', { ms: 7000 });
        else if (!draft._ings.length) toast('That page didn\'t list its ingredients in a way ME can read. Paste them in.', { ms: 7000 });
        openRecipeEditor(null, draft);
      } catch (ex) {
        err.innerHTML = esc(ex.message) + (ex.code === 'PASTE_ONLY' ? ' <button class="btn ghost sm-btn" type="button" data-to-paste>Paste instead</button>' : '');
        err.querySelector('[data-to-paste]')?.addEventListener('click', () => { close(); openPaste(url); });
      }
    });
  });
}

function openPaste(url = '', draft = {}) {
  const { sheet, close } = openSheet(`<h2>Paste a recipe</h2>
    ${draft._sharedId ? `<p class="hint" style="margin-bottom:10px">ME couldn't see the recipe in this post.${/^https?:/.test(url) ? ` <a href="${esc(url)}" target="_blank" rel="noopener noreferrer">Open the post</a>, copy its caption and paste it here.` : ''}</p>` : ''}
    <form id="f-paste" novalidate>
      <div class="field"><label for="ps-text">Recipe text</label>
        <textarea class="input" id="ps-text" rows="10" style="min-height:200px" placeholder="Paste the whole caption or message. ME finds the ingredients and the method.&#10;&#10;e.g.&#10;Ingredients:&#10;500g chicken wings&#10;2 tbsp soy sauce&#10;&#10;材料：雞蛋 2隻、豉油 2湯匙" autofocus></textarea></div>
      <div class="field"><label for="ps-url">Link to the post (optional)</label><input class="input" id="ps-url" type="url" inputmode="url" value="${esc(url)}" placeholder="https://www.instagram.com/p/…"></div>
      <div class="error-text" id="ps-err" role="alert"></div>
      <div class="btn-row"><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="submit">Read it</button></div>
    </form>`, { label: 'Paste a recipe' });
  const f = sheet.querySelector('#f-paste');
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = f.querySelector('#ps-text').value;
    if (!text.trim()) { f.querySelector('#ps-err').textContent = 'Paste the recipe text first.'; return; }
    const r = parseRecipeText(text);
    close();
    openRecipeEditor(null, { ...draft, title: r.title || draft.title || '', url: f.querySelector('#ps-url').value.trim() || null, servings: draft.servings ?? r.servings,
      total_minutes: draft.total_minutes ?? r.minutes, method_notes: r.method || null, _ings: r.ingredients });
    toast(r.ingredients.length ? `Found ${r.ingredients.length} ingredient${r.ingredients.length === 1 ? '' : 's'}. Check them, then save.` : 'No ingredients found. Add them below.', { ms: 6000 });
  });
}

// ---------------------------------------------------------------------------
// Editor
// ---------------------------------------------------------------------------
export function openRecipeEditor(id, draft = {}) {
  const r = id ? byId('Recipes', id) : null;
  const v = r || { title: '', ...draft };
  let ings = (r ? ingredientsOf(id) : (draft._ings || [])).map(i => ({ id: i.id, name: i.name, quantity: i.quantity ?? null, unit: i.unit || '',
    note: i.note || '', preferred_supermarket_id: i.preferred_supermarket_id || suggestShop(i.name) || '', optional: !!i.optional, original_text: i.original_text || null }));
  const { sheet, close } = openSheet(`
    <h2>${r ? 'Edit recipe' : 'New recipe'}</h2>
    <form id="f-r" novalidate>
      <div class="field"><label for="re-title">Name</label><input class="input" id="re-title" maxlength="200" value="${esc(v.title || '')}" autocomplete="off"></div>
      <div class="grid two" style="gap:10px">
        <div class="field"><label for="re-serv">Serves</label><input class="input" id="re-serv" type="number" min="1" max="99" value="${v.servings ?? ''}"></div>
        <div class="field"><label for="re-min">Total time (min)</label><input class="input" id="re-min" type="number" min="0" max="10000" value="${v.total_minutes ?? ''}"></div>
      </div>
      <div class="grid two" style="gap:10px">
        <div class="field"><label for="re-cui">Cuisine (optional)</label><input class="input" id="re-cui" maxlength="60" value="${esc(v.cuisine || '')}" placeholder="e.g. Cantonese"></div>
        <div class="field"><label for="re-tags">Tags (optional)</label><input class="input" id="re-tags" maxlength="200" value="${esc((v.tags || []).join(', '))}" placeholder="quick, veggie"></div>
      </div>
      <div class="field"><label>Ingredients</label><div id="re-ings"></div>
        <details class="fold"><summary>${icon('plus')} Add several at once</summary>
          <textarea class="input" id="re-bulk" rows="4" placeholder="One per line, e.g.&#10;200g rice&#10;雞蛋 2隻"></textarea>
          <button class="btn" type="button" data-bulk style="margin-top:8px">Add these</button></details>
        <button class="btn ghost" type="button" data-ing-add>${icon('plus')} Add an ingredient</button></div>
      <div class="field"><label for="re-method">Method (optional)</label><textarea class="input" id="re-method" rows="6" style="min-height:140px">${esc(v.method_notes || '')}</textarea></div>
      <div class="grid two" style="gap:10px">
        <div class="field"><label for="re-url">Link (optional)</label><input class="input" id="re-url" type="url" inputmode="url" value="${esc(v.url || '')}"></div>
        <div class="field"><label for="re-img">Photo link (optional)</label><input class="input" id="re-img" type="url" inputmode="url" value="${esc(v.image_url || '')}" placeholder="https://…jpg"></div>
      </div>
      <div class="error-text" id="re-err" role="alert"></div>
      <div class="btn-row"><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="submit">Save recipe</button></div>
      ${unitDatalist('units-re')}
    </form>`, { label: r ? 'Edit recipe' : 'New recipe' });
  const f = sheet.querySelector('#f-r'), $ = (s) => f.querySelector(s);
  const box = $('#re-ings');

  const draw = () => {
    box.innerHTML = ings.length ? ings.map((i, k) => `<div class="ing-row" data-k="${k}">
      <div class="ing-line">
        <input class="input sm ing-qty" data-f="quantity" type="number" inputmode="decimal" min="0" step="any" value="${i.quantity ?? ''}" aria-label="Quantity">
        <input class="input sm ing-unit" data-f="unit" list="units-re" maxlength="20" value="${esc(i.unit)}" aria-label="Unit" placeholder="unit">
        <input class="input sm ing-name" data-f="name" maxlength="200" value="${esc(i.name)}" aria-label="Ingredient" placeholder="Ingredient">
        <button type="button" class="mini" data-del="${k}" aria-label="Remove ${esc(i.name)}">${icon('x')}</button></div>
      <div class="ing-line ing-sub">
        <input class="input sm" data-f="note" maxlength="200" value="${esc(i.note)}" aria-label="Note" placeholder="note, e.g. diced">
        <select class="input sm" data-f="preferred_supermarket_id" aria-label="Usual shop">${shopOptions(i.preferred_supermarket_id, { none: 'Any shop' })}</select>
        <label class="check sm"><input type="checkbox" data-f="optional" ${i.optional ? 'checked' : ''}><span>optional</span></label>
        <button type="button" class="mini" data-up="${k}" ${k ? '' : 'disabled'} aria-label="Move up">${icon('up')}</button></div></div>`).join('')
      : '<p class="muted" style="margin-bottom:8px">No ingredients yet.</p>';
    box.querySelectorAll('[data-f]').forEach(x => x.addEventListener(x.type === 'checkbox' ? 'change' : 'input', () => {
      const k = Number(x.closest('[data-k]').dataset.k), fld = x.dataset.f;
      ings[k][fld] = x.type === 'checkbox' ? x.checked : x.value;
    }));
    box.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => { ings.splice(Number(b.dataset.del), 1); draw(); }));
    box.querySelectorAll('[data-up]').forEach(b => b.addEventListener('click', () => { const k = Number(b.dataset.up); [ings[k - 1], ings[k]] = [ings[k], ings[k - 1]]; draw(); }));
  };
  draw();
  f.querySelector('[data-ing-add]').addEventListener('click', () => {
    ings.push({ name: '', quantity: null, unit: '', note: '', preferred_supermarket_id: '', optional: false }); draw();
    box.querySelector('.ing-row:last-child .ing-qty')?.focus();
  });
  f.querySelector('[data-bulk]').addEventListener('click', () => {
    const add = ingredientLines($('#re-bulk').value);
    add.forEach(i => ings.push({ name: i.name, quantity: i.quantity, unit: i.unit || '', note: i.note || '', preferred_supermarket_id: suggestShop(i.name) || '', optional: false, original_text: i.original_text }));
    $('#re-bulk').value = ''; draw();
  });

  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const err = $('#re-err');
    const title = $('#re-title').value.trim();
    if (!title) { err.textContent = 'Give the recipe a name.'; return; }
    const clean = ings.filter(i => String(i.name || '').trim());
    const num = (x) => { const n = x === '' || x == null ? null : Number(x); return Number.isFinite(n) ? n : null; };
    const recipe = { title, servings: num($('#re-serv').value), total_minutes: num($('#re-min').value) != null ? Math.round(num($('#re-min').value)) : null,
      cuisine: $('#re-cui').value.trim() || null, tags: $('#re-tags').value.split(/[,，]/).map(s => s.trim()).filter(Boolean),
      method_notes: $('#re-method').value.trim() || null, url: $('#re-url').value.trim() || null, image_url: $('#re-img').value.trim() || null };
    if (recipe.url && !/^https?:\/\//.test(recipe.url)) { err.textContent = 'The link must start with https://'; return; }
    if (recipe.image_url && !/^https:\/\//.test(recipe.image_url)) { err.textContent = 'The photo link must start with https://'; return; }
    const ingredients = clean.map(i => ({ id: i.id, name: i.name.trim(), quantity: num(i.quantity), unit: (i.unit || '').trim() || null,
      note: (i.note || '').trim() || null, preferred_supermarket_id: i.preferred_supermarket_id || null, optional: !!i.optional, original_text: i.original_text || null }));
    busy(f.querySelector('[type=submit]'), async () => {
      try {
        const res = await saveRecipe({ id, recipe, ingredients });
        close(); toast(r ? 'Recipe saved' : 'Recipe added');
        if (!r && draft._sharedId) markShared(draft._sharedId, res.recipe.id);
        location.hash = '#/food/recipes/' + res.recipe.id;
      } catch (ex) {
        if (ex.code === 'CONFLICT') err.textContent = 'This recipe was changed on another device. Close and open it again to see the latest.';
        else err.textContent = ex.message;
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Recipe -> grocery list, recipe -> meal plan
// ---------------------------------------------------------------------------
export function openAddToGrocery(rid, factor = 1) {
  const r = byId('Recipes', rid);
  const onList = new Set(rows('GroceryItems').filter(g => !g.purchased).map(g => normName(g.name)));
  const inFridge = new Set(rows('PantryItems').map(p => normName(p.name)));
  const items = ingredientsOf(rid).map(i => {
    const n = normName(i.name);
    const why = onList.has(n) ? 'already on your list' : inFridge.has(n) ? 'in your fridge or pantry' : i.optional ? 'optional' : '';
    return { i, on: !why, why, shop: i.preferred_supermarket_id || suggestShop(i.name) || '', qty: i.quantity != null ? Math.round(i.quantity * factor * 100) / 100 : null };
  });
  const { sheet, close } = openSheet(`<h2>Add to grocery list</h2>
    <p class="muted" style="margin-bottom:10px">From ${esc(r.title)}${factor !== 1 ? ' (scaled)' : ''}. Untick anything you already have.</p>
    <div class="list">${items.map((x, k) => `<div class="row add-ing">
      <label class="check"><input type="checkbox" data-on="${k}" ${x.on ? 'checked' : ''}><span><strong>${esc(x.i.name)}</strong>
        ${x.qty != null || x.i.unit ? ` <span class="muted">${esc(formatQty(x.qty, x.i.unit))}</span>` : ''}
        ${x.why ? `<br><span class="hint" style="margin:0">${esc(x.why)}</span>` : ''}</span></label>
      <select class="input sm" data-shop="${k}" aria-label="Shop for ${esc(x.i.name)}">${shopOptions(x.shop, { none: 'Any shop' })}</select></div>`).join('')}</div>
    <div class="btn-row" style="margin-top:12px"><button class="btn" data-close>Cancel</button><button class="btn primary" data-go>Add to list</button></div>`, { label: 'Add to grocery list' });
  sheet.querySelectorAll('[data-shop]').forEach(s => s.addEventListener('change', () => { items[Number(s.dataset.shop)].shop = s.value; }));
  sheet.querySelectorAll('[data-on]').forEach(c => c.addEventListener('change', () => { items[Number(c.dataset.on)].on = c.checked; }));
  sheet.querySelector('[data-go]').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const pick = items.filter(x => x.on);
    if (!pick.length) { close(); return; }
    try {
      await createMany('GroceryItems', pick.map(x => ({ name: x.i.name, quantity: x.qty, unit: x.i.unit || null, note: x.i.note || null,
        supermarket_id: x.shop || null, purchased: false, source_type: 'recipe', source_id: rid })));
      close();
      toast(`Added ${pick.length} item${pick.length === 1 ? '' : 's'} to your grocery list`, { action: 'View', onAction: () => { location.hash = '#/food/grocery'; } });
    } catch (ex) { toastError(ex); }
  }));
}

export function openPlanRecipe(rid, servings) {
  const r = byId('Recipes', rid);
  const slots = listItems('MealSlots').filter(s => !s.archived);
  const hour = new Date().getHours();
  const guess = slots.find(s => s.default_time && Number(s.default_time.slice(0, 2)) > hour) || slots[slots.length - 1];
  const { sheet, close } = openSheet(`<h2>Plan ${esc(r.title)}</h2>
    <form id="f-pl" novalidate>
      <div class="grid two" style="gap:10px">
        <div class="field"><label for="pl-date">Day</label><input class="input" id="pl-date" type="date" value="${today()}"></div>
        <div class="field"><label for="pl-slot">Meal</label><select class="input" id="pl-slot">${slots.map(s =>
          `<option value="${esc(s.id)}" ${s === guess ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div></div>
      ${slots.length ? '' : '<p class="hint"><a href="#/more/lists/meal-slots" data-close>Set up your meal slots</a> (breakfast, lunch, dinner…) first.</p>'}
      <div class="field"><label for="pl-serv">Servings (optional)</label><input class="input" id="pl-serv" type="number" min="1" max="99" value="${servings ?? ''}"></div>
      <div class="btn-row"><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="submit" ${slots.length ? '' : 'disabled'}>Plan it</button></div>
    </form>`, { label: 'Plan recipe' });
  const f = sheet.querySelector('#f-pl');
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const date = f.querySelector('#pl-date').value; if (!date) return;
    busy(f.querySelector('[type=submit]'), async () => {
      try {
        await create('MealPlan', { date, slot_id: f.querySelector('#pl-slot').value, recipe_id: rid, title: r.title,
          servings: Number(f.querySelector('#pl-serv').value) || null });
        close(); toast(`Planned for ${friendlyDate(date).toLowerCase()}`, { action: 'View', onAction: () => { location.hash = '#/food/plan'; } });
      } catch (ex) { toastError(ex); }
    });
  });
}
