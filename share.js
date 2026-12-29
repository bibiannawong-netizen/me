// ME — recipes sent from a phone's Share list ("Share to ME"), and the screen
// that sets a phone up. Nothing becomes a recipe until you've checked it.
import { api } from './api.js';
import { API_URL } from './config.js';
import { rows, byId, remove, update } from './store.js';
import { esc, icon, toast, toastError, openSheet, confirmDialog, busy, relativeTime } from './ui.js';
import { ingredientLines, parseRecipeText } from './ingredients.js';

export const sharedNew = () => rows('SharedRecipes').filter(s => (s.status || 'new') === 'new')
  .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));

const siteOf = (u) => { try { return new URL(u).hostname.replace(/^(www|m)\./, ''); } catch { return ''; } };

/** A shared item (or an import reply) -> what the recipe editor opens with. */
export function toDraft(s) {
  const base = { url: s.url || null, image_url: s.image_url || null, servings: s.servings ?? null, total_minutes: s.total_minutes ?? null,
    cuisine: s.cuisine || null, tags: s.tags || [] };
  if (s.ingredients?.length) return { ...base, title: s.title || '', method_notes: s.method_notes || null, _ings: s.ingredients.flatMap(t => ingredientLines(t)) };
  const r = parseRecipeText(s.text || '');
  return { ...base, title: r.title || s.title || '', servings: base.servings ?? r.servings, total_minutes: base.total_minutes ?? r.minutes,
    method_notes: s.method_notes || r.method || null, _ings: r.ingredients };
}

function describe(s) {
  const d = toDraft(s);
  const n = d._ings.length;
  return { title: d.title || (siteOf(s.url) ? `Post from ${siteOf(s.url)}` : 'Shared recipe'), empty: !n && !d.method_notes,
    sub: [n ? `${n} ingredient${n === 1 ? '' : 's'}` : d.method_notes ? 'No ingredients found' : 'Needs its caption pasted', siteOf(s.url),
      s.shared_by ? `from ${s.shared_by}` : ''].filter(Boolean).join(' · ') };
}

/** The "waiting to be checked" list at the top of Recipes. */
export function sharedSection() {
  const list = sharedNew();
  if (!list.length) return '';
  return `<div class="section-title" style="margin-top:4px">Shared, waiting for you to check</div>
    <div class="list shared-list">${list.map(s => { const d = describe(s); return `<div class="gitem">
      <button class="gmain shared-open" data-shared="${esc(s.id)}"><span class="gname">${esc(d.title)}</span>
        <span class="gmeta">${d.empty ? `<span class="late">${esc(d.sub)}</span>` : esc(d.sub)}</span></button>
      <button class="mini" data-shared-x="${esc(s.id)}" aria-label="Remove ${esc(d.title)}">${icon('x')}</button></div>`; }).join('')}</div>`;
}

/** open = { editor(draft), paste({url, title, onRead}) } — passed in by recipes.js. */
export function bindShared(main, open) {
  main.querySelectorAll('[data-shared]').forEach(b => b.addEventListener('click', () => {
    const s = byId('SharedRecipes', b.dataset.shared); if (!s) return;
    const d = { ...toDraft(s), _sharedId: s.id };
    if (!d._ings.length && !d.method_notes) open.paste(s.url || '', d);
    else open.editor(d);
  }));
  main.querySelectorAll('[data-shared-x]').forEach(b => b.addEventListener('click', async () => {
    try {
      const undo = await remove('SharedRecipes', b.dataset.sharedX);
      toast('Removed', { action: 'Undo', onAction: () => undo().catch(toastError) });
    } catch (e) { toastError(e); }
  }));
}

/** Called once a shared recipe has been saved to the library. */
export async function markShared(id, recipeId) {
  if (!byId('SharedRecipes', id)) return;
  try { await update('SharedRecipes', id, { status: 'added', recipe_id: recipeId }, { force: true }); }
  catch (e) { toast('Recipe saved, but it may still show as waiting. Remove it from the list.', { error: true }); }
}

// ---------------------------------------------------------------------------
// More → Share to ME
// ---------------------------------------------------------------------------
const STEPS = [
  ['On the iPhone, open the <strong>Shortcuts</strong> app, tap <strong>+</strong>, and rename the shortcut <strong>Add to ME</strong>.'],
  ['Tap the <strong>ⓘ</strong> button, turn on <strong>Show in Share Sheet</strong>, then go back.'],
  ['At the top it now says it receives a list of things. Tap that list, tap <strong>Clear</strong>, and tick only <strong>URLs</strong> and <strong>Text</strong>.'],
  ['Add the action <strong>Get Contents of URL</strong>. Paste this in its URL box:', 'url'],
  ['Open that action\'s options (the small arrow). Set <strong>Method</strong> to <strong>POST</strong> and <strong>Request Body</strong> to <strong>JSON</strong>.'],
  ['Tap <strong>Add new field → Text</strong>. Name it <code>key</code> and paste this as its text:', 'key'],
  ['Tap <strong>Add new field → Text</strong> again. Name it <code>input</code>, tap its text box, and choose <strong>Shortcut Input</strong> above the keyboard.'],
  ['Add the action <strong>Show Notification</strong>. Replace its text with <strong>Contents of URL</strong>, then tap <strong>Done</strong>.']
];
const strip = (h) => h.replace(/<[^>]+>/g, '');
const fullUrl = () => new URL(API_URL, location.href).href;

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied'); }
  catch { toast('Couldn\'t copy. Press and hold the text to copy it.', { error: true }); }
}

