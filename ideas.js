// ME — Idea dump: capture an idea in seconds, ask to be reminded later,
// and turn the good ones into projects.
import { rows, byId, create, update, remove } from './store.js';
import { esc, icon, toast, toastError, openSheet, busy, relativeTime } from './ui.js';
import { today, addDays, friendlyDate } from './dates.js';
import { todoTabs } from './tasks.js';
import { openProjectBuilder } from './projects.js';

/** Ideas whose "remind me" date has arrived. */
export function ideasToRevisit(d = today()) {
  return rows('Ideas').filter(i => i.status === 'later' && i.remind_on && i.remind_on <= d)
    .sort((a, b) => a.remind_on.localeCompare(b.remind_on));
}

function ideaCard(i) {
  const due = i.status === 'later' && i.remind_on && i.remind_on <= today();
  const proj = i.project_id ? byId('Projects', i.project_id) : null;
  const notes = (i.notes || '').trim();
  return `<button class="idea ${due ? 'is-due' : ''}" data-idea="${esc(i.id)}">
    <span class="idea-title">${esc(i.title)}</span>
    ${notes ? `<span class="idea-notes">${esc(notes.length > 160 ? notes.slice(0, 160) + '…' : notes)}</span>` : ''}
    <span class="idea-meta">
      ${i.status === 'later' && i.remind_on ? `<span class="${due ? 'late' : ''}">${icon('bell')} ${due ? 'Revisit now' : 'Revisit ' + esc(friendlyDate(i.remind_on))}</span>` : ''}
      ${proj ? `<span class="tag-proj">${icon('folder')} ${esc(proj.title)}</span>` : ''}
      <span class="muted">${esc(relativeTime(i.created_at))}</span></span></button>`;
}

export const ideas = {
  title: 'Ideas', tab: 'todo', live: true,
  render(main) {
    const all = rows('Ideas').sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    const due = ideasToRevisit();
    const inbox = all.filter(i => (i.status || 'inbox') === 'inbox');
    const later = all.filter(i => i.status === 'later' && !due.includes(i)).sort((a, b) => String(a.remind_on || '9').localeCompare(String(b.remind_on || '9')));
    const made = all.filter(i => i.status === 'project');
    const archived = all.filter(i => i.status === 'archived');

    main.innerHTML = `
      ${todoTabs('ideas')}
      <form class="capture card" id="cap" autocomplete="off">
        <label for="cap-title" class="capture-label">${icon('bulb')} Got an idea? Dump it here.</label>
        <div class="quickadd"><input class="input" id="cap-title" maxlength="200" placeholder="e.g. Start a herb garden on the balcony">
          <button class="btn primary" type="submit">Save</button></div>
        <p class="hint">Add details, a reminder, or turn it into a project later.</p>
      </form>
      ${due.length ? `<div class="section-title">Time to revisit</div><div class="ideas">${due.map(ideaCard).join('')}</div>` : ''}
      <div class="section-title">New ideas${inbox.length ? ` (${inbox.length})` : ''}</div>
      ${inbox.length ? `<div class="ideas">${inbox.map(ideaCard).join('')}</div>` : '<p class="muted" style="margin:0 2px">Nothing new. Your next idea goes in the box above.</p>'}
      ${later.length ? `<div class="section-title">Remind me later</div><div class="ideas">${later.map(ideaCard).join('')}</div>` : ''}
      ${made.length ? `<div class="section-title">Became projects</div><div class="ideas">${made.map(ideaCard).join('')}</div>` : ''}
      ${archived.length ? `<details class="fold"><summary class="section-title">Archived (${archived.length})</summary><div class="ideas">${archived.map(ideaCard).join('')}</div></details>` : ''}`;

    const cap = main.querySelector('#cap');
    cap.addEventListener('submit', async (e) => {
      e.preventDefault();
      const inp = cap.querySelector('#cap-title'); const title = inp.value.trim();
      if (!title) return;
      inp.value = '';
      try { await create('Ideas', { title, status: 'inbox' }); toast('Idea saved'); main.querySelector('#cap-title')?.focus(); }
      catch (err) { inp.value = title; toastError(err); }
    });
    main.querySelectorAll('[data-idea]').forEach(b => b.addEventListener('click', () => openIdea(b.dataset.idea)));
  }
};

/** Quick capture from anywhere (used by the + button). */
export function openIdeaCapture() { openIdea(null); }

