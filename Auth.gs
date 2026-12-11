/**
 * ME — Auth.gs
 * Sign-in with an emailed one-time code, and device sessions.
 *
 *  1. auth.requestCode {email}         -> emails a 6-digit code if the email belongs
 *                                         to an active member. Same reply either way.
 *  2. auth.verifyCode {email, code}    -> returns a session token for this device.
 *  3. Every other request carries the token; requireSession_() checks it.
 *
 * Only hashes of codes and tokens are stored. Sessions are renewed when used
 * and expire after SESSION_DAYS without use.
 */

var CODE_MINUTES = 10;
var CODE_MAX_ATTEMPTS = 5;
var SESSION_DAYS = 180;
var SESSION_TOUCH_MINUTES = 60;   // how often last_seen_at is refreshed
var SESSION_CACHE_SECONDS = 600;

function memberByEmail_(email) {
  var e = normEmail_(email);
  var all = readAll_('Members');
  for (var i = 0; i < all.length; i++) {
    if (normEmail_(all[i].email) === e && all[i].active !== false) return all[i];
  }
  return null;
}

function publicMember_(m) {
  return { id: m.id, email: m.email, display_name: m.display_name, colour: m.colour,
    emoji: m.emoji, is_owner: !!m.is_owner, version: m.version };
}

// ---------------------------------------------------------------------------
// Step 1: request a code
// ---------------------------------------------------------------------------

function authRequestCode_(p) {
  var email = normEmail_(p.email);
  if (!isEmail_(email)) throw apiError_('INVALID', 'Please enter a valid email address.');
  rateLimit_('code-global', 20, 3600);     // protects the 100 emails/day Gmail allowance
  rateLimit_('code:' + email, 5, 3600);

  var member = memberByEmail_(email);
  if (member) {
    var code = randomDigits_(6);
    withLock_(function () {
      // Retire any earlier unused codes for this email.
      readAll_('LoginCodes').forEach(function (c) {
        if (normEmail_(c.email) === email && !c.used_at) {
          setSystemFields_('LoginCodes', c.id, { used_at: nowIso_() }, '');
        }
      });
      insert_('LoginCodes', {
        email: email,
        code_hash: hash_('code|' + email + '|' + code),
        expires_at: new Date(Date.now() + CODE_MINUTES * 60000).toISOString(),
        attempts: 0
      }, '');
    });
    sendCodeEmail_(email, code, member.display_name);
  }
  // Identical reply whether or not the email is approved.
  return { sent: true, minutes: CODE_MINUTES };
}

function sendCodeEmail_(email, code, name) {
  var subject = 'Your ME sign-in code: ' + code;
  var html =
    '<div style="font-family:Helvetica,Arial,sans-serif;background:#FDFAF5;padding:28px">' +
    '<div style="max-width:420px;margin:0 auto;background:#fff;border-radius:14px;padding:28px;border:1px solid #EDE5D6">' +
    '<div style="font-family:Georgia,serif;font-size:22px;color:#1A1208">ME <span style="color:#B8860B">✦</span></div>' +
    '<p style="color:#4A3F2F;font-size:15px">Hi ' + escHtml_(name || 'there') + ', here is your sign-in code:</p>' +
    '<div style="font-size:34px;letter-spacing:8px;font-weight:bold;color:#2D5A3D;margin:18px 0">' + code + '</div>' +
    '<p style="color:#8A7A66;font-size:13px">It works for ' + CODE_MINUTES + ' minutes. ' +
    'If you didn\'t ask for this, you can ignore this email.</p></div></div>';
  MailApp.sendEmail({ to: email, subject: subject, htmlBody: html, name: 'ME',
    body: 'Your ME sign-in code is ' + code + '. It works for ' + CODE_MINUTES + ' minutes.' });
}

// ---------------------------------------------------------------------------
// Step 2: verify the code, start a session
// ---------------------------------------------------------------------------