function openSteps({ label, key }) {
  const val = { url: fullUrl(), key };
  const plain = `Add "Share to ME" on ${label}\n\n` + STEPS.map(([t, v], i) => `${i + 1}. ${strip(t)}${v ? `\n${val[v]}` : ''}`).join('\n\n')
    + '\n\nThen in Instagram, TikTok or Safari: Share, then Add to ME (in some apps, tap Share to… or More first).';
  const { sheet } = openSheet(`<h2>Set up ${esc(label)}</h2>
    <p class="hint" style="margin-bottom:10px">About 3 minutes, once. The key is only shown now. If you close this early, remove the phone and add it again.</p>
    <ol class="setup-steps">${STEPS.map(([t, v]) => `<li>${t}${v ? `<div class="copybox"><code>${esc(val[v])}</code>
      <button class="btn sm-btn" type="button" data-copy="${v}">${icon('copy')} Copy</button></div>` : ''}</li>`).join('')}</ol>
    <p class="hint">Then share any post or recipe page and pick <strong>Add to ME</strong>. In some apps you tap <strong>Share to…</strong> or <strong>More</strong> first. The first time, tap <strong>Allow</strong>.</p>
    <div class="btn-row" style="margin-top:14px"><button class="btn" type="button" data-send>${icon('copy')} Copy all steps</button>
      <button class="btn primary" type="button" data-close>Done</button></div>`, { label: `Set up ${label}` });
  sheet.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', () => copy(val[b.dataset.copy])));
  sheet.querySelector('[data-send]').addEventListener('click', () => copy(plain));
}

function openNewPhone(done) {
  const { sheet, close } = openSheet(`<h2>Set up a phone</h2>
    <form id="f-phone" novalidate>
      <div class="field"><label for="sh-name">Whose phone is it?</label>
        <input class="input" id="sh-name" maxlength="40" placeholder="e.g. My iPhone" autocomplete="off" autofocus></div>
      <p class="hint">Recipes shared from it show this name.</p>
      <div class="error-text" id="sh-err" role="alert"></div>
      <div class="btn-row"><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="submit">Next</button></div>
    </form>`, { label: 'Set up a phone' });
  const f = sheet.querySelector('#f-phone');
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const label = f.querySelector('#sh-name').value.trim();
    if (!label) { f.querySelector('#sh-err').textContent = 'Give the phone a name.'; return; }
    busy(f.querySelector('[type=submit]'), async () => {
      try { const k = await api('share.newKey', { label }); close(); done(); openSteps(k); }
      catch (ex) { f.querySelector('#sh-err').textContent = ex.message; }
    });
  });
}

export const shareSetup = {
  title: 'Share to ME', tab: 'more', back: '#/more',
  async render(main) {
    main.innerHTML = '<div class="card"><div class="empty"><span class="spinner" style="display:inline-block"></span></div></div>';
    let list;
    try { list = await api('share.keys'); } catch (e) { main.innerHTML = `<div class="card"><p>${esc(e.message)}</p></div>`; return; }
    main.innerHTML = `
      <div class="card"><h3 aria-level="2">${icon('phone')} Send recipes to ME from any app</h3>
        <p>In Instagram, TikTok, YouTube, Safari and others, tap Share and pick <strong>Add to ME</strong>. The recipe waits at the top of
        <a href="#/food/recipes">Recipes</a> for you to check and save.</p>
        <button class="btn primary block" style="margin-top:14px" data-new-phone>${icon('plus')} Set up a phone</button></div>
      ${list.length ? `<div class="section-title">Phones that can share</div><div class="list">${list.map(k => `
        <div class="row" style="cursor:default"><span class="icon">${icon('phone')}</span><span class="body"><span class="title">${esc(k.label)}</span>
          <span class="sub" style="display:block">${k.last_used_at ? `Last shared ${esc(relativeTime(k.last_used_at))}` : 'Not used yet'}</span></span>
          <button class="btn ghost" data-revoke="${esc(k.id)}" data-label="${esc(k.label)}">Remove</button></div>`).join('')}</div>` : ''}
      <p class="hint" style="margin-top:14px">A phone set up here can only add recipes for you to check. It can't see or change anything else in ME.</p>
      <p class="hint">Private posts, and videos that only say the recipe out loud, can't be read. ME keeps the link so you can paste or type the rest.</p>`;
    main.querySelector('[data-new-phone]').addEventListener('click', () => openNewPhone(() => shareSetup.render(main)));
    main.querySelectorAll('[data-revoke]').forEach(b => b.addEventListener('click', async () => {
      if (!await confirmDialog({ title: `Remove ${b.dataset.label}?`, message: 'It won\'t be able to share to ME until you set it up again. Recipes it already sent stay.', confirmLabel: 'Remove', danger: true })) return;
      busy(b, async () => { try { await api('share.revoke', { id: b.dataset.revoke }); toast('Phone removed'); shareSetup.render(main); } catch (e) { toastError(e); } });
    }));
  }
};