export function openIdea(id) {
  const i = id ? byId('Ideas', id) : null;
  const d = today();
  let remind = i?.remind_on || '';
  const { sheet, close } = openSheet(`
    <h2>${i ? 'Idea' : 'New idea'}</h2>
    <form id="f-idea" novalidate>
      <div class="field"><label for="id-title">Idea</label>
        <input class="input" id="id-title" maxlength="200" value="${esc(i?.title || '')}" ${i ? '' : 'autofocus'}></div>
      <div class="field"><label for="id-notes">Notes (optional)</label>
        <textarea class="input" id="id-notes" rows="4" style="min-height:100px" placeholder="Anything you know so far: links, costs, first thoughts. Lines starting with - become steps if you turn it into a project.">${esc(i?.notes || '')}</textarea></div>
      <div class="field"><label>Remind me to revisit</label>
        <div class="chips tight">
          <button type="button" class="chip" data-rem="${addDays(d, 1)}">Tomorrow</button>
          <button type="button" class="chip" data-rem="${addDays(d, 7)}">In a week</button>
          <button type="button" class="chip" data-rem="${addDays(d, 30)}">In a month</button>
          <button type="button" class="chip" data-rem="">No reminder</button></div>
        <input class="input" id="id-rem" type="date" value="${esc(remind)}" min="${d}" style="max-width:220px" aria-label="Reminder date">
        <div class="hint">On that day it shows on Home${'' /* Phase 3 adds email */} and here under “Time to revisit”.</div></div>
      <div class="error-text" id="id-err" role="alert"></div>
      <div class="btn-row"><button class="btn" type="button" ${i ? 'data-del' : 'data-close'}>${i ? icon('trash') + ' Delete' : 'Cancel'}</button>
        <button class="btn primary" type="submit">Save</button></div>
      ${i ? `<div class="idea-actions">
        ${i.status === 'project' && i.project_id && byId('Projects', i.project_id)
          ? `<a class="btn sage block" href="#/projects/${esc(i.project_id)}" data-close>${icon('folder')} Open the project</a>`
          : `<button class="btn sage block" type="button" data-project>${icon('folder')} Turn it into a project</button>`}
        <button class="btn ghost block" type="button" data-archive>${i.status === 'archived' ? 'Move back to New ideas' : 'Archive (not now)'}</button></div>` : ''}
    </form>`, { label: i ? 'Idea' : 'New idea' });

  const f = sheet.querySelector('#f-idea');
  f.querySelectorAll('[data-rem]').forEach(b => b.addEventListener('click', () => { f.querySelector('#id-rem').value = b.dataset.rem; }));
  const values = () => {
    const rem = f.querySelector('#id-rem').value || null;
    const base = { title: f.querySelector('#id-title').value.trim(), notes: f.querySelector('#id-notes').value.trim() || null, remind_on: rem };
    if (!i || i.status === 'inbox' || i.status === 'later') base.status = rem ? 'later' : 'inbox';
    return base;
  };
  const save = async () => {
    const v = values();
    if (!v.title) { f.querySelector('#id-err').textContent = 'Please write the idea.'; return null; }
    return i ? update('Ideas', i.id, v) : create('Ideas', { ...v, status: v.status || 'inbox' });
  };
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(f.querySelector('[type=submit]'), async () => {
      try { const r = await save(); if (r) { close(); toast(r.remind_on ? `Saved. I'll remind you ${friendlyDate(r.remind_on).toLowerCase()}.` : 'Idea saved'); } }
      catch (ex) { f.querySelector('#id-err').textContent = ex.code === 'CONFLICT' ? 'Changed on another device. Close and reopen to see the latest.' : ex.message; }
    });
  });
  sheet.querySelector('[data-project]')?.addEventListener('click', async () => {
    try { const r = await save(); if (!r) return; close(); openProjectBuilder({ idea: r }); } catch (ex) { toastError(ex); }
  });
  sheet.querySelector('[data-archive]')?.addEventListener('click', async () => {
    try {
      const to = i.status === 'archived' ? 'inbox' : 'archived';
      await update('Ideas', i.id, { status: to, remind_on: null }, { force: true });
      close(); toast(to === 'archived' ? 'Archived' : 'Moved back to New ideas');
    } catch (ex) { toastError(ex); }
  });
  sheet.querySelector('[data-del]')?.addEventListener('click', async () => {
    close();
    try {
      const undo = await remove('Ideas', i.id);
      toast('Idea deleted', { action: 'Undo', onAction: () => undo().then(() => toast('Idea restored')).catch(toastError) });
    } catch (ex) { toastError(ex); }
  });
}
