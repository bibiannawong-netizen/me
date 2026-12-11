// ME — To-Do: seven views, quick add, and a full task editor with subtasks,
// links and repeats. Ticking a repeating task creates the next one.
import { rows, byId, create, update, remove, completeTask, reopenTask } from './store.js';
import { esc, icon, toast, toastError, openSheet, busy } from './ui.js';
import { today, addDays, endOfWeek, friendlyDate, describeRule, WEEKDAYS } from './dates.js';
import { listItems, COLOURS } from './lists.js';
import { reminderField, bellIfAny } from './reminders.js';

export const VIEWS = [
  ['today', 'Today'], ['tomorrow', 'Tomorrow'], ['overdue', 'Overdue'], ['week', 'This week'],
  ['upcoming', 'Upcoming'], ['nodate', 'No deadline'], ['done', 'Completed']
];
const PRIORITIES = [['', 'None'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']];
const PRI_RANK = { high: 3, medium: 2, low: 1 };

let filterCat = '', filterPri = '';

export const isOpen = (t) => t.status !== 'done';

export function inView(view, t, d = today()) {
  if (view === 'done') return !isOpen(t);
  if (!isOpen(t)) return false;
  const due = t.due_date;
  switch (view) {
    case 'today': return due === d;
    case 'tomorrow': return due === addDays(d, 1);
    case 'overdue': return !!due && due < d;
    case 'week': return !!due && due >= d && due <= endOfWeek(d);
    case 'upcoming': return !!due && due > endOfWeek(d);
    case 'nodate': return !due;
  }
  return false;
}

export function sortTasks(list, view) {
  if (view === 'done') return list.sort((a, b) => String(b.completed_at || '').localeCompare(String(a.completed_at || '')));
  return list.sort((a, b) =>
    String(a.due_date || '9999').localeCompare(String(b.due_date || '9999')) ||
    String(a.due_time || '99').localeCompare(String(b.due_time || '99')) ||
    (PRI_RANK[b.priority] || 0) - (PRI_RANK[a.priority] || 0) ||
    String(a.title).localeCompare(String(b.title)));
}

export function tasksFor(view) {
  return sortTasks(rows('Tasks').filter(t => inView(view, t) &&
    (!filterCat || t.category_id === filterCat) && (!filterPri || (t.priority || '') === filterPri)), view);
}

// ---------------------------------------------------------------------------
// Task rows (also used on Home, Calendar and project pages)
// ---------------------------------------------------------------------------
export function taskRow(t, { showDate = true, showProject = true } = {}) {
  const d = today();
  const done = !isOpen(t);
  const cat = t.category_id ? byId('Categories', t.category_id) : null;
  const proj = t.project_id ? byId('Projects', t.project_id) : null;
  const subs = rows('Subtasks').filter(s => s.task_id === t.id);
  const late = !done && t.due_date && t.due_date < d;
  const meta = [];
  if (showDate && t.due_date) meta.push(`<span class="${late ? 'late' : ''}">${esc(friendlyDate(t.due_date))}${t.due_time ? ' ' + esc(t.due_time) : ''}</span>`);
  else if (t.due_time) meta.push(`<span>${esc(t.due_time)}</span>`);
  if (t.recurrence) meta.push(`<span title="${esc(describeRule(t.recurrence))}">${icon('repeat')}</span>`);
  if (!done) { const bell = bellIfAny('task', t.id); if (bell) meta.push(bell); }
  if (subs.length) meta.push(`<span>${subs.filter(s => s.done).length}/${subs.length}</span>`);
  if (t.links?.length) meta.push(`<span>${icon('link')}</span>`);
  if (proj && showProject) meta.push(`<span class="tag-proj">${esc(proj.title)}</span>`);
  if (cat) meta.push(`<span class="badge" style="background:${esc(cat.colour || COLOURS[0])}1f;color:${esc(cat.colour || COLOURS[0])}">${esc(cat.name)}</span>`);
  return `<div class="task ${done ? 'is-done' : ''} ${t.priority ? 'pri-' + esc(t.priority) : ''}" data-task="${esc(t.id)}">
    <button class="tick" data-tick="${esc(t.id)}" aria-label="${done ? 'Mark not done' : 'Mark done'}: ${esc(t.title)}" aria-pressed="${done}">${done ? icon('check') : ''}</button>
    <button class="task-main" data-open="${esc(t.id)}">
      <span class="task-title">${esc(t.title)}</span>
      ${meta.length ? `<span class="task-meta">${meta.join('')}</span>` : ''}
    </button></div>`;
}

export function bindTaskRows(root) {
  root.querySelectorAll('[data-tick]').forEach(b => b.addEventListener('click', async (e) => {
    e.stopPropagation();
    const t = byId('Tasks', b.dataset.tick);
    if (!t) return;
    try {
      if (isOpen(t)) {
        const r = await completeTask(t.id);
        if (r.next) toast(`Done. Next one: ${friendlyDate(r.next.due_date)}`, { action: 'Undo', onAction: () => reopenTask(t.id).catch(toastError) });
        else toast('Done', { action: 'Undo', onAction: () => reopenTask(t.id).catch(toastError) });
      } else { await reopenTask(t.id); }
    } catch (err) { toastError(err); }
  }));
  root.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => openTaskEditor(b.dataset.open)));
}

