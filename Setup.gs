/**
 * ME — Setup.gs
 * One-time setup, safe schema migrations, the nightly job and backups.
 *
 * FIRST TIME: open this file in the Apps Script editor, choose "setup" in the
 * function menu and press Run. It is safe to run again: it never deletes data.
 *
 * Optional Script Properties (Project Settings > Script Properties) you may add
 * BEFORE running setup:
 *   OWNER_EMAIL  the email you will sign in with (default: this Google account)
 *   OWNER_NAME   the name the app greets you with (default: from your email)
 */

var BACKUP_KEEP_DAILY = 30;
var BACKUP_KEEP_MONTHLY_DAYS = 366;

function setup() {
  var pr = props_();
  if (!pr.getProperty('PEPPER')) pr.setProperty('PEPPER', randomToken_());

  var created = false;
  if (!pr.getProperty('SHEET_ID')) {
    var ss = SpreadsheetApp.create('ME — Data');
    ss.setSpreadsheetTimeZone(TZ);
    pr.setProperty('SHEET_ID', ss.getId());
    created = true;
  }

  withLock_(function () {
    migrate_();
    if (!readAll_('Members', { includeDeleted: true }).length) {
      var email = normEmail_(pr.getProperty('OWNER_EMAIL') || Session.getEffectiveUser().getEmail());
      if (!isEmail_(email)) throw new Error('Could not work out your email. Add OWNER_EMAIL in Script Properties and run setup again.');
      var local = email.split('@')[0].replace(/[._-]+/g, ' ');
      var name = pr.getProperty('OWNER_NAME') || local.charAt(0).toUpperCase() + local.slice(1);
      insert_('Members', { email: email, display_name: name, colour: '#2D5A3D', emoji: '✦',
        is_owner: true, active: true }, '');
    }
  });

  installTriggers();

  var owner = readAll_('Members')[0];
  var msg = [
    'ME is set up.',
    (created ? 'Created' : 'Using') + ' your data sheet: ' + ss_().getUrl(),
    'You will sign in as: ' + owner.email,
    'Next: Deploy > New deployment > Web app (Execute as: Me, Who has access: Anyone).'
  ].join('\n');
  Logger.log(msg);
  return msg;
}

/** Runs migrate_() once after each code update that bumps SCHEMA_VERSION. */
function ensureMigrated_() {
  if (props_().getProperty('SCHEMA_VERSION') === String(SCHEMA_VERSION)) return;
  withLock_(function () {
    if (props_().getProperty('SCHEMA_VERSION') === String(SCHEMA_VERSION)) return;
    if (props_().getProperty('SCHEMA_VERSION')) {
      try { backup_('before schema v' + SCHEMA_VERSION); } catch (e) { console.error(e); }
    }
    migrate_();
  });
}

/**
 * Makes the sheet match Schema.gs by ADDING missing tabs and columns.
 * It never removes or reorders anything, so existing data is untouched.
 */
function migrate_() {
  var ss = ss_();
  Object.keys(TABLES).forEach(function (table) {
    var sh = ss.getSheetByName(table) || ss.insertSheet(table);
    var want = tableColumns_(table).map(function (c) { return c[0]; });
    var have = headers_(sh).filter(function (h) { return h !== ''; });
    var missing = want.filter(function (c) { return have.indexOf(c) === -1; });
    if (missing.length) {
      var startCol = have.length + 1;
      var needCols = have.length + missing.length;
      if (sh.getMaxColumns() < needCols) sh.insertColumnsAfter(sh.getMaxColumns(), needCols - sh.getMaxColumns());
      sh.getRange(1, startCol, 1, missing.length).setValues([missing]);
    }
    sh.getRange(1, 1, 1, sh.getLastColumn()).setFontWeight('bold').setBackground('#F5EFE3');
    sh.setFrozenRows(1);
    _sheetCache[table] = sh;
  });
  // Remove the empty default tab a new spreadsheet comes with.
  ['Sheet1', 'Feuille 1', 'Hoja 1', 'Blad1'].forEach(function (n) {
    var sh = ss.getSheetByName(n);
    if (sh && sh.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(sh);
  });
  setMeta_('schema_version', String(SCHEMA_VERSION));
  props_().setProperty('SCHEMA_VERSION', String(SCHEMA_VERSION));
}

function setMeta_(key, value) {
  var existing = readAll_('Meta').filter(function (m) { return m.key === key; })[0];
  if (existing) update_('Meta', existing.id, { value: value }, null, '', true);
  else insert_('Meta', { key: key, value: value }, '');
}

// ---------------------------------------------------------------------------
// Scheduled jobs
// ---------------------------------------------------------------------------

/** (Re)creates the project's scheduled jobs. Safe to run again. */
function installTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'nightly' || t.getHandlerFunction() === 'ticker') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('nightly').timeBased().everyDays(1).atHour(3).inTimezone(TZ).create();
  ScriptApp.newTrigger('ticker').timeBased().everyMinutes(5).create();   // reminders and emails
  CacheService.getScriptCache().put('ticker-ok', '1', 21600);
}

