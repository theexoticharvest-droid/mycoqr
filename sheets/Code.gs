/**
 * MycoQR -> Google Sheets receiver.
 *
 * Deploying: Claude sends this folder with clasp from the owner's PC (sheets/.clasp.json, git-ignored):
 *   clasp push --force, then clasp update-deployment <the AKfycb... id in TRACKER_URL> - a new version, same URL.
 *   Change the script here, not in the online editor: a push replaces the whole online project with this folder.
 * By hand (fallback): open the Google Sheet > Extensions > Apps Script, replace the code with this file, Save, then
 *   Deploy > Manage deployments > pencil > Version: New version > Deploy (keeps the URL).
 *   First time only: Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone.
 *
 * Anyone holding the URL can add rows.
 * Tabs: "Grow Room" (one row per batch, added from the label page), "Spores", "Agar", "LC" and "Spawn Run" (one row per
 * spore lot / agar / liquid-culture / grain-spawn batch, added from the app), "Entries" (one row per harvest / fruiting /
 * pinning / discard / contamination check / mix pH / culture progress sent from a phone) and "Rooms" (one row per room
 * per day: the day's average temperature and humidity, sent by the room's ESP sensor or typed in on a phone).
 * Deleted entries are removed again by their id.
 * A spore, agar, LC or spawn batch deleted in the app loses its row and all its Entries rows; Grow Room batches are never deleted.
 */
var TAB = 'Entries';
var BATCH_TAB = 'Grow Room';   // the tab batches are written to (one row per batch)

