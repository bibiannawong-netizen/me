/**
 * ME — Api.gs
 * The generic data API used by every module, plus sync.
 *
 *  data.create  {table, record, id?}        -> record
 *  data.update  {table, id, version, changes, force?} -> record (CONFLICT if version is stale)
 *  data.delete  {table, id}                 -> record (soft delete, can be undone)
 *  data.restore {table, id}                 -> record
 *  data.trash   {}                          -> recently deleted items
 *  settings.set {key, value}                -> household setting record (upsert)
 *  sync.bootstrap {}                        -> everything the app needs to start
 *  sync.changes {since}                     -> records changed since a timestamp
 */

var TRASH_DAYS = 30;
var SYNC_OVERLAP_MS = 10000; // re-send a few seconds of changes to cover in-flight writes

function assertUserTable_(table) {
  if (!TABLES[table] || !TABLES[table].user) throw apiError_('BAD_TABLE', 'Unknown list: ' + table);
}

/** Members rules: only the owner adds/removes people; others may edit their own profile. */
function checkMemberWrite_(table, op, ctx, id, changes) {
  if (table !== 'Members') return;
  if (ctx.member.is_owner) {
    if (op === 'delete' && id === ctx.member.id) throw apiError_('FORBIDDEN', 'You can\'t remove yourself.');
    if (op === 'update' && id === ctx.member.id && changes &&
        (changes.is_owner === false || changes.active === false)) {
      throw apiError_('FORBIDDEN', 'You can\'t remove your own owner access.');
    }
    return;
  }
  if (op !== 'update' || id !== ctx.member.id) throw apiError_('FORBIDDEN', 'Only the owner can do that.');
  var allowed = { display_name: 1, colour: 1, emoji: 1 };
  Object.keys(changes || {}).forEach(function (k) {
    if (!allowed[k]) throw apiError_('FORBIDDEN', 'You can only change your own name, colour and emoji.');
  });
}

function dataCreate_(p, ctx) {
  assertUserTable_(p.table);
  checkMemberWrite_(p.table, 'create', ctx);
  var rec = cleanRecord_(p.table, p.record);
  return withLock_(function () { return insert_(p.table, rec, ctx.member.id, p.id); });
}

function dataUpdate_(p, ctx) {
  assertUserTable_(p.table);
  var changes = cleanRecord_(p.table, p.changes);
  checkMemberWrite_(p.table, 'update', ctx, p.id, changes);
  return withLock_(function () {
    return update_(p.table, String(p.id || ''), changes, p.version, ctx.member.id, !!p.force);
  });
}

function dataDelete_(p, ctx) {
  assertUserTable_(p.table);
  checkMemberWrite_(p.table, 'delete', ctx, p.id);
  return withLock_(function () { return softDelete_(p.table, String(p.id || ''), ctx.member.id); });
}

function dataRestore_(p, ctx) {
  assertUserTable_(p.table);
  checkMemberWrite_(p.table, 'delete', ctx, p.id);
  return withLock_(function () { return restore_(p.table, String(p.id || ''), ctx.member.id); });
}

function itemLabel_(r) {
  return r.title || r.name || r.key || r.display_name || '(untitled)';
}

function dataTrash_(p, ctx) {
  var cutoff = Date.now() - TRASH_DAYS * 86400000;
  var out = [];
  userTableNames_().forEach(function (t) {
    if (t === 'Members' || t === 'Settings') return;
    readAll_(t, { includeDeleted: true }).forEach(function (r) {
      if (r.deleted_at && Date.parse(r.deleted_at) > cutoff) {
        out.push({ table: t, id: r.id, label: itemLabel_(r), deleted_at: r.deleted_at, deleted_by: r.updated_by });
      }
    });
  });
  return out.sort(function (a, b) { return a.deleted_at < b.deleted_at ? 1 : -1; });
}

/** Household-wide setting, created or updated by key. */
function settingsSet_(p, ctx) {
  var key = String(p.key || '').trim();
  if (!/^[a-z0-9_.-]{1,64}$/i.test(key)) throw apiError_('INVALID', 'Bad setting key.');
  var value = cleanValue_('Settings', 'value', 'json', p.value);
  return withLock_(function () {
    var existing = readAll_('Settings').filter(function (s) { return s.key === key && !s.member_id; })[0];
    if (existing) return update_('Settings', existing.id, { value: value }, null, ctx.member.id, true);
    return insert_('Settings', { key: key, value: value, member_id: null }, ctx.member.id);
  });
}

// ---------------------------------------------------------------------------
// Sync
// ---------------------------------------------------------------------------

function syncBootstrap_(p, ctx) {
  var serverTime = nowIso_();
  var tables = {};
  userTableNames_().forEach(function (t) { tables[t] = readAll_(t); });
  return {
    serverTime: serverTime,
    me: publicMember_(ctx.member),
    sessionId: ctx.session.id,
    schemaVersion: SCHEMA_VERSION,
    tables: tables
  };
}

function syncChanges_(p, ctx) {
  var serverTime = nowIso_();
  var since = Date.parse(p.since || '');
  if (isNaN(since)) throw apiError_('INVALID', 'since must be a timestamp');
  // After a restore, devices must reload everything rather than pick up changes.
  var resetAt = props_().getProperty('RESET_AT');
  if (resetAt && since < Date.parse(resetAt)) return { serverTime: serverTime, reset: true, changed: false, tables: {} };
  var stamp = props_().getProperty('CHANGE_STAMP');
  // Cheap path: nothing has been written since the client last looked.
  if (stamp && Date.parse(stamp) < since - SYNC_OVERLAP_MS) {
    return { serverTime: serverTime, changed: false, tables: {} };
  }
  var from = since - SYNC_OVERLAP_MS;
  var tables = {};
  var any = false;
  userTableNames_().forEach(function (t) {
    var rows = readAll_(t, { includeDeleted: true }).filter(function (r) { return Date.parse(r.updated_at) > from; });
    if (rows.length) { tables[t] = rows; any = true; }
  });
  return { serverTime: serverTime, changed: any, tables: tables };
}
