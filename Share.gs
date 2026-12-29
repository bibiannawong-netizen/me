/**
 * ME — Share.gs
 * "Share to ME": an iPhone Shortcut in the Share list sends a link or some text
 * here, and it waits in the app (Food → Recipes) to be checked and saved.
 *
 *  The Shortcut POSTs {"key": "...", "input": "<link or text>"} and gets one
 *  plain sentence back to show as a notification. A key can ONLY add to this
 *  inbox: it can't read or change anything, and can be switched off per phone.
 *
 *  share.keys    {}        -> phones that can share: [{id, label, created_at, last_used_at}]
 *  share.newKey  {label}   -> {id, label, key}   (the key is shown once; only its hash is kept)
 *  share.revoke  {id}      -> {revoked: true}
 */

var MAX_SHARE_KEYS = 10;
var BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
var SOCIAL_HOSTS = /(^|\.)(instagram\.com|tiktok\.com|youtube\.com|youtu\.be|facebook\.com|fb\.watch|fb\.com|xiaohongshu\.com|xhslink\.com|rednote\.com|threads\.net|threads\.com|pinterest\.[a-z.]+|pin\.it)$/i;

// ---------------------------------------------------------------------------
// Keys (one per phone)
// ---------------------------------------------------------------------------

function shareKeys_(p, ctx) {
  requireOwner_(ctx);
  return readAll_('ShareKeys').filter(function (k) { return !k.revoked_at; })
    .map(function (k) { return { id: k.id, label: k.label, created_at: k.created_at, last_used_at: k.last_used_at }; });
}

function shareNewKey_(p, ctx) {
  requireOwner_(ctx);
  var label = String(p.label || '').trim().slice(0, 40);
  if (!label) throw apiError_('INVALID', 'Give this phone a name, e.g. "My iPhone".');
  if (shareKeys_({}, ctx).length >= MAX_SHARE_KEYS) throw apiError_('INVALID', 'That\'s a lot of phones. Remove one first.');
  var key = uuid_().replace(/-/g, '');
  var rec = withLock_(function () {
    return insert_('ShareKeys', { key_hash: hash_('share|' + key), label: label, member_id: ctx.member.id }, ctx.member.id);
  });
  return { id: rec.id, label: label, key: key };
}

function shareRevoke_(p, ctx) {
  requireOwner_(ctx);
  withLock_(function () { setSystemFields_('ShareKeys', String(p.id || ''), { revoked_at: nowIso_() }, ctx.member.id); });
  return { revoked: true };
}

// ---------------------------------------------------------------------------
// Receiving a share. Always answers with one sentence for the notification.
// ---------------------------------------------------------------------------

function handleShare_(req) {
  try {
    ensureMigrated_();
    return shareAdd_(req);
  } catch (e) {
    if (e && e.apiCode) return e.message;
    console.error(e && e.stack ? e.stack : e);
    return 'ME couldn\'t save that just now. Please try again.';
  }
}

/** Shortcuts may send text, a list, or an object: make one string of it. */
function shareText_(v) {
  if (v == null) return '';
  if (Array.isArray(v)) return v.map(shareText_).filter(String).join('\n');
  if (typeof v === 'object') return Object.keys(v).map(function (k) { return shareText_(v[k]); }).filter(String).join('\n');
  return String(v);
}