function doPost(e) {
  var data;
  try { data = JSON.parse(e.postData.contents); } catch (err) { return reply({ ok: false, error: 'bad request' }); }
  if (!data || data.app !== 'mycoqr') return reply({ ok: false, error: 'bad request' });
  // costs and purchases (read-only, passcode needed): no lock, so entries from other phones are not held up
  if (data.action === 'costs') { try { return reply(costsData(data.key)); } catch (err) { return reply({ ok: false, error: String(err) }); } }
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (data.action === 'addBatch') {
      var kind = data.batch && CULTURES[data.batch.kind] ? data.batch.kind : '';
      return reply(kind ? addCulture(kind, data.batch) : addBatch(data.batch || {}));
    }
    if (data.action === 'deleteBatch') {
      return reply(CULTURES[data.kind] ? deleteCulture(data.kind, data.batch) : { ok: false, error: 'only spore, agar, LC and spawn batches can be deleted' });
    }
    if (data.action === 'reading') return reply(addReading(data));   // a room's day average (ESP sensor or a phone)
    if (!data.entries) return reply({ ok: false, error: 'bad request' });

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss.getSheetByName(TAB) || ss.insertSheet(TAB);
    if (sh.getLastRow() === 0) sh.appendRow(data.columns);
    // Values go to the column with their name, so a column added in the sheet never shifts them; a column the app sends
    // that the tab does not have yet (newer app versions) gets its header at the right end.
    var have = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
    var add = data.columns.map(String).filter(function (c) { return have.indexOf(c) < 0; });
    if (add.length) { sh.getRange(1, have.length + 1, 1, add.length).setValues([add]); have = have.concat(add); }
    var pos = data.columns.map(function (c) { return have.indexOf(String(c)); });
    var idCol = have.indexOf('entry_id') + 1 || 1;

    var ids = sh.getLastRow() > 1 ? sh.getRange(2, idCol, sh.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];

    data.entries.forEach(function (en) {
      var target = en.type === 'void' ? en.ref : en.id;
      var at = ids.indexOf(String(target));
      if (en.type === 'void' || en.voided) {
        if (at >= 0) { sh.deleteRow(at + 2); ids.splice(at, 1); }
        return;
      }
      if (at >= 0) {   // resend or flush renumber: only the app's own cells are written, the sheet's other columns stay
        en.row.forEach(function (v, i) { if (pos[i] >= 0) sh.getRange(at + 2, pos[i] + 1).setValue(safe(v)); });
      } else {
        var row = have.map(function () { return ''; });
        en.row.forEach(function (v, i) { if (pos[i] >= 0) row[pos[i]] = safe(v); });
        sh.appendRow(row); ids.push(String(en.id));
      }
    });
    return reply({ ok: true });
  } catch (err) {
    return reply({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

// Batches live in the "Grow Room" tab, one row per batch. Columns are found by their header text
// (case, spaces, line breaks and punctuation ignored), so "Substrate\nWeight(g)" = "substrate weight g".
// Only the columns MycoQR has data for are filled; no columns are added and every other column
// (Days to Fruit, yields, revenue, notes, formulas) is left alone.
// Batches added before 2026-11-16 went to a separate "Batches" tab; lookups still check it.
// field -> [header used only when the tab is brand new and empty, accepted headers]
var BATCH_FIELDS = [
  ['species', 'Species', ['species', 'speciesvariety', 'variety']],
  ['batch', 'Batch #', ['batch', 'batchid', 'batchno']],
  ['inoc', 'Inoculation Date', ['inoculationdate', 'inoculation', 'inoculated', 'inocdate']],
  ['expected', 'Expected Fruit Date', ['expectedfruitdate', 'expectedfruitingdate', 'expectedfruiting']],
  ['days', '', ['daystofruiting']],            // only the old Batches tab; the Grow Room "Days to Fruit" column is not touched
  ['recipe', 'Substrate Type', ['substratetype', 'substrate', 'substraterecipe', 'recipe']],
  ['spawn', 'Spawn Source', ['spawnsource', 'spawn', 'spawnsourcegen']],
  ['bags', 'Bags Inoculated', ['bagsinoculated', 'bags', 'numberofbags', 'noofbags', 'bagcount']],
  ['weight', 'Substrate Weight(g)', ['substrateweightg', 'substrateweight', 'substrateweightgrams', 'substratewt', 'substratewtg']],
  ['added', '', ['addedat']]                    // only the old Batches tab
];
var OLD_BATCH_TAB = 'Batches';
function norm(h) { return String(h).toLowerCase().replace(/[^a-z0-9]/g, ''); }

// Column number (1-based) of each field found in the tab's header row; 0 when the tab has no such column.
function batchColumns(sh, fields) {
  fields = fields || BATCH_FIELDS;
  if (sh.getLastRow() === 0) {   // brand-new empty tab: write a header row
    var heads0 = fields.filter(function (f) { return f[1]; }).map(function (f) { return f[1]; });
    sh.getRange(1, 1, 1, heads0.length).setValues([heads0]);
  }
  var heads = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map(norm);
  var col = {};
  fields.forEach(function (f) {
    var at = -1;
    for (var i = 0; i < f[2].length && at < 0; i++) at = heads.indexOf(f[2][i]);
    col[f[0]] = at + 1;
  });
  return col;
}

// Date object for a yyyy-mm-dd text, so it shows in the sheet's own date format.
function dateOf(iso, plusDays) {
  var p = String(iso || '').split('-');
  if (p.length !== 3) return '';
  return new Date(+p[0], +p[1] - 1, +p[2] + (plusDays || 0), 12);
}

// Add a batch from the label page, or update its details if it is already there.
function addBatch(b) {
  var id = String(b.batch || '').toUpperCase().trim();
  if (!/^[A-Z0-9][A-Z0-9-]*$/.test(id)) return { ok: false, error: 'bad batch id' };
  if (/^(LC|SP|AG|SR)-/.test(id)) return { ok: false, error: 'LC, SP, AG and SR ids belong to cultures and spores, not the Grow Room' };
  var sh = batchSheet(), col = batchColumns(sh);
  if (!col.batch) return { ok: false, error: 'no Batch # column in ' + BATCH_TAB };
  var val = {
    species: safe(String(b.species || '').split('(')[0].trim()),   // "Reishi (G. Lucidum)" -> "Reishi", as in the sheet
    batch: id, inoc: dateOf(b.inoc), expected: dateOf(b.inoc, Number(b.days) || 0),
    recipe: safe(b.recipe || ''), spawn: safe(b.spawn || ''), bags: Number(b.bags) || '', weight: Number(b.weight) || ''
  };
  var at = findBatch(sh, id, col.batch), existed = at > 0;
  if (!existed) at = firstFreeRow(sh, col);
  Object.keys(val).forEach(function (k) { if (col[k]) sh.getRange(at, col[k]).setValue(val[k]); });
  return { ok: true, existed: existed, tab: BATCH_TAB, row: at };
}

// First row under the header with no Batch # and no Species, so a new batch lands right after the
// last one even when formulas or formatting run further down the tab.
function firstFreeRow(sh, col) {
  var last = sh.getLastRow();
  if (last < 2) return 2;
  var a = sh.getRange(2, col.batch, last - 1, 1).getValues();
  var sp = col.species ? sh.getRange(2, col.species, last - 1, 1).getValues() : null;
  for (var i = 0; i < a.length; i++) {
    if (String(a[i][0]).trim() === '' && (!sp || String(sp[i][0]).trim() === '')) return i + 2;
  }
  return last + 1;
}

// GET ?batch=ID -> is the batch registered, and what has been logged for its bags so far.
// GET ?overview=1 -> every recent batch with what has been logged per bag (the app's Today board and Data stats).
// GET ?spores=1 / ?agar=1 / ?lc=1 / ?spawn=1 -> every spore / agar / LC / spawn batch with each unit's log.
// GET ?grow=1 -> every substrate batch, with its harvest totals (the label page's batch numbers and last batch).
// GET ?rooms=1[&days=N] -> each room's daily readings for the last N days (120 if not given).
function doGet(e) {
  try {
    if (e.parameter && e.parameter.overview) return reply(overview());
    if (e.parameter && e.parameter.spores) return reply(cultureList('SR'));
    if (e.parameter && e.parameter.agar) return reply(cultureList('AG'));
    if (e.parameter && e.parameter.lc) return reply(cultureList('LC'));
    if (e.parameter && e.parameter.spawn) return reply(cultureList('SP'));
    if (e.parameter && e.parameter.grow) return reply(growList());
    if (e.parameter && e.parameter.rooms) return reply(readingsList(Number(e.parameter.days) || 120));
    var id = String((e.parameter && e.parameter.batch) || '').toUpperCase().trim();
    if (!id) return reply({ ok: false, error: 'batch missing' });
    var kind = cultureKind(id);
    if (kind) {
      var c = readCulture(kind, id);
      return reply(c ? { ok: true, found: true, batch: c, bags: readEntries(id)[id] || {} } : { ok: true, found: false });
    }
    var batch = readBatch(batchSheet(), id);
    if (!batch) {   // batches added before the move to Grow Room
      var old = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(OLD_BATCH_TAB);
      if (old) batch = readBatch(old, id);
    }
    if (!batch) return reply({ ok: true, found: false });

    var mix = {}, bags = readEntries(id, mix)[id] || {};
    if (mix[id]) batch.mix = mix[id];
    return reply({ ok: true, found: true, batch: batch, bags: bags });
  } catch (err) {
    return reply({ ok: false, error: String(err) });
  }
}

// Entries tab as {batch: {bag: {harvests: [], fruiting, fridge, pinning, discard, contam, checks: [], log: []}}}; one batch only when
// an id is given. Each entry carries the name of the phone that sent it (device), for the app's activity list.
// contam = the bag was found contaminated and kept to watch (type, how bad); checks = later looks at it, or at a bag at risk.
// A row with no bag is about the whole batch: the pH of its substrate mix. mix (an object, optional) gets each batch's latest
// one as {id, ts, ph, device}; those rows stay out of the bags.
function readEntries(id, mix) {
  var all = {};
  var es = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TAB);
  if (!es || es.getLastRow() < 2) return all;
  var rows = es.getRange(1, 1, es.getLastRow(), es.getLastColumn()).getValues();
  var h = rows[0].map(String), c = {};
  ['entry_id', 'timestamp', 'batch', 'bag', 'type', 'flush', 'grams', 'reason', 'note', 'child', 'ml', 'device', 'grade', 'level', 'ph', 'block_g']
    .forEach(function (k) { c[k] = h.indexOf(k); });
  function get(x, k) { return c[k] >= 0 ? x[c[k]] : ''; }
  for (var i = 1; i < rows.length; i++) {
    var x = rows[i], bid = String(x[c.batch]).toUpperCase();
    if (!bid || (id && bid !== id)) continue;
    var bag = String(x[c.bag]).toUpperCase(), eid = String(x[c.entry_id]);
    var ts = x[c.timestamp] instanceof Date ? x[c.timestamp].toISOString() : String(x[c.timestamp]);
    var type = String(x[c.type]), device = String(get(x, 'device'));
    if (!bag) {   // the whole batch: its mix pH, latest first
      var ph = get(x, 'ph');
      if (type === 'mix' && mix && ph !== '' && isFinite(Number(ph)) && (!mix[bid] || ts > mix[bid].ts)) mix[bid] = { id: eid, ts: ts, ph: Number(ph), device: device };
      continue;
    }
    var bags = all[bid] || (all[bid] = {});
    var b = bags[bag] || (bags[bag] = { harvests: [], fruiting: null, fridge: null, pinning: null, discard: null, contam: null, checks: [], log: [] });
    if (cultureKind(bid)) {   // spores / agar / liquid culture / spawn: every entry, oldest first
      b.log.push({ id: eid, ts: ts, type: type, reason: String(get(x, 'reason')), note: String(get(x, 'note')),
                   child: String(get(x, 'child')), ml: Number(get(x, 'ml')) || 0, grams: Number(get(x, 'grams')) || 0, device: device });
    }
    if (type === 'harvest') b.harvests.push({ id: eid, flush: Number(x[c.flush]) || 0, grams: Number(x[c.grams]) || 0, grade: String(get(x, 'grade')), ts: ts, device: device });
    else if (type === 'fruiting') b.fruiting = { id: eid, ts: ts, device: device };
    else if (type === 'fridge') { if (!b.fridge || ts > b.fridge.ts) b.fridge = { id: eid, ts: ts, device: device }; }   // waiting as stock in the fridge (2026-12-13)
    else if (type === 'pinning') b.pinning = { id: eid, ts: ts, device: device };
    else if (type === 'discard') b.discard = { id: eid, reason: String(x[c.reason]), note: String(x[c.note]), ts: ts, device: device,
                                              block: Number(get(x, 'block_g')) || 0 };   // the block's weight when it went, bags sent to fruiting only (2026-12-16)
    else if (type === 'contam') { if (!b.contam || ts > b.contam.ts) b.contam = { id: eid, ts: ts, reason: String(get(x, 'reason')), level: String(get(x, 'level')), note: String(get(x, 'note')), device: device }; }
    else if (type === 'check') b.checks.push({ id: eid, ts: ts, reason: String(get(x, 'reason')), note: String(get(x, 'note')), device: device });
  }
  Object.keys(all).forEach(function (k) {
    Object.keys(all[k]).forEach(function (g) {
      all[k][g].harvests.sort(function (a, b) { return a.flush - b.flush; });
      all[k][g].log.sort(function (a, b) { return a.ts < b.ts ? -1 : 1; });
      all[k][g].checks.sort(function (a, b) { return a.ts < b.ts ? -1 : 1; });
    });
  });
  return all;
}

// Every batch inoculated in the last OVERVIEW_DAYS days (Grow Room first, then the old Batches tab)
// with its bags' entries. Read-only. A batch # that appears on several rows is taken from its first row.
var OVERVIEW_DAYS = 180;
function overview() {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), list = [], seen = {};
  var oldest = new Date().getTime() - OVERVIEW_DAYS * 86400000;
  [ss.getSheetByName(BATCH_TAB), ss.getSheetByName(OLD_BATCH_TAB)].forEach(function (sh) {
    if (!sh || sh.getLastRow() < 2) return;
    var col = batchColumns(sh);
    if (!col.batch || !col.inoc) return;
    var rows = sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues();
    rows.forEach(function (r) {
      function cell(k) { return col[k] ? r[col[k] - 1] : ''; }
      var id = String(cell('batch')).toUpperCase().trim();
      if (!/^[A-Z0-9][A-Z0-9-]*$/.test(id) || seen[id]) return;
      var inoc = cell('inoc'), exp = cell('expected'), days = Number(cell('days')) || 0;
      var iso = isoText(inoc);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return;                       // no usable inoculation date
      var when = inoc instanceof Date ? inoc.getTime() : new Date(iso).getTime();
      if (when < oldest) return;
      if (!days && inoc instanceof Date && exp instanceof Date) days = Math.round((exp - inoc) / 86400000);
      seen[id] = 1;
      // recipe and substrate weight per bag: the app's Data tab works out biological efficiency from them
      list.push({ batch: id, species: String(cell('species')).trim(), inoc: iso, days: days,
                  spawn: String(cell('spawn')), bags: Number(cell('bags')) || 0,
                  recipe: String(cell('recipe') || ''), weight: Number(cell('weight')) || 0 });
    });
  });
  var mix = {}, entries = readEntries('', mix), bags = {};
  list.forEach(function (b) { if (entries[b.batch]) bags[b.batch] = entries[b.batch]; if (mix[b.batch]) b.mix = mix[b.batch]; });
  return { ok: true, batches: list, bags: bags };
}

// Every substrate batch in Grow Room (then the old Batches tab), any age, with what the phones logged:
// grams harvested, bags harvested and bags discarded. The label page numbers the next batch from this list
// and shows the last batch of the species picked. Read-only.
function growList() {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), list = [], seen = {}, entries = readEntries();
  [ss.getSheetByName(BATCH_TAB), ss.getSheetByName(OLD_BATCH_TAB)].forEach(function (sh) {
    if (!sh || sh.getLastRow() < 2) return;
    var col = batchColumns(sh);
    if (!col.batch) return;
    sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues().forEach(function (r) {
      function cell(k) { return col[k] ? r[col[k] - 1] : ''; }
      var id = String(cell('batch')).toUpperCase().trim();
      if (!/^[A-Z0-9][A-Z0-9-]*$/.test(id) || seen[id] || cultureKind(id)) return;
      seen[id] = 1;
      var inoc = cell('inoc'), exp = cell('expected'), days = Number(cell('days')) || 0;
      if (!days && inoc instanceof Date && exp instanceof Date) days = Math.round((exp - inoc) / 86400000);
      var g = 0, harvested = 0, discarded = 0, bags = entries[id] || {};
      Object.keys(bags).forEach(function (u) {
        var h = bags[u].harvests.reduce(function (s, x) { return s + x.grams; }, 0);
        g += h; if (h > 0) harvested++;
        if (bags[u].discard && !/^finished/i.test(bags[u].discard.reason)) discarded++;   // "Finished - spent" is not a loss
      });
      list.push({ batch: id, species: String(cell('species')).trim(), inoc: isoText(inoc), days: days, spawn: String(cell('spawn') || ''),
                  bags: Number(cell('bags')) || 0, recipe: String(cell('recipe') || ''), weight: Number(cell('weight')) || 0,
                  grams: Math.round(g), harvested: harvested, discarded: discarded });
    });
  });
  return { ok: true, batches: list };
}

