/**
 * ME — Food.gs
 * Recipes (import from a link, save with ingredients in one step) and bulk
 * delete/restore used by the grocery list.
 *
 *  recipes.import  {url}  -> {title, url, image_url, servings, total_minutes, cuisine, tags, ingredients:[text], method_notes, found}
 *      Reads the recipe details the page publishes for search engines (schema.org
 *      Recipe). Nothing is saved: the app shows it to you to check first.
 *  recipes.save    {id?, version?, recipe:{...}, ingredients:[{id?, name, quantity, unit, note,
 *                   preferred_supermarket_id, optional, original_text}]}
 *      -> {recipe, ingredients, removed}. Creates or updates the recipe and its
 *      ingredients together; ingredients missing from the list are removed.
 *  data.deleteMany  {table, ids} -> {ids}   (soft delete, e.g. "clear bought items")
 *  data.restoreMany {table, ids} -> records (undo)
 */

var PASTE_ONLY_HOSTS = /(^|\.)(instagram\.com|tiktok\.com|youtube\.com|youtu\.be|facebook\.com|fb\.watch|xiaohongshu\.com|xhslink\.com|threads\.net)$/i;
var MAX_INGREDIENTS = 150;
var MAX_BULK = 300;

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

function recipesImport_(p, ctx) {
  var url = String(p.url || '').trim();
  if (!/^https?:\/\/[^\s"'<>]+$/i.test(url) || url.length > 2000) throw apiError_('INVALID', 'Paste the full link, starting with https://');
  var host = (/^https?:\/\/([^\/:?#]+)/i.exec(url) || [])[1] || '';
  if (PASTE_ONLY_HOSTS.test(host)) {
    throw apiError_('PASTE_ONLY', 'ME can\'t read recipes from ' + host.replace(/^www\./, '') + '. Copy the caption or description and use “Paste a recipe” instead.');
  }
  rateLimit_('import:' + ctx.member.id, 30, 3600);
  var res;
  try {
    res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true, validateHttpsCertificates: true,
      headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
        'Accept': 'text/html,application/xhtml+xml', 'Accept-Language': 'en-GB,en;q=0.9,zh-HK;q=0.8' } });
  } catch (e) {
    throw apiError_('IMPORT_FAILED', 'Couldn\'t open that page. Check the link, or paste the recipe instead.');
  }
  var code = res.getResponseCode();
  if (code >= 400) throw apiError_('IMPORT_FAILED', 'That site said no (error ' + code + '). Paste the recipe instead.');
  var html = String(res.getContentText() || '').slice(0, 3000000);
  return extractRecipe_(html, url);
}

/** Finds a schema.org Recipe in a page. Pure function (tested without the network). */
function extractRecipe_(html, url) {
  var recipe = null;
  var re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi, m;
  while (!recipe && (m = re.exec(html))) {
    var data;
    try { data = JSON.parse(m[1].trim()); } catch (e) {
      try { data = JSON.parse(m[1].trim().replace(/[\u0000-\u001f]+/g, ' ')); } catch (e2) { continue; }
    }
    recipe = findRecipeNode_(data, 0);
  }
  var meta = function (prop) {
    var mm = new RegExp('<meta[^>]+(?:property|name)=["\']' + prop + '["\'][^>]*content=("([^"]*)"|\'([^\']*)\')', 'i').exec(html) ||
      new RegExp('<meta[^>]+content=("([^"]*)"|\'([^\']*)\')[^>]*(?:property|name)=["\']' + prop + '["\']', 'i').exec(html);
    return mm ? decodeEntities_(mm[2] != null ? mm[2] : mm[3]) : null;
  };
  var out = { url: url, found: !!recipe, title: null, image_url: null, servings: null, total_minutes: null,
    cuisine: null, tags: [], ingredients: [], method_notes: null };
  if (recipe) {
    out.title = text_(recipe.name);
    out.image_url = imageUrl_(recipe.image);
    out.servings = yieldNumber_(recipe.recipeYield);
    out.total_minutes = isoMinutes_(recipe.totalTime) || ((isoMinutes_(recipe.prepTime) || 0) + (isoMinutes_(recipe.cookTime) || 0)) || null;
    out.cuisine = listText_(recipe.recipeCuisine)[0] || null;
    out.tags = listText_(recipe.recipeCategory).concat(listText_(recipe.keywords)).slice(0, 12);
    out.ingredients = listText_(recipe.recipeIngredient || recipe.ingredients).slice(0, MAX_INGREDIENTS);
    out.method_notes = instructionsText_(recipe.recipeInstructions);
  }
  if (!out.title) out.title = meta('og:title') || ((/<title[^>]*>([^<]*)<\/title>/i.exec(html) || [])[1] ? decodeEntities_(/<title[^>]*>([^<]*)<\/title>/i.exec(html)[1]).trim() : null);
  if (!out.image_url) out.image_url = meta('og:image');
  if (out.image_url && !/^https:\/\//.test(out.image_url)) out.image_url = null;
  if (out.title) out.title = out.title.slice(0, 200);
  return out;
}

function findRecipeNode_(node, depth) {
  if (!node || depth > 6) return null;
  if (Array.isArray(node)) {
    for (var i = 0; i < node.length; i++) { var r = findRecipeNode_(node[i], depth + 1); if (r) return r; }
    return null;
  }
  if (typeof node !== 'object') return null;
  var t = node['@type'];
  var types = Array.isArray(t) ? t : [t];
  if (types.indexOf('Recipe') !== -1) return node;
  return findRecipeNode_(node['@graph'], depth + 1) || findRecipeNode_(node.mainEntity, depth + 1) ||
    findRecipeNode_(node.mainEntityOfPage, depth + 1);
}

function decodeEntities_(s) {
  return String(s == null ? '' : s)
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(Number(n)); })
    .replace(/&#x([0-9a-f]+);/gi, function (_, n) { return String.fromCharCode(parseInt(n, 16)); })
    .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, '\'').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&frac12;/g, '½').replace(/&frac14;/g, '¼').replace(/&frac34;/g, '¾').replace(/&deg;/g, '°')
    .replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
}