function shareAdd_(req) {
  var hash = hash_('share|' + String(req.key || '').trim());
  var key = readAll_('ShareKeys').filter(function (k) { return k.key_hash === hash && !k.revoked_at; })[0];
  if (!key) {
    rateLimit_('share-bad', 60, 3600);
    throw apiError_('AUTH', 'ME doesn\'t recognise this phone. Set it up again in ME: More → Share to ME.');
  }
  rateLimit_('share:' + key.id, 60, 3600);
  var text = shareText_(req.input).trim().slice(0, MAX_TEXT);
  if (!text) throw apiError_('INVALID', 'Nothing arrived. Share a link or some text to ME.');

  var url = (/https?:\/\/[^\s"'<>，。！）】]+/i.exec(text) || [])[0] || null;
  if (url) url = url.slice(0, 2000);
  var written = url ? text.replace(url, '').trim() : text;
  if (!looksLikeRecipe_(written)) written = '';        // "Check out this post!" is not a recipe
  if (!url && !written) written = text;

  if (url) {
    var dup = readAll_('SharedRecipes').filter(function (s) { return s.status === 'new' && (s.shared_url === url || s.url === url); })[0];
    if (dup) return '"' + (dup.title || 'That link') + '" is already waiting in ME.';
  }

  var d = { url: null, found: false, title: null, image_url: null, servings: null, total_minutes: null, cuisine: null, tags: [], ingredients: [], method_notes: null, text: null };
  if (url) { try { d = readLink_(url); } catch (e) { d.url = url; if (!e.apiCode) console.error(e); } }
  var words = [d.text || '', written].sort(function (a, b) { return b.length - a.length; })[0];

  var rec = cleanRecord_('SharedRecipes', {
    url: d.url || url, shared_url: url, text: d.found ? null : (words || null), title: d.title,
    image_url: d.image_url, servings: d.servings, total_minutes: d.total_minutes, cuisine: d.cuisine, tags: d.tags,
    ingredients: d.ingredients, method_notes: d.method_notes, shared_by: key.label, status: 'new'
  });
  withLock_(function () {
    insert_('SharedRecipes', rec, key.member_id);
    setSystemFields_('ShareKeys', key.id, { last_used_at: nowIso_() }, key.member_id);
  });
  var name = d.title ? ': ' + d.title.slice(0, 60) : '';
  if (d.found) return 'Saved to ME' + name + ' (' + d.ingredients.length + ' ingredients). Open ME to check it.';
  if (words) return 'Saved to ME' + name + '. Open ME to check what it read.';
  return 'Saved the link to ME' + name + ', but the post didn\'t show its recipe. Copy the caption and paste it in ME.';
}

/** More than a one-line "look at this post" message? */
function looksLikeRecipe_(s) {
  if (!s) return false;
  if (/(ingredients?|method|材料|食材|用料|做法|步驟|步骤)\s*[:：\n】\]]/i.test(s)) return true;
  var amounts = s.match(/\d\s*(?:g|kg|ml|tsp|tbsp|cups?|oz|克|毫升|湯匙|汤匙|茶匙|隻|個|个|勺)(?![a-z])/gi) || [];
  return amounts.length >= 2;
}

// ---------------------------------------------------------------------------
// Reading a link: recipe websites and public posts
// ---------------------------------------------------------------------------

function hostOf_(url) { return ((/^https?:\/\/([^\/:?#]+)/i.exec(url) || [])[1] || '').toLowerCase(); }

function fetchPage_(url) {
  var res;
  try {
    res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true, validateHttpsCertificates: true,
      headers: { 'User-Agent': BROWSER_UA, 'Accept': 'text/html,application/xhtml+xml', 'Accept-Language': 'en-GB,en;q=0.9,zh-HK;q=0.8' } });
  } catch (e) {
    throw apiError_('IMPORT_FAILED', 'Couldn\'t open that page. Check the link, or paste the recipe instead.');
  }
  var code = res.getResponseCode();
  if (code >= 400) throw apiError_('IMPORT_FAILED', 'That site said no (error ' + code + '). Paste the recipe instead.');
  return String(res.getContentText() || '').slice(0, 3000000);
}

/** Follows short links (vm.tiktok.com, xhslink.com, pin.it, instagram.com/share/…) to the real address. */
function resolveUrl_(url) {
  for (var i = 0; i < 5; i++) {
    var next = null;
    try {
      var h = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: false, headers: { 'User-Agent': BROWSER_UA } }).getAllHeaders();
      next = h.Location || h.location;
    } catch (e) { return url; }
    if (Array.isArray(next)) next = next[0];
    if (!next) return url;
    if (next.charAt(0) === '/') next = /^https?:\/\/[^\/]+/i.exec(url)[0] + next;
    if (!/^https?:\/\//i.test(next) || /\/(login|accounts)\b|consent\./i.test(next)) return url;
    url = next;
  }
  return url;
}

/** Everything ME can read from a link. `text` is a post's caption, for the app to sort out. */
function readLink_(url) {
  if (!SOCIAL_HOSTS.test(hostOf_(url))) {
    var page = extractRecipe_(fetchPage_(url), url);
    page.text = null;
    return page;
  }
  if (/^(vm|vt)\.tiktok|xhslink|pin\.it|fb\.watch|\/share\/|tiktok\.com\/t\//i.test(url.replace(/^https?:\/\//i, ''))) url = resolveUrl_(url);
  var host = hostOf_(url);
  var out;
  if (/tiktok\.com$/.test(host)) out = readTikTok_(url);
  else if (/instagram\.com$/.test(host)) out = readInstagram_(url);
  else if (/(youtube\.com|youtu\.be)$/.test(host)) out = readYouTube_(url);
  else out = readPost_(fetchPage_(url), url, host);
  return out;
}

function postResult_(url, title, image, text) {
  text = String(text || '').trim().slice(0, MAX_TEXT - 100) || null;
  // Never let a shortened caption pass for the whole recipe.
  if (text && text.length > 100 && /(\.\.\.|…)$/.test(text)) text = text.replace(/\n[^\n]*$/, '') + '\n\n⚠️ The post was cut off here. Open the link for the rest.';
  return { url: url.split('?')[0].length > 12 && !/youtube\.com\/watch|facebook\.com|fb\.watch|xiaohongshu|rednote/.test(url) ? url.split('?')[0] : url.slice(0, 2000),
    found: false, title: title ? String(title).trim().slice(0, 200) : null,
    image_url: /^https:\/\/[^\s"'<>]+$/.test(image || '') ? image : null,
    servings: null, total_minutes: null, cuisine: null, tags: [], ingredients: [], method_notes: null, text: text };
}

/** The caption is in the public video page. */
function readTikTok_(url) {
  var html = fetchPage_(url.split('?')[0]);
  var text = metaText_(html, 'og:description') || '';
  var id = (/\/(?:video|photo)\/(\d+)/.exec(url) || [])[1];
  var m = id && new RegExp('"id":"' + id + '","desc":("(?:[^"\\\\]|\\\\.)*")').exec(html);   // same words, sometimes with line breaks
  var full = m && jsonString_(m[1]);
  return postResult_(url, null, null, full && full.length >= text.length ? full : text);   // TikTok's picture links expire, so none is kept
}

/** Instagram's public embed page shows the caption of public posts. */
function readInstagram_(url) {
  var m = /\/(p|reels?|tv)\/([\w-]+)/i.exec(url);
  if (!m) return postResult_(url, null, null, null);
  var clean = 'https://www.instagram.com/' + (m[1].toLowerCase() === 'reels' ? 'reel' : m[1].toLowerCase()) + '/' + m[2] + '/';
  var text = null;
  try { text = instagramCaption_(fetchPage_(clean + 'embed/captioned/')); } catch (e) { /* try the page itself */ }
  if (!text) { try { text = instagramCaption_(fetchPage_(clean)); } catch (e2) { /* private or blocked */ } }
  return postResult_(clean, null, null, text);    // picture links expire here too
}

function instagramCaption_(html) {
  var m = /<div class="Caption"[^>]*>([\s\S]*?)(?:<div class="CaptionComments"|<\/div>)/i.exec(html);
  if (m) {
    var t = plainText_(m[1].replace(/<a class="CaptionUsername"[\s\S]*?<\/a>/i, ''));
    if (t) return t;
  }
  m = /edge_media_to_caption\\?":\s*\{\\?"edges\\?":\s*\[\{\\?"node\\?":\s*\{[^{}]*?\\?"text\\?":\s*("(?:[^"\\]|\\.)*"|\\"(?:[^"\\]|\\\\.|\\[^"])*\\")/.exec(html);
  if (m) {
    var raw = m[1];
    if (raw.charAt(0) === '\\') { try { raw = JSON.parse('"' + raw + '"'); } catch (e) { raw = null; } }
    var s = raw && jsonString_(raw);
    if (s) return s;
  }
  var d = metaText_(html, 'og:description') || metaText_(html, 'description');   // 12 likes - name on 1 May: "caption"
  var q = d && /:\s*["“]([\s\S]+?)["”]?\.?\s*$/.exec(d);
  return q ? q[1] : null;
}

/** YouTube often hides descriptions from servers. ME then keeps the title and picture, and asks for the description. */
function readYouTube_(url) {
  var id = (/(?:youtu\.be\/|[?&]v=|\/(?:shorts|embed|live)\/)([\w-]{11})/.exec(url) || [])[1];
  if (!id) return postResult_(url, null, null, null);
  var clean = 'https://www.youtube.com/watch?v=' + id, title = null, text = null;
  try { title = JSON.parse(fetchPage_('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(clean))).title; } catch (e) { /* private or removed */ }
  try {
    var html = fetchPage_(clean + '&hl=en');
    var m = /"shortDescription":("(?:[^"\\]|\\.)*")/.exec(html) || /"attributedDescription(?:BodyText)?":\{"content":("(?:[^"\\]|\\.)*")/.exec(html);
    text = m ? jsonString_(m[1]) : null;
  } catch (e2) { /* keep the title */ }
  return postResult_(clean, title && title.replace(/(\s*#[^\s#]+)+\s*$/, ''), 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg', text);
}

/** Xiaohongshu, Pinterest, Facebook, Threads: whatever the public page shows. */
function readPost_(html, url, host) {
  if (/pinterest\./.test(host)) {
    var r = extractRecipe_(html, url);
    if (r.found) { r.text = null; return r; }
    var link = (/"link":\s*("https?:(?:[^"\\]|\\.)*")/.exec(html) || [])[1];
    link = link && jsonString_(link);
    if (link && !SOCIAL_HOSTS.test(hostOf_(link))) {
      try { var src = extractRecipe_(fetchPage_(link), link); if (src.found) { src.text = null; return src; } } catch (e) { /* use the pin itself */ }
    }
  }
  var text = metaText_(html, 'og:description') || metaText_(html, 'description');
  var title = metaText_(html, 'og:title');
  if (/xiaohongshu|xhslink|rednote/.test(host)) {
    var re = /"desc":("(?:[^"\\]|\\.)*")/g, m;
    while ((m = re.exec(html))) { var s = jsonString_(m[1]); if (s && s.length > String(text || '').length) text = s; }
    if (text) text = text.replace(/\[话题\]#?/g, ' ');
    if (title) title = title.replace(/\s*-\s*(小红书|小紅書|rednote).*$/i, '');
  }
  if (/facebook\.com|fb\./.test(host)) text = facebookText_(html, text);
  // A "log in to continue" page is not a recipe.
  if (/^(log ?in|log into|sign up|facebook|threads|小红书)/i.test(title || '') || /^(log ?in|see posts, photos)/i.test(text || '')) return postResult_(url, null, null, null);
  return postResult_(url, /pinterest|xiaohongshu|rednote/.test(host) ? title : null, metaText_(html, 'og:image'), text);
}

/**
 * Facebook's short description stops after about 200 characters. The whole post is
 * further down the page, next to other people's posts, so only one that starts
 * with the same words is used.
 */
function facebookText_(html, short) {
  var squash = function (s) { return String(s || '').replace(/[\s\u200b]+/g, ''); };
  var start = short ? squash(short.replace(/(\.\.\.|…)\s*$/, '')).slice(0, 60) : null;
  var re = /("color_ranges":\[\],)?"text":("(?:[^"\\]|\\.)*")/g, m, best = short, seen = {};
  while ((m = re.exec(html))) {
    var s = jsonString_(m[2]);
    if (!s) continue;
    if (start) { if (s.length > best.length && squash(s).indexOf(start) === 0) best = s; continue; }
    // Photo pages have no short description, but carry their own post twice.
    if (m[1] && s.length > 60) { if (seen[s]) return s; seen[s] = 1; }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Small text helpers that keep line breaks (captions need them)
// ---------------------------------------------------------------------------

function jsonString_(quoted) { try { return JSON.parse(quoted); } catch (e) { return null; } }

function plainText_(html) {
  var cp = function (n) { try { return String.fromCodePoint(n); } catch (e) { return ''; } };
  return String(html || '').replace(/<br\s*\/?>|<\/p>|<\/li>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&#x([0-9a-f]+);/gi, function (_, n) { return cp(parseInt(n, 16)); })
    .replace(/&#(\d+);/g, function (_, n) { return cp(Number(n)); })
    .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&apos;/g, '\'').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function metaText_(html, prop) {
  var re = /<meta\b[^>]*>/gi, m;
  var want = new RegExp('(?:property|name|itemprop)=["\']' + prop + '["\']', 'i');
  while ((m = re.exec(html))) {
    if (!want.test(m[0])) continue;
    var c = /content=(?:"([^"]*)"|'([^']*)')/i.exec(m[0]);
    if (c) return plainText_(c[1] != null ? c[1] : c[2]) || null;
  }
  return null;
}
