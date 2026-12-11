// ME — Home (dashboard). Phase 0 shows the greeting and where each module will appear.
import { me, getState } from './store.js';
import { sortedNotes, noteCard, bindNoteCards } from './notes.js';
import { esc, greetingWord, longDate, icon, relativeTime } from './ui.js';

export const home = {
  title: 'Home', tab: 'home', live: true,
  render(main) {
    const m = me();
    const s = getState();
    const name = m?.display_name ? `, ${esc(m.display_name)}` : '';
    main.innerHTML = `
      <div class="greeting">
        <div class="hello">${greetingWord()}${name} <span style="color:var(--gold)">${esc(m?.emoji || '✦')}</span></div>
        <div class="date">${esc(longDate())}</div>
      </div>

      <div class="card tint-sage">
        <h3>${icon('shield')} ME is connected</h3>
        <p>Your data lives in your own Google Sheet and is backed up every night.
        Last synced ${esc(relativeTime(s.lastSyncAt))}.</p>
      </div>

      ${pinnedNotes()}
      <div class="section-title">Today</div>
      <div class="grid two">
        ${slot('todo', 'Tasks', 'Overdue and due-today tasks will appear here, ready to tick off.', 'Phase 2')}
        ${slot('calendar', 'Coming up', 'Your next 7 days of events.', 'Phase 2')}
        ${slot('food', 'Meals', 'Today\'s and tomorrow\'s meals from your plan.', 'Phase 4')}
        ${slot('fridge', 'Use soon', 'Food in the fridge that\'s close to its date.', 'Phase 5')}
        ${slot('cart', 'Shopping', 'What\'s left on your grocery list, by supermarket.', 'Phase 4')}
      </div>`;
    bindNoteCards(main);
  }
};

function pinnedNotes() {
  const pinned = sortedNotes().filter(n => n.pinned).slice(0, 4);
  if (!pinned.length) return '';
  return `<div class="section-title">Pinned notes</div><div class="notes-grid">${pinned.map(n => noteCard(n)).join('')}</div>`;
}

function slot(ic, title, text, phase) {
  return `<div class="card"><h3>${icon(ic)} ${esc(title)} <span class="badge" style="margin-left:auto">${esc(phase)}</span></h3>
    <p class="muted">${esc(text)}</p></div>`;
}
