/**
 * ME — Notify.gs
 * Reminders, overdue alerts, the morning email and the weekly summary.
 *
 * How it works
 *  - A scheduled job ("the ticker") runs every 5 minutes. It works out every
 *    email that is due from the CURRENT data (so completing, deleting or
 *    rescheduling something needs no extra bookkeeping), sends what is due
 *    and records each one in NotificationLog under a unique key, so nothing
 *    is ever sent twice.
 *  - When nothing has changed and nothing is due yet, a run only reads two
 *    script properties and stops, which keeps it well inside Google's limits.
 *  - All times are Europe/London, including across the clock changes.
 *
 * Reminder rows (Reminders tab):
 *   target_type 'task' | 'event', target_id,
 *   minutes_before  timed item: minutes before its time (0 = at the time)
 *                   untimed item / all-day event: whole days before (1440 = 1 day)
 *   at_time         untimed item: the time of day to send (default 09:00)
 *   at_date         optional: send once at exactly at_date + at_time instead
 *
 * API
 *  notify.test     {appUrl}  -> sends a test email to you now
 *  notify.history  {}        -> the last 60 emails sent
 *  notify.upcoming {appUrl}  -> what will be sent in the next 7 days
 *  notify.check    {}        -> runs the ticker straight away
 */

var NOTIFY_SETTINGS_KEY = 'notifications';
var NOTIFY_LOOKBACK_MS = 2 * 3600000;       // a run that was missed still sends up to 2 hours late
var NOTIFY_HORIZON_DAYS = 8;
var NOTIFY_RECHECK_MS = 6 * 3600000;        // re-plan at least this often even if nothing changed
var NOTIFY_MAX_PER_RUN = 15;
var NOTIFY_QUOTA_RESERVE = 10;              // always keep some emails for sign-in codes
var NOTIFY_LOG_KEEP_DAYS = 120;
var DEFAULT_APP_URL = 'https://bibiannawong-netizen.github.io/me/';

var NOTIFY_DEFAULTS = {
  daily: { on: true, time: '07:30', skipEmpty: false },
  weekly: { on: false, day: 6, time: '18:00' },          // day: Mon=0 … Sun=6
  overdue: { on: true, afterMinutes: 60 },
  allDayTime: '09:00',
  food: { useSoonDays: 3, inMorning: true }
};

// ---------------------------------------------------------------------------
// London time
// ---------------------------------------------------------------------------

/** Minutes London is ahead of UTC at a moment (0 in winter, 60 in summer). */
function londonOffsetMin_(ms) {
  var z = Utilities.formatDate(new Date(ms), TZ, 'Z'); // e.g. +0100
  var m = /^([+-])(\d{2})(\d{2})$/.exec(z);
  if (!m) return 0;
  var v = Number(m[2]) * 60 + Number(m[3]);
  return m[1] === '-' ? -v : v;
}

/** 'YYYY-MM-DD' + 'HH:mm' London wall-clock time -> UTC milliseconds. */
function londonToUtcMs_(date, time) {
  var p = parseYmd_(date);
  if (!p) return NaN;
  var tm = /^(\d{2}):(\d{2})$/.exec(time || '00:00') || [0, '00', '00'];
  var wall = Date.UTC(p.y, p.m - 1, p.d, Number(tm[1]), Number(tm[2]));
  var off = londonOffsetMin_(wall);
  var t = wall - off * 60000;
  var off2 = londonOffsetMin_(t);
  if (off2 !== off) t = wall - off2 * 60000; // a time skipped by the spring change lands an hour later
  return t;
}

function londonDate_(ms) { return Utilities.formatDate(new Date(ms), TZ, 'yyyy-MM-dd'); }
function londonTime_(ms) { return Utilities.formatDate(new Date(ms), TZ, 'HH:mm'); }

function addDaysYmd_(s, n) {
  var p = parseYmd_(s);
  return ymd_(Date.UTC(p.y, p.m - 1, p.d) + n * 86400000);
}
function weekdayYmd_(s) { var p = parseYmd_(s); return (new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay() + 6) % 7; }

var WD_SHORT_ = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
var WD_LONG_ = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
var MON_SHORT_ = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "today", "tomorrow", "yesterday" or "Fri 19 Dec". */
function friendlyYmd_(s, today) {
  if (s === today) return 'today';
  if (s === addDaysYmd_(today, 1)) return 'tomorrow';
  if (s === addDaysYmd_(today, -1)) return 'yesterday';
  var p = parseYmd_(s);
  return WD_SHORT_[weekdayYmd_(s)] + ' ' + p.d + ' ' + MON_SHORT_[p.m - 1] + (s.slice(0, 4) !== today.slice(0, 4) ? ' ' + p.y : '');
}

