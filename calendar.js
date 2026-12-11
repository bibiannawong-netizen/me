// ME — Calendar: Monday-first month view, an agenda list, a day sheet that
// brings together events, tasks and meals, and an event editor with repeats.
import { rows, byId, create, update, remove } from './store.js';
import { esc, icon, toast, toastError, openSheet, busy } from './ui.js';
import { today, addDays, startOfWeek, diffDays, daysInMonth, friendlyDate, occurrencesBetween, describeRule, WEEKDAYS, MONTHS } from './dates.js';
import { listItems, COLOURS } from './lists.js';
import { taskRow, bindTaskRows, openTaskEditor } from './tasks.js';
import { reminderField, bellIfAny } from './reminders.js';

// ---------------------------------------------------------------------------
// What happens on which day
// ---------------------------------------------------------------------------
/** Event occurrences overlapping [from, to]: [{ev, date}] where date is the day shown. */
export function eventsBetween(from, to) {
  const out = [];
  rows('Events').forEach(ev => {
    if (!ev.start_date) return;
    const span = ev.end_date && ev.end_date > ev.start_date ? diffDays(ev.end_date, ev.start_date) : 0;
    occurrencesBetween(ev.start_date, ev.recurrence, addDays(from, -span), to).forEach(start => {
      for (let i = 0; i <= span; i++) {
        const d = addDays(start, i);
        if (d >= from && d <= to) out.push({ ev, date: d, start, first: i === 0, last: i === span });
      }
    });
  });
  return out.sort((a, b) => a.date.localeCompare(b.date) || (a.ev.all_day ? 0 : 1) - (b.ev.all_day ? 0 : 1) ||
    String(a.ev.start_time || '').localeCompare(String(b.ev.start_time || '')));
}

export const tasksOn = (d) => rows('Tasks').filter(t => t.due_date === d).sort((a, b) =>
  (a.status === 'done') - (b.status === 'done') || String(a.due_time || '99').localeCompare(String(b.due_time || '99')));

export const mealsOn = (d) => rows('MealPlan').filter(m => m.date === d)
  .sort((a, b) => (byId('MealSlots', a.slot_id)?.sort_order ?? 99) - (byId('MealSlots', b.slot_id)?.sort_order ?? 99));
const mealName = (m) => (m.recipe_id && byId('Recipes', m.recipe_id)?.title) || m.title || 'Meal';

const catColour = (id) => (id && byId('Categories', id)?.colour) || '#2563A8';

export function eventLine(o) {
  const e = o.ev;
  const time = e.all_day || !e.start_time ? 'All day' : (o.first ? e.start_time : 'cont.') + (e.end_time && o.last ? `–${e.end_time}` : '');
  return `<button class="event" data-event="${esc(e.id)}" style="--ec:${esc(catColour(e.category_id))}">
    <span class="event-time">${esc(time)}</span>
    <span class="event-body"><span class="event-title">${esc(e.title)}${e.recurrence ? ` <span class="muted">${icon('repeat')}</span>` : ''}${bellIfAny('event', e.id) ? ` <span class="muted">${bellIfAny('event', e.id)}</span>` : ''}</span>
      ${e.location ? `<span class="event-sub">${esc(e.location)}</span>` : ''}</span></button>`;
}