// ---------- Cultures: spores (SR), agar (AG), liquid culture (LC) and spawn run (SP) ----------
// One row per batch in the "Spores" / "Agar" / "LC" / "Spawn Run" tab. Like Grow Room: columns found by header text, only these
// filled, nothing else touched; a brand-new tab gets the header row below. "Parent" is the plate, jar or bag
// (or free text such as a supplier) the batch was made from - the app links them up as the lineage.
// Spores: one row per lot of prints, swabs or syringes taken on one day ("From" is the bag they came from, or a supplier).
var SR_TAB = 'Spores', AG_TAB = 'Agar', LC_TAB = 'LC', SP_TAB = 'Spawn Run';
var SR_FIELDS = [
  ['species', 'Species', ['species', 'speciesvariety', 'variety', 'strain']],
  ['batch', 'Spore #', ['spore', 'sporeid', 'sporeno', 'batch', 'batchid', 'batchno', 'id']],
  ['inoc', 'Date Taken', ['datetaken', 'taken', 'date', 'startdate', 'made']],
  ['recipe', 'Type', ['type', 'sporetype', 'kind']],
  ['bags', 'Count', ['count', 'items', 'units', 'number', 'qty']],
  ['spawn', 'From', ['from', 'source', 'parent', 'takenfrom']],
  ['stored', 'Kept In', ['keptin', 'stored', 'storage', 'where', 'location']],
  ['notes', 'Notes', ['notes', 'note']]
];
var AG_FIELDS = [
  ['species', 'Species', ['species', 'speciesvariety', 'variety', 'strain']],
  ['batch', 'Batch #', ['batch', 'batchid', 'batchno', 'agarid', 'plateid', 'id']],
  ['inoc', 'Start Date', ['startdate', 'poured', 'pourdate', 'inoculationdate', 'inoculated', 'inoculation', 'date', 'started']],
  ['expected', 'Expected Ready Date', ['expectedreadydate', 'readydate', 'expectedready']],
  ['bags', 'Plates', ['plates', 'units', 'platecount', 'noofplates', 'numberofplates']],
  ['spawn', 'Parent', ['parent', 'source', 'culturesource', 'from']],
  ['gen', 'Generation', ['generation', 'gen']],
  ['recipe', 'Medium', ['medium', 'media', 'agarmedium', 'recipe']],
  ['notes', 'Notes', ['notes', 'note']]
];
var LC_FIELDS = [   // header order for a new tab follows the spec: Species, Batch #, Start Date, ...
  ['species', 'Species', ['species', 'speciesvariety', 'variety', 'strain']],
  ['batch', 'Batch #', ['batch', 'batchid', 'batchno', 'lc', 'lcid', 'lcno', 'id']],
  ['inoc', 'Start Date', ['startdate', 'inoculationdate', 'inoculated', 'inoculation', 'date', 'started']],
  ['expected', 'Expected Ready Date', ['expectedreadydate', 'readydate', 'expectedready']],
  ['bags', 'Units', ['units', 'jars', 'jarcount', 'containers', 'noofjars']],
  ['spawn', 'Parent', ['parent', 'source', 'culturesource', 'from']],
  ['gen', 'Generation', ['generation', 'gen']],
  ['recipe', 'Medium', ['medium', 'recipe', 'media', 'lcrecipe']],
  ['volume', 'Volume per Unit (ml)', ['volumeperunitml', 'volumeperjarml', 'volumeml', 'volume', 'mlperjar']],
  ['notes', 'Notes', ['notes', 'note']]
];
var SP_FIELDS = [
  ['species', 'Species', ['species', 'speciesvariety', 'variety', 'strain']],
  ['batch', 'Batch #', ['batch', 'batchid', 'batchno', 'spawnid', 'spawnno', 'spid', 'spno', 'id']],
  ['inoc', 'Inoculation Date', ['inoculationdate', 'inoculated', 'inoculation', 'startdate', 'date', 'started']],
  ['expected', 'Expected Ready Date', ['expectedreadydate', 'readydate', 'expectedready', 'expectedcolonised', 'expectedcolonized']],
  ['bags', 'Bags', ['bags', 'units', 'bagcount', 'noofbags', 'numberofbags', 'jars']],
  ['spawn', 'Parent', ['parent', 'source', 'from', 'parentlc', 'lcjar', 'lc', 'spawnsource']],
  ['gen', 'Generation', ['generation', 'gen']],
  ['recipe', 'Grain', ['grain', 'graintype', 'medium', 'recipe']],
  ['weight', 'Grain per Bag (g)', ['grainperbagg', 'grainperbag', 'grainweightperbagg', 'grainweightperbag', 'grainweightg', 'grainweight', 'weightperbagg', 'weightg', 'weight']],
  ['notes', 'Notes', ['notes', 'note']]
];
var CULTURES = { SR: { tab: SR_TAB, fields: SR_FIELDS }, AG: { tab: AG_TAB, fields: AG_FIELDS }, LC: { tab: LC_TAB, fields: LC_FIELDS },
                 SP: { tab: SP_TAB, fields: SP_FIELDS } };
