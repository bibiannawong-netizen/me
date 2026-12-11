// ME — More → Notifications: the morning email, weekly summary, overdue alerts,
// a test email, what's coming up and what was sent.
import { api } from './api.js';
import { me, sync, byId } from './store.js';
import { esc, icon, toast, toastError, busy, relativeTime, TZ } from './ui.js';
import { WEEKDAYS_LONG, friendlyDate } from './dates.js';
import { notifySettings } from './reminders.js';

const appUrl = () => location.origin + location.pathname;

const TYPE = {
  reminder: ['bell', 'Reminder'], overdue: ['info', 'Overdue alert'], daily: ['home', 'Morning email'],
  weekly: ['calendar', 'Weekly summary'], test: ['check', 'Test email']
};

function whenLabel(iso) {
  const d = new Date(iso);
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  return `${friendlyDate(date)} ${time}`;
}

export const notifications = {
  title: 'Notifications', tab: 'more', back: '#/more',
  render(main) {
    const s = notifySettings();
    const m = me();
    main.innerHTML = `
      <p class="muted" style="margin:4px 2px 12px">ME emails <strong>${esc(m?.email || 'you')}</strong> from your own Gmail account. Reminders arrive within 5 minutes of their time.</p>
      <form id="f-notify" novalidate>
        <div class="card">
          <label class="check"><input type="checkbox" id="n-daily" ${s.daily.on ? 'checked' : ''}><span><strong>Morning email</strong><br>
            <span class="muted">Today's events and tasks, anything overdue, ideas to revisit</span></span></label>
          <div class="n-more" data-for="n-daily">
            <label class="inline">Send at <input class="input sm" type="time" id="n-daily-time" value="${esc(s.daily.time)}"></label>
            <label class="check"><input type="checkbox" id="n-daily-skip" ${s.daily.skipEmpty ? 'checked' : ''}><span>Skip it on days with nothing to tell me</span></label>
          </div>
        </div>
        <div class="card" style="margin-top:12px">
          <label class="check"><input type="checkbox" id="n-weekly" ${s.weekly.on ? 'checked' : ''}><span><strong>Weekly summary</strong><br>
            <span class="muted">The week ahead, what you finished, your projects</span></span></label>
          <div class="n-more" data-for="n-weekly">
            <label class="inline">Every <select class="input sm" id="n-weekly-day">${WEEKDAYS_LONG.map((w, i) =>
              `<option value="${i}" ${s.weekly.day === i ? 'selected' : ''}>${w}</option>`).join('')}</select>
              at <input class="input sm" type="time" id="n-weekly-time" value="${esc(s.weekly.time)}"></label>
          </div>
        </div>
        <div class="card" style="margin-top:12px">
          <label class="check"><input type="checkbox" id="n-overdue" ${s.overdue.on ? 'checked' : ''}><span><strong>Overdue alerts</strong><br>
            <span class="muted">When a task with a time hasn't been ticked off</span></span></label>
          <div class="n-more" data-for="n-overdue">
            <label class="inline">Alert me <select class="input sm" id="n-overdue-after">
              ${[[0, 'right at its time'], [30, '30 min after'], [60, '1 hour after'], [120, '2 hours after'], [240, '4 hours after']].map(([v, l]) =>
                `<option value="${v}" ${s.overdue.afterMinutes === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          </div>
        </div>
        <div class="card" style="margin-top:12px">
          <label class="check"><input type="checkbox" id="n-food" ${s.food.inMorning ? 'checked' : ''}><span><strong>Food to use soon</strong><br>
            <span class="muted">Listed in the morning email, and shown on Home and in Fridge</span></span></label>
          <label class="inline" style="margin-left:30px">Use soon means within <select class="input sm" id="n-food-days">
            ${[1, 2, 3, 4, 5, 7].map(n => `<option value="${n}" ${Number(s.food.useSoonDays) === n ? 'selected' : ''}>${n} day${n === 1 ? '' : 's'}</option>`).join('')}</select></label>
        </div>
        <div class="card" style="margin-top:12px">
          <label class="inline" style="justify-content:space-between"><span><strong style="color:var(--ink)">Time for date-only reminders</strong><br>
            <span class="muted">Used for tasks without a time and all-day events</span></span>
            <input class="input sm" type="time" id="n-allday" value="${esc(s.allDayTime)}"></label>
        </div>
        <button class="btn primary block" type="submit" style="margin-top:14px">Save</button>
      </form>

      <div class="section-title">Check it works</div>
      <div class="card">
        <button class="btn block" data-test>${icon('bell')} Send me a test email</button>
        <p class="hint" id="n-status">Checking the reminder service…</p>
        <p class="hint">Tip: in Gmail, make a filter for emails from yourself with “ME” in the sender name, and give them a label so they stand out.</p>
      </div>

      <div class="section-title">Coming up (next 7 days)</div>
      <div class="list" id="n-upcoming"><div class="row" style="cursor:default"><span class="spinner"></span></div></div>

      <div class="section-title">Recently sent</div>
      <div class="list" id="n-history"><div class="row" style="cursor:default"><span class="spinner"></span></div></div>`;

    const f = main.querySelector('#f-notify');
    const $ = (sel) => f.querySelector(sel);
    const syncMore = () => f.querySelectorAll('.n-more').forEach(x => { x.hidden = !f.querySelector('#' + x.dataset.for).checked; });
    f.querySelectorAll('input[type=checkbox]').forEach(c => c.addEventListener('change', syncMore));
    syncMore();

    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const value = {
        daily: { on: $('#n-daily').checked, time: $('#n-daily-time').value || '07:30', skipEmpty: $('#n-daily-skip').checked },
        weekly: { on: $('#n-weekly').checked, day: Number($('#n-weekly-day').value), time: $('#n-weekly-time').value || '18:00' },
        overdue: { on: $('#n-overdue').checked, afterMinutes: Number($('#n-overdue-after').value) },
        allDayTime: $('#n-allday').value || '09:00',
        food: { inMorning: $('#n-food').checked, useSoonDays: Number($('#n-food-days').value) || 3 }
      };
      busy(f.querySelector('[type=submit]'), async () => {
        try { await api('settings.set', { key: 'notifications', value }); await sync(); toast('Notification settings saved'); loadLists(main); }
        catch (err) { toastError(err); }
      });
    });

    main.querySelector('[data-test]').addEventListener('click', (e) => busy(e.currentTarget, async () => {
      try { const r = await api('notify.test', { appUrl: appUrl() }); toast(`Test email sent to ${r.sentTo}. It can take a minute to arrive.`); loadLists(main); }
      catch (err) { toastError(err); }
    }));
    loadLists(main);
  }
};

async function loadLists(main) {
  const up = main.querySelector('#n-upcoming'), hist = main.querySelector('#n-history'), status = main.querySelector('#n-status');
  try {
    const [u, h] = await Promise.all([api('notify.upcoming', { appUrl: appUrl() }), api('notify.history')]);
    if (!main.isConnected) return;
    status.textContent = u.tickerInstalled
      ? `Reminder service on · checks every 5 minutes · last check ${relativeTime(u.lastTickAt)} · ${u.emailQuotaLeft} emails left today`
      : 'The reminder service isn\'t running yet. Open this page again in a minute.';
    // Show only the next morning email and weekly summary; the rest repeat.
    const seen = new Set();
    const items = u.items.filter(it => { if (it.type !== 'daily' && it.type !== 'weekly') return true; if (seen.has(it.type)) return false; seen.add(it.type); return true; });
    up.innerHTML = items.length ? items.map(it => {
      const [ic, kind] = TYPE[it.type] || ['bell', it.type];
      const target = it.targetType === 'task' ? byId('Tasks', it.targetId) : it.targetType === 'event' ? byId('Events', it.targetId) : null;
      const title = it.type === 'reminder' ? (target?.title || it.title) : it.title;
      return `<div class="row" style="cursor:default"><span class="icon">${icon(ic)}</span><span class="body">
        <span class="title">${esc(title)}</span><span class="sub" style="display:block">${it.type === 'daily' || it.type === 'weekly' ? 'Next one' : esc(kind)} · ${esc(whenLabel(it.at))}</span></span></div>`;
    }).join('') : '<div class="row" style="cursor:default"><span class="body"><span class="sub">Nothing scheduled. Add a reminder from any task or event.</span></span></div>';
    hist.innerHTML = h.length ? h.slice(0, 25).map(l => {
      const [ic, kind] = TYPE[l.type] || ['bell', l.type];
      const bad = l.status === 'error';
      return `<div class="row" style="cursor:default"><span class="icon">${icon(ic)}</span><span class="body">
        <span class="title">${esc(l.subject || kind)}</span>
        <span class="sub" style="display:block">${esc(kind)} · ${esc(relativeTime(l.sent_at))}${bad ? ` · <span class="late">Not sent: ${esc(l.error || 'error')}</span>` : l.status === 'skipped' ? ' · skipped (nothing to tell you)' : ''}</span></span></div>`;
    }).join('') : '<div class="row" style="cursor:default"><span class="body"><span class="sub">No emails sent yet.</span></span></div>';
  } catch (e) {
    if (!main.isConnected) return;
    status.textContent = e.message;
    up.innerHTML = hist.innerHTML = `<div class="row" style="cursor:default"><span class="body"><span class="sub">${esc(e.message)}</span></span></div>`;
  }
}
