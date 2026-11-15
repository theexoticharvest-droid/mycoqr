/**
 * MycoQR -> Google Sheets receiver.
 *
 * Setup / update:
 *   1. Open the Google Sheet > Extensions > Apps Script, replace the code with this file, Save.
 *   2. First time: Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone.
 *      Update: Deploy > Manage deployments > pencil > Version: New version > Deploy (keeps the URL).
 *
 * Anyone holding the URL can add rows.
 * Tabs: "Batches" (one row per batch, added from the label page) and "Entries" (one row per
 * harvest / fruiting / discard sent from a phone). Deleted entries are removed again by their id.
 */
var TAB = 'Entries';
var BATCH_TAB = 'Batches';

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var data = JSON.parse(e.postData.contents);
    if (data.app !== 'mycoqr') return reply({ ok: false, error: 'bad request' });
    if (data.action === 'addBatch') return reply(addBatch(data.batch || {}));
    if (!data.entries) return reply({ ok: false, error: 'bad request' });

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss.getSheetByName(TAB) || ss.insertSheet(TAB);
    if (sh.getLastRow() === 0) sh.appendRow(data.columns);

    var ids = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];

    data.entries.forEach(function (en) {
      var target = en.type === 'void' ? en.ref : en.id;
      var at = ids.indexOf(String(target));
      if (en.type === 'void' || en.voided) {
        if (at >= 0) { sh.deleteRow(at + 2); ids.splice(at, 1); }
        return;
      }
      var row = en.row.map(safe);
      if (at >= 0) sh.getRange(at + 2, 1, 1, row.length).setValues([row]);   // resend or flush renumber
      else { sh.appendRow(row); ids.push(String(en.id)); }
    });
    return reply({ ok: true });
  } catch (err) {
    return reply({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

// Batches tab columns are found by their header text, so they can sit anywhere and match the
// sheet's own wording ("Substrate type", "Substrate weight", ...). Other columns are left alone.
// field -> [header to create if missing, other accepted headers]. Headers are compared ignoring
// case, spaces and punctuation, so "Substrate weight (g)" = "substrate_weight_g" = "Substrate Weight".
var BATCH_FIELDS = [
  ['batch', 'Batch', ['batch', 'batchid', 'batchno']],
  ['species', 'Species', ['species', 'speciesvariety', 'variety']],
  ['inoc', 'Inoculation', ['inoculation', 'inoculationdate', 'inoculated', 'inocdate']],
  ['days', 'Days to fruiting', ['daystofruiting', 'days']],
  ['spawn', 'Spawn', ['spawn', 'spawnsource', 'spawnsourcegen']],
  ['bags', 'Bags', ['bags', 'numberofbags', 'noofbags', 'bagcount']],
  ['added', 'Added at', ['addedat', 'added']],
  ['recipe', 'Substrate type', ['substratetype', 'substrate', 'substraterecipe', 'recipe']],
  ['weight', 'Substrate weight (g)', ['substrateweight', 'substrateweightg', 'substrateweightgrams', 'substratewt', 'substratewtg']]
];
function norm(h) { return String(h).toLowerCase().replace(/[^a-z0-9]/g, ''); }

// Column number (1-based) of each field in the Batches tab; adds a header for any that is missing.
function batchColumns(sh) {
  var last = sh.getLastColumn();
  var heads = last ? sh.getRange(1, 1, 1, last).getValues()[0].map(norm) : [];
  var col = {};
  BATCH_FIELDS.forEach(function (f) {
    var at = -1;
    for (var i = 0; i < f[2].length && at < 0; i++) at = heads.indexOf(f[2][i]);
    if (at < 0) { heads.push(norm(f[1])); at = heads.length - 1; sh.getRange(1, at + 1).setValue(f[1]); }
    col[f[0]] = at + 1;
  });
  return col;
}

// Add a batch from the label page, or update its details if it is already there.
function addBatch(b) {
  var id = String(b.batch || '').toUpperCase().trim();
  if (!/^[A-Z0-9][A-Z0-9-]*$/.test(id)) return { ok: false, error: 'bad batch id' };
  var sh = batchSheet(), col = batchColumns(sh);
  var val = {
    batch: id, species: safe(b.species || ''), inoc: "'" + String(b.inoc || ''),   // date kept as typed text
    days: Number(b.days) || 0, spawn: safe(b.spawn || ''), bags: Number(b.bags) || 0,
    recipe: safe(b.recipe || ''), weight: Number(b.weight) || ''
  };
  var at = findBatch(sh, id, col.batch), existed = at > 0;
  if (!existed) { at = Math.max(sh.getLastRow(), 1) + 1; val.added = new Date(); }   // added_at only on the first add
  Object.keys(val).forEach(function (k) { sh.getRange(at, col[k]).setValue(val[k]); });
  return { ok: true, existed: existed };
}

// GET ?batch=ID -> is the batch registered, and what has been logged for its bags so far.
function doGet(e) {
  try {
    var id = String((e.parameter && e.parameter.batch) || '').toUpperCase().trim();
    if (!id) return reply({ ok: false, error: 'batch missing' });
    var sh = batchSheet(), col = batchColumns(sh);
    var at = findBatch(sh, id, col.batch);
    if (at < 0) return reply({ ok: true, found: false });
    var r = sh.getRange(at, 1, 1, sh.getLastColumn()).getValues()[0];
    function cell(k) { return r[col[k] - 1]; }
    var batch = { batch: id, species: String(cell('species')), inoc: isoText(cell('inoc')), days: Number(cell('days')) || 0,
                  spawn: String(cell('spawn')), bags: Number(cell('bags')) || 0, recipe: String(cell('recipe') || ''), weight: Number(cell('weight')) || 0 };

    var bags = {};
    var es = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TAB);
    if (es && es.getLastRow() > 1) {
      var rows = es.getRange(1, 1, es.getLastRow(), es.getLastColumn()).getValues();
      var h = rows[0].map(String), c = {};
      ['entry_id', 'timestamp', 'batch', 'bag', 'type', 'flush', 'grams', 'reason', 'note'].forEach(function (k) { c[k] = h.indexOf(k); });
      for (var i = 1; i < rows.length; i++) {
        var x = rows[i];
        if (String(x[c.batch]).toUpperCase() !== id) continue;
        var bag = String(x[c.bag]).toUpperCase();
        var ts = x[c.timestamp] instanceof Date ? x[c.timestamp].toISOString() : String(x[c.timestamp]);
        var b = bags[bag] || (bags[bag] = { harvests: [], fruiting: null, discard: null });
        var type = String(x[c.type]);
        if (type === 'harvest') b.harvests.push({ id: String(x[c.entry_id]), flush: Number(x[c.flush]) || 0, grams: Number(x[c.grams]) || 0, ts: ts });
        else if (type === 'fruiting') b.fruiting = { id: String(x[c.entry_id]), ts: ts };
        else if (type === 'discard') b.discard = { id: String(x[c.entry_id]), reason: String(x[c.reason]), note: String(x[c.note]), ts: ts };
      }
      Object.keys(bags).forEach(function (k) { bags[k].harvests.sort(function (a, b) { return a.flush - b.flush; }); });
    }
    return reply({ ok: true, found: true, batch: batch, bags: bags });
  } catch (err) {
    return reply({ ok: false, error: String(err) });
  }
}

function batchSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName(BATCH_TAB) || ss.insertSheet(BATCH_TAB);
}

// Row number of the batch in the Batches tab, or -1.
function findBatch(sh, id, batchCol) {
  if (sh.getLastRow() < 2) return -1;
  var ids = sh.getRange(2, batchCol, sh.getLastRow() - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0]).toUpperCase() === id) return i + 2;
  return -1;
}

function isoText(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return String(v || '');
}

// Text that starts like a formula is stored as plain text.
function safe(v) {
  return (typeof v === 'string' && /^[=+\-@]/.test(v)) ? "'" + v : v;
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
