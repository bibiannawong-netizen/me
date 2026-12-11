/**
 * ME — Backup.gs
 * The Backups screen: list the copies in the "ME Backups" Drive folder,
 * make one now, preview one, and restore one.
 *
 *  backup.list    {}      -> {items:[{id, name, created, reason}], lastBackupAt}
 *  backup.now     {}      -> item
 *  backup.preview {id}    -> {id, name, created, counts:{table: n}, current:{table: n}}
 *  backup.restore {id}    -> {restoredAt, counts}
 *
 * Restoring replaces every list (tasks, events, recipes, grocery, fridge, notes,
 * settings…) with the backup's copy. Your profile and signed-in devices are
 * kept as they are now, so you stay signed in. The current data is backed up
 * first, so a restore can itself be undone by restoring that backup.
 */

var RESTORE_SKIP = { Members: 1 };

function restoreTables_() {
  return userTableNames_().filter(function (t) { return !RESTORE_SKIP[t]; });
}

function backupItem_(f) {
  var name = f.getName();
  var m = /\(([^)]*)\)\s*$/.exec(name);
  return { id: f.getId(), name: name, created: f.getDateCreated().toISOString(), reason: m ? m[1] : 'nightly' };
}

function backupFiles_() {
  var folder = backupFolder_();
  var out = [];
  var it = folder.getFiles();
  while (it.hasNext()) {
    var f = it.next();
    if (!f.isTrashed() && /^ME backup \d{4}-\d{2}-\d{2}/.test(f.getName())) out.push(f);
  }
  return out.sort(function (a, b) { return b.getDateCreated().getTime() - a.getDateCreated().getTime(); });
}

/** A backup file by id, only if it lives in the ME Backups folder. */
function backupFile_(id) {
  var f = backupFiles_().filter(function (x) { return x.getId() === String(id || ''); })[0];
  if (!f) throw apiError_('NOT_FOUND', 'That backup no longer exists.');
  return f;
}

function requireOwner_(ctx) {
  if (!ctx.member.is_owner) throw apiError_('FORBIDDEN', 'Only the owner can do that.');
}

function backupList_(p, ctx) {
  requireOwner_(ctx);
  return { items: backupFiles_().slice(0, 60).map(backupItem_), lastBackupAt: props_().getProperty('LAST_BACKUP_AT') };
}

function backupNow_(p, ctx) {
  requireOwner_(ctx);
  rateLimit_('backup-now', 10, 3600);
  backup_('manual');
  return backupItem_(backupFiles_()[0]);
}

function countRows_(sh) {
  if (!sh || sh.getLastRow() < 2) return 0;
  var ids = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
  var headers = headers_(sh);
  var di = headers.indexOf('deleted_at');
  var del = di === -1 ? null : sh.getRange(2, di + 1, sh.getLastRow() - 1, 1).getValues();
  var n = 0;
  for (var i = 0; i < ids.length; i++) if (ids[i][0] !== '' && (!del || del[i][0] === '')) n++;
  return n;
}

function backupPreview_(p, ctx) {
  requireOwner_(ctx);
  var f = backupFile_(p.id);
  var src = SpreadsheetApp.openById(f.getId());
  var counts = {}, current = {};
  restoreTables_().forEach(function (t) {
    counts[t] = countRows_(src.getSheetByName(t));
    current[t] = countRows_(sheet_(t));
  });
  var item = backupItem_(f);
  item.counts = counts; item.current = current;
  return item;
}

/** A value read from a sheet, ready to write back unchanged (text stays text). */
function rawToCell_(v) {
  if (typeof v === 'string') return v === '' ? '' : "'" + v;
  return v;
}

function backupRestore_(p, ctx) {
  requireOwner_(ctx);
  rateLimit_('backup-restore', 5, 3600);
  var f = backupFile_(p.id);
  return withLock_(function () {
    backup_('before restore');
    var src = SpreadsheetApp.openById(f.getId());
    var counts = {};
    restoreTables_().forEach(function (t) {
      var sh = sheet_(t);
      var headers = headers_(sh);
      var rows = [];
      var s = src.getSheetByName(t);
      if (s && s.getLastRow() >= 2 && s.getLastColumn() > 0) {
        var vals = s.getRange(1, 1, s.getLastRow(), s.getLastColumn()).getValues();
        var srcHead = vals[0].map(String);
        var map = headers.map(function (h) { return srcHead.indexOf(h); });
        for (var r = 1; r < vals.length; r++) {
          if (vals[r][0] === '' || vals[r][0] === null) continue;
          rows.push(map.map(function (i) { return i === -1 ? '' : rawToCell_(vals[r][i]); }));
        }
      }
      if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, Math.max(1, sh.getLastColumn())).clearContent();
      if (rows.length) sh.getRange(2, 1, rows.length, headers.length).setValues(rows);
      counts[t] = rows.filter(function (row) { var di = headers.indexOf('deleted_at'); return di === -1 || row[di] === ''; }).length;
    });
    var now = nowIso_();
    props_().setProperty('RESET_AT', now);
    touchChangeStamp_();
    props_().deleteProperty('NOTIFY_PLANNED_STAMP');
    return { restoredAt: now, counts: counts, from: backupItem_(f) };
  });
}
