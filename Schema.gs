/**
 * ME — Schema.gs
 * The single definition of every table (one Google Sheets tab per table).
 *
 * Rules:
 *  - Never remove or rename a column here once deployed. Only ADD columns
 *    (at the end of a table) or ADD tables. migrate() applies additions safely.
 *  - Bump SCHEMA_VERSION whenever you change anything in this file.
 *  - Column types: str, bool, int, num, json, date (YYYY-MM-DD, Europe/London),
 *    time (HH:mm, Europe/London), ts (UTC ISO timestamp).
 */

var SCHEMA_VERSION = 4;

/** Columns every user-data table carries, first and in this order. */
var COMMON_COLUMNS = [
  ['id', 'str'],
  ['created_at', 'ts'],
  ['created_by', 'str'],
  ['updated_at', 'ts'],
  ['updated_by', 'str'],
  ['version', 'int'],
  ['deleted_at', 'ts']
];

/**
 * user: true  -> readable/writable through the generic data API, included in sync.
 * user: false -> internal (auth, logs, meta); only server code touches it.
 */
var TABLES = {
  Members: { user: true, ownerOnlyWrite: true, cols: [
    ['email', 'str'], ['display_name', 'str'], ['colour', 'str'], ['emoji', 'str'],
    ['is_owner', 'bool'], ['active', 'bool']
  ]},
  Settings: { user: true, cols: [
    ['key', 'str'], ['value', 'json'], ['member_id', 'str']
  ]},
  Categories: { user: true, cols: [
    ['name', 'str'], ['scope', 'str'], ['colour', 'str'], ['icon', 'str'],
    ['sort_order', 'num'], ['archived', 'bool']
  ]},
  Tasks: { user: true, cols: [
    ['title', 'str'], ['description', 'str'], ['due_date', 'date'], ['due_time', 'time'],
    ['priority', 'str'], ['category_id', 'str'], ['status', 'str'],
    ['completed_at', 'ts'], ['completed_by', 'str'], ['series_id', 'str'],
    ['recurrence', 'json'], ['links', 'json'],
    ['project_id', 'str']                       // added in schema v2
  ]},
  Subtasks: { user: true, cols: [
    ['task_id', 'str'], ['title', 'str'], ['done', 'bool'], ['sort_order', 'num']
  ]},
  Events: { user: true, cols: [
    ['title', 'str'], ['description', 'str'], ['location', 'str'],
    ['start_date', 'date'], ['start_time', 'time'], ['end_date', 'date'], ['end_time', 'time'],
    ['all_day', 'bool'], ['category_id', 'str'], ['recurrence', 'json']
  ]},
  Reminders: { user: true, cols: [
    ['target_type', 'str'], ['target_id', 'str'], ['minutes_before', 'int'],
    ['at_date', 'date'], ['at_time', 'time'], ['recipient_ids', 'json'],
    ['fire_at_utc', 'ts'], ['status', 'str'], ['sent_at', 'ts']
  ]},
  Supermarkets: { user: true, cols: [
    ['name', 'str'], ['emoji', 'str'], ['colour', 'str'], ['sort_order', 'num'], ['archived', 'bool']
  ]},
  GroceryItems: { user: true, cols: [
    ['name', 'str'], ['quantity', 'num'], ['unit', 'str'], ['note', 'str'],
    ['supermarket_id', 'str'], ['category_id', 'str'], ['purchased', 'bool'],
    ['purchased_at', 'ts'], ['purchased_by', 'str'], ['sort_order', 'num'],
    ['source_type', 'str'], ['source_id', 'str']
  ]},
  Recipes: { user: true, cols: [
    ['title', 'str'], ['url', 'str'], ['image_url', 'str'], ['servings', 'num'],
    ['total_minutes', 'int'], ['cuisine', 'str'], ['tags', 'json'], ['method_notes', 'str']
  ]},
  RecipeIngredients: { user: true, cols: [
    ['recipe_id', 'str'], ['name', 'str'], ['quantity', 'num'], ['unit', 'str'], ['note', 'str'],
    ['preferred_supermarket_id', 'str'], ['optional', 'bool'], ['sort_order', 'num'],
    ['original_text', 'str']
  ]},
  MealSlots: { user: true, cols: [
    ['name', 'str'], ['sort_order', 'num'], ['default_time', 'time'], ['archived', 'bool']
  ]},
  MealPlan: { user: true, cols: [
    ['date', 'date'], ['slot_id', 'str'], ['recipe_id', 'str'], ['title', 'str'],
    ['servings', 'num'], ['notes', 'str'], ['cooked_at', 'ts']
  ]},
  StorageLocations: { user: true, cols: [
    ['name', 'str'], ['sort_order', 'num'], ['archived', 'bool'],
    ['spots', 'json']                           // added in schema v3: drawers and shelves
  ]},
  PantryItems: { user: true, cols: [
    ['name', 'str'], ['quantity', 'num'], ['unit', 'str'], ['location_id', 'str'],
    ['category_id', 'str'], ['expiry_date', 'date'], ['opened_on', 'date'], ['note', 'str'],
    ['spot', 'str'], ['added_on', 'date'], ['staple', 'bool']   // added in schema v3
  ]},
  Notes: { user: true, cols: [
    ['title', 'str'], ['body', 'str'], ['image_url', 'str'], ['category_id', 'str'], ['pinned', 'bool']
  ]},
  // ---- schema v2 ----
  Ideas: { user: true, cols: [
    ['title', 'str'], ['notes', 'str'], ['status', 'str'],   // inbox | later | project | archived
    ['remind_on', 'date'], ['project_id', 'str'], ['tags', 'json']
  ]},
  Projects: { user: true, cols: [
    ['title', 'str'], ['outcome', 'str'], ['why', 'str'], ['status', 'str'],  // active | paused | done
    ['target_date', 'date'], ['idea_id', 'str'], ['colour', 'str'], ['sort_order', 'num']
  ]},

  // ---- schema v4: recipes sent from a phone's Share list, waiting to be checked ----
  SharedRecipes: { user: true, cols: [
    ['title', 'str'], ['url', 'str'], ['shared_url', 'str'], ['text', 'str'], ['image_url', 'str'],
    ['servings', 'num'], ['total_minutes', 'int'], ['cuisine', 'str'], ['tags', 'json'],
    ['ingredients', 'json'], ['method_notes', 'str'], ['shared_by', 'str'],
    ['status', 'str'], ['recipe_id', 'str']                  // new | added
  ]},

  // ---- internal tables ----
  ShareKeys: { user: false, cols: [
    ['key_hash', 'str'], ['label', 'str'], ['member_id', 'str'], ['last_used_at', 'ts'], ['revoked_at', 'ts']
  ]},
  Sessions: { user: false, cols: [
    ['token_hash', 'str'], ['member_id', 'str'], ['device_label', 'str'],
    ['last_seen_at', 'ts'], ['expires_at', 'ts'], ['revoked_at', 'ts']
  ]},
  LoginCodes: { user: false, cols: [
    ['email', 'str'], ['code_hash', 'str'], ['expires_at', 'ts'], ['attempts', 'int'], ['used_at', 'ts']
  ]},
  NotificationLog: { user: false, cols: [
    ['dedupe_key', 'str'], ['type', 'str'], ['recipient', 'str'], ['subject', 'str'],
    ['target_type', 'str'], ['target_id', 'str'], ['sent_at', 'ts'], ['status', 'str'], ['error', 'str']
  ]},
  Meta: { user: false, cols: [
    ['key', 'str'], ['value', 'str']
  ]}
};

/** Full ordered column list (common + table-specific) for a table. */
function tableColumns_(name) {
  var def = TABLES[name];
  if (!def) throw apiError_('BAD_TABLE', 'Unknown table: ' + name);
  return COMMON_COLUMNS.concat(def.cols);
}

/** Map of column name -> type for a table. */
function columnTypes_(name) {
  var map = {};
  tableColumns_(name).forEach(function (c) { map[c[0]] = c[1]; });
  return map;
}

function userTableNames_() {
  return Object.keys(TABLES).filter(function (t) { return TABLES[t].user; });
}
