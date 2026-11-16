/* MycoQR - scan a substrate bag, log harvest weight or discard it.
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
                windowDays: 180 };   // batches inoculated longer ago than this are ignored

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
    if (text.indexOf('MQR1|') === 0) {
      var p = text.split('|');
      bag = p[1] || '';
      info = { bags: parseInt(p[2], 10) || 0, species: p[3] || '', inoc: p[4] || '', days: parseInt(p[5], 10) || 0, spawn: p[6] || '' };
    }
    bag = bag.toUpperCase().replace(/\s+/g, '');
    if (!/^[A-Z0-9][A-Z0-9-]*-\d{1,3}$/.test(bag) || bag.length > 40) return null;
    return { bag: bag, batch: batchOf(bag), info: info };
  }

  function applyInfo(b, info) {
    if (info) { b.species = info.species; b.inoc = info.inoc; b.days = info.days; b.spawn = info.spawn; b.bags = Math.max(b.bags || 0, info.bags); }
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
    if (!c) { toast('Not a MycoQR bag code'); return false; }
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
      var x = batches[c.batch] || { species: '', inoc: '', days: 0, spawn: '', bags: 0 };
      if (x.status !== 'ok' && x.status !== 'missing') { applyInfo(x, c.info); x.status = 'unchecked'; }
      batches[c.batch] = x;
      open();
    }
    if (b && b.status === 'ok') {
      open();
      if (navigator.onLine) lookup(c.batch).then(function (j) {   // refresh what other phones have logged
        if (takeLookup(c.batch, j) && currentBag === c.bag && $('#v-bag').classList.contains('on')) showBag(c.bag);
      }).catch(function () {});
      return true;
    }
    if (!navigator.onLine) { offline(); return true; }
    looking = true; toast('Checking tracker…');
    lookup(c.batch).then(function (j) {
      looking = false;
      if (!takeLookup(c.batch, j)) {
        updateSyncUi();
        alert('Batch ' + c.batch + ' is not in the tracker.\n\nAdd it from the Labels page (print, then Add to tracker) before logging its bags.');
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
    var tab = view === 'bag' ? (prevTab === 'alerts' ? 'alerts' : 'scan') : view === 'batches' ? 'data' : view;
    document.querySelectorAll('nav button').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === tab); });
    $('nav').hidden = view === 'home' || view === 'settings';
    $('#setBtn').hidden = view === 'settings';
    $('#homeBtn').hidden = view === 'home';
    if (view === 'scan') startCam(); else stopCam();
    if (view === 'home') renderHome();
    if (view === 'data') renderData();
    if (view === 'alerts') { refreshAlerts(); if (!overview || Date.now() - overview.at > 10 * 60000) loadOverview(); }
    if (view === 'settings') renderSettings();
    $('main').scrollTop = 0;
  }

  function showBag(bag) {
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
         '<div>Spawn</div><div>' + esc(b.spawn || '-') + '</div>' +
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
    $('#hBatches').textContent = Object.keys(batches).length;
    $('#hFruiting').textContent = fruiting;
    $('#hYield').textContent = total >= 1000 ? (Math.round(total / 10) / 100) + ' kg' : grams(total);
    var d = new Date();
    refreshAlerts();
    $('#homeLine').textContent = 'Substrate Tracker - ' + pad(d.getDate()) + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
    var recent = events.filter(function (e) { return !e.voided && e.type !== 'void'; }).slice(-5).reverse();
    $('#recent').innerHTML = recent.length ? recent.map(function (e) {
      var what = e.type === 'harvest' ? 'Harvest ' + grams(e.grams) + ' (flush ' + e.flush + ')' :
                 e.type === 'fruiting' ? 'Sent to fruiting' : 'Discarded - ' + e.reason;
      return '<li data-bag="' + esc(e.bag) + '"><div class="grow"><b>' + esc(e.bag) + '</b><div class="muted">' + esc(what) + '</div></div>' +
             '<span class="muted">' + fmtDate(e.ts) + '</span></li>';
    }).join('') : '<li><div class="muted">Nothing logged yet. Print labels for a batch, then scan a bag.</div></li>';
  }

  function renderBatches() {
    var ids = Object.keys(batches).sort().reverse();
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
      if (!have[id] && b.status !== 'missing') list.push({ batch: id, species: b.species, inoc: b.inoc, days: b.days, spawn: b.spawn, bags: b.bags });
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
    return out.sort(function (a, b) { return b.over - a.over || (a.bag < b.bag ? -1 : 1); });
  }
  function alertCounts(list) {
    var n = { wait: 0, left: 0, rest: 0 };
    list.forEach(function (a) { n[a.kind]++; });
    var parts = [];
    if (n.wait) parts.push(n.wait + ' not sent to fruiting');
    if (n.left) parts.push(n.left + ' left after fruiting');
    if (n.rest) parts.push(n.rest + ' left from a mostly discarded batch');
    return parts.join(', ');
  }
  function alertBoxHtml(list, max) {
    if (!list.length) return '<div class="top"><span class="n">0</span><span class="t">No bags waiting</span></div><div class="sub muted">Nothing is overdue for fruiting or removal.</div>';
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
      return '<div class="card"><div class="row"><h2 style="margin:0">' + esc(id) + '</h2><span class="muted fit">' + esc(g[0].species) + '</span></div><ul class="list">' +
        g.map(function (a) {
          return '<li data-abag="' + esc(a.bag) + '"><div class="grow"><b>Bag ' + pad(bagNo(a.bag)) + '</b><div class="muted">' + esc(a.why) + '</div></div>' +
                 '<span class="tag ' + (a.kind === 'wait' ? 'warn' : 'red') + '">' + (a.kind === 'wait' ? 'To fruiting' : 'Remove') + '</span></li>';
        }).join('') + '</ul></div>';
    }).join('');
    $('#alertRules').innerHTML = (overviewOld ? '<div class="note red">The tracker script is an older version, so only batches on this phone are checked. Redeploy the script to cover every batch.</div>' : '') +
      (overview ? 'Tracker read ' + esc(agoText(overview.at)) + '.' : 'Tracker not read yet - showing only batches on this phone.') +
      ' A bag is listed when it is ' + ALERT.fruitGap + ' days past its expected fruiting date and not sent to fruiting, when it is still there ' +
      ALERT.flushGap + ' days after its flush window (14 days unless changed in Settings), or when most of its batch is discarded and the species gap has passed. ' +
      'Open a bag and discard it (for example as "Finished - spent") to clear it.';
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
    var id = batchOf(bag), info = overviewBatch(id);
    if (!batches[id]) {
      if (!info) return;
      batches[id] = { species: info.species || '', inoc: info.inoc || '', days: info.days || 0, spawn: info.spawn || '', bags: info.bags || 0, status: 'ok' };
    }
    batches[id].seenAt = Date.now(); persist();
    showBag(bag);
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
      if (currentBag && batchOf(currentBag) === id && $('#v-bag').classList.contains('on')) return;
      var last = Math.max(b.syncedAt || 0, b.seenAt || 0);
      if (!last) { b.seenAt = now; return; }   // batch from before this rule: start its clock now
      if (now - last > hrs * 3600000) gone.push(id);
    });
    gone.forEach(removeBatch);
    persist();
    if (gone.length) { applyOverview(); loadOverview(); }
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
        sp[k] = (k === 'days' || k === 'weight' || k === 'flush' || k === 'leftGap') ? Math.max(0, Math.round(Number(f.value) || 0)) : f.value;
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

  // ---------- actions ----------
  function addEvent(e) {
    e.id = uid(); e.ts = new Date().toISOString(); e.batch = batchOf(e.bag); e.device = cfg.device || ''; e.synced = false;
    events.push(e); persist(); sync();
  }

  document.addEventListener('click', function (ev) {
    var t = ev.target.closest('[data-act],[data-tab],[data-reason],[data-batch],[data-bag],[data-abag]');
    if (!t) return;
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
    if (act === 'home') return show('home');
    if (act === 'batches') return show('data');
    if (act === 'saveFruiting') {
      addEvent({ bag: currentBag, type: 'fruiting' });
      toast(currentBag + ' sent to fruiting');
      return show(prevTab === 'alerts' ? 'alerts' : 'scan');
    }
    if (act === 'settings') return show('settings');
    if (act === 'back') return prevView === 'bag' && currentBag ? showBag(currentBag) : show(prevView);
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
      var what = e.type === 'harvest' ? 'Delete the ' + grams(e.grams) + ' entry?' : e.type === 'fruiting' ? 'Undo sent to fruiting?' : 'Undo the discard?';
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
    return [e.id, e.ts, localIso(d), e.batch, e.bag, bagNo(e.bag), e.type, e.flush || '', e.type === 'harvest' ? e.grams : '',
            e.reason || '', e.note || '', b.species || '', b.inoc || '', b.spawn || '', b.bags || '', e.device || cfg.device || ''];
  }
  var COLS = ['entry_id','timestamp','date','batch','bag','bag_no','type','flush','grams','reason','note','species','inoculation','spawn','bags_in_batch','device'];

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
  window.addEventListener('online', function () { checkBatches(); sync(); loadOverview(); });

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
                    computeAlerts: computeAlerts, loadOverview: loadOverview,
                    state: function () { return { batches: batches, events: events, cfg: cfg, remote: remote, overview: overview }; } };
  applyTheme();
  applyOverview();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(function () {});
  updateSyncUi();
  autoRemove();
  show(location.hash === '#settings' ? 'settings' : 'home');   // labels.html links here for species defaults
  // check batches scanned offline, then tell the user about any the tracker does not know
  checkBatches(function () { setTimeout(alertMissing, 300); });
  sync();
  loadOverview();
})();