// 'SR' / 'AG' / 'LC' / 'SP' for a spore or culture id (SR-LM-26-R01, AG-LM-26-A01, LC-KO-26-L01, SP-LM-26-S01-03), '' for a substrate batch
function cultureKind(id) { var m = /^(AG|LC|SP|SR)-/.exec(String(id || '').toUpperCase()); return m ? m[1] : ''; }
function cultureSheet(kind) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName(CULTURES[kind].tab) || ss.insertSheet(CULTURES[kind].tab);
}
function addCulture(kind, b) {
  var C = CULTURES[kind], id = String(b.batch || '').toUpperCase().trim();
  if (!new RegExp('^' + kind + '-[A-Z0-9-]+$').test(id)) return { ok: false, error: 'bad ' + kind + ' id' };
  var sh = cultureSheet(kind), col = batchColumns(sh, C.fields);
  if (!col.batch) return { ok: false, error: 'no Batch # column in ' + C.tab };
  var val = {
    batch: id, species: safe(String(b.species || '').split('(')[0].trim()), inoc: dateOf(b.inoc),
    expected: dateOf(b.inoc, Number(b.days) || 0), recipe: safe(b.recipe || ''), volume: Number(b.volume) || '',
    weight: Number(b.weight) || '', bags: Number(b.bags) || '', spawn: safe(b.spawn || ''), gen: safe(b.gen || ''),
    notes: safe(b.notes || ''), stored: safe(b.stored || '')
  };
  var at = findBatch(sh, id, col.batch), existed = at > 0;
  if (!existed) at = firstFreeRow(sh, col);
  Object.keys(val).forEach(function (k) {
    if (!col[k]) return;
    if ((k === 'notes' || k === 'stored') && existed && !val[k]) return;   // never blank a note typed in the sheet
    sh.getRange(at, col[k]).setValue(val[k]);
  });
  return { ok: true, existed: existed, tab: C.tab, row: at };
}
function cultureRow(kind, col, r, id) {
  function cell(k) { return col[k] ? r[col[k] - 1] : ''; }
  var inoc = cell('inoc'), exp = cell('expected'), days = 0;
  if (inoc instanceof Date && exp instanceof Date) days = Math.round((exp - inoc) / 86400000);
  return { batch: id, kind: kind, species: String(cell('species')).trim(), inoc: isoText(inoc), days: days,
           recipe: String(cell('recipe') || ''), volume: Number(cell('volume')) || 0, weight: Number(cell('weight')) || 0,
           bags: Number(cell('bags')) || 0, spawn: String(cell('spawn') || ''), gen: String(cell('gen') || ''),
           notes: String(cell('notes') || ''), stored: String(cell('stored') || '') };
}
function readCulture(kind, id) {
  var C = CULTURES[kind], sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(C.tab);
  if (!sh || sh.getLastRow() < 2) return null;
  var col = batchColumns(sh, C.fields);
  if (!col.batch) return null;
  var at = findBatch(sh, id, col.batch);
  if (at < 0) return null;
  return cultureRow(kind, col, sh.getRange(at, 1, 1, sh.getLastColumn()).getValues()[0], id);
}
// Delete an agar / LC / spawn batch (one added by mistake): every row with its Batch # in its tab and
// every Entries row for its plates / jars / bags. Bottom-up so row numbers stay right. -> {ok, rows, entries}
function deleteCulture(kind, id) {
  id = String(id || '').toUpperCase().trim();
  if (!new RegExp('^' + kind + '-[A-Z0-9-]+$').test(id) || /-\d{1,3}$/.test(id)) return { ok: false, error: 'bad ' + kind + ' batch id' };
  var ss = SpreadsheetApp.getActiveSpreadsheet(), rows = 0, entries = 0;
  var sh = ss.getSheetByName(CULTURES[kind].tab);
  if (sh && sh.getLastRow() >= 2) {
    var col = batchColumns(sh, CULTURES[kind].fields);
    if (col.batch) {
      var ids = sh.getRange(2, col.batch, sh.getLastRow() - 1, 1).getValues();
      for (var i = ids.length - 1; i >= 0; i--) if (String(ids[i][0]).toUpperCase().trim() === id) { sh.deleteRow(i + 2); rows++; }
    }
  }
  var es = ss.getSheetByName(TAB);
  if (es && es.getLastRow() >= 2) {
    var c = es.getRange(1, 1, 1, es.getLastColumn()).getValues()[0].map(String).indexOf('batch');
    if (c >= 0) {
      var b = es.getRange(2, c + 1, es.getLastRow() - 1, 1).getValues();
      for (var j = b.length - 1; j >= 0; j--) if (String(b[j][0]).toUpperCase().trim() === id) { es.deleteRow(j + 2); entries++; }
    }
  }
  return { ok: true, rows: rows, entries: entries };
}
// GET ?agar=1 / ?lc=1 / ?spawn=1 -> every batch of that kind (newest first) with each unit's log. Read-only.
function cultureList(kind) {
  var C = CULTURES[kind], sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(C.tab), list = [], seen = {};
  var re = new RegExp('^' + kind + '-[A-Z0-9-]+$');
  if (sh && sh.getLastRow() >= 2) {
    var col = batchColumns(sh, C.fields);
    if (col.batch) {
      sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues().forEach(function (r) {
        var id = String(r[col.batch - 1]).toUpperCase().trim();
        if (!re.test(id) || seen[id]) return;
        seen[id] = 1;
        list.push(cultureRow(kind, col, r, id));
      });
    }
  }
  list.sort(function (a, b) { return a.inoc < b.inoc ? 1 : a.inoc > b.inoc ? -1 : 0; });
  var entries = readEntries(), bags = {};
  list.forEach(function (b) { if (entries[b.batch]) bags[b.batch] = entries[b.batch]; });
  return { ok: true, batches: list, bags: bags };
}

function batchSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName(BATCH_TAB) || ss.insertSheet(BATCH_TAB);
}

// ---------- Costs and ingredient lots: the owner's other workbook ----------
// The "Mycology Tracker" workbook holds the cost model (Unit Economics tab: rates and per-unit costs) and every purchase
// (Expenses tab). This script reads both for the app - only when the phone gives the passcode, because this script's
// address is public. One-time setup, in this script's Project Settings > Script properties (not in this file, which is public):
//   MYCOLOGY_SHEET_ID  the id in that workbook's address (between /d/ and /edit)
//   COSTS_PASSCODE     any passcode (8 characters or more); typed once per phone in the app's Settings
// POST {app: 'mycoqr', action: 'costs', key} -> {ok, rates: [{label, values}], purchases: [{d, item, vendor, qty, cost, extra, total}]}
// Wrong passcodes are counted: 20 in an hour lock the costs for that hour.
function costsData(key) {
  var P = PropertiesService.getScriptProperties(), want = P.getProperty('COSTS_PASSCODE') || '', sid = P.getProperty('MYCOLOGY_SHEET_ID') || '';
  if (!want || !sid) return { ok: false, error: 'setup', missing: [want ? '' : 'COSTS_PASSCODE', sid ? '' : 'MYCOLOGY_SHEET_ID'].filter(String) };
  var cache = CacheService.getScriptCache(), fails = Number(cache.get('costsFails')) || 0;
  if (fails >= 20) return { ok: false, error: 'locked' };
  if (String(key || '') !== want) { cache.put('costsFails', String(fails + 1), 3600); Utilities.sleep(1000); return { ok: false, error: 'passcode' }; }
  var ss;
  try { ss = SpreadsheetApp.openById(String(sid).trim()); } catch (err) { return { ok: false, error: 'open', detail: String(err).slice(0, 200) }; }
  return { ok: true, rates: costRows(tabLike(ss, 'Unit Economics')), purchases: purchaseRows(tabLike(ss, 'Expenses')) };
}
// a tab by its name, spaces and case aside ("Inventory " = "inventory")
function tabLike(ss, name) {
  return ss.getSheets().filter(function (s) { return norm(s.getName()) === norm(name); })[0] || null;
}
// every label in the cost model with the numbers right of it, as {label, values}: "Pellets Rate (₹/kg)" -> [60],
// "All-In Batch Cost (1.0 kg Spawn)" -> [in-house 38%, in-house 32%, vendor, target]
function costRows(sh) {
  var out = [];
  if (!sh || sh.getLastRow() < 1) return out;
  sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues().forEach(function (r) {
    var cur = null;
    r.forEach(function (v) {
      if (typeof v === 'number') { if (cur) cur.values.push(Math.round(v * 10000) / 10000); }
      else if (v instanceof Date) cur = null;
      else if (String(v).trim()) { if (cur && cur.values.length) out.push(cur); cur = { label: String(v).trim().slice(0, 80), values: [] }; }
    });
    if (cur && cur.values.length) out.push(cur);
  });
  return out.slice(0, 300);
}
// the purchase log: date, item, vendor, quantity as typed ("25kg", "200+200"), cost, shipping and total. Who paid is left out.
function purchaseRows(sh) {
  var out = [];
  if (!sh || sh.getLastRow() < 2) return out;
  var n = sh.getLastRow(), w = sh.getLastColumn(), vals = sh.getRange(1, 1, n, w).getValues(), disp = sh.getRange(1, 1, n, w).getDisplayValues();
  var head = vals[0].map(norm), col = {};
  [['d', 'date'], ['item', 'item'], ['vendor', 'vendor'], ['qty', 'qty'], ['cost', 'cost'], ['extra', 'addcost'], ['total', 'total']].forEach(function (k) {
    col[k[0]] = -1;
    for (var i = 0; i < head.length && col[k[0]] < 0; i++) if (head[i].indexOf(k[1]) === 0) col[k[0]] = i;
  });
  if (col.item < 0) return out;
  function num(row, k) { var v = col[k] >= 0 ? row[col[k]] : ''; return typeof v === 'number' ? Math.round(v * 100) / 100 : ''; }
  for (var r = 1; r < n; r++) {
    var item = String(vals[r][col.item] || '').trim();
    if (!item) continue;
    var d = col.d >= 0 ? vals[r][col.d] : '';
    out.push({ d: d instanceof Date ? Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd') : '', item: item.slice(0, 80),
               vendor: col.vendor >= 0 ? String(vals[r][col.vendor] || '').trim().slice(0, 40) : '', qty: col.qty >= 0 ? String(disp[r][col.qty] || '').trim().slice(0, 20) : '',
               cost: num(vals[r], 'cost'), extra: num(vals[r], 'extra'), total: num(vals[r], 'total') });
  }
  return out;
}