function text_(v) {
  if (v == null) return null;
  if (typeof v === 'string' || typeof v === 'number') return decodeEntities_(v) || null;
  if (Array.isArray(v)) return text_(v[0]);
  if (typeof v === 'object') return text_(v.text || v.name || v['@value']);
  return null;
}

function listText_(v) {
  if (v == null) return [];
  if (typeof v === 'string') return v.indexOf(',') !== -1 && v.length < 400 && !/\d\s*,\s*\d/.test(v)
    ? v.split(',').map(function (s) { return decodeEntities_(s); }).filter(String) : [decodeEntities_(v)].filter(String);
  if (Array.isArray(v)) return v.map(text_).filter(function (x) { return x; });
  var t = text_(v); return t ? [t] : [];
}

function imageUrl_(v) {
  if (!v) return null;
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return imageUrl_(v[v.length > 1 ? v.length - 1 : 0]) || imageUrl_(v[0]);
  return v.url || v.contentUrl || null;
}

function yieldNumber_(v) {
  if (Array.isArray(v)) { for (var i = 0; i < v.length; i++) { var n = yieldNumber_(v[i]); if (n) return n; } return null; }
  if (typeof v === 'number') return v > 0 && v < 1000 ? v : null;
  var m = /(\d+(?:\.\d+)?)/.exec(String(v || ''));
  return m ? Number(m[1]) : null;
}

/** "PT1H30M" -> 90 */
function isoMinutes_(v) {
  var m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/i.exec(String(v || '').trim());
  if (!m || (!m[1] && !m[2] && !m[3])) return null;
  var mins = Number(m[1] || 0) * 1440 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
  return mins > 0 && mins < 100000 ? mins : null;
}

