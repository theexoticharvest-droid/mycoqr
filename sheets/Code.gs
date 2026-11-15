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
var BATCH_COLS = ['batch', 'species', 'inoculation', 'days_to_fruiting', 'spawn', 'bags', 'added_at', 'substrate_type'];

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

// Add a batch from the label page, or update its details if it is already there.
function addBatch(b) {
  var id = String(b.batch || '').toUpperCase().trim();
  if (!/^[A-Z0-9][A-Z0-9-]*$/.test(id)) return { ok: false, error: 'bad batch id' };
  var sh = batchSheet();
  var row = [id, b.species || '', b.inoc || '', Number(b.days) || 0, b.spawn || '', Number(b.bags) || 0, new Date(), b.recipe || ''].map(safe);
  row[2] = "'" + String(b.inoc || '');   // keep the date as typed text (yyyy-mm-dd)
  var at = findBatch(sh, id);
  if (at > 0) {
    row[6] = sh.getRange(at, 7).getValue();   // keep the first added_at
    sh.getRange(at, 1, 1, row.length).setValues([row]);
    return { ok: true, existed: true };
  }
  sh.appendRow(row);
  return { ok: true, existed: false };
}

// GET ?batch=ID -> is the batch registered, and what has been logged for its bags so far.
function doGet(e) {
  try {
    var id = String((e.parameter && e.parameter.batch) || '').toUpperCase().trim();
    if (!id) return reply({ ok: false, error: 'batch missing' });
    var sh = batchSheet();
    var at = findBatch(sh, id);
    if (at < 0) return reply({ ok: true, found: false });
    var r = sh.getRange(at, 1, 1, BATCH_COLS.length).getValues()[0];
    var batch = { batch: id, species: String(r[1]), inoc: isoText(r[2]), days: Number(r[3]) || 0, spawn: String(r[4]), bags: Number(r[5]) || 0, recipe: String(r[7] || '') };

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
  var sh = ss.getSheetByName(BATCH_TAB) || ss.insertSheet(BATCH_TAB);
  if (sh.getLastRow() === 0) sh.appendRow(BATCH_COLS);
  else if (sh.getRange(1, BATCH_COLS.length).getValue() === '') sh.getRange(1, 1, 1, BATCH_COLS.length).setValues([BATCH_COLS]);   // tab made before a column was added
  return sh;
}

// Row number of the batch in the Batches tab, or -1.
function findBatch(sh, id) {
  if (sh.getLastRow() < 2) return -1;
  var ids = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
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