// ---------- Rooms: one row per room per day ----------
// A room's ESP sensor sends the day's average once a day (POST, JSON):
//   {"app": "mycoqr", "action": "reading", "room": "Fruiting", "date": "2026-12-05", "temp": 21.4, "rh": 88,
//    "co2": 900, "tmin": 19.8, "tmax": 23.1, "source": "esp-fruiting"}
// Only app, action, room and one of temp / rh / co2 are needed. date = the day the average is for (yyyy-mm-dd); without it
// the day the reading arrives (the script's time zone). A second reading for the same room and day updates that row.
// A phone sends the same for a room with no sensor (source = the phone's name). Columns found by header text, as elsewhere.
var ROOM_TAB = 'Rooms';
var ROOM_FIELDS = [
  ['date', 'Date', ['date', 'day']],
  ['room', 'Room', ['room']],
  ['temp', 'Temp (C)', ['tempc', 'temp', 'temperature', 'temperaturec', 'avgtemp', 'avgtempc']],
  ['rh', 'Humidity (%)', ['humidity', 'rh', 'humidityrh', 'avghumidity']],
  ['co2', 'CO2 (ppm)', ['co2ppm', 'co2']],
  ['tmin', 'Temp Low (C)', ['templowc', 'templow', 'mintemp', 'tempmin', 'mintempc']],
  ['tmax', 'Temp High (C)', ['temphighc', 'temphigh', 'maxtemp', 'tempmax', 'maxtempc']],
  ['source', 'Source', ['source', 'device', 'sensor']],
  ['at', 'Received', ['received', 'updated', 'receivedat']]
];
function addReading(r) {
  var room = String(r.room || '').trim().slice(0, 40);
  if (!room) return { ok: false, error: 'room missing' };
  var date = /^\d{4}-\d{2}-\d{2}$/.test(String(r.date || '')) ? String(r.date) : Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  function n(v, lo, hi) { var x = Number(v); return v === '' || v == null || !isFinite(x) || x < lo || x > hi ? '' : Math.round(x * 10) / 10; }
  var val = { date: dateOf(date), room: safe(room), temp: n(r.temp, -30, 70), rh: n(r.rh, 0, 100), co2: n(r.co2, 0, 50000),
              tmin: n(r.tmin, -30, 70), tmax: n(r.tmax, -30, 70), source: safe(String(r.source || '').slice(0, 40)), at: new Date() };
  if (val.temp === '' && val.rh === '' && val.co2 === '') return { ok: false, error: 'no temp, rh or co2' };
  var ss = SpreadsheetApp.getActiveSpreadsheet(), sh = ss.getSheetByName(ROOM_TAB) || ss.insertSheet(ROOM_TAB);
  var col = batchColumns(sh, ROOM_FIELDS);
  if (!col.date || !col.room) return { ok: false, error: 'no Date or Room column in ' + ROOM_TAB };
  var at = -1;
  if (sh.getLastRow() >= 2) {
    var rows = sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues();
    for (var i = rows.length - 1; i >= 0 && at < 0; i--) {
      if (isoText(rows[i][col.date - 1]) === date && String(rows[i][col.room - 1]).trim().toLowerCase() === room.toLowerCase()) at = i + 2;
    }
  }
  var existed = at > 0;
  if (!existed) at = Math.max(sh.getLastRow() + 1, 2);
  Object.keys(val).forEach(function (k) { if (col[k] && (val[k] !== '' || !existed)) sh.getRange(at, col[k]).setValue(val[k]); });
  return { ok: true, existed: existed, row: at, date: date, room: room };
}
// GET ?rooms=1 -> {ok, readings: [{date, room, temp, rh, co2, tmin, tmax, source}]}, oldest first. Read-only.
function readingsList(days) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(ROOM_TAB), list = [];
  if (sh && sh.getLastRow() >= 2) {
    var col = batchColumns(sh, ROOM_FIELDS), oldest = Utilities.formatDate(new Date(Date.now() - days * 86400000), Session.getScriptTimeZone(), 'yyyy-MM-dd');
    if (col.date && col.room) {
      sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues().forEach(function (r) {
        function cell(k) { return col[k] ? r[col[k] - 1] : ''; }
        function num(k) { var v = cell(k); return v === '' || v == null || !isFinite(Number(v)) ? null : Number(v); }
        var date = isoText(cell('date')), room = String(cell('room')).trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !room || date < oldest) return;
        list.push({ date: date, room: room, temp: num('temp'), rh: num('rh'), co2: num('co2'), tmin: num('tmin'), tmax: num('tmax'), source: String(cell('source') || '') });
      });
    }
  }
  list.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  return { ok: true, readings: list };
}

