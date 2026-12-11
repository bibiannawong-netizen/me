// ME — dates (always Europe/London calendar days as 'YYYY-MM-DD') and repeat rules.
import { todayLondon } from './ui.js';

const DAY = 86400000;
const toT = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const fromT = (t) => new Date(t).toISOString().slice(0, 10);

export const today = () => todayLondon();
export const addDays = (s, n) => fromT(toT(s) + n * DAY);
export const weekday = (s) => (new Date(toT(s)).getUTCDay() + 6) % 7; // Mon=0
export const startOfWeek = (s) => addDays(s, -weekday(s));
export const endOfWeek = (s) => addDays(startOfWeek(s), 6);
export const diffDays = (a, b) => Math.round((toT(a) - toT(b)) / DAY);
export const monthKey = (s) => s.slice(0, 7);
export const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const WEEKDAYS_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "Today", "Tomorrow", "Yesterday", "Fri 19 Dec", or with year when not this year. */
export function friendlyDate(s, { long = false } = {}) {
  if (!s) return '';
  const t = today();
  const d = diffDays(s, t);
  if (d === 0) return 'Today';
  if (d === 1) return 'Tomorrow';
  if (d === -1) return 'Yesterday';
  const [y, m, dd] = s.split('-').map(Number);
  const base = `${(long ? WEEKDAYS_LONG : WEEKDAYS)[weekday(s)]} ${dd} ${MONTHS[m - 1].slice(0, long ? 20 : 3)}`;
  return y === Number(t.slice(0, 4)) ? base : `${base} ${y}`;
}

/** Next date after `date` for a repeat rule (mirrors the server). null when finished. */
export function nextOccurrence(date, rule) {
  if (!date || !rule?.freq) return null;
  const interval = Math.max(1, Math.floor(Number(rule.interval) || 1));
  const t = toT(date);
  let next = null;
  if (rule.freq === 'daily') next = t + interval * DAY;
  else if (rule.freq === 'weekly') {
    const days = (rule.byweekday || []).filter(x => x >= 0 && x <= 6);
    if (!days.length) next = t + 7 * interval * DAY;
    else {
      const weekStart = t - weekday(date) * DAY;
      for (let i = 1; i <= 7 * interval + 7; i++) {
        const c = t + i * DAY, cwd = (new Date(c).getUTCDay() + 6) % 7;
        const weeks = Math.round((c - cwd * DAY - weekStart) / (7 * DAY));
        if (days.includes(cwd) && weeks % interval === 0) { next = c; break; }
      }
    }
  } else if (rule.freq === 'monthly') {
    const [y0, m0, d0] = date.split('-').map(Number);
    const day = Number(rule.day) || d0;
    const mi = (m0 - 1) + interval, y = y0 + Math.floor(mi / 12), mo = mi % 12 + 1;
    next = Date.UTC(y, mo - 1, Math.min(day, daysInMonth(y, mo)));
  } else if (rule.freq === 'yearly') {
    const [y0, m0, d0] = date.split('-').map(Number);
    const y = y0 + interval;
    next = Date.UTC(y, m0 - 1, Math.min(d0, daysInMonth(y, m0)));
  }
  if (next === null) return null;
  const out = fromT(next);
  return rule.until && out > rule.until ? null : out;
}

/** All dates of a repeating item between from and to (inclusive). */
export function occurrencesBetween(start, rule, from, to, max = 400) {
  const out = [];
  if (!start) return out;
  if (!rule?.freq) return start >= from && start <= to ? [start] : [];
  let d = start, n = 0;
  if (rule.freq === 'weekly' && rule.byweekday?.length && !rule.byweekday.includes(weekday(start))) {
    // the first date itself counts only if it is one of the chosen days
    d = nextOccurrence(addDays(start, -1), { ...rule, interval: 1 }) || start;
  }
  while (d && d <= to && n < max) {
    if (d >= from) out.push(d);
    d = nextOccurrence(d, rule); n++;
  }
  return out;
}

/** Plain-English description of a repeat rule. */
export function describeRule(rule) {
  if (!rule?.freq) return 'Does not repeat';
  const n = Math.max(1, Number(rule.interval) || 1);
  const every = (one, many) => n === 1 ? `Every ${one}` : `Every ${n} ${many}`;
  let s;
  if (rule.freq === 'daily') s = every('day', 'days');
  else if (rule.freq === 'weekly') {
    const days = (rule.byweekday || []).slice().sort();
    s = every('week', 'weeks');
    if (days.length === 5 && days.join() === '0,1,2,3,4' && n === 1) s = 'Every weekday';
    else if (days.length) s += ` on ${days.map(d => WEEKDAYS[d]).join(', ')}`;
  } else if (rule.freq === 'monthly') s = every('month', 'months');
  else s = every('year', 'years');
  if (rule.until) s += `, until ${friendlyDate(rule.until)}`;
  return s;
}