/** Dates a repeating item happens on between from and to (inclusive). Mirrors the app. */
function occurrencesBetween_(start, rule, from, to) {
  var out = [];
  if (!start) return out;
  if (!rule || !rule.freq) return start >= from && start <= to ? [start] : [];
  var d = start, n = 0;
  var days = Array.isArray(rule.byweekday) ? rule.byweekday : [];
  if (rule.freq === 'weekly' && days.length && days.indexOf(weekdayYmd_(start)) === -1) {
    var one = {}; Object.keys(rule).forEach(function (k) { one[k] = rule[k]; }); one.interval = 1;
    d = nextOccurrence_(addDaysYmd_(start, -1), one) || start;
  }
  while (d && d <= to && n < 2000) {
    if (d >= from) out.push(d);
    d = nextOccurrence_(d, rule); n++;
  }
  return out;
}

/** Checks the fields of a reminder that is being saved. */
function validateReminder_(r) {
  if ('target_type' in r && ['task', 'event'].indexOf(r.target_type) === -1) throw apiError_('INVALID', 'Reminders belong to a task or an event.');
  if ('minutes_before' in r && r.minutes_before !== null && (r.minutes_before < 0 || r.minutes_before > 40320)) {
    throw apiError_('INVALID', 'A reminder can be up to 4 weeks before.');
  }
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

function notifySettings_(settingsRows) {
  var row = (settingsRows || readAll_('Settings')).filter(function (s) { return s.key === NOTIFY_SETTINGS_KEY && !s.member_id; })[0];
  var v = (row && row.value && typeof row.value === 'object') ? row.value : {};
  var out = JSON.parse(JSON.stringify(NOTIFY_DEFAULTS));
  ['daily', 'weekly', 'overdue', 'food'].forEach(function (k) {
    if (v[k] && typeof v[k] === 'object') Object.keys(v[k]).forEach(function (f) { out[k][f] = v[k][f]; });
  });
  if (/^\d{2}:\d{2}$/.test(v.allDayTime || '')) out.allDayTime = v.allDayTime;
  if (!/^\d{2}:\d{2}$/.test(out.daily.time)) out.daily.time = NOTIFY_DEFAULTS.daily.time;
  if (!/^\d{2}:\d{2}$/.test(out.weekly.time)) out.weekly.time = NOTIFY_DEFAULTS.weekly.time;
  out.weekly.day = Math.min(6, Math.max(0, Math.floor(Number(out.weekly.day)) || 0));
  out.food.useSoonDays = Math.min(14, Math.max(1, Math.floor(Number(out.food.useSoonDays)) || 3));
  out.overdue.afterMinutes = Math.min(1440, Math.max(0, Math.floor(Number(out.overdue.afterMinutes)) || 0));
  return out;
}

function appUrl_() { return props_().getProperty('APP_URL') || DEFAULT_APP_URL; }

/** Remembers where the app lives, so emails can link back to it. */
function rememberAppUrl_(url) {
  if (typeof url !== 'string' || url.length > 200 || !/^https:\/\/[^\s"'<>]+$/.test(url)) return;
  if (props_().getProperty('APP_URL') !== url) props_().setProperty('APP_URL', url);
}

// ---------------------------------------------------------------------------
// Planning: everything that should be sent around now
// ---------------------------------------------------------------------------

function notifyData_() {
  return {
    tasks: readAll_('Tasks'), events: readAll_('Events'), reminders: readAll_('Reminders'),
    ideas: readAll_('Ideas'), projects: readAll_('Projects'), members: readAll_('Members'),
    pantry: readAll_('PantryItems'), places: readAll_('StorageLocations'),
    settings: notifySettings_(readAll_('Settings'))
  };
}

/** Every notification whose send time falls in [fromMs, toMs]. */
function planNotifications_(data, fromMs, toMs) {
  var s = data.settings;
  var out = [];
  var today = londonDate_(fromMs);
  var lastDay = londonDate_(toMs);
  var tasks = {}, events = {};
  data.tasks.forEach(function (t) { tasks[t.id] = t; });
  data.events.forEach(function (e) { events[e.id] = e; });
  var add = function (c) { if (c.fireAt >= fromMs && c.fireAt <= toMs) out.push(c); };

  // Reminders on tasks and events
  data.reminders.forEach(function (r) {
    var created = Date.parse(r.created_at) - 60000; // never send a reminder for a time before it was set
    var mb = Math.max(0, Number(r.minutes_before) || 0);
    var atTime = r.at_time || s.allDayTime;
    var push = function (target, occ, fireAt, key) {
      if (isNaN(fireAt) || fireAt < created) return;
      add({ key: key, type: 'reminder', fireAt: fireAt, reminder: r, target: target, targetType: r.target_type,
        occDate: occ, recipients: r.recipient_ids });
    };
    if (r.target_type === 'task') {
      var t = tasks[r.target_id];
      if (!t || t.status === 'done') return;
      if (r.at_date) return push(t, r.at_date, londonToUtcMs_(r.at_date, atTime), 'rem|' + r.id + '|at' + r.at_date + 'T' + atTime);
      if (!t.due_date) return;
      var fire = t.due_time ? londonToUtcMs_(t.due_date, t.due_time) - mb * 60000
        : londonToUtcMs_(addDaysYmd_(t.due_date, -Math.floor(mb / 1440)), atTime);
      push(t, t.due_date, fire, 'rem|' + r.id + '|' + t.due_date + 'T' + (t.due_time || atTime));
    } else if (r.target_type === 'event') {
      var e = events[r.target_id];
      if (!e || !e.start_date) return;
      if (r.at_date) return push(e, r.at_date, londonToUtcMs_(r.at_date, atTime), 'rem|' + r.id + '|at' + r.at_date + 'T' + atTime);
      var timed = !e.all_day && e.start_time;
      var lead = Math.ceil(mb / 1440) + 1;
      occurrencesBetween_(e.start_date, e.recurrence, addDaysYmd_(today, -1), addDaysYmd_(lastDay, lead)).forEach(function (occ) {
        var f = timed ? londonToUtcMs_(occ, e.start_time) - mb * 60000
          : londonToUtcMs_(addDaysYmd_(occ, -Math.floor(mb / 1440)), atTime);
        push(e, occ, f, 'rem|' + r.id + '|' + occ + 'T' + (timed ? e.start_time : atTime));
      });
    }
  });

  // Overdue alerts for tasks with a time
  if (s.overdue.on) {
    data.tasks.forEach(function (t) {
      if (t.status === 'done' || !t.due_date || !t.due_time) return;
      add({ key: 'overdue|' + t.id + '|' + t.due_date + 'T' + t.due_time, type: 'overdue', target: t,
        fireAt: londonToUtcMs_(t.due_date, t.due_time) + s.overdue.afterMinutes * 60000 });
    });
  }

  // Morning email and weekly summary
  for (var d = addDaysYmd_(today, -1); d <= addDaysYmd_(lastDay, 1); d = addDaysYmd_(d, 1)) {
    if (s.daily.on) add({ key: 'daily|' + d, type: 'daily', day: d, fireAt: londonToUtcMs_(d, s.daily.time) });
    if (s.weekly.on && weekdayYmd_(d) === s.weekly.day) add({ key: 'weekly|' + d, type: 'weekly', day: d, fireAt: londonToUtcMs_(d, s.weekly.time) });
  }
  return out.sort(function (a, b) { return a.fireAt - b.fireAt; });
}

// ---------------------------------------------------------------------------
// The ticker
// ---------------------------------------------------------------------------

/** Scheduled every 5 minutes (see ensureTicker_). */
function ticker() { notifyTick_(Date.now(), false); }

function notifyTick_(nowMs, force) {
  var pr = props_();
  pr.setProperty('LAST_TICK_AT', new Date(nowMs).toISOString());
  var stamp = pr.getProperty('CHANGE_STAMP') || '';
  var nextAt = Number(pr.getProperty('NOTIFY_NEXT_AT') || 0);
  var plannedStamp = pr.getProperty('NOTIFY_PLANNED_STAMP');
  if (!force && plannedStamp !== null && plannedStamp === stamp && nextAt && nowMs < nextAt) return { skipped: true };

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return { busy: true };
  var result = { sent: [], failed: [], held: 0 };
  try {
    var data = notifyData_();
    var all = planNotifications_(data, nowMs - NOTIFY_LOOKBACK_MS, nowMs + NOTIFY_HORIZON_DAYS * 86400000);
    var done = {};
    readAll_('NotificationLog').forEach(function (l) { done[l.dedupe_key] = 1; });
    var due = all.filter(function (c) { return c.fireAt <= nowMs && !done[c.key]; });
    var next = nowMs + NOTIFY_RECHECK_MS;
    all.forEach(function (c) { if (c.fireAt > nowMs && c.fireAt < next) next = c.fireAt; });

    var quota = MailApp.getRemainingDailyQuota();
    due.forEach(function (c, i) {
      if (i >= NOTIFY_MAX_PER_RUN || quota <= NOTIFY_QUOTA_RESERVE) { result.held++; next = nowMs + 5 * 60000; return; }
      var to = recipientsFor_(data.members, c.recipients);
      var msg = null;
      try {
        msg = buildMessage_(c, data, nowMs);
        if (!msg) { logNotification_(c, '', '(nothing to send)', 'skipped', ''); return; }
        if (!to.length) throw new Error('No one to send to.');
        MailApp.sendEmail({ to: to.join(','), subject: msg.subject, htmlBody: msg.html, body: msg.text, name: 'ME' });
        quota--;
        logNotification_(c, to.join(','), msg.subject, 'sent', '');
        result.sent.push(c.key);
      } catch (e) {
        logNotification_(c, to.join(','), msg ? msg.subject : c.type, 'error', String(e && e.message || e).slice(0, 300));
        result.failed.push(c.key);
      }
    });
    pr.setProperty('NOTIFY_NEXT_AT', String(next));
    pr.setProperty('NOTIFY_PLANNED_STAMP', stamp);
    pr.setProperty('LAST_TICK_WORK_AT', new Date(nowMs).toISOString());
  } finally {
    lock.releaseLock();
  }
  return result;
}

function recipientsFor_(members, ids) {
  var active = members.filter(function (m) { return m.active !== false && isEmail_(normEmail_(m.email)); });
  if (Array.isArray(ids) && ids.length) active = active.filter(function (m) { return ids.indexOf(m.id) !== -1; });
  return active.map(function (m) { return normEmail_(m.email); });
}

function logNotification_(c, recipient, subject, status, error) {
  var target = c.target || {};
  insert_('NotificationLog', {
    dedupe_key: c.key, type: c.type, recipient: recipient, subject: String(subject || '').slice(0, 300),
    target_type: c.targetType || (c.type === 'overdue' ? 'task' : ''), target_id: target.id || '',
    sent_at: nowIso_(), status: status, error: error || null
  }, '');
}

// ---------------------------------------------------------------------------
// Emails
// ---------------------------------------------------------------------------

var C_ = { ink: '#1A1208', ink2: '#4A3F2F', ink3: '#7D6E5B', sage: '#2D5A3D', gold: '#B8860B', blush: '#C4445A',
  line: '#EDE5D6', cream: '#FDFAF5', warm: '#F5EFE3' };

function emailShell_(heading, inner, linkHash, linkLabel) {
  var url = appUrl_() + (linkHash || '#/home');
  return '<div style="font-family:Helvetica,Arial,sans-serif;background:' + C_.cream + ';padding:24px 12px">' +
    '<div style="max-width:520px;margin:0 auto;background:#fff;border-radius:14px;padding:24px 24px 20px;border:1px solid ' + C_.line + '">' +
    '<div style="font-family:Georgia,serif;font-size:20px;color:' + C_.ink + '">ME <span style="color:' + C_.gold + '">✦</span></div>' +
    '<h1 style="font-family:Georgia,serif;font-weight:normal;font-size:22px;color:' + C_.ink + ';margin:14px 0 6px">' + escHtml_(heading) + '</h1>' +
    inner +
    '<p style="margin:22px 0 0"><a href="' + escHtml_(url) + '" style="display:inline-block;background:' + C_.sage + ';color:#fff;text-decoration:none;padding:10px 18px;border-radius:10px;font-size:14px">' +
    escHtml_(linkLabel || 'Open ME') + '</a></p></div>' +
    '<p style="max-width:520px;margin:12px auto 0;color:' + C_.ink3 + ';font-size:12px;text-align:center">' +
    'Sent by your ME app. Change what you get in More → Notifications.</p></div>';
}

function emailSection_(title, rowsHtml, colour) {
  if (!rowsHtml.length) return '';
  return '<h2 style="font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:' + (colour || C_.ink3) + ';margin:18px 0 6px">' +
    escHtml_(title) + '</h2>' + '<div>' + rowsHtml.join('') + '</div>';
}

function emailRow_(main, sub, colour) {
  return '<div style="padding:7px 0;border-bottom:1px solid ' + C_.line + '"><div style="font-size:15px;color:' + (colour || C_.ink) + '">' +
    escHtml_(main) + '</div>' + (sub ? '<div style="font-size:13px;color:' + C_.ink3 + '">' + escHtml_(sub) + '</div>' : '') + '</div>';
}

function textOf_(heading, lines) { return heading + '\n\n' + lines.join('\n') + '\n\n' + appUrl_(); }

function minutesLabel_(mb) {
  if (mb === 0) return 'now';
  if (mb % 1440 === 0) return mb / 1440 === 1 ? 'in 1 day' : 'in ' + (mb / 1440) + ' days';
  if (mb % 60 === 0) return mb / 60 === 1 ? 'in 1 hour' : 'in ' + (mb / 60) + ' hours';
  return 'in ' + mb + ' min';
}

function buildMessage_(c, data, nowMs) {
  var today = londonDate_(nowMs);
  if (c.type === 'reminder') return reminderMessage_(c, today);
  if (c.type === 'overdue') return overdueMessage_(c, today);
  if (c.type === 'daily') return dailyMessage_(c.day, data, nowMs);
  if (c.type === 'weekly') return weeklyMessage_(c.day, data);
  return null;
}

function reminderMessage_(c, today) {
  var t = c.target;
  var isTask = c.targetType === 'task';
  var time = isTask ? t.due_time : (t.all_day ? null : t.start_time);
  var when = friendlyYmd_(c.occDate, today);
  when = when.charAt(0).toUpperCase() + when.slice(1) + (time ? ' at ' + time : (isTask ? '' : ', all day'));
  if (!isTask && t.end_time && time) when += '–' + t.end_time;
  var subject = (isTask ? '⏰ ' : '📅 ') + t.title + ' · ' + (time ? (c.occDate === today ? time : friendlyYmd_(c.occDate, today) + ' ' + time) : friendlyYmd_(c.occDate, today));
  var lines = [emailRow_(when, isTask ? 'Task' + (t.priority ? ' · ' + t.priority + ' priority' : '') : 'Event' + (t.location ? ' · ' + t.location : ''))];
  var details = isTask ? t.description : t.description;
  var inner = '<p style="color:' + C_.ink2 + ';font-size:15px;margin:0 0 4px">' + (isTask ? 'Reminder for your task.' : 'Reminder for your event.') + '</p>' +
    lines.join('') +
    (details ? '<p style="white-space:pre-wrap;color:' + C_.ink2 + ';font-size:14px;margin:12px 0 0">' + escHtml_(details) + '</p>' : '');
  return { subject: subject, html: emailShell_(t.title, inner, isTask ? '#/todo' : '#/calendar/agenda', isTask ? 'Open To-Do' : 'Open Calendar'),
    text: textOf_(t.title, [when, details || ''].filter(String)) };
}

function overdueMessage_(c, today) {
  var t = c.target;
  var when = 'Was due ' + friendlyYmd_(t.due_date, today) + ' at ' + t.due_time;
  var inner = '<p style="color:' + C_.ink2 + ';font-size:15px;margin:0 0 4px">This task hasn\'t been ticked off yet.</p>' +
    emailRow_(when, t.description ? t.description.slice(0, 140) : '', C_.blush);
  return { subject: '⚠️ Overdue: ' + t.title, html: emailShell_(t.title, inner, '#/todo/overdue', 'Open overdue tasks'),
    text: textOf_('Overdue: ' + t.title, [when]) };
}

function openTasks_(data) { return data.tasks.filter(function (t) { return t.status !== 'done'; }); }

function byDueThenTime_(a, b) {
  return String(a.due_date || '').localeCompare(String(b.due_date || '')) || String(a.due_time || '99').localeCompare(String(b.due_time || '99'));
}

function eventsOn_(data, day) {
  var out = [];
  data.events.forEach(function (e) {
    if (!e.start_date) return;
    var span = e.end_date && e.end_date > e.start_date ? Math.round((Date.parse(e.end_date) - Date.parse(e.start_date)) / 86400000) : 0;
    occurrencesBetween_(e.start_date, e.recurrence, addDaysYmd_(day, -span), day).forEach(function (start) {
      if (addDaysYmd_(start, span) >= day) out.push({ ev: e, first: start === day });
    });
  });
  return out.sort(function (a, b) {
    return (a.ev.all_day ? 0 : 1) - (b.ev.all_day ? 0 : 1) || String(a.ev.start_time || '').localeCompare(String(b.ev.start_time || ''));
  });
}

function eventLabel_(o) {
  var e = o.ev;
  if (e.all_day || !e.start_time) return 'All day';
  return o.first ? e.start_time + (e.end_time ? '–' + e.end_time : '') : 'continues';
}

function dailyMessage_(day, data, nowMs) {
  var s = data.settings;
  var open = openTasks_(data);
  var overdue = open.filter(function (t) { return t.due_date && t.due_date < day; }).sort(byDueThenTime_);
  var dueToday = open.filter(function (t) { return t.due_date === day; }).sort(byDueThenTime_);
  var evs = eventsOn_(data, day);
  var ideas = data.ideas.filter(function (i) { return i.status === 'later' && i.remind_on && i.remind_on <= day; });
  var soonProjects = data.projects.filter(function (p) {
    return (p.status || 'active') === 'active' && p.target_date && p.target_date <= addDaysYmd_(day, 7);
  });
  var jobError = props_().getProperty('LAST_NIGHTLY_ERROR');
  var useSoon = s.food.inMorning ? (data.pantry || []).filter(function (p) {
    return p.expiry_date && p.expiry_date <= addDaysYmd_(day, s.food.useSoonDays);
  }).sort(function (a, b) { return a.expiry_date.localeCompare(b.expiry_date); }) : [];
  var empty = !overdue.length && !dueToday.length && !evs.length && !ideas.length && !soonProjects.length && !jobError && !useSoon.length;
  if (empty && s.daily.skipEmpty) return null;

  var p = parseYmd_(day);
  var dateLabel = WD_LONG_[weekdayYmd_(day)] + ' ' + p.d + ' ' + MON_SHORT_[p.m - 1];
  var bits = [];
  bits.push(dueToday.length + ' task' + (dueToday.length === 1 ? '' : 's'));
  if (evs.length) bits.push(evs.length + ' event' + (evs.length === 1 ? '' : 's'));
  if (overdue.length) bits.push(overdue.length + ' overdue');
  var subject = '☀️ Your day: ' + bits.join(', ') + ' · ' + WD_SHORT_[weekdayYmd_(day)] + ' ' + p.d + ' ' + MON_SHORT_[p.m - 1];

  var html = '<p style="color:' + C_.ink2 + ';font-size:15px;margin:0">' + escHtml_(dateLabel) + '</p>';
  var text = [];
  if (jobError) {
    html += '<div style="background:#FAEAED;border-radius:10px;padding:10px 12px;margin-top:14px;color:' + C_.blush + ';font-size:14px">' +
      'Last night\'s backup job had a problem: ' + escHtml_(jobError) + '</div>';
    text.push('Backup job problem: ' + jobError);
  }
  html += emailSection_('Overdue', overdue.slice(0, 15).map(function (t) {
    return emailRow_(t.title, 'Due ' + friendlyYmd_(t.due_date, day) + (t.due_time ? ' ' + t.due_time : ''), C_.blush);
  }), C_.blush);
  html += emailSection_('Today\'s events', evs.map(function (o) { return emailRow_(o.ev.title, eventLabel_(o) + (o.ev.location ? ' · ' + o.ev.location : '')); }));
  html += emailSection_('Due today', dueToday.map(function (t) {
    return emailRow_(t.title, [t.due_time, t.priority === 'high' ? 'High priority' : ''].filter(String).join(' · '));
  }));
  var placeName = {};
  (data.places || []).forEach(function (l) { placeName[l.id] = l.name; });
  html += emailSection_('Food to use soon', useSoon.slice(0, 12).map(function (p) {
    var n = Math.round((Date.parse(p.expiry_date + 'T00:00:00Z') - Date.parse(day + 'T00:00:00Z')) / 86400000);
    var when = n < 0 ? (n === -1 ? 'expired yesterday' : 'expired ' + (-n) + ' days ago') : n === 0 ? 'use today' : n === 1 ? 'use by tomorrow' : 'use within ' + n + ' days';
    return emailRow_(p.name, when + (placeName[p.location_id] ? ' · ' + placeName[p.location_id] : ''), n < 0 ? C_.blush : null);
  }), C_.gold);
  html += emailSection_('Ideas to revisit', ideas.map(function (i) { return emailRow_(i.title, 'You asked to revisit this ' + friendlyYmd_(i.remind_on, day)); }), C_.gold);
  html += emailSection_('Projects due soon', soonProjects.map(function (pr) {
    var steps = data.tasks.filter(function (t) { return t.project_id === pr.id; });
    var doneN = steps.filter(function (t) { return t.status === 'done'; }).length;
    return emailRow_(pr.title, 'Target ' + friendlyYmd_(pr.target_date, day) + (steps.length ? ' · ' + doneN + ' of ' + steps.length + ' steps done' : ''));
  }));
  if (empty) html += '<p style="color:' + C_.ink2 + ';font-size:15px;margin-top:14px">Nothing planned and nothing overdue. Enjoy the day.</p>';

  overdue.forEach(function (t) { text.push('Overdue: ' + t.title + ' (due ' + friendlyYmd_(t.due_date, day) + ')'); });
  evs.forEach(function (o) { text.push('Event: ' + eventLabel_(o) + ' ' + o.ev.title); });
  dueToday.forEach(function (t) { text.push('Today: ' + (t.due_time ? t.due_time + ' ' : '') + t.title); });
  ideas.forEach(function (i) { text.push('Idea to revisit: ' + i.title); });
  useSoon.forEach(function (p) { text.push('Use soon: ' + p.name + ' (' + p.expiry_date + ')'); });
  return { subject: subject, html: emailShell_(greetingFor_(data, nowMs), html, '#/home', 'Open ME'), text: textOf_(dateLabel, text) };
}

function greetingFor_(data, nowMs) {
  var owner = data.members.filter(function (m) { return m.is_owner; })[0] || data.members[0] || {};
  var h = Number(londonTime_(nowMs).slice(0, 2));
  var word = h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  return word + (owner.display_name ? ', ' + owner.display_name : '');
}

function weeklyMessage_(day, data) {
  var open = openTasks_(data);
  var weekAgo = Date.parse(day + 'T00:00:00Z') - 7 * 86400000;
  var doneWeek = data.tasks.filter(function (t) { return t.status === 'done' && t.completed_at && Date.parse(t.completed_at) >= weekAgo; }).length;
  var overdue = open.filter(function (t) { return t.due_date && t.due_date <= day; });
  var end = addDaysYmd_(day, 7);
  var html = '<p style="color:' + C_.ink2 + ';font-size:15px;margin:0">You ticked off <strong>' + doneWeek + '</strong> task' + (doneWeek === 1 ? '' : 's') +
    ' in the last 7 days' + (overdue.length ? ', and <span style="color:' + C_.blush + '">' + overdue.length + ' ' + (overdue.length === 1 ? 'is' : 'are') + ' overdue</span>' : '') + '.</p>';
  var text = ['Done in the last 7 days: ' + doneWeek, 'Overdue: ' + overdue.length];
  var any = false;
  for (var d = addDaysYmd_(day, 1); d <= end; d = addDaysYmd_(d, 1)) {
    var evs = eventsOn_(data, d).filter(function (o) { return o.first; });
    var ts = open.filter(function (t) { return t.due_date === d; }).sort(byDueThenTime_);
    if (!evs.length && !ts.length) continue;
    any = true;
    var p = parseYmd_(d);
    html += emailSection_(WD_LONG_[weekdayYmd_(d)] + ' ' + p.d + ' ' + MON_SHORT_[p.m - 1],
      evs.map(function (o) { return emailRow_(o.ev.title, 'Event · ' + eventLabel_(o)); })
        .concat(ts.map(function (t) { return emailRow_(t.title, 'Task' + (t.due_time ? ' · ' + t.due_time : '')); })));
    evs.forEach(function (o) { text.push(d + ' event: ' + o.ev.title); });
    ts.forEach(function (t) { text.push(d + ' task: ' + t.title); });
  }
  if (!any) html += '<p style="color:' + C_.ink2 + ';font-size:15px;margin-top:14px">Nothing scheduled for the week ahead yet.</p>';
  var inbox = data.ideas.filter(function (i) { return (i.status || 'inbox') === 'inbox'; }).length;
  var active = data.projects.filter(function (p2) { return (p2.status || 'active') === 'active'; });
  html += emailSection_('Projects', active.map(function (pr) {
    var steps = data.tasks.filter(function (t) { return t.project_id === pr.id; });
    var doneN = steps.filter(function (t) { return t.status === 'done'; }).length;
    return emailRow_(pr.title, steps.length ? doneN + ' of ' + steps.length + ' steps done' : 'No steps yet');
  }));
  if (inbox) html += '<p style="color:' + C_.ink2 + ';font-size:14px;margin-top:14px">💡 ' + inbox + ' new idea' + (inbox === 1 ? '' : 's') + ' in your Idea dump, waiting to be sorted.</p>';
  return { subject: '🗓️ Your week ahead · ' + friendlyYmd_(addDaysYmd_(day, 1), day).replace(/^t/, 'T') + ' to ' + friendlyYmd_(end, day),
    html: emailShell_('Your week ahead', html, '#/calendar/agenda', 'Open Calendar'), text: textOf_('Your week ahead', text) };
}

// ---------------------------------------------------------------------------
// The scheduled job itself
// ---------------------------------------------------------------------------

/** Makes sure the 5-minute ticker exists. Cheap: checks at most every 6 hours. */
function ensureTicker_() {
  var cache = CacheService.getScriptCache();
  if (cache.get('ticker-ok')) return true;
  var has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'ticker'; });
  if (!has) ScriptApp.newTrigger('ticker').timeBased().everyMinutes(5).create();
  cache.put('ticker-ok', '1', 21600);
  return true;
}

// ---------------------------------------------------------------------------
// API actions
// ---------------------------------------------------------------------------

function notifyTest_(p, ctx) {
  rememberAppUrl_(p.appUrl);
  try { ensureTicker_(); } catch (e) { console.error(e); }
  rateLimit_('notify-test', 5, 3600);
  if (MailApp.getRemainingDailyQuota() <= 2) throw apiError_('RATE_LIMIT', 'Google\'s email allowance for today is used up. Try again tomorrow.');
  var to = normEmail_(ctx.member.email);
  var nowMs = Date.now();
  var inner = '<p style="color:' + C_.ink2 + ';font-size:15px;margin:0">Emails from ME reach you. Reminders, the morning email and alerts will arrive like this.</p>' +
    emailRow_('Sent ' + londonTime_(nowMs) + ' London time', 'From your own Gmail account, to ' + to);
  var subject = '✦ ME test email';
  MailApp.sendEmail({ to: to, subject: subject, htmlBody: emailShell_('It works', inner, '#/more/notifications', 'Open Notifications'),
    body: 'Emails from ME reach you. ' + appUrl_(), name: 'ME' });
  withLock_(function () {
    logNotification_({ key: 'test|' + new Date(nowMs).toISOString(), type: 'test' }, to, subject, 'sent', '');
  });
  return { sentTo: to, at: new Date(nowMs).toISOString() };
}

function notifyHistory_(p, ctx) {
  return readAll_('NotificationLog').sort(function (a, b) { return a.sent_at < b.sent_at ? 1 : -1; }).slice(0, 60)
    .map(function (l) {
      return { type: l.type, subject: l.subject, sent_at: l.sent_at, status: l.status, error: l.error,
        target_type: l.target_type, target_id: l.target_id };
    });
}

function notifyUpcoming_(p, ctx) {
  rememberAppUrl_(p.appUrl);
  var ticker = null;
  try { ensureTicker_(); ticker = true; } catch (e) { console.error(e); ticker = false; }
  var nowMs = Date.now();
  var data = notifyData_();
  var done = {};
  readAll_('NotificationLog').forEach(function (l) { done[l.dedupe_key] = 1; });
  var list = planNotifications_(data, nowMs, nowMs + 7 * 86400000).filter(function (c) { return !done[c.key]; }).slice(0, 40)
    .map(function (c) {
      var title = c.type === 'daily' ? 'Morning email' : c.type === 'weekly' ? 'Weekly summary'
        : c.type === 'overdue' ? 'Overdue alert: ' + c.target.title : c.target.title;
      return { type: c.type, title: title, at: new Date(c.fireAt).toISOString(), targetType: c.targetType || (c.type === 'overdue' ? 'task' : null),
        targetId: c.target ? c.target.id : null };
    });
  var pr = props_();
  return { items: list, tickerInstalled: ticker, lastTickAt: pr.getProperty('LAST_TICK_AT'),
    emailQuotaLeft: MailApp.getRemainingDailyQuota(), settings: data.settings };
}

function notifyCheck_(p, ctx) {
  if (!ctx.member.is_owner) throw apiError_('FORBIDDEN', 'Only the owner can do that.');
  rateLimit_('notify-check', 20, 3600);
  return notifyTick_(Date.now(), true);
}

/** Nightly tidy-up: old log lines and reminders whose task or event is gone for good. */
function notifyNightlyCleanup_() {
  var cutoff = Date.now() - NOTIFY_LOG_KEEP_DAYS * 86400000;
  hardDeleteWhere_('NotificationLog', function (l) { return Date.parse(l.sent_at) < cutoff; });
  var ids = {};
  readAll_('Tasks', { includeDeleted: true }).forEach(function (t) { ids['task|' + t.id] = 1; });
  readAll_('Events', { includeDeleted: true }).forEach(function (e) { ids['event|' + e.id] = 1; });
  hardDeleteWhere_('Reminders', function (r) { return !ids[r.target_type + '|' + r.target_id]; });
}