// The batch's details from a tab, or null if it is not there.
function readBatch(sh, id) {
  if (sh.getLastRow() < 2) return null;
  var col = batchColumns(sh);
  if (!col.batch) return null;
  var at = findBatch(sh, id, col.batch);
  if (at < 0) return null;
  var r = sh.getRange(at, 1, 1, sh.getLastColumn()).getValues()[0];
  function cell(k) { return col[k] ? r[col[k] - 1] : ''; }
  var inoc = cell('inoc'), exp = cell('expected'), days = Number(cell('days')) || 0;
  if (!days && inoc instanceof Date && exp instanceof Date) days = Math.round((exp - inoc) / 86400000);
  return { batch: id, species: String(cell('species')).trim(), inoc: isoText(inoc), days: days, spawn: String(cell('spawn')),
           bags: Number(cell('bags')) || 0, recipe: String(cell('recipe') || ''), weight: Number(cell('weight')) || 0 };
}

// Row number of the batch in a tab, or -1.
function findBatch(sh, id, batchCol) {
  if (sh.getLastRow() < 2) return -1;
  var ids = sh.getRange(2, batchCol, sh.getLastRow() - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0]).toUpperCase().trim() === id) return i + 2;
  return -1;
}

function isoText(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return String(v || '').replace(/^'/, '');
}

// Text that starts like a formula is stored as plain text.
function safe(v) {
  return (typeof v === 'string' && /^[=+\-@]/.test(v)) ? "'" + v : v;
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
