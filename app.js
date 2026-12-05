/* MycoQR - scan a substrate bag, log harvest weight or discard it; track liquid cultures (LC jars) and
   spawn runs (grain bags) the same way, linked parent -> child.
   Batches must exist in the tracker (Google Sheet). Entries are kept on the phone and sent to the tracker;
   a batch leaves the phone a while after it is fully sent (Settings). */
(function () {
  'use strict';

  var $ = function (s) { return document.querySelector(s); };
  // the Print tab's "< MycoQR" link (target="mycoqr-app") comes back to this tab instead of opening the app inside the Print tab
  try { window.name = 'mycoqr-app'; } catch (e) {}
  var MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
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
  if (!cfg.theme) cfg.theme = 'auto';                  // auto = light or dark, as the phone is set
  if ([30, 90, 180].indexOf(cfg.statDays) < 0) cfg.statDays = 180;   // Data: batches inoculated in the last 30 / 90 / 180 days
  if (cfg.beBasis !== 'dry') cfg.beBasis = 'wet';      // Data: the substrate weight on the labels is the wet (hydrated) or the dry weight
  if (!(cfg.water >= 0 && cfg.water <= 90)) cfg.water = 60;   // % water in the wet mix, for biological efficiency
  if (!cfg.off || typeof cfg.off !== 'object') cfg.off = {};   // trial features switched off on this phone: {key: true} (Settings)
  if (!cfg.flt || typeof cfg.flt !== 'object') cfg.flt = {};   // list filters: {sub / AG / LC / SP: {sp: species, st: 'active' | 'done'}}
  if (cfg.scanMode !== 'many') cfg.scanMode = 'one';           // Scan: open each label, or put many on a list (bulk scanner)
  var remote = {};   // batch id -> {bag id -> {harvests, fruiting, discard}} as last read from the tracker (not stored)
  var lookedAt = {};   // batch id -> when the tracker was last asked about it (?batch=)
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
  // Trial features (owner 2026-12-05: "how will we know if its good to have or not if we dont try first?"). All on by default;
  // each can be switched off per phone in Settings > Trial features, so what does not help on the farm can go. [key, name, what]
  var FEATURES = [
    ['batchActs', 'Whole-batch actions', 'Substrate batch page: send every incubating bag to fruiting, or finish the rest, in one go (with undo)'],
    ['nextFlush', 'Next-flush estimate', 'Bag page and Today: when the next harvest is due for a species that fruits again (Lion\'s Mane); no "remove" reminder while it is still to come'],
    ['beBag', 'BE per bag', 'Bag page and a batch\'s bag list: biological efficiency of each bag, rated against the farm\'s own average for the species'],
    ['stageTap', 'Tap the stage bar', 'Tap a count under a stage bar (incubating, fruiting, discarded...) to see only those bags, jars or plates'],
    ['filters', 'List filters', 'Substrate, agar, LC and spawn lists: show one species, and active or finished batches'],
    ['activity', 'Activity from every phone', 'Home: the latest entries from all phones with the phone\'s name, and a day-by-day list'],
    ['lines', 'Culture-line totals', 'Agar, LC and spawn batch pages, and Data: what each culture went on to produce'],
    ['bulkScan', 'Bulk scanner', 'Scan: put many labels on a list in a row, then save one action for all (fruiting, harvest weights, discard, stage)']
  ];
  function on(f) { return !cfg.off[f]; }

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
  // 'AG' (agar), 'LC' (liquid culture) or 'SP' (spawn run) for a culture batch or unit id, '' for substrate
  function kindOf(id) { var m = /^(AG|LC|SP)-/.exec(String(id || '')); return m ? m[1] : ''; }
  function isCulture(id) { return !!kindOf(id); }
  function isUnitId(id) { return /-\d{1,3}$/.test(id); }
  function onView(v) { var el = $('#v-' + v); return !!el && el.classList.contains('on'); }
  function bagNo(bag) { var m = /-(\d+)$/.exec(bag); return m ? parseInt(m[1], 10) : 0; }

  function grams1(g) { return grams(Math.round(g)); }
  function kg(g) { return g >= 1000 ? (Math.round(g / 10) / 100) + ' kg' : grams1(g); }
  function shortDate(t) {
    var d = /^\d{4}-\d{2}-\d{2}$/.test(t || '') ? new Date(+t.slice(0, 4), +t.slice(5, 7) - 1, +t.slice(8, 10)) : new Date(t);
    return isNaN(d) ? '' : d.getDate() + ' ' + MONTHS[d.getMonth()];
  }

  // ---------- look: icons and the small parts every screen is built from (styles in app.css) ----------
  var ICONS = {
    left: '<path d="m15 6-6 6 6 6"/>', right: '<path d="m9 6 6 6-6 6"/>', plus: '<path d="M12 5v14M5 12h14"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>',
    alert: '<path d="M12 3.5 22 20.5H2z"/><path d="M12 10v4.5M12 17.5v.5"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/>',
    cal: '<rect x="3" y="4.5" width="18" height="16.5" rx="2.5"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/>',
    step: '<path d="m5 6 6 6-6 6M12 6l6 6-6 6"/>',
    inoc: '<path d="m14 4 6 6"/><path d="m17 7-9.5 9.5-3 .5.5-3L14.5 4.5"/><path d="m3 21 3-3"/>',
    sprout: '<path d="M12 21v-8"/><path d="M12 13c0-4.5 3-7.5 8-7.5 0 5-3 7.5-8 7.5z"/><path d="M12 15c0-3.5-2.2-5.5-7-5.5 0 4 2.2 5.5 7 5.5z"/>',
    harvest: '<path d="M3.5 11.5a8.5 8.5 0 0 1 17 0z"/><path d="M9.5 11.5V18a2.5 2.5 0 0 0 5 0v-6.5"/>',
    drop: '<path d="M12 3s6 6.4 6 11a6 6 0 0 1-12 0c0-4.6 6-11 6-11z"/>',
    bin: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3"/>',
    printer: '<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><rect x="7" y="14" width="10" height="7"/>',
    flask: '<path d="M9 3h6"/><path d="M10 3v6L5 18a2 2 0 0 0 1.8 3h10.4A2 2 0 0 0 19 18l-5-9V3"/><path d="M7.5 14h9"/>',
    grain: '<path d="M8 3h8l-1 3H9z"/><path d="M9 6c-3 2-4 5-4 9a6 6 0 0 0 6 6h2a6 6 0 0 0 6-6c0-4-1-7-4-9"/><circle cx="10" cy="13" r="1"/><circle cx="14" cy="15" r="1"/><circle cx="12" cy="18" r="1"/><circle cx="14" cy="11" r="1"/>',
    block: '<path d="M7 3h10l1 4H6z"/><rect x="5" y="7" width="14" height="14" rx="2"/>',
    fridge: '<rect x="6" y="2.5" width="12" height="19" rx="2"/><path d="M6 10h12M9 5.5v2M9 13v3"/>',
    refresh: '<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/>',
    plate: '<circle cx="12" cy="12" r="9"/><circle cx="9" cy="10" r="1.6"/><circle cx="14.5" cy="14" r="2.2"/>'
  };
  function ic(n, cls) {
    return '<svg' + (cls ? ' class="' + cls + '"' : '') + ' viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[n] || '') + '</svg>';
  }
  function pill(text, tone) { return '<span class="pill ' + (tone || '') + '">' + esc(text) + '</span>'; }
  function backBtn(attr, label) { return '<button class="back" ' + attr + '>' + ic('left') + esc(label) + '</button>'; }
  function pageHead(title, subHtml, extra) {
    return '<div class="pagehead"><div class="t"><h1>' + esc(title) + '</h1>' + (subHtml ? '<div class="sub">' + subHtml + '</div>' : '') + '</div>' + (extra || '') + '</div>';
  }
  // details, label over value in two columns: [label, value (html), small line under it, full width]
  function dl(cells) {
    return '<div class="dl">' + cells.filter(Boolean).map(function (c) {
      return '<div' + (c[3] ? ' class="wide"' : '') + '><div class="k">' + esc(c[0]) + '</div><div class="v">' + c[1] + (c[2] ? '<small>' + esc(c[2]) + '</small>' : '') + '</div></div>';
    }).join('') + '</div>';
  }
  // a list row. o: {title (text) or html, sub / end (html), attr (makes it tappable), button, icon, tone, chev, cls}
  function row(o) {
    var tag = o.button ? 'button' : 'div';
    return '<' + tag + ' class="r' + (o.attr && !o.button ? ' tap' : '') + (o.cls ? ' ' + o.cls : '') + '"' + (o.attr ? ' ' + o.attr : '') + '>' +
      (o.icon ? '<span class="ic ' + (o.tone || '') + '">' + ic(o.icon) + '</span>' : '') +
      '<div class="main"><b>' + (o.html || esc(o.title)) + '</b>' + (o.sub ? '<div class="s">' + o.sub + '</div>' : '') + '</div>' +
      (o.end ? '<span class="end">' + o.end + '</span>' : '') + (o.chev ? ic('right', 'chev') : '') + '</' + tag + '>';
  }
  // an action that folds open: tap the row and its form shows under it
  function actFold(icon, tone, title, sub, body) {
    return '<details class="act"><summary class="r"><span class="ic ' + tone + '">' + ic(icon) + '</span><div class="main"><b>' + esc(title) + '</b>' +
      (sub ? '<div class="s">' + esc(sub) + '</div>' : '') + '</div>' + ic('right', 'chev') + '</summary><div class="body">' + body + '</div></details>';
  }
  // steps [{label, at, icon, lost}]: a step is reached when it has a date; the line runs up to the last one reached
  function timeline(steps) {
    var last = -1;
    steps.forEach(function (s, i) { if (s.at) last = i; });
    return '<div class="tl">' + steps.map(function (s, i) {
      var cls = i > last ? 'next' : s.lost ? 'lost' : i < last || i === steps.length - 1 ? 'done' : 'cur', when = '';
      if (s.at) {
        var to = null;
        for (var j = i + 1; j < steps.length; j++) if (steps[j].at) { to = steps[j].at; break; }
        var d = to ? dayGap(s.at, to) : i === steps.length - 1 ? null : daysAgo(s.at);
        when = esc(shortDate(s.at)) + (d != null ? '<br>' + d + ' d' : '');
      } else if (i < last) when = 'not logged';
      return '<div class="st ' + cls + '"><div class="dot">' + ic(cls === 'lost' ? 'x' : cls === 'done' ? 'check' : s.icon) + '</div>' +
             '<b>' + esc(s.label) + '</b>' + (when ? '<small>' + when + '</small>' : '') + '</div>';
    }).join('') + '</div>';
  }
  // where a jar / bag is: growing, ready, fruiting (substrate), done (used up, finished) or lost (discarded)
  var CAT_TONE = { grow: 'blue', ready: 'green', fruit: 'green', done: '', lost: 'red' };
  var CULT_NAMES = { grow: 'growing', ready: 'ready', done: 'used up', lost: 'discarded' };
  var SUB_NAMES = { grow: 'incubating', fruit: 'fruiting', done: 'finished', lost: 'discarded' };
  function unitCat(st) { return st.done ? (st.gone.reason === 'Used up' ? 'done' : 'lost') : st.ready ? 'ready' : 'grow'; }
  function bagCat(st) { return st.discard ? (/^Finished/i.test(st.discard.reason || '') ? 'done' : 'lost') : st.fruiting || st.harvests.length ? 'fruit' : 'grow'; }
  function unitTone(st) {
    return st.done ? CAT_TONE[unitCat(st)] : st.label === 'In fridge' ? 'teal' : st.ready ? 'green' : st.stage === 'No growth yet' ? 'amber' : 'blue';
  }
  // a bar split by how many jars / bags are in each state, with the counts under it.
  // tap (trial feature stageTap): each part and count can be tapped to list only those units (data-scat = the state)
  function stageBar(n, names, tap) {
    var keys = ['grow', 'fruit', 'ready', 'done', 'lost'], total = 0;
    tap = !!tap && on('stageTap');
    keys.forEach(function (k) { total += n[k] || 0; });
    if (!total) return '';
    var at = function (k) { return tap ? ' data-scat="' + k + '"' : ''; };
    return '<div class="sbar' + (tap ? ' taps' : '') + '">' + keys.map(function (k) { return n[k] ? '<i class="s-' + k + '"' + at(k) + ' style="width:' + (100 * n[k] / total) + '%"></i>' : ''; }).join('') + '</div>' +
      '<div class="legend">' + keys.map(function (k) {
        if (!n[k]) return '';
        var label = '<em><b>' + n[k] + '</b> ' + esc(names[k]) + '</em>';
        return tap ? '<button type="button" class="s-' + k + '"' + at(k) + ' aria-pressed="false">' + label + '</button>' : '<span class="s-' + k + '">' + label + '</span>';
      }).join('') + '</div>';
  }
  // which state a batch page lists (stageTap): {id: batch, cat: state, fresh: just set by tapping a list card's bar}
  var stageCat = { id: '', cat: '' };
  // show only the rows (data-cat) in the state picked on a batch page, and light its part of the bar
  function applyStageFilter(page) {
    var id = page.id === 'v-batches' ? currentSubBatch : currentCultBatch, cat = stageCat.id === id ? stageCat.cat : '', shown = 0;
    if (cat && !page.querySelector('.legend [data-scat="' + cat + '"]')) cat = stageCat.cat = '';   // none left in that state: all of them
    [].forEach.call(page.querySelectorAll('.rows [data-cat]'), function (r) { r.hidden = !!cat && r.dataset.cat !== cat; if (!r.hidden) shown++; });
    [].forEach.call(page.querySelectorAll('.sbar [data-scat], .legend [data-scat]'), function (b) {
      var o = b.dataset.scat === cat; b.classList.toggle('on', o); if (b.tagName === 'BUTTON') b.setAttribute('aria-pressed', String(o));
    });
    [].forEach.call(page.querySelectorAll('.sbar, .legend'), function (x) { x.classList.toggle('f', !!cat); });
    var m = page.querySelector('.unitsMeta');
    if (m) {
      if (m.dataset.all == null) m.dataset.all = m.innerHTML;
      m.innerHTML = cat ? shown + ' shown - <a class="lnk" data-scat="' + cat + '">show all</a>' : m.dataset.all;
    }
  }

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
    remote[id] = j.bags || {}; lookedAt[id] = Date.now();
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
      showBag(c.bag, 'scan');
    }
    function offline() {   // cannot ask the tracker: keep the bag, check later
      var x = batches[c.batch] || { species: '', inoc: '', days: 0, spawn: '', bags: 0, kind: kindOf(c.batch) };
      if (x.status !== 'ok' && x.status !== 'missing') { applyInfo(x, c.info); x.status = 'unchecked'; }
      batches[c.batch] = x;
      open();
    }
    if (b && b.status === 'ok') {
      open();
      if (navigator.onLine) lookup(c.batch).then(function (j) {   // refresh what other phones have logged (not while a weight is being typed)
        if (takeLookup(c.batch, j) && currentBag === c.bag && (onView('bag') || onView('unit')) && !editing('bag') && !editing('unit')) showBag(c.bag);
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
              'Add it from the Labels page (Send to Print, then Add to tracker) before logging its bags.'));
        return;
      }
      open(); sync();
    }).catch(function () { looking = false; offline(); });
    return true;
  }
  // Bulk scanner: get a scanned label's batch ready for logging, as openCode does, without opening the bag.
  // cb(true): known, looked up, or held unchecked with no internet; cb(false): the tracker does not have the batch.
  function prepBatch(c, cb) {
    var b = batches[c.batch];
    function keep() { var x = batches[c.batch]; x.bags = Math.max(x.bags || 0, bagNo(c.bag)); x.seenAt = Date.now(); persist(); cb(true); }
    function offline() {
      var x = batches[c.batch] || { species: '', inoc: '', days: 0, spawn: '', bags: 0, kind: kindOf(c.batch) };
      if (x.status !== 'ok' && x.status !== 'missing') { applyInfo(x, c.info); x.status = 'unchecked'; }
      batches[c.batch] = x; keep();
    }
    if (b && b.status === 'ok') return keep();
    if (!navigator.onLine) return offline();
    lookup(c.batch).then(function (j) {
      if (!takeLookup(c.batch, j)) { updateSyncUi(); return cb(false); }
      keep(); sync();
    }, function () { offline(); });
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
    function ro(x) { return x && !mine[x.id] ? { id: x.id, ts: x.ts, grams: x.grams, flush: x.flush, reason: x.reason, note: x.note, device: x.device || '', ro: true } : null; }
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
  // bagFrom / unitFrom: where a bag or jar was opened from. Its back button and saved entries return there:
  // scan, alerts (Today), home (recent activity), batch (its substrate batch) or list (its LC / spawn batch)
  var currentBag = null, prevView = 'home', prevTab = 'scan', bagFrom = 'scan', todoAt = '';
  // listFrom 'data': the Agar / LC / Spawn / Substrate list was opened from a Data stat, so its back link goes to Data;
  // dataAt: how far Data was scrolled when something on it was opened, so a back link to Data lands there again
  var listFrom = '', dataAt = 0;
  function show(view) {
    document.querySelectorAll('.view').forEach(function (v) { v.classList.toggle('on', v.id === 'v-' + view); });
    if (view !== 'settings') prevView = view;
    if (view === 'scan' || view === 'alerts' || view === 'data' || view === 'home') { prevTab = view; listFrom = ''; if (view !== 'data') dataAt = 0; }
    // the lit tab: a bag or jar under the tab it was opened from, a substrate batch under Data, LC and spawn under Home
    // (under Data when they were opened from it)
    var viaData = listFrom === 'data' || cultBack === 'data';
    var from = view === 'bag' ? bagFrom : view === 'unit' ? unitFrom : '';
    var tab = from ? (from === 'batch' ? batchTab : from === 'list' ? (viaData ? 'data' : 'home') : from === 'activity' ? 'home' : from) : view === 'batches' ? batchTab :
              /^(cult|sub|cultbatch)$/.test(view) && (listFrom === 'data' || view === 'cultbatch' && cultBack === 'data') ? 'data' :
              /^(cult|sub$|activity$)/.test(view) ? 'home' : view;
    document.querySelectorAll('nav button').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === tab); });
    $('nav').hidden = view === 'settings' || view === 'cultnew';   // Settings and the batch form have their own way back
    $('#setBtn').hidden = view === 'settings';
    if (view === 'scan') { renderScanUi(); startCam(); } else stopCam();
    if (view === 'home') renderHome();
    if (view === 'data') {   // stats need every tracker read: start the stale ones first, so the page shows it is refreshing
      if (!overview || Date.now() - overview.at > 10 * 60000) loadOverview();
      CULT_KINDS.forEach(function (k) { if (!cult[k] || Date.now() - cult[k].at > 10 * 60000) loadCult(k); });
      renderData();
    }
    if (view === 'alerts') {
      refreshAlerts();
      if (!overview || Date.now() - overview.at > 10 * 60000) loadOverview();
      if (!cult.SP || Date.now() - cult.SP.at > 10 * 60000) loadCult('SP');
    }
    if (view === 'sub') { renderSub(); if (!overview || Date.now() - overview.at > 5 * 60000) loadOverview(); }
    if (view === 'settings') renderSettings();
    if (view === 'activity') {   // entries from every phone: the tracker reads, refreshed when they are old
      renderActivity();
      if (!overview || Date.now() - overview.at > 5 * 60000) loadOverview();
      CULT_KINDS.forEach(function (k) { if (!cult[k] || Date.now() - cult[k].at > 5 * 60000) loadCult(k); });
    }
    if (view === 'cult') { renderCult(); if (!cult[curKind] || Date.now() - cult[curKind].at > 5 * 60000) loadCult(curKind); }
    $('main').scrollTop = 0;
  }
  // back to Data, scrolled to where it was left
  function backToData() { var at = dataAt; show('data'); $('main').scrollTop = at; }
  // back to Today, at the list the bag was opened from
  function backToToday() {
    show('alerts');
    var el = todoAt && document.getElementById(todoAt);
    if (el) el.scrollIntoView({ block: 'start' });
  }
  // true while something is being typed or picked on a screen: a background refresh must not wipe it
  function editing(v) {
    var el = $('#v-' + v), a = document.activeElement;
    if (!el || !el.classList.contains('on')) return false;
    return !!el.querySelector('details[open], .chips button.on') || (el.contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) ||
      [].some.call(el.querySelectorAll('input[type=text], input[type=number]'), function (i) { return !!i.value; });
  }
  function xBtn(id) { return '<button class="x" data-act="void" data-id="' + esc(id) + '" aria-label="Delete">' + ic('x') + '</button>'; }
  function cap(s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); }
  // expected fruiting day of a substrate batch (ms), or null
  function fruitDate(b) {
    var days = Number(b.days) || MQDefaults.rule(b.species).days;
    return /^\d{4}-\d{2}-\d{2}$/.test(b.inoc || '') && days > 0 ? midnight(b.inoc) + days * DAY : null;
  }
  function batchNotes(id, status, fix) {
    return status === 'unchecked' ? '<div class="note">Not checked with the tracker yet - entries are held on this phone and checked when there is internet.</div>' :
           status === 'missing' ? '<div class="note red">' + esc(id) + ' is not in the tracker. Entries stay on this phone and are not sent. ' + esc(fix) + '</div>' : '';
  }
  function statusPill(status) { return status === 'unchecked' ? pill('Not checked', 'amber') : status === 'missing' ? pill('Not in tracker', 'red') : ''; }

  function showBag(bag, from) {
    if (isCulture(bag)) return showUnit(bag, from);
    if (from) bagFrom = from;
    currentBag = bag;
    var id = batchOf(bag), b = batches[id] || {};
    var st = bagState(bag), harvests = st.harvests, discard = st.discard, fruiting = st.fruiting, cat = bagCat(st);
    var age = daysSince(b.inoc), total = bagTotal(bag), exp = fruitDate(b), fin = cat === 'done';
    var firstH = harvests.map(function (e) { return e.ts; }).sort()[0] || null;
    // trial features: when the next flush is due, and the bag's biological efficiency against the species average
    var spx = b.species || (overviewBatch(id) || {}).species || '';   // a batch not on the phone yet: the tracker read knows it
    var nf = on('nextFlush') && spx ? nextFlush(bag, spx, st) : null, be = on('beBag') && spx ? bagBe(bag, { species: spx }, st) : null;
    var h = bagFrom === 'alerts' ? backBtn('data-act="today"', 'Today') : bagFrom === 'home' ? backBtn('data-act="home"', 'Home') :
            bagFrom === 'batch' ? backBtn('data-batch="' + esc(id) + '"', id) : bagFrom === 'data' ? backBtn('data-act="batches"', 'Data') :
            bagFrom === 'activity' ? backBtn('data-act="activity"', 'Activity') : backBtn('data-act="scan"', 'Scan next bag');
    h += batchNotes('Batch ' + id, b.status, 'Add it from the Labels page.');
    h += '<div class="card"><div class="idrow"><p class="bigid">' + esc(bag) + '</p>' + pill(cap(SUB_NAMES[cat]), CAT_TONE[cat]) + '</div>' +
      '<div class="muted">' + esc((shortSpecies(b.species) || 'Species not known yet') + (b.bags ? ' - bag ' + bagNo(bag) + ' of ' + b.bags : '')) + '</div>' +
      timeline([{ label: 'Inoculated', at: b.inoc, icon: 'inoc' },
                { label: 'Fruiting', at: fruiting ? fruiting.ts : null, icon: 'sprout' },
                { label: harvests.length > 1 ? harvests.length + ' harvests' : 'Harvest', at: firstH, icon: 'harvest' },
                { label: discard ? (fin ? 'Finished' : 'Discarded') : 'Done', at: discard ? discard.ts : null, icon: 'check', lost: !!discard && !fin }]) +
      dl([['Total yield', esc(kg(total)), harvests.length ? harvests.length + ' flush' + (harvests.length === 1 ? '' : 'es') : 'nothing logged yet'],
          nf && nf.at ? ['Next flush', esc(fmtDate(nf.at)), relDays(nf.at) + ' - ' + (nf.gap.learned ? 'your bags: ' + nf.gap.days + ' days apart' : 'first guess, ' + nf.gap.days + ' days')] :
            nf ? ['Flushes', esc(harvests.length + ' of ' + nf.flushes), 'all in - finish the bag when it is spent'] : null,
          be ? ['BE', esc(pct(be.be)) + (be.look ? ' ' + pill(be.look[1], be.look[0]) : ''),
                be.soFar ? 'so far: ' + harvests.length + ' of ' + be.flushes + ' flushes' :
                be.avg ? shortSpecies(spx) + ' average ' + pct(be.avg.be) + ' (' + plural(be.avg.bags, 'bag') + ')' : 'rated once 3 finished bags have one'] : null,
          fruiting ? ['Sent to fruiting', esc(fmtDate(fruiting.ts)), b.inoc ? 'day ' + dayGap(b.inoc, fruiting.ts) : ''] :
                     ['Expected fruiting', exp ? esc(fmtDate(exp)) : '-', exp && !discard ? relDays(exp) : ''],
          ['Inoculated', esc(fmtDate(b.inoc)), age != null ? 'day ' + age : ''],
          ['Spawn', b.spawn ? linkIds(b.spawn) : '-']]) + '</div>';

    if (discard) {
      h += '<div class="card"><h2>' + (fin ? 'Finished ' : 'Discarded ') + esc(fmtDate(discard.ts)) + '</h2><div>' + esc(discard.reason) +
           (discard.note ? ' - ' + esc(discard.note) : '') + '</div>' +
           (discard.ro ? '<div class="hint" style="margin-top:6px">Logged in the tracker - change it in the sheet.</div>' :
                         '<button class="btn line small" data-act="void" data-id="' + esc(discard.id) + '">Undo discard</button>') + '</div>';
    } else {
      // the usual next step is the big button; the rest fold open
      var harvestForm = '<input class="big" type="number" id="g" inputmode="decimal" min="0" step="0.1" placeholder="grams">' +
                        '<button class="btn" data-act="saveHarvest">' + ic('check') + 'Save weight</button>';
      var discardForm = '<div class="chips danger" id="reasons">' + REASONS.map(function (r) { return '<button data-reason="' + esc(r) + '">' + esc(r) + '</button>'; }).join('') +
                        '</div><input type="text" id="note" placeholder="Note (optional)">' +
                        '<button class="btn red" data-act="saveDiscard" disabled>' + ic('bin') + 'Discard bag</button>';
      h += '<div class="card list">' + (!fruiting && !harvests.length ?
        '<div class="prim"><button class="btn" data-act="saveFruiting">' + ic('sprout') + 'Sent to fruiting</button>' +
          '<div class="muted">Tap when the bag is opened and moved to fruiting.</div></div>' +
          actFold('harvest', 'green', 'Log harvest - flush 1', 'Weight in grams', harvestForm) :
        '<div class="prim"><h2>Log harvest - flush ' + (harvests.length + 1) + '</h2>' + harvestForm + '</div>') +
        actFold('bin', 'red', 'Discard this bag', 'Contamination, stall or finished', discardForm) + '</div>';
    }

    if (harvests.length) {
      h += '<div class="card list"><div class="card-h"><h2>Harvests</h2><span class="meta">' + esc(kg(total)) + '</span></div><div class="rows">' +
        harvests.map(function (e) {
          return row({ title: grams(e.grams), sub: 'Flush ' + e.flush + ' - ' + esc(fmtDate(e.ts)) + (on('activity') && e.device ? ' - ' + esc(e.device) : ''), icon: 'harvest', tone: 'green', end: e.ro ? 'in tracker' : xBtn(e.id) });
        }).join('') + '</div></div>';
    }
    if (fruiting && !discard && !fruiting.ro) {
      h += '<button class="btn line small" data-act="void" data-id="' + esc(fruiting.id) + '">Undo sent to fruiting</button>';
    }
    $('#v-bag').innerHTML = h;
    show('bag');
  }
  // after an entry on a bag: back to where it was opened from (the next bag to scan, the Today list, its batch)
  function afterBagAction() {
    if (bagFrom === 'alerts') return backToToday();
    if (bagFrom === 'home') return show('home');
    if (bagFrom === 'data') return backToData();
    if (bagFrom === 'activity') return show('activity');
    if (bagFrom === 'batch') return showBatch(batchOf(currentBag));
    show('scan');
  }

  var EVENT_LOOK = { harvest: ['harvest', 'green'], fruiting: ['sprout', 'green'], progress: ['step', 'blue'], used: ['drop', 'teal'], usedup: ['check', ''], discard: ['bin', 'red'] };
  function eventLook(e) { return EVENT_LOOK[e.type === 'discard' && (e.reason === 'Used up' || /^Finished/.test(e.reason || '')) ? 'usedup' : e.type] || ['step', '']; }
  // what an entry was: "Harvest 820 g (flush 1)", "LC: Half colonised", "Spawn: Used 400 g for LM-26-B03"
  function entryText(e) {
    var k = kindOf(e.bag), pre = k ? KINDS[k].short + ': ' : '';
    return e.type === 'harvest' ? 'Harvest ' + grams(e.grams) + (e.flush ? ' (flush ' + e.flush + ')' : '') :
           e.type === 'fruiting' ? 'Sent to fruiting' : e.type === 'progress' ? pre + e.reason :
           e.type === 'used' ? pre + usedText(e) : pre + (e.reason === 'Used up' || /^Finished/.test(e.reason || '') ? e.reason : 'Discarded - ' + e.reason);
  }
  function renderHome() {
    renderCultTiles();
    refreshAlerts();
    var all = on('activity'), list = all ? activity() : events.filter(function (e) { return !e.voided && e.type !== 'void'; }).reverse();
    $('#recentMeta').textContent = all ? 'all phones' : 'this phone';
    $('#recent').innerHTML = list.length ? list.slice(0, all ? 6 : 5).map(function (e) { return actRow(e, false, all); }).join('') +
      (all ? row({ button: true, attr: 'data-act="activity"', icon: 'cal', title: 'All activity', sub: 'Day by day, with the phone that logged each entry', chev: true }) : '') :
      '<div class="empty"><b>Nothing logged yet</b>Print labels for a batch, then scan a bag.</div>';
  }

  // ---------- activity from every phone (trial feature activity) ----------
  // Every entry known here, newest first: substrate harvests, fruiting and discards from the tracker reads (overview, batch
  // look-ups), agar / LC / spawn logs from their reads, and this phone's own entries, sent or not. The tracker keeps one
  // fruiting and one discard per bag. Tracker entries carry the name of the phone that sent them (Code.gs, 2026-12-05).
  function activity() {
    var seen = {}, out = [];
    events.forEach(function (e) {
      if (e.type === 'void') { seen[e.ref] = 1; return; }
      seen[e.id] = 1;
      if (!e.voided) out.push(e);
    });
    function add(bag, x, type) {
      if (!x || !x.id || seen[x.id]) return;
      seen[x.id] = 1;
      out.push({ id: x.id, ts: x.ts, bag: bag, batch: batchOf(bag), type: type || x.type, grams: x.grams, flush: x.flush, reason: x.reason,
                 note: x.note, child: x.child, ml: x.ml, device: x.device || '', ro: true });
    }
    Object.keys(remote).forEach(function (id) {
      var bags = remote[id] || {};
      Object.keys(bags).forEach(function (bag) {
        var r = bags[bag] || {};
        if (isCulture(id)) (r.log || []).forEach(function (x) { add(bag, x); });
        else { (r.harvests || []).forEach(function (x) { add(bag, x, 'harvest'); }); add(bag, r.fruiting, 'fruiting'); add(bag, r.discard, 'discard'); }
      });
    });
    return out.sort(function (a, b) { return a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0; });
  }
  // the phone that logged an entry: "this phone", "this phone, not sent yet", another phone's name, or '' (not known)
  function whoText(e) {
    if (!e.ro && !e.synced) return 'this phone, not sent yet';
    return e.device && e.device === cfg.device ? 'this phone' : e.device || '';
  }
  function clock(ts) { var d = new Date(ts); return isNaN(d) ? '' : pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function dayName(iso) {
    var a = daysAgo(iso), d = new Date(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
    return a === 0 ? 'Today' : a === 1 ? 'Yesterday' : DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + (d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : '');
  }
  // an entry as a row: which bag / jar, what happened, when (the time on the Activity page, the date on Home), who
  function actRow(e, timeOnly, who) {
    var look = eventLook(e), by = who ? whoText(e) : '';
    return row({ title: e.bag, sub: esc([entryText(e), by].filter(Boolean).join(' - ')), end: esc(timeOnly ? clock(e.ts) : shortDate(e.ts)),
                 icon: look[0], tone: look[1], attr: 'data-bag="' + esc(e.bag) + '"' });
  }
  var actPhone = '';   // Activity: one phone's entries only ('' = every phone)
  function renderActivity() {
    var all = activity(), phones = {}, noName = 0;
    all.forEach(function (e) { if (e.device) phones[e.device] = 1; else if (e.ro) noName++; });
    var names = Object.keys(phones).sort();
    if (actPhone && !phones[actPhone]) actPhone = '';
    var list = all.filter(function (e) { return !actPhone || e.device === actPhone; }), shown = list.slice(0, 300);
    var dayOf = shown.map(function (e) { var d = new Date(e.ts); return isNaN(d) ? '' : localIso(d); }), cnt = {}, day = null;
    dayOf.forEach(function (d) { cnt[d] = (cnt[d] || 0) + 1; });
    var h = backBtn('data-act="home"', 'Home') + pageHead('Activity', esc(plural(list.length, 'entry', 'entries') + (actPhone ? ' from ' + actPhone : ', every phone')),
      '<button class="iconbtn" data-act="actRefresh" title="Check the tracker again" aria-label="Check the tracker again">' + ic('refresh') + '</button>');
    if (names.length > 1) h += '<div class="lf"><div class="seg" role="group" aria-label="Phone">' + [['', 'All phones']].concat(names.map(function (n) { return [n, n]; })).map(function (o) {
      return segBtn('data-act="actPhone" data-v="' + esc(o[0]) + '"', actPhone === o[0], o[1]);
    }).join('') + '</div></div>';
    if (noName) h += '<div class="hint" style="margin:0 2px 12px">' + plural(noName, 'entry has', 'entries have') + ' no phone name yet: it comes with the next tracker read.</div>';
    shown.forEach(function (e, i) {
      if (dayOf[i] !== day) {
        if (day !== null) h += '</div></div>';
        day = dayOf[i];
        h += '<div class="card list"><div class="card-h"><h2>' + esc(day ? dayName(day) : 'Date not known') + '</h2><span class="meta">' + plural(cnt[day], 'entry', 'entries') + '</span></div><div class="rows">';
      }
      h += actRow(e, true, !actPhone);
    });
    if (day !== null) h += '</div></div>';
    if (!shown.length) h += '<div class="card"><div class="empty"><b>No activity yet</b>Entries from every phone show here once the tracker has been read.</div></div>';
    h += '<div class="hint center" style="margin-top:8px">' + esc(readText() + '. Substrate batches inoculated in the last ' + ALERT.windowDays + ' days and every agar, LC and spawn batch' +
         (list.length > shown.length ? '; the latest ' + shown.length + ' entries' : '') + '.') + '</div>';
    $('#v-activity').innerHTML = h;
  }
  // Substrate totals: batches from the tracker read and this phone
  function glance() {
    var out = { batches: 0, fruiting: 0, grams: 0 };
    alertBatches().forEach(function (info) {
      var s = batchSum(info.batch, info.bags || 0);
      out.batches++; out.fruiting += s.n.fruit || 0; out.grams += s.grams;
    });
    return out;
  }
  // a substrate batch's bags by state (grow / fruit / done / lost) and its yield
  function batchSum(id, count) {
    var s = { n: {}, grams: 0, harvested: 0 };
    bagIds(id, count != null ? count : (batches[id] || {}).bags || 0).forEach(function (bag) {
      var st = bagState(bag), c = bagCat(st), g = 0;
      st.harvests.forEach(function (x) { g += Number(x.grams) || 0; });
      s.n[c] = (s.n[c] || 0) + 1; s.grams += g;
      if (g) s.harvested++;
    });
    return s;
  }

  function renderBatches() {
    var ids = Object.keys(batches).filter(function (id) { return !isCulture(id); }).sort().reverse();
    if (!ids.length) {
      $('#batchList').innerHTML = '<div class="card"><div class="empty"><b>No batches on this phone</b>Scan a bag label and its batch shows here.</div></div>';
      return;
    }
    $('#batchList').innerHTML = ids.map(function (id) {
      var b = batches[id], s = batchSum(id);
      return '<div class="card tap" data-batch="' + esc(id) + '"><div class="card-h"><h2>' + esc(id) + statusTag(b) + '</h2><span class="meta">' + esc(kg(s.grams)) + '</span></div>' +
        '<div class="muted">' + esc([shortSpecies(b.species), b.inoc ? 'inoculated ' + fmtDate(b.inoc) : ''].filter(Boolean).join(' - ')) + '</div>' +
        stageBar(s.n, SUB_NAMES) + '</div>';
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

  // ---------- next flush and BE per bag (trial features nextFlush, beBag) ----------
  // Days from one harvest to the next for a species: the median of the farm's own bags once 3 bags have a second flush,
  // until then the first guess in Settings > Species defaults (flushGap; owner 2026-12-05 on the gap: "not sure. i dont have
  // data yet"). Harvests under 5 days apart are taken as one flush picked twice and left out. memo: {species: result}.
  function flushGap(species, memo) {
    var n = shortSpecies(species).toLowerCase();
    if (memo && memo[n]) return memo[n];
    var gaps = [], bags = 0, out = { days: MQDefaults.rule(species).flushGap, learned: false, bags: 0 };
    alertBatches().forEach(function (info) {
      if (shortSpecies(info.species).toLowerCase() !== n) return;
      bagIds(info.batch, Number(info.bags) || 0).forEach(function (bag) {
        var ts = bagState(bag).harvests.map(function (x) { return x.ts; }).sort(), got = false;
        for (var i = 1; i < ts.length; i++) { var d = dayGap(ts[i - 1], ts[i]); if (d >= 5) { gaps.push(d); got = true; } }
        if (got) bags++;
      });
    });
    out.bags = bags;
    if (bags >= 3) {
      gaps.sort(function (a, b) { return a - b; });
      var m = gaps.length >> 1;
      out.days = gaps.length % 2 ? gaps[m] : Math.round((gaps[m - 1] + gaps[m]) / 2);
      out.learned = true;
    }
    if (memo) memo[n] = out;
    return out;
  }
  // a substrate bag's next harvest while its species gives more flushes than are logged: {flush (its number), at (ms), gap,
  // flushes}; {done: true, flushes} once all are in; null before the first harvest or once the bag is finished / discarded
  function nextFlush(bag, species, st, memo) {
    st = st || bagState(bag);
    if (st.discard || !st.harvests.length) return null;
    var fl = MQDefaults.rule(species).flushes, n = st.harvests.length;
    if (n >= fl) return { done: true, flushes: fl };
    var last = Math.max.apply(null, st.harvests.map(function (x) { return midnight(x.ts); })), g = flushGap(species, memo);
    return { flush: n + 1, at: last + g.days * DAY, gap: g, flushes: fl };
  }
  // label weight per bag of a substrate batch (g): the tracker's, else the species default in Settings; 0 = not known
  function labelWeight(id, species) {
    var o = overviewBatch(id);
    return Number(o && o.weight) || Number((batches[id] || {}).weight) || speciesWeight(species);
  }
  // the farm's own BE for a species, pooled over harvested bags that are finished (finished, discarded, or every flush in);
  // skip = the bag being rated. null under 3 bags.
  function speciesBe(species, skip) {
    var n = shortSpecies(species).toLowerCase(), fl = MQDefaults.rule(species).flushes, share = dryShare(), g = 0, dry = 0, bags = 0;
    alertBatches().forEach(function (info) {
      if (shortSpecies(info.species).toLowerCase() !== n) return;
      var w = labelWeight(info.batch, info.species); if (!w) return;
      bagIds(info.batch, Number(info.bags) || 0).forEach(function (bag) {
        if (bag === skip) return;
        var st = bagState(bag), t = 0;
        st.harvests.forEach(function (x) { t += Number(x.grams) || 0; });
        if (!t || !(st.discard || st.harvests.length >= fl)) return;
        g += t; dry += w * share; bags++;
      });
    });
    return bags >= 3 ? { be: 100 * g / dry, bags: bags } : null;
  }
  // a harvested bag's BE: {be, soFar (flushes still to come), flushes, avg (the species'), look: [tone, word]}; null with no weight
  function bagBe(bag, b, st) {
    var total = 0, fl = MQDefaults.rule(b.species).flushes, w = labelWeight(batchOf(bag), b.species);
    st.harvests.forEach(function (x) { total += Number(x.grams) || 0; });
    if (!total || !w) return null;
    var out = { be: 100 * total / (w * dryShare()), soFar: !st.discard && st.harvests.length < fl, flushes: fl, avg: null, look: null };
    if (!out.soFar) {
      out.avg = speciesBe(b.species, bag);
      if (out.avg) { var r = out.be / out.avg.be; out.look = r >= 1.15 ? ['green', 'Above average'] : r <= 0.85 ? ['amber', 'Below average'] : ['', 'About average']; }
    }
    return out;
  }

  // ---------- alerts: bags left on the shelf ----------
  var DAY = 86400000;
  function midnight(t) { var d = /^\d{4}-\d{2}-\d{2}$/.test(t) ? new Date(+t.slice(0, 4), +t.slice(5, 7) - 1, +t.slice(8, 10)) : new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function daysAgo(t) { return Math.round((midnight(Date.now()) - midnight(t)) / DAY); }
  function dayGap(a, b) { return Math.round((midnight(b) - midnight(a)) / DAY); }
  // "in 3 days", "today", "2 days ago"
  function relDays(t) {
    var d = Math.round((midnight(t) - midnight(Date.now())) / DAY);
    return d === 0 ? 'today' : d > 0 ? 'in ' + d + ' day' + (d === 1 ? '' : 's') : -d + ' day' + (d === -1 ? '' : 's') + ' ago';
  }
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
    var out = [], memo = {};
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
        // trial feature nextFlush: a bag with a flush still to come is not left on the shelf until that flush is late too
        var nf = s.harvests.length && on('nextFlush') ? nextFlush(bag, info.species, s, memo) : null;
        if (nf && nf.at) c.forEach(function (x) {
          if (x.kind === 'left' && nf.at + ALERT.flushGap * DAY > x.due) { x.due = nf.at + ALERT.flushGap * DAY; x.why = 'Flush ' + nf.flush + ' was due ' + shortDate(nf.at) + ', not harvested yet'; }
        });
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
  // ---------- Today: what is behind, due today and due this week ----------
  // Behind = computeAlerts() (late by the gaps in ALERT). Today and This week come from the expected dates:
  //   fruit / fruitSoon     substrate bag not sent to fruiting (no harvest either), fruiting date reached / within 7 days
  //   spCheck / spSoon      spawn bag not fully colonised, expected ready date reached / within 7 days
  //   spUse                 spawn bag ready (or part used) and not late yet
  // A bag that is behind is listed only there. Agar and LC are left out: no alerts for them (the user's rule).
  function board() {
    var behind = computeAlerts(), late = {}, today = [], week = [], now = midnight(Date.now());
    behind.forEach(function (a) { a.group = a.kind; late[a.bag] = 1; });
    function add(list, group, bag, info, why, at) { list.push({ group: group, bag: bag, batch: info.batch, species: info.species || '', why: why, at: at }); }
    function recent(info) { return info.bags > 0 && /^\d{4}-\d{2}-\d{2}$/.test(info.inoc || '') && daysAgo(info.inoc) <= ALERT.windowDays; }
    function weekday(t) { return DAYS[new Date(t).getDay()] + ', ' + relDays(t); }
    alertBatches().forEach(function (info) {
      var exp = recent(info) ? fruitDate(info) : null; if (!exp) return;
      var d = Math.round((exp - now) / DAY); if (d > 7) return;
      bagIds(info.batch, info.bags).forEach(function (bag) {
        if (late[bag]) return;
        var s = bagState(bag); if (s.discard || s.fruiting || s.harvests.length) return;
        if (d <= 0) add(today, 'fruit', bag, info, 'Fruiting date ' + relDays(exp), exp);
        else add(week, 'fruitSoon', bag, info, 'Fruiting date ' + weekday(exp), exp);
      });
    });
    if (on('nextFlush')) {   // trial feature: the next flush of bags that fruit again (Lion's Mane), on its estimated date
      var memo = {};
      alertBatches().forEach(function (info) {
        if (!recent(info) || MQDefaults.rule(info.species).flushes < 2) return;
        bagIds(info.batch, info.bags).forEach(function (bag) {
          if (late[bag]) return;
          var nf = nextFlush(bag, info.species, null, memo); if (!nf || !nf.at) return;
          var d = Math.round((nf.at - now) / DAY), guess = nf.gap.learned ? '' : ' (first guess)';
          if (d <= 0) add(today, 'flush', bag, info, 'Flush ' + nf.flush + ' due ' + relDays(nf.at) + guess, nf.at);
          else if (d <= 7) add(week, 'flushSoon', bag, info, 'Flush ' + nf.flush + ' due ' + weekday(nf.at) + guess, nf.at);
        });
      });
    }
    cultBatches('SP').forEach(function (info) {
      if (!recent(info) || (batches[info.batch] && batches[info.batch].status === 'missing')) return;
      var days = Number(info.days) || MQDefaults.rule(info.species).spawnDays;
      var exp = midnight(info.inoc) + days * DAY, d = Math.round((exp - now) / DAY);
      unitIds(info.batch, info.bags).forEach(function (u) {
        if (late[u]) return;
        var s = unitStatus(u); if (s.done) return;
        if (s.ready) return add(today, 'spUse', u, info, s.usedAt ? 'Part used ' + shortDate(s.usedAt) : s.readyAt ? 'Ready since ' + shortDate(s.readyAt) : 'Ready', s.readyAt ? midnight(s.readyAt) : exp);
        if (d <= 0) add(today, 'spCheck', u, info, 'Due ready ' + relDays(exp) + (s.stage ? ' - now ' + s.stage.toLowerCase() : ' - nothing logged yet'), exp);
        else if (d <= 7) add(week, 'spSoon', u, info, 'Due ready ' + weekday(exp), exp);
      });
    });
    function byDate(a, b) { return a.at - b.at || (a.bag < b.bag ? -1 : 1); }
    return { behind: behind, today: today.sort(byDate), week: week.sort(byDate) };
  }
  // [what to do, why] per group
  var GROUPS = {
    wait: ['Send to fruiting', 'Past the fruiting date'], left: ['Remove after fruiting', 'Flush window is over'],
    rest: ['Remove leftovers', 'Most of the batch is discarded'], spwait: ['Check spawn', 'Not colonised in time'],
    spuse: ['Use spawn', 'Ready ' + ALERT.spawnUseGap + '+ days, not used'], spleft: ['Finish spawn', 'Part used and left'],
    sprest: ['Finish spawn leftovers', 'Most of the batch is used'],
    fruit: ['Send to fruiting', 'Fruiting date reached'], spCheck: ['Check spawn', 'Due fully colonised'],
    spUse: ['Spawn ready to use', 'Fully colonised'],
    fruitSoon: ['Fruiting this week', 'Substrate bags'], spSoon: ['Spawn due ready', 'Grain bags'],
    flush: ['Next flush due', 'Estimated from the last harvest'], flushSoon: ['Next flush this week', 'Bags that fruit again']
  };
  // the three parts of the board: [key, colour, icon, title, groups in order, text when empty]
  var BOARD = [['behind', 'red', 'alert', 'Behind', ['wait', 'left', 'rest', 'spwait', 'spuse', 'spleft', 'sprest'], 'Nothing is behind'],
               ['today', 'amber', 'sun', 'Today', ['fruit', 'flush', 'spCheck', 'spUse'], 'Nothing due today'],
               ['week', 'blue', 'cal', 'This week', ['fruitSoon', 'flushSoon', 'spSoon'], 'Nothing due in the next 7 days']];
  function boardHtml(bd, foot) {
    return BOARD.map(function (s) {
      var list = bd[s[0]], n = {};
      list.forEach(function (a) { n[a.group] = (n[a.group] || 0) + 1; });
      var rows = s[4].filter(function (g) { return n[g]; }).map(function (g) {
        return '<button class="brow" data-todo="' + g + '"><span class="bn">' + n[g] + '</span><span class="bt"><b>' + esc(GROUPS[g][0]) + '</b>' +
               '<small>' + esc(GROUPS[g][1]) + '</small></span>' + ic('right') + '</button>';
      }).join('');
      return '<div class="bsec ' + s[1] + '"><div class="bhead">' + ic(s[2]) + esc(s[3]) + '<span class="n">' + list.length + '</span></div>' +
             (rows || '<div class="bnone">' + esc(s[5]) + '</div>') + '</div>';
    }).join('') + (foot ? '<div class="bfoot">' + esc(foot) + '</div>' : '');
  }
  function readText() { return overview ? 'Tracker read ' + agoText(overview.at) : 'Tracker not read yet - this phone only'; }
  function refreshAlerts() {
    var bd = board(), list = bd.behind, d = new Date();
    var badge = $('#alertBadge'); badge.hidden = !list.length; badge.textContent = list.length;
    $('#homeBoard').innerHTML = boardHtml(bd, readText());
    if (!onView('alerts')) return list;
    $('#todaySub').textContent = DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + ' - ' + readText();
    $('#alertSummary').innerHTML = boardHtml(bd, '');
    var html = '';
    BOARD.forEach(function (s) {
      s[4].forEach(function (g) {
        var items = bd[s[0]].filter(function (a) { return a.group === g; });
        if (!items.length) return;
        html += '<div class="card list" id="todo-' + g + '"><div class="card-h"><h2>' + esc(GROUPS[g][0]) + '</h2>' + pill(s[3], s[1]) + '</div><div class="rows">' +
          items.map(function (a) {
            return row({ title: a.bag, sub: esc([shortSpecies(a.species), a.why].filter(Boolean).join(' - ')), attr: 'data-abag="' + esc(a.bag) + '"', chev: true });
          }).join('') + '</div></div>';
      });
    });
    $('#alertList').innerHTML = html;
    $('#alertRules').innerHTML = (overviewOld ? '<div class="note red">The tracker script is an older version, so only batches on this phone are checked. Redeploy the script to cover every batch.</div>' : '') +
      (cultOld.SP ? '<div class="note red">The tracker script has no Spawn Run yet, so only spawn batches on this phone are checked. Redeploy the script.</div>' : '') +
      '<p><b>Behind</b>: a substrate bag ' + ALERT.fruitGap + ' days past its expected fruiting date and not sent to fruiting; still there ' +
      ALERT.flushGap + ' days after its flush window (14 days unless changed in Settings); or left over when most of its batch is discarded and the species gap has passed. ' +
      'A spawn bag ' + ALERT.spawnGap + ' days past its expected ready date and not fully colonised; ready for ' + ALERT.spawnUseGap + ' days and not used; part used ' +
      ALERT.spawnLeftGap + ' days ago and not finished; or left over when most of its batch is used up or discarded.</p>' +
      (on('nextFlush') ? '<p><b>Next flush</b> (trial): for a species that fruits again (Settings > Species defaults, flushes per bag: Lion\'s Mane 2) the next flush is due ' +
        'the last harvest + the days between flushes: the farm\'s own median once 3 bags have had a second flush, until then the first guess in Settings (14 days). ' +
        'The bag shows under Today from that date and under This week before it, and is not counted as left on the shelf until that flush is ' + ALERT.flushGap + ' days late.</p>' : '') +
      '<p><b>Today</b>: substrate bags at their fruiting date, spawn bags at their expected ready date and not logged fully colonised yet, and spawn ready to use.</p>' +
      '<p><b>This week</b>: the same dates in the next 7 days.</p>' +
      '<p>Open a bag and log what happened (sent to fruiting, a harvest, a stage, a use, finished or discarded) to clear it. Batches inoculated more than ' +
      ALERT.windowDays + ' days ago are left out. Agar and LC have no reminders.</p>';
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
        if (!j || !j.ok || !j.batches) { overviewOld = true; refreshAlerts(); if (onView('data')) renderData(); if (loud) toast('Tracker script needs updating'); return; }
        overviewOld = false;
        overview = { at: Date.now(), batches: j.batches, bags: j.bags || {} };
        save('mq_overview', overview); applyOverview();
        if (onView('home')) renderHome(); else refreshAlerts();
        if (onView('data')) renderData();
        if (onView('sub')) renderSub();
        if (onView('activity')) renderActivity();
        if (loud) toast('Tracker read');
      })
      .catch(function () { overviewBusy = false; if (onView('data')) renderData(); if (loud) toast('Could not reach the tracker'); });
  }
  // An alert can be for a batch that is no longer on this phone: bring it back from the tracker's details.
  function openAlertBag(bag) {
    var id = batchOf(bag);
    if (isCulture(id)) { ensureCultBatch(id); return showUnit(bag, 'alerts'); }
    if (!takeSubstrateBatch(id)) return;
    showBag(bag, 'alerts');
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
  // ---------- whole-batch actions (trial feature batchActs) ----------
  // The owner moves a whole batch to fruiting on one day (2026-12-05: "For now, whole batch on a single day"), and a batch
  // ends with its last bags finished or discarded together. Each bag still gets its own entry; the entries of one action
  // share a tag (e.bulk, kept on the phone only) so the whole action can be undone for 12 hours.
  function batchActs(id, s, open) {
    if (!on('batchActs')) return '';
    var grow = s.n.grow || 0, undo = lastBulk(id), h = '';
    if (grow) h += actFold('sprout', 'green', 'Send all to fruiting', plural(grow, 'incubating bag') + ', logged today',
      '<button class="btn" data-act="batchFruit">' + ic('sprout') + 'Sent to fruiting - ' + plural(grow, 'bag') + '</button>' +
      '<div class="hint" style="margin-top:8px">Each bag gets its own entry, as if it was scanned. Undo shows here afterwards.</div>');
    if (open) h += actFold('bin', 'red', 'Finish or discard the rest', plural(open, 'bag') + ' not finished or discarded yet',
      chips('bdisc', REASONS, 'danger') + '<input type="text" id="batchNote" placeholder="Note (optional)">' +
      '<button class="btn red" data-act="batchDiscard" data-need="bdisc" disabled>' + ic('bin') + 'Save for ' + plural(open, 'bag') + '</button>');
    if (undo) h += row({ button: true, attr: 'data-act="bulkUndo" data-id="' + esc(undo.id) + '" data-ub="' + esc(id) + '"', icon: 'refresh',
      title: 'Undo: ' + undo.what, sub: esc(plural(undo.n, 'bag') + ', ' + agoText(undo.at)) });
    return h ? '<div class="card list">' + h + '</div>' : '';
  }
  // the latest whole-batch / bulk action on a batch from this phone in the last 12 hours: {id, n, at, what}, or null
  function lastBulk(id) {
    var g = {}, best = null;
    events.forEach(function (e) {
      if (!e.bulk || e.batch !== id || e.voided || e.type === 'void') return;
      var x = g[e.bulk] || (g[e.bulk] = { id: e.bulk, n: 0, at: 0, e: e });
      x.n++; x.at = Math.max(x.at, Date.parse(e.ts) || 0);
    });
    Object.keys(g).forEach(function (k) { if (!best || g[k].at > best.at) best = g[k]; });
    return best && Date.now() - best.at < 12 * 3600000 ? { id: best.id, n: best.n, at: best.at, what: bulkWhat(best.e) } : null;
  }
  function bulkWhat(e) {
    return !e ? '' : e.type === 'fruiting' ? 'sent to fruiting' : e.type === 'harvest' ? 'harvests' : e.type === 'progress' ? e.reason :
           e.reason === 'Used up' || /^Finished/.test(e.reason || '') ? 'finished' : 'discarded - ' + e.reason;
  }
  var batchBack = '', batchTab = 'data', currentSubBatch = null;
  function showBatch(id) {
    var b = batches[id]; if (!b) return;
    if (!onView('batches') && !onView('bag')) {   // back to where the batch was opened from (Substrate, a lineage link, or Data)
      batchBack = onView('sub') ? backBtn('data-act="sub"', 'Substrate') :
                  onView('cultbatch') && currentCultBatch ? backBtn('data-cbatch="' + esc(currentCultBatch) + '"', currentCultBatch) :
                  onView('unit') && currentBag ? backBtn('data-unit="' + esc(currentBag) + '"', currentBag) : backBtn('data-act="batches"', 'Data');
      batchTab = onView('data') || onView('home') || onView('sub') && listFrom === 'data' ? 'data' : 'home';
      if (!(stageCat.fresh && stageCat.id === id)) stageCat = { id: '', cat: '' };   // opened afresh: every bag, unless its bar was tapped
    }
    stageCat.fresh = false; currentSubBatch = id;
    var s = batchSum(id), rows = '', age = daysSince(b.inoc), exp = fruitDate(b), open = 0;
    var w = on('beBag') ? labelWeight(id, b.species) : 0, share = dryShare();   // BE per bag (trial feature)
    bagsOf(id).forEach(function (bag) {
      var st = bagState(bag), c = bagCat(st), f = st.harvests.length, parts = [], tot = f ? bagTotal(bag) : 0;
      if (f) parts.push(kg(tot) + ' from ' + f + ' flush' + (f === 1 ? '' : 'es') + (w ? ', BE ' + pct(100 * tot / (w * share)) : ''));
      if (c === 'lost') parts.push(st.discard.reason);
      else if (c === 'done') parts.push('finished ' + shortDate(st.discard.ts));
      else if (st.fruiting && !f) parts.push('fruiting since ' + shortDate(st.fruiting.ts));
      else if (!f) parts.push('incubating');
      if (!st.discard) open++;
      rows += row({ title: 'Bag ' + pad(bagNo(bag)), sub: esc(cap(parts.join(' - '))), end: pill(cap(SUB_NAMES[c]), CAT_TONE[c]), attr: 'data-bag="' + esc(bag) + '" data-cat="' + c + '"', chev: true });
    });
    var mine = events.filter(function (e) { return e.batch === id && !e.voided && e.type !== 'void'; }).length;
    $('#v-batches').innerHTML = batchBack + batchNotes('Batch ' + id, b.status, 'Add it from the Labels page.') +
      '<div class="card"><div class="idrow"><p class="bigid">' + esc(id) + '</p>' + statusPill(b.status) + '</div>' +
      '<div class="muted">' + esc((shortSpecies(b.species) || 'Species not known yet') + ' - ' + (b.bags || 0) + ' bags') + '</div>' +
      stageBar(s.n, SUB_NAMES, true) +
      '<div class="stats"><div><b>' + esc(kg(s.grams)) + '</b><span>Yield</span></div><div><b>' + s.harvested + '</b><span>Bags harvested</span></div>' +
      '<div><b>' + (s.harvested ? esc(grams1(s.grams / s.harvested)) : '-') + '</b><span>Avg per bag</span></div></div>' +
      dl([['Inoculated', esc(fmtDate(b.inoc)), age != null ? 'day ' + age : ''], ['Expected fruiting', exp ? esc(fmtDate(exp)) : '-', exp ? relDays(exp) : ''],
          ['Spawn', b.spawn ? linkIds(b.spawn) : '-', '', true]]) + '</div>' +
      batchActs(id, s, open) +
      '<div class="card list"><div class="card-h"><h2>Bags</h2><span class="meta unitsMeta">' + (b.bags || 0) + '</span></div><div class="rows">' + rows + '</div></div>' +
      '<button class="btn redline small" data-act="delBatch" data-id="' + esc(id) + '">' + ic('bin') + 'Delete batch from this phone</button>' +
      '<div class="hint center" style="margin-top:8px">' + mine + ' entr' + (mine === 1 ? 'y' : 'ies') + ' on this phone. The tracker copy is not touched.</div>';
    applyStageFilter($('#v-batches'));
    show('batches');
    if (b.status === 'ok' && !remote[id] && navigator.onLine) {   // fetch other phones' and removed entries once
      lookup(id).then(function (j) { if (takeLookup(id, j) && $('#v-batches').classList.contains('on') && !editing('batches')) showBatch(id); }).catch(function () {});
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
    if (gone.length) { applyOverview(); CULT_KINDS.forEach(function (k) { applyCult(k); }); loadOverview(); CULT_KINDS.forEach(function (k) { loadCult(k); }); }
    if (gone.length && $('#v-home').classList.contains('on')) renderHome();
  }

  function renderData() {
    renderStats();
    renderBatches();
    var h = live('harvest').length, d = live('discard').length;
    $('#countLine').textContent = h + ' harvest entries, ' + live('fruiting').length + ' sent to fruiting, ' + d + ' discards, ' + Object.keys(batches).length + ' batches on this phone.';
    $('#nameNeeded').hidden = !!cfg.device;
    updateSyncUi();
  }

  // ---------- Data: yield, biological efficiency and contamination ----------
  // Read-only: substrate batches from the tracker overview (180 days back) and this phone, agar / LC / spawn from their tracker
  // reads. Only batches inoculated in the period picked count (cfg.statDays). A bag, jar or plate is lost when it is discarded
  // for any reason but "Finished" (substrate) or "Used up" (cultures); contamination is the losses whose reason starts "Contam".
  // Loss reasons in the order they are drawn, each with its own colour (app.css .l-*)
  var LOSSES = [['green', 'Green mould'], ['bact', 'Bacterial'], ['cobweb', 'Cobweb'], ['contam', 'Other contamination'],
                ['stall', 'Stall, no growth'], ['other', 'Other']];
  function lossOf(reason) {
    var r = String(reason || '').trim();
    if (!r || /^(finished|used up)/i.test(r)) return '';
    if (/^contam/i.test(r)) return /green/i.test(r) ? 'green' : /bacter/i.test(r) ? 'bact' : /cobweb/i.test(r) ? 'cobweb' : 'contam';
    return /^stall|no growth/i.test(r) ? 'stall' : 'other';
  }
  function isContam(k) { return k === 'green' || k === 'bact' || k === 'cobweb' || k === 'contam'; }
  // a contamination rate (%) -> [colour, icon, word]: up to 5% low, up to 15% watch, above that high
  var RATE_LOW = 5, RATE_HIGH = 15;
  function rateLook(r) { return r == null ? ['grey', 'check', ''] : r <= RATE_LOW ? ['green', 'check', 'Low'] : r <= RATE_HIGH ? ['amber', 'alert', 'Watch'] : ['red', 'x', 'High']; }
  function rateTag(look) { return '<span class="pill st ' + look[0] + '">' + ic(look[1]) + esc(look[2]) + '</span>'; }
  function pct(x) { return x == null || !isFinite(x) ? '-' : (x > 0 && x < 10 ? Math.round(x * 10) / 10 : Math.round(x)) + '%'; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many || one + 's'); }
  function inPeriod(iso) { var d = daysSince(iso); return d != null && d <= cfg.statDays; }
  function byInocDesc(a, b) { return a.inoc < b.inoc ? 1 : a.inoc > b.inoc ? -1 : 0; }
  // substrate weight per bag from Settings > Species defaults, for a batch with none in the tracker
  function speciesWeight(species) {
    var n = shortSpecies(species).toLowerCase();
    var d = MQDefaults.load().species.filter(function (x) { return shortSpecies(x.name).toLowerCase() === n; })[0];
    return d ? Number(d.weight) || 0 : 0;
  }
  // the share of the label weight that is dry substrate
  function dryShare() { return cfg.beBasis === 'dry' ? 1 : Math.min(1, Math.max(0.05, 1 - cfg.water / 100)); }
  // a substrate batch's spawn: the spawn batch when its Spawn Source names one, else the text before " - ", "," or "("
  function spawnKey(text) {
    var ref = refIn(text);
    if (ref) return { key: batchOf(ref), ref: batchOf(ref) };
    return { key: String(text || '').split(/\s+-\s+|,|\(/)[0].trim() || 'Not recorded', ref: '' };
  }
  // the LC batch a culture goes back to: the nearest LC in its lineage, '' when there is none
  function lcOf(ref) {
    if (!ref) return '';
    if (kindOf(ref) === 'LC') return batchOf(ref);
    var lc = '';
    ancestors(batchOf(ref)).forEach(function (a) { if (a.ref && kindOf(a.ref) === 'LC') lc = batchOf(a.ref); });
    return lc;
  }
  function addLoss(to, from) {
    Object.keys(from.lost).forEach(function (k) { to.lost[k] = (to.lost[k] || 0) + from.lost[k]; });
    to.lostN += from.lostN; to.contamN += from.contamN;
  }
  function yieldTally(name) {
    return { name: name, batches: 0, bags: 0, harvested: 0, grams: 0, f2: 0, flush: [0, 0, 0], lost: {}, lostN: 0, contamN: 0, beG: 0, beDry: 0, w: {} };
  }
  function lossTally(key, ref) { return { key: key, ref: ref || '', batches: 0, bags: 0, lost: {}, lostN: 0, contamN: 0, species: {}, spawn: {}, grams: 0, harvested: 0, beG: 0, beDry: 0 }; }

  // every figure on the Data page, for the period picked
  function statsData() {
    var dry = dryShare(), D = yieldTally('All');
    D.list = []; D.species = {}; D.spawn = {}; D.lc = {}; D.bestBag = null; D.bestCut = null; D.wFrom = { tracker: 0, species: 0, none: 0 };
    alertBatches().forEach(function (info) {
      var n = Number(info.bags) || 0;
      if (!n || !inPeriod(info.inoc)) return;
      var sp = shortSpecies(info.species) || 'Species not known';
      var w = Number(info.weight) || Number((batches[info.batch] || {}).weight) || 0, from = 'tracker';
      if (!w) { w = speciesWeight(info.species); from = w ? 'species' : 'none'; }
      var B = yieldTally(sp);
      B.id = info.batch; B.inoc = info.inoc || ''; B.bags = n; B.be = null;
      bagIds(info.batch, n).forEach(function (bag) {
        var st = bagState(bag), g = 0, second = false;
        st.harvests.forEach(function (x) {
          var gr = Number(x.grams) || 0, f = Math.min(3, Math.max(1, Number(x.flush) || 1));
          g += gr; B.flush[f - 1] += gr;
          if (f === 2) second = true;
          if (gr && (!D.bestCut || gr > D.bestCut.g)) D.bestCut = { bag: bag, g: gr, flush: Number(x.flush) || 1, ts: x.ts };
        });
        if (g) { B.harvested++; B.grams += g; if (!D.bestBag || g > D.bestBag.g) D.bestBag = { bag: bag, g: g, n: st.harvests.length, species: sp }; }
        if (second) B.f2++;
        var k = st.discard ? lossOf(st.discard.reason) : '';
        if (k) { B.lost[k] = (B.lost[k] || 0) + 1; B.lostN++; if (isContam(k)) B.contamN++; }
      });
      if (w && B.harvested) { B.beG = B.grams; B.beDry = w * dry * B.harvested; B.be = 100 * B.beG / B.beDry; B.w[w] = 1; }
      if (B.harvested) D.wFrom[from]++;
      D.list.push(B);
      [D, D.species[sp] || (D.species[sp] = yieldTally(sp))].forEach(function (T) {
        T.batches++; T.bags += n; T.harvested += B.harvested; T.grams += B.grams; T.f2 += B.f2; T.beG += B.beG; T.beDry += B.beDry;
        for (var i = 0; i < 3; i++) T.flush[i] += B.flush[i];
        Object.keys(B.w).forEach(function (x) { T.w[x] = 1; });
        addLoss(T, B);
      });
      // contamination by the spawn it was made with, and by the LC that spawn goes back to
      var sk = spawnKey(info.spawn), lk = lcOf(sk.ref);
      var G = D.spawn[sk.key] || (D.spawn[sk.key] = lossTally(sk.key, sk.ref)), L = D.lc[lk] || (D.lc[lk] = lossTally(lk, lk));
      [G, L].forEach(function (T) { T.batches++; T.bags += n; T.species[sp] = 1; addLoss(T, B); T.grams += B.grams; T.harvested += B.harvested; T.beG += B.beG; T.beDry += B.beDry; });
      if (sk.ref) L.spawn[sk.ref] = 1;
    });
    // each stage: plates, jars and bags started in the period, then the substrate bags above
    D.stages = CULT_KINDS.map(function (k) {
      var s = lossTally(k);
      cultBatches(k).forEach(function (b) {
        if (!inPeriod(b.inoc) || (batches[b.batch] && batches[b.batch].status === 'missing')) return;
        s.batches++;
        unitIds(b.batch, Number(b.bags) || 0).forEach(function (u) {
          var st = unitStatus(u), key = st.gone ? lossOf(st.gone.reason) : '';
          s.bags++;
          if (key) { s.lost[key] = (s.lost[key] || 0) + 1; s.lostN++; if (isContam(key)) s.contamN++; }
        });
      });
      return s;
    });
    var sub = lossTally('SUB');
    sub.bags = D.bags; sub.batches = D.batches; addLoss(sub, D);
    D.stages.push(sub);
    return D;
  }

  // the most common contamination in a tally: "mostly green mould"
  function mostly(t) {
    var top = '', n = 0;
    LOSSES.forEach(function (l) { if (isContam(l[0]) && (t.lost[l[0]] || 0) > n) { n = t.lost[l[0]]; top = l[1]; } });
    return top ? 'mostly ' + top.toLowerCase() : '';
  }
  // the smallest round scale (%) that holds the largest rate of a list; never under 20% so the High line (15%) is always
  // on the track and a long bar always means a high rate
  function rateScale(max) { var s = [20, 30, 50, 100]; for (var i = 0; i < s.length; i++) if (max <= s[i]) return s[i]; return 100; }
  // a bar from the baseline in parts [[value, class, title]]; its length is the parts' total against max
  function barHtml(parts, max, label) {
    var tot = 0;
    parts.forEach(function (p) { tot += p[0]; });
    if (!(tot > 0 && max > 0)) return '<div class="track"></div>';
    return '<div class="track" role="img" aria-label="' + esc(label) + '"><span class="bar" style="width:' + Math.max(1, Math.min(100, 100 * tot / max)).toFixed(1) + '%">' +
      parts.filter(function (p) { return p[0] > 0; }).map(function (p) { return '<i class="' + p[1] + '" style="flex-grow:' + p[0] + '" title="' + esc(p[2]) + '"></i>'; }).join('') +
      '</span></div>';
  }
  // a rate against its section's scale, filled in the colour of how bad it is; the track is a light step of that colour
  function meterHtml(rate, scale, label) {
    var w = rate > 0 ? Math.max(1.5, Math.min(100, 100 * rate / scale)).toFixed(1) : 0;
    return '<div class="meter ' + rateLook(rate)[0] + '" role="img" aria-label="' + esc(label) + '" title="' + esc(label) + '"><i style="width:' + w + '%"></i></div>';
  }
  // a name and its figure over a bar, with a line under it; attr makes it tappable
  function mrow(name, fig, bar, sub, attr) {
    return '<div class="mrow' + (attr ? ' tap' : '') + '"' + (attr ? ' ' + attr : '') + '><div class="mh"><b>' + name + '</b><span class="fig">' + fig + '</span></div>' +
      bar + (sub ? '<div class="ms">' + sub + '</div>' : '') + '</div>';
  }
  function keyHtml(list) {   // [[class, name, count or null]]
    return '<div class="keys">' + list.map(function (k) { return '<span><i class="' + k[0] + '"></i>' + esc(k[1]) + (k[2] != null ? ' <b>' + k[2] + '</b>' : '') + '</span>'; }).join('') + '</div>';
  }
  function kpi(icon, tone, label, value, sub, after) {
    return '<div class="kpi"><div class="k"><span class="ic ' + tone + '">' + ic(icon) + '</span>' + esc(label) + '</div>' +
      '<div class="v">' + esc(value) + (after || '') + '</div><div class="s">' + esc(sub) + '</div></div>';
  }
  function segBtn(attrs, on, text) { return '<button ' + attrs + ' aria-pressed="' + on + '"' + (on ? ' class="on"' : '') + '>' + esc(text) + '</button>'; }
  // one cut of the contamination: [{name (html), n (units), t (tally), unit, sub, attr}]; worst first unless keepOrder
  function rateRows(title, list, keepOrder) {
    if (!list.length) return '';
    var top = 0, cap = keepOrder ? list.length : 8;
    list.forEach(function (r) { r.rate = r.n ? 100 * r.t.contamN / r.n : null; top = Math.max(top, r.rate || 0); });
    if (!keepOrder) list.sort(function (a, b) { return (b.rate || 0) - (a.rate || 0) || b.n - a.n; });
    var scale = rateScale(top);
    return '<div class="subh">' + esc(title) + '<span>bar 0-' + scale + '%</span></div><div class="rows">' + list.slice(0, cap).map(function (r) {
      var look = rateLook(r.rate), word = r.n ? r.t.contamN + ' of ' + plural(r.n, r.unit) + ' contaminated' : 'none started in this period';
      return mrow(r.name, esc(pct(r.rate)) + (look[0] === 'amber' || look[0] === 'red' ? rateTag(look) : ''), meterHtml(r.rate, scale, word),
                  esc([r.sub, word, mostly(r.t)].filter(Boolean).join(', ')), r.attr);
    }).join('') + (list.length > cap ? noneRow((list.length - cap) + ' more, with lower rates') : '') + '</div>';
  }

  function renderStats() {
    var el = $('#stats');
    if (!el || (document.activeElement && document.activeElement.id === 'waterPct')) return;   // the water % is being typed
    var D = statsData(), dry = dryShare(), tableOpen = !!el.querySelector('details.tview[open]');
    var avg = D.harvested ? D.grams / D.harvested : null, be = D.beDry ? 100 * D.beG / D.beDry : null, cr = D.bags ? 100 * D.contamN / D.bags : null;
    var names = Object.keys(D.species).sort(function (a, b) { return D.species[b].grams - D.species[a].grams || (a < b ? -1 : 1); });
    var look = rateLook(cr), h = '';

    // the period: one row above everything it changes
    h += '<div class="filters"><div class="seg" role="group" aria-label="Period">' + [30, 90, 180].map(function (d) {
      return segBtn('data-act="statDays" data-days="' + d + '"', cfg.statDays === d, d + ' days');
    }).join('') + '</div><span class="hint">Batches inoculated in the last ' + cfg.statDays + ' days</span></div>';
    if (overviewOld) h += '<div class="note red">The tracker script is an older version, so only batches on this phone are counted. Redeploy the script.</div>';

    // headline figures
    h += '<div class="kpis">' +
      kpi('harvest', 'green', 'Harvested', D.grams ? kg(D.grams) : '0 g', D.harvested ? 'from ' + plural(D.harvested, 'bag') : 'nothing logged yet') +
      kpi('block', 'blue', 'Per harvested bag', avg ? grams1(avg) : '-', plural(D.batches, 'batch', 'batches') + ', ' + plural(D.bags, 'bag')) +
      kpi('sprout', 'teal', 'Biological efficiency', pct(be), cfg.beBasis === 'dry' ? 'labels give the dry weight' : 'dry = ' + Math.round(dry * 100) + '% of the label weight') +
      kpi('bin', look[0], 'Contamination', pct(cr), D.bags ? D.contamN + ' of ' + plural(D.bags, 'bag') : 'no bags yet', look[2] ? rateTag(look) : '') +
      '</div>';

    // yield by species, split by flush, then the best so far
    var maxG = 0, FL = ['Flush 1', 'Flush 2', 'Flush 3 and later'];
    names.forEach(function (n) { maxG = Math.max(maxG, D.species[n].grams); });
    h += '<div class="card list"><div class="card-h"><h2>Yield by species</h2><span class="meta">' + esc(kg(D.grams)) + '</span></div>';
    if (!D.batches) h += '<div class="empty"><b>No substrate batches</b>None inoculated in the last ' + cfg.statDays + ' days.</div>';
    else {
      if (D.flush[1] || D.flush[2]) h += '<div class="pad">' + keyHtml(FL.slice(0, D.flush[2] ? 3 : 2).map(function (f, i) { return ['fl' + (i + 1), f, null]; })) + '</div>';
      h += '<div class="rows">' + names.map(function (n) {
        var x = D.species[n];
        var sub = x.grams ? [plural(x.batches, 'batch', 'batches'), grams1(x.grams / x.harvested) + ' per harvested bag',
                             x.f2 ? 'flush 2 avg ' + grams1(x.flush[1] / x.f2) + ' (' + plural(x.f2, 'bag') + ')' : '']
                          : [plural(x.batches, 'batch', 'batches'), plural(x.bags, 'bag'), 'no harvest logged yet'];
        return mrow(esc(n), esc(x.grams ? kg(x.grams) : '-'),
          barHtml(x.flush.map(function (g, i) { return [g, 'fl' + (i + 1), FL[i] + ': ' + kg(g)]; }), maxG, n + ': ' + kg(x.grams)),
          esc(sub.filter(Boolean).join(', ')));
      }).join('') + '</div>';
      var best = D.list.filter(function (b) { return b.harvested >= 2; });   // one lucky bag does not make the best batch
      if (!best.length) best = D.list.filter(function (b) { return b.harvested; });
      best.sort(function (a, b) { return b.grams / b.harvested - a.grams / a.harvested; });
      if (D.bestBag) h += '<div class="subh">Best so far</div><div class="rows">' +
        row({ title: 'Best bag: ' + kg(D.bestBag.g), sub: esc(D.bestBag.bag + ', ' + D.bestBag.species + ', ' + plural(D.bestBag.n, 'harvest')),
              icon: 'harvest', tone: 'green', attr: 'data-bag="' + esc(D.bestBag.bag) + '"', chev: true }) +
        (best[0] ? row({ title: 'Best batch: ' + grams1(best[0].grams / best[0].harvested) + ' per bag',
              sub: esc(best[0].id + ', ' + best[0].name + ', ' + best[0].harvested + ' of ' + best[0].bags + ' bags harvested'),
              icon: 'block', tone: 'blue', attr: 'data-sbatch="' + esc(best[0].id) + '"', chev: true }) : '') +
        (D.bestCut && !(D.bestCut.bag === D.bestBag.bag && D.bestBag.n === 1) ? row({ title: 'Biggest single harvest: ' + grams1(D.bestCut.g),
              sub: esc(D.bestCut.bag + ', flush ' + D.bestCut.flush + ', ' + fmtDate(D.bestCut.ts)), icon: 'sprout', tone: 'teal',
              attr: 'data-bag="' + esc(D.bestCut.bag) + '"', chev: true }) : '') + '</div>';
    }
    h += '</div>';

    // biological efficiency: fresh weight per dry substrate, and what the dry weight is worked out from
    var beRows = names.filter(function (n) { return D.species[n].beDry > 0; }).map(function (n) {
      var x = D.species[n];
      return { n: n, x: x, be: 100 * x.beG / x.beDry };
    }).sort(function (a, b) { return b.be - a.be; });
    var beTop = 100;
    beRows.forEach(function (r) { beTop = Math.max(beTop, Math.ceil(r.be / 25) * 25); });
    var srcs = [D.wFrom.tracker ? plural(D.wFrom.tracker, 'batch', 'batches') + ' from the tracker' : '',
                D.wFrom.species ? plural(D.wFrom.species, 'batch', 'batches') + ' from the species default in Settings' : ''].filter(Boolean);
    var oldW = !!(overview && overview.batches.length && !overview.batches.some(function (b) { return 'weight' in b; }));
    h += '<div class="card list"><div class="card-h"><h2>Biological efficiency</h2><span class="meta">' + esc(pct(be)) + '</span></div>' +
      '<div class="pad muted">Grams of fresh mushrooms per 100 g of dry substrate, in the bags harvested.</div>' +
      (beRows.length ? '<div class="subh">By species<span>bar 0-' + beTop + '%</span></div><div class="rows">' + beRows.map(function (r) {
        var ws = Object.keys(r.x.w), w = ws.length === 1 ? +ws[0] : 0;
        return mrow(esc(r.n), esc(pct(r.be)), barHtml([[r.be, 'be', r.n + ': ' + pct(r.be)]], beTop, r.n + ': ' + pct(r.be)),
          esc([w ? kg(w) + ' bags, ' + kg(w * dry) + ' dry' : 'bags of different weights', grams1(r.x.grams / r.x.harvested) + ' fresh per harvested bag'].join(', ')));
      }).join('') + '</div>' : noneRow('No harvested bags with a substrate weight in this period.')) +
      '<div class="subh">Substrate weight on the labels</div><div class="pad basis">' +
      '<div class="seg" role="group" aria-label="The substrate weight on the labels is">' +
        segBtn('data-act="beBasis" data-basis="wet"', cfg.beBasis === 'wet', 'Wet, water added') +
        segBtn('data-act="beBasis" data-basis="dry"', cfg.beBasis === 'dry', 'Dry, before water') + '</div>' +
      (cfg.beBasis === 'wet' ? '<label class="inl">Water in the wet mix<input type="number" id="waterPct" inputmode="numeric" min="0" max="90" step="1" value="' + cfg.water + '">%</label>' : '') +
      '<div class="hint">' + esc((cfg.beBasis === 'wet' ? 'Dry substrate = label weight × ' + Math.round(dry * 100) + '%. ' : 'Dry substrate = label weight. ') +
        (srcs.length ? 'Bag weight: ' + srcs.join(', ') + '. ' : '') +
        (D.wFrom.none ? plural(D.wFrom.none, 'batch', 'batches') + ' left out: no weight. ' : '') +
        (oldW ? 'Redeploy the tracker script to read each batch\'s own weight.' : '')) + '</div></div></div>';

    // contamination: what the lost bags died of, then the rate by species, spawn, LC and stage
    var stall = D.lost.stall || 0, other = D.lost.other || 0, parts = LOSSES.filter(function (l) { return D.lost[l[0]]; });
    h += '<div class="card list"><div class="card-h"><h2>Contamination</h2><span class="meta">' + esc(D.contamN + ' of ' + plural(D.bags, 'bag')) + '</span></div>';
    if (D.lostN) h += '<div class="pad"><div class="muted">' + esc(plural(D.lostN, 'substrate bag') + ' lost: ' +
        [D.contamN ? D.contamN + ' to contamination' : '', stall ? stall + ' stalled' : '', other ? other + ' for other reasons' : ''].filter(Boolean).join(', ') + '.') + '</div>' +
      '<div class="tall" role="img" aria-label="' + esc('Lost bags by reason: ' + parts.map(function (l) { return l[1] + ' ' + D.lost[l[0]]; }).join(', ')) + '">' +
      parts.map(function (l) {
        var v = D.lost[l[0]], share = Math.round(100 * v / D.lostN);
        return '<i class="l-' + l[0] + '" style="flex-grow:' + v + '" title="' + esc(l[1] + ': ' + plural(v, 'bag') + ', ' + share + '%') + '"><span>' + share + '%</span></i>';
      }).join('') + '</div>' + keyHtml(parts.map(function (l) { return ['l-' + l[0], l[1], D.lost[l[0]]]; })) + '</div>';
    else h += '<div class="pad muted">' + (D.bags ? 'No substrate bags lost in this period.' : 'No substrate batches in this period.') + '</div>';
    h += rateRows('By species', names.map(function (n) { var x = D.species[n]; return { name: esc(n), n: x.bags, t: x, unit: 'bag', sub: plural(x.batches, 'batch', 'batches') }; }));
    h += rateRows('By spawn', Object.keys(D.spawn).map(function (k) {
      var G = D.spawn[k];
      return { name: esc(k), n: G.bags, t: G, unit: 'bag', sub: Object.keys(G.species).join(', '), attr: G.ref ? 'data-cbatch="' + esc(G.ref) + '"' : '' };
    }));
    h += rateRows('Traced back to the LC', Object.keys(D.lc).map(function (k) {
      var L = D.lc[k], ns = Object.keys(L.spawn).length;
      return { name: esc(k || 'Not traced to an LC'), n: L.bags, t: L, unit: 'bag',
               sub: k ? plural(ns, 'spawn batch', 'spawn batches') + ' into ' + plural(L.batches, 'substrate batch', 'substrate batches') : 'spawn not in the tracker, or made without an LC',
               attr: k ? 'data-cbatch="' + esc(k) + '"' : '' };
    }));
    var STAGE = { AG: ['Agar plates', 'plate'], LC: ['LC jars', 'jar'], SP: ['Spawn bags', 'bag'], SUB: ['Substrate bags', 'bag'] };
    h += rateRows('By stage', D.stages.map(function (s) {
      var S = STAGE[s.key];
      return { name: esc(S[0]), n: s.bags, t: s, unit: S[1], sub: s.key !== 'SUB' && !cult[s.key] && !s.bags ? 'not read from the tracker yet' : '',
               attr: s.key === 'SUB' ? 'data-act="sub"' : 'data-act="cult" data-kind="' + s.key + '"' };
    }), true);
    h += '<div class="pad ratekey">' + rateTag(rateLook(0)) + '<span>up to ' + RATE_LOW + '%</span>' + rateTag(rateLook(RATE_HIGH)) + '<span>up to ' + RATE_HIGH + '%</span>' +
      rateTag(rateLook(100)) + '<span>above</span><div class="hint">The rates count discards for contamination only. Stalled and other losses are in the bar at the top; ' +
      'finished bags and used-up jars are not losses.</div></div></div>';

    if (on('lines')) h += linesCard(D);   // trial feature: culture-line totals

    // every batch with a harvest, newest first
    var withH = D.list.filter(function (b) { return b.grams; }).sort(byInocDesc);
    if (withH.length) h += '<div class="card list"><div class="card-h"><h2>Yield by batch</h2><span class="meta">' + withH.length + '</span></div><div class="rows">' +
      withH.map(function (b) {
        return row({ title: b.id, sub: esc([b.name, b.inoc ? 'inoculated ' + fmtDate(b.inoc) : '', b.harvested + ' of ' + b.bags + ' bags harvested', b.contamN ? b.contamN + ' contaminated' : ''].filter(Boolean).join(', ')),
                     end: '<b>' + esc(kg(b.grams)) + '</b>' + (b.be != null ? 'BE ' + esc(pct(b.be)) : ''), attr: 'data-sbatch="' + esc(b.id) + '"', chev: true });
      }).join('') + '</div></div>';

    // the same figures as a table
    if (D.list.length) {
      var cells = function (tag, a) { return '<tr>' + a.map(function (x) { return '<' + tag + '>' + esc(x) + '</' + tag + '>'; }).join('') + '</tr>'; };
      var nums = function (x, b) { return [x.bags, x.harvested, kg(x.grams), x.harvested ? grams1(x.grams / x.harvested) : '-', pct(b), pct(x.bags ? 100 * x.contamN / x.bags : null), x.lostN]; };
      var head = ['Bags', 'Harvested', 'Yield', 'Per bag', 'BE', 'Contam.', 'Lost'];
      h += '<details class="card tview"><summary>' + ic('right') + 'All the figures as a table</summary><div class="tscroll">' +
        '<table class="nums"><thead>' + cells('th', ['Species'].concat(head)) + '</thead><tbody>' +
        names.map(function (n) { var x = D.species[n]; return cells('td', [n].concat(nums(x, x.beDry ? 100 * x.beG / x.beDry : null))); }).join('') +
        cells('td', ['All'].concat(nums(D, be))).replace('<tr>', '<tr class="tot">') + '</tbody></table>' +
        '<table class="nums"><thead>' + cells('th', ['Batch'].concat(head)) + '</thead><tbody>' +
        D.list.slice().sort(byInocDesc).map(function (b) { return cells('td', [b.id].concat(nums(b, b.be))); }).join('') + '</tbody></table></div></details>';
    }
    h += '<button class="btn line small" data-act="statRefresh">' + ic('refresh') + 'Check tracker again</button>' +
         '<div class="hint center" style="margin-top:8px">' + esc(readText()) + '.</div>';

    el.className = 'dash' + (overviewBusy || CULT_KINDS.some(function (k) { return cultBusy[k]; }) ? ' busy' : '');
    el.innerHTML = h;
    var tv = el.querySelector('details.tview');
    if (tv && tableOpen) tv.open = true;
    // a share too wide for its block is left out of it (the key and the table have every count)
    [].forEach.call(el.querySelectorAll('.tall span'), function (s) { if (s.offsetWidth + 12 > s.parentNode.clientWidth) s.hidden = true; });
  }

  // Data > Culture lines (trial feature lines): what each LC went on to produce through its spawn, in the substrate batches of
  // the period picked - traced back the same way as the contamination rows. Tap a line for its LC page and its line totals.
  function linesCard(D) {
    var lines = Object.keys(D.lc).filter(Boolean).map(function (k) { return D.lc[k]; }).sort(function (a, b) { return b.grams - a.grams || b.bags - a.bags; });
    if (!lines.length) return '';
    var top = 0;
    lines.forEach(function (L) { top = Math.max(top, L.grams); });
    return '<div class="card list"><div class="card-h"><h2>Culture lines</h2><span class="meta">by LC</span></div>' +
      '<div class="pad muted">What each liquid culture went on to produce through its spawn, in the substrate batches of this period.</div><div class="rows">' +
      lines.map(function (L) {
        var ns = Object.keys(L.spawn).length, be = L.beDry ? 100 * L.beG / L.beDry : null;
        return mrow(esc(L.key), esc(L.grams ? kg(L.grams) : '-'), barHtml([[L.grams, 'fl1', L.key + ': ' + kg(L.grams)]], top, L.key + ': ' + kg(L.grams)),
          esc([Object.keys(L.species).join(', '), plural(ns, 'spawn batch', 'spawn batches') + ' into ' + plural(L.bags, 'bag'),
               L.harvested ? grams1(L.grams / L.harvested) + ' per harvested bag' : 'no harvest yet', be != null ? 'BE ' + pct(be) : '',
               L.bags ? 'contamination ' + pct(100 * L.contamN / L.bags) : ''].filter(Boolean).join(', ')),
          'data-cbatch="' + esc(L.key) + '"');
      }).join('') + '</div></div>';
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
        '<label>Flushes per bag<input type="number" min="1" max="6" data-k="flushes" value="' + (sp.flushes || 1) + '"></label>' +
        '<label>Days between flushes, first guess<input type="number" min="1" data-k="flushGap" value="' + (sp.flushGap || 14) + '"></label>' +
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
        sp[k] = /^(days|weight|flush|leftGap|spawnDays|flushes|flushGap)$/.test(k) ? Math.max(0, Math.round(Number(f.value) || 0)) : f.value;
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

  // Settings > Trial features: one switch per feature (FEATURES), on unless switched off on this phone
  function renderTrials() {
    $('#trials').innerHTML = FEATURES.map(function (f) {
      return '<label class="check trial"><input type="checkbox" data-trial="' + f[0] + '"' + (on(f[0]) ? ' checked' : '') + '><span><b>' + esc(f[1]) + '</b><small>' + esc(f[2]) + '</small></span></label>';
    }).join('');
  }
  function renderSettings() {
    renderTrials();
    renderDefaults();
    $('#device').value = cfg.device || '';
    $('#removeHours').value = String(cfg.removeHours);
    $('#theme').value = cfg.theme;
    updateSyncUi();
  }
  // Auto follows the phone's light / dark setting, also when it changes while the app is open
  var darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function applyTheme() {
    var dark = cfg.theme === 'dark' || (cfg.theme === 'auto' && !!darkQuery && darkQuery.matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    var m = document.querySelector('meta[name=theme-color]'); if (m) m.setAttribute('content', dark ? '#161a17' : '#ffffff');
  }
  if (darkQuery) {
    var onScheme = function () { if (cfg.theme === 'auto') applyTheme(); };
    if (darkQuery.addEventListener) darkQuery.addEventListener('change', onScheme); else if (darkQuery.addListener) darkQuery.addListener(onScheme);
  }


  // ---------- cultures: agar (AG), liquid culture (LC) and spawn run (SP) ----------
  // A culture batch (AG-LM-26-A01, LC-KO-26-L01, SP-LM-26-S01) has numbered units: agar plates (AG-LM-26-A01-01), LC jars
  // (LC-KO-26-L01-01) and grain spawn bags (SP-LM-26-S01-01). Batches live in the tracker's "Agar" / "LC" / "Spawn Run" tab
  // and are added from this app. Each unit keeps a log: progress (stage), used (ml or g, and what it went into), discard.
  // A batch's parent (field `spawn`, "Parent" in the sheet) is the plate, jar or bag it was made from; that links the
  // stages into a lineage: agar -> agar / LC / spawn, LC -> LC / spawn, spawn -> spawn / substrate.
  var AG_STAGES = ['No growth yet', 'First growth', 'Half colonised', 'Fully colonised', 'Clean', 'In fridge'];
  var AG_DISCARD = ['Contam - mould', 'Contam - bacterial', 'Contam - yeast', 'No growth (dead)', 'Used up', 'Other'];
  var AG_MEDIA = ['MEA (malt extract agar)', 'PDA (potato dextrose agar)', 'LMEA (light malt extract agar)', 'MYA (malt yeast agar)'];
  var AG_READY_DAYS = 10;   // start date to "ready" for a plate; editable on the form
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
    AG: { name: 'Agar', short: 'Agar', word: 'agar', unit: 'plate', Unit: 'Plate', letter: 'A', started: 'Started', query: 'agar', store: 'mq_agar',
          tab: 'Agar', stages: AG_STAGES, discard: AG_DISCARD, ready: ['Fully colonised', 'Clean'], days: AG_READY_DAYS },
    LC: { name: 'Liquid culture', short: 'LC', word: 'LC', unit: 'jar', Unit: 'Jar', letter: 'L', started: 'Started', query: 'lc', store: 'mq_lc',
          tab: 'LC', stages: LC_STAGES, discard: LC_DISCARD, ready: ['Fully colonised', 'Tested clean'], days: LC_READY_DAYS },
    SP: { name: 'Spawn run', short: 'Spawn', word: 'spawn', unit: 'bag', Unit: 'Bag', letter: 'S', started: 'Inoculated', query: 'spawn', store: 'mq_spawn',
          tab: 'Spawn Run', stages: SP_STAGES, discard: SP_DISCARD, ready: ['Fully colonised'] }
  };
  var CULT_KINDS = ['AG', 'LC', 'SP'];   // in the order a culture goes through them
  // what the tracker last said, per kind: {at, batches: [...], bags: {batch: {unit: {log: [...]}}}}
  var cult = { AG: load('mq_agar', null), LC: load('mq_lc', null), SP: load('mq_spawn', null) }, cultBusy = {}, cultOld = {};
  var curKind = 'LC', currentCultBatch = null, unitFrom = 'list', cultBack = '';   // cultBack 'data': the batch was opened from Data   // unitFrom: scan / alerts / home / list (its batch)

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
      .catch(function () { cultBusy[k] = false; if (onView('data')) renderData(); if (loud) toast('Could not reach the tracker'); });
  }
  function rerenderCult(k) {
    if (onView('cult') && curKind === k) renderCult();
    else if (onView('cultbatch') && currentCultBatch && !editing('cultbatch')) showCultBatch(currentCultBatch);   // lineage may name the other kind
    else if (onView('home')) renderHome();   // its activity list has the cultures' entries too
    else if (onView('activity')) renderActivity();
    else if (onView('data')) renderData();   // stats: culture stages and the LC each spawn came from
    refreshAlerts();   // Today lists spawn bags and LC jars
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
      return { id: x.id, ts: x.ts, type: x.type, reason: x.reason, note: x.note, child: x.child, ml: x.ml, grams: x.grams, device: x.device || '', ro: true };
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
  var REF_RE = /(^|[^A-Z0-9])((?:AG|LC|SP)-[A-Z0-9]+(?:-[A-Z0-9]+)*)/i;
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
    CULT_KINDS.forEach(function (k) {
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
    return row({ title: title, sub: esc(bits.filter(Boolean).join(' - ')), end: '<span class="tag">' + esc(tag) + '</span>', attr: attr + '="' + esc(id) + '"', chev: true });
  }
  function noneRow(text) { return '<div class="r none"><div class="main"><div class="s">' + esc(text) + '</div></div></div>'; }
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
    var h = '<div class="card list"><div class="card-h"><h2>Lineage</h2><span class="meta">where it came from, what it made</span></div><div class="rows tree">';
    up.forEach(function (a) {
      h += a.ref ? refItem(a.ref) : row({ title: a.text, sub: 'not a tracked plate, jar or bag', end: '<span class="tag">Source</span>' });
    });
    if (!up.length) h += noneRow('No parent recorded');
    h += row({ title: unit || id, sub: esc(['this ' + what, shortSpecies(b.species), b.gen].filter(Boolean).join(' - ')), end: '<span class="tag">' + esc(K.short) + '</span>', cls: 'me' });
    h += kids.length ? '<div class="r sub">Made from this ' + what + '</div>' + kids.map(childItem).join('') : noneRow('Nothing made from this ' + what + ' yet');
    return h + '</div></div>';
  }
  // ---------- culture-line totals (trial feature lines) ----------
  // What a culture batch went on to produce: later culture batches whose lineage runs back to it, and substrate batches whose
  // spawn does. Every tracker read (substrate: inoculated in the last 180 days), not the Data period.
  function fromLine(id, spawnText) {
    var r = refIn(spawnText);
    if (!r) return false;
    if (batchOf(r) === id) return true;
    return ancestors(batchOf(r)).some(function (a) { return !!a.ref && batchOf(a.ref) === id; });
  }
  function lineOf(id) {
    var out = { stages: [], sub: lossTally('SUB') }, S = out.sub, dry = dryShare();
    CULT_KINDS.forEach(function (k) {
      var s = lossTally(k);
      cultBatches(k).forEach(function (b) {
        if (b.batch === id || (batches[b.batch] && batches[b.batch].status === 'missing') || !fromLine(id, b.spawn)) return;
        s.batches++;
        unitIds(b.batch, Number(b.bags) || 0).forEach(function (u) {
          var st = unitStatus(u), key = st.gone ? lossOf(st.gone.reason) : '';
          s.bags++;
          if (key) { s.lostN++; if (isContam(key)) s.contamN++; }
        });
      });
      if (s.batches) out.stages.push(s);
    });
    alertBatches().forEach(function (info) {
      var n = Number(info.bags) || 0;
      if (!n || !fromLine(id, info.spawn)) return;
      var w = labelWeight(info.batch, info.species), g = 0, h = 0;
      S.batches++; S.bags += n; S.species[shortSpecies(info.species) || 'Species not known'] = 1;
      bagIds(info.batch, n).forEach(function (bag) {
        var st = bagState(bag), t = 0, key = st.discard ? lossOf(st.discard.reason) : '';
        st.harvests.forEach(function (x) { t += Number(x.grams) || 0; });
        if (t) { h++; g += t; }
        if (key) { S.lostN++; if (isContam(key)) S.contamN++; }
      });
      S.grams += g; S.harvested += h;
      if (w && h) { S.beG += g; S.beDry += w * dry * h; }
    });
    return out;
  }
  // card on a culture batch page: everything grown from it, stage by stage, and what its substrate yielded
  function lineHtml(id) {
    if (!on('lines')) return '';
    var L = lineOf(id), S = L.sub, NAMES = { AG: ['Agar', 'plate', 'plate'], LC: ['LC', 'jar', 'flask'], SP: ['Spawn', 'bag', 'grain'] };
    if (!L.stages.length && !S.batches) return '';   // nothing made from it yet: the lineage card says so
    function end(T) { return '<b>' + esc(pct(T.bags ? 100 * T.contamN / T.bags : null)) + '</b>contam.'; }
    var h = '<div class="card list"><div class="card-h"><h2>Line totals</h2><span class="meta">everything grown from it</span></div>';
    if (S.batches) h += '<div class="pad"><div class="stats" style="margin-top:0"><div><b>' + esc(kg(S.grams)) + '</b><span>Harvested</span></div>' +
      '<div><b>' + (S.harvested ? esc(grams1(S.grams / S.harvested)) : '-') + '</b><span>Per bag</span></div>' +
      '<div><b>' + esc(pct(S.beDry ? 100 * S.beG / S.beDry : null)) + '</b><span>BE</span></div></div></div>';
    h += '<div class="rows">' + L.stages.map(function (s) {
      var N = NAMES[s.key];
      return row({ icon: N[2], tone: 'blue', title: N[0] + ': ' + plural(s.batches, 'batch', 'batches') + ', ' + plural(s.bags, N[1]),
                   sub: esc(s.contamN + ' contaminated' + (s.lostN > s.contamN ? ', ' + (s.lostN - s.contamN) + ' lost otherwise' : '')), end: end(s) });
    }).join('') + (S.batches ? row({ icon: 'block', tone: 'green', title: 'Substrate: ' + plural(S.batches, 'batch', 'batches') + ', ' + plural(S.bags, 'bag'),
      sub: esc([Object.keys(S.species).join(', '), S.harvested + ' harvested', S.contamN + ' contaminated'].join(' - ')), end: end(S) }) : '') + '</div>' +
      '<div class="pad hint" style="padding-top:10px">Substrate: batches inoculated in the last ' + ALERT.windowDays + ' days. Harvest, BE and contamination worked out as on the Data page.</div></div>';
    return h;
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
  var TILE_TEXT = { AG: 'Plates from spores, clones or transfers', LC: 'Recipes and progress of liquid cultures', SP: 'Grain bags, from LC jar to substrate' };
  function renderCultTiles() {
    CULT_KINDS.forEach(function (k) {
      var el = $('#' + k.toLowerCase() + 'TileLine'); if (!el) return;
      var active = 0, ready = 0, K = KINDS[k];
      cultBatches(k).forEach(function (b) {
        unitIds(b.batch, b.bags).forEach(function (u) { var st = unitStatus(u); if (!st.done) { active++; if (st.ready) ready++; } });
      });
      el.textContent = active ? active + ' ' + K.unit + (active === 1 ? '' : 's') + ' active, ' + ready + ' ready' : TILE_TEXT[k];
    });
    var g = glance(), sl = $('#subTileLine');
    if (sl) sl.textContent = g.batches ? g.fruiting + ' bag' + (g.fruiting === 1 ? '' : 's') + ' fruiting, ' + kg(g.grams) + ' harvested' : 'Grow bags, fruiting and harvests';
    var n = MQPrint.waiting(), pl = $('#printTileLine');
    if (pl) pl.textContent = n ? n + ' label' + (n === 1 ? '' : 's') + ' waiting to print' : 'Nothing waiting - labels from every stage print here together';
  }
  // queue a batch's labels (or one jar's / bag's) for the Print tab, then open it; labelkit.js draws them there
  function sendToPrint(ref) {
    var one = isUnitId(ref), id = one ? batchOf(ref) : ref, k = kindOf(id), b = cultInfo(id), n = b.bags || 0;
    if (!k) return;
    if (!n) { toast('Set the number of ' + KINDS[k].unit + 's first (Edit details)'); return; }
    var it = { kind: k, batch: id, n: n, units: one ? [bagNo(ref)] : MQPrint.units(n),
               data: k !== 'SP' ? { species: b.species || '', inoc: b.inoc || '', recipe: b.recipe || '' } :   // agar plate / LC jar: small label
                     { species: fullSpecies(b.species), inoc: b.inoc || '', days: b.days || 0, parent: b.spawn || '', gen: b.gen || '', grain: b.recipe || '', weight: b.weight || 0 } };
    var r = MQPrint.add(it), how = MQPrint.open(), c = it.units.length, all = MQPrint.waiting();
    toast(c + ' label' + (c === 1 ? '' : 's') + (r.replaced ? ' already waiting - updated' : ' sent to Print') +
          (how === 'open' ? ' - ' + all + ' waiting in the Print tab' : how ? '' : ' - the browser blocked the new tab: allow pop-ups for this site, or open Home > Print'));
  }

  // what a jar's / bag's last entry says: "Half colonised", "Used 20 ml for SP-...", "Discarded - Contam - mould"
  function lastText(e) { return e.type === 'progress' ? e.reason : e.type === 'used' ? usedText(e) : e.reason === 'Used up' ? 'Used up' : 'Discarded - ' + e.reason; }

  function renderCult() {
    var k = curKind, K = KINDS[k], list = cultBatches(k), word = K.word, tot = { active: 0, ready: 0 };
    var items = list.map(function (b) {
      var n = {}, latest = null, act = 0;
      unitIds(b.batch, b.bags).forEach(function (u) {
        var st = unitStatus(u), c = unitCat(st);
        n[c] = (n[c] || 0) + 1;
        if (!st.done) { tot.active++; act++; if (st.ready) tot.ready++; }
        if (st.last && (!latest || st.last.ts > latest.ts)) latest = st.last;
      });
      return { b: b, n: n, latest: latest, sp: shortSpecies(b.species), active: !(b.bags > 0) || act > 0 };
    });
    var shown = filtered(k, items);
    var cards = shown.map(function (x) {
      var b = x.b, n = x.n, latest = x.latest;
      var age = daysSince(b.inoc), st0 = batches[b.batch] && batches[b.batch].status;
      // agar / LC: the medium / recipe is the header line; spawn: the LC recipe it grew from is, and the grain goes below
      var what = k !== 'SP' ? (b.recipe ? '' : (k === 'AG' ? 'Medium' : 'Recipe') + ' not set') : (b.recipe || 'Grain not set') + (b.weight ? ' - ' + b.weight + ' g per bag' : '');
      return '<div class="card tap" data-cbatch="' + esc(b.batch) + '"><div class="card-h"><h2>' + esc(b.batch) +
        (st0 === 'unchecked' ? ' <span class="tag warn">Not checked</span>' : st0 === 'missing' ? ' <span class="tag red">Not in tracker</span>' : '') + '</h2>' +
        '<span class="meta">' + esc(shortSpecies(b.species)) + '</span></div>' + headHtml(b.batch) +
        (what ? '<div class="muted">' + esc(what) + '</div>' : '') +
        '<div class="muted">' + esc(K.started + ' ' + fmtDate(b.inoc) + (age != null ? ' (day ' + age + ')' : '') + (b.spawn ? ' - from ' + b.spawn : '') + (b.gen ? ' ' + b.gen : '')) + '</div>' +
        stageBar(n, CULT_NAMES, true) +
        (latest ? '<div class="hint" style="margin-top:8px">Last update ' + esc(fmtDate(latest.ts)) + ': ' + esc(lastText(latest)) + '</div>' : '') + '</div>';
    }).join('');
    var h = (listFrom === 'data' ? backBtn('data-act="batches"', 'Data') : backBtn('data-act="home"', 'Home')) +
      pageHead(K.name, esc(list.length ? tot.active + ' ' + K.unit + (tot.active === 1 ? '' : 's') + ' active, ' + tot.ready + ' ready' : 'No batches yet'),
               '<button class="btn small fit" data-act="cultNew">' + ic('plus') + 'New batch</button>');
    if (cultOld[k]) h += '<div class="note red">The tracker script is an older version without ' + K.name + '. Redeploy it, then tap Check tracker again.</div>';
    if (!list.length) h += '<div class="card"><div class="empty"><b>No ' + word + ' batches yet</b>' + {
      AG: 'Add the plates you have now as well as new ones: medium, start date and where they came from (spores, a clone or another plate). Each batch gets printed plate labels.',
      LC: 'Add each liquid culture you have now with its recipe, start date and how far it has grown. New ones get printed jar labels.',
      SP: 'Add the grain bags you have now as well as new ones, with the LC jar or plate they came from. Each batch gets printed bag labels.' }[k] + '</div></div>';
    h += filterRow(k, items, shown.length, 'batch', 'batches') + (list.length && !shown.length ? noMatch(k) : '') + cards + '<button class="btn line small" data-act="cultRefresh">' + ic('refresh') + 'Check tracker again</button>' +
         '<div class="hint center" style="margin-top:8px">' + (cult[k] ? 'Tracker read ' + esc(agoText(cult[k].at)) + '.' : 'Tracker not read yet.') + '</div>';
    $('#v-cult').innerHTML = h;
  }

  // ---------- list filters (trial feature filters) ----------
  // Substrate and culture lists: one species, and active (a bag / jar / plate not finished) or finished batches.
  // Kept per list on this phone (cfg.flt); a species no longer in the list is ignored. items: [{sp, active}]
  function listFilter(key, items) {
    var F = cfg.flt[key] || {}, sp = F.sp || '';
    if (sp && !items.some(function (x) { return x.sp === sp; })) sp = '';
    return { sp: sp, st: F.st === 'active' || F.st === 'done' ? F.st : '' };
  }
  function filtered(key, items) {
    if (!on('filters')) return items;
    var F = listFilter(key, items);
    return items.filter(function (x) { return (!F.sp || x.sp === F.sp) && (!F.st || (F.st === 'active') === x.active); });
  }
  function filterRow(key, items, shownN, one, many) {
    if (!on('filters') || items.length < 2) return '';
    var F = listFilter(key, items), names = {};
    items.forEach(function (x) { if (x.sp) names[x.sp] = 1; });
    var sps = Object.keys(names).sort();
    function seg(k, opts, label) {
      return '<div class="seg" role="group" aria-label="' + label + '">' + opts.map(function (o) {
        return segBtn('data-act="flt" data-list="' + key + '" data-k="' + k + '" data-v="' + esc(o[0]) + '"', F[k] === o[0], o[1]);
      }).join('') + '</div>';
    }
    return '<div class="lf">' + (sps.length > 1 ? seg('sp', [['', 'All']].concat(sps.map(function (n) { return [n, n]; })), 'Species') : '') +
      seg('st', [['', 'All'], ['active', 'Active'], ['done', 'Finished']], 'Active or finished') +
      (F.sp || F.st ? '<span class="hint">' + shownN + ' of ' + plural(items.length, one, many) + '</span>' : '') + '</div>';
  }
  function noMatch(key) {
    return '<div class="card"><div class="empty"><b>No batches match</b><button class="btn line small" data-act="fltClear" data-list="' + key + '">Show every batch</button></div></div>';
  }

  // ---------- Substrate: every substrate batch (tracker read + this phone), newest first ----------
  // New batches are made on the label page (labels.html): it prints their bag labels and adds them to the tracker.
  function renderSub() {
    var list = alertBatches().slice().sort(function (a, b) { return (a.inoc || '') < (b.inoc || '') ? 1 : (a.inoc || '') > (b.inoc || '') ? -1 : 0; });
    var g = glance(), grow = 0;
    var items = list.map(function (b) {
      var s = batchSum(b.batch, b.bags || 0);
      grow += s.n.grow || 0;
      return { b: b, s: s, sp: shortSpecies(b.species), active: !(b.bags > 0) || !!(s.n.grow || s.n.fruit) };
    });
    var shown = filtered('sub', items);
    var cards = shown.map(function (x) {
      var b = x.b, s = x.s, age = daysSince(b.inoc), exp = fruitDate(b), ph = batches[b.batch];
      var next = s.n.grow && exp ? (exp > midnight(Date.now()) ? 'Fruiting from ' : 'Fruiting date was ') + fmtDate(exp) + ' (' + relDays(exp) + ')' : '';
      return '<div class="card tap" data-sbatch="' + esc(b.batch) + '"><div class="card-h"><h2>' + esc(b.batch) + (ph ? statusTag(ph) : '') + '</h2>' +
        '<span class="meta">' + esc(kg(s.grams)) + '</span></div>' +
        '<div class="muted">' + esc([shortSpecies(b.species), b.inoc ? 'inoculated ' + fmtDate(b.inoc) + (age != null ? ' (day ' + age + ')' : '') : '', (b.bags || 0) + ' bags'].filter(Boolean).join(' - ')) + '</div>' +
        (b.spawn ? '<div class="muted">Spawn: ' + linkIds(b.spawn) + '</div>' : '') +
        stageBar(s.n, SUB_NAMES, true) + (next ? '<div class="hint" style="margin-top:8px">' + esc(next) + '</div>' : '') + '</div>';
    }).join('');
    var h = (listFrom === 'data' ? backBtn('data-act="batches"', 'Data') : backBtn('data-act="home"', 'Home')) +
      pageHead('Substrate', esc(list.length ? grow + ' bag' + (grow === 1 ? '' : 's') + ' incubating, ' + g.fruiting + ' fruiting' : 'No batches yet'),
               '<a class="btn small fit" href="labels.html">' + ic('plus') + 'New batch</a>') +
      '<div class="card"><div class="stats" style="margin-top:0"><div><b>' + g.batches + '</b><span>Batches</span></div><div><b>' + g.fruiting + '</b><span>Bags fruiting</span></div>' +
      '<div><b>' + esc(kg(g.grams)) + '</b><span>Harvested</span></div></div></div>';
    if (overviewOld) h += '<div class="note red">The tracker script is an older version, so only batches on this phone are listed. Redeploy the script.</div>';
    if (!list.length) h += '<div class="card"><div class="empty"><b>No substrate batches yet</b>New batch makes the bag labels for a batch and adds it to the tracker. Then scan its bags to log fruiting and harvests.</div></div>';
    h += filterRow('sub', items, shown.length, 'batch', 'batches') + (list.length && !shown.length ? noMatch('sub') : '') + cards + '<button class="btn line small" data-act="subRefresh">' + ic('refresh') + 'Check tracker again</button>' +
         '<div class="hint center" style="margin-top:8px">' + esc(readText()) + '. Batches inoculated in the last ' + ALERT.windowDays + ' days.</div>';
    $('#v-sub').innerHTML = h;
  }

  function chips(group, list, cls) {
    return '<div class="chips' + (cls ? ' ' + cls : '') + '">' + list.map(function (r) { return '<button data-pick="' + group + '" data-v="' + esc(r) + '">' + esc(r) + '</button>'; }).join('') + '</div>';
  }
  function picked(group) { var b = document.querySelector('[data-pick="' + group + '"].on'); return b ? b.dataset.v : ''; }

  // the line under a culture batch / jar / bag id: species and how many
  function cultLine(b, k, unit) {
    var K = KINDS[k];
    return (shortSpecies(b.species) || 'Species not set') + ' - ' + (unit ? K.unit + ' ' + bagNo(unit) + (b.bags ? ' of ' + b.bags : '') : (b.bags || 0) + ' ' + K.unit + 's');
  }
  // details shared by the batch and the jar / bag screen; quiet: no "in 3 days" under the expected date
  function cultCells(b, k, unit, quiet) {
    var K = KINDS[k], age = daysSince(b.inoc), exp = /^\d{4}-\d{2}-\d{2}$/.test(b.inoc || '') && b.days ? midnight(b.inoc) + b.days * DAY : null;
    return [
      k === 'SP' ? ['Grain', esc(b.recipe || '-')] : null,
      k === 'SP' ? ['Grain per bag', b.weight ? b.weight + ' g' : '-'] : null,
      k !== 'SP' && !b.recipe ? [k === 'AG' ? 'Medium' : 'Recipe', 'Not set', 'Edit details to add it', true] : null,
      [K.started, esc(fmtDate(b.inoc)), age != null ? 'day ' + age : ''],
      ['Expected ready', exp ? esc(fmtDate(exp)) : '-', exp && !quiet ? relDays(exp) : ''],
      [k === 'SP' ? 'From' : 'Source', b.spawn ? linkIds(b.spawn) : '-'],
      ['Generation', esc(b.gen || '-')],
      b.notes && !unit ? ['Notes', esc(b.notes), '', true] : null
    ];
  }
  // the next stage for the big button: First growth from nothing / No growth yet, then one step on
  function nextStage(K, st) { var i = K.stages.indexOf(st.stage); return i < 1 ? K.stages[1] : K.stages[i + 1] || ''; }
  // a jar's / bag's milestones for the timeline
  function unitSteps(k, b, unit, st) {
    var K = KINDS[k], grow = null, fridge = null, use = null, lost = st.done && st.gone.reason !== 'Used up';
    unitLog(unit).forEach(function (e) {
      if (e.type === 'progress' && !grow && K.stages.indexOf(e.reason) >= 1) grow = e.ts;
      if (e.type === 'progress' && !fridge && e.reason === 'In fridge') fridge = e.ts;
      if (e.type === 'used' && !use) use = e.ts;
    });
    return [{ label: K.started, at: b.inoc, icon: 'inoc' }, { label: 'Growing', at: grow, icon: 'sprout' },
            { label: k === 'SP' ? 'Colonised' : 'Ready', at: st.readyAt, icon: 'check' },
            k === 'SP' ? { label: 'In use', at: use, icon: 'drop' } : { label: 'In fridge', at: fridge, icon: 'fridge' },
            { label: st.done ? (lost ? 'Discarded' : 'Used up') : 'Done', at: st.done ? st.gone.ts : null, icon: 'check', lost: lost }];
  }

  function showCultBatch(id) {
    var k = kindOf(id), K = KINDS[k];
    if (!onView('cultbatch') && !onView('unit') && !(stageCat.fresh && stageCat.id === id)) stageCat = { id: '', cat: '' };   // opened afresh: every unit
    stageCat.fresh = false;
    currentCultBatch = id; curKind = k;
    var b = cultInfo(id), units = unitIds(id, b.bags), n = {}, active = 0, ready = 0, rows = '';
    units.forEach(function (u) {
      var st = unitStatus(u), c = unitCat(st);
      n[c] = (n[c] || 0) + 1;
      if (!st.done) { active++; if (st.ready) ready++; }
      rows += row({ title: K.Unit + ' ' + pad(bagNo(u)), sub: esc(st.last ? lastText(st.last) + ' - ' + shortDate(st.last.ts) : 'Nothing logged yet'),
                    end: pill(st.label, unitTone(st)), attr: 'data-unit="' + esc(u) + '" data-cat="' + c + '"', chev: true });
    });
    var status = batches[id] ? batches[id].status : 'ok';
    var top = status !== 'ok' ? statusPill(status) : !units.length ? '' : !active ? pill('Finished', '') : ready === active ? pill('Ready', 'green') : pill('Growing', 'blue');
    var h = (cultBack === 'data' ? backBtn('data-act="batches"', 'Data') : backBtn('data-act="cultList"', K.name)) + batchNotes(id, status, 'Add it under ' + K.name + ' > New batch.') +
      '<div class="card"><div class="idrow"><p class="bigid">' + esc(id) + '</p>' + top + '</div>' + headHtml(id) +
      '<div class="muted">' + esc(cultLine(b, k, null)) + '</div>' + stageBar(n, CULT_NAMES, true) + dl(cultCells(b, k, null, !active || ready === active)) + '</div>' +
      '<div class="card list"><div class="card-h"><h2>' + K.Unit + 's</h2><span class="meta unitsMeta">' + active + ' active</span></div><div class="rows">' +
        (rows || noneRow('No ' + K.unit + 's - set how many under Edit details')) + '</div></div>' +
      '<div class="card list">' +
        (active ? actFold('step', 'blue', 'Update all active ' + K.unit + 's', K.Unit + 's in a batch usually grow together: pick the stage once',
                          chips('bulk', K.stages) + '<input type="text" id="bulkNote" placeholder="Note (optional)">' +
                          '<button class="btn" data-act="cultBulk" data-need="bulk" disabled>' + ic('check') + 'Save for ' + active + ' active ' + K.unit + (active === 1 ? '' : 's') + '</button>') : '') +
        row({ button: true, attr: 'data-act="sendPrint"', icon: 'printer', tone: 'green', title: 'Send ' + K.unit + ' labels to Print', sub: 'All ' + (b.bags || 0) + ', printed together in the Print tab' }) +
        row({ button: true, attr: 'data-act="cultEdit"', icon: 'edit', title: 'Edit details', sub: K.Unit + ' entries stay as they are' }) +
        row({ button: true, attr: 'data-act="cultDup"', icon: 'copy', title: 'Duplicate', sub: 'A new batch with these details' }) +
      '</div>' + lineHtml(id) + lineageHtml(id, null) +
      '<button class="btn redline small" data-act="cultDelete">' + ic('bin') + 'Delete this batch</button>' +
      '<div class="hint center" style="margin-top:8px">For a batch added by mistake: removes it from the ' + K.tab + ' tab with all its ' + K.unit + ' entries.</div>';
    $('#v-cultbatch').innerHTML = h;
    applyStageFilter($('#v-cultbatch'));
    show('cultbatch');
    if (navigator.onLine && batches[id] && batches[id].status === 'ok' && !(cult[k] && cult[k].bags)) loadCult(k);
  }

  function showUnit(unit, from) {
    var id = batchOf(unit), k = kindOf(unit), K = KINDS[k];
    // back (and after saving) to the scanner, Today, Home, or else its batch
    if (from) unitFrom = from;
    else if (!onView('cultbatch') && !onView('unit')) unitFrom = onView('scan') ? 'scan' : onView('alerts') ? 'alerts' : onView('home') ? 'home' : 'list';
    currentBag = unit; curKind = k;
    var b = cultInfo(id), st = unitStatus(unit), log = unitLog(unit), status = batches[id] ? batches[id].status : 'ok';
    var h = unitFrom === 'scan' ? backBtn('data-act="scan"', 'Scan next') : unitFrom === 'alerts' ? backBtn('data-act="today"', 'Today') :
            unitFrom === 'home' ? backBtn('data-act="home"', 'Home') : unitFrom === 'activity' ? backBtn('data-act="activity"', 'Activity') :
            backBtn('data-cbatch="' + esc(id) + '"', id);
    h += batchNotes(id, status, 'Add it under ' + K.name + ' > New batch; entries stay on this phone until then.');
    h += '<div class="card"><div class="idrow"><p class="bigid">' + esc(unit) + '</p>' + pill(st.label, unitTone(st)) + '</div>' + headHtml(id) +
      '<div class="muted">' + esc(cultLine(b, k, unit)) + '</div>' + timeline(unitSteps(k, b, unit, st)) + dl(cultCells(b, k, unit, st.ready || st.done)) + '</div>';
    var printRow = row({ button: true, attr: 'data-act="sendPrintUnit"', icon: 'printer', tone: 'green', title: 'Send this ' + K.unit + '\'s label to Print' });
    if (!st.done) {
      var next = nextStage(K, st);
      // where a unit can go: spawn into substrate, LC into spawn, a plate into agar, LC or spawn
      var optsOf = function (kk) { return cultBatches(kk).map(function (x) { return '<option value="' + esc(x.batch) + '">' + esc(shortSpecies(x.species) + ' ' + KINDS[kk].word) + '</option>'; }).join(''); };
      var into = k === 'SP' ? substrateList().map(function (x) { return '<option value="' + esc(x.batch) + '">' + esc(shortSpecies(x.species)) + '</option>'; }).join('') :
                 k === 'LC' ? optsOf('SP') : optsOf('AG') + optsOf('LC') + optsOf('SP');
      // a ready jar / bag is usually used next, so its use form is open; the next stage stays one tap away
      var useFold = actFold('drop', 'teal', 'Log a use', k === 'SP' ? 'Grams, and the substrate batch it went into' : k === 'LC' ? 'ml, and the spawn batch it went into' : 'The batch it went into',
        '<div class="row">' + (k === 'AG' ? '' : '<input type="number" id="useAmt" inputmode="decimal" min="0" placeholder="' + (k === 'SP' ? 'grams' : 'ml') + ' (optional)">') +
        '<input type="text" id="useFor" list="useForList" autocomplete="off" placeholder="' + (k === 'SP' ? 'Substrate batch' : 'For (batch)') + '"></div>' +
        '<datalist id="useForList">' + into + '</datalist>' +
        '<label class="check"><input type="checkbox" id="useUp"> This used it up (finish the ' + K.unit + ')</label>' +
        '<button class="btn" data-act="unitUse">' + ic('check') + 'Log use</button>');
      if (st.ready) useFold = useFold.replace('<details class="act">', '<details class="act" open>');
      h += '<div class="card list">' +
        (next ? '<div class="prim"><button class="btn' + (st.ready ? ' ghost' : '') + '" data-act="unitNext" data-v="' + esc(next) + '">' + ic('step') + 'Mark ' + esc(next.toLowerCase()) + '</button>' +
                '<div class="muted">' + esc(st.stage ? 'Now ' + st.stage.toLowerCase() + (st.last ? ', logged ' + shortDate(st.last.ts) : '') : 'No stage logged yet') + '</div></div>' : '') +
        (st.ready ? useFold : '') +
        actFold('step', 'blue', next ? 'Log another stage' : 'Log a stage', '', chips('stage', K.stages) + '<input type="text" id="unitNote" placeholder="Note (optional)">' +
                '<button class="btn" data-act="unitProgress" data-need="stage" disabled>' + ic('check') + 'Save stage</button>') +
        (st.ready ? '' : useFold) +
        actFold('bin', 'red', 'Finish or discard', 'Used up, contamination or no growth', chips('udisc', K.discard, 'danger') +
                '<input type="text" id="discNote" placeholder="Note (optional)"><button class="btn red" data-act="unitDiscard" data-need="udisc" disabled>Save</button>') +
        printRow + '</div>';
    } else {
      h += '<div class="card list">' + printRow + '</div>';
    }
    if (log.length) {
      h += '<div class="card list"><div class="card-h"><h2>History</h2><span class="meta">' + log.length + '</span></div><div class="rows">' +
        log.slice().reverse().map(function (e) {
          var look = eventLook(e);
          return row({ html: e.type === 'used' ? usedHtml(e) : esc(lastText(e)), sub: esc(fmtDate(e.ts) + (e.note ? ' - ' + e.note : '') + (on('activity') && e.device ? ' - ' + e.device : '')),
                       icon: look[0], tone: look[1], end: e.ro ? 'in tracker' : xBtn(e.id) });
        }).join('') + '</div></div>';
    }
    h += lineageHtml(id, unit);
    $('#v-unit').innerHTML = h;
    show('unit');
  }
  function afterUnitAction(unit) {
    if (unitFrom === 'scan') return show('scan');
    if (unitFrom === 'alerts') return backToToday();
    if (unitFrom === 'home') return show('home');
    if (unitFrom === 'activity') return show('activity');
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
    var back = m === 'new' ? backBtn('data-act="cultList"', KINDS[k].name) : backBtn('data-cbatch="' + esc(src) + '"', src);
    var title = m === 'edit' ? 'Edit ' + src : m === 'dup' ? 'Duplicate of ' + src : 'New ' + KINDS[k].word + ' batch';
    var text = m === 'edit' ? 'Change the details and save. ' + KINDS[k].Unit + ' entries stay as they are.' :
               m === 'dup' ? 'Everything is copied from ' + src + '. Change what is different, then save it as a new batch.' : intro;
    return back + pageHead(title, esc(text)) + '<div class="card defs">';
  }
  function formBottom(k) {
    return (cultForm.mode === 'edit' ? '' : '<h3>Stage right now (optional)</h3>' + chips('newstage', KINDS[k].stages)) +
           '<button class="btn" data-act="cultSave">' + ic('check') + (cultForm.mode === 'edit' ? 'Save changes' : 'Save to tracker') + '</button></div>';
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
      '<label id="lcOtherWrap" class="wide">Recipe (Other)<input type="text" id="lcOther" value="' + esc(r.other || '') + '" placeholder="e.g. 3g LME + 1g dextrose"></label>' +
      '<label>Volume per jar (ml)<input type="number" id="lcVol" min="0" step="10" value="' + (v.vol || 500) + '"></label>' +
      '<label>Jars<input type="number" id="lcJars" min="1" max="99" value="' + (v.jars || 1) + '"></label>' +
      '<label>Source<input type="text" id="lcSrc" list="lcSrcList" autocomplete="off" value="' + esc(v.src || '') + '" placeholder="Pick a plate or jar, or type e.g. a supplier">' +
        '<datalist id="lcSrcList">' + parentOptions(['AG', 'LC']) + '</datalist></label>' +
      '<label>Generation<input type="text" id="lcGen" value="' + esc(v.gen || '') + '" placeholder="e.g. G1"></label>' +
      '<label>Days to ready<input type="number" id="lcDays" min="1" value="' + (v.days || LC_READY_DAYS) + '"></label>' +
      '<label>LC ID<input type="text" id="lcId" autocapitalize="characters"' + (cultForm.mode === 'edit' ? ' value="' + esc(src) + '" readonly data-typed="1"' : '') + '></label>' +
      '<label class="wide">Notes<input type="text" id="lcNotes" value="' + esc(v.notes || '') + '" placeholder="optional"></label></div>' +
      '<div class="formnote" id="lcRecipe"></div>' + formBottom('LC');
    $('#v-cultnew').innerHTML = h;
    ['lcSp', 'lcStart', 'lcBase', 'lcG', 'lcAdd', 'lcAddG', 'lcOther', 'lcVol'].forEach(function (k) { $('#' + k).addEventListener('input', lcFormSync); $('#' + k).addEventListener('change', lcFormSync); });
    $('#lcId').addEventListener('input', function () { this.dataset.typed = '1'; });
    // picking a plate or jar fills the species (an LC is its parent's species)
    $('#lcSrc').addEventListener('change', function () {
      var ref = refIn(this.value), t = ref && knownCult(batchOf(ref)) ? cultInfo(batchOf(ref)) : null;
      if (t && t.species) { $('#lcSp').value = fullSpecies(t.species); lcFormSync(); }
    });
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

  // plates, jars and bags a new batch can come from, in the order of kinds given; ready ones first.
  // spawn: LC jars, agar plates, spawn bags (grain to grain); LC: plates, jars; agar: plates (a transfer)
  function parentOptions(kinds) {
    var out = [];
    kinds.forEach(function (k, ki) {
      cultBatches(k).forEach(function (b) {
        unitIds(b.batch, b.bags).forEach(function (u) {
          var st = unitStatus(u); if (st.done) return;
          out.push({ u: u, key: ki * 2 + (st.ready ? 0 : 1),
                     label: [shortSpecies(b.species), KINDS[k].word + ' ' + KINDS[k].unit, k === 'LC' ? lcHeader(b) : k === 'AG' ? String(b.recipe || '').split('(')[0].trim() : '',
                             st.label].filter(Boolean).join(' - ') });
        });
      });
    });
    out.sort(function (a, b) { return a.key - b.key || (a.u < b.u ? -1 : 1); });
    return out.map(function (o) { return '<option value="' + esc(o.u) + '">' + esc(o.label) + '</option>'; }).join('');
  }
  // the generation a new batch gets from its parent: grain from a culture (LC jar or agar plate) is G1;
  // a transfer of the same kind (grain to grain, plate to plate) adds one and keeps the letter (G2 -> G3, T1 -> T2)
  function nextGen(parentKind, gen, kind) {
    if (kind === 'SP' && parentKind !== 'SP') return 'G1';
    if (parentKind !== kind) return '';
    var m = /^([A-Z]*)(\d+)$/i.exec(String(gen || '').trim());
    return m ? m[1].toUpperCase() + (+m[2] + 1) : '';
  }
  // a picked parent: never the batch itself; asks first about one this phone doesn't know, or another species
  function parentOk(ref, id, species) {
    var pid = batchOf(ref), t = cultInfo(pid);
    if (pid === id) { toast('A batch cannot be made from itself'); return false; }
    if (!knownCult(pid) && !confirm(ref + ' is not a plate, jar or bag this phone knows. Save it as the parent anyway?')) return false;
    if (t.species && shortSpecies(t.species).toLowerCase() !== shortSpecies(species).toLowerCase() &&
        !confirm(ref + ' is ' + shortSpecies(t.species) + ' but this batch is ' + shortSpecies(species) + '. Save anyway?')) return false;
    return true;
  }
  function showSpNew(mode, src) {
    cultForm = { mode: mode || 'new', src: src || null };
    var f = load('mq_sp_form', {}), copy = cultForm.mode !== 'new', edit = cultForm.mode === 'edit', t = copy ? cultInfo(src) : {}, grains = SP_GRAINS.slice();
    var v = copy ? { from: t.spawn, sp: fullSpecies(t.species), start: t.inoc, grain: t.recipe, wt: t.weight, bags: t.bags, gen: t.gen, days: t.days, notes: t.notes } :
                   { from: '', sp: f.sp, start: localIso(new Date()), grain: f.grain, wt: f.wt, bags: f.bags || 10, gen: '', days: 0, notes: '' };
    [f.grain, v.grain].forEach(function (g) { if (g && grains.indexOf(g) < 0) grains.push(g); });
    var h = formTop('SP', 'Add the grain bags you have now as well as new ones. Pick the LC jar or agar plate they were inoculated from ' +
                          '(or a spawn bag, for grain to grain) so the lineage links up. Leave it empty or type a name for spawn bought in.') +
      '<div class="grid">' +
      '<label class="wide">From (LC jar, agar plate or spawn bag)<input type="text" id="spFrom" list="spFromList" autocomplete="off" value="' + esc(v.from || '') + '" placeholder="Pick a jar or plate, or type e.g. a supplier">' +
        '<datalist id="spFromList">' + parentOptions(['LC', 'AG', 'SP']) + '</datalist></label>' +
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
      '<label class="wide">Notes<input type="text" id="spNotes" value="' + esc(v.notes || '') + '" placeholder="optional"></label></div>' +
      '<div class="formnote" id="spFromInfo"></div>' + formBottom('SP');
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
    if (!ref) info.textContent = text ? 'Kept as text: not a tracked jar, plate or bag.' : 'No parent picked - fine for spawn bought in.';
    else if (!knownCult(batchOf(ref))) info.textContent = ref + ' is not a jar, plate or bag this phone knows.';
    else {
      var t = cultInfo(batchOf(ref)), st = isUnitId(ref) ? unitStatus(ref) : null;
      info.textContent = 'From ' + ref + ': ' + [shortSpecies(t.species), kindOf(ref) === 'LC' ? lcHeader(t) : t.recipe, t.gen, st && st.label].filter(Boolean).join(' - ');
      if (t.species) $('#spSp').value = fullSpecies(t.species);
      if (!$('#spGen').dataset.typed) $('#spGen').value = nextGen(kindOf(ref), t.gen, 'SP');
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
    if (ref && !parentOk(ref, id, b.species)) return;
    postCult('SP', b, edit ? '' : picked('newstage'), function () {
      if (edit) return;
      save('mq_sp_form', { sp: b.species, grain: b.recipe, wt: b.weight || '', bags: b.bags });
    }, edit);
  }

  // ---------- agar plates ----------
  function showAgNew(mode, src) {
    cultForm = { mode: mode || 'new', src: src || null };
    var f = load('mq_ag_form', {}), copy = cultForm.mode !== 'new', edit = cultForm.mode === 'edit', t = copy ? cultInfo(src) : {}, media = AG_MEDIA.slice();
    var v = copy ? { from: t.spawn, sp: fullSpecies(t.species), start: t.inoc, med: t.recipe, plates: t.bags, gen: t.gen, days: t.days, notes: t.notes } :
                   { from: '', sp: f.sp, start: localIso(new Date()), med: f.med, plates: f.plates || 10, gen: '', days: f.days, notes: '' };
    [f.med, v.med].forEach(function (m) { if (m && media.indexOf(m) < 0) media.push(m); });
    var h = formTop('AG', 'Add the plates you have now as well as new ones. For a transfer, pick the plate it came from so the lineage links up; ' +
                          'otherwise type where it started (tissue clone, spore print, a supplier).') +
      '<div class="grid">' +
      '<label class="wide">From (agar plate)<input type="text" id="agSrc" list="agSrcList" autocomplete="off" value="' + esc(v.from || '') + '" placeholder="Pick a plate, or type e.g. tissue clone">' +
        '<datalist id="agSrcList">' + parentOptions(['AG']) + '</datalist></label>' +
      '<label>Species' + speciesField('agSp', v.sp) + '</label>' +
      '<label>Poured / started<input type="date" id="agStart" value="' + esc(v.start || localIso(new Date())) + '"></label>' +
      '<label>Medium<input type="text" id="agMed" list="agMedList" value="' + esc(v.med || AG_MEDIA[0]) + '"><datalist id="agMedList">' +
        media.map(function (m) { return '<option value="' + esc(m) + '">'; }).join('') + '</datalist></label>' +
      '<label>Plates<input type="number" id="agPlates" min="1" max="99" value="' + (v.plates || 10) + '"></label>' +
      '<label>Generation<input type="text" id="agGen" value="' + esc(v.gen || '') + '" placeholder="optional"' + (edit && v.gen ? ' data-typed="1"' : '') + '></label>' +
      '<label>Days to ready<input type="number" id="agDays" min="1" value="' + (v.days || AG_READY_DAYS) + '"></label>' +
      '<label>Agar ID<input type="text" id="agId" autocapitalize="characters"' + (edit ? ' value="' + esc(src) + '" readonly data-typed="1"' : '') + '></label>' +
      '<label class="wide">Notes<input type="text" id="agNotes" value="' + esc(v.notes || '') + '" placeholder="optional"></label></div>' +
      '<div class="formnote" id="agFromInfo"></div>' + formBottom('AG');
    $('#v-cultnew').innerHTML = h;
    ['agGen', 'agId'].forEach(function (k) { $('#' + k).addEventListener('input', function () { this.dataset.typed = '1'; }); });
    ['agSp', 'agStart'].forEach(function (k) { $('#' + k).addEventListener('input', agFormSync); $('#' + k).addEventListener('change', agFormSync); });
    $('#agSrc').addEventListener('input', agFromChanged);
    $('#agSrc').addEventListener('change', agFromChanged);
    agFromChanged();
    show('cultnew');
  }
  function agFormSync() {
    var d = $('#agStart').value || localIso(new Date());
    if (!$('#agId').dataset.typed) $('#agId').value = nextCultId('AG', speciesCode($('#agSp').value), d.slice(2, 4));
  }
  // picking the plate it came from fills the species and the next generation
  function agFromChanged() {
    var text = $('#agSrc').value.trim(), ref = refIn(text), info = $('#agFromInfo');
    if (!ref) info.textContent = text ? 'Started from ' + text + '.' : 'No parent plate - fine for a new clone or spores.';
    else if (!knownCult(batchOf(ref))) info.textContent = ref + ' is not a plate this phone knows.';
    else {
      var t = cultInfo(batchOf(ref)), st = isUnitId(ref) ? unitStatus(ref) : null;
      info.textContent = 'From ' + ref + ': ' + [shortSpecies(t.species), t.recipe, t.gen, st && st.label].filter(Boolean).join(' - ');
      if (t.species) $('#agSp').value = fullSpecies(t.species);
      if (!$('#agGen').dataset.typed) $('#agGen').value = nextGen(kindOf(ref), t.gen, 'AG');
    }
    agFormSync();
  }
  function saveAgNew() {
    var edit = cultForm.mode === 'edit', id = edit ? cultForm.src : $('#agId').value.toUpperCase().replace(/\s+/g, '');
    var from = $('#agSrc').value.trim(), ref = refIn(from);
    var b = { kind: 'AG', batch: id, species: $('#agSp').value.trim(), inoc: $('#agStart').value, days: Math.max(1, +$('#agDays').value || AG_READY_DAYS),
              recipe: $('#agMed').value.trim(), bags: Math.round(+$('#agPlates').value || 0),
              spawn: ref && from.toUpperCase() === ref ? ref : from, gen: $('#agGen').value.trim(), notes: $('#agNotes').value.trim() };
    if (!validCultId('AG', id)) { toast('Agar ID must look like AG-LM-26-A01'); return; }
    if (!b.species) { toast('Enter the species'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.inoc)) { toast('Pick the date the plates were started'); return; }
    if (!b.recipe) { toast('Enter the medium'); return; }
    if (!(b.bags >= 1 && b.bags <= 99)) { toast('Plates must be 1 to 99'); return; }
    if (edit && !keepsUnits(id, b.bags)) return;
    if (ref && !parentOk(ref, id, b.species)) return;
    postCult('AG', b, edit ? '' : picked('newstage'), function () {
      if (edit) return;
      save('mq_ag_form', { sp: b.species, med: b.recipe, plates: b.bags, days: b.days });
    }, edit);
  }
  var CULT_FORM = { AG: showAgNew, LC: showLcNew, SP: showSpNew }, CULT_SAVE = { AG: saveAgNew, LC: saveLcNew, SP: saveSpNew };

  // Save a new (or changed) agar / LC / spawn batch to the tracker, then open it.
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

  // Delete an agar / LC / spawn batch added by mistake: its row in its tab and every entry for its plates / jars / bags.
  // Refused while another culture batch was made from it, so no lineage is left pointing at nothing.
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
    MQPrint.saveList(MQPrint.list().filter(function (x) { return x.batch !== id; }));   // and its labels waiting to print
    if (cult[k]) { cult[k].batches = cult[k].batches.filter(function (b) { return b.batch !== id; }); delete cult[k].bags[id]; save(KINDS[k].store, cult[k]); }
    currentCultBatch = null; updateSyncUi(); toast(id + ' ' + what);
    show('cult');
    if (k === 'SP') refreshAlerts();
  }

  // ---------- actions ----------
  // hold: one of several entries in a row (whole-batch and bulk actions) - the caller saves and syncs once at the end
  function addEvent(e, hold) {
    e.id = uid(); e.ts = new Date().toISOString(); e.batch = batchOf(e.bag); e.device = cfg.device || ''; e.synced = false;
    events.push(e);
    if (!hold) { persist(); sync(); }
  }

  document.addEventListener('click', function (ev) {
    var t = ev.target.closest('[data-act],[data-tab],[data-reason],[data-batch],[data-bag],[data-abag],[data-pick],[data-cbatch],[data-unit],[data-sbatch],[data-todo],[data-scat]');
    if (!t) return;
    if (onView('data') && !t.dataset.tab) dataAt = $('main').scrollTop;   // leaving Data for a row: its back link returns here
    if (t.dataset.todo) {   // a line of the board: its list on the Today screen
      if (!onView('alerts')) show('alerts');
      var card = document.getElementById('todo-' + t.dataset.todo);
      if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (t.dataset.pick) {   // chip groups: one choice, and its Save button wakes up
      document.querySelectorAll('[data-pick="' + t.dataset.pick + '"]').forEach(function (b) { b.classList.toggle('on', b === t); });
      var need = document.querySelector('[data-need="' + t.dataset.pick + '"]'); if (need) need.disabled = false;
      if (/^bk/.test(t.dataset.pick)) { scanPick[t.dataset.pick] = t.dataset.v; scanSaveState(); }   // bulk scanner: kept when its list redraws
      return;
    }
    if (t.dataset.scat) {   // a part or count of a stage bar (trial feature stageTap): only the units in that state
      var page = t.closest('#v-batches, #v-cultbatch');
      if (page) {
        var pid = page.id === 'v-batches' ? currentSubBatch : currentCultBatch;
        stageCat = { id: pid, cat: stageCat.id === pid && stageCat.cat === t.dataset.scat ? '' : t.dataset.scat };   // the same again: all of them
        return applyStageFilter(page);
      }
      var lc = t.closest('[data-sbatch], [data-cbatch]');   // a list card: open its batch showing only that state
      if (!lc) return;
      stageCat = { id: lc.dataset.sbatch || lc.dataset.cbatch, cat: t.dataset.scat, fresh: true };
      if (lc.dataset.sbatch) return openSubstrateBatch(lc.dataset.sbatch);
      cultBack = onView('data') ? 'data' : '';
      return openRef(lc.dataset.cbatch);
    }
    if (t.dataset.cbatch) {   // agar / LC / spawn batch (list card, back link, lineage, Data); opened from Data, its back link goes there
      cultBack = onView('data') ? 'data' : onView('cultbatch') || onView('unit') ? cultBack : '';
      return openRef(t.dataset.cbatch);
    }
    if (t.dataset.unit) return openRef(t.dataset.unit);        // LC jar / spawn bag
    if (t.dataset.sbatch) return openSubstrateBatch(t.dataset.sbatch);
    if (t.dataset.tab) return show(t.dataset.tab);
    if (t.dataset.reason) {
      document.querySelectorAll('#reasons button').forEach(function (b) { b.classList.toggle('on', b === t); });
      $('[data-act=saveDiscard]').disabled = false;
      return;
    }
    if (t.dataset.abag) { var list = t.closest('[id^="todo-"]'); todoAt = list ? list.id : ''; return openAlertBag(t.dataset.abag); }
    if (t.dataset.batch) return showBatch(t.dataset.batch);
    if (t.dataset.bag) {
      // a Data stat or an activity row can be for a batch only the tracker has: put it on the phone, so the bag can be logged on
      var tb = t.dataset.bag, tid = batchOf(tb);
      if (onView('data') || onView('home') || onView('activity')) { if (!isCulture(tb)) takeSubstrateBatch(tid); else if (knownCult(tid)) ensureCultBatch(tid); }
      return showBag(tb, onView('batches') ? 'batch' : onView('home') ? 'home' : onView('data') ? 'data' : onView('activity') ? 'activity' : '');
    }

    var act = t.dataset.act;
    if (act === 'scan') return show('scan');
    // ----- trial features -----
    if (act === 'activity') return show('activity');
    if (act === 'actPhone') { actPhone = t.dataset.v || ''; return renderActivity(); }
    if (act === 'actRefresh') { loadOverview(true); CULT_KINDS.forEach(function (k) { loadCult(k); }); return; }
    if (act === 'flt' || act === 'fltClear') {
      var fk = t.dataset.list;
      if (act === 'fltClear') cfg.flt[fk] = {}; else (cfg.flt[fk] || (cfg.flt[fk] = {}))[t.dataset.k] = t.dataset.v;
      save('mq_cfg', cfg);
      return fk === 'sub' ? renderSub() : renderCult();
    }
    if (act === 'batchFruit') {
      var fb = currentSubBatch, ft = uid(), todo = bagsOf(fb).filter(function (bag) { return bagCat(bagState(bag)) === 'grow'; });
      if (!todo.length) return toast('No incubating bags left');
      todo.forEach(function (bag) { addEvent({ bag: bag, type: 'fruiting', bulk: ft }, true); });
      persist(); sync();
      toast(plural(todo.length, 'bag') + ' sent to fruiting');
      return showBatch(fb);
    }
    if (act === 'batchDiscard') {
      var db = currentSubBatch, dwhy = picked('bdisc'), fin = /^Finished/.test(dwhy);
      var rest = bagsOf(db).filter(function (bag) { return !bagState(bag).discard; });
      if (!dwhy) return;
      if (!rest.length) return toast('Every bag is finished or discarded already');
      if (!confirm((fin ? 'Finish ' : 'Discard ') + plural(rest.length, 'bag') + ' of ' + db + ' as "' + dwhy + '"?')) return;
      var dt = uid(), dnote = $('#batchNote').value.trim();
      rest.forEach(function (bag) { addEvent({ bag: bag, type: 'discard', reason: dwhy, note: dnote, bulk: dt }, true); });
      persist(); sync();
      toast(plural(rest.length, 'bag') + (fin ? ' finished' : ' discarded'));
      return showBatch(db);
    }
    if (act === 'bulkUndo') {   // a whole-batch or bulk-scan action: void each of its entries (from a batch page, only that batch's)
      var grp = events.filter(function (x) { return x.bulk === t.dataset.id && !x.voided && x.type !== 'void' && (!t.dataset.ub || x.batch === t.dataset.ub); });
      if (!grp.length) return toast('Nothing to undo');
      if (!confirm('Undo "' + bulkWhat(grp[0]) + '" for ' + plural(grp.length, 'entry', 'entries') + '?')) return;
      grp.forEach(function (x) {
        x.voided = true;
        events.push({ id: uid(), ts: new Date().toISOString(), bag: x.bag, batch: x.batch, type: 'void', ref: x.id, device: cfg.device || '', synced: false });
      });
      grp.forEach(function (x) { if (x.type === 'harvest') renumberBag(x.bag); });
      persist(); sync(); toast('Undone: ' + plural(grp.length, 'entry', 'entries'));
      if (scanLast && scanLast.id === t.dataset.id) scanLast = null;
      return onView('batches') ? showBatch(currentSubBatch) : onView('scan') ? renderScanList() : null;
    }
    if (act === 'scanMode') { cfg.scanMode = t.dataset.v === 'many' ? 'many' : 'one'; save('mq_cfg', cfg); return renderScanUi(); }
    if (act === 'scanAct') { scanAct = t.dataset.v; return renderScanList(); }
    if (act === 'scanDel') {
      scanList.items = scanList.items.filter(function (x) { return x.bag !== t.dataset.id; });
      if (!scanList.items.length) scanList.kind = '';
      saveScanList(); return renderScanList();
    }
    if (act === 'scanClear') {
      if (scanList.items.length > 3 && !confirm('Take all ' + scanList.items.length + ' labels off the list? Nothing is logged for them.')) return;
      scanList.items = []; scanList.kind = ''; saveScanList(); return renderScanList();
    }
    if (act === 'scanSave') return scanSave();
    if (act === 'today') return backToToday();
    if (act === 'cult') { curKind = KINDS[t.dataset.kind] ? t.dataset.kind : 'LC'; if (onView('data')) listFrom = 'data'; return show('cult'); }
    if (act === 'cultList') return show('cult');
    if (act === 'cultNew') return CULT_FORM[curKind]('new');
    if (act === 'cultEdit' || act === 'cultDup') return CULT_FORM[kindOf(currentCultBatch)](act === 'cultEdit' ? 'edit' : 'dup', currentCultBatch);
    if (act === 'cultSave') return CULT_SAVE[curKind]();
    if (act === 'sub') { if (onView('data')) listFrom = 'data'; return show('sub'); }
    if (act === 'subRefresh') return loadOverview(true);
    if (act === 'statDays') { cfg.statDays = [30, 90, 180].indexOf(+t.dataset.days) >= 0 ? +t.dataset.days : 180; save('mq_cfg', cfg); return renderStats(); }
    if (act === 'beBasis') { cfg.beBasis = t.dataset.basis === 'dry' ? 'dry' : 'wet'; save('mq_cfg', cfg); return renderStats(); }
    if (act === 'statRefresh') { loadOverview(true); CULT_KINDS.forEach(function (k) { loadCult(k); }); return renderStats(); }
    if (act === 'cultRefresh') return loadCult(curKind, true);
    if (act === 'cultDelete') return deleteCult(currentCultBatch);
    if (act === 'printTab') { if (MQPrint.open(true)) ev.preventDefault(); return; }   // Home > Print: switch to the Print tab (the link itself if that fails)
    if (act === 'sendPrint') return sendToPrint(currentCultBatch);
    if (act === 'sendPrintUnit') return sendToPrint(currentBag);
    if (act === 'unitProgress' || act === 'cultBulk') {
      var bulk = act === 'cultBulk', stage = picked(bulk ? 'bulk' : 'stage'); if (!stage) return;
      var note = (bulk ? $('#bulkNote') : $('#unitNote')).value.trim();
      var targets = bulk ? unitIds(currentCultBatch).filter(function (u) { return !unitStatus(u).done; }) : [currentBag];
      var uk = KINDS[kindOf(bulk ? currentCultBatch : currentBag)];
      if (!targets.length) return toast('No active ' + uk.unit + 's');
      targets.forEach(function (u) { addEvent({ bag: u, type: 'progress', reason: stage, note: note }, true); });
      persist(); sync();
      toast(stage + ' - ' + (bulk ? targets.length + ' ' + uk.unit + (targets.length === 1 ? '' : 's') : currentBag));
      return bulk ? showCultBatch(currentCultBatch) : afterUnitAction(currentBag);
    }
    if (act === 'unitNext') {   // the big button: one tap to the next stage
      addEvent({ bag: currentBag, type: 'progress', reason: t.dataset.v, note: '' });
      toast(t.dataset.v + ' - ' + currentBag);
      return afterUnitAction(currentBag);
    }
    if (act === 'unitUse') {
      var amt = $('#useAmt') ? parseFloat($('#useAmt').value) : NaN, into = $('#useFor').value.trim(), usedUp = $('#useUp').checked;
      if (!(amt > 0) && !into && !usedUp) { toast($('#useAmt') ? 'Enter how much was used, or what it was used for' : 'Enter the batch it went into'); return; }
      if (usedUp && !confirm((amt > 0 || into ? 'Log this use and mark ' : 'Mark ') + currentBag + ' as used up?')) return;
      if (amt > 0 || into) {
        var use = { bag: currentBag, type: 'used', child: into };
        if (kindOf(currentBag) !== 'AG') use[kindOf(currentBag) === 'SP' ? 'grams' : 'ml'] = amt > 0 ? Math.round(amt * 10) / 10 : '';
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
    if (act === 'batches') return backToData();
    if (act === 'saveFruiting') {
      addEvent({ bag: currentBag, type: 'fruiting' });
      toast(currentBag + ' sent to fruiting');
      return afterBagAction();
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
      return afterBagAction();
    }
    if (act === 'saveDiscard') {
      var r = $('#reasons button.on'); if (!r) return;
      if (!confirm('Discard ' + currentBag + ' as "' + r.dataset.reason + '"?')) return;
      addEvent({ bag: currentBag, type: 'discard', reason: r.dataset.reason, note: $('#note').value.trim() });
      toast(currentBag + ' discarded');
      return afterBagAction();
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

  $('#manualGo').addEventListener('click', function () {
    if (manyMode()) { scanAdd($('#manualId').value); $('#manualId').value = ''; return; }
    if (openCode($('#manualId').value)) $('#manualId').value = '';
  });
  $('#manualId').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('#manualGo').click(); });
  // saved on every keystroke, so it survives closing the app straight after typing
  $('#device').addEventListener('input', function () { cfg.device = this.value.trim(); save('mq_cfg', cfg); updateSyncUi(); });
  $('#device').addEventListener('change', function () { sync(); });
  // Data > Biological efficiency: % water in the wet mix (the page is redrawn once the number is in)
  document.addEventListener('change', function (e) {
    if (e.target.id !== 'waterPct') return;
    var v = String(e.target.value).trim() === '' ? NaN : Number(e.target.value);   // a cleared or bad entry keeps the last figure
    if (isFinite(v)) { cfg.water = Math.max(0, Math.min(90, Math.round(v))); save('mq_cfg', cfg); }
    e.target.blur(); renderStats();
  });
  // Settings > Trial features: switched off, a feature is gone at once on this phone; switched on, it is back
  document.addEventListener('change', function (e) {
    var f = e.target.dataset ? e.target.dataset.trial : ''; if (!f) return;
    if (e.target.checked) delete cfg.off[f]; else cfg.off[f] = true;
    save('mq_cfg', cfg); refreshAlerts();
    toast(FEATURES.filter(function (x) { return x[0] === f; })[0][1] + (e.target.checked ? ' on' : ' off'));
  });
  // Bulk scanner: the weight typed next to each bag, and the note, are kept as they are typed
  document.addEventListener('input', function (e) {
    var bag = e.target.dataset ? e.target.dataset.gbag : '';
    if (e.target.id === 'bkNote') scanNote = e.target.value;
    if (!bag) return;
    scanList.items.forEach(function (it) { if (it.bag === bag) it.g = e.target.value; });
    saveScanList(); scanSaveState();
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.dataset && e.target.dataset.gbag) e.target.blur(); });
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
    var n = pending().length, k = held().length, chip = $('#syncPill');
    chip.hidden = false;
    chip.textContent = !cfg.device ? 'Name needed' : n ? n + ' to sync' : k ? k + ' held' : 'Synced';
    chip.className = 'chip ' + (!cfg.device ? 'bad' : n || k ? 'warn' : 'ok');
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
  window.addEventListener('online', function () { checkBatches(); sync(); loadOverview(); CULT_KINDS.forEach(function (k) { loadCult(k); }); });
  // the Print tab (another tab of this browser) clears or adds labels: keep the Home count right
  window.addEventListener('storage', function (e) { if (/^mq_print/.test(e.key || '') && onView('home')) renderCultTiles(); });

  // ---------- bulk scanner (trial feature bulkScan) ----------
  // "Many in a row": each label scanned goes on a list instead of opening its page; then one action is saved for all of
  // them - sent to fruiting, harvest (a weight typed next to each bag), discard / finish, or a culture stage. One kind per
  // list (substrate bags, or one culture kind's units) because their actions differ. The list is kept on the phone.
  var scanList = load('mq_scanlist', null), scanAct = '', scanPick = {}, scanNote = '', scanLast = null;
  if (!scanList || !Array.isArray(scanList.items)) scanList = { kind: '', items: [] };
  function saveScanList() { save('mq_scanlist', scanList); }
  function manyMode() { return on('bulkScan') && cfg.scanMode === 'many'; }
  function scanActs() { return scanList.kind ? [['stage', 'Stage'], ['discard', 'Finish or discard']] : [['fruiting', 'Sent to fruiting'], ['harvest', 'Harvest'], ['discard', 'Discard']]; }
  function renderScanUi() {
    var many = manyMode();
    $('#v-scan').classList.toggle('many', many);
    $('#scanTop').innerHTML = on('bulkScan') ? '<div class="lf"><div class="seg" role="group" aria-label="Scan mode">' +
      segBtn('data-act="scanMode" data-v="one"', !many, 'One at a time') + segBtn('data-act="scanMode" data-v="many"', many, 'Many in a row') + '</div>' +
      '<span class="hint">' + (many ? 'Each label goes on the list below' : 'Each label opens its page') + '</span></div>' : '';
    renderScanList();
  }
  // where a scanned bag / jar is now, for its line on the list
  function scanItemSub(bag) {
    if (isCulture(bag)) { var u = unitStatus(bag); return u.label + (u.last ? ', logged ' + shortDate(u.last.ts) : ''); }
    var st = bagState(bag), c = bagCat(st), f = st.harvests.length;
    return c === 'grow' ? 'Incubating' : c === 'lost' ? 'Discarded - ' + st.discard.reason : c === 'done' ? 'Finished' :
           f ? plural(f, 'harvest') + ', ' + kg(bagTotal(bag)) : 'Fruiting since ' + shortDate(st.fruiting.ts);
  }
  function scanSaveText() {
    var n = scanList.items.length, unit = scanList.kind ? KINDS[scanList.kind].unit : 'bag';
    if (scanAct === 'harvest') return 'Save ' + plural(scanList.items.filter(function (it) { return parseFloat(it.g) > 0; }).length, 'harvest');
    return scanAct === 'fruiting' ? 'Sent to fruiting - ' + plural(n, unit) : scanAct === 'stage' ? 'Save the stage for ' + plural(n, unit) :
           scanAct === 'discard' ? 'Save for ' + plural(n, unit) : 'Pick what happened first';
  }
  // the Save button wakes up once the action has what it needs: a reason, a stage, or at least one weight
  function scanSaveState() {
    var b = $('#bulkBox [data-act="scanSave"]'); if (!b) return;
    b.disabled = !(scanAct === 'fruiting' || scanAct === 'harvest' && scanList.items.some(function (it) { return parseFloat(it.g) > 0; }) ||
                   scanAct === 'discard' && !!picked('bkWhy') || scanAct === 'stage' && !!picked('bkStage'));
    b.querySelector('span').textContent = scanSaveText();
  }
  function renderScanList() {
    var box = $('#bulkBox');
    if (!manyMode()) { box.innerHTML = ''; return; }
    var L = scanList, K = L.kind ? KINDS[L.kind] : null, unit = K ? K.unit : 'bag', acts = scanActs(), n = L.items.length;
    if (!acts.some(function (a) { return a[0] === scanAct; })) scanAct = '';
    var typing = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.gbag : '';
    var h = '<div class="card list bulk"><div class="card-h"><h2>' + esc(K ? K.short + ' ' + unit + 's' : 'Substrate bags') + '</h2><span class="meta">' + plural(n, unit) + ' on the list</span></div>' +
      '<div class="pad"><div class="seg" role="group" aria-label="What happened">' + acts.map(function (a) { return segBtn('data-act="scanAct" data-v="' + a[0] + '"', scanAct === a[0], a[1]); }).join('') + '</div>';
    if (scanAct === 'discard') h += chips('bkWhy', K ? K.discard : REASONS, 'danger');
    if (scanAct === 'stage') h += chips('bkStage', K.stages);
    if (scanAct === 'discard' || scanAct === 'stage') h += '<input type="text" id="bkNote" placeholder="Note (optional)">';
    if (scanAct === 'harvest') h += '<div class="hint" style="margin-top:8px">Type each bag\'s weight next to it. Bags with no weight stay on the list.</div>';
    if (!scanAct) h += '<div class="hint" style="margin-top:8px">Pick what happened' + (n ? '' : ', then scan the labels one after another') + '.</div>';
    h += '</div>';
    h += n ? '<div class="rows">' + L.items.map(function (it) {
      var end = (scanAct === 'harvest' ? '<input class="bkg" type="number" inputmode="decimal" min="0" step="0.1" placeholder="grams" data-gbag="' + esc(it.bag) + '" value="' + esc(it.g || '') + '" aria-label="Grams for ' + esc(it.bag) + '">' : '') +
                '<button class="x" data-act="scanDel" data-id="' + esc(it.bag) + '" aria-label="Take ' + esc(it.bag) + ' off the list">' + ic('x') + '</button>';
      return row({ title: it.bag, sub: esc(scanItemSub(it.bag)), end: end });
    }).join('') + '</div>' : '<div class="empty"><b>Nothing scanned yet</b>Hold each label in the frame: it goes on this list.</div>';
    if (n) h += '<div class="pad"><button class="btn' + (scanAct === 'discard' ? ' red' : '') + '" data-act="scanSave" disabled>' + ic('check') + '<span></span></button>' +
      '<button class="btn line small" data-act="scanClear">Clear the list</button></div>';
    if (scanLast) h += row({ button: true, attr: 'data-act="bulkUndo" data-id="' + esc(scanLast.id) + '"', icon: 'refresh', title: 'Undo: ' + scanLast.what,
      sub: esc(plural(scanLast.n, 'entry', 'entries') + ', ' + agoText(scanLast.at)) });
    box.innerHTML = h + '</div>';
    ['bkWhy', 'bkStage'].forEach(function (g) {
      if (scanPick[g]) [].forEach.call(box.querySelectorAll('[data-pick="' + g + '"]'), function (b) { b.classList.toggle('on', b.dataset.v === scanPick[g]); });
    });
    var nt = $('#bkNote'); if (nt) nt.value = scanNote;
    if (typing) { var ti = box.querySelector('[data-gbag="' + typing + '"]'); if (ti) ti.focus(); }
    scanSaveState();
  }
  function scanAdd(text) {
    var c = parseCode(text);
    if (!c) { toast('Not a MycoQR code'); return; }
    var k = kindOf(c.batch), L = scanList;
    function what(kk) { return kk ? KINDS[kk].name.toLowerCase() + ' ' + KINDS[kk].unit + 's' : 'substrate bags'; }
    function buzz() { if (navigator.vibrate) navigator.vibrate([60, 80, 60]); }
    if (L.items.length && k !== L.kind) { toast('The list has ' + what(L.kind) + ': save or clear it before scanning ' + what(k)); buzz(); return; }
    if (L.items.some(function (x) { return x.bag === c.bag; })) { toast(c.bag + ' is on the list already'); return; }
    prepBatch(c, function (ok) {
      if (!ok) { toast(c.batch + ' is not in the tracker - add the batch first'); buzz(); return; }
      if ((L.items.length && k !== L.kind) || L.items.some(function (x) { return x.bag === c.bag; })) return;   // changed while the tracker was asked
      if (!L.items.length) L.kind = k;
      L.items.unshift({ bag: c.bag, g: '' }); saveScanList();
      if (navigator.vibrate) navigator.vibrate(40);
      toast(c.bag + ' - ' + plural(L.items.length, k ? KINDS[k].unit : 'bag') + ' on the list');
      renderScanList();
      var gi = scanAct === 'harvest' ? $('#bulkBox [data-gbag="' + c.bag + '"]') : null;
      if (gi) gi.focus();
      // what other phones logged on it since this phone last asked the tracker
      if (navigator.onLine && batches[c.batch] && batches[c.batch].status === 'ok' && Date.now() - (lookedAt[c.batch] || 0) > 5 * 60000) {
        lookup(c.batch).then(function (j) { takeLookup(c.batch, j); if (onView('scan')) renderScanList(); }).catch(function () {});
      }
    });
  }
  function scanSave() {
    var L = scanList, unit = L.kind ? KINDS[L.kind].unit : 'bag', tag = uid(), done = 0, skipped = 0, keep = [], last = null;
    var why = scanAct === 'discard' ? picked('bkWhy') : '', stg = scanAct === 'stage' ? picked('bkStage') : '', note = scanNote.trim();
    if (!scanAct || scanAct === 'discard' && !why || scanAct === 'stage' && !stg) return;
    if (scanAct === 'discard' && !confirm((why === 'Used up' || /^Finished/.test(why) ? 'Finish ' : 'Discard ') + plural(L.items.length, unit) + ' as "' + why + '"?')) return;
    L.items.forEach(function (it) {
      var bag = it.bag, cu = isCulture(bag), st = cu ? null : bagState(bag), e;
      if (cu ? unitStatus(bag).done : st.discard) { skipped++; return; }   // finished or discarded meanwhile (maybe on another phone)
      if (scanAct === 'harvest') {
        var g = parseFloat(it.g);
        if (!(g > 0 && g <= 20000)) { keep.push(it); return; }   // no weight typed yet: stays on the list
        e = { bag: bag, type: 'harvest', grams: Math.round(g * 10) / 10, flush: st.harvests.length + 1 };
      } else if (scanAct === 'fruiting') {
        if (st.fruiting || st.harvests.length) { skipped++; return; }
        e = { bag: bag, type: 'fruiting' };
      } else if (scanAct === 'stage') e = { bag: bag, type: 'progress', reason: stg, note: note };
      else e = { bag: bag, type: 'discard', reason: why, note: note };
      e.bulk = tag; addEvent(e, true); last = e; done++;
    });
    persist(); sync();
    L.items = keep; if (!keep.length) L.kind = ''; saveScanList();
    if (done) { scanLast = { id: tag, n: done, at: Date.now(), what: bulkWhat(last) }; scanPick = {}; scanNote = ''; }
    toast(done ? 'Saved for ' + plural(done, unit) + (skipped ? ', ' + skipped + ' done already' : '') + (keep.length ? ', ' + keep.length + ' without a weight left on the list' : '') :
          skipped ? 'Nothing saved: already done' : 'Type the weights first');
    renderScanList();
  }

  // ---------- camera ----------
  var stream = null, raf = 0, detector = null, lastCode = '', lastAt = 0;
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
    if (text === lastCode && now - lastAt < 2500) { lastAt = now; return; }   // ignore the same code while it stays in view
    lastCode = text; lastAt = now;
    if (manyMode()) scanAdd(text); else openCode(text);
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
      if (!text) toast('No QR code found in that photo'); else if (manyMode()) scanAdd(text); else openCode(text);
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
                    nextFlush: nextFlush, flushGap: flushGap, bagBe: bagBe, activity: activity, lineOf: lineOf, board: board,
                    state: function () { return { batches: batches, events: events, cfg: cfg, remote: remote, overview: overview, cult: cult }; } };
  applyTheme();
  applyOverview();
  CULT_KINDS.forEach(function (k) { applyCult(k); });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(function () {});
  updateSyncUi();
  autoRemove();
  // labels.html links here for species defaults (#settings) and back to Substrate (#sub); #agar / #lc / #spawn open those lists
  var HASH_KIND = { '#agar': 'AG', '#lc': 'LC', '#spawn': 'SP' };
  if (HASH_KIND[location.hash]) curKind = HASH_KIND[location.hash];
  show(location.hash === '#settings' ? 'settings' : location.hash === '#sub' ? 'sub' : HASH_KIND[location.hash] ? 'cult' : 'home');
  // check batches scanned offline, then tell the user about any the tracker does not know
  checkBatches(function () { setTimeout(alertMissing, 300); });
  sync();
  loadOverview();
  CULT_KINDS.forEach(function (k) { loadCult(k); });
})();
