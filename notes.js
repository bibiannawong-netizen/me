// ME — Household notes: titles, light markdown, an optional picture link,
// categories, pinning and search. Deleting can be undone.
import { rows, byId, create, update, remove } from './store.js';
import { esc, icon, toast, toastError, openSheet, busy, relativeTime } from './ui.js';
import { renderMarkdown, plainText } from './markdown.js';
import { listItems, COLOURS } from './lists.js';

let query = '';
let catFilter = '';

const noteCats = () => listItems('Categories', 'note');

export function sortedNotes() {
  return rows('Notes').sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
}

export function noteCard(n, cats = noteCats()) {
  const cat = cats.find(c => c.id === n.category_id);
  const img = n.image_url && /^https:\/\//.test(n.image_url) ? `<img class="note-img" src="${esc(n.image_url)}" alt="" loading="lazy" onerror="this.remove()">` : '';
  return `<div class="note" data-note="${esc(n.id)}" tabindex="0" role="button" aria-label="Open note ${esc(n.title)}">
    ${img}<div class="note-body">
      <h3 class="note-title" aria-level="2">${n.pinned ? `<span class="pin" title="Pinned">${icon('pin')}</span>` : ''}${esc(n.title)}</h3>
      <div class="note-text md">${renderMarkdown(n.body)}</div>
      <div class="note-foot">${cat ? `<span class="badge" style="background:${esc(cat.colour || COLOURS[0])}1f;color:${esc(cat.colour || COLOURS[0])}">${esc(cat.name)}</span>` : '<span></span>'}
        <span class="muted">${esc(relativeTime(n.updated_at))}</span></div>
    </div></div>`;
}

export function bindNoteCards(root) {
  root.querySelectorAll('[data-note]').forEach(el => {
    const open = (e) => { if (e.target.closest('a')) return; openNoteEditor(el.dataset.note); };
    el.addEventListener('click', open);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(e); });
  });
}

export const notes = {
  title: 'Notes', tab: 'more', back: '#/more', live: true,
  render(main) {
    const cats = noteCats();
    if (catFilter && !cats.some(c => c.id === catFilter)) catFilter = '';
    const q = query.trim().toLowerCase();
    const list = sortedNotes().filter(n =>
      (!catFilter || n.category_id === catFilter) &&
      (!q || (n.title + ' ' + plainText(n.body)).toLowerCase().includes(q)));
    const total = rows('Notes').length;

    main.innerHTML = `
      <div class="toolbar">
        <input class="input search" id="n-search" type="search" placeholder="Search notes" value="${esc(query)}" aria-label="Search notes">
        <button class="btn primary" data-new>${icon('plus')} New</button>
      </div>
      ${cats.length ? `<div class="chips" role="group" aria-label="Filter by category">
        <button class="chip" aria-pressed="${!catFilter}" data-cat="">All</button>
        ${cats.map(c => `<button class="chip" aria-pressed="${catFilter === c.id}" data-cat="${esc(c.id)}">${esc(c.name)}</button>`).join('')}
      </div>` : ''}
      ${list.length ? `<div class="notes-grid">${list.map(n => noteCard(n, cats)).join('')}</div>`
        : total ? `<div class="card"><div class="empty"><div class="title">No matching notes</div><p>Try another word or category.</p></div></div>`
        : `<div class="card"><div class="empty"><div class="icon">📝</div><div class="title">No notes yet</div>
           <p>Keep house info, wifi details, plans and lists here. Notes support **bold**, *italic*, bullet lists, checklists and links.</p>
           <button class="btn primary" style="margin-top:14px" data-new>${icon('plus')} Write the first note</button></div></div>`}`;

    const s = main.querySelector('#n-search');
    s.addEventListener('input', () => { query = s.value; const pos = s.selectionStart; notes.render(main); const n = main.querySelector('#n-search'); n.focus(); n.setSelectionRange(pos, pos); });
    main.querySelectorAll('[data-new]').forEach(b => b.addEventListener('click', () => openNoteEditor(null)));
    main.querySelectorAll('[data-cat]').forEach(b => b.addEventListener('click', () => { catFilter = b.dataset.cat; notes.render(main); }));
    bindNoteCards(main);
  }
};

/** Opens the note editor. id = null for a new note. */
export function openNoteEditor(id) {
  const n = id ? byId('Notes', id) : null;
  const cats = noteCats();
  const { sheet, close } = openSheet(`
    <h2>${n ? 'Edit note' : 'New note'}</h2>
    <form id="f-note" novalidate>
      <div class="field"><label for="n-title">Title</label>
        <input class="input" id="n-title" maxlength="120" value="${esc(n?.title || '')}" autocomplete="off" ${n ? '' : 'autofocus'}></div>
      <div class="field"><label for="n-body">Note</label>
        <textarea class="input" id="n-body" rows="8" placeholder="Write here… **bold**, *italic*, - lists, - [ ] checklists, [links](https://…)">${esc(n?.body || '')}</textarea></div>
      <div class="grid two">
        <div class="field"><label for="n-cat">Category</label>
          <select class="input" id="n-cat"><option value="">None</option>
            ${cats.map(c => `<option value="${esc(c.id)}" ${n?.category_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
          </select>
          ${cats.length ? '' : '<div class="hint"><a href="#/more/lists/categories/note" data-close>Add note categories</a></div>'}</div>
        <div class="field"><label for="n-img">Picture link (optional)</label>
          <input class="input" id="n-img" type="url" inputmode="url" placeholder="https://…" value="${esc(n?.image_url || '')}"></div>
      </div>
      <label class="check" style="margin-bottom:12px"><input type="checkbox" id="n-pin" ${n?.pinned ? 'checked' : ''}><span>Pin to the top and to Home</span></label>
      <div class="error-text" id="n-err" role="alert"></div>
      <div class="btn-row" style="margin-top:6px">
        ${n ? `<button class="btn" type="button" data-del>${icon('trash')} Delete</button>` : '<button class="btn" type="button" data-close>Cancel</button>'}
        <button class="btn primary" type="submit">Save</button>
      </div>
    </form>`, { label: n ? 'Edit note' : 'New note' });

  const f = sheet.querySelector('#f-note');
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const err = f.querySelector('#n-err');
    const title = f.querySelector('#n-title').value.trim();
    const image = f.querySelector('#n-img').value.trim();
    if (!title) { err.textContent = 'Please add a title.'; return; }
    if (image && !/^https:\/\/\S+$/.test(image)) { err.textContent = 'Picture links must start with https://'; return; }
    const rec = { title, body: f.querySelector('#n-body').value, category_id: f.querySelector('#n-cat').value || null,
      image_url: image || null, pinned: f.querySelector('#n-pin').checked };
    busy(f.querySelector('[type=submit]'), async () => {
      try {
        if (n) await update('Notes', n.id, rec); else await create('Notes', rec);
        close(); toast(n ? 'Note saved' : 'Note added');
      } catch (ex) {
        if (ex.code === 'CONFLICT') { close(); toast('This note was changed on another device. Showing the latest version.'); openNoteEditor(n.id); }
        else err.textContent = ex.message;
      }
    });
  });
  sheet.querySelector('[data-del]')?.addEventListener('click', async () => {
    close();
    try {
      const undo = await remove('Notes', n.id);
      toast(`Deleted “${n.title}”`, { action: 'Undo', onAction: async () => { try { await undo(); toast('Note restored'); } catch (e) { toastError(e); } } });
    } catch (e) { toastError(e); }
  });
}