/** Runs once a night (between 03:00 and 04:00 London time). */
function nightly() {
  var pr = props_();
  try {
    backup_('nightly');
    withLock_(function () {
      var cutoff = Date.now() - TRASH_DAYS * 86400000;
      userTableNames_().forEach(function (t) {
        hardDeleteWhere_(t, function (r) { return r.deleted_at && Date.parse(r.deleted_at) < cutoff; });
      });
      var dayAgo = Date.now() - 86400000;
      hardDeleteWhere_('LoginCodes', function (c) { return Date.parse(c.expires_at) < dayAgo; });
      hardDeleteWhere_('Sessions', function (s) {
        return (s.revoked_at && Date.parse(s.revoked_at) < cutoff) || Date.parse(s.expires_at) < cutoff;
      });
      hardDeleteWhere_('SharedRecipes', function (r) { return r.status === 'added' && Date.parse(r.updated_at) < cutoff; });
      hardDeleteWhere_('ShareKeys', function (k) { return k.revoked_at && Date.parse(k.revoked_at) < cutoff; });
      notifyNightlyCleanup_();
    });
    pr.deleteProperty('LAST_NIGHTLY_ERROR');
  } catch (e) {
    pr.setProperty('LAST_NIGHTLY_ERROR', String(e && e.message || e).slice(0, 500));
    throw e; // Apps Script then emails you about the failure
  } finally {
    pr.setProperty('LAST_NIGHTLY_AT', nowIso_());
  }
}

// ---------------------------------------------------------------------------
// Backups: a full copy of the data sheet in a Drive folder called "ME Backups"
// ---------------------------------------------------------------------------

function backupFolder_() {
  var pr = props_();
  var id = pr.getProperty('BACKUP_FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* deleted: make a new one */ } }
  var folder = DriveApp.createFolder('ME Backups');
  pr.setProperty('BACKUP_FOLDER_ID', folder.getId());
  return folder;
}

/** Copies the data sheet into ME Backups and trims old copies. */
function backup_(reason) {
  var folder = backupFolder_();
  var stamp = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm');
  DriveApp.getFileById(props_().getProperty('SHEET_ID'))
    .makeCopy('ME backup ' + stamp + (reason && reason !== 'nightly' ? ' (' + reason + ')' : ''), folder);
  props_().setProperty('LAST_BACKUP_AT', nowIso_());
  trimBackups_(folder);
}

function trimBackups_(folder) {
  var files = [];
  var it = folder.getFiles();
  while (it.hasNext()) {
    var f = it.next();
    var m = /^ME backup (\d{4}-\d{2}-\d{2})/.exec(f.getName());
    if (m && !f.isTrashed()) files.push({ file: f, date: m[1], created: f.getDateCreated().getTime() });
  }
  files.sort(function (a, b) { return b.created - a.created; });
  var monthlyKept = {};
  files.forEach(function (f, i) {
    if (i < BACKUP_KEEP_DAILY) return;
    var month = f.date.slice(0, 7);
    var recent = Date.now() - f.created < BACKUP_KEEP_MONTHLY_DAYS * 86400000;
    if (recent && !monthlyKept[month]) { monthlyKept[month] = true; return; } // one per month for a year
    f.file.setTrashed(true);
  });
}

/** Run by hand from the editor to make a backup right now. */
function backupNow() { backup_('manual'); Logger.log('Backup saved to the "ME Backups" folder in Drive.'); }

/**
 * Run once from the editor after an update that needs a new Google permission
 * (Phase 4 added reading recipe pages). Google then asks you to allow it.
 */
function authorize() {
  UrlFetchApp.fetch('https://www.google.com/robots.txt', { muteHttpExceptions: true });
  Logger.log('Permissions are set. Emails left today: ' + MailApp.getRemainingDailyQuota());
}

