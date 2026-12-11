// ME — Projects: an outcome, a reason, a target date and the tasks that get you there.
// Projects can be started from an idea (see ideas.js) or from scratch.
import { rows, byId, create, update, projectFromIdea, removeFromList } from './store.js';
import { esc, icon, toast, toastError, openSheet, busy } from './ui.js';
import { friendlyDate, today } from './dates.js';
import { taskRow, bindTaskRows, isOpen, sortTasks, todoTabs } from './tasks.js';
import { COLOURS } from './lists.js';

const STATUSES = [['active', 'Active'], ['paused', 'Paused'], ['done', 'Done']];

export function progress(p) {
  const ts = rows('Tasks').filter(t => t.project_id === p.id);
  const done = ts.filter(t => !isOpen(t)).length;
  return { total: ts.length, done, pct: ts.length ? Math.round(done / ts.length * 100) : 0 };
}

export function projectCard(p) {
  const pr = progress(p);
  const colour = p.colour || COLOURS[0];
  const late = p.status === 'active' && p.target_date && p.target_date < today();
  return `<a class="project" href="#/projects/${esc(p.id)}" style="--pc:${esc(colour)}">
    <span class="project-top"><span class="project-title">${esc(p.title)}</span>
      ${p.status !== 'active' ? `<span class="badge">${esc(STATUSES.find(s => s[0] === p.status)?.[1] || p.status)}</span>` : ''}</span>
    ${p.outcome ? `<span class="project-outcome">${esc(p.outcome)}</span>` : ''}
    <span class="bar" aria-hidden="true"><span style="width:${pr.pct}%"></span></span>
    <span class="project-meta"><span>${pr.total ? `${pr.done} of ${pr.total} tasks done` : 'No tasks yet'}</span>
      ${p.target_date ? `<span class="${late ? 'late' : ''}">${late ? 'Was due' : 'Target'} ${esc(friendlyDate(p.target_date))}</span>` : ''}</span></a>`;
}

export const projects = {
  title: 'Projects', tab: 'todo', live: true,
  render(main) {
    const all = rows('Projects');
    const by = (s) => all.filter(p => (p.status || 'active') === s).sort((a, b) => String(a.target_date || '9').localeCompare(String(b.target_date || '9')) || a.title.localeCompare(b.title));
    const active = by('active'), paused = by('paused'), done = by('done');
    main.innerHTML = `
      ${todoTabs('projects')}
      <button class="btn primary block" data-new style="margin-bottom:14px">${icon('plus')} New project</button>
      ${all.length ? `
        ${active.length ? `<div class="projects">${active.map(projectCard).join('')}</div>` : '<p class="muted">No active projects.</p>'}
        ${paused.length ? `<div class="section-title">Paused</div><div class="projects">${paused.map(projectCard).join('')}</div>` : ''}
        ${done.length ? `<details class="fold"><summary class="section-title">Done (${done.length})</summary><div class="projects">${done.map(projectCard).join('')}</div></details>` : ''}`
      : `<div class="card"><div class="empty"><div class="icon">🧭</div><div class="title">No projects yet</div>
          <p>A project is an idea with a plan: what done looks like, why it matters, and the first steps. Start one here, or from an idea in your Idea dump.</p>
          <a class="btn" href="#/ideas" style="margin-top:14px">Open Ideas</a></div></div>`}`;
    main.querySelector('[data-new]').addEventListener('click', () => openProjectBuilder({}));
  }
};

