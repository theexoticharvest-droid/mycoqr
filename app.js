/* MycoQR - scan a substrate bag, log harvest weight or discard it; track liquid cultures (LC jars) and
   spawn runs (grain bags) the same way, linked parent -> child.
   Batches must exist in the tracker (Google Sheet). Entries are kept on the phone and sent to the tracker;
   a batch leaves the phone a while after it is fully sent (Settings). */
(function () {
  'use strict';

  var $ = function (s) { return document.querySelector(s); };
  var MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  var REASONS = ['Contam - green mould', 'Contam - bacterial', 'Contam - cobweb', 'Contam - other', 'Stall', 'Finished - spent', 'Other'];

  // ---------- storage ----------
  function load(k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }
  function save(k, v) { localStorage.setItem(k, JSON.stringify(v)); }
  // id -> {species, inoc, days, spawn, bags, status, seenAt, syncedAt}
  // status: 'ok' = confirmed in the tracker, 'unchecked' = scanned offline, 'missing' = tracker says it does not exist
  var batches = load('mq_batches', {});
  var events = load('mq_events', []);     // {id, ts, bag, batch, type, grams, flush, reason, note, device, voided, synced}
  var cfg = load('mq_cfg', {});
  if (cfg.removeHours == null) cfg.removeHours = 24;   // 0 = keep batches on the phone
  if (!cfg.theme) cfg.theme = 'light';
  var remote = {};   // batch id -> {bag id -> {harvests, fruiting, discard}} as last read from the tracker (not stored)
  // Google Sheets tracker (Apps Script web app). Built in so phones need no setup; change here if redeployed.
  var TRACKER_URL = 'https://script.google.com/macros/s/AKfycbwfLHzk_PuJ6jg2eHLCgG_A_QxPE2lH_K8tjVcDEoHnPRFIgH1Nd92xH8c3sKLU7cbc/exec';
  function persist() { save('mq_batches', batches); save('mq_events', events); }
  // Alerts: every recent batch as the tracker knows it, kept so alerts still show with no signal.
  // {at, batches: [{batch, species, inoc, days, spawn, bags}], bags: {batch: {bag: {harvests, fruiting, discard}}}}
  var overview = load('mq_overview', null), overviewOld = false, overviewBusy = false;
  // Days of slack before a bag is flagged. Per-species timings (flush window, left-over gap) are in defaults.js.
  var ALERT = { fruitGap: 7,     // past the expected fruiting date and still not sent to fruiting
                flushGap: 7,     // past the end of the flush window (or the last harvest) and still not discarded
                windowDays: 180,     // batches inoculated longer ago than this are ignored
                spawnGap: 7,         // spawn bag past its expected ready date and still not fully colonised
                spawnUseGap: 14,     // spawn bag fully colonised this long ago and not used
                spawnLeftGap: 7 };   // spawn bag part used and left this long since the last use

  // ---------- helpers ----------
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function fmtDate(iso) {
    if (!iso) return '-';
    var d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) : new Date(iso);
    if (isNaN(d)) return '-';
    return pad(d.getDate()) + '-' + MONTHS[d.getMonth()] + '-' + String(d.getFullYear()).slice(2);
  }
  function localIso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function daysSince(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return null;
    var d = new Date(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
    var t = new Date(); t.setHours(0, 0, 0, 0);
    return Math.round((t - d) / 86400000);
  }
  function grams(g) { return (Math.round(g * 10) / 10) + ' g'; }
  function batchOf(bag) { return bag.replace(/-\d+$/, ''); }
  // 'LC' (liquid culture) or 'SP' (spawn run) for a culture batch or unit id, '' for substrate
  function kindOf(id) { var m = /^(LC|SP)-/.exec(String(id || '')); return m ? m[1] : ''; }
  function isCulture(id) { return !!kindOf(id); }
  function isUnitId(id) { return /-\d{1,3}$/.test(id); }
  function onView(v) { var el = $('#v-' + v); return !!el && el.classList.contains('on'); }
  function bagNo(bag) { var m = /-(\d+)$/.exec(bag); return m ? parseInt(m[1], 10) : 0; }

  var toastTimer;
  function toast(msg) {
    var t = $('#toast'); t.textContent = msg; t.classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove('on'); }, 2600);
  }

  // ---------- QR payload ----------
  // Label payload: MQR1|bag id|bag count|species|inoculation (yyyy-mm-dd)|days to fruiting|spawn
  // A bare bag id (LM-26-B02-01) is also accepted.
  function parseCode(text) {
    text = String(text || '').trim();
    var info = null, bag = text;
    if (text.indexOf('MQR2|') === 0) {   // AG / LC / SP: MQR2|kind|unit|count|species|start|days|parent|gen
      var q = text.split('|');
      bag = q[2] || '';
      info = { kind: q[1] || '', bags: parseInt(q[3], 10) || 0, species: q[4] || '', inoc: q[5] || '', days: parseInt(q[6], 10) || 0, spawn: q[7] || '', gen: q[8] || '' };
    } else if (text.indexOf('MQR1|') === 0) {
      var p = text.split('|');
      bag = p[1] || '';
      info = { bags: parseInt(p[2], 10) || 0, species: p[3] || '', inoc: p[4] || '', days: parseInt(p[5], 10) || 0, spawn: p[6] || '' };
    }
    bag = bag.toUpperCase().replace(/\s+/g, '');
    if (!/^[A-Z0-9][A-Z0-9-]*-\d{1,3}$/.test(bag) || bag.length > 40) return null;
    return { bag: bag, batch: batchOf(bag), info: info };
  }

  function applyInfo(b, info) {
    if (info) { b.species = info.species; b.inoc = info.inoc; b.days = info.days; b.spawn = info.spawn; b.bags = Math.max(b.bags || 0, info.bags);
                if (info.kind) b.kind = info.kind; if (info.gen) b.gen = info.gen; }
  }

  // ---------- tracker lookup ----------
  // GET ?batch=ID -> {ok, found, batch:{...}, bags:{...}}
  function lookup(id) {
    return fetch(TRACKER_URL + '?batch=' + encodeURIComponent(id), { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (j) { if (!j || !j.ok) throw new Error('bad reply'); return j; });
  }
  // Store what the tracker said about a batch. Returns true if it exists there.
  function takeLookup(id, j) {
    if (!j.found) {
      if (batches[id]) { batches[id].status = 'missing'; persist(); }
      return false;
    }
    var b = batches[id] || {};
    var wasOk = b.status === 'ok';
    b.species = j.batch.species || b.species || ''; b.inoc = j.batch.inoc || b.inoc || '';
    b.days = j.batch.days || b.days || 0; b.spawn = j.batch.spawn || b.spawn || '';
    b.bags = Math.max(j.batch.bags || 0, b.bags || 0);
    ['kind', 'recipe', 'volume', 'weight', 'gen', 'notes'].forEach(function (k) { if (j.batch[k] != null && j.batch[k] !== '') b[k] = j.batch[k]; });
    b.status = 'ok'; b.seenAt = b.seenAt || Date.now();
    batches[id] = b;
    remote[id] = j.bags || {};
    if (!wasOk) renumberBatch(id);   // flushes logged offline follow on from what the tracker already has
    persist();
    return true;
  }

  var looking = false;
  function openCode(text) {
    var c = parseCode(text);
    if (!c) { toast('Not a MycoQR code'); return false; }
    if (looking) return false;
    var b = batches[c.batch];
    function open() {
      var x = batches[c.batch];
      x.bags = Math.max(x.bags || 0, bagNo(c.bag)); x.seenAt = Date.now();
      persist();
      if (navigator.vibrate) navigator.vibrate(40);
      showBag(c.bag);
    }
    function offline() {   // cannot ask the tracker: keep the bag, check later
      var x = batches[c.batch] || { species: '', inoc: '', days: 0, spawn: '', bags: 0, kind: kindOf(c.batch) };
      if (x.status !== 'ok' && x.status !== 'missing') { applyInfo(x, c.info); x.status = 'unchecked'; }
      batches[c.batch] = x;
      open();
    }
    if (b && b.status === 'ok') {
      open();
      if (navigator.onLine) lookup(c.batch).then(function (j) {   // refresh what other phones have logged
        if (takeLookup(c.batch, j) && currentBag === c.bag && (onView('bag') || onView('unit'))) showBag(c.bag);
      }).catch(function () {});
      return true;
    }
    if (!navigator.onLine) { offline(); return true; }
    looking = true; toast('Checking tracker…');
    lookup(c.batch).then(function (j) {
      looking = false;
      if (!takeLookup(c.batch, j)) {
        updateSyncUi();
        var k = kindOf(c.batch);
        alert('Batch ' + c.batch + ' is not in the tracker.\n\n' + (k ? 'Add it in the app (' + KINDS[k].name + ' > New batch) before logging its ' + KINDS[k].unit + 's.' :
              'Add it from the Labels page (print, then Add to tracker) before logging its bags.'));
        return;
      }
      open(); sync();
    }).catch(function () { looking = false; offline(); });
    return true;
  }

  // Check batches scanned offline (and ones the tracker did not know) once there is internet.
  function checkBatches(done) {
    var ids = Object.keys(batches).filter(function (id) { return batches[id].status !== 'ok'; });
    if (!ids.length || !navigator.onLine) { if (done) done(); return; }
    var left = ids.length;
    ids.forEach(function (id) {
      lookup(id).then(function (j) {
        var before = batches[id] && batches[id].status;
        if (batches[id]) takeLookup(id, j);
        if (!j.found && before === 'unchecked' && !done) toast('Batch ' + id + ' is not in the tracker - its entries are held');
      }).catch(function () {}).then(function () {
        if (--left === 0) { updateSyncUi(); sync(); if (done) done(); }
      });
    });
  }
  function alertMissing() {
    var ids = Object.keys(batches).filter(function (id) { return batches[id].status === 'missing'; });
    if (!ids.length) return;
    alert(ids.map(function (id) {
      var n = events.filter(function (e) { return e.batch === id && !e.voided && e.type !== 'void'; }).length;
      return 'Batch ' + id + ' was scanned offline but is not in the tracker. Its ' + n + ' entr' + (n === 1 ? 'y was' : 'ies were') + ' not sent.';
    }).join('\n\n') + '\n\nAdd it from the Labels page (it will then sync), or delete it under Data.');
  }

  // ---------- queries ----------
  function live(type, bag) {
    return events.filter(function (e) { return !e.voided && e.type === type && (!bag || e.bag === bag); });
  }
  // A bag as the phone and the tracker together know it. Tracker items carry ro: true (view-only).
  function bagState(bag) {
    var r = (remote[batchOf(bag)] || {})[bag] || {}, mine = {};
    events.forEach(function (e) { mine[e.id] = 1; if (e.ref) mine[e.ref] = 1; });
    function ro(x) { return x && !mine[x.id] ? { id: x.id, ts: x.ts, grams: x.grams, flush: x.flush, reason: x.reason, note: x.note, ro: true } : null; }
    var rh = (r.harvests || []).map(ro).filter(Boolean);
    return {
      remoteHarvests: rh.length,
      harvests: rh.concat(live('harvest', bag)),
      fruiting: live('fruiting', bag)[0] || ro(r.fruiting),
      discard: live('discard', bag)[0] || ro(r.discard)
    };
  }
  function bagTotal(bag) { return bagState(bag).harvests.reduce(function (s, e) { return s + e.grams; }, 0); }
  // keep this phone's flushes numbered after the tracker's: 1, 2, 3...
  function renumberBag(bag) {
    var base = bagState(bag).remoteHarvests;
    live('harvest', bag).forEach(function (x, i) { if (x.flush !== base + i + 1) { x.flush = base + i + 1; x.synced = false; } });
  }
  function renumberBatch(id) {
    var seen = {};
    events.forEach(function (e) { if (e.batch === id && e.type === 'harvest' && !seen[e.bag]) { seen[e.bag] = 1; renumberBag(e.bag); } });
  }

  // ---------- views ----------
  var currentBag = null, prevView = 'home', prevTab = 'scan';
  function show(view) {
    document.querySelectorAll('.view').forEach(function (v) { v.classList.toggle('on', v.id === 'v-' + view); });
    // home has no tab bar; a bag belongs to the Scan tab and a batch table to the Data tab
    if (view !== 'settings') prevView = view;
    if (view === 'scan' || view === 'alerts' || view === 'data' || view === 'home') prevTab = view;
    var tab = view === 'bag' || view === 'unit' ? (prevTab === 'alerts' ? 'alerts' : 'scan') : view === 'batches' ? 'data' : view;
    document.querySelectorAll('nav button').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === tab); });
    // LC and spawn screens have no tab bar, except a jar / bag opened from the scanner or the Alerts list
    var cultView = /^cult/.test(view) || (view === 'unit' && unitFrom === 'list');
    $('nav').hidden = view === 'home' || view === 'settings' || cultView;
    $('#setBtn').hidden = view === 'settings';
    if (view === 'scan') startCam(); else stopCam();
    if (view === 'home') renderHome();
    if (view === 'data') renderData();
    if (view === 'alerts') {
      refreshAlerts();
      if (!overview || Date.now() - overview.at > 10 * 60000) loadOverview();
      if (!cult.SP || Date.now() - cult.SP.at > 10 * 60000) loadCult('SP');
    }
    if (view === 'settings') renderSettings();
    if (view === 'cult') { renderCult(); if (!cult[curKind] || Date.now() - cult[curKind].at > 5 * 60000) loadCult(curKind); }
    $('main').scrollTop = 0;
  }

  function showBag(bag) {
    if (isCulture(bag)) return showUnit(bag);
    currentBag = bag;
    var b = batches[batchOf(bag)] || {};
    var st = bagState(bag);
    var harvests = st.harvests, discard = st.discard, fruiting = st.fruiting;
    var age = daysSince(b.inoc);
    var h = prevTab === 'alerts' ? '<button class="back" data-tab="alerts">&lsaquo; Alerts</button>' : '<button class="back" data-act="scan">&lsaquo; Scan next bag</button>';
    if (b.status === 'unchecked') h += '<div class="note">Not checked with the tracker yet - entries are held on this phone and checked when there is internet.</div>';
    if (b.status === 'missing') h += '<div class="note red">Batch ' + esc(batchOf(bag)) + ' is not in the tracker. Entries stay on this phone and are not sent. Add it from the Labels page.</div>';
    h += '<div class="card"><div class="row"><p class="bagid">' + esc(bag) + '</p>' +
         '<span class="tag fit' + (discard ? ' red">Discarded' : fruiting ? '">Fruiting' : '">Incubating') + '</span></div>' +
         '<div class="kv" style="margin-top:10px">' +
         '<div>Species</div><div>' + esc(b.species || '-') + '</div>' +
         '<div>Bag</div><div>' + bagNo(bag) + (b.bags ? ' of ' + b.bags : '') + '</div>' +
         '<div>Inoculated</div><div>' + fmtDate(b.inoc) + (age != null ? ' (day ' + age + ')' : '') + '</div>' +
         '<div>Spawn</div><div>' + (b.spawn ? linkIds(b.spawn) : '-') + '</div>' +
         (fruiting ? '<div>Sent to fruiting</div><div>' + fmtDate(fruiting.ts) + ' (day ' + daysSince(localIso(new Date(fruiting.ts))) + ')</div>' : '') +
         '</div>' +
         '<div class="stat"><div><b>' + grams(bagTotal(bag)) + '</b><span>TOTAL YIELD</span></div>' +
         '<div><b>' + harvests.length + '</b><span>FLUSHES</span></div></div></div>';

    if (discard) {
      h += '<div class="card"><h2>Discarded ' + fmtDate(discard.ts) + '</h2><div>' + esc(discard.reason) +
           (discard.note ? ' - ' + esc(discard.note) : '') + '</div>' +
           (discard.ro ? '<div class="muted" style="margin-top:6px">Logged in the tracker - change it in the sheet.</div>' :
           '<button class="btn ghost small" data-act="void" data-id="' + discard.id + '">Undo discard</button>') + '</div>';
    } else {
      if (!fruiting) {
        h += '<div class="card"><h2>Bag opened?</h2><div class="muted">Tap when this bag is opened and moved to fruiting.</div>' +
             '<button class="btn" data-act="saveFruiting">Sent to fruiting</button></div>';
      }
      h += '<div class="card" id="harvestCard"><h2>Log harvest - flush ' + (harvests.length + 1) + '</h2>' +
           '<input class="big" type="number" id="g" inputmode="decimal" min="0" step="0.1" placeholder="grams">' +
           '<button class="btn" data-act="saveHarvest">Save weight</button></div>' +
           '<div class="card"><h2>Discard this bag</h2><div class="chips" id="reasons">' +
           REASONS.map(function (r) { return '<button data-reason="' + esc(r) + '">' + esc(r) + '</button>'; }).join('') +
           '</div><input type="text" id="note" placeholder="Note (optional)">' +
           '<button class="btn red" data-act="saveDiscard" disabled>Discard bag</button></div>';
    }

    if (harvests.length) {
      h += '<div class="card"><h2>Harvests</h2><ul class="list">' + harvests.map(function (e) {
        return '<li><div class="grow"><b>' + grams(e.grams) + '</b><div class="muted">Flush ' + e.flush + ' - ' + fmtDate(e.ts) + '</div></div>' +
               (e.ro ? '<span class="muted">in tracker</span>' : '<button class="x" data-act="void" data-id="' + e.id + '" aria-label="Delete">&#10005;</button>') + '</li>';
      }).join('') + '</ul></div>';
    }
    if (fruiting && !discard && !fruiting.ro) {
      h += '<button class="btn ghost small" data-act="void" data-id="' + fruiting.id + '">Undo sent to fruiting</button>';
    }
    $('#v-bag').innerHTML = h;
    show('bag');
  }

  function renderHome() {
    var fruiting = 0, seen = {};
    live('fruiting').forEach(function (e) { if (!seen[e.bag] && !live('discard', e.bag).length) { seen[e.bag] = 1; fruiting++; } });
    var total = live('harvest').reduce(function (s, e) { return s + e.grams; }, 0);
    $('#hBatches').textContent = Object.keys(batches).filter(function (id) { return !isCulture(id); }).length;
    renderCultTiles();
    $('#hFruiting').textContent = fruiting;
    $('#hYield').textContent = total >= 1000 ? (Math.round(total / 10) / 100) + ' kg' : grams(total);
    var d = new Date();
    refreshAlerts();
    $('#homeLine').textContent = 'Substrate, Spawn + LC Tracker - ' + pad(d.getDate()) + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
    var recent = events.filter(function (e) { return !e.voided && e.type !== 'void'; }).slice(-5).reverse();
    $('#recent').innerHTML = recent.length ? recent.map(function (e) {
      var k = kindOf(e.bag), pre = k ? KINDS[k].short + ': ' : '';
      var what = e.type === 'harvest' ? 'Harvest ' + grams(e.grams) + ' (flush ' + e.flush + ')' :
                 e.type === 'fruiting' ? 'Sent to fruiting' : e.type === 'progress' ? pre + e.reason :
                 e.type === 'used' ? pre + usedText(e) : pre + (e.reason === 'Used up' ? 'Used up' : 'Discarded - ' + e.reason);
      return '<li data-bag="' + esc(e.bag) + '"><div class="grow"><b>' + esc(e.bag) + '</b><div class="muted">' + esc(what) + '</div></div>' +
             '<span class="muted">' + fmtDate(e.ts) + '</span></li>';
    }).join('') : '<li><div class="muted">Nothing logged yet. Print labels for a batch, then scan a bag.</div></li>';
  }

  function renderBatches() {
    var ids = Object.keys(batches).filter(function (id) { return !isCulture(id); }).sort().reverse();
    if (!ids.length) {
      $('#batchList').innerHTML = '<div class="card"><h2>No batches yet</h2><div class="muted">Scan a bag label and its batch appears here.</div></div>';
      return;
    }
    $('#batchList').innerHTML = ids.map(function (id) {
      var b = batches[id];
      var total = 0, lost = 0;
      bagsOf(id).forEach(function (bag) { total += bagTotal(bag); if (bagState(bag).discard) lost++; });
      return '<div class="card" data-batch="' + esc(id) + '"><div class="row"><h2 style="margin:0">' + esc(id) + statusTag(b) + '</h2>' +
        '<span class="muted fit">' + fmtDate(b.inoc) + '</span></div><div class="muted">' + esc(b.species || '') + '</div>' +
        '<div class="stat"><div><b>' + grams(total) + '</b><span>YIELD</span></div><div><b>' + b.bags + '</b><span>BAGS</span></div>' +
        '<div><b>' + lost + '</b><span>DISCARDED</span></div></div></div>';
    }).join('');
  }

  function statusTag(b) {
    return b.status === 'unchecked' ? ' <span class="tag warn">Not checked</span>' :
           b.status === 'missing' ? ' <span class="tag red">Not in tracker</span>' : '';
  }
  // bag ids 1..bags; labels print at least two digits, but use whatever was actually scanned
  function bagsOf(id) { return bagIds(id, (batches[id] || {}).bags || 0); }
  function bagIds(id, count) {
    var out = [], w = String(Math.max(count, 10)).length, known = {};
    Object.keys(remote[id] || {}).forEach(function (bag) { known[bagNo(bag)] = bag; });
    events.forEach(function (e) { if (e.batch === id) known[bagNo(e.bag)] = e.bag; });
    for (var i = 1; i <= count; i++) {
      var n = String(i); while (n.length < w) n = '0' + n;
      out.push(known[i] || id + '-' + n);
    }
    return out;
  }

  // ---------- alerts: bags left on the shelf ----------
  var DAY = 86400000;
  function midnight(t) { var d = /^\d{4}-\d{2}-\d{2}$/.test(t) ? new Date(+t.slice(0, 4), +t.slice(5, 7) - 1, +t.slice(8, 10)) : new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function daysAgo(t) { return Math.round((midnight(Date.now()) - midnight(t)) / DAY); }
  function overviewBatch(id) { return overview ? overview.batches.filter(function (b) { return b.batch === id; })[0] : null; }
  // tracker batches first, then any batch that is only on this phone so far
  function alertBatches() {
    var list = [], have = {};
    (overview ? overview.batches : []).forEach(function (b) { have[b.batch] = 1; list.push(b); });
    Object.keys(batches).forEach(function (id) {
      var b = batches[id];
      if (!have[id] && b.status !== 'missing' && !isCulture(id)) list.push({ batch: id, species: b.species, inoc: b.inoc, days: b.days, spawn: b.spawn, bags: b.bags });
    });
    return list;
  }
  // One alert per bag that is overdue for its next step and not discarded:
  //   wait - never sent to fruiting, expected fruiting date + ALERT.fruitGap has passed
  //   left - sent to fruiting (or harvested) and still there after the flush window + ALERT.flushGap
  //   rest - more than half of its batch is discarded and the species' left-over gap has passed since
  function computeAlerts() {
    var out = [];
    alertBatches().forEach(function (info) {
      if (!(info.bags > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(info.inoc || '')) return;
      if (daysAgo(info.inoc) > ALERT.windowDays) return;
      var rule = MQDefaults.rule(info.species), days = Number(info.days) || rule.days;
      var ids = bagIds(info.batch, info.bags), states = ids.map(bagState);
      var gone = states.filter(function (s) { return s.discard; }).map(function (s) { return midnight(s.discard.ts); }).sort(function (a, b) { return a - b; });
      var need = Math.floor(info.bags / 2) + 1;
      var mostGoneAt = gone.length >= need ? gone[need - 1] : null;   // day the batch became mostly discarded
      ids.forEach(function (bag, i) {
        var s = states[i]; if (s.discard) return;
        var c = [];
        if (s.fruiting) {
          var f = daysAgo(s.fruiting.ts);
          c.push({ kind: 'left', due: midnight(s.fruiting.ts) + (rule.flush + ALERT.flushGap) * DAY,
                   why: f + ' days in fruiting, ' + (s.harvests.length ? s.harvests.length + ' harvest' + (s.harvests.length > 1 ? 's' : '') + ' logged' : 'no harvest logged') });
        } else if (s.harvests.length) {
          var last = Math.max.apply(null, s.harvests.map(function (h) { return midnight(h.ts); }));
          c.push({ kind: 'left', due: last + ALERT.flushGap * DAY, why: 'Harvested ' + daysAgo(last) + ' days ago, not discarded' });
        } else if (days > 0) {
          var exp = midnight(info.inoc) + days * DAY;
          c.push({ kind: 'wait', due: exp + ALERT.fruitGap * DAY, why: 'Not sent to fruiting, ' + daysAgo(exp) + ' days past the expected date' });
        }
        if (mostGoneAt != null) c.push({ kind: 'rest', due: mostGoneAt + rule.leftGap * DAY, why: 'Most of its batch was discarded ' + daysAgo(mostGoneAt) + ' days ago' });
        c.sort(function (a, b) { return a.due - b.due; });
        if (!c.length || midnight(Date.now()) < c[0].due) return;
        out.push({ bag: bag, batch: info.batch, species: info.species || '', kind: c[0].kind, why: c[0].why, over: daysAgo(c[0].due) });
      });
    });
    return out.concat(spawnAlerts()).sort(function (a, b) { return b.over - a.over || (a.bag < b.bag ? -1 : 1); });
  }
  // Spawn bags (grain), one alert per bag that is not finished:
  //   spwait - not fully colonised (or used) and the expected ready date + ALERT.spawnGap has passed
  //   spuse  - fully colonised and not used ALERT.spawnUseGap days later
  //   spleft - part used and left ALERT.spawnLeftGap days after the last use
  //   sprest - more than half of its batch is used up or discarded and the species' left-over gap has passed since
  function spawnAlerts() {
    var out = [];
    cultBatches('SP').forEach(function (info) {
      if (!(info.bags > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(info.inoc || '')) return;
      if (daysAgo(info.inoc) > ALERT.windowDays) return;
      var rule = MQDefaults.rule(info.species), days = Number(info.days) || rule.spawnDays;
      var ids = unitIds(info.batch, info.bags), states = ids.map(unitStatus);
      var gone = states.filter(function (s) { return s.done; }).map(function (s) { return midnight(s.gone.ts); }).sort(function (a, b) { return a - b; });
      var need = Math.floor(info.bags / 2) + 1;
      var mostGoneAt = gone.length >= need ? gone[need - 1] : null;
      ids.forEach(function (unit, i) {
        var s = states[i]; if (s.done) return;
        var c = [];
        if (s.usedAt) c.push({ kind: 'spleft', due: midnight(s.usedAt) + ALERT.spawnLeftGap * DAY, why: 'Part used ' + daysAgo(s.usedAt) + ' days ago, not finished' });
        else if (s.readyAt) c.push({ kind: 'spuse', due: midnight(s.readyAt) + ALERT.spawnUseGap * DAY, why: 'Ready ' + daysAgo(s.readyAt) + ' days ago, not used yet' });
        else if (days > 0) {
          var exp = midnight(info.inoc) + days * DAY;
          c.push({ kind: 'spwait', due: exp + ALERT.spawnGap * DAY, why: 'Not fully colonised, ' + daysAgo(exp) + ' days past the expected ready date' });
        }
        if (mostGoneAt != null) c.push({ kind: 'sprest', due: mostGoneAt + rule.leftGap * DAY, why: 'Most of its batch was used up or discarded ' + daysAgo(mostGoneAt) + ' days ago' });
        c.sort(function (a, b) { return a.due - b.due; });
        if (!c.length || midnight(Date.now()) < c[0].due) return;
        out.push({ bag: unit, batch: info.batch, species: info.species || '', kind: c[0].kind, why: c[0].why, over: daysAgo(c[0].due) });
      });
    });
    return out;
  }
  var ALERT_TAG = { wait: ['warn', 'To fruiting'], left: ['red', 'Remove'], rest: ['red', 'Remove'],
                    spwait: ['warn', 'Check'], spuse: ['warn', 'Use'], spleft: ['red', 'Finish'], sprest: ['red', 'Finish'] };
  function alertCounts(list) {
    var n = {};
    list.forEach(function (a) { n[a.kind] = (n[a.kind] || 0) + 1; });
    var parts = [];
    if (n.wait) parts.push(n.wait + ' not sent to fruiting');
    if (n.left) parts.push(n.left + ' left after fruiting');
    if (n.rest) parts.push(n.rest + ' left from a mostly discarded batch');
    if (n.spwait) parts.push(n.spwait + ' spawn not colonised in time');
    if (n.spuse) parts.push(n.spuse + ' spawn ready, not used');
    if (n.spleft) parts.push(n.spleft + ' spawn part used, left');
    if (n.sprest) parts.push(n.sprest + ' spawn left from a mostly used batch');
    return parts.join(', ');
  }
  function alertBoxHtml(list, max) {
    if (!list.length) return '<div class="top"><span class="n">0</span><span class="t">No bags waiting</span></div><div class="sub muted">Nothing is overdue for fruiting, use or removal.</div>';
    return '<div class="top"><span class="n">' + list.length + '</span><span class="t">bag' + (list.length > 1 ? 's need' : ' needs') + ' attention</span></div>' +
      '<div class="sub">' + esc(alertCounts(list)) + '</div>' +
      (max ? '<ul>' + list.slice(0, max).map(function (a) { return '<li><b>' + esc(a.bag) + '</b> - ' + esc(a.why) + '</li>'; }).join('') +
             (list.length > max ? '<li>and ' + (list.length - max) + ' more…</li>' : '') + '</ul>' : '');
  }
  function refreshAlerts() {
    var list = computeAlerts();
    var badge = $('#alertBadge'); badge.hidden = !list.length; badge.textContent = list.length;
    var box = $('#homeAlerts'); box.classList.toggle('hot', list.length > 0); box.innerHTML = alertBoxHtml(list, 3);
    if (!$('#v-alerts').classList.contains('on')) return list;
    var sum = $('#alertSummary'); sum.classList.toggle('hot', list.length > 0); sum.innerHTML = alertBoxHtml(list, 0);
    var groups = {}, order = [];
    list.forEach(function (a) { if (!groups[a.batch]) { groups[a.batch] = []; order.push(a.batch); } groups[a.batch].push(a); });
    $('#alertList').innerHTML = order.map(function (id) {
      var g = groups[id];
      return '<div class="card"><div class="row"><h2 style="margin:0">' + esc(id) + (kindOf(id) ? ' <span class="tag">Spawn</span>' : '') + '</h2>' +
        '<span class="muted fit">' + esc(g[0].species) + '</span></div><ul class="list">' +
        g.map(function (a) {
          var tag = ALERT_TAG[a.kind] || ['red', 'Check'];
          return '<li data-abag="' + esc(a.bag) + '"><div class="grow"><b>Bag ' + pad(bagNo(a.bag)) + '</b><div class="muted">' + esc(a.why) + '</div></div>' +
                 '<span class="tag ' + tag[0] + '">' + tag[1] + '</span></li>';
        }).join('') + '</ul></div>';
    }).join('');
    $('#alertRules').innerHTML = (overviewOld ? '<div class="note red">The tracker script is an older version, so only batches on this phone are checked. Redeploy the script to cover every batch.</div>' : '') +
      (cultOld.SP ? '<div class="note red">The tracker script has no Spawn Run yet, so only spawn batches on this phone are checked. Redeploy the script.</div>' : '') +
      (overview ? 'Tracker read ' + esc(agoText(overview.at)) + '.' : 'Tracker not read yet - showing only batches on this phone.') +
      ' A bag is listed when it is ' + ALERT.fruitGap + ' days past its expected fruiting date and not sent to fruiting, when it is still there ' +
      ALERT.flushGap + ' days after its flush window (14 days unless changed in Settings), or when most of its batch is discarded and the species gap has passed. ' +
      'Open a bag and discard it (for example as "Finished - spent") to clear it.' +
      '<br><br>A spawn bag is listed when it is ' + ALERT.spawnGap + ' days past its expected ready date and not fully colonised, when it has been ready for ' +
      ALERT.spawnUseGap + ' days and not used, when it was part used ' + ALERT.spawnLeftGap + ' days ago and not finished, or when most of its batch is used up or discarded and the species gap has passed. ' +
      'Open the bag and log its progress, a use, or finish it ("Used up") to clear it.';
    return list;
  }
  function agoText(t) {
    var m = Math.round((Date.now() - t) / 60000);
    return m < 2 ? 'just now' : m < 90 ? m + ' minutes ago' : m < 2880 ? Math.round(m / 60) + ' hours ago' : Math.round(m / 1440) + ' days ago';
  }
  // what the tracker knows about each bag feeds bagState(), same as a single-batch lookup
  function applyOverview() {
    if (!overview) return;
    overview.batches.forEach(function (b) { remote[b.batch] = overview.bags[b.batch] || {}; });
  }
  // GET ?overview=1 -> {ok, batches: [...], bags: {...}}
  function loadOverview(loud) {
    if (overviewBusy) return;
    if (!navigator.onLine) { if (loud) toast('No internet - showing the last tracker read'); return; }
    overviewBusy = true;
    fetch(TRACKER_URL + '?overview=1', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        overviewBusy = false;
        if (!j || !j.ok || !j.batches) { overviewOld = true; refreshAlerts(); if (loud) toast('Tracker script needs updating'); return; }
        overviewOld = false;
        overview = { at: Date.now(), batches: j.batches, bags: j.bags || {} };
        save('mq_overview', overview); applyOverview(); refreshAlerts();
        if (loud) toast('Tracker read');
      })
      .catch(function () { overviewBusy = false; if (loud) toast('Could not reach the tracker'); });
  }
  // An alert can be for a batch that is no longer on this phone: bring it back from the tracker's details.
  function openAlertBag(bag) {
    var id = batchOf(bag);
    if (isCulture(id)) { ensureCultBatch(id); return showUnit(bag, 'alerts'); }
    if (!takeSubstrateBatch(id)) return;
    showBag(bag);
  }
  // put a substrate batch the tracker overview knows on the phone (if it is not there already)
  function takeSubstrateBatch(id) {
    var info = overviewBatch(id);
    if (!batches[id]) {
      if (!info) return false;
      batches[id] = { species: info.species || '', inoc: info.inoc || '', days: info.days || 0, spawn: info.spawn || '', bags: info.bags || 0, status: 'ok' };
    }
    batches[id].seenAt = Date.now(); persist();
    return true;
  }
  function openSubstrateBatch(id) {
    if (!takeSubstrateBatch(id)) return toast(id + ' is not on this phone or in the tracker read');
    showBatch(id);
  }
  function showBatch(id) {
    var b = batches[id]; if (!b) return;
    var rows = '', total = 0;
    bagsOf(id).forEach(function (bag) {
      var st = bagState(bag), t = bagTotal(bag), f = st.harvests.length, d = st.discard;
      total += t;
      rows += '<tr class="tap" data-bag="' + esc(bag) + '"><td>Bag ' + pad(bagNo(bag)) + '</td><td>' + f + '</td><td>' + (f ? grams(t) : '-') + '</td>' +
              '<td>' + (d ? '<span class="tag red">' + esc(String(d.reason).split(' - ')[0]) + '</span>' :
                        st.fruiting ? '<span class="tag">Fruiting</span>' : '') + '</td></tr>';
    });
    var mine = events.filter(function (e) { return e.batch === id && !e.voided && e.type !== 'void'; }).length;
    $('#v-batches').innerHTML = '<button class="back" data-act="batches">&lsaquo; Data</button>' +
      '<div class="card"><h2>' + esc(id) + statusTag(b) + '</h2><div class="muted">' + esc(b.species || '') + ' - inoculated ' + fmtDate(b.inoc) + '</div>' +
      '<table style="margin-top:10px"><tr><th>Bag</th><th>Flushes</th><th>Yield</th><th></th></tr>' + rows +
      '<tr><td><b>Total</b></td><td></td><td><b>' + grams(total) + '</b></td><td></td></tr></table></div>' +
      '<button class="btn red small" data-act="delBatch" data-id="' + esc(id) + '">Delete batch from this phone</button>' +
      '<div class="muted" style="margin-top:6px;text-align:center">' + mine + ' entr' + (mine === 1 ? 'y' : 'ies') + ' on this phone. The tracker copy is not touched.</div>';
    show('batches');
    if (b.status === 'ok' && !remote[id] && navigator.onLine) {   // fetch other phones' and removed entries once
      lookup(id).then(function (j) { if (takeLookup(id, j) && $('#v-batches').classList.contains('on')) showBatch(id); }).catch(function () {});
    }
  }

  // Remove a batch and everything logged for it from this phone (never from the tracker).
  function removeBatch(id) {
    delete batches[id]; delete remote[id];
    events = events.filter(function (e) { return e.batch !== id; });
    persist();
  }
  // Batches fully sent to the tracker leave the phone after cfg.removeHours of no activity.
  function autoRemove() {
    var hrs = Number(cfg.removeHours); if (!(hrs > 0)) return;
    var now = Date.now(), gone = [];
    Object.keys(batches).forEach(function (id) {
      var b = batches[id];
      if (b.status !== 'ok') return;
      if (events.some(function (e) { return e.batch === id && !e.synced; })) return;
      if (currentBag && batchOf(currentBag) === id && (onView('bag') || onView('unit'))) return;
      if (currentCultBatch === id && onView('cultbatch')) return;
      var last = Math.max(b.syncedAt || 0, b.seenAt || 0);
      if (!last) { b.seenAt = now; return; }   // batch from before this rule: start its clock now
      if (now - last > hrs * 3600000) gone.push(id);
    });
    gone.forEach(removeBatch);
    persist();
    if (gone.length) { applyOverview(); applyCult('LC'); applyCult('SP'); loadOverview(); loadCult('LC'); loadCult('SP'); }
    if (gone.length && $('#v-home').classList.contains('on')) renderHome();
  }

  function renderData() {
    renderBatches();
    var h = live('harvest').length, d = live('discard').length;
    $('#countLine').textContent = h + ' harvest entries, ' + live('fruiting').length + ' sent to fruiting, ' + d + ' discards, ' + Object.keys(batches).length + ' batches on this phone.';
    $('#nameNeeded').hidden = !!cfg.device;
    updateSyncUi();
  }
  // ---------- species defaults (used by the Labels page; defaults.js) ----------
  function opts(list, cur, names) {
    return list.map(function (v, i) { return '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(names ? names[i] : v) + '</option>'; }).join('');
  }
  function renderDefaults() {
    var d = MQDefaults.load();
    $('#spDefaults').innerHTML = d.species.map(function (sp, i) {
      return '<h3>' + esc(sp.name) + '</h3><div class="grid" data-sp="' + i + '">' +
        '<label>Days to fruiting<input type="number" min="0" data-k="days" value="' + sp.days + '"></label>' +
        '<label>Spawn days to ready<input type="number" min="1" data-k="spawnDays" value="' + (sp.spawnDays || 18) + '"></label>' +
        '<label>Substrate weight (g)<input type="number" min="0" step="50" data-k="weight" value="' + sp.weight + '"></label>' +
        '<label>Flush window (days)<input type="number" min="1" data-k="flush" value="' + (sp.flush || 14) + '"></label>' +
        '<label>Alert gap, batch mostly discarded (days)<input type="number" min="1" data-k="leftGap" value="' + (sp.leftGap || 10) + '"></label>' +
        '<label>Pellets<select data-k="pellets">' + opts(MQDefaults.PELLETS, sp.pellets) + '</select></label>' +
        '<label>Nutrition<select data-k="nutrition">' + opts(MQDefaults.NUTRITION, sp.nutrition, ['Wheat Bran', 'Soy Hull', 'None']) + '</select></label>' +
        '<label>2% gypsum<select data-k="gypsum">' + opts(['yes', 'no'], sp.gypsum, ['Yes', 'No']) + '</select></label></div>';
    }).join('') +
      '<h3>Nutrition %</h3><div class="grid" data-pct="1">' + Object.keys(d.nutritionPct).map(function (k) {
        return '<label>' + esc(k) + ' %<input type="number" min="1" max="50" data-k="' + esc(k) + '" value="' + d.nutritionPct[k] + '"></label>';
      }).join('') + '</div>';
  }
  function saveDefaults() {
    var d = MQDefaults.load();
    document.querySelectorAll('#spDefaults [data-sp]').forEach(function (g) {
      var sp = d.species[+g.dataset.sp];
      g.querySelectorAll('[data-k]').forEach(function (f) {
        var k = f.dataset.k;
        sp[k] = (k === 'days' || k === 'weight' || k === 'flush' || k === 'leftGap' || k === 'spawnDays') ? Math.max(0, Math.round(Number(f.value) || 0)) : f.value;
      });
    });
    document.querySelectorAll('#spDefaults [data-pct] [data-k]').forEach(function (f) {
      d.nutritionPct[f.dataset.k] = Math.max(1, Math.min(50, Math.round(Number(f.value) || 1)));
    });
    MQDefaults.save(d);
    toast('Defaults saved'); refreshAlerts();
  }
  $('#spDefaults').addEventListener('change', saveDefaults);
  $('#resetDefaults').addEventListener('click', function () {
    if (!confirm('Put all species defaults back to the built-in values?')) return;
    MQDefaults.reset(); renderDefaults(); toast('Defaults reset');
  });

  function renderSettings() {
    renderDefaults();
    $('#device').value = cfg.device || '';
    $('#removeHours').value = String(cfg.removeHours);
    $('#theme').value = cfg.theme;
    updateSyncUi();
  }
  function applyTheme() { document.documentElement.setAttribute('data-theme', cfg.theme === 'dark' ? 'dark' : 'light'); }


  // ---------- cultures: liquid culture (LC) and spawn run (SP) ----------
  // A culture batch (LC-KO-26-L01, SP-LM-26-S01) has numbered units: LC jars (LC-KO-26-L01-01) and grain spawn bags
  // (SP-LM-26-S01-01). Batches live in the tracker's "LC" / "Spawn Run" tab and are added from this app. Each unit keeps
  // a log: progress (stage), used (ml or g, and what it went into), discard. A batch's parent (field `spawn`, "Parent"
  // in the sheet) is the jar or bag it was made from; that links the stages into a lineage.
  var LC_STAGES = ['No growth yet', 'First growth', 'Half colonised', 'Fully colonised', 'Tested clean', 'In fridge'];
  var LC_DISCARD = ['Contam - bacterial (cloudy)', 'Contam - mould', 'No growth (dead)', 'Used up', 'Other'];
  // [name in the pick list, word used in the recipe text]: the recipe reads "4g DME + 0.25g peptone" (grams per jar)
  var LC_BASES = [['Dry Malt Extract (DME)', 'DME'], ['Light Malt Extract (LME)', 'LME'], ['Honey', 'honey'], ['Dextrose', 'dextrose'],
                  ['Karo syrup', 'Karo syrup'], ['Potato Dextrose (PDB)', 'PDB'], ['Other', '']];
  var LC_ADDS = [['None', ''], ['Peptone', 'peptone'], ['Yeast extract', 'yeast extract'], ['Nutritional yeast', 'nutritional yeast']];
  var LC_READY_DAYS = 10;   // start date to "ready", used for the expected date; editable on the form
  var SP_STAGES = ['No growth yet', 'First growth', 'Shaken', 'Half colonised', 'Fully colonised', 'In fridge'];
  var SP_DISCARD = ['Contam - green mould', 'Contam - bacterial', 'Contam - cobweb', 'Contam - other', 'Stall (no growth)', 'Used up', 'Other'];
  var SP_GRAINS = ['White Proso Millet'];   // the form also remembers any grain typed in
  var KINDS = {
    LC: { name: 'Liquid culture', short: 'LC', unit: 'jar', Unit: 'Jar', letter: 'L', started: 'Started', query: 'lc', store: 'mq_lc',
          tab: 'LC', stages: LC_STAGES, discard: LC_DISCARD, ready: ['Fully colonised', 'Tested clean'] },
    SP: { name: 'Spawn run', short: 'Spawn', unit: 'bag', Unit: 'Bag', letter: 'S', started: 'Inoculated', query: 'spawn', store: 'mq_spawn',
          tab: 'Spawn Run', stages: SP_STAGES, discard: SP_DISCARD, ready: ['Fully colonised'] }
  };
  // what the tracker last said, per kind: {at, batches: [...], bags: {batch: {unit: {log: [...]}}}}
  var cult = { LC: load('mq_lc', null), SP: load('mq_spawn', null) }, cultBusy = {}, cultOld = {};
  var curKind = 'LC', currentCultBatch = null, unitFrom = 'list';   // unitFrom: scan / alerts / list (its batch)

  function applyCult(k) {
    if (!cult[k]) return;
    cult[k].batches.forEach(function (b) { remote[b.batch] = cult[k].bags[b.batch] || {}; });
  }
  // GET ?lc=1 / ?spawn=1 -> {ok, batches: [...], bags: {...}}
  function loadCult(k, loud) {
    if (cultBusy[k]) return;
    if (!navigator.onLine) { if (loud) toast('No internet - showing the last tracker read'); return; }
    cultBusy[k] = true;
    fetch(TRACKER_URL + '?' + KINDS[k].query + '=1', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        cultBusy[k] = false;
        if (!j || !j.ok || !j.batches) { cultOld[k] = true; if (loud) toast('Tracker script needs updating for ' + KINDS[k].name); rerenderCult(k); return; }
        cultOld[k] = false;
        cult[k] = { at: Date.now(), batches: j.batches, bags: j.bags || {} };
        save(KINDS[k].store, cult[k]); applyCult(k); rerenderCult(k);
        if (loud) toast('Tracker read');
      })
      .catch(function () { cultBusy[k] = false; if (loud) toast('Could not reach the tracker'); });
  }
  function rerenderCult(k) {
    if (onView('cult') && curKind === k) renderCult();
    else if (onView('cultbatch') && currentCultBatch) showCultBatch(currentCultBatch);   // lineage may name the other kind
    else if (onView('home')) renderCultTiles();
    if (k === 'SP') refreshAlerts();
  }
  // every batch of a kind known here: tracker first, then any only on this phone
  function cultBatches(k) {
    var list = [], have = {};
    (cult[k] ? cult[k].batches : []).forEach(function (b) { have[b.batch] = 1; list.push(b); });
    Object.keys(batches).forEach(function (id) {
      if (kindOf(id) === k && !have[id]) { var b = batches[id], x = {}; Object.keys(b).forEach(function (f) { x[f] = b[f]; }); x.batch = id; list.unshift(x); }
    });
    return list;
  }
  function knownCult(id) {
    var d = cult[kindOf(id)];
    return !!batches[id] || !!(d && d.batches.some(function (b) { return b.batch === id; }));
  }
  function cultInfo(id) {
    var d = cult[kindOf(id)], t = d ? d.batches.filter(function (b) { return b.batch === id; })[0] : null;
    var b = batches[id], out = {};
    [t, b].forEach(function (src) { if (src) Object.keys(src).forEach(function (f) { if (src[f] !== '' && src[f] != null) out[f] = src[f]; }); });
    out.batch = id;
    return out;
  }
  // make sure a batch from the tracker is on the phone before logging against it
  function ensureCultBatch(id) {
    if (batches[id]) return;
    var t = cultInfo(id);
    batches[id] = { kind: kindOf(id), species: t.species || '', inoc: t.inoc || '', days: t.days || 0, spawn: t.spawn || '', bags: t.bags || 0,
                    recipe: t.recipe || '', volume: t.volume || 0, weight: t.weight || 0, gen: t.gen || '', status: 'ok' };
    persist();
  }
  // a unit's log, oldest first: the tracker's entries (view-only) plus this phone's
  function unitLog(unit) {
    var r = (remote[batchOf(unit)] || {})[unit] || {}, mine = {};
    events.forEach(function (e) { mine[e.id] = 1; if (e.ref) mine[e.ref] = 1; });
    var out = (r.log || []).filter(function (x) { return !mine[x.id]; }).map(function (x) {
      return { id: x.id, ts: x.ts, type: x.type, reason: x.reason, note: x.note, child: x.child, ml: x.ml, grams: x.grams, ro: true };
    });
    events.forEach(function (e) { if (e.bag === unit && !e.voided && /^(progress|used|discard)$/.test(e.type)) out.push(e); });
    return out.sort(function (a, b) { return a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0; });
  }
  // {label, cls, done, ready, stage, last, gone, readyAt, usedAt, used}: done = discarded / used up;
  // readyAt = first time it was logged fully colonised (or in the fridge)
  function unitStatus(unit) {
    var k = kindOf(unit), K = KINDS[k] || KINDS.LC, s = { stage: '', last: null, gone: null, readyAt: null, usedAt: null, used: 0 };
    unitLog(unit).forEach(function (e) {
      s.last = e;
      if (e.type === 'progress') { s.stage = e.reason; if (!s.readyAt && (K.ready.indexOf(e.reason) >= 0 || e.reason === 'In fridge')) s.readyAt = e.ts; }
      else if (e.type === 'used') { s.used++; s.usedAt = e.ts; }
      else if (e.type === 'discard') s.gone = e;
    });
    s.done = !!s.gone;
    if (s.gone) { s.label = s.gone.reason === 'Used up' ? 'Used up' : 'Discarded'; s.cls = s.gone.reason === 'Used up' ? '' : 'red'; }
    else if (k === 'SP' && s.used) { s.label = 'Part used'; s.cls = ''; }
    else if (K.ready.indexOf(s.stage) >= 0) { s.label = 'Ready'; s.cls = ''; }
    else if (s.stage === 'In fridge') { s.label = 'In fridge'; s.cls = ''; }
    else { s.label = s.stage || 'Inoculated'; s.cls = 'warn'; }
    s.ready = !s.done && (s.label === 'Ready' || s.label === 'In fridge' || s.label === 'Part used');
    return s;
  }
  function unitIds(id, n) { return bagIds(id, n || (cultInfo(id).bags || 0)); }
  function shortSpecies(s) { return String(s || '').split('(')[0].trim(); }
  function speciesNames() { return MQDefaults.load().species.map(function (x) { return x.name; }); }
  // "Lion's Mane" (as the tracker stores it) -> "Lion's Mane (H. Erinaceus)" from the defaults, if known
  function fullSpecies(s) {
    var n = shortSpecies(s).toLowerCase();
    return speciesNames().filter(function (x) { return shortSpecies(x).toLowerCase() === n; })[0] || s || '';
  }
  function usedText(e) { return 'Used' + (e.ml ? ' ' + e.ml + ' ml' : '') + (e.grams ? ' ' + grams(e.grams) : '') + (e.child ? ' for ' + e.child : ''); }
  function usedHtml(e) { return esc('Used' + (e.ml ? ' ' + e.ml + ' ml' : '') + (e.grams ? ' ' + grams(e.grams) : '')) + (e.child ? ' for ' + linkChild(e.child) : ''); }

  // ---------- lineage: what a batch was made from, and what was made from it ----------
  var REF_RE = /(^|[^A-Z0-9])((?:LC|SP)-[A-Z0-9]+(?:-[A-Z0-9]+)*)/i;
  // first culture id in a text ("LC-LM-26-L01-02 (G1)" -> "LC-LM-26-L01-02"), or ''
  function refIn(text) { var m = REF_RE.exec(String(text || '')); return m ? m[2].toUpperCase() : ''; }
  // text with every culture id in it made tappable
  function linkIds(text) {
    var s = String(text || ''), out = '', re = new RegExp(REF_RE.source, 'gi'), last = 0, m;
    while ((m = re.exec(s))) {
      var at = m.index + m[1].length, id = m[2].toUpperCase();
      out += esc(s.slice(last, at)) + '<a class="lnk" data-' + (isUnitId(id) ? 'unit' : 'cbatch') + '="' + esc(id) + '">' + esc(m[2]) + '</a>';
      last = at + m[2].length;
    }
    return out + esc(s.slice(last));
  }
  // substrate batches: the tracker's overview plus any on this phone
  function substrateList() {
    var list = [], have = {};
    Object.keys(batches).forEach(function (id) {
      if (!isCulture(id)) { var b = batches[id]; have[id] = 1; list.push({ batch: id, species: b.species, inoc: b.inoc, spawn: b.spawn }); }
    });
    (overview ? overview.batches : []).forEach(function (b) { if (!have[b.batch]) list.push(b); });
    return list.sort(function (a, b) { return (b.inoc || '') < (a.inoc || '') ? -1 : 1; });
  }
  function substrateInfo(id) { return substrateList().filter(function (b) { return b.batch === id; })[0] || null; }
  function linkChild(text) {
    var id = String(text || '').trim().toUpperCase();
    if (!isCulture(id) && substrateInfo(id)) return '<a class="lnk" data-sbatch="' + esc(id) + '">' + esc(text) + '</a>';
    return linkIds(text);
  }
  function mentions(text, ref) { return new RegExp('(^|[^A-Z0-9])' + ref + '(?![A-Z0-9])', 'i').test(String(text || '')); }
  // the chain a batch came from, oldest first: [{text: 'bought from X'}, {ref: 'LC-LM-26-L01-02'}, ...]
  function ancestors(id) {
    var out = [], seen = {}, cur = id;
    for (var i = 0; i < 8; i++) {
      var src = String(cultInfo(cur).spawn || '').trim(), ref = refIn(src);
      if (!ref) { if (src) out.unshift({ text: src }); break; }
      if (seen[ref] || batchOf(ref) === cur) break;
      seen[ref] = 1; out.unshift({ ref: ref });
      cur = batchOf(ref);
      if (!knownCult(cur)) break;   // not read from the tracker: show it, stop there
    }
    return out;
  }
  // what was made from a jar / bag (or from any unit of a batch): culture batches that name it as their parent,
  // and batches it was logged as used for or that name it in their spawn source
  function childLinks(ref) {
    var out = [], seen = {}, unit = isUnitId(ref);
    function add(id, note) { if (id && id !== ref && id !== batchOf(ref) && !seen[id]) { seen[id] = 1; out.push({ id: id, note: note || '' }); } }
    ['LC', 'SP'].forEach(function (k) {
      cultBatches(k).forEach(function (b) {
        var p = refIn(b.spawn);
        if (batches[b.batch] && batches[b.batch].status === 'missing') return;   // the tracker says it does not exist
        if (p && (unit ? p === ref : batchOf(p) === ref)) add(b.batch, !unit && isUnitId(p) ? 'from ' + KINDS[kindOf(p)].unit + ' ' + pad(bagNo(p)) : '');
      });
    });
    (unit ? [ref] : unitIds(ref)).forEach(function (u) {
      unitLog(u).forEach(function (e) {
        if (e.type !== 'used' || !e.child) return;
        var c = String(e.child).trim().toUpperCase(), r = refIn(c);
        var note = ['used', e.grams ? grams(e.grams) : e.ml ? e.ml + ' ml' : ''].filter(Boolean).join(' ') +
                   (unit ? '' : ' from ' + KINDS[kindOf(u)].unit + ' ' + pad(bagNo(u)));
        if (r) add(batchOf(r), note);
        else if (substrateInfo(c)) add(c, note);
      });
    });
    substrateList().forEach(function (b) { if (mentions(b.spawn, ref)) add(b.batch, 'spawn source'); });
    return out;
  }
  function lineItem(id, tag, title, bits, attr) {
    return '<li class="tap" ' + attr + '="' + esc(id) + '"><span class="tag fit">' + esc(tag) + '</span><div class="grow"><b>' + esc(title) + '</b>' +
           '<div class="muted">' + esc(bits.filter(Boolean).join(' - ')) + '</div></div><span class="muted fit">&rsaquo;</span></li>';
  }
  function refItem(ref) {
    var id = batchOf(ref), t = cultInfo(id);
    var bits = knownCult(id) ? [shortSpecies(t.species), t.gen, t.inoc ? KINDS[kindOf(ref)].started.toLowerCase() + ' ' + fmtDate(t.inoc) : ''] : ['tap to look it up in the tracker'];
    return lineItem(ref, KINDS[kindOf(ref)].short, ref, bits, isUnitId(ref) ? 'data-unit' : 'data-cbatch');
  }
  function childItem(c) {
    var k = kindOf(c.id);
    if (k) { var t = cultInfo(c.id); return lineItem(c.id, KINDS[k].short, c.id, [shortSpecies(t.species), t.gen, t.inoc ? KINDS[k].started.toLowerCase() + ' ' + fmtDate(t.inoc) : '', c.note], 'data-cbatch'); }
    var s = substrateInfo(c.id) || {};
    return lineItem(c.id, 'Substrate', c.id, [shortSpecies(s.species), s.inoc ? 'inoculated ' + fmtDate(s.inoc) : '', c.note], 'data-sbatch');
  }
  // card: where this came from (oldest at the top), this jar / bag / batch, then what was made from it
  function lineageHtml(id, unit) {
    var K = KINDS[kindOf(id)], what = unit ? K.unit : 'batch', b = cultInfo(id);
    var up = ancestors(id), kids = childLinks(unit || id);
    var h = '<div class="card"><h2>Lineage</h2><ul class="list tree">';
    up.forEach(function (a) {
      h += a.ref ? refItem(a.ref) : '<li><span class="tag fit">Source</span><div class="grow"><b>' + esc(a.text) + '</b><div class="muted">not a tracked jar or bag</div></div></li>';
    });
    if (!up.length) h += '<li><div class="grow muted">No parent recorded.</div></li>';
    h += '<li class="me"><span class="tag fit">' + esc(K.short) + '</span><div class="grow"><b>' + esc(unit || id) + '</b><div class="muted">' +
         esc(['this ' + what, shortSpecies(b.species), b.gen].filter(Boolean).join(' - ')) + '</div></div></li>';
    h += kids.length ? '<li class="sub">Made from this ' + what + '</li>' + kids.map(childItem).join('') :
                       '<li><div class="grow muted">Nothing made from this ' + what + ' yet.</div></li>';
    return h + '</ul></div>';
  }
  // open a culture batch or unit from a link: known here -> open; else ask the tracker
  function openRef(ref) {
    var id = batchOf(ref);
    function go() { ensureCultBatch(id); if (isUnitId(ref)) showUnit(ref, 'list'); else showCultBatch(id); }
    if (knownCult(id)) return go();
    if (!navigator.onLine) return toast(id + ' is not on this phone');
    toast('Checking tracker…');
    lookup(id).then(function (j) { if (takeLookup(id, j)) go(); else toast(id + ' is not in the tracker'); })
      .catch(function () { toast('Could not reach the tracker'); });
  }

  // ---------- culture screens: list, batch, unit ----------
  function renderCultTiles() {
    ['LC', 'SP'].forEach(function (k) {
      var el = $('#' + k.toLowerCase() + 'TileLine'); if (!el) return;
      var active = 0, ready = 0, K = KINDS[k];
      cultBatches(k).forEach(function (b) {
        unitIds(b.batch, b.bags).forEach(function (u) { var st = unitStatus(u); if (!st.done) { active++; if (st.ready) ready++; } });
      });
      el.textContent = active ? active + ' ' + K.unit + (active === 1 ? '' : 's') + ' active, ' + ready + ' ready' :
                       k === 'LC' ? 'Recipes and progress of liquid cultures' : 'Grain bags, from LC jar to substrate';
    });
  }

  function renderCult() {
    var k = curKind, K = KINDS[k], list = cultBatches(k), word = k === 'LC' ? 'LC' : 'spawn';
    var h = '<div class="row" style="margin-bottom:12px"><button class="btn" data-act="cultNew" style="margin:0">+ New ' + word + ' batch</button></div>';
    if (cultOld[k]) h += '<div class="note red">The tracker script is an older version without ' + K.name + '. Redeploy it, then tap Check tracker again.</div>';
    if (!list.length) h += '<div class="card"><h2>No ' + word + ' batches yet</h2><div class="muted">' + (k === 'LC' ?
      'Add each liquid culture you have now with its recipe, start date and how far it has grown. New ones get printed jar labels.' :
      'Add the grain bags you have now as well as new ones, with the LC jar they came from. Each batch gets printed bag labels.') + '</div></div>';
    h += list.map(function (b) {
      var n = { active: 0, ready: 0, gone: 0 }, latest = null;
      unitIds(b.batch, b.bags).forEach(function (u) {
        var st = unitStatus(u);
        if (st.done) n.gone++; else { n.active++; if (st.ready) n.ready++; }
        if (st.last && (!latest || st.last.ts > latest.ts)) latest = st.last;
      });
      var age = daysSince(b.inoc), st0 = batches[b.batch] && batches[b.batch].status;
      // LC: the recipe is the header line; spawn: the LC recipe it grew from is, and the grain goes below
      var what = k === 'LC' ? (b.recipe ? '' : 'Recipe not set') : esc(b.recipe || 'Grain not set') + (b.weight ? ' - ' + b.weight + ' g per bag' : '');
      return '<div class="card" data-cbatch="' + esc(b.batch) + '"><div class="row"><h2 style="margin:0">' + esc(b.batch) +
        (st0 === 'unchecked' ? ' <span class="tag warn">Not checked</span>' : st0 === 'missing' ? ' <span class="tag red">Not in tracker</span>' : '') + '</h2>' +
        '<span class="muted fit">' + esc(b.species || '') + '</span></div>' + headHtml(b.batch) +
        (what ? '<div class="muted">' + what + '</div>' : '') +
        '<div class="muted">' + K.started + ' ' + fmtDate(b.inoc) + (age != null ? ' (day ' + age + ')' : '') + (b.spawn ? ' - from ' + esc(b.spawn) : '') + (b.gen ? ' ' + esc(b.gen) : '') + '</div>' +
        '<div class="stat"><div><b>' + n.active + '</b><span>ACTIVE</span></div><div><b>' + n.ready + '</b><span>READY</span></div><div><b>' + n.gone + '</b><span>DONE / LOST</span></div></div>' +
        (latest ? '<div class="muted" style="margin-top:8px">Last update ' + fmtDate(latest.ts) + ': ' + esc(latest.type === 'used' ? 'used' : latest.reason) + '</div>' : '') + '</div>';
    }).join('');
    h += '<button class="btn ghost small" data-act="cultRefresh">Check tracker again</button>' +
         '<div class="muted" style="margin-top:10px">' + (cult[k] ? 'Tracker read ' + esc(agoText(cult[k].at)) + '.' : 'Tracker not read yet.') + '</div>';
    $('#v-cult').innerHTML = h;
  }

  function chips(group, list) {
    return '<div class="chips">' + list.map(function (r) { return '<button data-pick="' + group + '" data-v="' + esc(r) + '">' + esc(r) + '</button>'; }).join('') + '</div>';
  }
  function picked(group) { var b = document.querySelector('[data-pick="' + group + '"].on'); return b ? b.dataset.v : ''; }

  // details shared by the batch and the unit screen
  function cultKv(b, k, unit) {
    var K = KINDS[k], age = daysSince(b.inoc), exp = b.inoc && b.days ? localIso(new Date(midnight(b.inoc) + b.days * DAY)) : '';
    return '<div>Species</div><div>' + esc(b.species || '-') + '</div>' +
      (unit ? '<div>' + K.Unit + '</div><div>' + bagNo(unit) + (b.bags ? ' of ' + b.bags : '') + '</div>' : '') +
      (k === 'LC' ? '<div>Recipe</div><div>' + esc(b.recipe || '-') + '</div><div>Volume</div><div>' + (b.volume ? b.volume + ' ml per jar' : '-') + '</div>' :
                    '<div>Grain</div><div>' + esc(b.recipe || '-') + '</div><div>Grain per bag</div><div>' + (b.weight ? b.weight + ' g' : '-') + '</div>') +
      '<div>' + K.started + '</div><div>' + fmtDate(b.inoc) + (age != null ? ' (day ' + age + ')' : '') + '</div>' +
      '<div>Expected ready</div><div>' + (exp ? fmtDate(exp) : '-') + '</div>' +
      '<div>' + (k === 'LC' ? 'Source' : 'From') + '</div><div>' + (b.spawn ? linkIds(b.spawn) : '-') + '</div>' +
      '<div>Generation</div><div>' + esc(b.gen || '-') + '</div>' +
      (b.notes && !unit ? '<div>Notes</div><div>' + esc(b.notes) + '</div>' : '');
  }

  function showCultBatch(id) {
    var k = kindOf(id), K = KINDS[k];
    currentCultBatch = id; curKind = k;
    var b = cultInfo(id), units = unitIds(id, b.bags);
    var rows = units.map(function (u) {
      var st = unitStatus(u);
      return '<tr class="tap" data-unit="' + esc(u) + '"><td>' + K.Unit + ' ' + pad(bagNo(u)) + '</td><td><span class="tag ' + st.cls + '">' + esc(st.label) + '</span></td>' +
             '<td>' + (st.last ? fmtDate(st.last.ts) : '-') + '</td></tr>';
    }).join('');
    var print = k === 'LC' ?
      'lc-labels.html?b=' + encodeURIComponent(id) + '&n=' + (b.bags || 0) + '&s=' + encodeURIComponent(b.species || '') + '&d=' + encodeURIComponent(b.inoc || '') +
        '&r=' + encodeURIComponent(b.recipe || '') :
      'spawn-labels.html?b=' + encodeURIComponent(id) + '&n=' + (b.bags || 0) + '&s=' + encodeURIComponent(fullSpecies(b.species)) + '&d=' + encodeURIComponent(b.inoc || '') +
        '&days=' + (b.days || 0) + '&p=' + encodeURIComponent(b.spawn || '') + '&g=' + encodeURIComponent(b.gen || '') + '&gr=' + encodeURIComponent(b.recipe || '') +
        '&w=' + (b.weight || 0);
    var h = '<button class="back" data-act="cultList">&lsaquo; ' + (k === 'LC' ? 'LC' : 'Spawn') + '</button>' +
      '<div class="card"><h2>' + esc(id) + '</h2>' + headHtml(id) + '<div class="kv">' + cultKv(b, k, null) + '</div>' +
      '<table style="margin-top:12px"><tr><th>' + K.Unit + '</th><th>Status</th><th>Updated</th></tr>' + rows + '</table></div>' +
      '<div class="row" style="margin:0 0 12px"><button class="btn ghost small" style="margin:0" data-act="cultEdit">Edit details</button>' +
      '<button class="btn ghost small" style="margin:0" data-act="cultDup">Duplicate</button></div>' +
      '<div class="card"><h2>Update all active ' + K.unit + 's</h2><div class="muted">' + K.Unit + 's in a batch usually grow together. Pick the stage once for all of them.</div>' +
      chips('bulk', K.stages) + '<input type="text" id="bulkNote" placeholder="Note (optional)">' +
      '<button class="btn" data-act="cultBulk" data-need="bulk" disabled>Save for all active ' + K.unit + 's</button></div>' +
      '<a class="btn ghost small" style="text-align:center;text-decoration:none" target="_blank" href="' + esc(print) + '">Print ' + K.unit + ' labels</a>' +
      '<div style="height:12px"></div>' + lineageHtml(id, null) +
      '<button class="btn red small" data-act="cultDelete">Delete this batch</button>' +
      '<div class="muted" style="margin-top:6px;text-align:center">For a batch added by mistake: removes it from the ' + K.tab + ' tab with all its ' + K.unit + ' entries.</div>';
    $('#v-cultbatch').innerHTML = h;
    show('cultbatch');
    if (navigator.onLine && batches[id] && batches[id].status === 'ok' && !(cult[k] && cult[k].bags)) loadCult(k);
  }

  function showUnit(unit, from) {
    var id = batchOf(unit), k = kindOf(unit), K = KINDS[k];
    // opened from the scanner -> back to scanning; from Alerts -> back to Alerts; from anywhere else -> back to its batch
    if (from) unitFrom = from;
    else if (!onView('cultbatch') && !onView('unit')) unitFrom = prevTab === 'scan' ? 'scan' : prevTab === 'alerts' ? 'alerts' : 'list';
    currentBag = unit; curKind = k;
    var b = cultInfo(id), st = unitStatus(unit), log = unitLog(unit), status = batches[id] ? batches[id].status : 'ok';
    var h = unitFrom === 'scan' ? '<button class="back" data-act="scan">&lsaquo; Scan next</button>' :
            unitFrom === 'alerts' ? '<button class="back" data-tab="alerts">&lsaquo; Alerts</button>' :
            '<button class="back" data-cbatch="' + esc(id) + '">&lsaquo; ' + esc(id) + '</button>';
    if (status === 'unchecked') h += '<div class="note">Not checked with the tracker yet - entries are held on this phone and checked when there is internet.</div>';
    if (status === 'missing') h += '<div class="note red">' + esc(id) + ' is not in the tracker. Add it under ' + K.name + ' > New batch; entries stay on this phone until then.</div>';
    h += '<div class="card"><div class="row"><p class="bagid">' + esc(unit) + '</p><span class="tag fit ' + st.cls + '">' + esc(st.label) + '</span></div>' +
      headHtml(id) + '<div class="kv" style="margin-top:10px">' + cultKv(b, k, unit) + '</div></div>';
    if (!st.done) {
      var into = k === 'SP' ? substrateList().map(function (x) { return '<option value="' + esc(x.batch) + '">' + esc(shortSpecies(x.species)) + '</option>'; }).join('') :
                              cultBatches('SP').map(function (x) { return '<option value="' + esc(x.batch) + '">' + esc(shortSpecies(x.species)) + ' spawn</option>'; }).join('');
      h += '<div class="card"><h2>Progress</h2>' + chips('stage', K.stages) + '<input type="text" id="unitNote" placeholder="Note (optional)">' +
           '<button class="btn" data-act="unitProgress" data-need="stage" disabled>Save progress</button></div>' +
           '<div class="card"><h2>Used from this ' + K.unit + '</h2><div class="row">' +
           '<input type="number" id="useAmt" inputmode="decimal" min="0" placeholder="' + (k === 'SP' ? 'grams' : 'ml') + ' (optional)">' +
           '<input type="text" id="useFor" list="useForList" autocomplete="off" placeholder="' + (k === 'SP' ? 'Substrate batch' : 'For (batch)') + '"></div>' +
           '<datalist id="useForList">' + into + '</datalist>' +
           '<label class="check"><input type="checkbox" id="useUp"> This used it up (finish the ' + K.unit + ')</label>' +
           '<button class="btn ghost" data-act="unitUse">Log use</button></div>' +
           '<div class="card"><h2>Finish or discard</h2>' + chips('udisc', K.discard) + '<input type="text" id="discNote" placeholder="Note (optional)">' +
           '<button class="btn red" data-act="unitDiscard" data-need="udisc" disabled>Save</button></div>';
    }
    if (log.length) {
      h += '<div class="card"><h2>History</h2><ul class="list">' + log.slice().reverse().map(function (e) {
        var what = e.type === 'progress' ? esc(e.reason) : e.type === 'used' ? usedHtml(e) : esc(e.reason === 'Used up' ? 'Used up' : 'Discarded - ' + e.reason);
        return '<li><div class="grow"><b>' + what + '</b><div class="muted">' + fmtDate(e.ts) + (e.note ? ' - ' + esc(e.note) : '') + '</div></div>' +
               (e.ro ? '<span class="muted">in tracker</span>' : '<button class="x" data-act="void" data-id="' + e.id + '" aria-label="Delete">&#10005;</button>') + '</li>';
      }).join('') + '</ul></div>';
    }
    h += lineageHtml(id, unit);
    $('#v-unit').innerHTML = h;
    show('unit');
  }
  function afterUnitAction(unit) {
    if (unitFrom === 'scan') return show('scan');
    if (unitFrom === 'alerts') return show('alerts');
    showCultBatch(batchOf(unit));
  }

  // ---------- new batch forms ----------
  function speciesCode(name) {
    var n = shortSpecies(name).toLowerCase();
    var d = MQDefaults.load().species.filter(function (x) { return shortSpecies(x.name).toLowerCase() === n; })[0];
    if (d && d.code) return d.code;
    var w = shortSpecies(name).replace(/[^A-Za-z\s]/g, '').trim().split(/\s+/).filter(Boolean);
    if (!w.length) return 'XX';
    var c = (w.length > 1 ? w[0][0] + w[1][0] : w[0].slice(0, 2)).toUpperCase();
    return /^(LC|AG|SP)$/.test(c) ? c[0] + 'X' : c;
  }
  function nextCultId(k, code, yy) {
    var L = KINDS[k].letter, re = new RegExp('^' + k + '-' + code + '-' + yy + '-' + L + '(\\d+)$'), max = 0;
    cultBatches(k).forEach(function (b) { var m = re.exec(b.batch); if (m) max = Math.max(max, +m[1]); });
    return k + '-' + code + '-' + yy + '-' + L + pad(max + 1);
  }
  // a batch id, not a unit id: SP-LM-26-S01 yes, SP-LM-26-S01-02 no
  function validCultId(k, id) { return new RegExp('^' + k + '-[A-Z0-9]+(-[A-Z0-9]+)*$').test(id) && !isUnitId(id); }
  function opt(list, cur) { return list.map(function (x) { var v = Array.isArray(x) ? x[0] : x; return '<option' + (v === cur ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join(''); }
  function speciesField(idn, cur) {
    var sp = speciesNames();
    return '<input type="text" id="' + idn + '" list="' + idn + 'List" value="' + esc(cur || sp[0]) + '"><datalist id="' + idn + 'List">' +
           sp.map(function (n) { return '<option value="' + esc(n) + '">'; }).join('') + '</datalist>';
  }

  // One form for New, Edit and Duplicate. edit: same id, details only (jar / bag entries untouched);
  // dup: everything copied from the batch, new id, saved as a new batch.
  var cultForm = { mode: 'new', src: null };
  function formTop(k, intro) {
    var m = cultForm.mode, src = cultForm.src;
    var back = m === 'new' ? '<button class="back" data-act="cultList">&lsaquo; ' + (k === 'LC' ? 'LC' : 'Spawn') + '</button>' :
                             '<button class="back" data-cbatch="' + esc(src) + '">&lsaquo; ' + esc(src) + '</button>';
    var title = m === 'edit' ? 'Edit ' + src : m === 'dup' ? 'Duplicate of ' + src : k === 'LC' ? 'New LC batch' : 'New spawn batch';
    var text = m === 'edit' ? 'Change the details and save. ' + KINDS[k].Unit + ' entries stay as they are.' :
               m === 'dup' ? 'Everything is copied from ' + src + '. Change what is different, then save it as a new batch.' : intro;
    return back + '<div class="card defs"><h2>' + esc(title) + '</h2><div class="muted" style="margin-bottom:8px">' + esc(text) + '</div>';
  }
  function formBottom(k) {
    return (cultForm.mode === 'edit' ? '' : '<h3>Stage right now (optional)</h3>' + chips('newstage', KINDS[k].stages)) +
           '<button class="btn" data-act="cultSave">' + (cultForm.mode === 'edit' ? 'Save changes' : 'Save to tracker') + '</button></div>';
  }
  // editing the jar / bag count never drops a jar or bag that has entries
  function keepsUnits(id, n) {
    var K = KINDS[kindOf(id)], last = 0;
    unitIds(id).forEach(function (u) { if (unitLog(u).length) last = Math.max(last, bagNo(u)); });
    if (n < last) { toast(K.Unit + ' ' + last + ' has entries - keep at least ' + last + ' ' + K.unit + 's'); return false; }
    return true;
  }

  // ---------- LC recipe: grams per jar ----------
  function num(x) { return Math.round((+x || 0) * 1000) / 1000; }
  function shortOf(list, name) { var d = list.filter(function (x) { return x[0] === name; })[0]; return d ? d[1] : name; }
  function findIn(list, word) {
    word = String(word || '').trim().toLowerCase();
    return list.filter(function (x) { return x[0].toLowerCase() === word || (x[1] && x[1].toLowerCase() === word); })[0];
  }
  // a saved recipe back into the form: "4g DME + 0.25g peptone", or the older "0.8% Dry Malt Extract (DME) + 0.05% Peptone"
  // (grams worked out from the jar volume); anything else stays as Other text
  function parseRecipe(text, vol) {
    var s = String(text || '').trim(), m = /^([\d.]+)\s*(g|%)\s+(.+?)(?:\s*\+\s*([\d.]+)\s*(g|%)\s+(.+))?$/i.exec(s);
    var unit = m ? m[2].toLowerCase() : '', base = m && findIn(LC_BASES, m[3]), add = m && m[6] ? findIn(LC_ADDS, m[6]) : LC_ADDS[0];
    if (!m || !base || base[0] === 'Other' || !add || (m[5] && m[5].toLowerCase() !== unit) || (unit === '%' && !(vol > 0))) return { base: 'Other', other: s };
    function g(v) { return unit === '%' ? num(v * vol / 100) : num(v); }
    return { base: base[0], g: g(+m[1]), add: add[0], addG: m[6] ? g(+m[4]) : 0 };
  }
  function lcRecipeText() {
    if ($('#lcBase').value === 'Other') return $('#lcOther').value.trim();
    var t = num($('#lcG').value) + 'g ' + shortOf(LC_BASES, $('#lcBase').value);
    if ($('#lcAdd').value !== 'None') t += ' + ' + num($('#lcAddG').value) + 'g ' + shortOf(LC_ADDS, $('#lcAdd').value);
    return t;
  }
  // "4g DME + 0.25g peptone, 500ml": an LC's recipe with its jar volume
  function lcHeader(b) { return [b.recipe, b.volume ? b.volume + 'ml' : ''].filter(Boolean).join(', '); }
  // what a spawn batch grew from: the recipe of the nearest LC jar up its lineage, else its From text
  function spawnHead(id) {
    var up = ancestors(id);
    for (var i = up.length - 1; i >= 0; i--) {
      if (up[i].ref && kindOf(up[i].ref) === 'LC') { var lc = batchOf(up[i].ref); return knownCult(lc) ? lcHeader(cultInfo(lc)) : ''; }
    }
    var own = String(cultInfo(id).spawn || '').trim();
    return refIn(own) ? '' : own;
  }
  // the bold line under a batch / jar / bag id: the LC recipe (LC), or the LC recipe it grew from (spawn)
  function headHtml(id) {
    var t = kindOf(id) === 'SP' ? spawnHead(id) : lcHeader(cultInfo(id));
    return t ? '<div class="head2">' + esc(t) + '</div>' : '';
  }

  function showLcNew(mode, src) {
    cultForm = { mode: mode || 'new', src: src || null };
    var f = load('mq_lc_form', {}), copy = cultForm.mode !== 'new', t = copy ? cultInfo(src) : {};
    var r = copy ? parseRecipe(t.recipe, t.volume) : { base: f.base, g: f.g, add: f.add, addG: f.addG, other: f.other };
    var v = copy ? { sp: fullSpecies(t.species), start: t.inoc, vol: t.volume, jars: t.bags, src: t.spawn, gen: t.gen, days: t.days, notes: t.notes } :
                   { sp: f.sp, start: localIso(new Date()), vol: f.vol, jars: f.jars, src: f.src, gen: f.gen, days: f.days, notes: '' };
    var h = formTop('LC', 'Add the liquid cultures you have now as well as new ones. Use the real start date; the current stage is logged for every jar.') +
      '<div class="grid">' +
      '<label>Species' + speciesField('lcSp', v.sp) + '</label>' +
      '<label>Start date<input type="date" id="lcStart" value="' + esc(v.start || localIso(new Date())) + '"></label>' +
      '<label>Sugar base<select id="lcBase">' + opt(LC_BASES, r.base || 'Dry Malt Extract (DME)') + '</select></label>' +
      '<label>Grams per jar<input type="number" id="lcG" inputmode="decimal" min="0" step="0.05" value="' + (r.g != null ? r.g : 4) + '"></label>' +
      '<label>Additive<select id="lcAdd">' + opt(LC_ADDS, r.add || 'Peptone') + '</select></label>' +
      '<label>Grams per jar<input type="number" id="lcAddG" inputmode="decimal" min="0" step="0.05" value="' + (r.addG ? r.addG : 0.25) + '"></label>' +
      '<label id="lcOtherWrap" style="grid-column:span 2">Recipe (Other)<input type="text" id="lcOther" value="' + esc(r.other || '') + '" placeholder="e.g. 3g LME + 1g dextrose"></label>' +
      '<label>Volume per jar (ml)<input type="number" id="lcVol" min="0" step="10" value="' + (v.vol || 500) + '"></label>' +
      '<label>Jars<input type="number" id="lcJars" min="1" max="99" value="' + (v.jars || 1) + '"></label>' +
      '<label>Source<input type="text" id="lcSrc" value="' + esc(v.src || '') + '" placeholder="e.g. Danish, agar AG-1, LC-..."></label>' +
      '<label>Generation<input type="text" id="lcGen" value="' + esc(v.gen || '') + '" placeholder="e.g. G1"></label>' +
      '<label>Days to ready<input type="number" id="lcDays" min="1" value="' + (v.days || LC_READY_DAYS) + '"></label>' +
      '<label>LC ID<input type="text" id="lcId" autocapitalize="characters"' + (cultForm.mode === 'edit' ? ' value="' + esc(src) + '" readonly data-typed="1"' : '') + '></label>' +
      '<label style="grid-column:span 2">Notes<input type="text" id="lcNotes" value="' + esc(v.notes || '') + '" placeholder="optional"></label></div>' +
      '<div class="muted" id="lcRecipe" style="margin-top:10px;font-weight:600"></div>' + formBottom('LC');
    $('#v-cultnew').innerHTML = h;
    ['lcSp', 'lcStart', 'lcBase', 'lcG', 'lcAdd', 'lcAddG', 'lcOther', 'lcVol'].forEach(function (k) { $('#' + k).addEventListener('input', lcFormSync); $('#' + k).addEventListener('change', lcFormSync); });
    $('#lcId').addEventListener('input', function () { this.dataset.typed = '1'; });
    lcFormSync();
    show('cultnew');
  }
  function lcFormSync() {
    var other = $('#lcBase').value === 'Other';
    $('#lcOtherWrap').style.display = other ? '' : 'none';
    ['lcG', 'lcAdd'].forEach(function (k) { $('#' + k).disabled = other; });
    $('#lcAddG').disabled = other || $('#lcAdd').value === 'None';
    $('#lcRecipe').textContent = 'Recipe: ' + (lcHeader({ recipe: lcRecipeText(), volume: +$('#lcVol').value || 0 }) || '-');
    if (!$('#lcId').dataset.typed) {
      var d = $('#lcStart').value || localIso(new Date());
      $('#lcId').value = nextCultId('LC', speciesCode($('#lcSp').value), d.slice(2, 4));
    }
  }
  function saveLcNew() {
    var edit = cultForm.mode === 'edit', id = edit ? cultForm.src : $('#lcId').value.toUpperCase().replace(/\s+/g, '');
    var b = { kind: 'LC', batch: id, species: $('#lcSp').value.trim(), inoc: $('#lcStart').value, days: Math.max(1, +$('#lcDays').value || LC_READY_DAYS),
              recipe: lcRecipeText(), volume: +$('#lcVol').value || 0, bags: Math.round(+$('#lcJars').value || 0),
              spawn: $('#lcSrc').value.trim(), gen: $('#lcGen').value.trim(), notes: $('#lcNotes').value.trim() };
    if (!validCultId('LC', id)) { toast('LC ID must look like LC-KO-26-L01'); return; }
    if (!b.species) { toast('Enter the species'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.inoc)) { toast('Pick the start date'); return; }
    if ($('#lcBase').value !== 'Other') {
      if (!(+$('#lcG').value > 0)) { toast('Enter the grams of ' + shortOf(LC_BASES, $('#lcBase').value) + ' per jar'); return; }
      if ($('#lcAdd').value !== 'None' && !(+$('#lcAddG').value > 0)) { toast('Enter the grams of ' + shortOf(LC_ADDS, $('#lcAdd').value) + ' per jar, or pick None'); return; }
    }
    if (!b.recipe) { toast('Enter the recipe'); return; }
    if (!(b.bags >= 1 && b.bags <= 99)) { toast('Jars must be 1 to 99'); return; }
    if (edit && !keepsUnits(id, b.bags)) return;
    postCult('LC', b, edit ? '' : picked('newstage'), function () {
      if (edit) return;   // the form's remembered values are for new batches
      save('mq_lc_form', { sp: b.species, base: $('#lcBase').value, g: num($('#lcG').value), add: $('#lcAdd').value, addG: num($('#lcAddG').value),
                           other: $('#lcOther').value, vol: b.volume, jars: b.bags, src: b.spawn, gen: b.gen, days: b.days });
    }, edit);
  }

  // jars and bags a spawn batch can come from: LC jars first, then spawn bags (grain to grain); ready ones first
  function parentOptions() {
    var out = [];
    ['LC', 'SP'].forEach(function (k, ki) {
      cultBatches(k).forEach(function (b) {
        unitIds(b.batch, b.bags).forEach(function (u) {
          var st = unitStatus(u); if (st.done) return;
          out.push({ u: u, key: ki * 2 + (st.ready ? 0 : 1),
                     label: [shortSpecies(b.species), k === 'LC' ? 'LC jar' : 'spawn bag', k === 'LC' ? lcHeader(b) : '', st.label].filter(Boolean).join(' - ') });
        });
      });
    });
    out.sort(function (a, b) { return a.key - b.key || (a.u < b.u ? -1 : 1); });
    return out.map(function (o) { return '<option value="' + esc(o.u) + '">' + esc(o.label) + '</option>'; }).join('');
  }
  function nextGen(parentKind, gen) {
    if (parentKind === 'LC') return 'G1';   // first grain from a liquid culture
    var m = /^G(\d+)$/i.exec(String(gen || '').trim());
    return m ? 'G' + (+m[1] + 1) : '';
  }
  function showSpNew(mode, src) {
    cultForm = { mode: mode || 'new', src: src || null };
    var f = load('mq_sp_form', {}), copy = cultForm.mode !== 'new', edit = cultForm.mode === 'edit', t = copy ? cultInfo(src) : {}, grains = SP_GRAINS.slice();
    var v = copy ? { from: t.spawn, sp: fullSpecies(t.species), start: t.inoc, grain: t.recipe, wt: t.weight, bags: t.bags, gen: t.gen, days: t.days, notes: t.notes } :
                   { from: '', sp: f.sp, start: localIso(new Date()), grain: f.grain, wt: f.wt, bags: f.bags || 10, gen: '', days: 0, notes: '' };
    [f.grain, v.grain].forEach(function (g) { if (g && grains.indexOf(g) < 0) grains.push(g); });
    var h = formTop('SP', 'Add the grain bags you have now as well as new ones. Pick the LC jar they were inoculated from ' +
                          '(or a spawn bag, for grain to grain) so the lineage links up. Leave it empty or type a name for spawn bought in.') +
      '<div class="grid">' +
      '<label style="grid-column:span 2">From (LC jar or spawn bag)<input type="text" id="spFrom" list="spFromList" autocomplete="off" value="' + esc(v.from || '') + '" placeholder="Pick a jar, or type e.g. a supplier">' +
        '<datalist id="spFromList">' + parentOptions() + '</datalist></label>' +
      '<label>Species' + speciesField('spSp', v.sp) + '</label>' +
      '<label>Inoculated<input type="date" id="spStart" value="' + esc(v.start || localIso(new Date())) + '"></label>' +
      '<label>Grain<input type="text" id="spGrain" list="spGrainList" value="' + esc(v.grain || SP_GRAINS[0]) + '"><datalist id="spGrainList">' +
        grains.map(function (g) { return '<option value="' + esc(g) + '">'; }).join('') + '</datalist></label>' +
      '<label>Grain per bag (g)<input type="number" id="spWt" min="0" step="50" value="' + (v.wt || '') + '" placeholder="optional"></label>' +
      '<label>Bags<input type="number" id="spBags" min="1" max="99" value="' + (v.bags || 10) + '"></label>' +
      // edit keeps the saved generation; new / duplicate work it out from the parent picked
      '<label>Generation<input type="text" id="spGen" value="' + esc(v.gen || '') + '" placeholder="e.g. G1"' + (edit && v.gen ? ' data-typed="1"' : '') + '></label>' +
      '<label>Days to ready<input type="number" id="spDays" min="1"' + (v.days ? ' value="' + v.days + '" data-typed="1"' : '') + '></label>' +
      '<label>Spawn ID<input type="text" id="spId" autocapitalize="characters"' + (edit ? ' value="' + esc(src) + '" readonly data-typed="1"' : '') + '></label>' +
      '<label style="grid-column:span 2">Notes<input type="text" id="spNotes" value="' + esc(v.notes || '') + '" placeholder="optional"></label></div>' +
      '<div class="muted" id="spFromInfo" style="margin-top:10px;font-weight:600"></div>' + formBottom('SP');
    $('#v-cultnew').innerHTML = h;
    ['spGen', 'spDays', 'spId'].forEach(function (k) { $('#' + k).addEventListener('input', function () { this.dataset.typed = '1'; }); });
    ['spSp', 'spStart'].forEach(function (k) { $('#' + k).addEventListener('input', spFormSync); $('#' + k).addEventListener('change', spFormSync); });
    $('#spFrom').addEventListener('input', spFromChanged);
    $('#spFrom').addEventListener('change', spFromChanged);
    spFromChanged();
    show('cultnew');
  }
  function spFormSync() {
    var sp = $('#spSp').value, d = $('#spStart').value || localIso(new Date());
    if (!$('#spDays').dataset.typed) $('#spDays').value = MQDefaults.rule(sp).spawnDays;
    if (!$('#spId').dataset.typed) $('#spId').value = nextCultId('SP', speciesCode(sp), d.slice(2, 4));
  }
  // picking a parent fills the species (spawn is the parent's species) and the next generation
  function spFromChanged() {
    var text = $('#spFrom').value.trim(), ref = refIn(text), info = $('#spFromInfo');
    if (!ref) info.textContent = text ? 'Kept as text: not a tracked jar or bag.' : 'No parent picked - fine for spawn bought in.';
    else if (!knownCult(batchOf(ref))) info.textContent = ref + ' is not a jar or bag this phone knows.';
    else {
      var t = cultInfo(batchOf(ref)), st = isUnitId(ref) ? unitStatus(ref) : null;
      info.textContent = 'From ' + ref + ': ' + [shortSpecies(t.species), kindOf(ref) === 'LC' ? lcHeader(t) : t.recipe, t.gen, st && st.label].filter(Boolean).join(' - ');
      if (t.species) $('#spSp').value = fullSpecies(t.species);
      if (!$('#spGen').dataset.typed) $('#spGen').value = nextGen(kindOf(ref), t.gen);
    }
    spFormSync();
  }
  function saveSpNew() {
    var edit = cultForm.mode === 'edit', id = edit ? cultForm.src : $('#spId').value.toUpperCase().replace(/\s+/g, '');
    var from = $('#spFrom').value.trim(), ref = refIn(from);
    var b = { kind: 'SP', batch: id, species: $('#spSp').value.trim(), inoc: $('#spStart').value,
              days: Math.max(1, +$('#spDays').value || MQDefaults.rule($('#spSp').value).spawnDays),
              recipe: $('#spGrain').value.trim(), weight: Math.max(0, Math.round(+$('#spWt').value || 0)), bags: Math.round(+$('#spBags').value || 0),
              spawn: ref && from.toUpperCase() === ref ? ref : from, gen: $('#spGen').value.trim(), notes: $('#spNotes').value.trim() };
    if (!validCultId('SP', id)) { toast('Spawn ID must look like SP-LM-26-S01'); return; }
    if (!b.species) { toast('Enter the species'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.inoc)) { toast('Pick the inoculation date'); return; }
    if (!b.recipe) { toast('Enter the grain'); return; }
    if (!(b.bags >= 1 && b.bags <= 99)) { toast('Bags must be 1 to 99'); return; }
    if (edit && !keepsUnits(id, b.bags)) return;
    if (ref) {
      var pid = batchOf(ref), t = cultInfo(pid);
      if (pid === id) { toast('A batch cannot be made from itself'); return; }
      if (!knownCult(pid) && !confirm(ref + ' is not a jar or bag this phone knows. Save it as the parent anyway?')) return;
      if (t.species && shortSpecies(t.species).toLowerCase() !== shortSpecies(b.species).toLowerCase() &&
          !confirm(ref + ' is ' + shortSpecies(t.species) + ' but this batch is ' + shortSpecies(b.species) + '. Save anyway?')) return;
    }
    postCult('SP', b, edit ? '' : picked('newstage'), function () {
      if (edit) return;
      save('mq_sp_form', { sp: b.species, grain: b.recipe, wt: b.weight || '', bags: b.bags });
    }, edit);
  }

  // Save a new (or changed) LC / spawn batch to the tracker, then open it.
  var cultSaving = false;
  function postCult(k, b, stage, remember, editing) {
    if (cultSaving) return;
    if (!editing && cultBatches(k).some(function (x) { return x.batch === b.batch; }) && !confirm(b.batch + ' already exists. Update its details?')) return;
    if (!navigator.onLine) { toast('Needs internet to save to the tracker'); return; }
    remember();
    cultSaving = true; toast('Saving…');
    // an older tracker script would write this batch into the Grow Room tab: make sure it knows this kind first
    var check = cultOld[k] === false ? Promise.resolve(true) :
      fetch(TRACKER_URL + '?' + KINDS[k].query + '=1', { cache: 'no-store' }).then(function (r) { return r.json(); })
        .then(function (j) { return !!(j && j.ok && j.batches); });
    check.then(function (fresh) {
      if (!fresh) { cultSaving = false; cultOld[k] = true; toast('Tracker script needs updating for ' + KINDS[k].name + ' - not saved'); return; }
      return fetch(TRACKER_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                                  body: JSON.stringify({ app: 'mycoqr', action: 'addBatch', batch: b }) })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          cultSaving = false;
          if (!j || !j.ok) { toast('Not saved: ' + ((j && j.error) || 'tracker error')); return; }
          var x = batches[b.batch] || {};
          Object.keys(b).forEach(function (f) { if (f !== 'batch') x[f] = b[f]; });
          x.status = 'ok'; x.seenAt = Date.now(); batches[b.batch] = x;
          if (cult[k]) {
            var copy = {}; Object.keys(b).forEach(function (f) { copy[f] = b[f]; });
            cult[k].batches = cult[k].batches.filter(function (y) { return y.batch !== b.batch; });
            cult[k].batches.unshift(copy); save(KINDS[k].store, cult[k]);
          }
          persist();
          if (stage) unitIds(b.batch, b.bags).forEach(function (u) { addEvent({ bag: u, type: 'progress', reason: stage, note: 'Logged when the batch was added' }); });
          toast(b.batch + (j.existed ? ' updated' : ' saved') + ' - ' + (j.tab || KINDS[k].tab) + ' tab, row ' + j.row);
          showCultBatch(b.batch);
          loadCult(k);
        });
    }).catch(function () { cultSaving = false; toast('Could not reach the tracker - not saved'); });
  }

  // Delete an LC / spawn batch added by mistake: its row in the LC / Spawn Run tab and every entry for its jars / bags.
  // Refused while another LC / spawn batch was made from it, so no lineage is left pointing at nothing.
  function deleteCult(id) {
    var k = kindOf(id), K = KINDS[k]; if (!k || cultSaving) return;
    var kids = childLinks(id).map(function (c) { return c.id; });
    var cultKids = kids.filter(function (c) { return kindOf(c); }), subs = kids.filter(function (c) { return !kindOf(c); });
    if (cultKids.length) { alert('Delete ' + cultKids.join(', ') + ' first.\n\n' + (cultKids.length === 1 ? 'It was' : 'They were') + ' made from ' + id + '.'); return; }
    var n = unitIds(id).reduce(function (s, u) { return s + unitLog(u).length; }, 0);
    var local = !!batches[id] && batches[id].status === 'missing';   // the tracker never had it: only this phone does
    if (!confirm('Delete ' + id + ' for good?\n\nThis removes it from ' + (local ? 'this phone' : 'the ' + K.tab + ' tab') + ' with its ' + n + ' ' + K.unit +
                 ' entr' + (n === 1 ? 'y' : 'ies') + '. It cannot be undone.' +
                 (subs.length ? '\n\nSubstrate batch ' + subs.join(', ') + ' keeps its spawn text but loses the link.' : ''))) return;
    if (local) return dropCult(id, 'removed from this phone');
    if (!navigator.onLine) { toast('Needs internet to delete from the tracker'); return; }
    if (syncing) { toast('Still sending entries - try again in a moment'); return; }
    cultSaving = true; toast('Deleting…');
    fetch(TRACKER_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                         body: JSON.stringify({ app: 'mycoqr', action: 'deleteBatch', kind: k, batch: id }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        cultSaving = false;
        if (!j || !j.ok) { toast(j && j.error === 'bad request' ? 'Tracker script needs updating - not deleted' : 'Not deleted: ' + ((j && j.error) || 'tracker error')); return; }
        dropCult(id, 'deleted');
        loadCult(k);
      })
      .catch(function () { cultSaving = false; toast('Could not reach the tracker - not deleted'); });
  }
  function dropCult(id, what) {
    var k = kindOf(id);
    removeBatch(id);   // also drops this phone's unsent entries for it
    if (cult[k]) { cult[k].batches = cult[k].batches.filter(function (b) { return b.batch !== id; }); delete cult[k].bags[id]; save(KINDS[k].store, cult[k]); }
    currentCultBatch = null; updateSyncUi(); toast(id + ' ' + what);
    show('cult');
    if (k === 'SP') refreshAlerts();
  }

  // ---------- actions ----------
  function addEvent(e) {
    e.id = uid(); e.ts = new Date().toISOString(); e.batch = batchOf(e.bag); e.device = cfg.device || ''; e.synced = false;
    events.push(e); persist(); sync();
  }

  document.addEventListener('click', function (ev) {
    var t = ev.target.closest('[data-act],[data-tab],[data-reason],[data-batch],[data-bag],[data-abag],[data-pick],[data-cbatch],[data-unit],[data-sbatch]');
    if (!t) return;
    if (t.dataset.pick) {   // chip groups: one choice, and its Save button wakes up
      document.querySelectorAll('[data-pick="' + t.dataset.pick + '"]').forEach(function (b) { b.classList.toggle('on', b === t); });
      var need = document.querySelector('[data-need="' + t.dataset.pick + '"]'); if (need) need.disabled = false;
      return;
    }
    if (t.dataset.cbatch) return openRef(t.dataset.cbatch);    // LC / spawn batch (list card, back link, lineage)
    if (t.dataset.unit) return openRef(t.dataset.unit);        // LC jar / spawn bag
    if (t.dataset.sbatch) return openSubstrateBatch(t.dataset.sbatch);
    if (t.dataset.tab) return show(t.dataset.tab);
    if (t.dataset.reason) {
      document.querySelectorAll('#reasons button').forEach(function (b) { b.classList.toggle('on', b === t); });
      $('[data-act=saveDiscard]').disabled = false;
      return;
    }
    if (t.dataset.abag) return openAlertBag(t.dataset.abag);
    if (t.dataset.batch) return showBatch(t.dataset.batch);
    if (t.dataset.bag) return showBag(t.dataset.bag);

    var act = t.dataset.act;
    if (act === 'scan') return show('scan');
    if (act === 'cult') { curKind = t.dataset.kind === 'SP' ? 'SP' : 'LC'; return show('cult'); }
    if (act === 'cultList') return show('cult');
    if (act === 'cultNew') return curKind === 'SP' ? showSpNew('new') : showLcNew('new');
    if (act === 'cultEdit' || act === 'cultDup') {
      var fm = act === 'cultEdit' ? 'edit' : 'dup';
      return kindOf(currentCultBatch) === 'SP' ? showSpNew(fm, currentCultBatch) : showLcNew(fm, currentCultBatch);
    }
    if (act === 'cultSave') return curKind === 'SP' ? saveSpNew() : saveLcNew();
    if (act === 'cultRefresh') return loadCult(curKind, true);
    if (act === 'cultDelete') return deleteCult(currentCultBatch);
    if (act === 'unitProgress' || act === 'cultBulk') {
      var bulk = act === 'cultBulk', stage = picked(bulk ? 'bulk' : 'stage'); if (!stage) return;
      var note = (bulk ? $('#bulkNote') : $('#unitNote')).value.trim();
      var targets = bulk ? unitIds(currentCultBatch).filter(function (u) { return !unitStatus(u).done; }) : [currentBag];
      var uk = KINDS[kindOf(bulk ? currentCultBatch : currentBag)];
      if (!targets.length) return toast('No active ' + uk.unit + 's');
      targets.forEach(function (u) { addEvent({ bag: u, type: 'progress', reason: stage, note: note }); });
      toast(stage + ' - ' + (bulk ? targets.length + ' ' + uk.unit + (targets.length === 1 ? '' : 's') : currentBag));
      return bulk ? showCultBatch(currentCultBatch) : afterUnitAction(currentBag);
    }
    if (act === 'unitUse') {
      var amt = parseFloat($('#useAmt').value), into = $('#useFor').value.trim(), usedUp = $('#useUp').checked;
      if (!(amt > 0) && !into && !usedUp) { toast('Enter how much was used, or what it was used for'); return; }
      if (usedUp && !confirm((amt > 0 || into ? 'Log this use and mark ' : 'Mark ') + currentBag + ' as used up?')) return;
      if (amt > 0 || into) {
        var use = { bag: currentBag, type: 'used', child: into };
        use[kindOf(currentBag) === 'SP' ? 'grams' : 'ml'] = amt > 0 ? Math.round(amt * 10) / 10 : '';
        addEvent(use);
      }
      if (usedUp) addEvent({ bag: currentBag, type: 'discard', reason: 'Used up', note: '' });
      toast((usedUp ? 'Used up' : 'Use logged') + ' - ' + currentBag);
      return afterUnitAction(currentBag);
    }
    if (act === 'unitDiscard') {
      var why = picked('udisc'); if (!why) return;
      if (!confirm((why === 'Used up' ? 'Mark ' + currentBag + ' as used up?' : 'Discard ' + currentBag + ' as "' + why + '"?'))) return;
      addEvent({ bag: currentBag, type: 'discard', reason: why, note: $('#discNote').value.trim() });
      toast(currentBag + (why === 'Used up' ? ' used up' : ' discarded'));
      return afterUnitAction(currentBag);
    }
    if (act === 'home') return show('home');
    if (act === 'batches') return show('data');
    if (act === 'saveFruiting') {
      addEvent({ bag: currentBag, type: 'fruiting' });
      toast(currentBag + ' sent to fruiting');
      return show(prevTab === 'alerts' ? 'alerts' : 'scan');
    }
    if (act === 'settings') return show('settings');
    if (act === 'back') {
      if (prevView === 'bag' && currentBag) return showBag(currentBag);
      if (prevView === 'unit' && currentBag) return showUnit(currentBag, unitFrom);
      if (prevView === 'cultbatch' && currentCultBatch) return showCultBatch(currentCultBatch);
      return show(prevView);
    }
    if (act === 'delBatch') {
      var id = t.dataset.id, mine = events.filter(function (x) { return x.batch === id && !x.voided && x.type !== 'void'; }).length;
      var unsent = events.filter(function (x) { return x.batch === id && !x.synced; }).length;
      if (!confirm('Remove ' + id + ' and its ' + mine + ' entr' + (mine === 1 ? 'y' : 'ies') + ' from this phone?\n\nThe tracker copy is not touched.' +
                   (unsent ? '\n\nWARNING: ' + unsent + ' change' + (unsent === 1 ? ' has' : 's have') + ' not been sent to the tracker and will be lost.' : ''))) return;
      removeBatch(id); updateSyncUi(); toast(id + ' removed from this phone');
      return show('data');
    }
    if (act === 'saveHarvest') {
      var g = parseFloat($('#g').value);
      if (!(g > 0) || g > 20000) { toast('Enter the weight in grams'); $('#g').focus(); return; }
      var flush = bagState(currentBag).harvests.length + 1;
      addEvent({ bag: currentBag, type: 'harvest', grams: Math.round(g * 10) / 10, flush: flush });
      toast('Saved ' + grams(g) + ' - ' + currentBag + ' flush ' + flush);
      return show(prevTab === 'alerts' ? 'alerts' : 'scan');
    }
    if (act === 'saveDiscard') {
      var r = $('#reasons button.on'); if (!r) return;
      if (!confirm('Discard ' + currentBag + ' as "' + r.dataset.reason + '"?')) return;
      addEvent({ bag: currentBag, type: 'discard', reason: r.dataset.reason, note: $('#note').value.trim() });
      toast(currentBag + ' discarded');
      return show(prevTab === 'alerts' ? 'alerts' : 'scan');
    }
    if (act === 'void') {
      var e = events.filter(function (x) { return x.id === t.dataset.id; })[0]; if (!e) return;
      var what = e.type === 'harvest' ? 'Delete the ' + grams(e.grams) + ' entry?' : e.type === 'fruiting' ? 'Undo sent to fruiting?' :
                 e.type === 'discard' ? 'Undo the discard?' : 'Delete this entry?';
      if (!confirm(what)) return;
      e.voided = true;
      // renumber the remaining flushes of this bag so they stay 1, 2, 3...
      renumberBag(e.bag);
      events.push({ id: uid(), ts: new Date().toISOString(), bag: e.bag, batch: e.batch, type: 'void', ref: e.id, device: cfg.device || '', synced: false });
      persist(); sync(); showBag(e.bag);
    }
  });

  $('#manualGo').addEventListener('click', function () { if (openCode($('#manualId').value)) $('#manualId').value = ''; });
  $('#manualId').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('#manualGo').click(); });
  // saved on every keystroke, so it survives closing the app straight after typing
  $('#device').addEventListener('input', function () { cfg.device = this.value.trim(); save('mq_cfg', cfg); updateSyncUi(); });
  $('#device').addEventListener('change', function () { sync(); });
  $('#removeHours').addEventListener('change', function () { cfg.removeHours = Number(this.value) || 0; save('mq_cfg', cfg); autoRemove(); });
  $('#theme').addEventListener('change', function () { cfg.theme = this.value; save('mq_cfg', cfg); applyTheme(); });
  $('#alertRefresh').addEventListener('click', function () { loadOverview(true); });
  $('#syncNow').addEventListener('click', function () {
    if (!cfg.device) { toast('Enter a phone name first'); $('#device').focus(); return; }
    sync(true);
  });

  // ---------- CSV export ----------
  function csvCell(v) {
    v = v == null ? '' : String(v);
    if (/^[=+\-@]/.test(v) && isNaN(Number(v))) v = "'" + v;   // stop spreadsheets treating text as a formula
    return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }
  function rowFor(e) {
    var b = batches[e.batch] || {}, d = new Date(e.ts);
    return [e.id, e.ts, localIso(d), e.batch, e.bag, bagNo(e.bag), e.type, e.flush || '', e.type === 'harvest' || e.type === 'used' ? (e.grams || '') : '',
            e.reason || '', e.note || '', b.species || '', b.inoc || '', b.spawn || '', b.bags || '', e.device || cfg.device || '',
            kindOf(e.batch) || 'substrate', e.child || '', e.ml || ''];
  }
  var COLS = ['entry_id','timestamp','date','batch','bag','bag_no','type','flush','grams','reason','note','species','inoculation','spawn','bags_in_batch','device','kind','child','ml'];

  $('#exportCsv').addEventListener('click', function () {
    var rows = events.filter(function (e) { return !e.voided && e.type !== 'void'; });
    if (!rows.length) return toast('Nothing to export yet');
    var csv = '﻿' + [COLS].concat(rows.map(rowFor)).map(function (r) { return r.map(csvCell).join(','); }).join('\r\n');
    var name = 'mycoqr-' + localIso(new Date()) + '.csv';
    var file = new File([csv], name, { type: 'text/csv' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: name }).catch(function () {});
      return;
    }
    var a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
  });

  // ---------- sync (optional) ----------
  var syncing = false;
  function okBatch(e) { var b = batches[e.batch]; return !!b && b.status === 'ok'; }
  // unsent entries of batches confirmed in the tracker; entries of other batches are held
  function pending() { return events.filter(function (e) { return !e.synced && okBatch(e); }); }
  function held() { return events.filter(function (e) { return !e.synced && !okBatch(e) && e.type !== 'void'; }); }
  function updateSyncUi() {
    var n = pending().length, k = held().length, pill = $('#syncPill');
    pill.hidden = false;
    pill.textContent = !cfg.device ? 'Name needed' : n ? n + ' to sync' : k ? k + ' held' : 'Synced';
    $('#syncLine').textContent = (!cfg.device ? 'Nothing is sent until this phone has a name (Settings, top right).' :
      n ? n + ' entries waiting to send.' : 'Everything is sent.') +
      (k ? ' ' + k + ' held: their batch is not confirmed in the tracker yet.' : '');
    $('#deviceLine').textContent = cfg.device ? 'Saved on this phone. Recorded with each entry.' : 'Required before entries can go to the tracker.';
    $('#deviceLine').style.color = cfg.device ? '' : 'var(--red)';
  }
  function sync(loud) {
    updateSyncUi();
    if (!cfg.device) return;   // the tracker needs to know which phone logged each entry
    if (syncing || !navigator.onLine) { if (loud && !navigator.onLine) toast('No internet'); return; }
    var batch = pending().slice(0, 50);
    if (!batch.length) { if (loud) toast('Everything is already sent'); return; }
    syncing = true;
    var body = JSON.stringify({ app: 'mycoqr', columns: COLS, entries: batch.map(function (e) {
      return { id: e.id, type: e.type, ref: e.ref || '', voided: !!e.voided, row: rowFor(e) };
    }) });
    // text/plain keeps this a simple request, which a Google Apps Script web app accepts without CORS preflight
    fetch(TRACKER_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: body })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j || !j.ok) throw new Error('rejected');
        var now = Date.now();
        batch.forEach(function (e) { e.synced = true; if (batches[e.batch]) batches[e.batch].syncedAt = now; });
        persist(); syncing = false; updateSyncUi();
        if (pending().length) sync(loud); else { if (loud) toast('Synced'); autoRemove(); }
      })
      .catch(function () { syncing = false; updateSyncUi(); if (loud) toast('Sync failed - will retry'); });
  }
  window.addEventListener('online', function () { checkBatches(); sync(); loadOverview(); loadCult('LC'); loadCult('SP'); });

  // ---------- camera ----------
  var stream = null, raf = 0, detector = null, lastText = '', lastAt = 0;
  var canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
  if ('BarcodeDetector' in window) { try { detector = new BarcodeDetector({ formats: ['qr_code'] }); } catch (e) { detector = null; } }

  function camMsg(t) { var m = $('#camMsg'); m.textContent = t || ''; m.style.display = t ? 'flex' : 'none'; }
  function startCam() {
    if (stream) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { camMsg('Camera is not available here. Type the bag ID below or scan from a photo.'); return; }
    camMsg('Starting camera…');
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false })
      .then(function (s) {
        if (!$('#v-scan').classList.contains('on')) { s.getTracks().forEach(function (t) { t.stop(); }); return; }
        stream = s; var v = $('#cam'); v.srcObject = s;
        return v.play().then(function () { camMsg(''); tick(); });
      })
      .catch(function () { camMsg('Camera blocked. Allow camera access for MycoQR, or type the bag ID below.'); });
  }
  function stopCam() {
    cancelAnimationFrame(raf); raf = 0;
    if (stream) { stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; $('#cam').srcObject = null; }
  }
  function found(text) {
    var now = Date.now();
    if (text === lastText && now - lastAt < 2500) return;   // ignore the same code held in view
    lastText = text; lastAt = now;
    openCode(text);
  }
  function tick() {
    if (!stream) return;
    raf = requestAnimationFrame(tick);
    var v = $('#cam');
    if (v.readyState < 2 || tick.busy) return;
    if (detector) {
      tick.busy = true;
      detector.detect(v).then(function (r) { tick.busy = false; if (r.length) found(r[0].rawValue); })
        .catch(function () { tick.busy = false; detector = null; });
      return;
    }
    var now = Date.now(); if (now - (tick.last || 0) < 120) return; tick.last = now;
    var text = decodeFrom(v, v.videoWidth, v.videoHeight, 640);
    if (text) found(text);
  }
  function decodeFrom(src, w, h, max) {
    if (!w || !h) return null;
    var k = Math.min(1, max / Math.max(w, h));
    canvas.width = Math.round(w * k); canvas.height = Math.round(h * k);
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
    var img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    var r = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
    return r && r.data ? r.data : null;
  }
  $('#photo').addEventListener('change', function () {
    var f = this.files[0]; this.value = ''; if (!f) return;
    var im = new Image();
    im.onload = function () {
      var text = decodeFrom(im, im.naturalWidth, im.naturalHeight, 1200) || decodeFrom(im, im.naturalWidth, im.naturalHeight, 600);
      URL.revokeObjectURL(im.src);
      if (text) openCode(text); else toast('No QR code found in that photo');
    };
    im.onerror = function () { toast('Could not read that photo'); };
    im.src = URL.createObjectURL(f);
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { stopCam(); return; }
    autoRemove();
    if ($('#v-scan').classList.contains('on')) startCam();
  });

  // ---------- boot ----------
  // used for testing
  window.MycoQR = { openCode: openCode, parseCode: parseCode, autoRemove: autoRemove, checkBatches: checkBatches, alertMissing: alertMissing,
                    computeAlerts: computeAlerts, loadOverview: loadOverview, loadCult: loadCult, unitStatus: unitStatus,
                    state: function () { return { batches: batches, events: events, cfg: cfg, remote: remote, overview: overview, cult: cult }; } };
  applyTheme();
  applyOverview();
  applyCult('LC');
  applyCult('SP');
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(function () {});
  updateSyncUi();
  autoRemove();
  // labels.html links here for species defaults, the jar / bag label pages back to their list
  if (location.hash === '#spawn') curKind = 'SP';
  show(location.hash === '#settings' ? 'settings' : location.hash === '#lc' || location.hash === '#spawn' ? 'cult' : 'home');
  // check batches scanned offline, then tell the user about any the tracker does not know
  checkBatches(function () { setTimeout(alertMissing, 300); });
  sync();
  loadOverview();
  loadCult('LC');
  loadCult('SP');
})();
