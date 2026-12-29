// ME — cooking mode: big ingredients checklist and steps, with the screen kept
// on where the phone allows it. If the phone refuses, it says so.
import { byId, rows } from './store.js';
import { esc, icon } from './ui.js';
import { scaledParts, methodSteps } from './ingredients.js';
import { pref } from './foodutil.js';

const LONGEST = 24 * 3600 * 1000;   // ticks are remembered for a day

export function openCook(id, factor = 1, serves = null) {
  const r = byId('Recipes', id); if (!r) return;
  const ings = rows('RecipeIngredients').filter(i => i.recipe_id === id).sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  const steps = methodSteps(r.method_notes);
  const saved = pref.get('cook.' + id);
  let done = new Set(saved && Date.now() - saved.at < LONGEST ? saved.done : []);
  const save = () => pref.set('cook.' + id, { at: Date.now(), done: [...done] });
  const prevFocus = document.activeElement;

  const el = document.createElement('div');
  el.className = 'cook'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', `Cooking ${r.title}`);
  let n = 0;
  const item = (key, html) => `<label class="cook-item"><input type="checkbox" data-k="${esc(key)}" ${done.has(key) ? 'checked' : ''}><span>${html}</span></label>`;
  el.innerHTML = `<div class="cook-top"><button class="btn" data-x>${icon('x')} Close</button><span class="cook-wake" role="status"></span></div>
    <div class="cook-warn" hidden role="alert"></div>
    <div class="cook-body"><h2 tabindex="-1">${esc(r.title)}</h2>${serves ? `<p class="cook-serves">Serves ${esc(serves)}</p>` : ''}
      <h3>Ingredients</h3>${ings.length ? ings.map(i => { const p = scaledParts(i, factor);
        return item('i' + i.id, `${p.qty ? `<strong>${esc(p.qty)}</strong> ` : ''}${esc(i.name)}${p.note ? ` <span class="cook-note">${esc(p.note)}</span>` : ''}`); }).join('')
        : '<p class="cook-note">No ingredients saved for this recipe.</p>'}
      <h3>Steps</h3>${factor !== 1 && steps.length ? '<p class="cook-note">Amounts written inside the steps are the original ones. Cooking times may need adjusting.</p>' : ''}
      ${steps.length ? steps.map((s, k) => s.heading ? `<h4>${esc(s.text)}</h4>` : item('s' + k, `<strong>${++n}.</strong> ${esc(s.text)}`)).join('')
        : '<p class="cook-note">No steps saved for this recipe.</p>'}
      <button class="btn block" data-reset style="margin-top:22px">${icon('undo')} Untick everything</button></div>`;
  document.body.append(el); document.body.classList.add('cooking');
  el.querySelector('h2').focus({ preventScroll: true });
  el.querySelectorAll('[data-k]').forEach(c => c.addEventListener('change', () => { c.checked ? done.add(c.dataset.k) : done.delete(c.dataset.k); save(); }));
  el.querySelector('[data-reset]').addEventListener('click', () => { done = new Set(); save(); el.querySelectorAll('[data-k]').forEach(c => { c.checked = false; }); el.scrollTo({ top: 0 }); });

  // --- keeping the screen on ---
  let lock = null, open = true, asking = false;
  const chip = el.querySelector('.cook-wake'), warn = el.querySelector('.cook-warn');
  const show = (on) => {
    chip.textContent = on ? 'Screen stays on' : 'Screen may turn off'; chip.classList.toggle('off', !on); warn.hidden = on;
    if (on) return;
    warn.innerHTML = 'wakeLock' in navigator
      ? `<strong>Your phone won't keep the screen on.</strong> This usually means Low Power Mode is on, so turn that off and try again. If it still fails, go to Settings → Display &amp; Brightness → Auto-Lock and choose Never while you cook, then change it back. <button class="btn sm-btn" data-again>Try again</button>`
      : `<strong>This phone's software can't keep the screen on for ME.</strong> Update iOS, or go to Settings → Display &amp; Brightness → Auto-Lock and choose Never while you cook, then change it back.`;
    warn.querySelector('[data-again]')?.addEventListener('click', keepOn);
  };
  async function keepOn() {
    if (!open || asking || (lock && !lock.released) || document.visibilityState !== 'visible') return;
    if (!('wakeLock' in navigator)) return show(false);
    asking = true;
    try {
      const l = await navigator.wakeLock.request('screen');
      if (!open) { l.release().catch(() => {}); return; }
      lock = l; show(true);
      // The phone lets go when you leave the app (we ask again on return) or, say, when the battery runs low.
      l.addEventListener('release', () => { if (open && lock === l) { lock = null; if (document.visibilityState === 'visible') show(false); } });
    } catch { show(false); } finally { asking = false; }
  }
  const onVis = () => { if (document.visibilityState === 'visible') keepOn(); };
  const close = () => {
    if (!open) return; open = false;
    lock?.release().catch(() => {}); lock = null;
    document.removeEventListener('visibilitychange', onVis); document.removeEventListener('keydown', onKey); window.removeEventListener('hashchange', close);
    document.body.classList.remove('cooking'); el.remove(); prevFocus?.focus?.();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('visibilitychange', onVis); document.addEventListener('keydown', onKey); window.addEventListener('hashchange', close);
  el.querySelector('[data-x]').addEventListener('click', close);
  keepOn();
}