export const projectPage = {
  title: 'Project', tab: 'todo', back: '#/projects', live: true,
  render(main, params) {
    const p = byId('Projects', params.id);
    if (!p) { main.innerHTML = '<div class="card"><div class="empty"><div class="title">Project not found</div><p>It may have been deleted.</p><a class="btn" href="#/projects">All projects</a></div></div>'; return; }
    document.getElementById('page-title').textContent = p.title;
    const ts = rows('Tasks').filter(t => t.project_id === p.id);
    const open = sortTasks(ts.filter(isOpen), 'today'), done = sortTasks(ts.filter(t => !isOpen(t)), 'done');
    const pr = progress(p);
    const idea = p.idea_id ? byId('Ideas', p.idea_id) : null;
    main.innerHTML = `
      <div class="card project-head" style="--pc:${esc(p.colour || COLOURS[0])}">
        ${p.outcome ? `<p class="lead"><strong>Done looks like:</strong> ${esc(p.outcome)}</p>` : ''}
        ${p.why ? `<p class="muted"><strong>Why:</strong> ${esc(p.why)}</p>` : ''}
        <span class="bar" aria-hidden="true"><span style="width:${pr.pct}%"></span></span>
        <div class="project-meta"><span>${pr.done} of ${pr.total} tasks done</span>
          ${p.target_date ? `<span>Target ${esc(friendlyDate(p.target_date))}</span>` : ''}</div>
        <div class="segmented seg-sm" id="p-status" style="margin:12px 0 0">${STATUSES.map(([k, l]) =>
          `<button type="button" data-st="${k}" aria-pressed="${(p.status || 'active') === k}">${l}</button>`).join('')}</div>
        ${idea ? `<p class="hint" style="margin-top:10px">Started from the idea “${esc(idea.title)}”.</p>` : ''}
        <div class="btn-row" style="margin-top:12px"><button class="btn" data-edit>${icon('note')} Edit details</button></div>
      </div>
      <div class="section-title">Next steps</div>
      <form class="quickadd" id="p-qa" autocomplete="off">
        <input class="input" id="p-qa-title" placeholder="Add a step…" aria-label="New step for this project" maxlength="200">
        <button class="btn primary" type="submit" aria-label="Add step">${icon('plus')}</button></form>
      ${open.length ? `<div class="tasks">${open.map(t => taskRow(t, { showProject: false })).join('')}</div>` : `<p class="muted" style="margin:4px 2px">${pr.total ? 'All steps done. Mark the project Done when you are happy.' : 'Add the first step above.'}</p>`}
      ${done.length ? `<details class="fold"><summary class="section-title">Done (${done.length})</summary><div class="tasks">${done.map(t => taskRow(t, { showProject: false })).join('')}</div></details>` : ''}`;

    main.querySelectorAll('[data-st]').forEach(b => b.addEventListener('click', async () => {
      try { await update('Projects', p.id, { status: b.dataset.st }, { force: true }); if (b.dataset.st === 'done') toast('Project done. Well done!'); }
      catch (e) { toastError(e); }
    }));
    main.querySelector('[data-edit]').addEventListener('click', () => openProjectEditor(p));
    main.querySelector('#p-qa').addEventListener('submit', async (e) => {
      e.preventDefault();
      const inp = main.querySelector('#p-qa-title'); const title = inp.value.trim();
      if (!title) return;
      inp.value = '';
      try { await create('Tasks', { title, status: 'open', project_id: p.id }); main.querySelector('#p-qa-title')?.focus(); }
      catch (err) { inp.value = title; toastError(err); }
    });
    bindTaskRows(main);
  }
};

function openProjectEditor(p) {
  let colour = p.colour || COLOURS[0];
  const { sheet, close } = openSheet(`
    <h2>Edit project</h2>
    <form id="f-proj" novalidate>
      <div class="field"><label for="pe-title">Name</label><input class="input" id="pe-title" maxlength="120" value="${esc(p.title)}"></div>
      <div class="field"><label for="pe-out">What does done look like?</label><textarea class="input" id="pe-out" rows="2" style="min-height:64px">${esc(p.outcome || '')}</textarea></div>
      <div class="field"><label for="pe-why">Why it matters</label><textarea class="input" id="pe-why" rows="2" style="min-height:64px">${esc(p.why || '')}</textarea></div>
      <div class="field"><label for="pe-date">Target date (optional)</label><input class="input" id="pe-date" type="date" value="${esc(p.target_date || '')}" style="max-width:220px"></div>
      <div class="field"><label>Colour</label><div class="swatches">${COLOURS.map(c =>
        `<button type="button" class="swatch" style="background:${c}" data-c="${c}" aria-label="Colour ${c}" aria-pressed="${c === colour}"></button>`).join('')}</div></div>
      <div class="error-text" id="pe-err" role="alert"></div>
      <div class="btn-row"><button class="btn" type="button" data-del>${icon('trash')} Delete</button><button class="btn primary" type="submit">Save</button></div>
    </form>`, { label: 'Edit project' });
  const f = sheet.querySelector('#f-proj');
  f.querySelectorAll('.swatch').forEach(b => b.addEventListener('click', () => { colour = b.dataset.c; f.querySelectorAll('.swatch').forEach(x => x.setAttribute('aria-pressed', String(x === b))); }));
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const title = f.querySelector('#pe-title').value.trim();
    if (!title) { f.querySelector('#pe-err').textContent = 'Please name the project.'; return; }
    busy(f.querySelector('[type=submit]'), async () => {
      try {
        await update('Projects', p.id, { title, outcome: f.querySelector('#pe-out').value.trim() || null, why: f.querySelector('#pe-why').value.trim() || null,
          target_date: f.querySelector('#pe-date').value || null, colour });
        close(); toast('Project saved');
      } catch (ex) { f.querySelector('#pe-err').textContent = ex.code === 'CONFLICT' ? 'Changed on another device. Close and reopen to see the latest.' : ex.message; }
    });
  });
  sheet.querySelector('[data-del]').addEventListener('click', async () => {
    close();
    try {
      const undo = await removeFromList('Projects', p.id, null);
      location.hash = '#/projects';
      toast(`Deleted “${p.title}”. Its tasks are kept.`, { action: 'Undo', onAction: () => undo().then(() => toast('Project restored')).catch(toastError) });
    } catch (e) { toastError(e); }
  });
}

