// ME — reading ingredient lines in English and Chinese, and pulling the
// ingredients and method out of a pasted recipe (e.g. an Instagram caption).
// No imports, so the same code can be tested on its own.

const FRACTIONS = { '½': 0.5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 0.25, '¾': 0.75, '⅕': 0.2, '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875 };
const CN_NUM = { '半': 0.5, '一': 1, '兩': 2, '两': 2, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10 };

// unit spelling -> stored unit
const UNITS = [
  [/^(?:g|gr|grams?|gramme?s?)$/i, 'g'], [/^(?:kg|kilos?|kilograms?)$/i, 'kg'],
  [/^(?:ml|millilit(?:re|er)s?)$/i, 'ml'], [/^(?:l|lit(?:re|er)s?)$/i, 'l'],
  [/^(?:tsps?|teaspoons?)$/i, 'tsp'], [/^t$/, 'tsp'], [/^(?:tbsps?|tablespoons?|tbs|tbl)$/i, 'tbsp'], [/^T$/, 'tbsp'],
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
  '瓣': 'clove', '塊': '塊', '块': '块', '根': '根', '棵': '棵', '包': 'pack', '罐': 'can', '支': '支', '把': '把', '碗': '碗', '朵': '朵', '勺': '勺', '顆': '顆', '颗': '颗'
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
  return { name: s.replace(/^[\s\-–—]+(?=\p{L})/u, '').replace(/^of\s+/i, '').trim(), note: note || null };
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
  // "Soy Sauce (2 tbsp)"
  m = new RegExp(`^(.+?)\\s*[（(]\\s*${QTY}\\s*([A-Za-z]+)\\s*[)）]$`).exec(s);
  if (m && num(m[2]) != null && unitOf(m[3])) return { ...out, name: m[1].trim(), quantity: round(num(m[2])), unit: unitOf(m[3]) };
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

const ING_HEAD = /^(?:(?:the )?ingredients?|you(?:'|’)ll need|what you(?:'|’)?(?:ll)? need|shopping list|材料|食材|用料|配料|所需材料|調味料|调味料|醬汁|酱汁)(?: list)?\s*[:：]?$/i;
const METHOD_HEAD = /^(?:(?:the )?methods?|directions?|instructions?|steps?|how to make(?: it| this)?|preparation|recipe steps|做法|步驟|步骤|製法|制法|煮法|製作步驟|制作步骤|製作方法|制作方法)\s*[:：]?$/i;
const SECTION = /^.{1,40}[:：]$/;

const clean = (l) => l.replace(/^[\s\-–—•·*▪︎◦●○✔︎✅☑️🔸🔹▫️]+/u, '').trim();
/** A heading without its emoji, brackets or "(serves 2)": "🛒【材料】(2人份)" -> "材料". */
const bare = (l) => l.replace(/[\p{Extended_Pictographic}\uFE0F\u200D🏻-🏿]/gu, '').replace(/[（(][^)）]*[)）]/g, '').replace(/[【】\[\]「」*_~|]/g, '')
  .replace(/^[\s\-–—•·:：]+|[\s\-–—•·]+$/g, '').trim();
const isIngHead = (l) => ING_HEAD.test(bare(l)) || ING_HEAD.test(clean(l));
const isMethodHead = (l) => METHOD_HEAD.test(bare(l)) || METHOD_HEAD.test(clean(l));

/** Captions sometimes arrive as one long line. Puts headings, numbered steps and amounts back on their own lines. */
function unflatten(text) {
  let t = String(text || '').replace(/\r\n?/g, '\n').replace(/\u200b/g, '');
  if (t.split('\n').filter(l => l.trim()).length > 3) return t;
  t = t.replace(/\s*(?=\d\uFE0F?\u20E3)/g, '\n');                                    // 1️⃣ 2️⃣ 3️⃣
  for (const b of [/\s*[•▪◦●▢☐✓✔✅🔸🔹]\uFE0F?\s*/gu, /\s\*\s+(?=[\p{L}\d½⅓⅔¼¾])/gu, /\s-\s+(?=[\p{L}\d½⅓⅔¼¾])/gu]) if ((t.match(b) || []).length >= 3) t = t.replace(b, '\n• ');
  t = t.replace(/\s*(?:[【\[]\s*)?(\bingredients?|\bmethod|\bdirections|\binstructions|材料|食材|用料|做法|步驟|步骤)(\s*[（(][^)）]{1,20}[)）])?\s*(?:[】\]]\s*[:：]?|[:：]|[-–]?\s*(?=\n|\d))\s*/gi, '\n$1$2:\n');
  t = t.replace(/\s+(?=1\s*[.)]\s+\p{Lu})/u, '\n');
  if (t.split('\n').length < 2) return t;
  // No bullets at all: "... 2 tsp oyster sauce 2 tsp fish sauce 1/4 cup onion"
  t = t.split('\n').map(l => (l.length > 100 && !/^\d+\s*[.)]/.test(l) && (l.match(/[\d½⅓⅔¼¾]\s*(?:g|kg|ml|oz|lbs?|tsp|tbsp|cups?|cloves?)\b/gi) || []).length >= 4
    ? l.replace(/([^\d\s\/–\-x×~])\s+(?=(?:\d|[½⅓⅔¼¾]))/g, '$1\n') : l)).join('\n');
  let inMethod = false;
  return t.split('\n').map(l => {
    if (isMethodHead(l)) { inMethod = true; return l; }
    if (isIngHead(l)) { inMethod = false; return l; }
    if (inMethod || /^1\s*[.)]\s/.test(l)) return l.replace(/\s+(?=\d{1,2}[.)、]\s*\D)/g, '\n');
    return l;
  }).join('\n');
}

