/**
 * ME — Tasks.gs
 * Completing and reopening tasks, including recurring ones.
 *
 *  tasks.complete {id, version} -> {task, next, nextSubtasks, nextReminders}
 *     Marks the task done. If it repeats, creates the next one (same details,
 *     subtasks unticked, same reminders) on the next due date.
 *  tasks.reopen {id}            -> {task, removed}
 *     Marks it open again and removes the next repeat if it hasn't been touched.
 *
 * Recurrence rule (stored as JSON on the task or event):
 *   { freq: 'daily'|'weekly'|'monthly'|'yearly', interval: 1,
 *     byweekday: [0..6] (Mon=0, weekly only), until: 'YYYY-MM-DD' (optional) }
 */

function parseYmd_(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return null;
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

function ymd_(t) { // t = ms since epoch at UTC midnight
  var d = new Date(t);
  var mm = d.getUTCMonth() + 1, dd = d.getUTCDate();
  return d.getUTCFullYear() + '-' + (mm < 10 ? '0' : '') + mm + '-' + (dd < 10 ? '0' : '') + dd;
}

function daysInMonth_(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }

/** Next date after `date` for a rule, or null when the rule has ended. */
function nextOccurrence_(date, rule) {
  var p = parseYmd_(date);
  if (!p || !rule || !rule.freq) return null;
  var interval = Math.max(1, Math.floor(Number(rule.interval) || 1));
  var t = Date.UTC(p.y, p.m - 1, p.d);
  var DAY = 86400000;
  var next = null;
  if (rule.freq === 'daily') {
    next = t + interval * DAY;
  } else if (rule.freq === 'weekly') {
    var days = Array.isArray(rule.byweekday) ? rule.byweekday.filter(function (x) { return x >= 0 && x <= 6; }) : [];
    if (!days.length) {
      next = t + 7 * interval * DAY;
    } else {
      var wd = (new Date(t).getUTCDay() + 6) % 7;           // Mon=0
      var weekStart = t - wd * DAY;
      for (var i = 1; i <= 7 * interval + 7; i++) {
        var c = t + i * DAY;
        var cwd = (new Date(c).getUTCDay() + 6) % 7;
        var weeks = Math.round((c - cwd * DAY - weekStart) / (7 * DAY));
        if (days.indexOf(cwd) !== -1 && weeks % interval === 0) { next = c; break; }
      }
    }
  } else if (rule.freq === 'monthly') {
    var day = Number(rule.day) || p.d;
    var mi = (p.m - 1) + interval;
    var y = p.y + Math.floor(mi / 12), mo = mi % 12 + 1;
    next = Date.UTC(y, mo - 1, Math.min(day, daysInMonth_(y, mo)));
  } else if (rule.freq === 'yearly') {
    var yy = p.y + interval;
    next = Date.UTC(yy, p.m - 1, Math.min(p.d, daysInMonth_(yy, p.m)));
  }
  if (next === null) return null;
  var out = ymd_(next);
  if (rule.until && out > rule.until) return null;
  return out;
}

function validateRecurrence_(rule) {
  if (rule === null || rule === undefined) return;
  if (typeof rule !== 'object' || ['daily', 'weekly', 'monthly', 'yearly'].indexOf(rule.freq) === -1) {
    throw apiError_('INVALID', 'recurrence: unknown repeat');
  }
}

function tasksComplete_(p, ctx) {
  var id = String(p.id || '');
  return withLock_(function () {
    var found = findById_('Tasks', id);
    if (!found || found.record.deleted_at) throw apiError_('NOT_FOUND', 'That task no longer exists.');
    var t = found.record;
    if (p.version !== undefined && p.version !== null && Number(p.version) !== Number(t.version)) {
      throw apiError_('CONFLICT', 'This task was changed on another device.', { current: t });
    }
    if (t.status === 'done') return { task: t, next: null, nextSubtasks: [], nextReminders: [] };
    var now = nowIso_();
    var done = update_('Tasks', id, { status: 'done', completed_at: now, completed_by: ctx.member.id }, null, ctx.member.id, true);

    var next = null, nextSubtasks = [], nextReminders = [];
    if (t.recurrence && t.due_date) {
      var nd = nextOccurrence_(t.due_date, t.recurrence);
      if (nd) {
        next = insert_('Tasks', {
          title: t.title, description: t.description, due_date: nd, due_time: t.due_time,
          priority: t.priority, category_id: t.category_id, status: 'open',
          series_id: t.series_id || t.id, recurrence: t.recurrence, links: t.links, project_id: t.project_id
        }, ctx.member.id);
        readAll_('Subtasks').filter(function (s) { return s.task_id === id; }).forEach(function (s) {
          nextSubtasks.push(insert_('Subtasks', { task_id: next.id, title: s.title, done: false, sort_order: s.sort_order }, ctx.member.id));
        });
        readAll_('Reminders').filter(function (r) { return r.target_type === 'task' && r.target_id === id && !r.at_date; }).forEach(function (r) {
          nextReminders.push(insert_('Reminders', { target_type: 'task', target_id: next.id, minutes_before: r.minutes_before,
            at_time: r.at_time, recipient_ids: r.recipient_ids, status: r.status || 'active' }, ctx.member.id));
        });
        if (!t.series_id) done = update_('Tasks', id, { series_id: id }, null, ctx.member.id, true);
      }
    }
    return { task: done, next: next, nextSubtasks: nextSubtasks, nextReminders: nextReminders };
  });
}

function tasksReopen_(p, ctx) {
  var id = String(p.id || '');
  return withLock_(function () {
    var found = findById_('Tasks', id);
    if (!found || found.record.deleted_at) throw apiError_('NOT_FOUND', 'That task no longer exists.');
    var t = found.record;
    var removed = [];
    if (t.status === 'done' && t.series_id && t.completed_at) {
      // Remove the repeat created when this was completed, if nobody has touched it.
      readAll_('Tasks').forEach(function (o) {
        if (o.id !== id && o.series_id === t.series_id && o.status === 'open' && Number(o.version) === 1 &&
            o.created_at >= t.completed_at && o.due_date > (t.due_date || '')) {
          softDelete_('Tasks', o.id, ctx.member.id);
          removed.push(o.id);
          readAll_('Subtasks').filter(function (s) { return s.task_id === o.id; })
            .forEach(function (s) { softDelete_('Subtasks', s.id, ctx.member.id); });
          readAll_('Reminders').filter(function (r) { return r.target_type === 'task' && r.target_id === o.id; })
            .forEach(function (r) { softDelete_('Reminders', r.id, ctx.member.id); });
        }
      });
    }
    var task = update_('Tasks', id, { status: 'open', completed_at: null, completed_by: null }, null, ctx.member.id, true);
    return { task: task, removed: removed };
  });
}
