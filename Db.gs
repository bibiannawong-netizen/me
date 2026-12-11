/**
 * ME — Db.gs
 * The data layer: turns Google Sheets tabs into tables of records.
 *
 * Text, dates, times and JSON are written with a leading apostrophe so Sheets
 * keeps them as plain text (it never "helpfully" turns 2026-12-11 into a date).
 * Values are converted to and from their column type here, in one place.
 */

var _ss = null;
var _sheetCache = {};

function ss_() {
  if (_ss) return _ss;
  var id = props_().getProperty('SHEET_ID');
  if (!id) throw apiError_('NOT_SET_UP', 'The app has not been set up yet. Run setup() in Apps Script.');
  _ss = SpreadsheetApp.openById(id);
  return _ss;
}

function sheet_(table) {
  if (_sheetCache[table]) return _sheetCache[table];
  var sh = ss_().getSheetByName(table);
  if (!sh) throw apiError_('NOT_SET_UP', 'Missing tab "' + table + '". Run setup() in Apps Script.');
  _sheetCache[table] = sh;
  return sh;
}

// ---------------------------------------------------------------------------
// Converting values between JavaScript and the sheet
// ---------------------------------------------------------------------------

var MAX_TEXT = 20000;     // a Sheets cell holds 50,000 characters; keep well under
var MAX_JSON = 40000;

/** Cell -> JS value. */
function fromCell_(v, type) {
  if (v === '' || v === null || v === undefined) return null;
  if (v instanceof Date) {
    if (type === 'date') return Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
    if (type === 'time') return Utilities.formatDate(v, TZ, 'HH:mm');
    if (type === 'ts') return v.toISOString();
    return String(v);
  }
  switch (type) {
    case 'bool': return v === true || String(v).toUpperCase() === 'TRUE';
    case 'int': case 'num': var n = Number(v); return isFinite(n) ? n : null;
    case 'json': try { return JSON.parse(v); } catch (e) { return null; }
    default: return String(v);
  }
}

/** JS value -> cell text. */
function toCell_(v, type) {
  if (v === null || v === undefined || v === '') return '';
  var s;
  switch (type) {
    case 'bool': return v ? 'TRUE' : 'FALSE';
    case 'int': case 'num': return String(v);
    case 'json': s = JSON.stringify(v); break;
    default: s = String(v);
  }
  // A leading apostrophe makes Sheets keep the value exactly as text, so it never
  // turns "1/2" into a date, "18:30" into a time, "007" into 7, or "=..." into a formula.
  // Sheets hides the apostrophe and returns the plain text when read back.
  return "'" + s;
}

/** Validates and converts one incoming field value. Throws on bad input. */
function cleanValue_(table, col, type, v) {
  if (v === null || v === undefined || v === '') return null;
  var bad = function (why) { return apiError_('INVALID', col + ': ' + why, { table: table, field: col }); };
  switch (type) {
    case 'str':
      if (typeof v !== 'string') v = String(v);
      if (v.length > MAX_TEXT) throw bad('too long');
      return v;
    case 'bool':
      if (typeof v !== 'boolean') throw bad('must be true or false');
      return v;
    case 'int':
      if (typeof v !== 'number' || !isFinite(v) || Math.floor(v) !== v) throw bad('must be a whole number');
      return v;
    case 'num':
      if (typeof v !== 'number' || !isFinite(v)) throw bad('must be a number');
      return v;
    case 'json':
      var j = JSON.stringify(v);
      if (j.length > MAX_JSON) throw bad('too large');
      return v;
    case 'date':
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v + 'T12:00:00Z'))) throw bad('must be YYYY-MM-DD');
      return v;
    case 'time':
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw bad('must be HH:mm');
      return v;
    case 'ts':
      if (typeof v !== 'string' || isNaN(Date.parse(v))) throw bad('must be a timestamp');
      return new Date(v).toISOString();
  }
  throw bad('unknown type');
}

var PROTECTED_FIELDS = { id: 1, created_at: 1, created_by: 1, updated_at: 1, updated_by: 1, version: 1, deleted_at: 1 };