/** "a, b、c" or "200g flour 2 eggs" on one line -> one ingredient per line. */
function splitIngredientLine(l) {
  const amounts = l.match(/\d+(?:[.\/]\d+)?|[½⅓⅔¼¾]|少許|適量|少许|适量/g) || [];
  if (amounts.length < 2) return l;
  if (/[、；;•·|]/.test(l)) return l.split(/\s*[、；;•·|]\s*/).join('\n');
  const parts = l.split(/\s*[,，]\s+|，/);
  if (parts.length > 1 && parts.filter(p => /\d|[½⅓⅔¼¾]|少許|適量|少许|适量/.test(p)).length >= Math.max(2, parts.length / 2)) return parts.join('\n');
  if (/，/.test(l) && parts.length > 2 && parts.every(p => p.length <= 12)) return parts.join('\n');
  if (l.length > 45 && amounts.length >= 3) return l.replace(/([^\d\s\/–\-x×~])\s+(?=(?:\d|[½⅓⅔¼¾]))/g, '$1\n');
  return l;
}

const SERVES = [/\b(?:serves|servings?|makes|yields?)\s*[:：]?\s*(?:about\s*)?(\d{1,2})\b/i, /\b(\d{1,2})\s*(?:servings?|portions?|people)\b/i, /([一兩两二三四五六七八九十]|\d{1,2})\s*(?:人份|人分量|人用|人食)/];
const servesIn = (t) => { for (const re of SERVES) { const m = re.exec(t); if (m) { const n = num(m[1]); if (n > 0) return n; } } return null; };