// ---------------------------------------------------------------------------
// Project builder (from an idea, or blank)
// ---------------------------------------------------------------------------
function claudePrompt(title, notes) {
  return `Help me turn this idea into a small, practical project.

Idea: ${title}${notes ? `\nMy notes: ${notes}` : ''}

Please reply with:
1. One sentence describing what "done" looks like.
2. One sentence on why it matters.
3. Between 5 and 8 concrete next steps, one per line, each starting with a verb, small enough to do in one sitting.
Keep it simple and realistic for one person at home in London.`;
}

/** Opens the builder. Pass {idea} to start from an idea. */
export function openProjectBuilder({ idea = null }) {
  // Lines written as bullets ("- …", "1. …") become steps; with no bullets, nothing is assumed.
  const noteLines = (idea?.notes || '').split('\n');
  const stepsFromNotes = noteLines.filter(l => /^\s*([-*•]|\d+[.)])\s+\S/.test(l)).map(l => l.replace(/^\s*([-*•]|\d+[.)])\s*/, '').trim());
  let colour = COLOURS[rows('Projects').length % COLOURS.length];
  const { sheet, close } = openSheet(`
    <h2>${idea ? 'Turn it into a project' : 'New project'}</h2>
    <form id="f-pb" novalidate>
      <div class="field"><label for="pb-title">Project name</label>
        <input class="input" id="pb-title" maxlength="120" value="${esc(idea?.title || '')}" ${idea ? '' : 'autofocus'}></div>
      <div class="field"><label for="pb-out">What does done look like?</label>
        <textarea class="input" id="pb-out" rows="2" style="min-height:64px" placeholder="e.g. Herbs growing on the balcony that we actually cook with"></textarea></div>
      <div class="field"><label for="pb-why">Why it matters (optional)</label>
        <textarea class="input" id="pb-why" rows="2" style="min-height:64px" placeholder="e.g. Fresher food, less waste, a nicer balcony"></textarea></div>
      <div class="field"><label for="pb-date">Target date (optional)</label>
        <input class="input" id="pb-date" type="date" style="max-width:220px" min="${today()}"></div>
      <div class="field"><label for="pb-steps">First steps — one per line</label>
        <textarea class="input" id="pb-steps" rows="6" placeholder="Measure the balcony&#10;Choose 4 herbs&#10;Buy planters and compost">${esc(stepsFromNotes.join('\n'))}</textarea>
        <div class="hint">Each line becomes a task in your to-do list, linked to this project.</div></div>
      <div class="card tint-gold helper">
        <p><strong>Stuck on the steps?</strong> Copy a ready-made prompt, paste it into a Claude chat, then paste the steps back here.</p>
        <button class="btn" type="button" data-prompt>${icon('copy')} Copy a prompt for Claude</button>
        <span class="hint" id="pb-copied" role="status"></span></div>
      <div class="field" style="margin-top:14px"><label>Colour</label><div class="swatches">${COLOURS.map(c =>
        `<button type="button" class="swatch" style="background:${c}" data-c="${c}" aria-label="Colour ${c}" aria-pressed="${c === colour}"></button>`).join('')}</div></div>
      <div class="error-text" id="pb-err" role="alert"></div>
      <div class="btn-row"><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="submit">Create project</button></div>
    </form>`, { label: 'New project' });
  const f = sheet.querySelector('#f-pb');
  f.querySelectorAll('.swatch').forEach(b => b.addEventListener('click', () => { colour = b.dataset.c; f.querySelectorAll('.swatch').forEach(x => x.setAttribute('aria-pressed', String(x === b))); }));
  f.querySelector('[data-prompt]').addEventListener('click', async () => {
    const text = claudePrompt(f.querySelector('#pb-title').value.trim() || idea?.title || 'my idea', idea?.notes || '');
    const out = f.querySelector('#pb-copied');
    try { await navigator.clipboard.writeText(text); out.textContent = 'Copied. Paste it into Claude.'; }
    catch {
      const ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.append(ta); ta.select(); const okc = document.execCommand('copy'); ta.remove();
      out.textContent = okc ? 'Copied. Paste it into Claude.' : 'Could not copy on this device.';
    }
  });
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const err = f.querySelector('#pb-err');
    const title = f.querySelector('#pb-title').value.trim();
    if (!title) { err.textContent = 'Please name the project.'; return; }
    const steps = f.querySelector('#pb-steps').value.split('\n')
      .map(l => l.replace(/^\s*([-*•]|\d+[.)]|\[\s?\])\s*/, '').trim()).filter(Boolean).slice(0, 50).map(t => ({ title: t }));
    busy(f.querySelector('[type=submit]'), async () => {
      try {
        const r = await projectFromIdea({ ideaId: idea?.id || null, steps, project: {
          title, outcome: f.querySelector('#pb-out').value.trim() || null, why: f.querySelector('#pb-why').value.trim() || null,
          target_date: f.querySelector('#pb-date').value || null, colour, status: 'active' } });
        close();
        toast(`Project created${steps.length ? ` with ${steps.length} task${steps.length === 1 ? '' : 's'}` : ''}`);
        location.hash = `#/projects/${r.project.id}`;
      } catch (ex) { err.textContent = ex.message; }
    });
  });
}
