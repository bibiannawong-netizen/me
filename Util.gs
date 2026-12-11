/**
 * ME — Util.gs
 * Small helpers shared by every other file.
 */

var TZ = 'Europe/London';

function nowIso_() { return new Date().toISOString(); }

function uuid_() { return Utilities.getUuid(); }

/** A long random token (two UUIDs, ~244 random bits), URL-safe. */
function randomToken_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
}

/** n random digits taken from a fresh UUID's random hex. */
function randomDigits_(n) {
  var out = '';
  while (out.length < n) {
    var hex = Utilities.getUuid().replace(/-/g, '');
    for (var i = 0; i < hex.length && out.length < n; i += 2) {
      var byte = parseInt(hex.substr(i, 2), 16);
      if (byte < 250) out += String(byte % 10); // reject 250-255 to avoid bias
    }
  }
  return out;
}

/** SHA-256 hex of value + the project's secret pepper. */
function hash_(value) {
  var pepper = PropertiesService.getScriptProperties().getProperty('PEPPER') || '';
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, pepper + '|' + value,
    Utilities.Charset.UTF_8);
  return bytes.map(function (b) { var v = (b < 0 ? b + 256 : b).toString(16); return v.length === 1 ? '0' + v : v; }).join('');
}

function apiError_(code, message, extra) {
  var e = new Error(message);
  e.apiCode = code;
  if (extra) e.extra = extra;
  return e;
}

function props_() { return PropertiesService.getScriptProperties(); }

function normEmail_(email) { return String(email || '').trim().toLowerCase(); }

function isEmail_(email) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email); }

/** Escape text for use inside HTML emails. */
function escHtml_(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Run fn while holding the script-wide write lock. */
function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw apiError_('BUSY', 'The app is busy saving. Please try again.');
  try { return fn(); } finally { lock.releaseLock(); }
}

/** Simple counter-based rate limit using CacheService. Throws when exceeded. */
function rateLimit_(key, max, windowSeconds) {
  var cache = CacheService.getScriptCache();
  var k = 'rl:' + key;
  var n = Number(cache.get(k) || 0) + 1;
  cache.put(k, String(n), windowSeconds);
  if (n > max) throw apiError_('RATE_LIMIT', 'Too many attempts. Please wait a few minutes and try again.');
}

/** Marks that data changed, so cheap sync polls know to look. */
function touchChangeStamp_() {
  props_().setProperty('CHANGE_STAMP', nowIso_());
}