function authVerifyCode_(p) {
  var email = normEmail_(p.email);
  var code = String(p.code || '').replace(/\D/g, '');
  if (!isEmail_(email) || code.length !== 6) throw apiError_('INVALID_CODE', 'That code isn\'t right. Check the email and try again.');
  rateLimit_('verify:' + email, 15, 900);

  return withLock_(function () {
    var now = Date.now();
    var active = readAll_('LoginCodes').filter(function (c) {
      return normEmail_(c.email) === email && !c.used_at && Date.parse(c.expires_at) > now;
    });
    var latest = active.sort(function (a, b) { return a.created_at < b.created_at ? 1 : -1; })[0];
    if (!latest) throw apiError_('INVALID_CODE', 'That code has expired. Ask for a new one.');

    var attempts = Number(latest.attempts || 0) + 1;
    if (latest.code_hash !== hash_('code|' + email + '|' + code)) {
      var patch = { attempts: attempts };
      if (attempts >= CODE_MAX_ATTEMPTS) patch.used_at = nowIso_();
      setSystemFields_('LoginCodes', latest.id, patch, '');
      throw apiError_('INVALID_CODE', attempts >= CODE_MAX_ATTEMPTS
        ? 'Too many wrong tries. Ask for a new code.'
        : 'That code isn\'t right. Check the email and try again.');
    }
    setSystemFields_('LoginCodes', latest.id, { used_at: nowIso_(), attempts: attempts }, '');

    var member = memberByEmail_(email);
    if (!member) throw apiError_('INVALID_CODE', 'That code isn\'t right.');

    var token = randomToken_();
    var nowIso = nowIso_();
    var session = insert_('Sessions', {
      token_hash: hash_('session|' + token),
      member_id: member.id,
      device_label: String(p.device || 'Unknown device').slice(0, 80),
      last_seen_at: nowIso,
      expires_at: new Date(now + SESSION_DAYS * 86400000).toISOString()
    }, member.id);
    return { token: token, sessionId: session.id, member: publicMember_(member) };
  });
}

// ---------------------------------------------------------------------------
// Checking a session on every request
// ---------------------------------------------------------------------------

/** Returns {session, member} or throws AUTH. */
function requireSession_(token) {
  if (!token || typeof token !== 'string' || token.length < 40) throw apiError_('AUTH', 'Please sign in.');
  var tokenHash = hash_('session|' + token);
  var cache = CacheService.getScriptCache();
  var cacheKey = 'sess:' + tokenHash;
  var cached = cache.get(cacheKey);
  var ctx = cached ? JSON.parse(cached) : null;

  if (!ctx) {
    var sessions = readAll_('Sessions');
    var s = null;
    for (var i = 0; i < sessions.length; i++) if (sessions[i].token_hash === tokenHash) { s = sessions[i]; break; }
    if (!s || s.revoked_at || Date.parse(s.expires_at) < Date.now()) throw apiError_('AUTH', 'Please sign in again.');
    var members = readAll_('Members');
    var m = null;
    for (var j = 0; j < members.length; j++) if (members[j].id === s.member_id) { m = members[j]; break; }
    if (!m || m.active === false) throw apiError_('AUTH', 'Please sign in again.');
    ctx = { session: s, member: m };
    cache.put(cacheKey, JSON.stringify(ctx), SESSION_CACHE_SECONDS);
  } else if (Date.parse(ctx.session.expires_at) < Date.now()) {
    cache.remove(cacheKey);
    throw apiError_('AUTH', 'Please sign in again.');
  }

  // Sliding expiry: refresh at most once an hour to avoid a write per request.
  if (Date.now() - Date.parse(ctx.session.last_seen_at) > SESSION_TOUCH_MINUTES * 60000) {
    withLock_(function () {
      var updated = setSystemFields_('Sessions', ctx.session.id, {
        last_seen_at: nowIso_(),
        expires_at: new Date(Date.now() + SESSION_DAYS * 86400000).toISOString()
      }, ctx.member.id);
      if (updated.revoked_at) throw apiError_('AUTH', 'Please sign in again.');
      ctx.session = updated;
    });
    cache.put(cacheKey, JSON.stringify(ctx), SESSION_CACHE_SECONDS);
  }
  return ctx;
}

// ---------------------------------------------------------------------------
// Devices
// ---------------------------------------------------------------------------

function authSessions_(p, ctx) {
  var now = Date.now();
  return readAll_('Sessions').filter(function (s) {
    return s.member_id === ctx.member.id && !s.revoked_at && Date.parse(s.expires_at) > now;
  }).map(function (s) {
    return { id: s.id, device_label: s.device_label, created_at: s.created_at,
      last_seen_at: s.last_seen_at, current: s.id === ctx.session.id };
  }).sort(function (a, b) { return a.last_seen_at < b.last_seen_at ? 1 : -1; });
}

function revokeSession_(id, ctx) {
  var found = findById_('Sessions', id);
  if (!found || found.record.member_id !== ctx.member.id) throw apiError_('NOT_FOUND', 'Device not found.');
  setSystemFields_('Sessions', id, { revoked_at: nowIso_() }, ctx.member.id);
  CacheService.getScriptCache().remove('sess:' + found.record.token_hash);
}

function authSignOut_(p, ctx) {
  withLock_(function () { revokeSession_(ctx.session.id, ctx); });
  return { signedOut: true };
}

function authRevoke_(p, ctx) {
  withLock_(function () { revokeSession_(String(p.id || ''), ctx); });
  return { revoked: true };
}

/** Signs out every device (optionally keeping this one). */
function authRevokeAll_(p, ctx) {
  var n = 0;
  withLock_(function () {
    authSessions_(p, ctx).forEach(function (s) {
      if (p.keepCurrent && s.current) return;
      revokeSession_(s.id, ctx); n++;
    });
  });
  return { revoked: n };
}
