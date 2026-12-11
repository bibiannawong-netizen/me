// ME — reading ingredient lines in English and Chinese, and pulling the
// ingredients and method out of a pasted recipe (e.g. an Instagram caption).
// No imports, so the same code can be tested on its own.

const FRACTIONS = { '½': 0.5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 0.25, '¾': 0.75, '⅕': 0.2, '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875 };
const CN_NUM = { '半': 0.5, '一': 1, '兩': 2, '两': 2, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10 };

// unit spelling -> stored unit
const UNITS = [
  [/^(?:g|gr|grams?|gramme?s?)$/i, 'g'], [/^(?:kg|kilos?|kilograms?)$/i, 'kg'],
  [/^(?:ml|millilit(?:re|er)s?)$/i, 'ml'], [/^(?:l|lit(?:re|er)s?)$/i, 'l'],
  [/^(?:tsps?|teaspoons?|t)$/, 'tsp'], [/^(?:tbsps?|tablespoons?|tbs|tbl|T)$/, 'tbsp'],
  [/^cups?$/i, 'cup'], [/^(?:oz|ounces?)$/i, 'oz'], [/^(?:lbs?|pounds?)$/i, 'lb'],
  [/^pinch(?:es)?$/i, 'pinch'], [/^dash(?:es)?$/i, 'dash'], [/^cloves?$/i, 'clove'],
  [/^(?:cans?|tins?)$/i, 'can'], [/^(?:packs?|packets?|pkts?|packages?)$/i, 'pack'],
  [/^slices?$/i, 'slice'], [/^bunch(?:es)?$/i, 'bunch'], [/^handfuls?$/i, 'handful'],
  [/^(?:pieces?|pcs?)$/i, 'piece'], [/^sticks?$/i, 'stick'], [/^sprigs?$/i, 'sprig'],
  [/^bags?$/i, 'bag'], [/^bottles?$/i, 'bottle'], [/^jars?$/i, 'jar'], [/^heads?$/i, 'head'], [/^stalks?$/i, 'stalk']
];
const CN_UNITS = {
  '克': 'g', '公克': 'g', '公斤': 'kg', '千克': 'kg', '毫升': 'ml', '升': 'l', '斤': '斤', '兩': '兩',
  '湯匙': 'tbsp', '汤匙': 'tbsp', '大匙': 'tbsp', '茶匙': 'tsp', '小匙': 'tsp', '杯': 'cup',
  '隻': '隻', '只': '只', '個': '個', '个': '个', '件': '件', '片': '片', '條': '條', '条': '条', '粒': '粒',
  '瓣': 'clove', '塊': '塊', '块': '块', '根': '根', '棵': '棵', '包': 'pack', '罐': 'can', '支': '支', '把': '把', '碗': '碗', '顆': '顆', '颗': '颗'
};
const CN_UNIT_RE = Object.keys(CN_UNITS).sort((a, b) => b.length - a.length).join('|');
const TO_TASTE = /^(少許|少许|適量|适量|少量|一點|一点|按口味|to taste|as needed|optional)$/i;

function num(s) {
  if (s == null) return null;
  s = String(s).trim();
  if (FRACTIONS[s] != null) return FRACTIONS[s];
  let m = /^(\d+)\s*([½⅓⅔¼¾⅕⅛⅜⅝⅞])$/.exec(s);
  if (m) return Number(m[1]) + FRACTIONS[m[2]];
  m = /^(\d+)\s+(\d+)\/(\d+)$/.exec(s);
  if (m) return Number(m[1]) + Number(m[2]) / Number(m[3]);
  m = /^(\d+)\/(\d+)$/.exec(s);
  if (m) return Number(m[1]) / Number(m[2]);
  if (/^\d+(?:[.,]\d+)?$/.test(s)) return Number(s.replace(',', '.'));
  if (/^[半一兩两二三四五六七八九十]+$/.test(s)) {
    if (s.length === 1) return CN_NUM[s];
    if (s.startsWith('十')) return 10 + (CN_NUM[s[1]] || 0);
    if (s[1] === '十') return CN_NUM[s[0]] * 10 + (CN_NUM[s[2]] || 0);
  }
  return null;
}
const round = (n) => Math.round(n * 1000) / 1000;

function unitOf(word) {
  if (!word) return null;
  const w = word.replace(/\.$/, '');
  for (const [re, u] of UNITS) if (re.test(w)) return u;
  return null;
}

const QTY = '(\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d+\\s*[½⅓⅔¼¾⅕⅛⅜⅝⅞]|[½⅓⅔¼¾⅕⅛⅜⅝⅞]|\\d+(?:[.,]\\d+)?)';

/** Splits "name, note" or "name (note)". */
function splitNote(s) {
  s = s.trim().replace(/\s+/g, ' ');
  let note = null;
  const paren = /^(.*?)\s*[（(]([^)）]*)[)）]\s*(.*)$/.exec(s);
  if (paren && (paren[1] || paren[3])) { s = (paren[1] + ' ' + paren[3]).trim(); note = paren[2].trim(); }
  const comma = /^(.*?)\s*[,，;；]\s*(.+)$/.exec(s);
  if (comma && comma[1]) { s = comma[1]; note = [comma[2], note].filter(Boolean).join('; '); }
  return { name: s.replace(/^of\s+/i, '').trim(), note: note || null };
}

