// ME — Home: what needs you today, what's coming up, ideas to revisit,
// active projects and pinned notes.
import { me, rows, create } from './store.js';
import { esc, greetingWord, longDate, icon, toast, toastError } from './ui.js';
import { today, addDays, friendlyDate } from './dates.js';
import { sortedNotes, noteCard, bindNoteCards } from './notes.js';
import { taskRow, bindTaskRows, isOpen, sortTasks } from './tasks.js';
import { eventsBetween, eventLine, bindEvents } from './calendar.js';
import { ideasToRevisit, openIdea } from './ideas.js';
import { projectCard } from './projects.js';

export const home = {
  title: 'Home', tab: 'home', live: true,
  render(main) {
    const m = me();
    const d = today();
    const name = m?.display_name ? `, ${esc(m.display_name)}` : '';
    const open = rows('Tasks').filter(isOpen);
    const overdue = sortTasks(open.filter(t => t.due_date && t.due_date < d), 'today');
    const dueToday = sortTasks(open.filter(t => t.due_date === d), 'today');
    const doneToday = rows('Tasks').filter(t => !isOpen(t) && t.due_date === d).length;
    const todayEvents = eventsBetween(d, d);
    const soon = eventsBetween(addDays(d, 1), addDays(d, 7));
    const revisit = ideasToRevisit();
    const projects = rows('Projects').filter(p => (p.status || 'active') === 'active')
      .sort((a, b) => String(a.target_date || '9').localeCompare(String(b.target_date || '9'))).slice(0, 3);
    const pinned = sortedNotes().filter(n => n.pinned).slice(0, 4);
    const todayList = [...overdue, ...dueToday];

    const summary = [];
    if (overdue.length) summary.push(`<strong class="late">${overdue.length} overdue</strong>`);
    summary.push(`${dueToday.length} task${dueToday.length === 1 ? '' : 's'} today`);
    if (todayEvents.length) summary.push(`${todayEvents.length} event${todayEvents.length === 1 ? '' : 's'}`);

    main.innerHTML = `
      <div class="greeting">
        <div class="hello">${greetingWord()}${name} <span style="color:var(--gold)">${esc(m?.emoji || '✦')}</span></div>
        <div class="date">${esc(longDate())} · ${summary.join(' · ')}</div>
      </div>

      <section class="card today-card">
        <div class="card-head"><h3>${icon('todo')} Today</h3><a class="link" href="#/todo/${overdue.length ? 'overdue' : 'today'}">All tasks</a></div>
        ${todayEvents.length ? todayEvents.map(eventLine).join('') : ''}
        ${todayList.length ? `<div class="tasks flat">${todayList.slice(0, 8).map(t => taskRow(t, { showDate: t.due_date !== d })).join('')}</div>
          ${todayList.length > 8 ? `<a class="link" href="#/todo/today">+${todayList.length - 8} more</a>` : ''}`
          : `<p class="muted">${doneToday ? `All done for today (${doneToday} ticked off). ` : 'Nothing due today. '}Enjoy it.</p>`}
        <form class="quickadd sm" id="h-qa" autocomplete="off" style="margin-top:10px">
          <input class="input" id="h-qa-title" placeholder="Add a task for today…" aria-label="New task for today" maxlength="200">
          <button class="btn" type="submit" aria-label="Add task">${icon('plus')}</button></form>
      </section>

      ${revisit.length ? `<div class="section-title">Ideas to revisit</div>
        <div class="ideas">${revisit.slice(0, 3).map(i => `<button class="idea is-due" data-idea="${esc(i.id)}">
          <span class="idea-title">${esc(i.title)}</span><span class="idea-meta"><span class="late">${icon('bell')} You asked to revisit this ${esc(friendlyDate(i.remind_on).toLowerCase())}</span></span></button>`).join('')}</div>` : ''}

      <div class="grid two" style="margin-top:12px">
        <section class="card">
          <div class="card-head"><h3>${icon('calendar')} Next 7 days</h3><a class="link" href="#/calendar/agenda">Calendar</a></div>
          ${soon.length ? groupByDay(soon) : '<p class="muted">Nothing in the calendar this week.</p>'}
        </section>
        <section class="card">
          <div class="card-head"><h3>${icon('bulb')} Idea dump</h3><a class="link" href="#/ideas">All ideas</a></div>
          <form class="quickadd sm" id="h-idea" autocomplete="off">
            <input class="input" id="h-idea-title" placeholder="Dump an idea…" aria-label="New idea" maxlength="200">
            <button class="btn" type="submit" aria-label="Save idea">${icon('plus')}</button></form>
          <p class="muted" style="margin-top:8px">${rows('Ideas').filter(i => (i.status || 'inbox') === 'inbox').length} new idea(s) waiting.</p>
        </section>
      </div>

      ${projects.length ? `<div class="section-title">Projects</div><div class="projects">${projects.map(projectCard).join('')}</div>` : ''}
      ${pinned.length ? `<div class="section-title">Pinned notes</div><div class="notes-grid">${pinned.map(n => noteCard(n)).join('')}</div>` : ''}

      <div class="section-title">Coming soon</div>
      <div class="card soon-row"><span>${icon('food')} Meals</span><span>${icon('cart')} Shopping</span><span>${icon('fridge')} Use soon</span>
        <span class="badge">Phase 4</span></div>`;

    bindTaskRows(main); bindEvents(main); bindNoteCards(main);
    main.querySelectorAll('[data-idea]').forEach(b => b.addEventListener('click', () => openIdea(b.dataset.idea)));
    const qa = main.querySelector('#h-qa');
    qa.addEventListener('submit', async (e) => {
      e.preventDefault();
      const inp = qa.querySelector('input'); const title = inp.value.trim();
      if (!title) return;
      inp.value = '';
      try { await create('Tasks', { title, status: 'open', due_date: d }); main.querySelector('#h-qa-title')?.focus(); }
      catch (err) { inp.value = title; toastError(err); }
    });
    const hi = main.querySelector('#h-idea');
    hi.addEventListener('submit', async (e) => {
      e.preventDefault();
      const inp = hi.querySelector('input'); const title = inp.value.trim();
      if (!title) return;
      inp.value = '';
      try { await create('Ideas', { title, status: 'inbox' }); toast('Idea saved'); }
      catch (err) { inp.value = title; toastError(err); }
    });
  }
};

function groupByDay(occ) {
  const days = [...new Set(occ.map(o => o.date))];
  return days.map(day => `<div class="mini-day"><div class="mini-date">${esc(friendlyDate(day))}</div>
    ${occ.filter(o => o.date === day).map(eventLine).join('')}</div>`).join('');
}