/** Keeps only known, writable fields and validates each. */
function cleanRecord_(table, input) {
  var types = columnTypes_(table);
  var out = {};
  Object.keys(input || {}).forEach(function (k) {
    if (PROTECTED_FIELDS[k] || !types[k]) return; // ignore unknown / system fields
    out[k] = cleanValue_(table, k, types[k], input[k]);
  });
  if (out.recurrence) validateRecurrence_(out.recurrence);
  if (table === 'Reminders') validateReminder_(out);
  return out;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** Header row of a tab -> column names. */
function headers_(sh) {
  var lastCol = sh.getLastColumn();
  if (lastCol === 0) return [];
  return sh.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
}

function rowToObj_(table, headers, row) {
  var types = columnTypes_(table);
  var o = {};
  for (var i = 0; i < headers.length; i++) {
    var h = headers[i];
    if (!types[h]) continue; // stray column someone added by hand: ignore
    o[h] = fromCell_(row[i], types[h]);
  }
  return o;
}

/** All records in a table. opts.includeDeleted to include soft-deleted rows. */
function readAll_(table, opts) {
  opts = opts || {};
  var sh = sheet_(table);
  var lastRow = sh.getLastRow();
  if (lastRow < 2) return [];
  var values = sh.getRange(1, 1, lastRow, sh.getLastColumn()).getValues();
  var headers = values[0].map(String);
  var out = [];
  for (var r = 1; r < values.length; r++) {
    if (values[r][0] === '' || values[r][0] === null) continue; // blank row
    var o = rowToObj_(table, headers, values[r]);
    if (!opts.includeDeleted && o.deleted_at) continue;
    out.push(o);
  }
  return out;
}

/** Finds a record by id. Returns {row, record, headers} or null. */
function findById_(table, id) {
  var sh = sheet_(table);
  var lastRow = sh.getLastRow();
  if (lastRow < 2 || !id) return null;
  var ids = sh.getRange(2, 1, lastRow - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(id)) {
      var headers = headers_(sh);
      var row = sh.getRange(i + 2, 1, 1, headers.length).getValues()[0];
      return { row: i + 2, record: rowToObj_(table, headers, row), headers: headers };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Writing (callers hold the lock)
// ---------------------------------------------------------------------------

function objToRow_(table, headers, o) {
  var types = columnTypes_(table);
  return headers.map(function (h) { return types[h] ? toCell_(o[h], types[h]) : ''; });
}

var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Inserts a record. data is already cleaned. A client may supply a UUID id. */
function insert_(table, data, memberId, clientId) {
  var id = uuid_();
  if (clientId) {
    if (!UUID_RE.test(clientId)) throw apiError_('INVALID', 'id must be a UUID');
    var existing = findById_(table, clientId);
    if (existing) return existing.record; // repeated create (e.g. a retried request): no duplicate
    id = clientId.toLowerCase();
  }
  var now = nowIso_();
  var rec = {};
  Object.keys(data).forEach(function (k) { rec[k] = data[k]; });
  rec.id = id; rec.created_at = now; rec.created_by = memberId || '';
  rec.updated_at = now; rec.updated_by = memberId || ''; rec.version = 1; rec.deleted_at = null;
  var sh = sheet_(table);
  var headers = headers_(sh);
  sh.appendRow(objToRow_(table, headers, rec));
  if (TABLES[table].user) touchChangeStamp_();
  tableColumns_(table).forEach(function (c) { if (!(c[0] in rec)) rec[c[0]] = null; });
  return rec;
}

/**
 * Updates fields of a record.
 * expectedVersion: the version the client last saw. If someone saved since,
 * throws CONFLICT carrying the current record, unless force is true.
 */
function update_(table, id, changes, expectedVersion, memberId, force) {
  var found = findById_(table, id);
  if (!found) throw apiError_('NOT_FOUND', 'That item no longer exists.');
  var cur = found.record;
  if (!force && expectedVersion !== undefined && expectedVersion !== null &&
      Number(expectedVersion) !== Number(cur.version)) {
    throw apiError_('CONFLICT', 'This was changed on another device. Review the latest version.', { current: cur });
  }
  var next = {};
  Object.keys(cur).forEach(function (k) { next[k] = cur[k]; });
  Object.keys(changes).forEach(function (k) { next[k] = changes[k]; });
  next.updated_at = nowIso_();
  next.updated_by = memberId || '';
  next.version = Number(cur.version || 0) + 1;
  writeRow_(table, found, next);
  return next;
}

/** Sets system fields (deleted_at) directly, bumping the version. */
function setSystemFields_(table, id, fields, memberId) {
  var found = findById_(table, id);
  if (!found) throw apiError_('NOT_FOUND', 'That item no longer exists.');
  var next = {};
  Object.keys(found.record).forEach(function (k) { next[k] = found.record[k]; });
  Object.keys(fields).forEach(function (k) { next[k] = fields[k]; });
  next.updated_at = nowIso_();
  next.updated_by = memberId || '';
  next.version = Number(found.record.version || 0) + 1;
  writeRow_(table, found, next);
  return next;
}

function writeRow_(table, found, rec) {
  var sh = sheet_(table);
  sh.getRange(found.row, 1, 1, found.headers.length).setValues([objToRow_(table, found.headers, rec)]);
  if (TABLES[table].user) touchChangeStamp_();
}

function softDelete_(table, id, memberId) {
  return setSystemFields_(table, id, { deleted_at: nowIso_() }, memberId);
}

function restore_(table, id, memberId) {
  return setSystemFields_(table, id, { deleted_at: null }, memberId);
}

/** Permanently removes rows matching predicate(record). Returns count. */
function hardDeleteWhere_(table, predicate) {
  var sh = sheet_(table);
  var lastRow = sh.getLastRow();
  if (lastRow < 2) return 0;
  var values = sh.getRange(1, 1, lastRow, sh.getLastColumn()).getValues();
  var headers = values[0].map(String);
  var n = 0;
  for (var r = values.length - 1; r >= 1; r--) { // bottom-up so row numbers stay valid
    if (values[r][0] === '') continue;
    if (predicate(rowToObj_(table, headers, values[r]))) { sh.deleteRow(r + 1); n++; }
  }
  if (n && TABLES[table].user) touchChangeStamp_();
  return n;
}