function instructionsText_(v) {
  var steps = [];
  var walk = function (n, depth) {
    if (!n || depth > 5) return;
    if (typeof n === 'string') { decodeEntities_(n).split(/\s*\n+\s*/).forEach(function (s) { if (s) steps.push(s); }); return; }
    if (Array.isArray(n)) { n.forEach(function (x) { walk(x, depth + 1); }); return; }
    if (n['@type'] === 'HowToSection' || n.itemListElement) {
      if (n.name) steps.push('— ' + decodeEntities_(n.name) + ' —');
      walk(n.itemListElement, depth + 1); return;
    }
    if (n.text || n.name) steps.push(decodeEntities_(n.text || n.name));
  };
  walk(v, 0);
  if (!steps.length) return null;
  var k = 0;
  return steps.map(function (s) { return /^— .* —$/.test(s) ? s : (++k) + '. ' + s.replace(/^\d+[.)]\s*/, ''); }).join('\n').slice(0, MAX_TEXT);
}

// ---------------------------------------------------------------------------
// Save a recipe and its ingredients together
// ---------------------------------------------------------------------------

function recipesSave_(p, ctx) {
  var recipe = cleanRecord_('Recipes', p.recipe || {});
  if (p.id ? ('title' in recipe && !String(recipe.title || '').trim()) : !String(recipe.title || '').trim()) {
    throw apiError_('INVALID', 'Give the recipe a name.');
  }
  var list = Array.isArray(p.ingredients) ? p.ingredients : [];
  if (list.length > MAX_INGREDIENTS) throw apiError_('INVALID', 'That\'s a lot of ingredients. Keep it under ' + MAX_INGREDIENTS + '.');
  var ings = list.map(function (it, i) {
    var r = cleanRecord_('RecipeIngredients', it || {});
    if (!String(r.name || '').trim()) throw apiError_('INVALID', 'Ingredient ' + (i + 1) + ' needs a name.');
    delete r.recipe_id;
    r.sort_order = i;
    return { id: it && it.id ? String(it.id) : null, rec: r };
  });

  return withLock_(function () {
    var saved;
    if (p.id) saved = update_('Recipes', String(p.id), recipe, p.version, ctx.member.id, !!p.force);
    else saved = insert_('Recipes', recipe, ctx.member.id, p.clientId);
    var existing = readAll_('RecipeIngredients').filter(function (r) { return r.recipe_id === saved.id; });
    var byId = {};
    existing.forEach(function (r) { byId[r.id] = r; });
    var out = [], keep = {};
    ings.forEach(function (it) {
      if (it.id && byId[it.id]) {
        var cur = byId[it.id], changed = false;
        Object.keys(it.rec).forEach(function (k) { if (JSON.stringify(cur[k]) !== JSON.stringify(it.rec[k])) changed = true; });
        out.push(changed ? update_('RecipeIngredients', it.id, it.rec, null, ctx.member.id, true) : cur);
        keep[it.id] = 1;
      } else {
        it.rec.recipe_id = saved.id;
        out.push(insert_('RecipeIngredients', it.rec, ctx.member.id));
      }
    });
    var removed = [];
    existing.forEach(function (r) { if (!keep[r.id]) { softDelete_('RecipeIngredients', r.id, ctx.member.id); removed.push(r.id); } });
    return { recipe: saved, ingredients: out, removed: removed };
  });
}

// ---------------------------------------------------------------------------
// Bulk delete / restore
// ---------------------------------------------------------------------------

function bulkIds_(p) {
  assertUserTable_(p.table);
  if (p.table === 'Members' || p.table === 'Settings') throw apiError_('FORBIDDEN', 'Not for this list.');
  var ids = Array.isArray(p.ids) ? p.ids.map(String) : [];
  if (!ids.length || ids.length > MAX_BULK) throw apiError_('INVALID', 'Choose between 1 and ' + MAX_BULK + ' items.');
  return ids;
}

function dataDeleteMany_(p, ctx) {
  var ids = bulkIds_(p);
  return withLock_(function () {
    var done = [];
    ids.forEach(function (id) {
      var f = findById_(p.table, id);
      if (f && !f.record.deleted_at) { softDelete_(p.table, id, ctx.member.id); done.push(id); }
    });
    return { ids: done };
  });
}

function dataRestoreMany_(p, ctx) {
  var ids = bulkIds_(p);
  return withLock_(function () {
    var out = [];
    ids.forEach(function (id) { if (findById_(p.table, id)) out.push(restore_(p.table, id, ctx.member.id)); });
    return out;
  });
}