export function bindEvents(root) {
  root.querySelectorAll('[data-event]').forEach(b => b.addEventListener('click', () => openEventEditor(b.dataset.event)));
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------
export const calendar = {
  title: 'Calendar', tab: 'calendar', live: true,
  render(main, params) {
    const t = today();
    const mode = params.mode === 'agenda' ? 'agenda' : 'month';
    const ym = /^\d{4}-\d{2}$/.test(params.month || '') ? params.month : t.slice(0, 7);
    const [y, m] = ym.split('-').map(Number);
    const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
    const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;

    const head = `<div class="cal-head">
      <nav class="segmented seg-sm" aria-label="Calendar view" style="margin:0">
        <a href="#/calendar/${ym}" ${mode === 'month' ? 'aria-current="page"' : ''}>Month</a>
        <a href="#/calendar/agenda" ${mode === 'agenda' ? 'aria-current="page"' : ''}>Agenda</a></nav>
      <button class="btn primary" data-new-event>${icon('plus')} Event</button></div>`;

    if (mode === 'agenda') {
      const to = addDays(t, 59);
      const evs = eventsBetween(t, to);
      const days = [];
      for (let d = t; d <= to; d = addDays(d, 1)) {
        const e = evs.filter(o => o.date === d), ts = tasksOn(d).filter(x => x.status !== 'done');
        if (e.length || ts.length) days.push([d, e, ts]);
      }
      main.innerHTML = `${head}
        ${days.length ? days.map(([d, e, ts]) => `<section class="agenda-day">
          <h3 class="agenda-date ${d === t ? 'is-today' : ''}">${esc(friendlyDate(d, { long: true }))}</h3>
          ${e.map(eventLine).join('')}${ts.length ? `<div class="tasks">${ts.map(x => taskRow(x, { showDate: false })).join('')}</div>` : ''}</section>`).join('')
        : `<div class="card"><div class="empty"><div class="icon">📅</div><div class="title">Nothing in the next 60 days</div><p>Add an event, or give tasks a due date to see them here.</p></div></div>`}`;
    } else {
      const first = `${ym}-01`, gridStart = startOfWeek(first);
      const last = `${ym}-${String(daysInMonth(y, m)).padStart(2, '0')}`;
      const gridEnd = addDays(startOfWeek(last), 6);
      const evs = eventsBetween(gridStart, gridEnd);
      const cells = [];
      for (let d = gridStart; d <= gridEnd; d = addDays(d, 1)) cells.push(d);
      main.innerHTML = `${head}
        <div class="month-nav">
          <a class="mini" href="#/calendar/${prev}" aria-label="Previous month">${icon('back')}</a>
          <h2 class="month-title">${MONTHS[m - 1]} ${y}</h2>
          <a class="mini" href="#/calendar/${next}" aria-label="Next month">${icon('chevron')}</a>
          ${ym !== t.slice(0, 7) ? `<a class="btn ghost sm-btn" href="#/calendar/${t.slice(0, 7)}">Today</a>` : ''}</div>
        <div class="month" role="grid" aria-label="${MONTHS[m - 1]} ${y}">
          ${WEEKDAYS.map(w => `<div class="dow" role="columnheader">${w}</div>`).join('')}
          ${cells.map(d => {
            const e = evs.filter(o => o.date === d), ts = tasksOn(d).filter(x => x.status !== 'done'), ms = mealsOn(d);
            const items = [
              ...e.map(o => `<span class="pill" style="--ec:${esc(catColour(o.ev.category_id))}">${esc(o.ev.title)}</span>`),
              ...ts.map(x => `<span class="pill task-pill">${esc(x.title)}</span>`),
              ...ms.map(x => `<span class="pill meal-pill">${esc(mealName(x))}</span>`)];
            return `<button class="day ${d.slice(0, 7) !== ym ? 'other' : ''} ${d === t ? 'is-today' : ''}" data-day="${d}" role="gridcell"
              aria-label="${esc(friendlyDate(d, { long: true }))}${items.length ? `, ${items.length} item${items.length === 1 ? '' : 's'}` : ''}">
              <span class="num">${Number(d.slice(8))}</span>
              <span class="pills">${items.slice(0, 3).join('')}${items.length > 3 ? `<span class="more">+${items.length - 3}</span>` : ''}</span>
              ${items.length ? `<span class="dots" aria-hidden="true">${items.slice(0, 4).map(() => '<i></i>').join('')}</span>` : ''}</button>`;
          }).join('')}
        </div>`;
      main.querySelectorAll('[data-day]').forEach(b => b.addEventListener('click', () => openDay(b.dataset.day)));
    }
    main.querySelector('[data-new-event]').addEventListener('click', () => openEventEditor(null, { start_date: t }));
    bindEvents(main); bindTaskRows(main);
  }
};

// ---------------------------------------------------------------------------
// Day sheet
// ---------------------------------------------------------------------------
export function openDay(d) {
  const draw = () => {
    const evs = eventsBetween(d, d), ts = tasksOn(d), ms = mealsOn(d);
    return `<h2>${esc(friendlyDate(d, { long: true }))}</h2>
      ${evs.length ? evs.map(eventLine).join('') : ''}
      ${ts.length ? `<div class="section-title">Tasks</div><div class="tasks">${ts.map(x => taskRow(x, { showDate: false })).join('')}</div>` : ''}
      ${ms.length ? `<div class="section-title">Meals</div>${ms.map(x => `<a class="row" href="${x.recipe_id && byId('Recipes', x.recipe_id) ? '#/food/recipes/' + esc(x.recipe_id) : '#/food/plan/' + d}" data-close-day><span class="icon">${icon('food')}</span><span class="body"><span class="title">${esc(mealName(x))}</span>
        <span class="sub" style="display:block">${esc(byId('MealSlots', x.slot_id)?.name || '')}</span></span>${icon('chevron', 'chev')}</a>`).join('')}` : ''}
      ${!evs.length && !ts.length && !ms.length ? '<p class="muted" style="margin-bottom:12px">Nothing planned.</p>' : ''}
      <div class="btn-row" style="margin-top:14px">
        <button class="btn" data-add-task>${icon('todo')} Add task</button>
        <button class="btn primary" data-add-event>${icon('calendar')} Add event</button></div>`;
  };
  const { sheet, close } = openSheet(draw(), { label: friendlyDate(d, { long: true }) });
  const bind = () => {
    bindEvents(sheet); bindTaskRows(sheet);
    sheet.querySelectorAll('[data-event],[data-open],[data-close-day]').forEach(b => b.addEventListener('click', close, { capture: true }));
    sheet.querySelector('[data-add-task]').addEventListener('click', () => { close(); openTaskEditor(null, { due_date: d }); });
    sheet.querySelector('[data-add-event]').addEventListener('click', () => { close(); openEventEditor(null, { start_date: d }); });
  };
  bind();
}

// ---------------------------------------------------------------------------
// Event editor
// ---------------------------------------------------------------------------
export function openEventEditor(id, defaults = {}) {
  const e = id ? byId('Events', id) : null;
  const v = e || { title: '', all_day: false, ...defaults };
  const cats = listItems('Categories', 'event');
  let rule = v.recurrence ? { ...v.recurrence } : null;
  const { sheet, close } = openSheet(`
    <h2>${e ? 'Edit event' : 'New event'}</h2>
    <form id="f-ev" novalidate>
      <div class="field"><label for="e-title">Event</label>
        <input class="input" id="e-title" maxlength="200" value="${esc(v.title)}" autocomplete="off" ${e ? '' : 'autofocus'}></div>
      <label class="check"><input type="checkbox" id="e-allday" ${v.all_day ? 'checked' : ''}><span>All day</span></label>
      <div class="grid two" style="gap:10px">
        <div class="field"><label for="e-sd">Starts</label><input class="input" id="e-sd" type="date" value="${esc(v.start_date || today())}"></div>
        <div class="field time-f"><label for="e-st">Time</label><input class="input" id="e-st" type="time" value="${esc(v.start_time || '')}"></div>
        <div class="field"><label for="e-ed">Ends (optional)</label><input class="input" id="e-ed" type="date" value="${esc(v.end_date || '')}"></div>
        <div class="field time-f"><label for="e-et">Time</label><input class="input" id="e-et" type="time" value="${esc(v.end_time || '')}"></div>
      </div>
      <div class="field"><label for="e-loc">Where (optional)</label><input class="input" id="e-loc" maxlength="200" value="${esc(v.location || '')}"></div>
      <div class="field"><label for="e-desc">Notes (optional)</label><textarea class="input" id="e-desc" rows="3" style="min-height:80px">${esc(v.description || '')}</textarea></div>
      <div class="field"><label for="e-cat">Category</label>
        <select class="input" id="e-cat"><option value="">None</option>${cats.map(c =>
          `<option value="${esc(c.id)}" ${v.category_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
        ${cats.length ? '' : '<div class="hint"><a href="#/more/lists/categories/event" data-close>Add Calendar categories</a></div>'}</div>
      <div class="field"><label for="e-rep">Repeat</label>
        <select class="input" id="e-rep"><option value="">Does not repeat</option><option value="daily">Daily</option>
          <option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="yearly">Yearly</option></select>
        <div id="e-rep-more"></div>
        ${e?.recurrence ? '<div class="hint">Changes apply to every repeat of this event.</div>' : ''}</div>
      <div class="field"><label>Reminders</label><div id="e-rems"></div></div>
      <div class="error-text" id="e-err" role="alert"></div>
      <div class="btn-row">${e ? `<button class="btn" type="button" data-del>${icon('trash')} Delete</button>` : '<button class="btn" type="button" data-close>Cancel</button>'}
        <button class="btn primary" type="submit">Save</button></div>
    </form>`, { label: e ? 'Edit event' : 'New event' });

  const f = sheet.querySelector('#f-ev');
  const $ = (s) => f.querySelector(s);
  const syncAllDay = () => f.querySelectorAll('.time-f').forEach(x => { x.style.display = $('#e-allday').checked ? 'none' : ''; });
  const rem = reminderField($('#e-rems'), { type: 'event', id: e?.id,
    getWhen: () => ({ date: $('#e-sd').value, time: $('#e-allday').checked ? '' : $('#e-st').value }) });
  $('#e-allday').addEventListener('change', () => { syncAllDay(); rem.redraw(); }); syncAllDay();
  ['#e-sd', '#e-st'].forEach(sel => $(sel).addEventListener('change', () => rem.redraw()));
  const rep = $('#e-rep'); rep.value = rule?.freq || '';
  const drawRep = () => {
    const box = $('#e-rep-more');
    if (!rule) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="rep">
      <label class="inline">Every <input class="input sm num" id="er-n" type="number" min="1" max="99" value="${rule.interval || 1}" aria-label="Repeat interval">
        ${{ daily: 'day(s)', weekly: 'week(s)', monthly: 'month(s)', yearly: 'year(s)' }[rule.freq]}</label>
      ${rule.freq === 'weekly' ? `<div class="days" role="group" aria-label="Days of the week">${WEEKDAYS.map((w, i) =>
        `<button type="button" class="day-t" data-wd="${i}" aria-pressed="${(rule.byweekday || []).includes(i)}">${w.slice(0, 2)}</button>`).join('')}</div>` : ''}
      <label class="inline">Until <input class="input sm" id="er-until" type="date" value="${esc(rule.until || '')}" aria-label="Repeat until (optional)"></label>
      <p class="hint">${esc(describeRule(rule))}</p></div>`;
    box.querySelector('#er-n').addEventListener('change', (x) => { rule.interval = Math.max(1, Number(x.target.value) || 1); drawRep(); });
    box.querySelector('#er-until').addEventListener('change', (x) => { rule.until = x.target.value || undefined; drawRep(); });
    box.querySelectorAll('[data-wd]').forEach(b => b.addEventListener('click', () => {
      const i = Number(b.dataset.wd), s = new Set(rule.byweekday || []); s.has(i) ? s.delete(i) : s.add(i);
      rule.byweekday = [...s].sort(); drawRep();
    }));
  };
  rep.addEventListener('change', () => { rule = rep.value ? { freq: rep.value, interval: 1 } : null; drawRep(); });
  drawRep();

  f.addEventListener('submit', (x) => {
    x.preventDefault();
    const err = $('#e-err');
    const title = $('#e-title').value.trim(), allDay = $('#e-allday').checked;
    const sd = $('#e-sd').value, ed = $('#e-ed').value || null;
    const st = allDay ? null : ($('#e-st').value || null), et = allDay ? null : ($('#e-et').value || null);
    if (!title) { err.textContent = 'Please name the event.'; return; }
    if (!sd) { err.textContent = 'Please choose a start date.'; return; }
    if (ed && ed < sd) { err.textContent = 'The end date is before the start date.'; return; }
    if (!ed && st && et && et < st) { err.textContent = 'The end time is before the start time.'; return; }
    if (rule?.freq === 'weekly' && rule.byweekday && !rule.byweekday.length) delete rule.byweekday;
    const rec = { title, all_day: allDay, start_date: sd, start_time: st, end_date: ed && ed !== sd ? ed : null, end_time: et,
      location: $('#e-loc').value.trim() || null, description: $('#e-desc').value.trim() || null,
      category_id: $('#e-cat').value || null, recurrence: rule };
    busy(f.querySelector('[type=submit]'), async () => {
      try {
        if (e) { await update('Events', e.id, rec); await rem.save(e.id); }
        else { const saved = await create('Events', rec); await rem.save(saved.id); }
        close(); toast(e ? 'Event saved' : 'Event added');
      } catch (ex) {
        if (ex.code === 'CONFLICT') { close(); toast('This event was changed on another device. Showing the latest.'); openEventEditor(e.id); }
        else err.textContent = ex.message;
      }
    });
  });
  sheet.querySelector('[data-del]')?.addEventListener('click', async () => {
    close();
    try {
      const undo = await remove('Events', e.id);
      toast(`Deleted “${e.title}”`, { action: 'Undo', onAction: () => undo().then(() => toast('Event restored')).catch(toastError) });
    } catch (ex) { toastError(ex); }
  });
}