/** One ingredient line -> {name, quantity, unit, note, original_text}. */
export function parseIngredientLine(line) {
  const original = String(line || '').trim();
  let s = original.replace(/^[\s\-–—•·*▪︎◦●○✔︎✅☑️🔸🔹▫️]+/u, '').replace(/^\d+[.)、]\s+/, '').trim();
  const out = { name: s, quantity: null, unit: null, note: null, original_text: original };
  if (!s) return out;

  // Chinese, quantity first: "2隻雞蛋", "半個洋蔥"
  let m = new RegExp(`^(\\d+(?:\\.\\d+)?|[半一兩两二三四五六七八九十]+)\\s*(${CN_UNIT_RE})\\s*(.+)$`).exec(s);
  if (m && num(m[1]) != null) {
    const { name, note } = splitNote(m[3]);
    return { ...out, name, quantity: round(num(m[1])), unit: CN_UNITS[m[2]], note };
  }
  // "200g chicken", "1 1/2 cups flour", "2-3 cloves garlic", "½ tsp salt", "3 eggs"
  m = new RegExp(`^${QTY}(?:\\s*[-–~to]+\\s*${QTY})?\\s*([A-Za-z]+\\.?)?\\s*(.*)$`).exec(s);
  if (m && num(m[1]) != null) {
    const unit = unitOf(m[3]);
    const rest = unit ? m[4] : [m[3], m[4]].filter(Boolean).join(' ');
    if (rest.trim()) {
      const { name, note } = splitNote(rest);
      return { ...out, quantity: round(num(m[1])), unit, name, note: m[2] ? [`${m[1]}–${m[2]}`, note].filter(Boolean).join('; ') : note };
    }
  }
  // Chinese, quantity after the name: "雞蛋 2隻", "豉油2湯匙", "鹽 少許", "雞翼 500克"
  m = new RegExp(`^(.+?)\\s*(\\d+(?:\\.\\d+)?|\\d+\\/\\d+|[半一兩两二三四五六七八九十]+)\\s*(${CN_UNIT_RE})(.*)$`).exec(s);
  if (m && num(m[2]) != null && /[㐀-鿿]/.test(m[1])) {
    const tail = m[4].replace(/^[\s,，]+/, '').trim();
    const { name, note } = splitNote(m[1]);
    return { ...out, name, quantity: round(num(m[2])), unit: CN_UNITS[m[3]], note: [note, tail].filter(Boolean).join('; ') || null };
  }
  // English quantity at the end: "Milk 2L", "Eggs x6", "Butter 250 g"
  m = new RegExp(`^(.+?)\\s*[x×]?\\s*${QTY}\\s*([A-Za-z]+)?$`).exec(s);
  if (m && num(m[2]) != null && !/\d/.test(m[1]) && (!m[3] || unitOf(m[3]))) {
    return { ...out, name: m[1].replace(/[\s:：-]+$/, ''), quantity: round(num(m[2])), unit: unitOf(m[3]) };
  }
  // "鹽 少許", "Salt, to taste"
  m = /^(.+?)[\s,，:：]+(少許|少许|適量|适量|少量|一點|一点|按口味|to taste|as needed)$/i.exec(s);
  if (m) return { ...out, name: m[1].trim(), note: m[2] };
  const { name, note } = splitNote(s);
  return { ...out, name, note: note && TO_TASTE.test(note) ? note : note };
}

