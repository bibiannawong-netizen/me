/**
 * ME — Code.gs
 * The web app entry points. The app (on GitHub Pages) sends every request as
 *   POST  body = {"action": "...", "token": "...", "payload": {...}}
 * with Content-Type text/plain (this avoids a browser pre-flight request).
 * Replies are always JSON: {"ok": true, "data": ...} or {"ok": false, "error": {code, message}}.
 */

var APP_VERSION = '0.9.0';

/**
 * action name -> { fn, auth } . auth:false actions work without a session.
 * Built when a request arrives, so it can name functions from every file.
 */
function routes_() { return {
  'ping':              { fn: function () { return { pong: true, version: APP_VERSION, time: nowIso_() }; }, auth: false },
  'auth.requestCode':  { fn: authRequestCode_, auth: false },
  'auth.verifyCode':   { fn: authVerifyCode_, auth: false },
  'auth.sessions':     { fn: authSessions_ },
  'auth.signOut':      { fn: authSignOut_ },
  'auth.revoke':       { fn: authRevoke_ },
  'auth.revokeAll':    { fn: authRevokeAll_ },
  'sync.bootstrap':    { fn: syncBootstrap_ },
  'sync.changes':      { fn: syncChanges_ },
  'data.create':       { fn: dataCreate_ },
  'data.update':       { fn: dataUpdate_ },
  'data.delete':       { fn: dataDelete_ },
  'data.restore':      { fn: dataRestore_ },
  'data.trash':        { fn: dataTrash_ },
  'settings.set':      { fn: settingsSet_ },
  'data.createMany':   { fn: dataCreateMany_ },
  'data.reorder':      { fn: dataReorder_ },
  'lists.remove':      { fn: listsRemove_ },
  'lists.restore':     { fn: listsRestore_ },
  'tasks.complete':    { fn: tasksComplete_ },
  'tasks.reopen':      { fn: tasksReopen_ },
  'projects.fromIdea': { fn: projectsFromIdea_ },
  'system.status':     { fn: systemStatus_ },
  'notify.test':       { fn: notifyTest_ },
  'notify.history':    { fn: notifyHistory_ },
  'notify.upcoming':   { fn: notifyUpcoming_ },
  'notify.check':      { fn: notifyCheck_ },
  'recipes.import':    { fn: recipesImport_ },
  'recipes.save':      { fn: recipesSave_ },
  'share.keys':        { fn: shareKeys_ },
  'share.newKey':      { fn: shareNewKey_ },
  'share.revoke':      { fn: shareRevoke_ },
  'data.deleteMany':   { fn: dataDeleteMany_ },
  'data.restoreMany':  { fn: dataRestoreMany_ },
  'backup.list':       { fn: backupList_ },
  'backup.now':        { fn: backupNow_ },
  'backup.preview':    { fn: backupPreview_ },
  'backup.restore':    { fn: backupRestore_ }
}; }

function doGet() {
  return json_({ ok: true, data: { service: 'ME', version: APP_VERSION } });
}

function doPost(e) {
  var body = e && e.postData ? e.postData.contents : '';
  var share = shareRequest_(body);
  if (share) return ContentService.createTextOutput(handleShare_(share)); // plain words for the iPhone notification
  return json_(handle_(body));
}

/** The "Share to ME" Shortcut sends {key, input} with no action. */
function shareRequest_(body) {
  try { var r = JSON.parse(body); return r && !r.action && 'key' in r ? r : null; } catch (err) { return null; }
}

/** Pure request handler (also used by tests). Never throws. */
function handle_(body) {
  var req;
  try {
    req = JSON.parse(body || '{}');
  } catch (err) {
    return { ok: false, error: { code: 'BAD_REQUEST', message: 'Request was not valid JSON.' } };
  }
  try {
    var route = routes_()[req.action];
    if (!route) throw apiError_('BAD_REQUEST', 'Unknown action.');
    ensureMigrated_();
    var ctx = null;
    if (route.auth !== false) ctx = requireSession_(req.token);
    var data = route.fn(req.payload || {}, ctx);
    return { ok: true, data: data };
  } catch (err) {
    if (err && err.apiCode) {
      var out = { code: err.apiCode, message: err.message };
      if (err.extra) out.details = err.extra;
      return { ok: false, error: out };
    }
    console.error(err && err.stack ? err.stack : err);
    return { ok: false, error: { code: 'SERVER', message: 'Something went wrong on the server. Please try again.' } };
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** Health info for Settings > About. */
function systemStatus_(p, ctx) {
  rememberAppUrl_(p.appUrl);
  var ticker = false;
  try { ticker = ensureTicker_(); } catch (e) { console.error(e); }
  var pr = props_();
  return {
    version: APP_VERSION,
    schemaVersion: SCHEMA_VERSION,
    lastBackupAt: pr.getProperty('LAST_BACKUP_AT'),
    lastNightlyAt: pr.getProperty('LAST_NIGHTLY_AT'),
    lastNightlyError: pr.getProperty('LAST_NIGHTLY_ERROR'),
    emailQuotaLeft: MailApp.getRemainingDailyQuota(),
    tickerInstalled: ticker,
    lastTickAt: pr.getProperty('LAST_TICK_AT'),
    serverTime: nowIso_()
  };
}
