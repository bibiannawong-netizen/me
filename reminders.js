// ME — reminders on tasks and events: labels, the editor field, saving, and
// your notification settings (stored as the household setting "notifications").
import { rows, create, remove } from './store.js';
import { esc, icon } from './ui.js';
import { friendlyDate, today } from './dates.js';

export const NOTIFY_DEFAULTS = {
  daily: { on: true, time: '07:30', skipEmpty: false },
  weekly: { on: false, day: 6, time: '18:00' },
  overdue: { on: true, afterMinutes: 60 },
  allDayTime: '09:00',
  food: { useSoonDays: 3, inMorning: true }
};

/** Your notification settings, with defaults filled in (mirrors the server). */
export function notifySettings() {
  const row = rows('Settings').find(s => s.key === 'notifications' && !s.member_id);
  const v = row?.value && typeof row.value === 'object' ? row.value : {};
  const out = structuredClone(NOTIFY_DEFAULTS);
  ['daily', 'weekly', 'overdue', 'food'].forEach(k => Object.assign(out[k], v[k] || {}));
  if (/^\d{2}:\d{2}$/.test(v.allDayTime || '')) out.allDayTime = v.allDayTime;
  return out;
}

export const remindersFor = (type, id) => id
  ? rows('Reminders').filter(r => r.target_type === type && r.target_id === id)
    .sort((a, b) => (a.at_date ? 1 : 0) - (b.at_date ? 1 : 0) || (b.minutes_before || 0) - (a.minutes_before || 0))
  : [];

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/** "15 min before", "1 day before at 09:00", "Fri 19 Dec at 10:00". timed = the item has a time. */
export function reminderLabel(r, timed) {
  const mb = Math.max(0, Number(r.minutes_before) || 0);
  if (r.at_date) return `${friendlyDate(r.at_date)} at ${r.at_time || notifySettings().allDayTime}`;
  if (timed) {
    if (mb === 0) return 'At the time';
    if (mb % 1440 === 0) return `${plural(mb / 1440, 'day')} before`;
    if (mb % 60 === 0) return `${plural(mb / 60, 'hour')} before`;
    return `${mb} min before`;
  }
  const days = Math.floor(mb / 1440), at = r.at_time || notifySettings().allDayTime;
  if (days === 0) return `On the day at ${at}`;
  if (days === 7) return `1 week before at ${at}`;
  return `${days === 1 ? 'The day before' : `${days} days before`} at ${at}`;
}

const TIMED = [[0, 'At the time'], [5, '5 min before'], [10, '10 min before'], [15, '15 min before'], [30, '30 min before'],
  [60, '1 hour before'], [120, '2 hours before'], [1440, '1 day before']];
const UNTIMED = [[0, 'On the day'], [1440, 'The day before'], [2880, '2 days before'], [10080, '1 week before']];

/**
 * Draws the Reminders field into `box`. getWhen() returns { date, time } from the
 * form as it is now (time empty for untimed or all-day). Returns { save(targetId) }.
 */
export function reminderField(box, { type, id, getWhen, onChange }) {
  let items = remindersFor(type, id).map(r => ({ id: r.id, minutes_before: r.minutes_before, at_time: r.at_time, at_date: r.at_date }));
  let custom = false;
  const key = (r) => `${r.at_date || ''}|${r.at_date ? '' : Number(r.minutes_before) || 0}|${r.at_time || ''}`;

  const draw = () => {
    const { date, time } = getWhen();
    const timed = !!(date && time);
    const opts = timed ? TIMED : UNTIMED;
    const def = notifySettings().allDayTime;
    box.innerHTML = `
      ${items.length ? `<div class="rem-list">${items.map((r, i) => `<span class="rem-chip">${icon('bell')}<span>${esc(reminderLabel(r, timed))}</span>
        <button type="button" class="mini" data-rem-del="${i}" aria-label="Remove reminder: ${esc(reminderLabel(r, timed))}">${icon('x')}</button></span>`).join('')}</div>` : ''}
      <div class="rem-add">
        <select class="input sm" data-rem-pick aria-label="Add a reminder">
          <option value="">${items.length ? 'Add another reminder…' : 'Add a reminder…'}</option>
          ${date ? opts.map(([m, l]) => `<option value="${m}">${esc(l)}</option>`).join('') : ''}
          <option value="custom" ${custom ? 'selected' : ''}>Pick a date and time…</option></select>
        ${custom ? `<input class="input sm" type="date" data-rem-date value="${esc(date || today())}" aria-label="Reminder date">
          <input class="input sm" type="time" data-rem-time value="${esc(def)}" aria-label="Reminder time">
          <button type="button" class="btn sm-btn" data-rem-add>Add</button>`
        : !timed && date ? `<label class="inline">at <input class="input sm" type="time" data-rem-at value="${esc(def)}" aria-label="Reminder time of day"></label>` : ''}
      </div>
      ${!date && !custom ? '<div class="hint">Give it a date to choose “on the day” or “the day before”, or pick any date and time.</div>' : ''}
      ${date && !items.length ? `<div class="hint">Sent by email, within 5 minutes of the time.</div>` : ''}`;

    box.querySelectorAll('[data-rem-del]').forEach(b => b.addEventListener('click', () => { items.splice(Number(b.dataset.remDel), 1); draw(); onChange?.(); }));
    const pick = box.querySelector('[data-rem-pick]');
    pick.addEventListener('change', () => {
      if (pick.value === 'custom') { custom = true; return draw(); }
      if (pick.value === '') return;
      const r = { minutes_before: Number(pick.value), at_time: timed ? null : (box.querySelector('[data-rem-at]')?.value || def), at_date: null };
      if (!items.some(x => key(x) === key(r))) items.push(r);
      custom = false; draw(); onChange?.();
    });
    box.querySelector('[data-rem-add]')?.addEventListener('click', () => {
      const d = box.querySelector('[data-rem-date]').value, t = box.querySelector('[data-rem-time]').value;
      if (!d || !t) return;
      const r = { minutes_before: 0, at_time: t, at_date: d };
      if (!items.some(x => key(x) === key(r))) items.push(r);
      custom = false; draw(); onChange?.();
    });
  };
  draw();

  return {
    redraw: draw,
    count: () => items.length,
    /** Creates new reminders and removes deleted ones, once the task or event has an id. */
    async save(targetId) {
      const existing = remindersFor(type, targetId);
      const keepIds = new Set(items.filter(r => r.id).map(r => r.id));
      for (const r of existing) if (!keepIds.has(r.id)) await remove('Reminders', r.id);
      for (const r of items.filter(x => !x.id)) {
        await create('Reminders', { target_type: type, target_id: targetId, minutes_before: r.minutes_before || 0,
          at_time: r.at_time || null, at_date: r.at_date || null, status: 'active' });
      }
    }
  };
}

/** A small bell for task and event rows that have reminders. */
export function bellIfAny(type, id) {
  const n = rows('Reminders').filter(r => r.target_type === type && r.target_id === id).length;
  return n ? `<span title="${n === 1 ? '1 reminder' : n + ' reminders'}">${icon('bell')}</span>` : '';
}