const ING_HEAD = /^(?:ingredients?|you(?:'|’)ll need|what you need|shopping list|材料|食材|用料|配料|調味料|调味料|醬汁|酱汁)\s*[:：]?$/i;
const METHOD_HEAD = /^(?:method|methods|directions?|instructions?|steps?|how to make( it)?|preparation|做法|步驟|步骤|製法|制法|煮法)\s*[:：]?$/i;
const SECTION = /^.{1,40}[:：]$/;

const clean = (l) => l.replace(/^[\s\-–—•·*▪︎◦●○✔︎✅☑️🔸🔹▫️]+/u, '').trim();

/** Ingredient lines from a block of text (one per line). Headings and blank lines are skipped. */
export function ingredientLines(text) {
  return String(text || '').split(/\r?\n/).map(l => l.trim())
    .filter(l => l && !ING_HEAD.test(clean(l)) && !(SECTION.test(clean(l)) && !/\d/.test(l)) && !/^#/.test(l))
    .map(parseIngredientLine).filter(i => i.name);
}

/**
 * A whole pasted recipe -> {title, ingredients, method}. Finds an
 * "Ingredients / 材料" section and a "Method / 做法" section when present.
 */
export function parseRecipeText(text) {
  const lines = String(text || '').split(/\r?\n/).map(l => l.trim());
  const iIng = lines.findIndex(l => ING_HEAD.test(clean(l)) || /^(ingredients?|材料|食材)\s*[:：]/i.test(clean(l)));
  const iMeth = lines.findIndex((l, i) => i > iIng && METHOD_HEAD.test(clean(l)));
  const firstText = lines.find(l => l && !/^#/.test(l)) || '';
  let title = clean(firstText).replace(/[:：]$/, '');
  if (ING_HEAD.test(title) || title.length > 80) title = '';
  let ingText, method;
  if (iIng !== -1) {
    const inline = lines[iIng].replace(/^.*?[:：]\s*/, '');
    const end = iMeth !== -1 ? iMeth : lines.findIndex((l, i) => i > iIng + 1 && !l && !lines[i + 1]);
    ingText = [inline, ...lines.slice(iIng + 1, end === -1 ? undefined : end)].join('\n');
    method = iMeth !== -1 ? lines.slice(iMeth + 1).join('\n').trim() : '';
    if (iIng === 0) title = '';
  } else {
    // No headings: lines that look like ingredients (start or end with a quantity) are ingredients.
    const looks = (l) => /^\s*[-•*]?\s*(\d|[½⅓⅔¼¾]|[半一兩两二三四五六七八九十][隻只個个片條条粒瓣塊块根棵包罐支把杯湯汤茶])/.test(l) || /(\d+\s*(g|kg|ml|克|毫升|湯匙|茶匙|隻|個|tbsp|tsp|cups?)|少許|適量)\s*$/i.test(l);
    ingText = lines.filter(looks).join('\n');
    method = lines.filter(l => l && !looks(l) && clean(l) !== title).join('\n');
  }
  method = (method || '').split('\n').filter(l => !/^#\w/.test(l)).join('\n').trim();
  return { title, ingredients: ingredientLines(ingText), method };
}

/** "200 g", "1½ tbsp", "2" — for showing a quantity. */
export function formatQty(q, unit) {
  if (q == null || q === '') return unit || '';
  const whole = Math.floor(q), frac = q - whole;
  const F = [[0.25, '¼'], [1 / 3, '⅓'], [0.5, '½'], [2 / 3, '⅔'], [0.75, '¾']];
  let s;
  const near = F.find(([v]) => Math.abs(frac - v) < 0.02);
  if (frac < 0.02) s = String(whole);
  else if (near) s = (whole ? whole : '') + near[1];
  else s = String(Math.round(q * 100) / 100);
  if (!unit) return s;
  return /^[a-z]{1,3}$/.test(unit) && ['g', 'kg', 'ml', 'l', 'oz', 'lb'].includes(unit) ? s + unit : s + ' ' + unit;
}

/** Lower-case name without quantities, for matching "Spring onions" with "spring onion". */
export function normName(n) {
  return String(n || '').toLowerCase().replace(/\(.*?\)/g, '').replace(/[^\p{L}\p{N} ]/gu, ' ')
    .replace(/\b(fresh|large|small|medium|chopped|diced|sliced|finely|roughly)\b/g, '').replace(/\s+/g, ' ').trim()
    .replace(/(ies)$/, 'y').replace(/(oes)$/, 'o').replace(/([^s])s$/, '$1');
}