// ---------------------------------------------------------------------------
// To-Do screen
// ---------------------------------------------------------------------------
export function todoTabs(current) {
  return `<nav class="segmented" aria-label="To-Do sections">
    <a href="#/todo" ${current === 'tasks' ? 'aria-current="page"' : ''}>Tasks</a>
    <a href="#/projects" ${current === 'projects' ? 'aria-current="page"' : ''}>Projects</a>
    <a href="#/ideas" ${current === 'ideas' ? 'aria-current="page"' : ''}>Ideas</a></nav>`;
}

export const todo = {
  title: 'To-Do', tab: 'todo', live: true,
  render(main, params) {
    const view = VIEWS.some(v => v[0] === params.view) ? params.view : (tasksFor('overdue').length ? 'overdue' : 'today');
    const cats = listItems('Categories', 'task');
    if (filterCat && !cats.some(c => c.id === filterCat)) filterCat = '';
    const list = tasksFor(view);
    const counts = Object.fromEntries(VIEWS.map(([k]) => [k, k === 'done' ? 0 : rows('Tasks').filter(t => inView(k, t)).length]));
    const label = VIEWS.find(v => v[0] === view)[1];

    main.innerHTML = `
      ${todoTabs('tasks')}
      <div class="chips" role="tablist" aria-label="Task views">${VIEWS.map(([k, l]) =>
        `<a class="chip ${k === 'overdue' && counts[k] ? 'chip-alert' : ''}" href="#/todo/${k}" role="tab" aria-selected="${k === view}" aria-pressed="${k === view}">${esc(l)}${counts[k] ? ` <span class="count">${counts[k]}</span>` : ''}</a>`).join('')}</div>
      ${view !== 'done' ? `<form class="quickadd" id="qa" autocomplete="off">
        <input class="input" id="qa-title" placeholder="Add a task${view === 'today' ? ' for today' : view === 'tomorrow' ? ' for tomorrow' : ''}…" aria-label="New task title" maxlength="200">
        <button class="btn primary" type="submit" aria-label="Add task">${icon('plus')}</button></form>` : ''}
      <div class="filters">
        <select class="input sm" id="f-cat" aria-label="Filter by category"><option value="">All categories</option>
          ${cats.map(c => `<option value="${esc(c.id)}" ${filterCat === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
        <select class="input sm" id="f-pri" aria-label="Filter by priority"><option value="">Any priority</option>
          ${PRIORITIES.slice(1).map(([k, l]) => `<option value="${k}" ${filterPri === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      </div>
      ${list.length ? `<div class="tasks">${(view === 'done' ? list.slice(0, 100) : list).map(t => taskRow(t, { showDate: view !== 'today' && view !== 'tomorrow' })).join('')}</div>`
        : `<div class="card"><div class="empty"><div class="icon">${view === 'overdue' ? '🎉' : view === 'done' ? '📋' : '☀️'}</div>
           <div class="title">${view === 'overdue' ? 'Nothing overdue' : view === 'done' ? 'Nothing completed yet' : `Nothing for ${esc(label.toLowerCase())}`}</div>
           <p>${view === 'done' ? 'Ticked-off tasks appear here.' : 'Add one above, or with the + button.'}</p></div></div>`}`;

    main.querySelector('#f-cat').addEventListener('change', (e) => { filterCat = e.target.value; todo.render(main, { view }); });
    main.querySelector('#f-pri').addEventListener('change', (e) => { filterPri = e.target.value; todo.render(main, { view }); });
    const qa = main.querySelector('#qa');
    qa?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = qa.querySelector('#qa-title');
      const title = input.value.trim();
      if (!title) return;
      const due = view === 'today' || view === 'overdue' ? today() : view === 'tomorrow' ? addDays(today(), 1)
        : view === 'week' ? today() : view === 'upcoming' ? addDays(endOfWeek(today()), 1) : null;
      input.value = '';
      try {
        await create('Tasks', { title, status: 'open', due_date: due, category_id: filterCat || null, priority: filterPri || null });
        main.querySelector('#qa-title')?.focus();
      } catch (err) { input.value = title; toastError(err); }
    });
    bindTaskRows(main);
  }
};

// ---------------------------------------------------------------------------
// Task editor
// ---------------------------------------------------------------------------
/** Opens the editor for a task (id) or a new task with defaults. */
export function openTaskEditor(id, defaults = {}) {
  const t = id ? byId('Tasks', id) : null;
  const v = t || { title: '', status: 'open', ...defaults };
  const cats = listItems('Categories', 'task');
  const projects = rows('Projects').filter(p => p.status !== 'done' || p.id === v.project_id).sort((a, b) => a.title.localeCompare(b.title));
  let links = (v.links || []).map(l => ({ ...l }));
  let rule = v.recurrence ? { ...v.recurrence } : null;
  let pendingSubs = []; // for a new task: subtasks to create after saving
  const d0 = today();

  const { sheet, close } = openSheet(`
    <h2>${t ? 'Edit task' : 'New task'}</h2>
    <form id="f-task" novalidate>
      <div class="field"><label for="t-title">Task</label>
        <input class="input" id="t-title" maxlength="200" value="${esc(v.title)}" autocomplete="off" ${t ? '' : 'autofocus'}></div>
      <div class="field"><label for="t-desc">Details (optional)</label>
        <textarea class="input" id="t-desc" rows="3" style="min-height:80px">${esc(v.description || '')}</textarea></div>
      <div class="field"><label>Due</label>
        <div class="chips tight">
          <button type="button" class="chip" data-due="${d0}">Today</button>
          <button type="button" class="chip" data-due="${addDays(d0, 1)}">Tomorrow</button>
          <button type="button" class="chip" data-due="${addDays(endOfWeek(d0), 1)}">Next week</button>
          <button type="button" class="chip" data-due="">No date</button></div>
        <div class="grid two" style="gap:10px">
          <input class="input" id="t-date" type="date" value="${esc(v.due_date || '')}" aria-label="Due date">
          <input class="input" id="t-time" type="time" value="${esc(v.due_time || '')}" aria-label="Due time (optional)"></div></div>
      <div class="field"><label>Reminders</label><div id="rems"></div></div>
      <div class="field"><label>Priority</label>
        <div class="segmented seg-sm" id="t-pri">${PRIORITIES.map(([k, l]) =>
          `<button type="button" data-pri="${k}" aria-pressed="${(v.priority || '') === k}">${l}</button>`).join('')}</div></div>
      <div class="grid two" style="gap:10px">
        <div class="field"><label for="t-cat">Category</label>
          <select class="input" id="t-cat"><option value="">None</option>${cats.map(c =>
            `<option value="${esc(c.id)}" ${v.category_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
          ${cats.length ? '' : '<div class="hint"><a href="#/more/lists/categories/task" data-close>Add To-Do categories</a></div>'}</div>
        <div class="field"><label for="t-proj">Project</label>
          <select class="input" id="t-proj"><option value="">None</option>${projects.map(p =>
            `<option value="${esc(p.id)}" ${v.project_id === p.id ? 'selected' : ''}>${esc(p.title)}</option>`).join('')}</select></div>
      </div>
      <div class="field"><label for="t-rep">Repeat</label>
        <select class="input" id="t-rep">
          <option value="">Does not repeat</option><option value="daily">Daily</option><option value="weekly">Weekly</option>
          <option value="monthly">Monthly</option><option value="yearly">Yearly</option></select>
        <div id="rep-more"></div></div>
      <div class="field"><label>Subtasks</label><div id="subs"></div>
        <div class="quickadd sm"><input class="input" id="sub-new" placeholder="Add a subtask" maxlength="200" aria-label="New subtask">
          <button class="btn" type="button" data-sub-add aria-label="Add subtask">${icon('plus')}</button></div></div>
      <div class="field"><label>Links</label><div id="links"></div>
        <button class="btn ghost" type="button" data-link-add>${icon('link')} Add a link</button></div>
      <div class="error-text" id="t-err" role="alert"></div>
      <div class="btn-row">
        ${t ? `<button class="btn" type="button" data-del>${icon('trash')} Delete</button>` : '<button class="btn" type="button" data-close>Cancel</button>'}
        ${t && !isOpen(t) ? '<button class="btn" type="button" data-reopen>Mark not done</button>' : ''}
        <button class="btn primary" type="submit">Save</button>
      </div>
    </form>`, { label: t ? 'Edit task' : 'New task' });

  const f = sheet.querySelector('#f-task');
  const $ = (s) => f.querySelector(s);
  let priority = v.priority || '';

  // Due date quick chips
  const rem = reminderField($('#rems'), { type: 'task', id: t?.id, getWhen: () => ({ date: $('#t-date').value, time: $('#t-date').value ? $('#t-time').value : '' }) });
  f.querySelectorAll('[data-due]').forEach(b => b.addEventListener('click', () => { $('#t-date').value = b.dataset.due; if (!b.dataset.due) $('#t-time').value = ''; rem.redraw(); }));
  ['#t-date', '#t-time'].forEach(sel => $(sel).addEventListener('change', () => rem.redraw()));
  // Priority
  f.querySelectorAll('[data-pri]').forEach(b => b.addEventListener('click', () => {
    priority = b.dataset.pri; f.querySelectorAll('[data-pri]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  }));

  // Repeat
  const repSel = $('#t-rep');
  repSel.value = rule?.freq || '';
  const drawRepeat = () => {
    const box = $('#rep-more');
    if (!rule) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="rep">
      <label class="inline">Every <input class="input sm num" id="rep-n" type="number" min="1" max="99" value="${rule.interval || 1}" aria-label="Repeat interval">
        ${{ daily: 'day(s)', weekly: 'week(s)', monthly: 'month(s)', yearly: 'year(s)' }[rule.freq]}</label>
      ${rule.freq === 'weekly' ? `<div class="days" role="group" aria-label="Days of the week">${WEEKDAYS.map((w, i) =>
        `<button type="button" class="day-t" data-wd="${i}" aria-pressed="${(rule.byweekday || []).includes(i)}">${w.slice(0, 2)}</button>`).join('')}</div>` : ''}
      <label class="inline">Until <input class="input sm" id="rep-until" type="date" value="${esc(rule.until || '')}" aria-label="Repeat until (optional)"></label>
      <p class="hint">${esc(describeRule(rule))}${$('#t-date').value ? '' : ' · set a due date so it knows when to start'}</p></div>`;
    box.querySelector('#rep-n').addEventListener('change', (e) => { rule.interval = Math.max(1, Number(e.target.value) || 1); drawRepeat(); });
    box.querySelector('#rep-until').addEventListener('change', (e) => { rule.until = e.target.value || undefined; drawRepeat(); });
    box.querySelectorAll('[data-wd]').forEach(b => b.addEventListener('click', () => {
      const i = Number(b.dataset.wd), set = new Set(rule.byweekday || []);
      set.has(i) ? set.delete(i) : set.add(i);
      rule.byweekday = [...set].sort(); drawRepeat();
    }));
  };
  repSel.addEventListener('change', () => { rule = repSel.value ? { freq: repSel.value, interval: 1 } : null; drawRepeat(); });
  drawRepeat();

  // Subtasks
  const subsBox = $('#subs');
  const currentSubs = () => t ? rows('Subtasks').filter(s => s.task_id === t.id).sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)) : pendingSubs;
  const drawSubs = () => {
    const list = currentSubs();
    subsBox.innerHTML = list.map((s, i) => `<div class="sub ${s.done ? 'is-done' : ''}">
      <button type="button" class="tick sm" data-sub-tick="${i}" aria-pressed="${!!s.done}" aria-label="Tick ${esc(s.title)}">${s.done ? icon('check') : ''}</button>
      <input class="input sub-title" data-sub-title="${i}" value="${esc(s.title)}" aria-label="Subtask" maxlength="200">
      <button type="button" class="mini" data-sub-up="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move up">${icon('up')}</button>
      <button type="button" class="mini" data-sub-del="${i}" aria-label="Remove ${esc(s.title)}">${icon('x')}</button></div>`).join('');
    subsBox.querySelectorAll('[data-sub-tick]').forEach(b => b.addEventListener('click', async () => {
      const s = currentSubs()[Number(b.dataset.subTick)];
      if (!t) { s.done = !s.done; return drawSubs(); }
      try { await update('Subtasks', s.id, { done: !s.done }, { force: true }); drawSubs(); } catch (e) { toastError(e); }
    }));
    subsBox.querySelectorAll('[data-sub-title]').forEach(inp => inp.addEventListener('change', async () => {
      const s = currentSubs()[Number(inp.dataset.subTitle)]; const title = inp.value.trim();
      if (!title) { inp.value = s.title; return; }
      if (!t) { s.title = title; return; }
      try { await update('Subtasks', s.id, { title }, { force: true }); } catch (e) { toastError(e); }
    }));
    subsBox.querySelectorAll('[data-sub-up]').forEach(b => b.addEventListener('click', async () => {
      const i = Number(b.dataset.subUp); const list2 = currentSubs();
      if (!t) { [pendingSubs[i - 1], pendingSubs[i]] = [pendingSubs[i], pendingSubs[i - 1]]; return drawSubs(); }
      try {
        await update('Subtasks', list2[i].id, { sort_order: i - 1 }, { force: true });
        await update('Subtasks', list2[i - 1].id, { sort_order: i }, { force: true });
        list2.forEach((s, j) => { if (j !== i && j !== i - 1 && s.sort_order !== j) update('Subtasks', s.id, { sort_order: j }, { force: true }).catch(() => {}); });
        drawSubs();
      } catch (e) { toastError(e); }
    }));
    subsBox.querySelectorAll('[data-sub-del]').forEach(b => b.addEventListener('click', async () => {
      const i = Number(b.dataset.subDel);
      if (!t) { pendingSubs.splice(i, 1); return drawSubs(); }
      const s = currentSubs()[i];
      try { const undo = await remove('Subtasks', s.id); drawSubs(); toast('Subtask removed', { action: 'Undo', onAction: async () => { await undo(); drawSubs(); } }); }
      catch (e) { toastError(e); }
    }));
  };
  const addSub = async () => {
    const inp = $('#sub-new'); const title = inp.value.trim();
    if (!title) return;
    inp.value = '';
    if (!t) { pendingSubs.push({ title, done: false }); return drawSubs(); }
    try { await create('Subtasks', { task_id: t.id, title, done: false, sort_order: currentSubs().length }); drawSubs(); }
    catch (e) { inp.value = title; toastError(e); }
  };
  f.querySelector('[data-sub-add]').addEventListener('click', addSub);
  $('#sub-new').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addSub(); } });
  drawSubs();

  // Links
  const linksBox = $('#links');
  const drawLinks = () => {
    linksBox.innerHTML = links.map((l, i) => `<div class="link-row">
      <input class="input" data-l-label="${i}" placeholder="Label" value="${esc(l.label || '')}" aria-label="Link label" maxlength="80">
      <input class="input" data-l-url="${i}" type="url" inputmode="url" placeholder="https://…" value="${esc(l.url || '')}" aria-label="Link address">
      <button type="button" class="mini" data-l-del="${i}" aria-label="Remove link">${icon('x')}</button></div>`).join('');
    linksBox.querySelectorAll('[data-l-label]').forEach(x => x.addEventListener('input', () => { links[x.dataset.lLabel].label = x.value; }));
    linksBox.querySelectorAll('[data-l-url]').forEach(x => x.addEventListener('input', () => { links[x.dataset.lUrl].url = x.value.trim(); }));
    linksBox.querySelectorAll('[data-l-del]').forEach(x => x.addEventListener('click', () => { links.splice(Number(x.dataset.lDel), 1); drawLinks(); }));
  };
  f.querySelector('[data-link-add]').addEventListener('click', () => { links.push({ label: '', url: '' }); drawLinks(); linksBox.querySelector('.link-row:last-child input')?.focus(); });
  drawLinks();

  // Save
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const err = $('#t-err');
    const title = $('#t-title').value.trim();
    if (!title) { err.textContent = 'Please name the task.'; return; }
    const cleanLinks = links.filter(l => l.url).map(l => ({ label: (l.label || '').trim() || l.url.replace(/^https?:\/\//, '').slice(0, 40), url: l.url }));
    if (cleanLinks.some(l => !/^https?:\/\/\S+$/.test(l.url))) { err.textContent = 'Links must start with https:// or http://'; return; }
    if (rule?.freq === 'weekly' && rule.byweekday && !rule.byweekday.length) delete rule.byweekday;
    const rec = {
      title, description: $('#t-desc').value.trim() || null,
      due_date: $('#t-date').value || null, due_time: $('#t-date').value ? ($('#t-time').value || null) : null,
      priority: priority || null, category_id: $('#t-cat').value || null, project_id: $('#t-proj').value || null,
      recurrence: rule, links: cleanLinks.length ? cleanLinks : null
    };
    busy(f.querySelector('[type=submit]'), async () => {
      try {
        if (t) { await update('Tasks', t.id, rec); await rem.save(t.id); }
        else {
          const saved = await create('Tasks', { ...rec, status: 'open' });
          for (const [i, s] of pendingSubs.entries()) await create('Subtasks', { task_id: saved.id, title: s.title, done: !!s.done, sort_order: i });
          await rem.save(saved.id);
        }
        close(); toast(t ? 'Task saved' : 'Task added');
      } catch (ex) {
        if (ex.code === 'CONFLICT') { close(); toast('This task was changed on another device. Showing the latest.'); openTaskEditor(t.id); }
        else err.textContent = ex.message;
      }
    });
  });

  sheet.querySelector('[data-reopen]')?.addEventListener('click', async () => { close(); try { await reopenTask(t.id); toast('Marked not done'); } catch (e) { toastError(e); } });
  sheet.querySelector('[data-del]')?.addEventListener('click', async () => {
    close();
    try {
      const undo = await remove('Tasks', t.id);
      toast(`Deleted “${t.title}”`, { action: 'Undo', onAction: () => undo().then(() => toast('Task restored')).catch(toastError) });
    } catch (e) { toastError(e); }
  });
}