/** Ingredient lines from a block of text (one per line). Headings and blank lines are skipped. */
export function ingredientLines(text) {
  return String(text || '').split(/\r?\n/).map(l => l.trim())
    .filter(l => l && !isIngHead(l) && !(SECTION.test(clean(l)) && !/\d/.test(l)) && !/^#/.test(l))
    .map(parseIngredientLine).filter(i => i.name);
}

/**
 * A whole pasted recipe -> {title, ingredients, method}. Finds an
 * "Ingredients / 材料" section and a "Method / 做法" section when present.
 */
export function parseRecipeText(text) {
  text = unflatten(text);
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter((l, i, a) => l || (i && a[i - 1]));
  const inlineIng = /^[^\p{L}\p{N}]*(?:ingredients?|材料|食材|用料)\s*(?:[（(][^)）]*[)）])?\s*[】\]]?\s*[:：]/iu;
  const iIng = lines.findIndex(l => isIngHead(l) || inlineIng.test(l));
  const iMeth = lines.findIndex((l, i) => i > iIng && isMethodHead(l));
  const servings = servesIn(text);
  const mins = /(?:total time|ready in|takes|時間|时间)\s*[:：]?\s*(?:about\s*)?(\d{1,3})\s*(?:min|分鐘|分钟)/i.exec(text);
  const firstText = lines.find(l => l && !/^#/.test(l)) || '';
  let title = clean(firstText).replace(/[:：]$/, '');
  if (title.length > 80) { const t = title.split(/[.!?。！？|~]|\s[-–—]\s|\s#/)[0].trim(); title = t.length <= 80 ? t : ''; }
  title = title.replace(/\s*#[^\s#]+/g, '').replace(/[\s.·•🔸🔹⤵👇➡\uFE0F]+$/u, '').trim();
  if (isIngHead(firstText) || inlineIng.test(firstText)) title = '';
  const tags = /^(?:#[^\s#]+\s*){1,3}$/.test(lines[0] || '') && lines[0].match(/#[^\s#]+/g);   // "#食譜 #辣豆腐湯" as the only title
  if (tags && (!title || /製作|制作|過程|过程|做法|攻略/.test(title)) && /\p{Script=Han}/u.test(tags[tags.length - 1])) title = tags[tags.length - 1].slice(1);
  let ingText, method;
  if (iIng !== -1) {
    const inline = isIngHead(lines[iIng]) ? '' : lines[iIng].replace(/^.*?[:：]\s*/, '');
    const end = iMeth !== -1 ? iMeth : lines.findIndex((l, i) => i > iIng + 1 && (/^(?:step\s*)?1\s*(?:[.)、]\s*\D|\uFE0F?\u20E3)/i.test(l) || (!l && lines[i + 1] && !lines.slice(i + 1).some(x => /^\W*(\d|[½⅓⅔¼¾])/.test(x) || /\d\s*(g|kg|ml|克|毫升|湯匙|汤匙|茶匙|隻|個|个)/i.test(x)))));
    ingText = [inline, ...lines.slice(iIng + 1, end === -1 ? undefined : end)].map(splitIngredientLine).join('\n');
    method = iMeth !== -1 ? lines.slice(iMeth + 1).join('\n').trim() : end !== -1 ? lines.slice(end).join('\n').trim() : '';
    if (iIng === 0) title = '';
  } else {
    // No headings: lines that look like ingredients (start or end with a quantity) are ingredients.
    const looks = (l) => l.length < 80 && !/^\d+[\s-]*(?:minutes?|mins?|hours?|hrs?|ingredients?|steps?|days?)\b/i.test(l) && !/^\d+\s*(?:[.)、]\s*\D|\uFE0F?\u20E3)/.test(l) && (/^\s*[-•*]?\s*(\d|[½⅓⅔¼¾]|[半一兩两二三四五六七八九十][隻只個个片條条粒瓣塊块根棵包罐支把杯湯汤茶])/.test(l) || /(\d+\s*(g|kg|ml|克|毫升|湯匙|汤匙|茶匙|隻|只|個|个|勺|tbsp|tsp|cups?)|少許|適量|少许|适量)\s*$/i.test(l));
    const bullets = lines.filter(l => /^•/.test(l) && looks(l)).length >= 3;
    const isIng = (l) => looks(l) || (bullets && /^•\s*\p{L}/u.test(l) && l.length <= 42);   // "• Sesame seeds" among measured ones
    ingText = lines.filter(isIng).join('\n');
    method = (iMeth !== -1 ? lines.slice(iMeth + 1) : lines).filter(l => l && !isIng(l) && l !== firstText && !/^(?:the )?recipe\s*[-–:：]?$/i.test(l)).join('\n');
  }
  method = (method || '').split('\n').filter(l => !l || (!/^#/.test(l) && /[\p{L}\p{N}]/u.test(l))).map(l => l.replace(/(?:\s*#[^\s#]+){2,}\s*$/, '')).join('\n').trim();
  const ingredients = ingredientLines(ingText.replace(/(?:\s*#[^\s#]+)+\s*$/gm, ''));
  return { title, ingredients, method, servings, minutes: mins ? Number(mins[1]) : null };
}

/** Method text -> steps for cooking mode: [{text, heading}]. */
export function methodSteps(text) {
  let lines = String(text || '').split(/\n+/).map(l => l.trim()).filter(Boolean);
  if (lines.length === 1) lines = lines[0].split(/\s+(?=\d{1,2}[.)、]\s*\D)/);
  if (lines.length === 1 && lines[0].length > 160) lines = lines[0].match(/[^.!?。！？]+(?:[.!?。！？]+(?=\s|$|[㐀-鿿])|$)/g)?.map(s => s.trim()).filter(Boolean) || lines;
  return lines.map(l => {
    const h = /^—\s*(.+?)\s*—$/.exec(l) || (l.length <= 40 && /^(.+)[:：]$/.exec(l));
    return h ? { text: h[1], heading: true } : { text: l.replace(/^(?:step\s*)?\d{1,2}\s*(?:[.)、:：]\s*|(?=[\uFE0F\u20E3]))[\uFE0F\u20E3]*\s*/i, '') || l, heading: false };
  });
}

const RANGE = new RegExp(`^${QTY}–${QTY}(?:;\\s*(.*))?$`);
/** Weights in whole grams once they're big enough for it not to matter. */
const tidy = (q, unit) => ((unit === 'g' || unit === 'ml') && q >= 10 ? Math.round(q) : q);
/** Amount and note to show for an ingredient at another serving size. Lines with no amount (少許, to taste) are left as written. */
export function scaledParts(i, factor = 1) {
  const m = i.quantity != null && RANGE.exec(i.note || '');
  if (m && Math.abs(num(m[1]) - i.quantity) < 0.01) {
    return { qty: `${formatQty(tidy(num(m[1]) * factor, i.unit))}–${formatQty(tidy(num(m[2]) * factor, i.unit), i.unit)}`, note: m[3] || null };
  }
  return { qty: formatQty(i.quantity != null ? tidy(i.quantity * factor, i.unit) : null, i.unit), note: i.note || null };
}
/** True for an ingredient that ought to have an amount but doesn't. */
export const missingAmount = (i) => i.quantity == null && !/少許|少许|適量|适量|少量|一點|一点|按口味|to taste|as needed|optional|to serve|garnish|for frying|pinch/i.test(`${i.note || ''} ${i.name} ${i.unit || ''}`);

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
