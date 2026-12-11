/**
 * ME — Lists.gs
 * Bulk actions for user-managed lists (supermarkets, categories, meal slots,
 * storage places) and safe deletion that never disconnects related records.
 *
 *  data.createMany {table, records:[...]}          -> records   (e.g. chosen starters)
 *  data.reorder    {table, ids:[...]}              -> {count}   (sort_order = position)
 *  lists.remove    {table, id, moveTo}             -> {record, moved}
 *        Moves every record that points at `id` to `moveTo` (or to nothing when
 *        moveTo is null), then soft-deletes `id`. `moved` lists what was changed.
 *  lists.restore   {table, id, moved}              -> {record, restored}
 *        Undo: brings `id` back and points the moved records at it again.
 */

/** Which fields in which tables point at each list. */
var LIST_REFERENCES = {
  Supermarkets: [['GroceryItems', 'supermarket_id'], ['RecipeIngredients', 'preferred_supermarket_id']],
  Categories: [['Tasks', 'category_id'], ['Events', 'category_id'], ['Notes', 'category_id'],
    ['GroceryItems', 'category_id'], ['PantryItems', 'category_id']],
  MealSlots: [['MealPlan', 'slot_id']],
  StorageLocations: [['PantryItems', 'location_id']],
  Projects: [['Tasks', 'project_id'], ['Ideas', 'project_id']]
};

var MAX_BATCH = 100;

function dataCreateMany_(p, ctx) {
  assertUserTable_(p.table);
  checkMemberWrite_(p.table, 'create', ctx);
  var list = Array.isArray(p.records) ? p.records : [];
  if (!list.length || list.length > MAX_BATCH) throw apiError_('INVALID', 'Send between 1 and ' + MAX_BATCH + ' items.');
  var clean = list.map(function (r) { return { id: r && r.id, rec: cleanRecord_(p.table, r && r.record) }; });
  return withLock_(function () {
    return clean.map(function (c) { return insert_(p.table, c.rec, ctx.member.id, c.id); });
  });
}

function dataReorder_(p, ctx) {
  assertUserTable_(p.table);
  if (!columnTypes_(p.table).sort_order) throw apiError_('INVALID', 'This list cannot be reordered.');
  var ids = Array.isArray(p.ids) ? p.ids.map(String) : [];
  if (!ids.length || ids.length > 500) throw apiError_('INVALID', 'Nothing to reorder.');
  return withLock_(function () {
    var n = 0;
    ids.forEach(function (id, i) {
      var found = findById_(p.table, id);
      if (!found || found.record.sort_order === i) return;
      update_(p.table, id, { sort_order: i }, null, ctx.member.id, true);
      n++;
    });
    return { count: n };
  });
}

function assertList_(table) {
  if (!LIST_REFERENCES[table]) throw apiError_('BAD_TABLE', 'Not a list: ' + table);
}

function listsRemove_(p, ctx) {
  assertList_(p.table);
  var id = String(p.id || '');
  var moveTo = p.moveTo ? String(p.moveTo) : null;
  if (moveTo === id) throw apiError_('INVALID', 'Choose a different place to move things to.');
  return withLock_(function () {
    var found = findById_(p.table, id);
    if (!found || found.record.deleted_at) throw apiError_('NOT_FOUND', 'That item no longer exists.');
    if (moveTo) {
      var target = findById_(p.table, moveTo);
      if (!target || target.record.deleted_at) throw apiError_('INVALID', 'The place to move things to no longer exists.');
    }
    var moved = [];
    LIST_REFERENCES[p.table].forEach(function (ref) {
      readAll_(ref[0], { includeDeleted: true }).forEach(function (r) {
        if (r[ref[1]] !== id) return;
        var ch = {}; ch[ref[1]] = moveTo;
        update_(ref[0], r.id, ch, null, ctx.member.id, true);
        moved.push({ table: ref[0], id: r.id, field: ref[1] });
      });
    });
    var record = softDelete_(p.table, id, ctx.member.id);
    return { record: record, moved: moved };
  });
}

function listsRestore_(p, ctx) {
  assertList_(p.table);
  var id = String(p.id || '');
  var moved = Array.isArray(p.moved) ? p.moved : [];
  var allowed = {};
  LIST_REFERENCES[p.table].forEach(function (ref) { allowed[ref[0] + '.' + ref[1]] = true; });
  return withLock_(function () {
    var record = restore_(p.table, id, ctx.member.id);
    var restored = 0;
    moved.forEach(function (m) {
      if (!m || !allowed[m.table + '.' + m.field]) return;
      var found = findById_(m.table, String(m.id));
      if (!found) return;
      var ch = {}; ch[m.field] = id;
      update_(m.table, found.record.id, ch, null, ctx.member.id, true);
      restored++;
    });
    return { record: record, restored: restored };
  });
}
