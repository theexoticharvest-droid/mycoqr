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
  // wave 2 trial features (owner 2026-12-05): one grade per flush; how bad a kept contamination is; a kept bag is looked at again
  // every KEEP_DAYS days; bags from the same spawn bag as a contaminated one stay on the at-risk list RISK_DAYS days unless checked
  var GRADES = ['A', 'B', 'C'];
  var LEVELS = ['Spot', 'Patch', 'Spreading'];
  var KEEP_DAYS = 3, RISK_DAYS = 14;

  // ---------- storage ----------
  function load(k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }
  function save(k, v) { localStorage.setItem(k, JSON.stringify(v)); }
  // The move to the new address (2026-12): the old address's "Open the new address" button brings this phone's settings in the
  // link (#move=...). Taken once, and only what this address does not have yet. Never the phone's name or the costs passcode.
  var MOVE_KEYS = ['mq_species_defaults', 'mq_label_form'];
  function obj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  var movedIn = (function () {
    var m = /^#move=(.+)$/.exec(location.hash);
    if (!m) return false;
    history.replaceState(null, '', location.pathname + location.search);
    try {
      var d = JSON.parse(decodeURIComponent(m[1])), got = false;
      if (obj(d) && obj(d.cfg) && localStorage.getItem('mq_cfg') == null) {
        delete d.cfg.device; delete d.cfg.costKey;
        localStorage.setItem('mq_cfg', JSON.stringify(d.cfg)); got = true;
      }
      MOVE_KEYS.forEach(function (k) { if (obj(d) && obj(d[k]) && localStorage.getItem(k) == null) { localStorage.setItem(k, JSON.stringify(d[k])); got = true; } });
      return got;
    } catch (e) { return false; }
  })();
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
    ['stock', 'Stock ready to fruit', 'Home: colonised bags waiting to fruit, per species, how many are in the fridge and the first must-fruit day'],
    ['batchActs', 'Whole-batch actions', 'Substrate batch page: send every incubating bag to fruiting, or finish the rest, in one go (with undo)'],
    ['nextFlush', 'Next-flush estimate', 'Bag page and Today: when the next harvest is due for a species that fruits again (Lion\'s Mane); no "remove" reminder while it is still to come'],
    ['beBag', 'BE per bag', 'Bag page and a batch\'s bag list: biological efficiency of each bag, rated against the farm\'s own average for the species'],
    ['stageTap', 'Tap the stage bar', 'Tap a count under a stage bar (incubating, fruiting, discarded...) to see only those bags, jars or plates'],
    ['filters', 'List filters', 'Substrate, agar, LC and spawn lists: show one species, and active or finished batches'],
    ['activity', 'Activity from every phone', 'Home: the latest entries from all phones with the phone\'s name, and a day-by-day list'],
    ['lines', 'Culture-line totals', 'Agar, LC and spawn batch pages, and Data: what each culture went on to produce'],
    ['bulkScan', 'Bulk scanner', 'Scan: put many labels on a list in a row, then save one action for all (fruiting, harvest weights, discard, stage)'],
    // wave 2 (picked 2026-12-05)
    ['grade', 'Harvest grade', 'Harvest form and bulk scanner: tag each flush A, B or C; Data shows the yield by grade'],
    ['pinning', 'Pinning date', 'Bag page, batch page and bulk scanner: log the day the first pins show; the bag timeline and Data timing use it'],
    ['mixPh', 'Mix pH', 'Substrate batch page: note the pH of the mix (optional), with how to measure it'],
    ['keep', 'Keep and monitor', 'A contaminated bag can be kept and watched: what it is and how bad, a look every ' + KEEP_DAYS + ' days on Today, then keep or discard'],
    ['atRisk', 'At-risk list', 'When a bag is found contaminated, the other bags from the same spawn bag go on Today to be checked'],
    ['cloneBag', 'Clone or spores from a bag', 'Bag page: start an agar batch (tissue clone) or a spore lot from a good bag; the lineage links back to it'],
    // wave 3 (picked 2026-12-05)
    ['rooms', 'Room readings', 'Temperature and humidity per room (the ESP sends a day average, or type one in), checked against what the bags in the room need'],
    ['strains', 'Strain library', 'Every culture line from its source: generations, and yield, BE and contamination by generation'],
    ['spores', 'Spore library', 'Spore prints, swabs and syringes: where they came from, where they are kept, what they started'],
    // wave 3, from the owner's Mycology Tracker workbook (needs the costs passcode in Settings)
    ['lots', 'Ingredient lots', 'Each batch\'s pellets and supplement traced to the sack bought (Expenses tab, one sack at a time): contamination by sack, kilos left'],
    ['costs', 'Costs', 'Cost per bag and per kg harvested, part by part, and what lost bags cost (Unit Economics rates and the prices paid)']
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
  // 'SR' (spores), 'AG' (agar), 'LC' (liquid culture) or 'SP' (spawn run) for a culture batch or unit id, '' for substrate
  function kindOf(id) { var m = /^(AG|LC|SP|SR)-/.exec(String(id || '')); return m ? m[1] : ''; }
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
  // Icons: Tabler Icons (https://tabler.io/icons), MIT License, Copyright (c) 2020-2026 Pawel Kuna. The agar plate and the spores are
  // drawn for MycoQR in the same style (24 x 24 grid, 2 px round strokes); the DNA strand (strains) is Tabler dna-2 without its end bars.
  var ICONS = {
    left: '<path d="M15 6l-6 6l6 6"/>',
    right: '<path d="M9 6l6 6l-6 6"/>',
    plus: '<path d="M12 5l0 14"/><path d="M5 12l14 0"/>',
    check: '<path d="M5 12l5 5l10 -10"/>',
    x: '<path d="M18 6l-12 12"/><path d="M6 6l12 12"/>',
    alert: '<path d="M12 9v4"/><path d="M10.363 3.591l-8.106 13.534a1.914 1.914 0 0 0 1.636 2.871h16.214a1.914 1.914 0 0 0 1.636 -2.87l-8.106 -13.536a1.914 1.914 0 0 0 -3.274 0"/><path d="M12 16h.01"/>',
    sun: '<path d="M8 12a4 4 0 1 0 8 0a4 4 0 1 0 -8 0"/><path d="M3 12h1m8 -9v1m8 8h1m-9 8v1m-6.4 -15.4l.7 .7m12.1 -.7l-.7 .7m0 11.4l.7 .7m-12.1 -.7l-.7 .7"/>',
    cal: '<path d="M4 7a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2l0 -12"/><path d="M16 3l0 4"/><path d="M8 3l0 4"/><path d="M4 11l16 0"/><path d="M8 15h2v2h-2l0 -2"/>',
    step: '<path d="M7 7l5 5l-5 5"/><path d="M13 7l5 5l-5 5"/>',
    inoc: '<path d="M17 3l4 4"/><path d="M19 5l-4.5 4.5"/><path d="M11.5 6.5l6 6"/><path d="M16.5 11.5l-6.5 6.5h-4v-4l6.5 -6.5"/><path d="M7.5 12.5l1.5 1.5"/><path d="M10.5 9.5l1.5 1.5"/><path d="M3 21l3 -3"/>',
    sprout: '<path d="M12 10a6 6 0 0 0 -6 -6h-3v2a6 6 0 0 0 6 6h3"/><path d="M12 14a6 6 0 0 1 6 -6h3v1a6 6 0 0 1 -6 6h-3"/><path d="M12 20l0 -10"/>',
    harvest: '<path d="M20 11.1c0 -4.474 -3.582 -8.1 -8 -8.1s-8 3.626 -8 8.1a.9 .9 0 0 0 .9 .9h14.2a.9 .9 0 0 0 .9 -.9"/><path d="M10 12v7a2 2 0 1 0 4 0v-7"/>',
    drop: '<path d="M7.502 19.423c2.602 2.105 6.395 2.105 8.996 0c2.602 -2.105 3.262 -5.708 1.566 -8.546l-4.89 -7.26c-.42 -.625 -1.287 -.803 -1.936 -.397a1.376 1.376 0 0 0 -.41 .397l-4.893 7.26c-1.695 2.838 -1.035 6.441 1.567 8.546"/>',
    bin: '<path d="M4 7l16 0"/><path d="M10 11l0 6"/><path d="M14 11l0 6"/><path d="M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12"/><path d="M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3"/>',
    edit: '<path d="M4 20h4l10.5 -10.5a2.828 2.828 0 1 0 -4 -4l-10.5 10.5v4"/><path d="M13.5 6.5l4 4"/>',
    copy: '<path d="M7 9.667a2.667 2.667 0 0 1 2.667 -2.667h8.666a2.667 2.667 0 0 1 2.667 2.667v8.666a2.667 2.667 0 0 1 -2.667 2.667h-8.666a2.667 2.667 0 0 1 -2.667 -2.667l0 -8.666"/><path d="M4.012 16.737a2.005 2.005 0 0 1 -1.012 -1.737v-10c0 -1.1 .9 -2 2 -2h10c.75 0 1.158 .385 1.5 1"/>',
    printer: '<path d="M17 17h2a2 2 0 0 0 2 -2v-4a2 2 0 0 0 -2 -2h-14a2 2 0 0 0 -2 2v4a2 2 0 0 0 2 2h2"/><path d="M17 9v-4a2 2 0 0 0 -2 -2h-6a2 2 0 0 0 -2 2v4"/><path d="M7 15a2 2 0 0 1 2 -2h6a2 2 0 0 1 2 2v4a2 2 0 0 1 -2 2h-6a2 2 0 0 1 -2 -2l0 -4"/>',
    flask: '<path d="M6.1 15h11.8"/><path d="M14 3v7.342a6 6 0 0 1 1.318 10.658h-6.635a6 6 0 0 1 1.317 -10.66v-7.34h4"/><path d="M9 3h6"/>',
    grain: '<path d="M12.014 21.514v-3.75"/><path d="M5.93 9.504l-.43 1.604c-.712 2.659 .866 5.391 3.524 6.105c.997 .268 1.993 .535 2.99 .801v-3.44c-.164 -2.105 -1.637 -3.879 -3.676 -4.426l-2.408 -.644"/><path d="M13.744 11.164c.454 -.454 .815 -.994 1.061 -1.587c.246 -.594 .372 -1.23 .372 -1.873c0 -.643 -.126 -1.279 -.372 -1.872c-.246 -.594 -.606 -1.133 -1.061 -1.588l-1.73 -1.73l-1.73 1.73c-.454 .454 -.815 .994 -1.06 1.588c-.246 .594 -.372 1.23 -.373 1.872c0 .643 .127 1.279 .373 1.873c.246 .594 .606 1.133 1.06 1.587"/><path d="M18.099 9.504l.43 1.604c.712 2.659 -.866 5.391 -3.525 6.105c-.997 .268 -1.994 .535 -2.99 .801v-3.44c.164 -2.105 1.637 -3.879 3.677 -4.426l2.408 -.644"/>',
    block: '<path d="M12 3l8 4.5l0 9l-8 4.5l-8 -4.5l0 -9l8 -4.5"/><path d="M12 12l8 -4.5"/><path d="M12 12l0 9"/><path d="M12 12l-8 -4.5"/>',
    fridge: '<path d="M5 5a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2l0 -14"/><path d="M5 10h14"/><path d="M9 13v3"/><path d="M9 6v1"/>',
    refresh: '<path d="M20 11a8.1 8.1 0 0 0 -15.5 -2m-.5 -4v4h4"/><path d="M4 13a8.1 8.1 0 0 0 15.5 2m.5 4v-4h-4"/>',
    plate: '<path d="M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0"/><path d="M6.5 12a5.5 5.5 0 0 1 5.5 -5.5"/><path d="M13 14.5a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0"/><path d="M9.5 16h.01"/>',
    thermo: '<path d="M10 13.5a4 4 0 1 0 4 0v-8.5a2 2 0 0 0 -4 0v8.5"/><path d="M10 9l4 0"/>',
    spore: '<path d="M20 11.1c0 -4.474 -3.582 -8.1 -8 -8.1s-8 3.626 -8 8.1a.9 .9 0 0 0 .9 .9h14.2a.9 .9 0 0 0 .9 -.9"/><path d="M8 16h.01"/><path d="M12 15.5h.01"/><path d="M16 16h.01"/><path d="M10 19.5h.01"/><path d="M14 19.5h.01"/>',
    branch: '<path d="M17 3v1c-.01 3.352 -1.68 6.023 -5.008 8.014c-3.328 1.99 3.336 -2 .008 -.014c-3.328 1.99 -5 4.662 -5.008 8.014v1"/><path d="M17 21.014v-1c-.01 -3.352 -1.68 -6.023 -5.008 -8.014c-3.328 -1.99 3.336 2 .008 .014c-3.328 -1.991 -5 -4.662 -5.008 -8.014v-1"/><path d="M8 8h8"/><path d="M8 16h8"/>',
    pin: '<path d="M15 4.5l-4 4l-4 1.5l-1.5 1.5l7 7l1.5 -1.5l1.5 -4l4 -4"/><path d="M9 15l-4.5 4.5"/><path d="M14.5 4l5.5 5.5"/>'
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
  // a substrate bag's tag: a bag not fruiting yet says In the fridge, or Ready once it waits as stock (stockDates), else its stage
  function stageWord(cat, st, sd) { return cat === 'grow' && st.fridge ? 'In the fridge' : cat === 'grow' && sd && sd.ready <= midnight(Date.now()) ? 'Ready' : cap(SUB_NAMES[cat]); }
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
    b.bags = j.batch.bags || b.bags || 0;   // the tracker's count wins (a phone's own could be too high, see overCount)
    ['kind', 'recipe', 'volume', 'weight', 'gen', 'notes', 'stored', 'mix'].forEach(function (k) { if (j.batch[k] != null && j.batch[k] !== '') b[k] = j.batch[k]; });
    b.status = 'ok'; b.seenAt = b.seenAt || Date.now();
    batches[id] = b;
    remote[id] = j.bags || {}; lookedAt[id] = Date.now();
    if (!wasOk) renumberBatch(id);   // flushes logged offline follow on from what the tracker already has
    persist();
    return true;
  }

  // ---------- bag numbers above the batch's count ----------
  // Owner 2026-12-10: "Batch had 5 bags. We entered 6th bag too. Option to update came. And on rechecking, Total count came to 6."
  // The tracker's count is the truth: a bag, plate or jar numbered above it does not exist. It is not opened for logging, and
  // the phone's own count never grows past the tracker's. One that already has entries (logged before this, or offline) still
  // opens, only to delete them, and entries for it are held instead of sent.
  function overCount(bag) { var b = batches[batchOf(bag)]; return !!b && b.status === 'ok' && b.bags > 0 && bagNo(bag) > b.bags; }
  function hasEntries(bag) {
    var r = (remote[batchOf(bag)] || {})[bag];
    return !!r && !!((r.harvests || []).length || r.fruiting || r.fridge || r.pinning || r.discard || r.contam || (r.checks || []).length || (r.log || []).length) ||
           events.some(function (e) { return e.bag === bag && !e.voided && e.type !== 'void'; });
  }
  // the numbers of a batch above its count that have entries
  function strayBags(id) {
    var out = {};
    Object.keys(remote[id] || {}).forEach(function (x) { out[x] = 1; });
    events.forEach(function (e) { if (e.batch === id && e.bag) out[e.bag] = 1; });
    return Object.keys(out).filter(function (x) { return overCount(x) && hasEntries(x); }).sort(function (a, z) { return bagNo(a) - bagNo(z); });
  }
  // how a wrong count is corrected: a substrate batch in its sheet row, a culture batch in the app
  function countFix(k) { return k ? 'change the number of ' + KINDS[k].unit + 's with Edit details on its batch page' : 'correct "Bags Inoculated" for it in the Grow Room tab'; }
  function noSuchBag(bag) {
    var id = batchOf(bag), k = kindOf(id), u = k ? KINDS[k].unit : 'bag', n = (batches[id] || {}).bags || 0;
    if (navigator.vibrate) navigator.vibrate([60, 80, 60]);
    alert(id + ' has ' + plural(n, u) + ', so there is no ' + u + ' ' + pad(bagNo(bag)) + '.\n\nCheck the number on the label. If the batch really has more ' + u + 's, ' +
          countFix(k) + ' first.');
  }
  function strayNote(bag) {
    var id = batchOf(bag), k = kindOf(id), u = k ? KINDS[k].unit : 'bag';
    return '<div class="note red">' + esc(id) + ' has ' + esc(plural((batches[id] || {}).bags || 0, u)) + ', so ' + u + ' ' + esc(pad(bagNo(bag))) + ' should not exist: ' +
      'nothing more can be logged for it. Delete its entries below (one logged on another phone: on that phone, or its row in the Entries tab). ' +
      'If the batch really has more ' + u + 's, ' + esc(countFix(k)) + '.</div>';
  }

  var looking = false;
  function openCode(text) {
    var c = parseCode(text);
    if (!c) { toast('Not a MycoQR code'); return false; }
    if (looking) return false;
    var b = batches[c.batch], known = b && b.status === 'ok';
    function stray() { return overCount(c.bag) && !hasEntries(c.bag); }
    function open() {
      var x = batches[c.batch];
      if (x.status !== 'ok') x.bags = Math.max(x.bags || 0, bagNo(c.bag));   // not checked yet: the tracker's count takes over once it answers
      x.seenAt = Date.now();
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
    if (known && !stray()) {
      open();
      if (navigator.onLine) lookup(c.batch).then(function (j) {   // refresh what other phones have logged (not while a weight is being typed)
        if (takeLookup(c.batch, j) && currentBag === c.bag && (onView('bag') || onView('unit')) && !editing('bag') && !editing('unit')) showBag(c.bag);
      }).catch(function () {});
      return true;
    }
    if (!navigator.onLine) { if (known) { noSuchBag(c.bag); return false; } offline(); return true; }
    looking = true; toast('Checking tracker…');   // a number above the count is checked again first: the count may just have been corrected
    lookup(c.batch).then(function (j) {
      looking = false;
      if (!takeLookup(c.batch, j)) {
        updateSyncUi();
        var k = kindOf(c.batch);
        alert('Batch ' + c.batch + ' is not in the tracker.\n\n' + (k ? 'Add it in the app (' + KINDS[k].name + ' > New batch) before logging its ' + KINDS[k].unit + 's.' :
              'Add it from the Labels page (Send to Print, then Add to tracker) before logging its bags.'));
        return;
      }
      if (stray()) { noSuchBag(c.bag); return; }
      open(); sync();
    }).catch(function () { looking = false; if (known) noSuchBag(c.bag); else offline(); });
    return true;
  }
  // Bulk scanner: get a scanned label's batch ready for logging, as openCode does, without opening the bag.
  // cb(true): known, looked up, or held unchecked with no internet; cb(false): the tracker does not have the batch;
  // cb(false, true): the batch has no bag with that number, and the phone has been told so.
  function prepBatch(c, cb) {
    var b = batches[c.batch];
    function keep() {
      if (overCount(c.bag)) { noSuchBag(c.bag); return cb(false, true); }
      var x = batches[c.batch];
      if (x.status !== 'ok') x.bags = Math.max(x.bags || 0, bagNo(c.bag));
      x.seenAt = Date.now(); persist(); cb(true);
    }
    function offline() {
      var x = batches[c.batch] || { species: '', inoc: '', days: 0, spawn: '', bags: 0, kind: kindOf(c.batch) };
      if (x.status !== 'ok' && x.status !== 'missing') { applyInfo(x, c.info); x.status = 'unchecked'; }
      batches[c.batch] = x; keep();
    }
    if (b && b.status === 'ok' && !(overCount(c.bag) && navigator.onLine)) return keep();   // a number above the count: ask the tracker first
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
  // pinning: the day pins showed; contam: the latest time it was found contaminated and kept; checks: looks at it since, oldest first
  function bagState(bag) {
    var r = (remote[batchOf(bag)] || {})[bag] || {}, mine = {};
    events.forEach(function (e) { mine[e.id] = 1; if (e.ref) mine[e.ref] = 1; });
    function ro(x) {
      return x && !mine[x.id] ? { id: x.id, ts: x.ts, grams: x.grams, flush: x.flush, grade: x.grade || '', reason: x.reason, note: x.note, level: x.level || '',
                                   block: Number(x.block) || 0, device: x.device || '', ro: true } : null;
    }
    var rh = (r.harvests || []).map(ro).filter(Boolean);
    return {
      remoteHarvests: rh.length,
      harvests: rh.concat(live('harvest', bag)),
      fruiting: live('fruiting', bag)[0] || ro(r.fruiting),
      pinning: live('pinning', bag)[0] || ro(r.pinning),
      discard: live('discard', bag)[0] || ro(r.discard),
      fridge: live('fridge', bag).pop() || ro(r.fridge),   // put in the fridge to wait as stock (owner 2026-12-13)
      contam: live('contam', bag).concat([ro(r.contam)].filter(Boolean)).sort(byTs).pop() || null,
      checks: (r.checks || []).map(ro).filter(Boolean).concat(live('check', bag)).sort(byTs)
    };
  }
  function byTs(a, b) { return a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0; }

  // ---------- keep and monitor, at risk (trial features keep, atRisk) ----------
  // "Contam - green mould" -> "green mould"
  function shortReason(r) { return String(r || '').replace(/^contam\w*\s*-\s*/i, '').trim() || 'contamination'; }
  // a bag found contaminated and kept: {c: that entry, looks: looks since, due: the next look (ms)}; null when it is not kept
  // (never marked, discarded since, or a look found it was not contamination after all)
  function keptOf(st) {
    var c = st.contam;
    if (!c || st.discard) return null;
    var last = midnight(c.ts), looks = [], clear = false;
    st.checks.forEach(function (x) { if (x.ts > c.ts) { if (x.reason === 'Clear') clear = true; else { looks.push(x); last = Math.max(last, midnight(x.ts)); } } });
    return clear ? null : { c: c, looks: looks, due: last + KEEP_DAYS * DAY };
  }
  // what a bag was contaminated with, if it was: a discard for contamination, or a kept contamination not cleared since ('' if neither)
  function contamReason(st) {
    if (st.discard && /^contam/i.test(st.discard.reason || '')) return st.discard.reason;
    var c = st.contam;
    if (!c || st.checks.some(function (x) { return x.ts > c.ts && x.reason === 'Clear'; })) return '';
    return c.reason;
  }
  // Bags to look at because a bag from the same spawn bag was found contaminated in the last RISK_DAYS days (owner 2026-12-05:
  // the crew checks the bags from the same spawn bag). The spawn is the id in a batch's Spawn Source (a spawn bag, or a spawn batch
  // when no bag was picked); spawn bought in or not recorded is shared by its own batch only. A bag leaves the list once it is
  // looked at (a check), found contaminated itself, or discarded. -> {bags: {bag: {bag, batch, species, src, why, at, ref}},
  // parents: [{unit, src, at}] - spawn bags still in use that the contaminated bags came from}
  function riskList() {
    var infos = alertBatches().filter(function (i) { return i.bags > 0; }), groups = {}, out = {}, parents = {};
    function key(i) { return refIn(i.spawn) || 'batch:' + i.batch; }
    infos.forEach(function (i) { (groups[key(i)] = groups[key(i)] || []).push(i); });
    infos.forEach(function (info) {
      var k = key(info);
      bagIds(info.batch, info.bags).forEach(function (bag) {
        var st = bagState(bag), why = '', at = '';
        if (st.discard && /^contam/i.test(st.discard.reason || '')) { why = st.discard.reason; at = st.discard.ts; }
        else if (st.contam) { why = st.contam.reason; at = st.contam.ts; }
        if (!at || daysAgo(at) > RISK_DAYS) return;
        groups[k].forEach(function (sib) {
          bagIds(sib.batch, sib.bags).forEach(function (b2) {
            if (b2 === bag) return;
            var s2 = bagState(b2);
            if (s2.discard || s2.contam || s2.checks.some(function (x) { return x.ts > at; })) return;
            if (!out[b2] || at > out[b2].at) out[b2] = { bag: b2, batch: sib.batch, species: sib.species || '', src: bag, why: why, at: at, ref: k.indexOf('batch:') ? k : '' };
          });
        });
        if (k.indexOf('batch:') && isUnitId(k) && kindOf(k) === 'SP' && !unitStatus(k).done && (!parents[k] || at > parents[k].at)) parents[k] = { unit: k, src: bag, at: at };
      });
    });
    return { bags: out, parents: Object.keys(parents).map(function (u) { return parents[u]; }) };
  }
  function bagTotal(bag) { return bagState(bag).harvests.reduce(function (s, e) { return s + e.grams; }, 0); }
  // Owner 2026-12-16: "While discarding, we will log weight, only for Bags which are sent to fruiting. If they are discarded before going to
  // grow room, we wont log weights." The block weighed at the end shows how much it dried out (water through the filter patch, substrate
  // burnt to CO2): start = label weight + the spawn grams in its Spawn Source ("..., 150g"); lost = start - harvests - block.
  function sentToFruiting(st) { return !!(st && (st.fruiting || st.harvests.length)); }
  function spawnGramsOf(spawn) { var m = /(\d{2,4})\s*g\b/i.exec(String(spawn || '')); return m ? +m[1] : 0; }
  function blockLoss(bag, st) {
    var blk = st && st.discard ? Number(st.discard.block) || 0 : 0;
    if (!(blk > 0)) return null;
    var id = batchOf(bag), b = batches[id] || {}, o = overviewBatch(id) || {};
    var sub = labelWeight(id, b.species || o.species), sp = spawnGramsOf(b.spawn || o.spawn), got = bagTotal(bag);
    if (!(sub > 0)) return { block: blk, lost: null };
    var lost = sub + sp - got - blk;
    return { block: blk, sub: sub, spawn: sp, got: got, lost: lost, pct: 100 * lost / (sub + sp) };
  }
  // "1500 g substrate + 150 g spawn - 250 g harvested = 1400 g if nothing was lost"
  function blockSums(L) {
    return grams1(L.sub) + ' substrate' + (L.spawn ? ' + ' + grams1(L.spawn) + ' spawn' : ' (no spawn grams in its Spawn Source)') +
           (L.got ? ' - ' + grams1(L.got) + ' harvested' : '') + ' = ' + grams1(L.sub + L.spawn - L.got) + ' if nothing was lost';
  }
  // the optional block weight typed at a discard: grams, 0 when left empty, false (with a toast) when it is not a weight
  function readBlock(sel) {
    var f = $(sel); if (!f) return 0;
    var t = String(f.value).trim(); if (!t) return 0;
    var v = parseFloat(t);
    if (!(v > 0 && v <= 20000)) { toast('Type the block weight in grams, or leave it empty'); f.focus(); return false; }
    return Math.round(v * 10) / 10;
  }
  // batch page: the blocks weighed when their bags were finished or discarded
  function blockCell(list) {
    var n = list.length, avg = list.reduce(function (s, x) { return s + x.block; }, 0) / n, wl = list.filter(function (x) { return x.lost != null; });
    var p = wl.length ? wl.reduce(function (s, x) { return s + x.pct; }, 0) / wl.length : null;
    return ['Blocks at the end', esc(grams1(avg)) + (n > 1 ? ' on average' : ''),
            plural(n, 'bag') + ' weighed' + (p != null ? ', ' + Math.round(p) + '% lost since inoculation' + (wl.length > 1 ? ' on average' : '') : ''), true];
  }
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
  var currentBag = null, prevView = 'home', prevTab = 'scan', bagFrom = 'scan', todoAt = '', bagCult = '';   // bagCult: the culture page a bag was opened from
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
              view === 'rooms' && roomsFrom === 'alerts' ? 'alerts' : /^(cult|sub$|activity$|rooms$|strains$|guide$)/.test(view) ? 'home' : view;
    document.querySelectorAll('nav button').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === tab); });
    $('nav').hidden = view === 'settings' || view === 'cultnew';   // Settings and the batch form have their own way back
    $('#setBtn').hidden = view === 'settings';
    if (view === 'scan') { renderScanUi(); startCam(); } else stopCam();
    if (view === 'home') { renderHome(); if (!rooms || Date.now() - rooms.at > 10 * 60000) loadRooms(); }
    if (view === 'rooms') { renderRooms(); if (!rooms || Date.now() - rooms.at > 5 * 60000) loadRooms(); }
    if (view === 'strains') {   // lines need every tracker read
      renderStrains();
      if (!overview || Date.now() - overview.at > 10 * 60000) loadOverview();
      CULT_KINDS.forEach(function (k) { if (!cult[k] || Date.now() - cult[k].at > 10 * 60000) loadCult(k); });
    }
    if (view === 'data') {   // stats need every tracker read: start the stale ones first, so the page shows it is refreshing
      if (!overview || Date.now() - overview.at > 10 * 60000) loadOverview();
      CULT_KINDS.forEach(function (k) { if (!cult[k] || Date.now() - cult[k].at > 10 * 60000) loadCult(k); });
      if (!costsDb || Date.now() - costsDb.at > 30 * 60000) loadCosts();
      renderData();
    }
    if (view === 'alerts') {
      refreshAlerts();
      if (!overview || Date.now() - overview.at > 10 * 60000) loadOverview();
      if (!cult.SP || Date.now() - cult.SP.at > 10 * 60000) loadCult('SP');
      if (!rooms || Date.now() - rooms.at > 10 * 60000) loadRooms();
    }
    if (view === 'sub') { renderSub(); if (!overview || Date.now() - overview.at > 5 * 60000) loadOverview(); }
    if (view === 'settings') renderSettings();
    if (view === 'guide') renderGuide();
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
    var st = bagState(bag), harvests = st.harvests, discard = st.discard, fruiting = st.fruiting, cat = bagCat(st), now0 = midnight(Date.now());
    var age = daysSince(b.inoc), total = bagTotal(bag), exp = fruitDate(b), fin = cat === 'done';
    var firstH = harvests.map(function (e) { return e.ts; }).sort()[0] || null;
    // trial features: when the next flush is due, and the bag's biological efficiency against the species average
    var spx = b.species || (overviewBatch(id) || {}).species || '';   // a batch not on the phone yet: the tracker read knows it
    var nf = on('nextFlush') && spx ? nextFlush(bag, spx, st) : null, be = on('beBag') && spx ? bagBe(bag, { species: spx }, st) : null;
    var rule = MQDefaults.rule(spx), sd = stockDates({ species: spx, inoc: b.inoc, days: b.days }, st);   // waiting as stock
    // wave 2: the day pins showed, a contamination kept and watched, a bag at risk through its spawn bag
    var pin = on('pinning') ? st.pinning : null, kept = on('keep') ? keptOf(st) : null, risk = on('atRisk') && !discard ? riskList().bags[bag] : null;
    var h = bagFrom === 'alerts' ? backBtn('data-act="today"', 'Today') : bagFrom === 'home' ? backBtn('data-act="home"', 'Home') :
            bagFrom === 'batch' ? backBtn('data-batch="' + esc(id) + '"', id) : bagFrom === 'data' ? backBtn('data-act="batches"', 'Data') :
            bagFrom === 'activity' ? backBtn('data-act="activity"', 'Activity') :
            bagFrom === 'cult' && bagCult ? backBtn('data-cbatch="' + esc(bagCult) + '"', bagCult) : backBtn('data-act="scan"', 'Scan next bag');
    var over = overCount(bag);   // numbered above the batch's count: nothing to log, only entries to delete
    h += batchNotes('Batch ' + id, b.status, 'Add it from the Labels page.') + (over ? strayNote(bag) : '');
    if (risk) h += riskCard(risk);
    var steps = [{ label: 'Inoculated', at: b.inoc, icon: 'inoc' }, { label: 'Fruiting', at: fruiting ? fruiting.ts : null, icon: 'sprout' }];
    if (on('pinning')) steps.push({ label: 'Pins', at: pin ? pin.ts : null, icon: 'sprout' });
    steps.push({ label: harvests.length > 1 ? harvests.length + ' harvests' : 'Harvest', at: firstH, icon: 'harvest' },
               { label: discard ? (fin ? 'Finished' : 'Discarded') : 'Done', at: discard ? discard.ts : null, icon: 'check', lost: !!discard && !fin });
    h += '<div class="card"><div class="idrow"><p class="bigid">' + esc(bag) + '</p>' + pill(stageWord(cat, st, sd), CAT_TONE[cat]) + '</div>' +
      '<div class="muted">' + esc((shortSpecies(b.species) || 'Species not known yet') + (b.bags ? over ? ' - not one of its ' + plural(b.bags, 'bag') : ' - bag ' + bagNo(bag) + ' of ' + b.bags : '')) + '</div>' +
      timeline(steps) +
      dl([['Total yield', esc(kg(total)), harvests.length ? harvests.length + ' flush' + (harvests.length === 1 ? '' : 'es') : 'nothing logged yet'],
          nf && nf.at ? ['Next flush', esc(fmtDate(nf.at)), relDays(nf.at) + ' - ' + (nf.gap.learned ? 'your bags: ' + nf.gap.days + ' days apart' : 'first guess, ' + nf.gap.days + ' days')] :
            nf ? ['Flushes', esc(harvests.length + ' of ' + nf.flushes), 'all in - finish the bag when it is spent'] : null,
          be ? ['BE', esc(pct(be.be)) + (be.look ? ' ' + pill(be.look[1], be.look[0]) : ''),
                be.soFar ? 'so far: ' + harvests.length + ' of ' + be.flushes + ' flushes' :
                be.avg ? shortSpecies(spx) + ' average ' + pct(be.avg.be) + ' (' + plural(be.avg.bags, 'bag') + ')' : 'rated once 3 finished bags have one'] : null,
          fruiting ? ['Sent to fruiting', esc(fmtDate(fruiting.ts)), b.inoc ? 'day ' + dayGap(b.inoc, fruiting.ts) : ''] :
          sd ? [sd.cold ? 'In the fridge' : 'Ready to fruit', esc(fmtDate(sd.cold || sd.ready)),
                !sd.cold && sd.ready > now0 ? relDays(sd.ready) : 'must go to fruiting by ' + shortDate(sd.must) + ' (' + relDays(sd.must) + ')'] :
                     ['Expected fruiting', exp ? esc(fmtDate(exp)) : '-', exp && !discard ? relDays(exp) : ''],
          pin ? ['Pins seen', esc(fmtDate(pin.ts)), fruiting && pin.ts >= fruiting.ts ? plural(dayGap(fruiting.ts, pin.ts), 'day') + ' after fruiting' :
                                                    b.inoc ? 'day ' + dayGap(b.inoc, pin.ts) + ', before fruiting' : ''] : null,
          ['Inoculated', esc(fmtDate(b.inoc)), age != null ? 'day ' + age : ''],
          ['Spawn', b.spawn ? linkIds(b.spawn) : '-']]) + '</div>';
    if (kept) h += keptCard(kept, sentToFruiting(st));

    if (discard) {
      var bl = blockLoss(bag, st);
      h += '<div class="card"><h2>' + (fin ? 'Finished ' : 'Discarded ') + esc(fmtDate(discard.ts)) + '</h2><div>' + esc(discard.reason) +
           (discard.note ? ' - ' + esc(discard.note) : '') + '</div>' +
           (bl ? dl([['Block at the end', esc(grams1(bl.block)), bl.lost == null ? 'no label weight to compare it with' :
                      (bl.lost >= 0 ? grams1(bl.lost) + ' (' + Math.round(bl.pct) + '%) lost since inoculation. ' : grams1(-bl.lost) + ' heavier than expected - check the label weight. ') + blockSums(bl), true]]) : '') +
           (discard.ro ? '<div class="hint" style="margin-top:6px">Logged in the tracker - change it in the sheet.</div>' :
                         '<button class="btn line small" data-act="void" data-id="' + esc(discard.id) + '">Undo discard</button>') + '</div>';
    } else if (!over) {
      // the usual next step is the big button; the rest fold open
      var gradeRow = on('grade') ? '<div class="gradeline"><span>Grade</span>' + chips('grade', GRADES) + '</div>' : '';
      var harvestForm = '<input class="big" type="number" id="g" inputmode="decimal" min="0" step="0.1" placeholder="grams">' + gradeRow +
                        '<button class="btn" data-act="saveHarvest">' + ic('check') + 'Save weight</button>';
      var keepOn = on('keep') && !kept;   // a bag kept already has its own buttons above
      var discardForm = '<div class="chips danger" id="reasons">' + REASONS.map(function (r) { return '<button data-reason="' + esc(r) + '">' + esc(r) + '</button>'; }).join('') + '</div>' +
        (keepOn ? '<div class="hint">For contamination: how bad is it?</div>' + chips('level', LEVELS) : '') +
        (sentToFruiting(st) ? '<input type="number" id="blockG" inputmode="decimal" min="0" step="1" placeholder="Block weight in grams (optional)" aria-label="Block weight in grams">' +
                              '<div class="hint">Weigh the block before it goes: it shows how much it dried out.</div>' : '') +
        '<input type="text" id="note" placeholder="Note (optional)">' +
        (keepOn ? '<div class="btnrow"><button class="btn ghost" data-act="saveKeep" disabled>' + ic('alert') + 'Keep and watch</button>' +
                  '<button class="btn red" data-act="saveDiscard" disabled>' + ic('bin') + 'Discard</button></div>' +
                  '<div class="hint" style="margin-top:8px">Keep and watch: the bag stays, and Today reminds you to look at it again in ' + KEEP_DAYS + ' days.</div>' :
                  '<button class="btn red" data-act="saveDiscard" disabled>' + ic('bin') + 'Discard bag</button>');
      var pinRow = on('pinning') && !pin && !harvests.length ?
        row({ button: true, attr: 'data-act="savePinning"', icon: 'sprout', tone: 'teal', title: 'Pins seen', sub: 'Tap on the day the first pins show' }) : '';
      h += '<div class="card list">' + (!fruiting && !harvests.length ?
        '<div class="prim"><button class="btn" data-act="saveFruiting">' + ic('sprout') + 'Sent to fruiting</button>' +
          '<div class="muted">Tap when the bag is opened and moved to fruiting.</div></div>' +
          (st.fridge ? '' : row({ button: true, attr: 'data-act="saveFridge"', icon: 'fridge', tone: 'teal', title: 'Into the fridge',
                                  sub: 'It can wait ' + rule.fridgeMust + ' days there: must go to fruiting by ' + shortDate(now0 + rule.fridgeMust * DAY) })) +
          actFold('harvest', 'green', 'Log harvest - flush 1', 'Weight in grams', harvestForm) :
        '<div class="prim"><h2>Log harvest - flush ' + (harvests.length + 1) + '</h2>' + harvestForm + '</div>') + pinRow +
        actFold('bin', 'red', keepOn ? 'Contamination or discard' : 'Discard this bag', keepOn ? 'Keep and watch it, or discard it' : 'Contamination, stall or finished', discardForm)
          .replace('<details class="act">', '<details class="act" id="contamFold">') + '</div>';
    }
    if (on('cloneBag') && (harvests.length || fruiting) && cat !== 'lost' && !over) h += cloneCard(bag);

    if (harvests.length) {
      h += '<div class="card list"><div class="card-h"><h2>Harvests</h2><span class="meta">' + esc(kg(total)) + '</span></div><div class="rows">' +
        harvests.map(function (e) {
          return row({ title: grams(e.grams), sub: 'Flush ' + e.flush + (e.grade ? ', grade ' + esc(e.grade) : '') + ' - ' + esc(fmtDate(e.ts)) + (on('activity') && e.device ? ' - ' + esc(e.device) : ''),
                       icon: 'harvest', tone: 'green', end: e.ro ? 'in tracker' : xBtn(e.id) });
        }).join('') + '</div></div>';
    }
    if (fruiting && !discard && !fruiting.ro) {
      h += '<button class="btn line small" data-act="void" data-id="' + esc(fruiting.id) + '">Undo sent to fruiting</button>';
    }
    if (pin && !discard && !pin.ro) h += '<button class="btn line small" data-act="void" data-id="' + esc(pin.id) + '">Undo pins seen</button>';
    if (st.fridge && !fruiting && !harvests.length && !discard && !st.fridge.ro) h += '<button class="btn line small" data-act="void" data-id="' + esc(st.fridge.id) + '">Undo into the fridge</button>';
    $('#v-bag').innerHTML = h;
    show('bag');
  }
  // trial feature keep: the bag was found contaminated and kept - what, how bad, since when, and the next look; one tap logs a look or bins it
  function keptCard(k, weigh) {
    var d = Math.round((k.due - midnight(Date.now())) / DAY), last = k.looks.length ? k.looks[k.looks.length - 1] : null;
    return '<div class="card warnbox"><div class="card-h"><h2>' + ic('alert') + 'Contaminated, kept</h2>' +
      pill(d <= 0 ? 'Look today' : 'Next look ' + shortDate(k.due), d <= 0 ? 'amber' : '') + '</div>' +
      '<div class="muted">' + esc(cap(shortReason(k.c.reason)) + (k.c.level ? ', ' + k.c.level.toLowerCase() : '') + ' - found ' + fmtDate(k.c.ts) +
        (last ? '; looked at ' + plural(k.looks.length, 'time') + ' since, last ' + shortDate(last.ts) : '') + (k.c.note ? '. ' + k.c.note : '') + '.') + '</div>' +
      (weigh ? '<input type="number" id="keptBlockG" inputmode="decimal" min="0" step="1" placeholder="Block weight in grams, if it goes (optional)" aria-label="Block weight in grams">' : '') +
      '<div class="btnrow"><button class="btn small" data-act="keepHold">' + ic('check') + 'Still holding</button>' +
      '<button class="btn small red" data-act="keepBin">' + ic('bin') + 'Spreading - discard</button></div>' +
      '<button class="btn line small" data-act="keepClear">It was not contamination</button></div>';
  }
  // trial feature atRisk: the bag shares its spawn bag with one found contaminated - look at it
  function riskCard(r) {
    return '<div class="card warnbox"><div class="card-h"><h2>' + ic('alert') + 'At risk - check this bag</h2></div>' +
      '<div class="muted">' + esc(r.src + ' was found contaminated (' + shortReason(r.why) + ') on ' + fmtDate(r.at) + '. ' +
        (r.ref ? 'Both came from ' + r.ref + '.' : 'Same batch, same spawn.')) + '</div>' +
      '<div class="btnrow"><button class="btn small" data-act="riskClean">' + ic('check') + 'Looks clean</button>' +
      '<button class="btn small red" data-act="riskContam">' + ic('alert') + 'Contaminated</button></div></div>';
  }
  // trial feature cloneBag: start a new line from a good bag (a tissue clone onto agar, or spores), and what was started from it
  function cloneCard(bag) {
    var made = [];
    ['SR', 'AG', 'LC'].forEach(function (k) { cultBatches(k).forEach(function (x) { if (mentions(x.spawn, bag)) made.push({ id: x.batch, note: 'from this bag' }); }); });
    return '<div class="card list">' + actFold('plate', 'blue', 'Clone or take spores', 'Start a new line from this bag',
        '<button class="btn" data-act="cloneAgar">' + ic('plate') + 'Clone onto agar</button>' +
        (on('spores') ? '<button class="btn ghost" data-act="cloneSpores">' + ic('spore') + 'Take spores (print, swab, syringe)</button>' :
                        '<button class="btn ghost" data-act="cloneSporeAgar">' + ic('spore') + 'Spores onto agar</button>') +
        '<div class="hint" style="margin-top:8px">Opens the new batch form with this bag as its source, so the lineage links back here.</div>') +
      (made.length ? '<div class="subh">Started from this bag</div><div class="rows">' + made.map(childItem).join('') + '</div>' : '') + '</div>';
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

  var EVENT_LOOK = { harvest: ['harvest', 'green'], fruiting: ['sprout', 'green'], fridge: ['fridge', 'teal'], pinning: ['sprout', 'teal'], contam: ['alert', 'amber'], check: ['check', 'blue'],
                     mix: ['drop', 'blue'], progress: ['step', 'blue'], used: ['drop', 'teal'], usedup: ['check', ''], discard: ['bin', 'red'] };
  function eventLook(e) { return EVENT_LOOK[e.type === 'discard' && (e.reason === 'Used up' || /^Finished/.test(e.reason || '')) ? 'usedup' : e.type] || ['step', '']; }
  // what an entry was: "Harvest 820 g (flush 1, grade A)", "LC: Half colonised", "Spawn: Used 400 g for LM-26-B03", "Mix pH 6.4"
  function entryText(e) {
    var k = kindOf(e.bag), pre = k ? KINDS[k].short + ': ' : '';
    return e.type === 'harvest' ? 'Harvest ' + grams(e.grams) + (e.flush ? ' (flush ' + e.flush + (e.grade ? ', grade ' + e.grade : '') + ')' : '') :
           e.type === 'fruiting' ? 'Sent to fruiting' : e.type === 'fridge' ? 'Into the fridge' : e.type === 'pinning' ? 'Pins seen' :
           e.type === 'contam' ? 'Contaminated, kept - ' + shortReason(e.reason) + (e.level ? ' (' + String(e.level).toLowerCase() + ')' : '') :
           e.type === 'check' ? (e.reason === 'Clean' ? 'Checked: looks clean' : e.reason === 'Holding' ? 'Checked: contamination holding' :
                                 e.reason === 'Clear' ? 'Checked: not contamination' : 'Checked') :
           e.type === 'mix' ? 'Mix pH ' + e.ph : e.type === 'progress' ? pre + e.reason :
           e.type === 'used' ? pre + usedText(e) : pre + (e.reason === 'Used up' || /^Finished/.test(e.reason || '') ? e.reason : 'Discarded - ' + e.reason) +
             (e.block > 0 ? ', block ' + grams(e.block) : '');
  }
  // ---------- the move to the new address (2026-12) ----------
  // Owner 2026-12-07: the GitHub repo goes private, so the app moves from GitHub Pages to Cloudflare Pages (free). Each address
  // keeps its own storage, so on the old address Home shows where the app went, and its button opens the new address with this
  // phone's settings (see movedIn). Entries not sent yet must go first: they would stay behind.
  var NEW_HOME = 'https://tfc-mycoqr.pages.dev/';
  var OLD_HOME = /(^|\.)github\.io$/.test(location.hostname);
  function moveLink() {
    var keep = {}, c = JSON.parse(JSON.stringify(cfg));
    delete c.device; delete c.costKey;
    keep.cfg = c;
    MOVE_KEYS.forEach(function (k) { var v = load(k, null); if (v) keep[k] = v; });
    return NEW_HOME + '#move=' + encodeURIComponent(JSON.stringify(keep));
  }
  function renderMoveNote(test) {
    var el = $('#moveNote'); if (!el) return;
    if (!OLD_HOME && !test) { el.innerHTML = ''; return; }
    var n = pending().length, k = held().length;
    el.innerHTML = '<div class="card movenote"><h2>MycoQR has moved</h2>' +
      '<p>Open the new address on this phone, add it to the home screen and use only that from now on. Then remove this old icon.</p>' +
      (cfg.device ? '<p>Give the phone the same name there: <b>' + esc(cfg.device) + '</b>' + (cfg.costKey ? ', and type the costs passcode again' : '') + '.</p>' : '') +
      (k ? '<p class="warn">' + k + ' held entries (their batch is not in the tracker) stay on this address.</p>' : '') +
      (n ? '<p class="warn">' + n + ' entries are not sent yet. Connect to the internet and wait until they are sent: they cannot move.</p>' +
           '<button class="btn" disabled>Send the entries first</button>'
         : '<a class="btn" href="' + esc(moveLink()) + '">Open the new address</a>') +
      '<div class="hint center">' + esc(NEW_HOME.replace(/^https:\/\//, '').replace(/\/$/, '')) + '</div></div>';
  }
  function renderHome() {
    renderMoveNote();
    renderCultTiles();
    renderGuideTiles();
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
    function add(bag, x, type, batch) {
      if (!x || !x.id || seen[x.id]) return;
      seen[x.id] = 1;
      out.push({ id: x.id, ts: x.ts, bag: bag, batch: batch || batchOf(bag), type: type || x.type, grams: x.grams, flush: x.flush, grade: x.grade || '',
                 reason: x.reason, note: x.note, level: x.level || '', ph: x.ph, child: x.child, ml: x.ml, block: Number(x.block) || 0, device: x.device || '', ro: true });
    }
    Object.keys(remote).forEach(function (id) {
      var bags = remote[id] || {};
      Object.keys(bags).forEach(function (bag) {
        var r = bags[bag] || {};
        if (isCulture(id)) (r.log || []).forEach(function (x) { add(bag, x); });
        else {
          (r.harvests || []).forEach(function (x) { add(bag, x, 'harvest'); });
          add(bag, r.fruiting, 'fruiting'); add(bag, r.fridge, 'fridge'); add(bag, r.pinning, 'pinning'); add(bag, r.discard, 'discard'); add(bag, r.contam, 'contam');
          (r.checks || []).forEach(function (x) { add(bag, x, 'check'); });
        }
      });
    });
    // the mix pH of a substrate batch is about the whole batch (no bag)
    (overview ? overview.batches : []).forEach(function (b) { if (b.mix) add('', b.mix, 'mix', b.batch); });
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
    return row({ title: e.bag || e.batch, sub: esc([entryText(e), by].filter(Boolean).join(' - ')), end: esc(timeOnly ? clock(e.ts) : shortDate(e.ts)),
                 icon: look[0], tone: look[1], attr: e.bag ? 'data-bag="' + esc(e.bag) + '"' : 'data-sbatch="' + esc(e.batch) + '"' });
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
  // ---------- stock: colonised bags waiting to fruit ----------
  // Owner 2026-12-13: "send to fruiting doesnt need to come immediately. We need to have stock based on demand." A bag counts as
  // colonised on its fruiting date (inoculation + days to fruiting, as on its label) without a scan ("Automatically assume
  // colonised even without scan"), then waits as stock. At room temperature it gets a heads-up at ready + 30 days and must go to
  // fruiting by ready + 45; put in the fridge, it must go 60 days after it went in, with a heads-up FRIDGE_WARN days before. The
  // days are per species in Settings > Species defaults (defaults.js: Reishi waits longer).
  var FRIDGE_WARN = 15;
  // {ready, cold (the day it went in the fridge, or 0), warn, must} (ms), or null for a bag fruiting, harvested, discarded or with no dates
  function stockDates(info, st) {
    if (st.discard || st.fruiting || st.harvests.length) return null;
    var rule = MQDefaults.rule(info.species), days = Number(info.days) || rule.days;
    if (!(days > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(info.inoc || '')) return null;
    var ready = midnight(info.inoc) + days * DAY;
    if (st.fridge) { var cold = midnight(st.fridge.ts), must = cold + rule.fridgeMust * DAY; return { ready: ready, cold: cold, warn: must - FRIDGE_WARN * DAY, must: must }; }
    return { ready: ready, cold: 0, warn: ready + rule.holdWarn * DAY, must: ready + rule.holdMust * DAY };
  }
  // the day a spawn bag must be used by: ready + its species' days, or the day it went in the fridge + its fridge days; 0 when not ready
  function spawnMust(s, rule) {
    return s.readyAt ? (s.fridgeAt ? midnight(s.fridgeAt) + rule.spawnFridge * DAY : midnight(s.readyAt) + rule.spawnMust * DAY) : 0;
  }

  // One alert per bag that is overdue for its next step and not discarded:
  //   must - waiting as stock (room temperature or the fridge) past its must-fruit day (stockDates)
  //   left - sent to fruiting (or harvested) and still there after the flush window + ALERT.flushGap
  //   rest - more than half of its batch is discarded and the species' left-over gap has passed since
  function computeAlerts() {
    var out = [], memo = {};
    alertBatches().forEach(function (info) {
      if (!(info.bags > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(info.inoc || '')) return;
      if (daysAgo(info.inoc) > ALERT.windowDays) return;
      var rule = MQDefaults.rule(info.species);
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
        } else {
          var sd = stockDates(info, s);
          if (sd) c.push({ kind: 'must', due: sd.must, why: (sd.cold ? 'In the fridge since ' + shortDate(sd.cold) : 'Ready since ' + shortDate(sd.ready)) +
                                                          ' - had to go to fruiting by ' + shortDate(sd.must) });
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
  //   spuse  - fully colonised and not used ALERT.spawnUseGap days later (not when it is in the fridge)
  //   spmust - past its must-use day (spawnMust: owner 2026-12-13, the guides' days)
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
        var must = spawnMust(s, rule);
        if (must && midnight(Date.now()) >= must) c.push({ kind: 'spmust', due: must, why: (s.fridgeAt ? 'In the fridge since ' + shortDate(s.fridgeAt) : 'Ready since ' + shortDate(s.readyAt)) +
                                                                          ' - had to be used by ' + shortDate(must) });
        else if (s.usedAt) c.push({ kind: 'spleft', due: midnight(s.usedAt) + ALERT.spawnLeftGap * DAY, why: 'Part used ' + daysAgo(s.usedAt) + ' days ago, not finished' });
        else if (s.readyAt) { if (!s.fridgeAt) c.push({ kind: 'spuse', due: midnight(s.readyAt) + ALERT.spawnUseGap * DAY, why: 'Ready ' + daysAgo(s.readyAt) + ' days ago, not used yet - use by ' + shortDate(must) }); }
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
  //   stock / coldOut       a bag waiting as stock past its heads-up day, at room temperature / in the fridge (stockDates)
  //   readySoon             a bag that becomes ready to fruit in the next 7 days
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
      if (!recent(info)) return;
      bagIds(info.batch, info.bags).forEach(function (bag) {
        if (late[bag]) return;
        var sd = stockDates(info, bagState(bag)); if (!sd) return;
        if (sd.warn <= now) add(today, sd.cold ? 'coldOut' : 'stock', bag, info, (sd.cold ? 'In the fridge since ' + shortDate(sd.cold) : 'Ready since ' + shortDate(sd.ready)) +
                               ' - must go to fruiting ' + relDays(sd.must) + ' (' + shortDate(sd.must) + ')', sd.must);
        else if (!sd.cold && sd.ready > now && sd.ready - now <= 7 * DAY) add(week, 'readySoon', bag, info, 'Ready ' + weekday(sd.ready), sd.ready);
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
    if (on('keep')) {   // trial feature: a contaminated bag kept and watched, due its next look
      alertBatches().forEach(function (info) {
        if (!(info.bags > 0)) return;
        bagIds(info.batch, info.bags).forEach(function (bag) {
          if (late[bag]) return;
          var k = keptOf(bagState(bag)); if (!k || k.due > now) return;
          add(today, 'keep', bag, info, cap(shortReason(k.c.reason)) + (k.c.level ? ', ' + k.c.level.toLowerCase() : '') + ' since ' + shortDate(k.c.ts) +
              ' - look ' + (k.due < now ? 'was due ' + relDays(k.due) : 'today'), k.due);
        });
      });
    }
    if (on('atRisk')) {   // trial feature: bags from the same spawn bag as one found contaminated
      var rl = riskList().bags;
      Object.keys(rl).forEach(function (bag) {
        var r = rl[bag]; if (late[bag]) return;
        add(today, 'risk', bag, r, 'Same spawn as ' + r.src + ' (' + shortReason(r.why) + ', ' + shortDate(r.at) + ')', midnight(r.at));
      });
    }
    if (on('rooms')) roomAlerts().forEach(function (r) { today.push({ group: 'room', room: r.room, bag: '', batch: '', species: '', why: r.why, at: r.at }); });
    cultBatches('SP').forEach(function (info) {
      if (!recent(info) || (batches[info.batch] && batches[info.batch].status === 'missing')) return;
      var days = Number(info.days) || MQDefaults.rule(info.species).spawnDays;
      var exp = midnight(info.inoc) + days * DAY, d = Math.round((exp - now) / DAY);
      unitIds(info.batch, info.bags).forEach(function (u) {
        if (late[u]) return;
        var s = unitStatus(u); if (s.done) return;
        if (s.ready) {
          var mu = spawnMust(s, MQDefaults.rule(info.species));
          return add(today, 'spUse', u, info, (s.usedAt ? 'Part used ' + shortDate(s.usedAt) : s.fridgeAt ? 'In the fridge since ' + shortDate(s.fridgeAt) :
                     s.readyAt ? 'Ready since ' + shortDate(s.readyAt) : 'Ready') + (mu ? ' - use by ' + shortDate(mu) : ''), s.readyAt ? midnight(s.readyAt) : exp);
        }
        if (d <= 0) add(today, 'spCheck', u, info, 'Due ready ' + relDays(exp) + (s.stage ? ' - now ' + s.stage.toLowerCase() : ' - nothing logged yet'), exp);
        else if (d <= 7) add(week, 'spSoon', u, info, 'Due ready ' + weekday(exp), exp);
      });
    });
    function byDate(a, b) { return a.at - b.at || (a.bag < b.bag ? -1 : 1); }
    return { behind: behind, today: today.sort(byDate), week: week.sort(byDate) };
  }
  // [what to do, why] per group
  var GROUPS = {
    must: ['Send to fruiting now', 'Past its must-fruit day'], left: ['Remove after fruiting', 'Flush window is over'],
    rest: ['Remove leftovers', 'Most of the batch is discarded'], spwait: ['Check spawn', 'Not colonised in time'],
    spuse: ['Use spawn', 'Ready ' + ALERT.spawnUseGap + '+ days, not used'], spmust: ['Use spawn now', 'Past its must-use day'], spleft: ['Finish spawn', 'Part used and left'],
    sprest: ['Finish spawn leftovers', 'Most of the batch is used'],
    stock: ['Fruit or put in the fridge', 'Waiting as stock: must fruit by the day shown'], coldOut: ['Take out of the fridge', 'Must fruit by the day shown'],
    spCheck: ['Check spawn', 'Due fully colonised'],
    spUse: ['Spawn ready to use', 'Fully colonised'],
    readySoon: ['Ready to fruit this week', 'Substrate bags colonising'], spSoon: ['Spawn due ready', 'Grain bags'],
    flush: ['Next flush due', 'Estimated from the last harvest'], flushSoon: ['Next flush this week', 'Bags that fruit again'],
    keep: ['Look at kept bags', 'Contaminated, kept and watched'], risk: ['Check at-risk bags', 'Same spawn bag as a contaminated one'],
    room: ['Room conditions', 'Outside what the bags need, or no reading']
  };
  // the three parts of the board: [key, colour, icon, title, groups in order, text when empty]
  var BOARD = [['behind', 'red', 'alert', 'Behind', ['must', 'left', 'rest', 'spwait', 'spmust', 'spuse', 'spleft', 'sprest'], 'Nothing is behind'],
               ['today', 'amber', 'sun', 'Today', ['risk', 'keep', 'room', 'coldOut', 'stock', 'flush', 'spCheck', 'spUse'], 'Nothing due today'],
               ['week', 'blue', 'cal', 'This week', ['readySoon', 'flushSoon', 'spSoon'], 'Nothing due in the next 7 days']];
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
  // Home: colonised bags waiting to fruit, per species: how many (in the fridge among them) and the first must-fruit day.
  // A tap opens Substrate for that species.
  function stockCard() {
    if (!on('stock')) return '';
    var now = midnight(Date.now()), by = {}, total = 0;
    alertBatches().forEach(function (info) {
      if (!(info.bags > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(info.inoc || '') || daysAgo(info.inoc) > ALERT.windowDays) return;
      bagIds(info.batch, info.bags).forEach(function (bag) {
        var sd = stockDates(info, bagState(bag)); if (!sd || sd.ready > now) return;
        var k = shortSpecies(info.species) || 'Species not known', x = by[k] || (by[k] = { n: 0, cold: 0, must: Infinity });
        x.n++; total++; if (sd.cold) x.cold++; x.must = Math.min(x.must, sd.must);
      });
    });
    var names = Object.keys(by).sort();
    if (!names.length) return '';
    return '<div class="card list"><div class="card-h"><h2>Stock ready to fruit</h2><span class="meta">' + plural(total, 'bag') + '</span></div><div class="rows">' + names.map(function (k) {
      var x = by[k];
      return row({ title: k, sub: esc(plural(x.n, 'bag') + (x.cold ? ', ' + x.cold + ' in the fridge' : '') + ' - first must fruit ' + relDays(x.must) + ' (' + shortDate(x.must) + ')'),
                   icon: 'sprout', tone: x.must <= now ? 'red' : x.must - now <= FRIDGE_WARN * DAY ? 'amber' : 'green', attr: 'data-act="stockSp" data-sp="' + esc(k) + '"', chev: true });
    }).join('') + '</div></div>';
  }
  function readText() { return overview ? 'Tracker read ' + agoText(overview.at) : 'Tracker not read yet - this phone only'; }
  function refreshAlerts() {
    var bd = board(), list = bd.behind, d = new Date();
    var badge = $('#alertBadge'); badge.hidden = !list.length; badge.textContent = list.length;
    $('#homeBoard').innerHTML = boardHtml(bd, readText());
    var sc = $('#stockCard'); if (sc) sc.innerHTML = stockCard();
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
            if (a.room) return row({ title: a.room + ' room', sub: esc(a.why), attr: 'data-act="rooms"', icon: 'thermo', tone: 'amber', chev: true });
            return row({ title: a.bag, sub: esc([shortSpecies(a.species), a.why].filter(Boolean).join(' - ')), attr: 'data-abag="' + esc(a.bag) + '"', chev: true });
          }).join('') + (g === 'risk' ? riskParents() : '') + '</div></div>';
      });
    });
    $('#alertList').innerHTML = html;
    $('#alertRules').innerHTML = (overviewOld ? '<div class="note red">The tracker script is an older version, so only batches on this phone are checked. Redeploy the script to cover every batch.</div>' : '') +
      (cultOld.SP ? '<div class="note red">The tracker script has no Spawn Run yet, so only spawn batches on this phone are checked. Redeploy the script.</div>' : '') +
      '<p><b>Stock</b>: a substrate bag counts as colonised and ready to fruit on its fruiting date (inoculation + days to fruiting, as on its label), with no scan, ' +
      'and then waits as stock until it is sent to fruiting. At room temperature it shows under Today from its heads-up day and must go to fruiting by its ' +
      'must-fruit day (Settings > Species defaults: 30 and 45 days after ready for most species). Put in the fridge (on its page, its batch page or with the bulk ' +
      'scanner), it must go to fruiting a set number of days after it went in (60 for most species) and shows under Today for the last ' + FRIDGE_WARN + ' of them.</p>' +
      '<p><b>Behind</b>: a substrate bag past its must-fruit day; still there ' +
      ALERT.flushGap + ' days after its flush window (14 days unless changed in Settings); or left over when most of its batch is discarded and the species gap has passed. ' +
      'A spawn bag ' + ALERT.spawnGap + ' days past its expected ready date and not fully colonised; ready for ' + ALERT.spawnUseGap + ' days and not used (not when it is in the fridge); ' +
      'past its must-use day (30 days after ready for most species, or 60 to 90 days after it went in the fridge); part used ' +
      ALERT.spawnLeftGap + ' days ago and not finished; or left over when most of its batch is used up or discarded.</p>' +
      (on('nextFlush') ? '<p><b>Next flush</b> (trial): for a species that fruits again (Settings > Species defaults, flushes per bag: Lion\'s Mane 2) the next flush is due ' +
        'the last harvest + the days between flushes: the farm\'s own median once 3 bags have had a second flush, until then the first guess in Settings (14 days). ' +
        'The bag shows under Today from that date and under This week before it, and is not counted as left on the shelf until that flush is ' + ALERT.flushGap + ' days late.</p>' : '') +
      (on('atRisk') ? '<p><b>At-risk bags</b> (trial): when a substrate bag is found contaminated (kept or discarded), the other bags made from the same spawn bag ' +
        'are listed for ' + RISK_DAYS + ' days, or until each is looked at (Looks clean on its page, or the bulk scanner). Spawn bought in is shared by its own batch only.</p>' : '') +
      (on('keep') ? '<p><b>Kept bags</b> (trial): a contaminated bag kept and watched shows here every ' + KEEP_DAYS + ' days, until it is discarded or found not to be contamination.</p>' : '') +
      (on('rooms') ? '<p><b>Rooms</b> (trial): the last reading (today or yesterday) outside what the bags in the room need (Settings > Species defaults), ' +
        'or no reading for 2 days from a room that had them.</p>' : '') +
      '<p><b>Today</b>: stock past its heads-up day, spawn bags at their expected ready date and not logged fully colonised yet, and spawn ready to use (with its use-by day).</p>' +
      '<p><b>This week</b>: substrate bags that become ready to fruit in the next 7 days, and spawn bags due fully colonised.</p>' +
      '<p>Open a bag and log what happened (sent to fruiting, a harvest, a stage, a use, finished or discarded) to clear it. Batches inoculated more than ' +
      ALERT.windowDays + ' days ago are left out. Agar and LC have no reminders.</p>';
    return list;
  }
  // Today > Check at-risk bags: the spawn bags still in use that contaminated bags came from - worth a look too
  function riskParents() {
    return riskList().parents.map(function (p) {
      return row({ title: p.unit, sub: esc('Spawn bag still in use - ' + p.src + ' came from it (' + shortDate(p.at) + ')'), attr: 'data-abag="' + esc(p.unit) + '"',
                   icon: 'grain', tone: 'amber', chev: true });
    }).join('');
  }
  function agoText(t) {
    var m = Math.round((Date.now() - t) / 60000);
    return m < 2 ? 'just now' : m < 90 ? m + ' minutes ago' : m < 2880 ? Math.round(m / 60) + ' hours ago' : Math.round(m / 1440) + ' days ago';
  }
  // what the tracker knows about each bag feeds bagState(), same as a single-batch lookup
  function applyOverview() {
    if (!overview) return;
    var fixed = false;
    overview.batches.forEach(function (b) { remote[b.batch] = overview.bags[b.batch] || {}; fixed = takeCount(b) || fixed; });
    if (fixed) persist();
  }
  // the tracker's count replaces a wrong one on this phone (until 2026-12-10, opening bag 6 of a batch of 5 made it 6 here)
  function takeCount(b) {
    var x = batches[b.batch];
    if (!x || x.status !== 'ok' || !(b.bags > 0) || x.bags === b.bags) return false;
    x.bags = b.bags; return true;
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
        if (onView('strains')) renderStrains();
        if (onView('rooms')) renderRooms();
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
  // pinTodo: fruiting bags with no pins and no harvest logged (trial feature pinning)
  function batchActs(id, s, open, pinTodo) {
    var acts = on('batchActs'), grow = s.n.grow || 0, undo = acts || on('pinning') ? lastBulk(id) : null, h = '';
    if (acts && grow) h += actFold('sprout', 'green', 'Send all to fruiting', plural(grow, 'incubating bag') + ', logged today',
      '<button class="btn" data-act="batchFruit">' + ic('sprout') + 'Sent to fruiting - ' + plural(grow, 'bag') + '</button>' +
      '<div class="hint" style="margin-top:8px">Each bag gets its own entry, as if it was scanned. Undo shows here afterwards.</div>');
    var coldTodo = acts ? bagsOf(id).filter(function (bag) { var st = bagState(bag); return bagCat(st) === 'grow' && !st.fridge; }).length : 0;
    if (coldTodo) h += actFold('fridge', 'teal', 'Put all in the fridge', plural(coldTodo, 'bag') + ' not fruiting yet, logged today',
      '<button class="btn" data-act="batchFridge">' + ic('fridge') + 'Into the fridge - ' + plural(coldTodo, 'bag') + '</button>' +
      '<div class="hint" style="margin-top:8px">They wait there as stock, and must go to fruiting ' + MQDefaults.rule((batches[id] || {}).species).fridgeMust +
      ' days after going in. Bags that stay out: scan only the ones that go in.</div>');
    if (on('pinning') && pinTodo) h += actFold('sprout', 'teal', 'Pins seen on all fruiting bags', plural(pinTodo, 'bag') + ' with no pins logged yet, logged today',
      '<button class="btn" data-act="batchPin">' + ic('sprout') + 'Pins seen - ' + plural(pinTodo, 'bag') + '</button>' +
      '<div class="hint" style="margin-top:8px">For a batch that pins together. Bags that pin later: scan them one by one. Undo shows here afterwards.</div>');
    var weighable = acts && open && on('bulkScan') ? bagsOf(id).filter(function (bag) { var st = bagState(bag); return !st.discard && sentToFruiting(st); }).length : 0;
    if (acts && open) h += actFold('bin', 'red', 'Finish or discard the rest', plural(open, 'bag') + ' not finished or discarded yet',
      chips('bdisc', REASONS, 'danger') + '<input type="text" id="batchNote" placeholder="Note (optional)">' +
      '<button class="btn red" data-act="batchDiscard" data-need="bdisc" disabled>' + ic('bin') + 'Save for ' + plural(open, 'bag') + '</button>' +
      (weighable ? '<div class="hint" style="margin-top:8px">To log each block\'s weight, scan the bags in Scan > Many in a row > Discard instead.</div>' : ''));
    if (on('mixPh')) h += mixFold(id);
    if (undo) h += row({ button: true, attr: 'data-act="bulkUndo" data-id="' + esc(undo.id) + '" data-ub="' + esc(id) + '"', icon: 'refresh',
      title: 'Undo: ' + undo.what, sub: esc(plural(undo.n, 'bag') + ', ' + agoText(undo.at)) });
    return h ? '<div class="card list">' + h + '</div>' : '';
  }
  // ---------- mix pH (trial feature mixPh) ----------
  // The pH of a substrate batch's mix, an entry about the whole batch (no bag); the latest one counts. Owner 2026-12-05: measures it
  // once per mix, "not sure how to measure pH. I think it might be unnecessary?" - so it is optional, with how to do it.
  function batchMix(id) {
    var best = null, gone = {};
    events.forEach(function (e) {
      if (e.type === 'void') gone[e.ref] = 1;
      else if (e.type === 'mix' && e.batch === id && !e.voided && (!best || e.ts > best.ts)) best = e;
      if (e.voided) gone[e.id] = 1;
    });
    [(batches[id] || {}).mix, (overviewBatch(id) || {}).mix].forEach(function (m) { if (m && m.ts && !gone[m.id] && (!best || m.ts > best.ts)) best = m; });
    return best;
  }
  function mixFold(id) {
    var m = batchMix(id);
    return actFold('drop', 'blue', m ? 'Mix pH ' + m.ph : 'Log the mix pH', m ? 'Logged ' + fmtDate(m.ts) + ' - tap to change it' : 'Optional: the pH of this batch\'s substrate mix',
      '<div class="row"><input type="number" id="mixPh" inputmode="decimal" min="3" max="10" step="0.1" placeholder="pH, e.g. 6.2" value="' + (m ? esc(m.ph) : '') + '">' +
      '<button class="btn fit" data-act="saveMixPh" style="margin:0;min-height:48px">Save</button></div>' +
      '<div class="hint" style="margin-top:8px">How: stir a spoon of the wet mix into 5 spoons of clean water (RO or distilled), wait 10 minutes, then dip a pH strip ' +
      '(range 4 to 9) or a pH pen. Hardwood with soy hull or bran and gypsum usually reads between 5.5 and 7. Worth a look when a batch goes wrong: ' +
      'a lot of bacterial contamination, or slow growth.</div>');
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
    return !e ? '' : e.type === 'fruiting' ? 'sent to fruiting' : e.type === 'fridge' ? 'into the fridge' : e.type === 'pinning' ? 'pins seen' : e.type === 'check' ? 'looks clean' :
           e.type === 'harvest' ? 'harvests' : e.type === 'progress' ? e.reason :
           e.reason === 'Used up' || /^Finished/.test(e.reason || '') ? 'finished' : 'discarded - ' + e.reason;
  }
  var batchBack = '', batchTab = 'data', currentSubBatch = null;
  // numbers above the batch's count that have entries: open one to see and delete them
  function strayCard(id, attr) {
    var list = strayBags(id), k = kindOf(id), U = k ? KINDS[k].Unit : 'Bag';
    if (!list.length) return '';
    return '<div class="card list warnbox"><div class="card-h"><h2>' + ic('alert') + 'Not in this batch</h2></div><div class="rows">' + list.map(function (x) {
      return row({ title: U + ' ' + pad(bagNo(x)), sub: esc('Has entries, but the batch has ' + plural((batches[id] || {}).bags || 0, U.toLowerCase())), icon: 'alert', tone: 'amber',
                   attr: 'data-' + attr + '="' + esc(x) + '"', chev: true });
    }).join('') + '</div></div>';
  }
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
    var s = batchSum(id), rows = '', age = daysSince(b.inoc), exp = fruitDate(b), open = 0, weighed = [];
    var w = on('beBag') ? labelWeight(id, b.species) : 0, share = dryShare();   // BE per bag (trial feature)
    var risk = on('atRisk') ? riskList().bags : {}, pinTodo = 0, mix = on('mixPh') ? batchMix(id) : null, cond = on('rooms') ? conditionsText(id) : '';
    bagsOf(id).forEach(function (bag) {
      var st = bagState(bag), c = bagCat(st), f = st.harvests.length, parts = [], tot = f ? bagTotal(bag) : 0;
      if (f) parts.push(kg(tot) + ' from ' + f + ' flush' + (f === 1 ? '' : 'es') + (w ? ', BE ' + pct(100 * tot / (w * share)) : ''));
      if (c === 'lost') parts.push(st.discard.reason);
      else if (c === 'done') parts.push('finished ' + shortDate(st.discard.ts));
      var blb = st.discard ? blockLoss(bag, st) : null;
      if (blb) { parts.push('block ' + grams1(blb.block) + (blb.lost != null ? ', ' + Math.round(blb.pct) + '% lost' : '')); weighed.push(blb); }
      else if (st.fruiting && !f) parts.push('fruiting since ' + shortDate(st.fruiting.ts));
      else if (!f) { var sdb = stockDates(b, st);   // waiting as stock: since when, and the day it must go to fruiting
        parts.push(st.fridge ? 'in the fridge since ' + shortDate(st.fridge.ts) + (sdb ? ', fruit by ' + shortDate(sdb.must) : '') :
                   sdb && sdb.ready <= midnight(Date.now()) ? 'ready since ' + shortDate(sdb.ready) + ', fruit by ' + shortDate(sdb.must) : 'incubating'); }
      if (on('pinning') && st.pinning && !f && !st.discard) parts.push('pins ' + shortDate(st.pinning.ts));
      if (on('keep') && keptOf(st)) parts.push('contaminated, kept');
      if (risk[bag]) parts.push('at risk');
      if (!st.discard && st.fruiting && !st.pinning && !f) pinTodo++;
      if (!st.discard) open++;
      rows += row({ title: 'Bag ' + pad(bagNo(bag)), sub: esc(cap(parts.join(' - '))), end: pill(stageWord(c, st, stockDates(b, st)), CAT_TONE[c]), attr: 'data-bag="' + esc(bag) + '" data-cat="' + c + '"', chev: true });
    });
    var mine = events.filter(function (e) { return e.batch === id && !e.voided && e.type !== 'void'; }).length;
    $('#v-batches').innerHTML = batchBack + batchNotes('Batch ' + id, b.status, 'Add it from the Labels page.') +
      '<div class="card"><div class="idrow"><p class="bigid">' + esc(id) + '</p>' + statusPill(b.status) + '</div>' +
      '<div class="muted">' + esc((shortSpecies(b.species) || 'Species not known yet') + ' - ' + (b.bags || 0) + ' bags') + '</div>' +
      stageBar(s.n, SUB_NAMES, true) +
      '<div class="stats"><div><b>' + esc(kg(s.grams)) + '</b><span>Yield</span></div><div><b>' + s.harvested + '</b><span>Bags harvested</span></div>' +
      '<div><b>' + (s.harvested ? esc(grams1(s.grams / s.harvested)) : '-') + '</b><span>Avg per bag</span></div></div>' +
      dl([['Inoculated', esc(fmtDate(b.inoc)), age != null ? 'day ' + age : ''], ['Expected fruiting', exp ? esc(fmtDate(exp)) : '-', exp ? relDays(exp) : ''],
          on('mixPh') ? ['Mix pH', mix ? esc(String(mix.ph)) : '-', mix ? 'logged ' + fmtDate(mix.ts) : 'not logged'] : null,
          cond ? ['Rooms', esc(cond), 'daily averages while the bags were there', true] : null,
          weighed.length ? blockCell(weighed) : null,
          lotsCell(id), costCell(id),
          ['Spawn', b.spawn ? linkIds(b.spawn) : '-', '', true]]) + '</div>' +
      batchActs(id, s, open, pinTodo) + strayCard(id, 'bag') +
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
    to.lostN += from.lostN; to.contamN += from.contamN; to.keptN = (to.keptN || 0) + (from.keptN || 0);
  }
  function yieldTally(name) {
    return { name: name, batches: 0, bags: 0, harvested: 0, grams: 0, f2: 0, flush: [0, 0, 0], grade: {}, lost: {}, lostN: 0, contamN: 0, keptN: 0, beG: 0, beDry: 0, w: {} };
  }
  function lossTally(key, ref) { return { key: key, ref: ref || '', batches: 0, bags: 0, lost: {}, lostN: 0, contamN: 0, keptN: 0, species: {}, spawn: {}, grams: 0, harvested: 0, beG: 0, beDry: 0 }; }

  // every figure on the Data page, for the period picked
  function statsData() {
    var dry = dryShare(), D = yieldTally('All');
    D.list = []; D.species = {}; D.spawn = {}; D.lc = {}; D.bestBag = null; D.bestCut = null; D.wFrom = { tracker: 0, species: 0, none: 0 }; D.timing = {};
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
          var gk = GRADES.indexOf(x.grade) >= 0 ? x.grade : '';   // harvest grade (trial feature grade); '' = not graded
          B.grade[gk] = (B.grade[gk] || 0) + gr;
          if (f === 2) second = true;
          if (gr && (!D.bestCut || gr > D.bestCut.g)) D.bestCut = { bag: bag, g: gr, flush: Number(x.flush) || 1, ts: x.ts };
        });
        if (g) { B.harvested++; B.grams += g; if (!D.bestBag || g > D.bestBag.g) D.bestBag = { bag: bag, g: g, n: st.harvests.length, species: sp }; }
        if (second) B.f2++;
        var k = st.discard ? lossOf(st.discard.reason) : '';
        if (k) { B.lost[k] = (B.lost[k] || 0) + 1; B.lostN++; if (isContam(k)) B.contamN++; }
        else if (contamReason(st)) { B.contamN++; B.keptN++; }   // found contaminated and kept (trial feature keep): counted, not lost
        // timing: inoculation -> fruiting -> pins -> first harvest (days), for the Timing card
        var T = D.timing[sp] || (D.timing[sp] = { fruit: [], pin: [], pinH: [], fruitH: [] });
        var fr = st.fruiting ? st.fruiting.ts : '', pn = st.pinning ? st.pinning.ts : '', h1 = st.harvests.map(function (x) { return x.ts; }).sort()[0] || '';
        if (fr && info.inoc) T.fruit.push(dayGap(info.inoc, fr));
        if (fr && pn && pn >= fr) T.pin.push(dayGap(fr, pn));
        if (pn && h1 && h1 >= pn) T.pinH.push(dayGap(pn, h1));
        if (fr && h1 && h1 >= fr) T.fruitH.push(dayGap(fr, h1));
      });
      if (w && B.harvested) { B.beG = B.grams; B.beDry = w * dry * B.harvested; B.be = 100 * B.beG / B.beDry; B.w[w] = 1; }
      if (B.harvested) D.wFrom[from]++;
      D.list.push(B);
      [D, D.species[sp] || (D.species[sp] = yieldTally(sp))].forEach(function (T) {
        T.batches++; T.bags += n; T.harvested += B.harvested; T.grams += B.grams; T.f2 += B.f2; T.beG += B.beG; T.beDry += B.beDry;
        for (var i = 0; i < 3; i++) T.flush[i] += B.flush[i];
        Object.keys(B.grade).forEach(function (g) { T.grade[g] = (T.grade[g] || 0) + B.grade[g]; });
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
    D.stages = ['AG', 'LC', 'SP'].map(function (k) {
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
      h += gradeRows(D, names);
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

    if (on('pinning')) h += timingCard(D, names);
    if (on('costs')) h += costsCard(D);   // trial feature: costs from the Mycology Tracker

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
    var lostC = D.contamN - (D.keptN || 0), keptLine = D.keptN ? ' ' + plural(D.keptN, 'more bag was', 'more bags were') + ' found contaminated and kept.' : '';
    if (D.lostN) h += '<div class="pad"><div class="muted">' + esc(plural(D.lostN, 'substrate bag') + ' lost: ' +
        [lostC ? lostC + ' to contamination' : '', stall ? stall + ' stalled' : '', other ? other + ' for other reasons' : ''].filter(Boolean).join(', ') + '.' + keptLine) + '</div>' +
      '<div class="tall" role="img" aria-label="' + esc('Lost bags by reason: ' + parts.map(function (l) { return l[1] + ' ' + D.lost[l[0]]; }).join(', ')) + '">' +
      parts.map(function (l) {
        var v = D.lost[l[0]], share = Math.round(100 * v / D.lostN);
        return '<i class="l-' + l[0] + '" style="flex-grow:' + v + '" title="' + esc(l[1] + ': ' + plural(v, 'bag') + ', ' + share + '%') + '"><span>' + share + '%</span></i>';
      }).join('') + '</div>' + keyHtml(parts.map(function (l) { return ['l-' + l[0], l[1], D.lost[l[0]]]; })) + '</div>';
    else h += '<div class="pad muted">' + esc(D.bags ? 'No substrate bags lost in this period.' + keptLine : 'No substrate batches in this period.') + '</div>';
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
      rateTag(rateLook(100)) + '<span>above</span><div class="hint">The rates count bags discarded for contamination' + (on('keep') ? ', and bags found contaminated and kept' : '') +
      '. Stalled and other losses are in the bar at the top; finished bags and used-up jars are not losses.</div></div></div>';

    if (on('lots')) h += lotsCard(D);   // trial feature: ingredient lots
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

  // Data > yield by grade (trial feature grade): each grade's share of the harvest, and which species it came from
  function gradeRows(D, names) {
    if (!on('grade') || !GRADES.some(function (g) { return D.grade[g]; })) return '';
    var keys = GRADES.concat(['']).filter(function (g) { return D.grade[g]; }), top = 0;
    keys.forEach(function (g) { top = Math.max(top, D.grade[g]); });
    return '<div class="subh">By grade<span>share of the harvest</span></div><div class="rows">' + keys.map(function (g) {
      var v = D.grade[g], name = g ? 'Grade ' + g : 'Not graded';
      var by = names.filter(function (n) { return D.species[n].grade[g]; }).map(function (n) { return n + ' ' + kg(D.species[n].grade[g]); });
      return mrow(esc(name), esc(kg(v) + ' - ' + Math.round(100 * v / D.grams) + '%'), barHtml([[v, 'gr', name + ': ' + kg(v)]], top, name + ': ' + kg(v)), esc(by.join(', ')));
    }).join('') + '</div>';
  }
  function median(a) {
    if (!a.length) return null;
    var s = a.slice().sort(function (x, y) { return x - y; }), m = s.length >> 1;
    return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
  }
  // Data > timing (trial feature pinning): per species, the middle value of the bags in the period - inoculation to fruiting, to the
  // first pins, to the first harvest
  function timingCard(D, names) {
    var rows = names.filter(function (n) { var T = D.timing[n]; return T && (T.fruit.length || T.fruitH.length); }).map(function (n) {
      var T = D.timing[n], f = median(T.fruit), p = median(T.pin), ph = median(T.pinH), fh = median(T.fruitH);
      var parts = [f != null ? 'fruiting on day ' + f : '', p != null ? 'pins ' + plural(p, 'day') + ' later' : '',
                   p != null && ph != null ? 'harvest ' + plural(ph, 'day') + ' after the pins' : fh != null ? 'first harvest ' + plural(fh, 'day') + ' after fruiting' : ''].filter(Boolean);
      var n2 = Math.max(T.fruit.length, T.fruitH.length);
      return mrow(esc(n), esc(f != null && fh != null ? 'day ' + (f + fh) : '-'), '', esc(cap(parts.join(', ')) + ' (' + plural(n2, 'bag') + (T.pin.length ? ', ' + T.pin.length + ' with pins logged' : '') + ')'));
    });
    if (!rows.length) return '';
    return '<div class="card list"><div class="card-h"><h2>Timing</h2><span class="meta">inoculation to first harvest</span></div>' +
      '<div class="pad muted">The middle value (median) of the bags in this period, so one slow bag does not pull it.</div><div class="rows">' + rows.join('') + '</div></div>';
  }

  // ---------- costs and ingredient lots (trial features costs, lots) ----------
  // The owner's other workbook, the Mycology Tracker, has the cost model (Unit Economics tab) and every purchase (Expenses tab).
  // The tracker script reads them for a phone that gives the passcode (Settings > Costs and lots), because the tracker's address is
  // public. Owner 2026-12-05: "Read that sheet directly", "Passcode per phone", one sack at a time (the old sack is finished first),
  // "Costs only for now" (no sale price yet).
  var costsDb = load('mq_costs', null), costsBusy = false, costsErr = '';
  // every substrate batch the tracker has, any age (GET ?grow=1): the sacks are counted from the first purchase on
  var growAll = load('mq_growall', null), growBusy = false;
  function costsOn() { return on('costs') || on('lots'); }
  function costsErrText(e) {
    return e === 'setup' ? 'The tracker script is not set up for costs yet: add MYCOLOGY_SHEET_ID and COSTS_PASSCODE in its Project Settings > Script properties.' :
           e === 'passcode' ? 'Wrong passcode - check it in Settings > Costs and lots.' :
           e === 'locked' ? 'Too many wrong passcodes: costs are locked for an hour.' :
           e === 'open' ? 'The tracker script could not open the Mycology Tracker: check MYCOLOGY_SHEET_ID, and that the Google account that owns the tracker can open that workbook.' :
           e === 'bad request' ? 'The tracker script is an older version without costs. It needs the new version.' :
           e === 'offline' ? 'Could not reach the tracker.' : e ? 'Costs not read: ' + e : '';
  }
  // POST {action: 'costs', key} -> {ok, rates: [{label, values}], purchases: [{d, item, vendor, qty, cost, extra, total}]}
  function loadCosts(loud) {
    if (!costsOn() || !cfg.costKey || costsBusy) return;
    if (!navigator.onLine) { if (loud) toast('No internet'); return; }
    costsBusy = true; loadGrowAll();
    fetch(TRACKER_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                         body: JSON.stringify({ app: 'mycoqr', action: 'costs', key: cfg.costKey }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        costsBusy = false;
        if (!j || !j.ok) {
          costsErr = (j && j.error) || 'tracker error';
          if (costsErr === 'passcode' || costsErr === 'locked') { costsDb = null; localStorage.removeItem('mq_costs'); }
        } else {
          costsErr = '';
          costsDb = { at: Date.now(), rates: j.rates || [], purchases: j.purchases || [] };
          save('mq_costs', costsDb);
        }
        if (loud) toast(costsErr ? costsErrText(costsErr) : 'Costs read from the Mycology Tracker');
        costsRedraw();
      })
      .catch(function () { costsBusy = false; costsErr = 'offline'; if (loud) toast('Could not reach the tracker'); costsRedraw(); });
  }
  function loadGrowAll() {
    if (growBusy || !navigator.onLine || (growAll && Date.now() - growAll.at < 10 * 60000)) return;
    growBusy = true;
    fetch(TRACKER_URL + '?grow=1', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        growBusy = false;
        if (j && j.ok && j.batches) { growAll = { at: Date.now(), batches: j.batches }; save('mq_growall', growAll); costsRedraw(); }
      })
      .catch(function () { growBusy = false; });
  }
  function costsRedraw() {
    if (onView('data')) renderStats();
    else if (onView('settings')) renderCostsSetting();
    else if (onView('batches') && currentSubBatch && !editing('batches')) showBatch(currentSubBatch);
  }
  // Settings > Costs and lots: the passcode on this phone, and what the last read said
  function renderCostsSetting() {
    var card = $('#costCard'); if (!card) return;
    card.hidden = !costsOn();
    if ($('#costKey') !== document.activeElement) $('#costKey').value = cfg.costKey || '';
    $('#costLine').textContent = !cfg.costKey ? 'Not set on this phone.' : costsBusy ? 'Reading…' : costsErr ? costsErrText(costsErr) :
      costsDb ? 'Read ' + agoText(costsDb.at) + ': ' + plural(costsDb.rates.length, 'figure') + ' from Unit Economics, ' + plural(costsDb.purchases.length, 'purchase') + ' from Expenses.' :
      'Not read yet - tap Check.';
  }

  // the cost model's figures, found by their label (Unit Economics tab)
  function costRow(re) { return costsDb ? costsDb.rates.filter(function (x) { return re.test(x.label); })[0] || null : null; }
  function costVal(re, i) { var r = costRow(re), v = r ? r.values[i || 0] : null; return v != null && isFinite(v) ? Number(v) : null; }
  function costRates() {
    if (!costsDb) return null;
    var ac = costVal(/autoclave cost\s*\/\s*bag/i), pw = costVal(/electricity cost\s*\/\s*bag/i);
    if (ac == null) { var ab = costVal(/autoclave batch cost/i), cp = costVal(/autoclave capacity/i); ac = ab && cp ? ab / cp : null; }
    if (pw == null) { var bill = costVal(/monthly electricity bill/i), rc = costVal(/monthly room capacity/i); pw = bill && rc ? bill / rc : null; }
    var dose = costRow(/inoculation dose/i), dm = dose ? /(\d+)\s*g\b/i.exec(dose.label) : null;
    return { bag: costVal(/filter patch bag rate/i), pellets: costVal(/pellets? rate/i), bran: costVal(/wheat bran rate/i), soy: costVal(/soy.*rate/i),
             grain: costVal(/(millet|grain).*rate/i), gypsum: costVal(/^gypsum/i), spawnOwn: costVal(/all-?in batch cost.*spawn/i, 0),
             spawnBought: costVal(/all-?in batch cost.*spawn/i, 2), autoclave: ac, power: pw, doseG: dm ? +dm[1] : 150 };
  }
  function inr(x) { return x == null || !isFinite(x) ? '-' : '₹' + Math.round(x).toLocaleString('en-IN'); }

  // what a purchase is: soy before pellets ("Soy Hull Pellets"), bran, grain, gypsum, then any pellets / sawdust
  var LOT_KINDS = [['soy', /\bsoy|soya/i], ['bran', /\bbran\b/i], ['grain', /millet|varigalu|jowar|sorghum|\brye\b/i], ['gypsum', /gypsum/i],
                   ['pellets', /pellet|bagasse|sawdust/i]];
  // one product of a kind: pellets by brand; soy hull pellets ("Soy Chilka") apart from soy hull powder
  function productOf(kind, text) {
    var t = String(text || '');
    if (kind === 'pellets') return /gfg|grow\s*fun/i.test(t) ? 'GFG pellets' : /\bmai\b/i.test(t) ? 'MAI pellets' : /rubber|\brb\b/i.test(t) ? 'Rubberwood pellets' : 'Pellets';
    if (kind === 'soy') return /chilka|pellet/i.test(t) ? 'Soy hull pellets' : 'Soy hull';
    return { bran: 'Wheat bran', grain: 'Grain', gypsum: 'Gypsum' }[kind];
  }
  // kilos of each product a substrate batch used, from its recipe ("GFG Hardwood Pellets + 15% Wheat Bran") and label weight:
  // the dry share of the weight (Settings: wet mix, 60% water), the supplement's % of that, the pellets the rest
  function batchNeeds(info) {
    var r = String(info.recipe || ''), n = Number(info.bags) || 0, w = Number(info.weight) || labelWeight(info.batch, info.species) || 0;
    if (!n || !w || !/pellet|sawdust|bagasse/i.test(r)) return [];
    var dry = w / 1000 * dryShare(), m = /(\d+(?:\.\d+)?)\s*%\s*([a-z][a-z ]*)/i.exec(r), pct = m ? Math.min(90, +m[1]) / 100 : 0;
    var out = [{ kind: 'pellets', product: productOf('pellets', r), kg: n * dry * (1 - pct) }];
    var sk = m ? (/bran/i.test(m[2]) ? 'bran' : /soy/i.test(m[2]) ? 'soy' : '') : '';
    if (sk) out.push({ kind: sk, product: productOf(sk, m[2]), kg: n * dry * pct });
    return out;
  }
  // Every pellet, bran, soy hull and grain purchase is a sack (lot). Each substrate batch, oldest first, takes its kilos from the oldest
  // sack of that product still in use, one sack at a time. A sack's size: its Qty ("25kg"), else its item text, else the price paid over
  // the model's rate (a guess). A row with no date takes the date of the row above.
  // -> {lots, q: {product: sacks oldest first}, cur: {product: index of the sack in use}, batch: {id: [{kind, product, kg, from: [{lot, kg}]}]}}
  var lotsMemo = null;
  function lotsModel() {
    if (!costsDb) return null;
    var key = [costsDb.at, growAll ? growAll.at : 0, overview ? overview.at : 0, cfg.water, cfg.beBasis, Object.keys(batches).length].join('|');
    if (lotsMemo && lotsMemo.key === key) return lotsMemo.m;
    var R = costRates() || {}, lots = [], prev = '';
    costsDb.purchases.forEach(function (p, i) {
      var d = /^\d{4}-\d{2}-\d{2}$/.test(p.d || '') ? p.d : prev;
      if (d) prev = d;
      var kind = '';
      LOT_KINDS.some(function (k) { if (k[1].test(p.item)) { kind = k[0]; return true; } return false; });
      if (!kind || !d) return;
      var m = /(\d+(?:\.\d+)?)\s*kgs?\b/i.exec(String(p.qty || '')) || /(\d+(?:\.\d+)?)\s*kgs?\b/i.exec(p.item);
      var paid = Number(p.total) || (Number(p.cost) || 0) + (Number(p.extra) || 0), rate = R[kind];
      var kg = m ? +m[1] : paid && rate ? paid / rate : null;
      lots.push({ key: 'L' + i, kind: kind, product: productOf(kind, p.item + ' ' + (p.vendor || '')), date: d, vendor: p.vendor || '', item: p.item,
                  kg: kg, guess: !m, paid: paid, perKg: kg && paid ? paid / kg : null, used: 0, batches: {} });
    });
    var q = {};
    lots.forEach(function (l) { (q[l.product] = q[l.product] || []).push(l); });
    Object.keys(q).forEach(function (k) { q[k].sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; }); });
    var all = {}, list = [];
    (growAll ? growAll.batches : []).forEach(function (b) { all[b.batch] = b; });
    alertBatches().forEach(function (b) {
      var o = all[b.batch] || {};
      all[b.batch] = { batch: b.batch, species: b.species || o.species, inoc: b.inoc || o.inoc, bags: b.bags || o.bags, spawn: b.spawn || o.spawn || '',
                       recipe: b.recipe || o.recipe || (batches[b.batch] || {}).recipe || '', weight: Number(b.weight) || Number(o.weight) || 0 };
    });
    Object.keys(all).forEach(function (id) { if (!isCulture(id) && /^\d{4}-\d{2}-\d{2}$/.test(all[id].inoc || '')) list.push(all[id]); });
    list.sort(function (a, b) { return a.inoc < b.inoc ? -1 : a.inoc > b.inoc ? 1 : a.batch < b.batch ? -1 : 1; });
    var cur = {}, out = {};
    list.forEach(function (info) {
      batchNeeds(info).forEach(function (need) {
        var Q = q[need.product], row = { kind: need.kind, product: need.product, kg: need.kg, from: [] };
        (out[info.batch] = out[info.batch] || []).push(row);
        if (!Q || !Q.length) return;
        var i = cur[need.product] || 0, left = need.kg, guard = 0;
        if (Q[i].date > info.inoc) return;   // made before the first purchase of it in the log
        while (left > 1e-9 && guard++ < 50) {
          var L = Q[i], nx = i + 1 < Q.length && Q[i + 1].date <= info.inoc ? i + 1 : -1;
          var room = L.kg != null ? L.kg - L.used : Infinity;
          if (room <= 1e-9 && nx >= 0) { i = nx; continue; }
          var take = nx >= 0 ? Math.min(left, room) : left;   // no newer sack bought by then: this one takes the rest (it was bigger than written)
          L.used += take; left -= take; L.batches[info.batch] = 1;
          row.from.push({ lot: L, kg: take });
          if (left > 1e-9 && nx >= 0) i = nx;
        }
        cur[need.product] = i;
      });
    });
    var res = { lots: lots, q: q, cur: cur, batch: out };
    lotsMemo = { key: key, m: res };
    return res;
  }
  // [part, name] of a bag's cost, in the order they are listed
  var COST_PARTS = [['bag', 'Grow bag'], ['pellets', 'Pellets'], ['supp', 'Supplement'], ['gypsum', 'Gypsum'], ['spawn', 'Spawn'], ['autoclave', 'Autoclave run'],
                    ['power', 'Electricity']];
  // A substrate batch's cost per bag, part by part (₹): bag, autoclave run, electricity and gypsum at the cost model's rates; pellets and
  // supplement at the price paid for the sacks they came from (the model's rate where no sack is known); spawn at the grams per bag in its
  // Spawn Source ("150g", else the model's dose) times the in-house or bought spawn price. null with no rates.
  function batchCost(info, lm) {
    var R = costRates(), n = Number(info.bags) || 0;
    if (!R || !n) return null;
    var p = { bag: R.bag || 0, pellets: 0, supp: 0, gypsum: /no gypsum/i.test(info.recipe || '') ? 0 : R.gypsum || 0, spawn: 0, autoclave: R.autoclave || 0, power: R.power || 0 };
    var needs = lm && lm.batch[info.batch] ? lm.batch[info.batch] : batchNeeds(info).map(function (x) { x.from = []; return x; });
    needs.forEach(function (nd) {
      var c = 0, got = 0;
      nd.from.forEach(function (u) { if (u.lot.perKg != null) { c += u.kg * u.lot.perKg; got += u.kg; } });
      c += Math.max(0, nd.kg - got) * (R[nd.kind] || 0);
      p[nd.kind === 'pellets' ? 'pellets' : 'supp'] += c / n;
    });
    var sp = String(info.spawn || ''), g = /(\d{2,4})\s*g\b/i.exec(sp);
    var own = !!refIn(sp) || /\(G\d+\)|\bG\d+\b|\bS-?\d|\bself\b|in-?house/i.test(sp), dose = g ? +g[1] : R.doseG, price = own ? R.spawnOwn : R.spawnBought;
    p.spawn = price ? dose / 1000 * price : 0;
    var per = 0;
    Object.keys(p).forEach(function (k) { per += p[k]; });
    return { perBag: per, parts: p, bags: n, total: per * n, own: own, dose: dose };
  }
  function batchInfo(id) {
    var b = alertBatches().filter(function (x) { return x.batch === id; })[0], o = overviewBatch(id) || {};
    return b ? { batch: id, species: b.species, inoc: b.inoc, bags: b.bags, spawn: b.spawn || '', recipe: b.recipe || o.recipe || (batches[id] || {}).recipe || '',
                 weight: Number(b.weight) || Number(o.weight) || Number((batches[id] || {}).weight) || 0 } : null;
  }
  // Data > Costs: per bag, per kg harvested, what lost bags cost, part by part, and by species
  function costsCard(D) {
    var head = '<div class="card list"><div class="card-h"><h2>Costs</h2><span class="meta">' + (costsDb ? 'from the Mycology Tracker' : 'trial') + '</span></div>';
    if (!cfg.costKey) return head + '<div class="pad muted">Type the costs passcode once on this phone: Settings > Costs and lots.</div></div>';
    if (!costsDb) return head + '<div class="pad muted">' + esc(costsErr ? costsErrText(costsErr) : 'Reading costs…') + '</div></div>';
    var R = costRates(), lm = lotsModel(), T = { bags: 0, total: 0, kg: 0, lostCost: 0, parts: {} }, bySp = {};
    D.list.forEach(function (B) {
      var info = batchInfo(B.id), c = info ? batchCost(info, lm) : null;
      if (!c) return;
      T.bags += B.bags; T.total += c.perBag * B.bags; T.kg += B.grams / 1000; T.lostCost += c.perBag * B.lostN;
      COST_PARTS.forEach(function (k) { T.parts[k[0]] = (T.parts[k[0]] || 0) + c.parts[k[0]] * B.bags; });
      var S = bySp[B.name] || (bySp[B.name] = { bags: 0, total: 0, kg: 0 });
      S.bags += B.bags; S.total += c.perBag * B.bags; S.kg += B.grams / 1000;
    });
    if (!T.bags) return head + '<div class="pad muted">No substrate batches in this period.</div></div>';
    var per = T.total / T.bags, top = 0;
    COST_PARTS.forEach(function (k) { top = Math.max(top, (T.parts[k[0]] || 0) / T.bags); });
    var note = { bag: 'filter patch bag, ' + inr(R.bag) + ' each', pellets: 'at the price paid per kg for the sack used', supp: 'wheat bran or soy hull, at the price paid for the sack used',
                 gypsum: inr(R.gypsum) + ' a bag, none where the recipe says no gypsum', spawn: 'grams per bag x ' + inr(R.spawnOwn) + '/kg made here or ' + inr(R.spawnBought) + '/kg bought',
                 autoclave: 'a run shared by the bags in it', power: 'the month\'s bill over the bags made in a month' };
    var h = head + '<div class="pad"><div class="stats four" style="margin-top:0"><div><b>' + inr(per) + '</b><span>Per bag</span></div>' +
      '<div><b>' + (T.kg ? inr(T.total / T.kg) : '-') + '</b><span>Per kg harvested</span></div>' +
      '<div><b>' + inr(T.lostCost) + '</b><span>Lost bags</span></div><div><b>' + inr(T.total) + '</b><span>All bags</span></div></div></div>' +
      '<div class="subh">Per bag, part by part<span>average</span></div><div class="rows">' + COST_PARTS.filter(function (k) { return T.parts[k[0]]; }).map(function (k) {
        var v = T.parts[k[0]] / T.bags;
        return mrow(esc(k[1]), '<span>' + esc(inr(v)) + '</span><span class="pc">' + Math.round(100 * v / per) + '%</span>', barHtml([[v, 'gr', k[1] + ': ' + inr(v)]], top, k[1] + ': ' + inr(v)), esc(note[k[0]]));
      }).join('') + '</div>';
    var sps = Object.keys(bySp).sort();
    if (sps.length > 1) h += '<div class="subh">By species</div><div class="rows">' + sps.map(function (s) {
      var S = bySp[s];
      return mrow(esc(s), esc(inr(S.total / S.bags) + ' a bag'), '', esc((S.kg ? inr(S.total / S.kg) + ' per kg harvested' : 'nothing harvested yet') + ', ' + plural(S.bags, 'bag')));
    }).join('') + '</div>';
    return h + '<div class="pad hint" style="padding-top:10px">' + esc('Per kg harvested = what all the bags cost over what they gave so far. Lost bags = bags lost to contamination, ' +
      'stall or other, at their cost. Rates from the Unit Economics tab and purchases from the Expenses tab, read ' + agoText(costsDb.at) + '.') + '</div></div>';
  }
  // Data > Ingredient lots: every sack, which is in use and roughly what is left, then contamination by sack for this period's batches
  function lotsCard(D) {
    var head = '<div class="card list"><div class="card-h"><h2>Ingredient lots</h2><span class="meta">one sack at a time</span></div>';
    if (!cfg.costKey) return on('costs') ? '' : head + '<div class="pad muted">Type the costs passcode once on this phone: Settings > Costs and lots.</div></div>';
    if (!costsDb) return on('costs') ? '' : head + '<div class="pad muted">' + esc(costsErr ? costsErrText(costsErr) : 'Reading purchases…') + '</div></div>';
    var lm = lotsModel();
    if (!lm || !lm.lots.length) return head + '<div class="pad muted">No pellet, bran, soy hull or grain purchases found in the Expenses tab.</div></div>';
    var h = head + '<div class="rows">';
    Object.keys(lm.q).sort().forEach(function (prod) {
      var Q = lm.q[prod], ci = lm.cur[prod], left = 0, known = true, counted = Q[0].kind !== 'grain' && Q[0].kind !== 'gypsum';   // grain goes into spawn: not counted
      Q.forEach(function (L, i) { if (ci == null || i >= ci) { if (L.kg == null) known = false; else left += Math.max(0, L.kg - L.used); } });
      Q.slice().reverse().slice(0, 4).forEach(function (L) {
        var i = Q.indexOf(L), st = ci == null ? ['Not opened', 'blue'] : i < ci || (L.kg != null && L.used >= L.kg - 1e-9 && i < Q.length - 1) ? ['Used up', ''] :
                                   i === ci ? ['In use', 'green'] : ['Not opened', 'blue'];
        var nb = Object.keys(L.batches).length;
        h += row({ title: prod + ' - bought ' + fmtDate(L.date), sub: esc([L.vendor, L.kg != null ? fmt1(L.kg) + ' kg' + (L.guess ? ' (from the price)' : '') : 'size not known',
                   L.perKg ? inr(L.perKg) + '/kg with shipping' : '', counted ? (nb ? 'in ' + plural(nb, 'batch', 'batches') : 'no batch yet') : ''].filter(Boolean).join(', ')),
                   end: counted ? pill(st[0], st[1]) : '' });
      });
      h += noneRow(counted ? prod + ': about ' + fmt1(left) + ' kg left' + (known ? '' : ' (plus sacks of unknown size)') + ' - worked out from the batches made since' :
                             prod + ': what goes into spawn is not counted yet, so no kilos left are worked out');
    });
    h += '</div>';
    var inP = {};
    D.list.forEach(function (B) { inP[B.id] = B; });
    var rr = lm.lots.filter(function (L) { return Object.keys(L.batches).some(function (id) { return inP[id]; }); }).map(function (L) {
      var T = lossTally(L.key), ids = Object.keys(L.batches).filter(function (id) { return inP[id]; });
      ids.forEach(function (id) { var B = inP[id]; T.bags += B.bags; T.batches++; addLoss(T, B); });
      return { name: esc(L.product + ', ' + shortDate(L.date)), n: T.bags, t: T, unit: 'bag', sub: plural(ids.length, 'batch', 'batches') + (L.vendor ? ' - ' + L.vendor : '') };
    });
    h += rateRows('Contamination by sack', rr);
    return h + '<div class="pad hint" style="padding-top:10px">' + esc('Each purchase of pellets, bran, soy hull or grain in the Expenses tab is a sack. Every batch, oldest first, ' +
      'takes its kilos (label weight x the dry share x the recipe\'s %) from the oldest sack of that product still in use. Kilos left are an estimate: compare with the Inventory tab.') +
      '</div></div>';
  }
  // batch page details: the sacks its pellets and supplement came from, and what it cost
  function lotsCell(id) {
    if (!on('lots') || !costsDb) return null;
    var lm = lotsModel(), rows = lm && lm.batch[id];
    if (!rows || !rows.length) return null;
    return ['Ingredient lots', esc(rows.map(function (r) {
      return r.product + ': ' + (r.from.length ? r.from.map(function (u) { return 'bought ' + shortDate(u.lot.date) + (u.lot.vendor ? ' (' + u.lot.vendor + ')' : ''); }).join(' + ') :
                                                'bought before the purchase log starts');
    }).join('; ')), 'one sack at a time, oldest first', true];
  }
  function costCell(id) {
    if (!on('costs') || !costsDb) return null;
    var info = batchInfo(id), c = info ? batchCost(info, lotsModel()) : null;
    if (!c) return null;
    var kgH = batchSum(id).grams / 1000;
    return ['Cost', esc(inr(c.perBag) + ' a bag'), inr(c.total) + ' for ' + plural(c.bags, 'bag') + (kgH ? ', ' + inr(c.total / kgH) + ' per kg harvested so far' : '') +
            ' (spawn ' + c.dose + ' g a bag, ' + (c.own ? 'made here' : 'bought') + ')', true];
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
        '<label>Stock: heads-up, days after ready<input type="number" min="1" data-k="holdWarn" value="' + (sp.holdWarn || 30) + '"></label>' +
        '<label>Stock: must fruit, days after ready<input type="number" min="1" data-k="holdMust" value="' + (sp.holdMust || 45) + '"></label>' +
        '<label>In the fridge: must fruit after (days)<input type="number" min="1" data-k="fridgeMust" value="' + (sp.fridgeMust || 60) + '"></label>' +
        '<label>Spawn: must use, days after ready<input type="number" min="1" data-k="spawnMust" value="' + (sp.spawnMust || 30) + '"></label>' +
        '<label>Spawn in the fridge: must use after (days)<input type="number" min="1" data-k="spawnFridge" value="' + (sp.spawnFridge || 60) + '"></label>' +
        '<label>Pellets<select data-k="pellets">' + opts(MQDefaults.PELLETS, sp.pellets) + '</select></label>' +
        '<label>Nutrition<select data-k="nutrition">' + opts(MQDefaults.NUTRITION, sp.nutrition, ['Wheat Bran', 'Soy Hull', 'None']) + '</select></label>' +
        '<label>2% gypsum<select data-k="gypsum">' + opts(['yes', 'no'], sp.gypsum, ['Yes', 'No']) + '</select></label>' +
        (on('rooms') ? '<label>Incubation room, lowest C<input type="number" min="0" data-k="incMin" value="' + esc(sp.incMin || '') + '"></label>' +
                       '<label>Incubation room, highest C<input type="number" min="0" data-k="incMax" value="' + esc(sp.incMax || '') + '"></label>' +
                       '<label>Fruiting room, lowest C<input type="number" min="0" data-k="fruitMin" value="' + esc(sp.fruitMin || '') + '"></label>' +
                       '<label>Fruiting room, highest C<input type="number" min="0" data-k="fruitMax" value="' + esc(sp.fruitMax || '') + '"></label>' +
                       '<label>Fruiting humidity, lowest %<input type="number" min="0" max="100" data-k="rhMin" value="' + esc(sp.rhMin || '') + '"></label>' +
                       '<label>Fruiting humidity, highest %<input type="number" min="0" max="100" data-k="rhMax" value="' + esc(sp.rhMax || '') + '"></label>' : '') +
        '</div>';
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
        sp[k] = /^(days|weight|flush|leftGap|spawnDays|flushes|flushGap|holdWarn|holdMust|fridgeMust|spawnMust|spawnFridge|incMin|incMax|fruitMin|fruitMax|rhMin|rhMax)$/.test(k) ? Math.max(0, Math.round(Number(f.value) || 0)) : f.value;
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
    renderCostsSetting();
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
  // spore library (trial feature spores): a lot of prints, swabs or syringes taken on one day from one bag (or bought); each item is a unit
  var SR_STAGES = ['Taken', 'Dried', 'Stored', 'In fridge'];
  var SR_DISCARD = ['Used up', 'Contaminated', 'Too old', 'Other'];
  var SR_TYPES = ['Spore print', 'Spore swab', 'Spore syringe'];
  var KINDS = {
    AG: { name: 'Agar', short: 'Agar', word: 'agar', unit: 'plate', Unit: 'Plate', letter: 'A', started: 'Started', query: 'agar', store: 'mq_agar',
          tab: 'Agar', stages: AG_STAGES, discard: AG_DISCARD, ready: ['Fully colonised', 'Clean'], days: AG_READY_DAYS },
    LC: { name: 'Liquid culture', short: 'LC', word: 'LC', unit: 'jar', Unit: 'Jar', letter: 'L', started: 'Started', query: 'lc', store: 'mq_lc',
          tab: 'LC', stages: LC_STAGES, discard: LC_DISCARD, ready: ['Fully colonised', 'Tested clean'], days: LC_READY_DAYS },
    SP: { name: 'Spawn run', short: 'Spawn', word: 'spawn', unit: 'bag', Unit: 'Bag', letter: 'S', started: 'Inoculated', query: 'spawn', store: 'mq_spawn',
          tab: 'Spawn Run', stages: SP_STAGES, discard: SP_DISCARD, ready: ['Fully colonised'] },
    SR: { name: 'Spores', short: 'Spores', word: 'spore', unit: 'item', Unit: 'Item', letter: 'R', started: 'Taken', query: 'spores', store: 'mq_spores',
          tab: 'Spores', stages: SR_STAGES, discard: SR_DISCARD, ready: ['Dried', 'Stored', 'In fridge'] }
  };
  var CULT_KINDS = ['SR', 'AG', 'LC', 'SP'];   // in the order a culture goes through them (spores first)
  // what the tracker last said, per kind: {at, batches: [...], bags: {batch: {unit: {log: [...]}}}}
  var cult = { AG: load('mq_agar', null), LC: load('mq_lc', null), SP: load('mq_spawn', null), SR: load('mq_spores', null) }, cultBusy = {}, cultOld = {};
  var curKind = 'LC', currentCultBatch = null, unitFrom = 'list', cultBack = '';   // cultBack 'data': the batch was opened from Data   // unitFrom: scan / alerts / home / list (its batch)

  function applyCult(k) {
    if (!cult[k]) return;
    var fixed = false;
    cult[k].batches.forEach(function (b) { remote[b.batch] = cult[k].bags[b.batch] || {}; fixed = takeCount(b) || fixed; });
    if (fixed) persist();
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
    else if (onView('strains')) renderStrains();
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
                    recipe: t.recipe || '', volume: t.volume || 0, weight: t.weight || 0, gen: t.gen || '', stored: t.stored || '', status: 'ok' };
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
      if (e.type === 'progress') { s.stage = e.reason; if (!s.readyAt && (K.ready.indexOf(e.reason) >= 0 || e.reason === 'In fridge')) s.readyAt = e.ts; if (e.reason === 'In fridge') s.fridgeAt = e.ts; }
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
  var REF_RE = /(^|[^A-Z0-9])((?:AG|LC|SP|SR)-[A-Z0-9]+(?:-[A-Z0-9]+)*)/i;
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
  // text with culture ids and substrate bag ids (LM-26-B01-03) made tappable: where a clone or a spore lot was taken from
  var SUB_BAG_RE = /(^|[^A-Z0-9])([A-Z]{2}-\d{2}-B\d{2,3}-\d{1,3})(?![A-Z0-9-])/i;
  function linkAll(text) {
    var s = String(text || ''), out = '', re = new RegExp(SUB_BAG_RE.source, 'gi'), last = 0, m;
    while ((m = re.exec(s))) {
      var at = m.index + m[1].length;
      out += linkIds(s.slice(last, at)) + '<a class="lnk" data-bag="' + esc(m[2].toUpperCase()) + '">' + esc(m[2]) + '</a>';
      last = at + m[2].length;
    }
    return out + linkIds(s.slice(last));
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
      h += a.ref ? refItem(a.ref) : row({ html: linkAll(a.text), sub: SUB_BAG_RE.test(a.text) ? 'from a substrate bag' : 'not a tracked plate, jar or bag', end: '<span class="tag">Source</span>' });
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
    var L = lineOf(id), S = L.sub, NAMES = { SR: ['Spores', 'item', 'spore'], AG: ['Agar', 'plate', 'plate'], LC: ['LC', 'jar', 'flask'], SP: ['Spawn', 'bag', 'grain'] };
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

  // ---------- room readings (trial feature rooms) ----------
  // One reading per room per day: the day's average (owner 2026-12-05: "temp data will be given by esp/arduino. For now, only
  // Fruiting room has ESP. Incubation room will have later. ESP will send Day Average. App will decide on logic and rest.").
  // Rooms picked: Lab, Incubation, Fruiting. A room with no sensor gets its readings typed in on this page.
  var ROOMS = ['Fruiting', 'Incubation', 'Lab'];
  // what a room wants with no bags in it (the Lab: clean work, cool and dry); with bags, the ranges of their species (Settings)
  var ROOM_BASE = { Fruiting: { t: [15, 28], rh: [80, 95] }, Incubation: { t: [20, 28], rh: null }, Lab: { t: [18, 27], rh: [30, 65] } };
  var rooms = load('mq_rooms', null), roomsBusy = false, roomsOld = false, roomsFrom = 'home', roomSaving = false;
  // "fruiting room", "FRUITING" -> "Fruiting"; any other name is kept as sent
  function roomName(n) {
    var k = String(n || '').trim().toLowerCase().replace(/\s*room$/, '');
    return /^fruit/.test(k) ? 'Fruiting' : /^incub/.test(k) ? 'Incubation' : /^lab/.test(k) ? 'Lab' : String(n || '').trim();
  }
  function roomNames() {
    var out = ROOMS.slice();
    (rooms ? rooms.readings : []).forEach(function (x) { var n = roomName(x.room); if (n && out.indexOf(n) < 0) out.push(n); });
    return out;
  }
  // a room's readings, oldest first, one per day
  function readingsOf(room) {
    var by = {};
    (rooms ? rooms.readings : []).forEach(function (x) { if (roomName(x.room) === room) by[x.date] = x; });
    return Object.keys(by).sort().map(function (d) { return by[d]; });
  }
  // GET ?rooms=1 -> {ok, readings: [{date, room, temp, rh, co2, tmin, tmax, source}]}
  function loadRooms(loud) {
    if (!on('rooms') || roomsBusy) return;
    if (!navigator.onLine) { if (loud) toast('No internet - showing the last tracker read'); return; }
    roomsBusy = true;
    fetch(TRACKER_URL + '?rooms=1&days=120', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        roomsBusy = false;
        if (!j || !j.ok || !j.readings) { roomsOld = true; if (onView('rooms')) renderRooms(); if (loud) toast('Tracker script needs updating for room readings'); return; }
        roomsOld = false;
        rooms = { at: Date.now(), readings: j.readings };
        save('mq_rooms', rooms);
        if (onView('rooms')) renderRooms();
        if (onView('home')) renderCultTiles();
        refreshAlerts();
        if (loud) toast('Tracker read');
      })
      .catch(function () { roomsBusy = false; if (loud) toast('Could not reach the tracker'); });
  }
  // the bags in a room now, by species: fruiting substrate bags in Fruiting; incubating substrate and colonising spawn in Incubation
  function roomContents(room) {
    var n = {};
    function add(sp) { sp = shortSpecies(sp) || 'Species not known'; n[sp] = (n[sp] || 0) + 1; }
    if (room === 'Fruiting' || room === 'Incubation') {
      alertBatches().forEach(function (info) {
        if (!(info.bags > 0)) return;
        bagIds(info.batch, info.bags).forEach(function (bag) { if (bagCat(bagState(bag)) === (room === 'Fruiting' ? 'fruit' : 'grow')) add(info.species); });
      });
    }
    if (room === 'Incubation') cultBatches('SP').forEach(function (b) { unitIds(b.batch, b.bags).forEach(function (u) { var s = unitStatus(u); if (!s.done && !s.ready) add(b.species); }); });
    return n;
  }
  // what a room should read: the overlap of the ranges its species want (Settings > Species defaults), else its own range.
  // {t: [low, high] or null, rh: [low, high] or null, by: what is in it, clash: the ranges when no overlap suits them all}
  function roomTarget(room) {
    var n = roomContents(room), base = ROOM_BASE[room] || { t: null, rh: null };
    var names = Object.keys(n).filter(function (s) { return s !== 'Species not known'; }).sort(function (a, b) { return n[b] - n[a]; });
    if (!names.length || (room !== 'Fruiting' && room !== 'Incubation')) {
      return { t: base.t, rh: base.rh, by: room === 'Lab' ? 'a clean lab, cool and dry' : base.t ? 'no bags in it now' : 'no range for this room', clash: '' };
    }
    var fr = room === 'Fruiting', t = null, rh = null, clash = '';
    names.forEach(function (sp) {
      var r = MQDefaults.rule(sp), tt = fr ? r.fruit : r.inc;
      t = t ? [Math.max(t[0], tt[0]), Math.min(t[1], tt[1])] : tt.slice();
      if (fr) rh = rh ? [Math.max(rh[0], r.rh[0]), Math.min(rh[1], r.rh[1])] : r.rh.slice();
    });
    if (t[0] > t[1] || (rh && rh[0] > rh[1])) {   // no range suits them all: go by the species with the most bags, and say so
      var top = MQDefaults.rule(names[0]);
      clash = names.map(function (sp) { var r = MQDefaults.rule(sp), tt = fr ? r.fruit : r.inc; return sp + ' ' + tt[0] + '-' + tt[1] + ' C'; }).join(', ');
      t = (fr ? top.fruit : top.inc).slice(); rh = fr ? top.rh.slice() : null;
    }
    return { t: t, rh: rh, by: names.map(function (sp) { return sp + ' (' + plural(n[sp], 'bag') + ')'; }).join(', '), clash: clash };
  }
  function fmt1(v) { return v == null || !isFinite(v) ? '-' : String(Math.round(v * 10) / 10); }
  function rangeText(tg) { return [tg.t ? tg.t[0] + '-' + tg.t[1] + ' °C' : '', tg.rh ? tg.rh[0] + '-' + tg.rh[1] + '% humidity' : ''].filter(Boolean).join(', '); }
  // a value against a range: [tone, icon, word] (always shown with the icon and the word)
  function rateVal(v, r, low, high) {
    if (v == null || !r) return null;
    return v < r[0] ? ['amber', 'alert', low] : v > r[1] ? ['amber', 'alert', high] : ['green', 'check', 'In range'];
  }
  // Today: a room whose last reading (today or yesterday) is outside its range, or that has sent nothing for 2 days (up to 14)
  function roomAlerts() {
    var out = [];
    roomNames().forEach(function (room) {
      var list = readingsOf(room); if (!list.length) return;
      var last = list[list.length - 1], age = daysAgo(last.date);
      if (age >= 2) { if (age <= 14) out.push({ room: room, why: 'No reading since ' + shortDate(last.date) + (last.source ? ' (' + last.source + ')' : ''), at: midnight(last.date) }); return; }
      var tg = roomTarget(room), bad = [], rt = rateVal(last.temp, tg.t, 'too cold', 'too warm'), rh = rateVal(last.rh, tg.rh, 'too dry', 'too damp');
      if (rt && rt[0] !== 'green') bad.push(fmt1(last.temp) + ' °C, ' + rt[2]);
      if (rh && rh[0] !== 'green') bad.push(fmt1(last.rh) + '% humidity, ' + rh[2]);
      if (bad.length) out.push({ room: room, why: cap(bad.join('; ')) + ' ' + (age ? 'yesterday' : 'today') + ' - wants ' + rangeText(tg), at: midnight(last.date) });
    });
    return out;
  }
  // a substrate batch's rooms: the daily averages while its bags were incubating, then fruiting
  function conditionsText(id) {
    var b = batches[id] || {}, ids = bagsOf(id), today = midnight(Date.now()), fr0 = null, end = null, open = false;
    if (!b.inoc || !ids.length || !rooms || !rooms.readings.length) return '';
    ids.forEach(function (bag) {
      var st = bagState(bag), f = st.fruiting ? st.fruiting.ts : st.harvests.map(function (x) { return x.ts; }).sort()[0];
      if (f) fr0 = fr0 == null ? midnight(f) : Math.min(fr0, midnight(f));
      if (st.discard) end = Math.max(end || 0, midnight(st.discard.ts)); else open = true;
    });
    function avg(room, a, z) {
      var xs = readingsOf(room).filter(function (x) { var d = midnight(x.date); return d >= a && d <= z; });
      if (!xs.length) return '';
      var t = xs.filter(function (x) { return x.temp != null; }), h = xs.filter(function (x) { return x.rh != null; });
      return room + ' ' + [t.length ? fmt1(t.reduce(function (s, x) { return s + x.temp; }, 0) / t.length) + ' °C' : '',
                           h.length ? Math.round(h.reduce(function (s, x) { return s + x.rh; }, 0) / h.length) + '%' : ''].filter(Boolean).join(', ') +
        ' (' + plural(xs.length, 'day') + ' read)';
    }
    return [avg('Incubation', midnight(b.inoc), fr0 != null ? fr0 - DAY : today), fr0 != null ? avg('Fruiting', fr0, open || end == null ? today : end) : ''].filter(Boolean).join(' - ');
  }
  function renderRooms() {
    var h = (roomsFrom === 'alerts' ? backBtn('data-act="today"', 'Today') : backBtn('data-act="home"', 'Home')) +
      pageHead('Rooms', esc('Each day\'s average, checked against what the bags in the room need'),
        '<button class="iconbtn" data-act="roomsRefresh" title="Check the tracker again" aria-label="Check the tracker again">' + ic('refresh') + '</button>');
    if (roomsOld) h += '<div class="note red">The tracker script is an older version without room readings. It needs the new version.</div>';
    roomNames().forEach(function (room, i) { h += roomCard(room, i); });
    h += espHelp() + '<div class="hint center" style="margin-top:8px">' + esc(rooms ? 'Tracker read ' + agoText(rooms.at) + '. The last 120 days.' : 'Tracker not read yet.') + '</div>';
    $('#v-rooms').innerHTML = h;
  }
  function roomCard(room, i) {
    var list = readingsOf(room), last = list[list.length - 1], tg = roomTarget(room), recent = list.filter(function (x) { return daysAgo(x.date) < 30; });
    var h = '<div class="card list"><div class="card-h"><h2>' + esc(room) + ' room</h2><span class="meta">' + esc(last ? last.source || 'typed in' : 'no readings yet') + '</span></div>';
    if (last) {
      var rt = rateVal(last.temp, tg.t, 'Too cold', 'Too warm'), rh = rateVal(last.rh, tg.rh, 'Too dry', 'Too damp'), age = daysAgo(last.date);
      h += '<div class="pad"><div class="roomnow">' +
        (last.temp != null ? '<div><span class="k">Temperature</span><b>' + fmt1(last.temp) + ' °C</b>' + (rt ? rateTag(rt) : '') +
          (last.tmin != null && last.tmax != null ? '<small>' + fmt1(last.tmin) + ' to ' + fmt1(last.tmax) + ' °C in the day</small>' : '') + '</div>' : '') +
        (last.rh != null ? '<div><span class="k">Humidity</span><b>' + fmt1(last.rh) + '%</b>' + (rh ? rateTag(rh) : '') + '</div>' : '') +
        (last.co2 != null ? '<div><span class="k">CO2</span><b>' + Math.round(last.co2) + ' ppm</b></div>' : '') + '</div>' +
        '<div class="hint">' + esc((age === 0 ? 'Today' : age === 1 ? 'Yesterday' : fmtDate(last.date)) + '\'s average' + (age >= 2 ? ' - nothing since' : '') + '.') + '</div></div>';
    }
    h += '<div class="pad muted">' + esc('Wants ' + (rangeText(tg) || 'no range set') + ': ' + tg.by + '.') +
      (tg.clash ? '<div class="hint" style="margin-top:4px">' + esc('No range suits every species in it (' + tg.clash + '); going by the one with the most bags.') + '</div>' : '') + '</div>';
    if (recent.length > 1) h += '<div class="pad">' + lineChart(recent, 'temp', '°C', tg.t, 'Temperature, last 30 days') + lineChart(recent, 'rh', '%', tg.rh, 'Humidity, last 30 days') + '</div>';
    h += actFold('thermo', 'blue', 'Type in a reading', last && /esp|sensor/i.test(last.source || '') ? 'For a day the sensor missed' : 'The day\'s average, from a meter',
      '<div class="grid2"><label>Day<input type="date" id="rd' + i + '" value="' + localIso(new Date()) + '"></label>' +
      '<label>Temperature °C<input type="number" id="rt' + i + '" inputmode="decimal" step="0.1"></label>' +
      '<label>Humidity %<input type="number" id="rh' + i + '" inputmode="decimal" step="1" min="0" max="100"></label>' +
      '<label>CO2 ppm (optional)<input type="number" id="rc' + i + '" inputmode="numeric" step="10" min="0"></label></div>' +
      '<button class="btn" data-act="roomAdd" data-ri="' + i + '">' + ic('check') + 'Save reading</button>');
    if (list.length) {
      h += '<details class="tview inner"><summary>' + ic('right') + 'Every day as a table</summary><div class="tscroll"><table class="nums"><thead><tr><th>Day</th><th>°C</th><th>Low</th>' +
        '<th>High</th><th>Humidity</th><th>CO2</th><th>From</th></tr></thead><tbody>' + list.slice().reverse().slice(0, 60).map(function (x) {
          return '<tr><td>' + esc(fmtDate(x.date)) + '</td><td>' + fmt1(x.temp) + '</td><td>' + fmt1(x.tmin) + '</td><td>' + fmt1(x.tmax) + '</td><td>' +
            (x.rh != null ? fmt1(x.rh) + '%' : '-') + '</td><td>' + (x.co2 != null ? Math.round(x.co2) : '-') + '</td><td>' + esc(x.source || '') + '</td></tr>';
        }).join('') + '</tbody></table></div></details>';
    }
    return h + '</div>';
  }
  // what the ESP sends: the same address as the app, once a day
  function espHelp() {
    var ex = '{"app":"mycoqr","action":"reading","room":"Fruiting","date":"' + localIso(new Date(Date.now() - DAY)) + '","temp":21.4,"rh":88,"source":"esp-fruiting"}';
    return '<details class="card"><summary>' + ic('right') + 'For the ESP: how a sensor sends its day average</summary><div class="muted">' +
      '<p>Once a day, the sensor sends a POST to the tracker address with this JSON body:</p><pre class="code">' + esc(ex) + '</pre>' +
      '<p><b>room</b>: Fruiting, Incubation or Lab. <b>date</b>: the day the average is for (yyyy-mm-dd); without it, the day it arrives. ' +
      '<b>temp</b> in °C and <b>rh</b> in %; also <b>co2</b> (ppm), <b>tmin</b> and <b>tmax</b> (the day\'s low and high) if the sensor has them; ' +
      '<b>source</b>: a name for the sensor. Sending the same room and day again updates that day. The reply is {"ok":true,...} behind a redirect the ESP does not need to follow.</p>' +
      '<p>Tracker address:</p><pre class="code">' + esc(TRACKER_URL) + '</pre></div></details>';
  }
  // a reading typed in on this phone, straight to the tracker (needs internet and the phone's name)
  function addRoomReading(i) {
    var room = roomNames()[i]; if (!room || roomSaving) return;
    var d = $('#rd' + i).value, tv = $('#rt' + i).value.trim(), hv = $('#rh' + i).value.trim(), cv = $('#rc' + i).value.trim();
    var x = { temp: tv === '' ? null : Number(tv), rh: hv === '' ? null : Number(hv), co2: cv === '' ? null : Number(cv) };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return toast('Pick the day');
    if (x.temp == null && x.rh == null && x.co2 == null) return toast('Type the temperature or the humidity');
    if ((x.temp != null && !(x.temp > -30 && x.temp < 70)) || (x.rh != null && !(x.rh >= 0 && x.rh <= 100)) || (x.co2 != null && !(x.co2 >= 0))) return toast('Check the numbers');
    if (!cfg.device) return toast('Enter a phone name first (Settings)');
    if (!navigator.onLine) return toast('Needs internet to save to the tracker');
    roomSaving = true; toast('Saving…');
    fetch(TRACKER_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                         body: JSON.stringify({ app: 'mycoqr', action: 'reading', room: room, date: d, temp: x.temp, rh: x.rh, co2: x.co2, source: cfg.device }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        roomSaving = false;
        if (!j || !j.ok) { toast(j && j.error === 'bad request' ? 'Tracker script needs updating - not saved' : 'Not saved: ' + ((j && j.error) || 'tracker error')); return; }
        rooms = rooms || { at: Date.now(), readings: [] };
        var had = rooms.readings.filter(function (y) { return y.date === d && roomName(y.room) === room; })[0] || {};
        rooms.readings = rooms.readings.filter(function (y) { return !(y.date === d && roomName(y.room) === room); });
        rooms.readings.push({ date: d, room: room, temp: x.temp != null ? x.temp : had.temp, rh: x.rh != null ? x.rh : had.rh, co2: x.co2 != null ? x.co2 : had.co2,
                              tmin: had.tmin, tmax: had.tmax, source: cfg.device });
        rooms.readings.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
        save('mq_rooms', rooms); refreshAlerts(); renderRooms();
        toast(room + ' room: reading saved for ' + shortDate(d));
      })
      .catch(function () { roomSaving = false; toast('Could not reach the tracker - not saved'); });
  }
  // a small line chart of one measure over the days given: the target band shaded, days outside it marked; tap or point to read a day
  function lineChart(list, key, unit, band, title) {
    var pts = list.filter(function (x) { return x[key] != null; });
    if (pts.length < 2) return '';
    var W = 320, H = 116, L = 34, R = 10, T = 8, B = 20, t0 = midnight(pts[0].date), span = Math.max(DAY, midnight(pts[pts.length - 1].date) - t0);
    var vals = pts.map(function (p) { return p[key]; }), lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
    if (band) { lo = Math.min(lo, band[0]); hi = Math.max(hi, band[1]); }
    var pad = Math.max(0.5, (hi - lo) * 0.12); lo -= pad; hi += pad;
    function X(t) { return L + (W - L - R) * (t - t0) / span; }
    function Y(v) { return T + (H - T - B) * (hi - v) / (hi - lo); }
    var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="lc" role="img" aria-label="' + esc(title + ': ' + pts.length + ' days, last ' + fmt1(vals[vals.length - 1]) + ' ' + unit) + '">';
    if (band) s += '<rect class="band" x="' + L + '" y="' + Y(band[1]).toFixed(1) + '" width="' + (W - L - R) + '" height="' + (Y(band[0]) - Y(band[1])).toFixed(1) + '"/>';
    niceTicks(lo, hi, 3).forEach(function (v) {
      var y = Y(v);
      s += '<line class="grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '"/><text class="ax" x="' + (L - 5) + '" y="' + (y + 3.5).toFixed(1) + '" text-anchor="end">' + v + '</text>';
    });
    s += '<text class="ax" x="' + L + '" y="' + (H - 5) + '">' + esc(shortDate(pts[0].date)) + '</text><text class="ax" x="' + (W - R) + '" y="' + (H - 5) + '" text-anchor="end">' + esc(shortDate(pts[pts.length - 1].date)) + '</text>';
    var d = '', data = [];
    pts.forEach(function (p, i) { var gap = i && midnight(p.date) - midnight(pts[i - 1].date) > 1.5 * DAY; d += (i && !gap ? 'L' : 'M') + X(midnight(p.date)).toFixed(1) + ' ' + Y(p[key]).toFixed(1); });
    s += '<path class="ln" d="' + d + '"/>';
    pts.forEach(function (p) {
      var x = X(midnight(p.date)), y = Y(p[key]), out = band && (p[key] < band[0] || p[key] > band[1]);
      data.push([+x.toFixed(1), +y.toFixed(1), shortDate(p.date) + ': ' + fmt1(p[key]) + ' ' + unit + (out ? ' - outside ' + band[0] + '-' + band[1] : '')]);
      s += '<circle class="pt' + (out ? ' out' : '') + '" cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="' + (out ? 3.6 : 2.4) + '"/>';
    });
    s += '<circle class="mk" r="5" cx="-20" cy="-20"/></svg>';
    return '<div class="chart" data-pts="' + esc(JSON.stringify(data)) + '"><div class="ch-h"><b>' + esc(title) + '</b><span class="ch-read">' + esc(data[data.length - 1][2]) + '</span></div>' + s + '</div>';
  }
  function niceTicks(lo, hi, n) {
    var raw = (hi - lo) / n, mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10)), step = mag, out = [];
    [1, 2, 5, 10].some(function (m) { step = m * mag; return step >= raw; });
    for (var v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Math.round(v * 100) / 100);
    return out;
  }
  // a tap or the pointer on a chart: read the nearest day, and ring it
  function chartRead(chart, clientX) {
    var svg = chart.querySelector('svg'), box = svg.getBoundingClientRect(), pts = JSON.parse(chart.dataset.pts || '[]');
    if (!pts.length || !box.width) return;
    var x = (clientX - box.left) * 320 / box.width, best = pts[0];
    pts.forEach(function (p) { if (Math.abs(p[0] - x) < Math.abs(best[0] - x)) best = p; });
    chart.querySelector('.ch-read').textContent = best[2];
    var mk = chart.querySelector('.mk'); mk.setAttribute('cx', best[0]); mk.setAttribute('cy', best[1]);
  }
  document.addEventListener('click', function (ev) { var c = ev.target.closest ? ev.target.closest('.chart') : null; if (c) chartRead(c, ev.clientX); });
  document.addEventListener('mousemove', function (ev) { var c = ev.target.closest ? ev.target.closest('.chart') : null; if (c) chartRead(c, ev.clientX); });

  // ---------- strain library (trial feature strains) ----------
  // A strain is a culture line from its source: the first tracked spore lot, plate, jar or spawn batch of a lineage (from a clone,
  // spores, or bought in). Everything made from it is in its line, down to the substrate batches its spawn went into, by the
  // generation of that spawn. Spawn bought in for a substrate batch (no tracked culture) is a line of its own.
  // A tissue clone taken from a substrate bag is the same genetics as the bag, so it joins the line that bag's spawn came from;
  // spores from a bag start a new line (new genetics).
  function strainRoot(id, depth) {
    var up = ancestors(id), r = id;
    for (var i = 0; i < up.length; i++) if (up[i].ref) { r = batchOf(up[i].ref); break; }
    var src = String(cultInfo(r).spawn || ''), m = SUB_BAG_RE.exec(src);
    if (m && (depth || 0) < 4 && kindOf(r) !== 'SR' && !/spore/i.test(src)) {
      var sb = substrateInfo(batchOf(m[2].toUpperCase())), ref = sb ? refIn(sb.spawn) : '';
      if (ref && knownCult(batchOf(ref))) return strainRoot(batchOf(ref), (depth || 0) + 1);
    }
    return r;
  }
  function strainsData() {
    var S = {}, dry = dryShare();
    function get(key, root, text, species) {
      return S[key] || (S[key] = { key: key, root: root, text: text, species: shortSpecies(species) || 'Species not known', kinds: {}, gens: {}, subs: 0,
                                   inoc: root && knownCult(root) ? cultInfo(root).inoc || '' : '', T: lossTally(key), byGen: {} });
    }
    function srcText(id) { var sp = String(cultInfo(id).spawn || '').trim(); return refIn(sp) ? '' : sp; }
    CULT_KINDS.forEach(function (k) {
      cultBatches(k).forEach(function (b) {
        if (batches[b.batch] && batches[b.batch].status === 'missing') return;
        var r = strainRoot(b.batch), s = get(r, r, srcText(r), cultInfo(r).species || b.species);
        s.kinds[k] = (s.kinds[k] || 0) + 1;
        if (b.gen) s.gens[b.gen] = 1;
      });
    });
    alertBatches().forEach(function (info) {
      var n = Number(info.bags) || 0; if (!n) return;
      var ref = refIn(info.spawn), s, gen = '';
      if (ref) {
        var pid = batchOf(ref), r = knownCult(pid) ? strainRoot(pid) : pid;
        s = get(r, r, knownCult(r) ? srcText(r) : '', cultInfo(r).species || info.species);
        gen = knownCult(pid) ? cultInfo(pid).gen || '' : '';
      } else {
        var txt = String(info.spawn || '').trim().split(/\s*[(:]/)[0]; if (!txt) return;
        s = get(('bought|' + shortSpecies(info.species) + '|' + txt).toLowerCase(), '', txt, info.species); s.bought = true;
      }
      s.subs++;
      [s.T, s.byGen[gen] || (s.byGen[gen] = lossTally(gen))].forEach(function (T) { tallySub(T, info, dry); });
    });
    return Object.keys(S).map(function (k) { return S[k]; })
      .sort(function (a, b) { return a.species < b.species ? -1 : a.species > b.species ? 1 : b.T.grams - a.T.grams || (a.inoc < b.inoc ? 1 : -1); });
  }
  // a substrate batch into a tally: bags, harvest, BE and contamination (kept bags count as contaminated, as on the Data page)
  function tallySub(T, info, dry) {
    var n = Number(info.bags) || 0, w = labelWeight(info.batch, info.species), g = 0, h = 0;
    T.batches++; T.bags += n;
    bagIds(info.batch, n).forEach(function (bag) {
      var st = bagState(bag), t = 0, key = st.discard ? lossOf(st.discard.reason) : '';
      st.harvests.forEach(function (x) { t += Number(x.grams) || 0; });
      if (t) { h++; g += t; }
      if (key) { T.lostN++; if (isContam(key)) T.contamN++; } else if (contamReason(st)) { T.contamN++; T.keptN++; }
    });
    T.grams += g; T.harvested += h;
    if (w && h) { T.beG += g; T.beDry += w * dry * h; }
  }
  function renderStrains() {
    var list = strainsData(), sp = '';
    var h = backBtn('data-act="home"', 'Home') + pageHead('Strains', esc(list.length ? plural(list.length, 'line') + ', each from its source to the substrate' : 'No culture lines yet'));
    if (!list.length) h += '<div class="card"><div class="empty"><b>No lines yet</b>A line starts with spores, a plate, a jar or spawn that came from a clone, spores or a supplier. ' +
      'Add your cultures under Agar, Liquid culture and Spawn run.</div></div>';
    list.forEach(function (s) {
      if (s.species !== sp) { sp = s.species; h += '<h2 class="sec">' + esc(sp) + '</h2>'; }
      h += strainCard(s);
    });
    h += '<div class="hint center" style="margin-top:8px">' + esc('Substrate: batches inoculated in the last ' + ALERT.windowDays + ' days. BE and contamination worked out as on the Data page.') + '</div>';
    $('#v-strains').innerHTML = h;
  }
  function strainCard(s) {
    var T = s.T, be = T.beDry ? 100 * T.beG / T.beDry : null, gens = Object.keys(s.gens).sort();
    var title = s.bought ? 'Spawn bought in: ' + s.text : kindOf(s.root) === 'SR' && s.text && !/spore/i.test(s.text) ? 'Spores from ' + s.text :
                s.text || (s.root ? 'Line of ' + s.root : 'Not recorded');
    var made = ['SR', 'AG', 'LC', 'SP'].filter(function (k) { return s.kinds[k]; }).map(function (k) {
      var w = KINDS[k].word; return plural(s.kinds[k], w + ' batch', w + ' batches');
    });
    if (s.subs) made.push(plural(s.subs, 'substrate batch', 'substrate batches'));
    var h = '<div class="card list"><div class="card-h' + (s.root ? ' tap" data-cbatch="' + esc(s.root) + '"' : '"') + '><h2>' + esc(title) + '</h2>' +
      (s.root ? '<span class="meta">' + esc(s.root) + '</span>' + ic('right', 'chev') : '') + '</div>' +
      '<div class="pad muted">' + esc([s.inoc ? 'Started ' + fmtDate(s.inoc) : '', made.join(', '), gens.length ? 'generations ' + gens.join(', ') : ''].filter(Boolean).join(' - ')) + '</div>';
    if (s.subs) {
      h += '<div class="pad"><div class="stats four" style="margin-top:0"><div><b>' + esc(kg(T.grams)) + '</b><span>Harvested</span></div>' +
        '<div><b>' + (T.harvested ? esc(grams1(T.grams / T.harvested)) : '-') + '</b><span>Per bag</span></div>' +
        '<div><b>' + esc(pct(be)) + '</b><span>BE</span></div><div><b>' + esc(pct(T.bags ? 100 * T.contamN / T.bags : null)) + '</b><span>Contam.</span></div></div></div>';
      var gk = Object.keys(s.byGen).sort();
      if (gk.length > 1 || gk[0]) {
        var top = 100;
        gk.forEach(function (g) { var x = s.byGen[g]; if (x.beDry) top = Math.max(top, Math.ceil(100 * x.beG / x.beDry / 25) * 25); });
        h += '<div class="subh">By generation of the spawn<span>BE, bar 0-' + top + '%</span></div><div class="rows">' + gk.map(function (g) {
          var x = s.byGen[g], b2 = x.beDry ? 100 * x.beG / x.beDry : null, nm = g || 'Generation not recorded';
          return mrow(esc(nm), esc(pct(b2)), barHtml([[b2 || 0, 'be', nm + ': BE ' + pct(b2)]], top, nm + ': BE ' + pct(b2)),
            esc([plural(x.batches, 'batch', 'batches') + ', ' + plural(x.bags, 'bag'), x.harvested ? grams1(x.grams / x.harvested) + ' per harvested bag' : 'no harvest yet',
                 x.bags ? 'contamination ' + pct(100 * x.contamN / x.bags) : ''].filter(Boolean).join(', ')));
        }).join('') + '</div>';
      }
    }
    return h + '</div>';
  }

  // ---------- grow guide (Home > Guide): what the team needs to know per species; guide.js has the words and pictures ----------
  // The timeline works out dates: set the date of any one stage and the others follow from the guide's days.
  var guideId = '';
  var guidePlan = load('mq_guide_plan', {});   // guide id -> {stage: key of the stage whose date was set, date: yyyy-mm-dd} (this phone)
  function isoAdd(iso, n) { return localIso(new Date(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10) + n)); }   // calendar days, months and years roll over
  function gDay(iso) {   // "Sat 20 Dec"; the year too when it is another year and more than 5 months away (January is clear in December)
    var d = new Date(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)), far = Math.abs(daysAgo(iso)) > 150;
    return DAYS[d.getDay()].slice(0, 3) + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + (far && d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : '');
  }
  function gDayLabel(day) { return day < 0 ? '~' + (-day) + ' days before' : day === 0 ? 'Day 0' : '~Day ' + day; }
  // the plan's dates: {day0, at: {stage key: yyyy-mm-dd}, anchor: the stage that was set}, or null when no date is set
  function guideDates(g) {
    var p = guidePlan[g.id], st = p && g.stages.filter(function (s) { return s.key === p.stage; })[0];
    if (!st || !/^\d{4}-\d{2}-\d{2}$/.test(p.date || '')) return null;
    var day0 = isoAdd(p.date, -st.day), at = {};
    g.stages.forEach(function (s) { at[s.key] = isoAdd(day0, s.day); });
    return { day0: day0, at: at, anchor: st.key };
  }
  function guideGet() { var g = window.MQGuide && (MQGuide.get(guideId) || MQGuide.list[0]); if (g) guideId = g.id; return g; }
  // the Home tiles, two to a row: the species' picture, its name, its fruiting room and its first harvest
  function renderGuideTiles() {
    var el = $('#guideTiles'); if (!el || !window.MQGuide) return;
    el.innerHTML = MQGuide.list.map(function (g) {
      var fr = g.glance.filter(function (x) { return x[0] === 'Fruiting room'; })[0], h1 = g.stages.filter(function (s) { return s.key === 'h1'; })[0];
      return '<button class="tile" data-act="guide" data-g="' + esc(g.id) + '"><span class="ic art">' + MQGuide.art(g, 'tile') + '</span>' +
        '<b>' + esc(g.name) + '</b><span>' + esc([fr ? 'Fruits at ' + fr[1] : '', h1 ? 'first harvest ~day ' + h1.day : ''].filter(Boolean).join(', ')) + '</span></button>';
    }).join('');
  }
  function renderGuide() {
    var g = guideGet(); if (!g) return;
    var h = backBtn('data-act="home"', 'Home') + pageHead(g.name, esc(g.aka) + ' · <i>' + esc(g.latin) + '</i>');
    h += '<div class="card ghero">' + MQGuide.art(g, g.hero || 'harvest1') + '<p>' + esc(g.intro) + '</p></div>';
    h += '<div class="card"><h2>At a glance</h2>' + dl(g.glance.map(function (x) { return [x[0], esc(x[1]), x[2]]; })) + '</div>';
    h += guidePlanCard(g);
    h += '<div class="card list"><div class="card-h"><h2>Stage by stage</h2></div><div class="rows">' + g.steps.map(function (x, i) {
      return '<div class="r gstep"><span class="ic">' + (i + 1) + '</span><div class="main"><b>' + esc(x[0]) + '</b><div class="s">' + esc(x[1]) + '</div></div></div>';
    }).join('') + '</div></div>';
    var P = g.pick;
    h += '<div class="card"><h2>When to pick</h2><div class="gpick">' +
      '<figure class="ok">' + MQGuide.art(g, 'ready') + '<figcaption>' + ic('check') + 'Pick now</figcaption></figure>' +
      '<figure class="late">' + MQGuide.art(g, 'late') + '<figcaption>' + ic('x') + esc(P.lateLabel || 'Too late') + '</figcaption></figure></div>' +
      '<ol class="gmarks">' + P.marks.map(function (m, i) { return '<li><span>' + (i + 1) + '</span>' + esc(m) + '</li>'; }).join('') +
      '<li class="late">' + ic('x') + esc(P.late) + '</li></ol>' +
      '<div class="muted" style="margin-top:10px">' + esc(P.keep) + '</div></div>';
    h += '<div class="card list"><div class="card-h"><h2>What goes wrong</h2></div><div class="rows">' + g.problems.map(function (x) {
      return '<div class="r gstep"><span class="ic amber">' + ic('alert') + '</span><div class="main"><b>' + esc(x[0]) + '</b><div class="s">' + esc(x[1]) + '</div></div></div>';
    }).join('') + '</div></div>';
    h += '<div class="card"><h2>How long things keep</h2><table class="nums gkeep"><thead><tr><th></th><th>Room temp.</th><th>Cold</th></tr></thead><tbody>' +
      g.keeps.map(function (x) { return '<tr><td>' + esc(x[0]) + '</td><td>' + esc(x[1] || '-') + '</td><td>' + esc(x[2] || '-') + '</td></tr>'; }).join('') + '</tbody></table>' +
      (g.keepNote ? '<div class="muted" style="margin-top:10px">' + esc(g.keepNote) + '</div>' : '') + '</div>';
    h += '<div class="hint center" style="margin:4px 8px 0">' + esc(g.source) + '</div>';
    $('#v-guide').innerHTML = h;
  }
  // the timeline, with a date under every stage once one is set
  function guidePlanCard(g) {
    var P = guideDates(g), today = localIso(new Date()), S = g.stages, cur = -2;
    if (P) { cur = -1; S.forEach(function (s, i) { if (P.at[s.key] <= today) cur = i; }); }   // the last stage reached; -1 = not started
    var h = '<div class="card gplan" id="gPlan"><div class="card-h"><h2>Timeline and dates</h2>' +
      (P ? '<button class="btn line small fit" data-act="guideClear">Clear dates</button>' : '') + '</div>';
    if (!P) h += '<div class="muted">Tap <b>Set date</b> on any stage, such as the day the bags are inoculated or the day you want the first harvest. ' +
      'The other dates are worked out from it.</div>';
    else {
      var a = S.filter(function (s) { return s.key === P.anchor; })[0], dn = dayGap(P.day0, today), nx = S[cur + 1], ph, txt;
      if (cur < 0) { ph = S[0].to; txt = 'Starts ' + relDays(P.at[S[0].key]) + ': ' + S[0].title; }
      else if (P.at[S[cur].key] === today) { ph = S[cur].to || S[cur - 1].to; txt = 'Today: ' + S[cur].title; }
      else if (!nx) { ph = S[cur - 1].to; txt = S[cur].title + ': ' + relDays(P.at[S[cur].key]); }
      else { ph = S[cur].to; txt = g.phases[ph] + '. Next: ' + nx.title + ', ' + relDays(P.at[nx.key]); }
      h += '<div class="muted">Dates worked out from <b>' + esc(a.title + ': ' + gDay(P.at[a.key])) + '</b>. Tap any date to change it.</div>' +
        '<div class="gnow ph-' + esc(ph) + '"><i></i><b>' + esc(dn >= 0 ? 'Day ' + dn : -dn + ' days before day 0') + '</b><span>' + esc(txt) + '</span></div>';
    }
    h += '<ol class="gtl">' + S.map(function (s, i) {
      var d = P && P.at[s.key], nx = S[i + 1], anchor = P && P.anchor === s.key;
      return '<li class="gst' + (s.to ? ' ph-' + s.to : '') + (d && d <= today ? ' past' : '') + (P && i === cur && nx ? ' now' : '') + '">' +
        '<div class="gimg">' + MQGuide.art(g, s.art) + (d && d <= today ? '<span class="gdone">' + ic('check') + '</span>' : '') + '</div>' +
        '<span class="gdot"></span>' +
        '<div class="gtx"><small>' + esc(gDayLabel(s.day)) + '</small><b>' + esc(s.title) + '</b>' + (s.sub ? '<span>' + esc(s.sub) + '</span>' : '') +
          '<div class="gwhen"><label class="gdate' + (d ? ' dated' : '') + (anchor ? ' anchor' : '') + '">' + ic(anchor ? 'pin' : 'cal') + '<span>' + esc(d ? gDay(d) : 'Set date') + '</span>' +
          '<input type="date" data-gstage="' + esc(s.key) + '" value="' + esc(d || '') + '" aria-label="' + esc(s.title + ': date') + '"></label>' +
          (d ? '<em>' + esc(relDays(d)) + '</em>' : '') + '</div></div>' +
        (nx ? '<div class="ggap"><span>' + (P && i === cur ? 'day ' + dayGap(d, today) + ' of ' + (nx.day - s.day) : '~' + (nx.day - s.day) + ' days') +
          '</span></div>' : '') + '</li>';
    }).join('') + '</ol>';
    // how long a bag ready to fruit can wait (hold.room 0: open it straight away, or keep it cold; no hold: cordyceps jars)
    var H = g.hold || { stage: '', room: 0, cold: 0, none: true }, hd = P && P.at[H.stage], what = H.what || 'a fully colonised bag', txt2 = H.none ? '' : H.room ?
      (hd ? 'If the bags cannot go to fruiting on time: ' + what + ' keeps about ' + H.room + ' days at room temperature (open it by ' +
            gDay(isoAdd(hd, H.room)) + ') or about ' + H.cold + ' days in the cold (by ' + gDay(isoAdd(hd, H.cold)) + ').'
          : cap(what) + ' can wait about ' + H.room + ' days at room temperature, or about ' + H.cold + ' days in the cold, before it is opened.') :
      'Open ' + what + ' when it is ready: at room temperature it soon starts to pin inside the bag. If it has to wait, it keeps about ' +
        H.cold + ' days in the cold' + (hd ? ' (until ' + gDay(isoAdd(hd, H.cold)) + ')' : '') + '.';
    if (!H.none) h += '<div class="ghold">' + ic('fridge') + '<div>' + esc(txt2 + ' The harvests move back by the days it waits.' + (H.note ? ' ' + H.note : '')) + '</div></div>';
    h += '<div class="glegend">' + Object.keys(g.phases).map(function (k) { return '<span class="ph-' + k + '"><i></i>' + esc(g.phases[k]) + '</span>'; }).join('') + '</div>';
    return h + '</div>';
  }
  function redrawGuidePlan() { var el = $('#gPlan'), g = guideGet(); if (el && g) el.outerHTML = guidePlanCard(g); }
  // a date picked on the timeline: that stage is now the one the others are worked out from
  document.addEventListener('change', function (ev) {
    var t = ev.target;
    if (!t || !t.getAttribute || !t.getAttribute('data-gstage') || !/^\d{4}-\d{2}-\d{2}$/.test(t.value)) return;   // cleared: keep the dates
    guidePlan[guideId] = { stage: t.getAttribute('data-gstage'), date: t.value };
    save('mq_guide_plan', guidePlan);
    redrawGuidePlan();
  });
  // computer browsers open the calendar only from its small icon: open it from anywhere on the date (a phone opens its own on a tap)
  document.addEventListener('click', function (ev) {
    var t = ev.target;
    if (t && t.getAttribute && t.getAttribute('data-gstage') && t.showPicker && matchMedia('(pointer: fine)').matches) { try { t.showPicker(); } catch (e) {} }
  });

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
  var TILE_TEXT = { SR: 'Prints, swabs and syringes', AG: 'Plates from spores, clones or transfers', LC: 'Recipes and progress of liquid cultures', SP: 'Grain bags, from LC jar to substrate' };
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
    [['tileSR', 'spores'], ['tileStrains', 'strains'], ['roomsSec', 'rooms'], ['roomsTiles', 'rooms']].forEach(function (x) {
      var el = document.getElementById(x[0]); if (el) el.hidden = !on(x[1]);
    });
    var rl = $('#roomTileLine');
    if (rl && on('rooms')) {
      var now = roomNames().map(function (r) {
        var l = readingsOf(r), x = l[l.length - 1];
        return x && daysAgo(x.date) <= 1 ? r + ' ' + [x.temp != null ? fmt1(x.temp) + ' °C' : '', x.rh != null ? Math.round(x.rh) + '%' : ''].filter(Boolean).join(', ') : '';
      }).filter(Boolean);
      rl.textContent = now.length ? now.join(' - ') : 'Temperature and humidity, day by day';
    }
    var n = MQPrint.waiting(), pl = $('#printTileLine');
    if (pl) pl.textContent = n ? n + ' label' + (n === 1 ? '' : 's') + ' waiting to print' : 'Nothing waiting - labels from every stage print here together';
  }
  // queue a batch's labels (or one jar's / bag's) for the Print tab, then open it; labelkit.js draws them there
  function sendToPrint(ref) {
    var one = isUnitId(ref), id = one ? batchOf(ref) : ref, k = kindOf(id), b = cultInfo(id), n = b.bags || 0;
    if (!k || k === 'SR') return;   // spores have no labels yet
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
      SP: 'Add the grain bags you have now as well as new ones, with the LC jar or plate they came from. Each batch gets printed bag labels.',
      SR: 'Add the spore prints, swabs and syringes you have, with the bag they were taken from (or where they were bought) and where they are kept.' }[k] + '</div></div>';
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
      var mustAt = exp ? exp + MQDefaults.rule(b.species).holdMust * DAY : 0;
      var next = s.n.grow && exp ? (exp > midnight(Date.now()) ? 'Ready to fruit from ' + fmtDate(exp) + ' (' + relDays(exp) + ')' :
                 'Ready since ' + fmtDate(exp) + ': at room temperature, must go to fruiting by ' + fmtDate(mustAt) + ' (' + relDays(mustAt) + ')') : '';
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
    if (k === 'SR') return [['Type', esc(b.recipe || '-')], [K.started, esc(fmtDate(b.inoc)), age != null ? age + ' days ago' : ''],
                              ['From', b.spawn ? linkAll(b.spawn) : '-', '', true], ['Kept in', esc(b.stored || '-'), '', true],
                              b.notes && !unit ? ['Notes', esc(b.notes), '', true] : null];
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
    if (k === 'SR') {   // taken, dried, stored (or in the fridge), used
      var dried = null, kept = null;
      unitLog(unit).forEach(function (e) {
        if (e.type === 'progress' && e.reason === 'Dried' && !dried) dried = e.ts;
        if (e.type === 'progress' && (e.reason === 'Stored' || e.reason === 'In fridge') && !kept) kept = e.ts;
        if (e.type === 'used' && !use) use = e.ts;
      });
      return [{ label: K.started, at: b.inoc, icon: 'spore' }, { label: 'Dried', at: dried, icon: 'sun' }, { label: 'Stored', at: kept, icon: 'fridge' },
              { label: 'Used', at: use, icon: 'plate' }, { label: st.done ? (lost ? 'Discarded' : 'Used up') : 'Done', at: st.done ? st.gone.ts : null, icon: 'check', lost: lost }];
    }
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
    var h = (cultBack === 'data' ? backBtn('data-act="batches"', 'Data') : cultBack === 'strains' ? backBtn('data-act="strains"', 'Strains') :
             backBtn('data-act="cultList"', K.name)) + batchNotes(id, status, 'Add it under ' + K.name + ' > New batch.') +
      '<div class="card"><div class="idrow"><p class="bigid">' + esc(id) + '</p>' + top + '</div>' + headHtml(id) +
      '<div class="muted">' + esc(cultLine(b, k, null)) + '</div>' + stageBar(n, CULT_NAMES, true) + dl(cultCells(b, k, null, !active || ready === active)) + '</div>' +
      strayCard(id, 'unit') + '<div class="card list"><div class="card-h"><h2>' + K.Unit + 's</h2><span class="meta unitsMeta">' + active + ' active</span></div><div class="rows">' +
        (rows || noneRow('No ' + K.unit + 's - set how many under Edit details')) + '</div></div>' +
      '<div class="card list">' +
        (active ? actFold('step', 'blue', 'Update all active ' + K.unit + 's', K.Unit + 's in a batch usually grow together: pick the stage once',
                          chips('bulk', K.stages) + '<input type="text" id="bulkNote" placeholder="Note (optional)">' +
                          '<button class="btn" data-act="cultBulk" data-need="bulk" disabled>' + ic('check') + 'Save for ' + active + ' active ' + K.unit + (active === 1 ? '' : 's') + '</button>') : '') +
        (k === 'SR' ? '' : row({ button: true, attr: 'data-act="sendPrint"', icon: 'printer', tone: 'green', title: 'Send ' + K.unit + ' labels to Print', sub: 'All ' + (b.bags || 0) + ', printed together in the Print tab' })) +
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
    var over = overCount(unit);
    h += batchNotes(id, status, 'Add it under ' + K.name + ' > New batch; entries stay on this phone until then.') + (over ? strayNote(unit) : '');
    h += '<div class="card"><div class="idrow"><p class="bigid">' + esc(unit) + '</p>' + pill(st.label, unitTone(st)) + '</div>' + headHtml(id) +
      '<div class="muted">' + esc(cultLine(b, k, unit)) + '</div>' + timeline(unitSteps(k, b, unit, st)) + dl(cultCells(b, k, unit, st.ready || st.done)) + '</div>';
    var printRow = k === 'SR' ? '' : row({ button: true, attr: 'data-act="sendPrintUnit"', icon: 'printer', tone: 'green', title: 'Send this ' + K.unit + '\'s label to Print' });
    if (over) { /* numbered above the count: nothing to log */ }
    else if (!st.done) {
      var next = nextStage(K, st);
      // where a unit can go: spawn into substrate, LC into spawn, a plate into agar, LC or spawn
      var optsOf = function (kk) { return cultBatches(kk).map(function (x) { return '<option value="' + esc(x.batch) + '">' + esc(shortSpecies(x.species) + ' ' + KINDS[kk].word) + '</option>'; }).join(''); };
      var into = k === 'SP' ? substrateList().map(function (x) { return '<option value="' + esc(x.batch) + '">' + esc(shortSpecies(x.species)) + '</option>'; }).join('') :
                 k === 'LC' ? optsOf('SP') : k === 'SR' ? optsOf('AG') + optsOf('LC') : optsOf('AG') + optsOf('LC') + optsOf('SP');
      // a ready jar / bag is usually used next, so its use form is open; the next stage stays one tap away
      var useFold = actFold('drop', 'teal', 'Log a use', k === 'SP' ? 'Grams, and the substrate batch it went into' : k === 'LC' ? 'ml, and the spawn batch it went into' : 'The batch it went into',
        '<div class="row">' + (k === 'AG' || k === 'SR' ? '' : '<input type="number" id="useAmt" inputmode="decimal" min="0" placeholder="' + (k === 'SP' ? 'grams' : 'ml') + ' (optional)">') +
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
    return /^(LC|AG|SP|SR)$/.test(c) ? c[0] + 'X' : c;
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
    var back = cultForm.fromBag ? backBtn('data-act="backBag"', cultForm.fromBag) : m === 'new' ? backBtn('data-act="cultList"', KINDS[k].name) : backBtn('data-cbatch="' + esc(src) + '"', src);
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
    var t = kindOf(id) === 'SP' ? spawnHead(id) : kindOf(id) === 'SR' ? [cultInfo(id).recipe, cultInfo(id).stored ? 'kept in ' + cultInfo(id).stored : ''].filter(Boolean).join(', ') :
            lcHeader(cultInfo(id));
    return t ? '<div class="head2">' + esc(t) + '</div>' : '';
  }

  function showLcNew(mode, src) {
    cultForm = { mode: mode || 'new', src: src || null, fromBag: '' };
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
        '<datalist id="lcSrcList">' + parentOptions(on('spores') ? ['SR', 'AG', 'LC'] : ['AG', 'LC']) + '</datalist></label>' +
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
    cultForm = { mode: mode || 'new', src: src || null, fromBag: '' };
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
  // preset (trial feature cloneBag): {bag, from, sp} when opened from a bag page - a tissue clone or spores from that bag
  function showAgNew(mode, src, preset) {
    cultForm = { mode: mode || 'new', src: src || null, fromBag: preset && preset.bag || '' };
    var f = load('mq_ag_form', {}), copy = cultForm.mode !== 'new', edit = cultForm.mode === 'edit', t = copy ? cultInfo(src) : {}, media = AG_MEDIA.slice();
    var v = copy ? { from: t.spawn, sp: fullSpecies(t.species), start: t.inoc, med: t.recipe, plates: t.bags, gen: t.gen, days: t.days, notes: t.notes } :
                   { from: preset && preset.from || '', sp: preset && preset.sp || f.sp, start: localIso(new Date()), med: f.med, plates: f.plates || 10, gen: '', days: f.days, notes: '' };
    [f.med, v.med].forEach(function (m) { if (m && media.indexOf(m) < 0) media.push(m); });
    var h = formTop('AG', 'Add the plates you have now as well as new ones. For a transfer, pick the plate it came from so the lineage links up; ' +
                          'otherwise type where it started (tissue clone, spore print, a supplier).') +
      '<div class="grid">' +
      '<label class="wide">From (agar plate)<input type="text" id="agSrc" list="agSrcList" autocomplete="off" value="' + esc(v.from || '') + '" placeholder="Pick a plate, or type e.g. tissue clone">' +
        '<datalist id="agSrcList">' + parentOptions(on('spores') ? ['SR', 'AG'] : ['AG']) + '</datalist></label>' +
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
    if (!ref) info.textContent = text ? 'Started from ' + text + '.' + (SUB_BAG_RE.test(text) ? ' The lineage links back to that bag.' : '') : 'No parent plate - fine for a new clone or spores.';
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
  // ---------- spore library (trial feature spores) ----------
  // A lot of spore prints, swabs or syringes taken on one day from one bag (or bought), and where they are kept. preset: {bag, from, sp}
  // when opened from a bag page.
  function showSrNew(mode, src, preset) {
    cultForm = { mode: mode || 'new', src: src || null, fromBag: preset && preset.bag || '' };
    var f = load('mq_sr_form', {}), copy = cultForm.mode !== 'new', edit = cultForm.mode === 'edit', t = copy ? cultInfo(src) : {};
    var v = copy ? { from: t.spawn, sp: fullSpecies(t.species), start: t.inoc, type: t.recipe, n: t.bags, kept: t.stored, notes: t.notes } :
                   { from: preset && preset.from || '', sp: preset && preset.sp || f.sp, start: localIso(new Date()), type: f.type || SR_TYPES[0], n: f.n || 1,
                     kept: f.kept || '', notes: '' };
    var types = SR_TYPES.indexOf(v.type) >= 0 || !v.type ? SR_TYPES : SR_TYPES.concat([v.type]);
    var h = formTop('SR', 'Prints, swabs or syringes taken on one day. Type the bag they came from (or where they were bought) so the lineage links up, ' +
                          'and where they are kept.') +
      '<div class="grid">' +
      '<label class="wide">From (a bag, or bought)<input type="text" id="srFrom" autocomplete="off" value="' + esc(v.from || '') + '" placeholder="e.g. LM-26-B01-03, or Bought - a supplier"></label>' +
      '<label>Species' + speciesField('srSp', v.sp) + '</label>' +
      '<label>Taken on<input type="date" id="srStart" value="' + esc(v.start || localIso(new Date())) + '"></label>' +
      '<label>Type<select id="srType">' + opt(types, v.type || SR_TYPES[0]) + '</select></label>' +
      '<label>How many<input type="number" id="srN" min="1" max="99" value="' + (v.n || 1) + '"></label>' +
      '<label class="wide">Kept in<input type="text" id="srKept" value="' + esc(v.kept || '') + '" placeholder="e.g. Fridge, spore box 1"></label>' +
      '<label>Spore ID<input type="text" id="srId" autocapitalize="characters"' + (edit ? ' value="' + esc(src) + '" readonly data-typed="1"' : '') + '></label>' +
      '<label class="wide">Notes<input type="text" id="srNotes" value="' + esc(v.notes || '') + '" placeholder="optional"></label></div>' +
      '<div class="formnote" id="srFromInfo"></div>' + formBottom('SR');
    $('#v-cultnew').innerHTML = h;
    $('#srId').addEventListener('input', function () { this.dataset.typed = '1'; });
    ['srSp', 'srStart'].forEach(function (k) { $('#' + k).addEventListener('input', srFormSync); $('#' + k).addEventListener('change', srFormSync); });
    $('#srFrom').addEventListener('input', srFromChanged);
    srFromChanged();
    show('cultnew');
  }
  function srFormSync() {
    var d = $('#srStart').value || localIso(new Date());
    if (!$('#srId').dataset.typed) $('#srId').value = nextCultId('SR', speciesCode($('#srSp').value), d.slice(2, 4));
  }
  // a bag id in From: say which bag, and take its species
  function srFromChanged() {
    var text = $('#srFrom').value.trim(), m = SUB_BAG_RE.exec(text), info = $('#srFromInfo');
    if (m) {
      var bag = m[2].toUpperCase(), sb = substrateInfo(batchOf(bag));
      info.textContent = 'From bag ' + bag + (sb ? ': ' + [shortSpecies(sb.species), sb.inoc ? 'inoculated ' + fmtDate(sb.inoc) : ''].filter(Boolean).join(' - ') : '') + '. The lineage links back to it.';
      if (sb && sb.species && !cultForm.src) $('#srSp').value = fullSpecies(sb.species);
    } else info.textContent = text ? 'Kept as text: ' + text + '.' : 'Where they came from: a bag ID links the lineage back to that bag.';
    srFormSync();
  }
  function saveSrNew() {
    var edit = cultForm.mode === 'edit', id = edit ? cultForm.src : $('#srId').value.toUpperCase().replace(/\s+/g, '');
    var b = { kind: 'SR', batch: id, species: $('#srSp').value.trim(), inoc: $('#srStart').value, days: 0, recipe: $('#srType').value,
              bags: Math.round(+$('#srN').value || 0), spawn: $('#srFrom').value.trim(), stored: $('#srKept').value.trim(), notes: $('#srNotes').value.trim() };
    if (!validCultId('SR', id)) { toast('Spore ID must look like SR-LM-26-R01'); return; }
    if (!b.species) { toast('Enter the species'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.inoc)) { toast('Pick the day they were taken'); return; }
    if (!(b.bags >= 1 && b.bags <= 99)) { toast('How many must be 1 to 99'); return; }
    if (edit && !keepsUnits(id, b.bags)) return;
    postCult('SR', b, edit ? '' : picked('newstage'), function () {
      if (edit) return;
      save('mq_sr_form', { sp: b.species, type: b.recipe, n: b.bags, kept: b.stored });
    }, edit);
  }
  var CULT_FORM = { SR: showSrNew, AG: showAgNew, LC: showLcNew, SP: showSpNew }, CULT_SAVE = { SR: saveSrNew, AG: saveAgNew, LC: saveLcNew, SP: saveSpNew };

  // Save a new (or changed) agar / LC / spawn batch to the tracker, then open it.
  var cultSaving = false;
  function postCult(k, b, stage, remember, editing) {
    if (cultSaving) return;
    var there = !editing && cultBatches(k).filter(function (x) { return x.batch === b.batch; })[0];
    if (there && !confirm(b.batch + ' already exists' + (there.bags > 0 && Number(there.bags) !== Number(b.bags) ?
          ' with ' + plural(Number(there.bags), KINDS[k].unit) + ', and this changes it to ' + plural(Number(b.bags), KINDS[k].unit) : '') + '. Update its details?')) return;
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
    e.id = uid(); e.ts = new Date().toISOString(); e.batch = e.batch || batchOf(e.bag); e.device = cfg.device || ''; e.synced = false;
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
      cultBack = onView('data') ? 'data' : onView('strains') ? 'strains' : onView('cultbatch') || onView('unit') ? cultBack : '';
      return openRef(t.dataset.cbatch);
    }
    if (t.dataset.unit) return openRef(t.dataset.unit);        // LC jar / spawn bag
    if (t.dataset.sbatch) return openSubstrateBatch(t.dataset.sbatch);
    if (t.dataset.tab) return show(t.dataset.tab);
    if (t.dataset.reason) {
      document.querySelectorAll('#reasons button').forEach(function (b) { b.classList.toggle('on', b === t); });
      $('[data-act=saveDiscard]').disabled = false;
      var keepBtn = $('[data-act=saveKeep]'); if (keepBtn) keepBtn.disabled = !/^Contam/.test(t.dataset.reason);
      return;
    }
    if (t.dataset.abag) { var list = t.closest('[id^="todo-"]'); todoAt = list ? list.id : ''; return openAlertBag(t.dataset.abag); }
    if (t.dataset.batch) return showBatch(t.dataset.batch);
    if (t.dataset.bag) {
      // a Data stat or an activity row can be for a batch only the tracker has: put it on the phone, so the bag can be logged on
      var tb = t.dataset.bag, tid = batchOf(tb), inCult = onView('cultbatch') || onView('unit');
      if (onView('data') || onView('home') || onView('activity') || inCult) { if (!isCulture(tb)) takeSubstrateBatch(tid); else if (knownCult(tid)) ensureCultBatch(tid); }
      if (inCult) bagCult = currentCultBatch || '';
      return showBag(tb, onView('batches') ? 'batch' : onView('home') ? 'home' : onView('data') ? 'data' : onView('activity') ? 'activity' : inCult ? 'cult' : '');
    }

    var act = t.dataset.act;
    if (act === 'scan') return show('scan');
    // ----- trial features, waves 2 and 3 -----
    if (act === 'savePinning') { addEvent({ bag: currentBag, type: 'pinning' }); toast('Pins seen - ' + currentBag); return afterBagAction(); }
    if (act === 'saveKeep') {
      var kr = $('#reasons button.on'); if (!kr || !/^Contam/.test(kr.dataset.reason)) return;
      addEvent({ bag: currentBag, type: 'contam', reason: kr.dataset.reason, level: picked('level'), note: $('#note').value.trim() });
      toast(currentBag + ' kept - look again ' + shortDate(midnight(Date.now()) + KEEP_DAYS * DAY));
      return afterBagAction();
    }
    if (act === 'keepHold') {
      addEvent({ bag: currentBag, type: 'check', reason: 'Holding' });
      toast('Still holding - next look ' + shortDate(midnight(Date.now()) + KEEP_DAYS * DAY));
      return afterBagAction();
    }
    if (act === 'keepBin') {
      var kst = keptOf(bagState(currentBag)); if (!kst) return;
      var kb = readBlock('#keptBlockG'); if (kb === false) return;
      if (!confirm('Discard ' + currentBag + ' as "' + kst.c.reason + '"' + (kb ? ', block ' + grams(kb) : '') + '?')) return;
      addEvent({ bag: currentBag, type: 'discard', reason: kst.c.reason, note: 'Kept ' + plural(Math.max(0, daysAgo(kst.c.ts)), 'day') + ', then it spread', block: kb || undefined });
      toast(currentBag + ' discarded');
      return afterBagAction();
    }
    if (act === 'keepClear') {
      if (!confirm('Mark ' + currentBag + ' as not contaminated after all?\n\nThe reminders stop, and it is not counted as contaminated.')) return;
      addEvent({ bag: currentBag, type: 'check', reason: 'Clear' });
      toast(currentBag + ': not contamination');
      return showBag(currentBag);
    }
    if (act === 'riskClean') { addEvent({ bag: currentBag, type: 'check', reason: 'Clean' }); toast(currentBag + ' looks clean'); return afterBagAction(); }
    if (act === 'riskContam') {   // open the contamination fold on this bag's page
      var cf = $('#contamFold'); if (cf) { cf.open = true; cf.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
      return;
    }
    if (act === 'saveMixPh') {
      var ph = parseFloat($('#mixPh').value);
      if (!(ph >= 3 && ph <= 10)) { toast('Enter a pH between 3 and 10'); $('#mixPh').focus(); return; }
      addEvent({ bag: '', batch: currentSubBatch, type: 'mix', ph: Math.round(ph * 10) / 10 });
      toast('Mix pH ' + (Math.round(ph * 10) / 10) + ' saved for ' + currentSubBatch);
      return showBatch(currentSubBatch);
    }
    if (act === 'batchPin') {
      var pb = currentSubBatch, ptag = uid();
      var ptodo = bagsOf(pb).filter(function (bag) { var s2 = bagState(bag); return !s2.discard && s2.fruiting && !s2.pinning && !s2.harvests.length; });
      if (!ptodo.length) return toast('No fruiting bags without pins');
      ptodo.forEach(function (bag) { addEvent({ bag: bag, type: 'pinning', bulk: ptag }, true); });
      persist(); sync();
      toast('Pins seen - ' + plural(ptodo.length, 'bag'));
      return showBatch(pb);
    }
    if (act === 'cloneAgar' || act === 'cloneSporeAgar' || act === 'cloneSpores') {   // a new line from this bag: the form, with the bag as its source
      var cbag = currentBag, cid = batchOf(cbag), csp = fullSpecies((batches[cid] || {}).species || (overviewBatch(cid) || {}).species || '');
      if (act === 'cloneSpores') { curKind = 'SR'; return showSrNew('new', null, { bag: cbag, from: cbag, sp: csp }); }
      curKind = 'AG';
      return showAgNew('new', null, { bag: cbag, from: (act === 'cloneAgar' ? 'Clone - ' : 'Spores - ') + cbag, sp: csp });
    }
    if (act === 'backBag') return showBag(cultForm.fromBag || currentBag);
    if (act === 'rooms') { roomsFrom = onView('alerts') ? 'alerts' : 'home'; return show('rooms'); }
    if (act === 'roomsRefresh') return loadRooms(true);
    if (act === 'roomAdd') return addRoomReading(+t.dataset.ri);
    if (act === 'strains') return show('strains');
    if (act === 'guide') { guideId = t.dataset.g || ''; return show('guide'); }
    if (act === 'guideClear') { delete guidePlan[guideId]; save('mq_guide_plan', guidePlan); return redrawGuidePlan(); }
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
    if (act === 'batchFridge') {
      var cb = currentSubBatch, ct = uid(), cold = bagsOf(cb).filter(function (bag) { var st = bagState(bag); return bagCat(st) === 'grow' && !st.fridge; });
      if (!cold.length) return toast('No bags left to put in the fridge');
      cold.forEach(function (bag) { addEvent({ bag: bag, type: 'fridge', bulk: ct }, true); });
      persist(); sync();
      toast(plural(cold.length, 'bag') + ' into the fridge');
      return showBatch(cb);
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
    if (act === 'stockSp') { cfg.flt.sub = { sp: t.dataset.sp, st: 'active' }; save('mq_cfg', cfg); return show('sub'); }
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
        if (kindOf(currentBag) === 'SP' || kindOf(currentBag) === 'LC') use[kindOf(currentBag) === 'SP' ? 'grams' : 'ml'] = amt > 0 ? Math.round(amt * 10) / 10 : '';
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
    if (act === 'saveFridge') {
      addEvent({ bag: currentBag, type: 'fridge' });
      var fdays = MQDefaults.rule((batches[batchOf(currentBag)] || overviewBatch(batchOf(currentBag)) || {}).species).fridgeMust;
      toast(currentBag + ' into the fridge - fruit it by ' + shortDate(midnight(Date.now()) + fdays * DAY));
      return afterBagAction();
    }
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
      var grade = on('grade') ? picked('grade') : '';
      addEvent({ bag: currentBag, type: 'harvest', grams: Math.round(g * 10) / 10, flush: flush, grade: grade });
      toast('Saved ' + grams(g) + ' - ' + currentBag + ' flush ' + flush + (grade ? ', grade ' + grade : ''));
      return afterBagAction();
    }
    if (act === 'saveDiscard') {
      var r = $('#reasons button.on'); if (!r) return;
      var bw = readBlock('#blockG'); if (bw === false) return;
      if (!confirm('Discard ' + currentBag + ' as "' + r.dataset.reason + '"' + (bw ? ', block ' + grams(bw) : '') + '?')) return;
      addEvent({ bag: currentBag, type: 'discard', reason: r.dataset.reason, note: $('#note').value.trim(), block: bw || undefined });
      toast(currentBag + ' discarded');
      return afterBagAction();
    }
    if (act === 'void') {
      var e = events.filter(function (x) { return x.id === t.dataset.id; })[0]; if (!e) return;
      var what = e.type === 'harvest' ? 'Delete the ' + grams(e.grams) + ' entry?' : e.type === 'fruiting' ? 'Undo sent to fruiting?' : e.type === 'fridge' ? 'Undo into the fridge?' :
                 e.type === 'pinning' ? 'Undo pins seen?' : e.type === 'discard' ? 'Undo the discard?' : 'Delete this entry?';
      if (!confirm(what)) return;
      e.voided = true;
      // renumber the remaining flushes of this bag so they stay 1, 2, 3...
      if (e.bag && e.type === 'harvest') renumberBag(e.bag);
      events.push({ id: uid(), ts: new Date().toISOString(), bag: e.bag, batch: e.batch, type: 'void', ref: e.id, device: cfg.device || '', synced: false });
      persist(); sync();
      if (e.bag) showBag(e.bag); else showBatch(e.batch);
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
    if ((f === 'costs' || f === 'lots') && e.target.checked) loadCosts();
    if (f === 'costs' || f === 'lots') renderCostsSetting();
    toast(FEATURES.filter(function (x) { return x[0] === f; })[0][1] + (e.target.checked ? ' on' : ' off'));
  });
  // Bulk scanner: the weight typed next to each bag, and the note, are kept as they are typed
  document.addEventListener('input', function (e) {
    var ds = e.target.dataset || {}, bag = ds.gbag || ds.wbag || '';
    if (e.target.id === 'bkNote') scanNote = e.target.value;
    if (!bag) return;
    scanList.items.forEach(function (it) { if (it.bag === bag) it[ds.gbag ? 'g' : 'w'] = e.target.value; });
    saveScanList(); scanSaveState();
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.dataset && (e.target.dataset.gbag || e.target.dataset.wbag)) e.target.blur(); });
  // Settings > Costs and lots: the passcode is kept on this phone only; Check reads the costs with it
  $('#costKey').addEventListener('input', function () { cfg.costKey = this.value.trim(); save('mq_cfg', cfg); costsErr = ''; renderCostsSetting(); });
  $('#costCheck').addEventListener('click', function () {
    if (!cfg.costKey) { toast('Type the passcode first'); $('#costKey').focus(); return; }
    loadCosts(true); renderCostsSetting();
  });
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
    return [e.id, e.ts, localIso(d), e.batch, e.bag, e.bag ? bagNo(e.bag) : '', e.type, e.flush || '', e.type === 'harvest' || e.type === 'used' ? (e.grams || '') : '',
            e.reason || '', e.note || '', b.species || '', b.inoc || '', b.spawn || '', b.bags || '', e.device || cfg.device || '',
            kindOf(e.batch) || 'substrate', e.child || '', e.ml || '', e.grade || '', e.level || '', e.ph != null ? e.ph : '',
            e.type === 'discard' && e.block > 0 ? e.block : ''];
  }
  // the tracker matches these by name (Code.gs), so new ones go at the end: grade (harvest), level (how bad a kept contamination is), ph (mix),
  // block_g (a block's weight when it is finished or discarded - not in grams, so it is never counted as harvest)
  var COLS = ['entry_id','timestamp','date','batch','bag','bag_no','type','flush','grams','reason','note','species','inoculation','spawn','bags_in_batch','device','kind','child','ml',
              'grade','level','ph','block_g'];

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
  // an entry for a bag above the batch's count is held too (a delete still goes)
  function okBatch(e) { var b = batches[e.batch]; return !!b && b.status === 'ok' && (!e.bag || e.type === 'void' || !overCount(e.bag)); }
  // unsent entries of batches confirmed in the tracker; entries of other batches are held
  function pending() { return events.filter(function (e) { return !e.synced && okBatch(e); }); }
  function held() { return events.filter(function (e) { return !e.synced && !okBatch(e) && e.type !== 'void' && !e.voided; }); }   // one deleted before it was sent has nothing left to send
  function updateSyncUi() {
    var n = pending().length, k = held().length, chip = $('#syncPill');
    var over = held().filter(function (e) { return e.bag && overCount(e.bag); });
    chip.hidden = false;
    chip.textContent = !cfg.device ? 'Name needed' : n ? n + ' to sync' : k ? k + ' held' : 'Synced';
    chip.className = 'chip ' + (!cfg.device ? 'bad' : n || k ? 'warn' : 'ok');
    $('#syncLine').textContent = (!cfg.device ? 'Nothing is sent until this phone has a name (Settings, top right).' :
      n ? n + ' entries waiting to send.' : 'Everything is sent.') +
      (k - over.length ? ' ' + (k - over.length) + ' held: their batch is not confirmed in the tracker yet.' : '') +
      (over.length ? ' ' + over.length + ' held for ' + over.map(function (e) { return e.bag; }).filter(function (x, i, a) { return a.indexOf(x) === i; }).join(', ') +
                     ': a number above its batch\'s count. Open it to delete the entry.' : '');
    $('#deviceLine').textContent = cfg.device ? 'Saved on this phone. Recorded with each entry.' : 'Required before entries can go to the tracker.';
    $('#deviceLine').style.color = cfg.device ? '' : 'var(--red)';
    if (OLD_HOME) renderMoveNote();   // the move button waits for unsent entries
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
  window.addEventListener('online', function () { checkBatches(); sync(); loadOverview(); CULT_KINDS.forEach(function (k) { loadCult(k); }); loadRooms(); loadCosts(); });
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
  function scanActs() {
    if (scanList.kind) return [['stage', 'Stage'], ['discard', 'Finish or discard']];
    var a = [['fruiting', 'Sent to fruiting'], ['fridge', 'Into the fridge']];
    if (on('pinning')) a.push(['pinning', 'Pins seen']);
    a.push(['harvest', 'Harvest']);
    if (on('atRisk') || on('keep')) a.push(['check', 'Looks clean']);
    a.push(['discard', 'Discard']);
    return a;
  }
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
    return c === 'grow' ? (st.fridge ? 'In the fridge since ' + shortDate(st.fridge.ts) : 'Incubating') : c === 'lost' ? 'Discarded - ' + st.discard.reason : c === 'done' ? 'Finished' :
           f ? plural(f, 'harvest') + ', ' + kg(bagTotal(bag)) : 'Fruiting since ' + shortDate(st.fruiting.ts);
  }
  function scanSaveText() {
    var n = scanList.items.length, unit = scanList.kind ? KINDS[scanList.kind].unit : 'bag';
    if (scanAct === 'harvest') return 'Save ' + plural(scanList.items.filter(function (it) { return parseFloat(it.g) > 0; }).length, 'harvest');
    return scanAct === 'fruiting' ? 'Sent to fruiting - ' + plural(n, unit) : scanAct === 'fridge' ? 'Into the fridge - ' + plural(n, unit) : scanAct === 'pinning' ? 'Pins seen - ' + plural(n, unit) :
           scanAct === 'check' ? 'Looks clean - ' + plural(n, unit) : scanAct === 'stage' ? 'Save the stage for ' + plural(n, unit) :
           scanAct === 'discard' ? 'Save for ' + plural(n, unit) : 'Pick what happened first';
  }
  // the Save button wakes up once the action has what it needs: a reason, a stage, or at least one weight
  function scanSaveState() {
    var b = $('#bulkBox [data-act="scanSave"]'); if (!b) return;
    b.disabled = !(scanAct === 'fruiting' || scanAct === 'fridge' || scanAct === 'pinning' || scanAct === 'check' || scanAct === 'harvest' && scanList.items.some(function (it) { return parseFloat(it.g) > 0; }) ||
                   scanAct === 'discard' && !!picked('bkWhy') || scanAct === 'stage' && !!picked('bkStage'));
    b.querySelector('span').textContent = scanSaveText();
  }
  function renderScanList() {
    var box = $('#bulkBox');
    if (!manyMode()) { box.innerHTML = ''; return; }
    var L = scanList, K = L.kind ? KINDS[L.kind] : null, unit = K ? K.unit : 'bag', acts = scanActs(), n = L.items.length;
    if (!acts.some(function (a) { return a[0] === scanAct; })) scanAct = '';
    var weighList = scanAct === 'discard' && !L.kind, ae = document.activeElement;   // substrate bags: a block weight next to each one sent to fruiting
    var typing = ae && ae.dataset ? (ae.dataset.gbag ? '[data-gbag="' + ae.dataset.gbag + '"]' : ae.dataset.wbag ? '[data-wbag="' + ae.dataset.wbag + '"]' : '') : '';
    var h = '<div class="card list bulk"><div class="card-h"><h2>' + esc(K ? K.short + ' ' + unit + 's' : 'Substrate bags') + '</h2><span class="meta">' + plural(n, unit) + ' on the list</span></div>' +
      '<div class="pad"><div class="seg" role="group" aria-label="What happened">' + acts.map(function (a) { return segBtn('data-act="scanAct" data-v="' + a[0] + '"', scanAct === a[0], a[1]); }).join('') + '</div>';
    if (scanAct === 'discard') h += chips('bkWhy', K ? K.discard : REASONS, 'danger');
    if (scanAct === 'stage') h += chips('bkStage', K.stages);
    if (scanAct === 'discard' || scanAct === 'stage') h += '<input type="text" id="bkNote" placeholder="Note (optional)">';
    if (weighList && L.items.some(function (it) { return sentToFruiting(bagState(it.bag)); }))
      h += '<div class="hint" style="margin-top:8px">Bags sent to fruiting: weigh each block and type its weight next to it (optional).</div>';
    if (scanAct === 'harvest') h += (on('grade') ? '<div class="gradeline"><span>Grade for these bags</span>' + chips('bkGrade', GRADES) + '</div>' : '') +
      '<div class="hint" style="margin-top:8px">Type each bag\'s weight next to it. Bags with no weight stay on the list.</div>';
    if (scanAct === 'check') h += '<div class="hint" style="margin-top:8px">For bags at risk or kept: each one scanned is logged as looked at and clean.</div>';
    if (!scanAct) h += '<div class="hint" style="margin-top:8px">Pick what happened' + (n ? '' : ', then scan the labels one after another') + '.</div>';
    h += '</div>';
    h += n ? '<div class="rows">' + L.items.map(function (it) {
      var end = (scanAct === 'harvest' ? '<input class="bkg" type="number" inputmode="decimal" min="0" step="0.1" placeholder="grams" data-gbag="' + esc(it.bag) + '" value="' + esc(it.g || '') + '" aria-label="Grams for ' + esc(it.bag) + '">' :
                 weighList && sentToFruiting(bagState(it.bag)) ? '<input class="bkg" type="number" inputmode="decimal" min="0" step="1" placeholder="block g" data-wbag="' + esc(it.bag) + '" value="' + esc(it.w || '') + '" aria-label="Block weight for ' + esc(it.bag) + '">' : '') +
                '<button class="x" data-act="scanDel" data-id="' + esc(it.bag) + '" aria-label="Take ' + esc(it.bag) + ' off the list">' + ic('x') + '</button>';
      return row({ title: it.bag, sub: esc(scanItemSub(it.bag)), end: end });
    }).join('') + '</div>' : '<div class="empty"><b>Nothing scanned yet</b>Hold each label in the frame: it goes on this list.</div>';
    if (n) h += '<div class="pad"><button class="btn' + (scanAct === 'discard' ? ' red' : '') + '" data-act="scanSave" disabled>' + ic('check') + '<span></span></button>' +
      '<button class="btn line small" data-act="scanClear">Clear the list</button></div>';
    if (scanLast) h += row({ button: true, attr: 'data-act="bulkUndo" data-id="' + esc(scanLast.id) + '"', icon: 'refresh', title: 'Undo: ' + scanLast.what,
      sub: esc(plural(scanLast.n, 'entry', 'entries') + ', ' + agoText(scanLast.at)) });
    box.innerHTML = h + '</div>';
    ['bkWhy', 'bkStage', 'bkGrade'].forEach(function (g) {
      if (scanPick[g]) [].forEach.call(box.querySelectorAll('[data-pick="' + g + '"]'), function (b) { b.classList.toggle('on', b.dataset.v === scanPick[g]); });
    });
    var nt = $('#bkNote'); if (nt) nt.value = scanNote;
    if (typing) { var ti = box.querySelector(typing); if (ti) ti.focus(); }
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
    prepBatch(c, function (ok, told) {
      if (!ok) { if (!told) { toast(c.batch + ' is not in the tracker - add the batch first'); buzz(); } return; }
      if ((L.items.length && k !== L.kind) || L.items.some(function (x) { return x.bag === c.bag; })) return;   // changed while the tracker was asked
      if (!L.items.length) L.kind = k;
      L.items.unshift({ bag: c.bag, g: '' }); saveScanList();
      if (navigator.vibrate) navigator.vibrate(40);
      toast(c.bag + ' - ' + plural(L.items.length, k ? KINDS[k].unit : 'bag') + ' on the list');
      renderScanList();
      var gi = scanAct === 'harvest' ? $('#bulkBox [data-gbag="' + c.bag + '"]') : scanAct === 'discard' ? $('#bulkBox [data-wbag="' + c.bag + '"]') : null;
      if (gi) gi.focus();
      // what other phones logged on it since this phone last asked the tracker
      if (navigator.onLine && batches[c.batch] && batches[c.batch].status === 'ok' && Date.now() - (lookedAt[c.batch] || 0) > 5 * 60000) {
        lookup(c.batch).then(function (j) { takeLookup(c.batch, j); if (onView('scan')) renderScanList(); }).catch(function () {});
      }
    });
  }
  function scanSave() {
    var L = scanList, unit = L.kind ? KINDS[L.kind].unit : 'bag', tag = uid(), done = 0, skipped = 0, keep = [], last = null, badW = 0;
    var why = scanAct === 'discard' ? picked('bkWhy') : '', stg = scanAct === 'stage' ? picked('bkStage') : '', note = scanNote.trim();
    if (!scanAct || scanAct === 'discard' && !why || scanAct === 'stage' && !stg) return;
    if (scanAct === 'discard' && !confirm((why === 'Used up' || /^Finished/.test(why) ? 'Finish ' : 'Discard ') + plural(L.items.length, unit) + ' as "' + why + '"?')) return;
    L.items.forEach(function (it) {
      var bag = it.bag, cu = isCulture(bag), st = cu ? null : bagState(bag), e;
      if (cu ? unitStatus(bag).done : st.discard) { skipped++; return; }   // finished or discarded meanwhile (maybe on another phone)
      if (scanAct === 'harvest') {
        var g = parseFloat(it.g);
        if (!(g > 0 && g <= 20000)) { keep.push(it); return; }   // no weight typed yet: stays on the list
        e = { bag: bag, type: 'harvest', grams: Math.round(g * 10) / 10, flush: st.harvests.length + 1, grade: on('grade') ? scanPick.bkGrade || '' : '' };
      } else if (scanAct === 'fruiting') {
        if (st.fruiting || st.harvests.length) { skipped++; return; }
        e = { bag: bag, type: 'fruiting' };
      } else if (scanAct === 'fridge') {
        if (st.fruiting || st.harvests.length || st.fridge) { skipped++; return; }
        e = { bag: bag, type: 'fridge' };
      } else if (scanAct === 'pinning') {
        if (st.pinning || st.harvests.length) { skipped++; return; }
        e = { bag: bag, type: 'pinning' };
      } else if (scanAct === 'check') e = { bag: bag, type: 'check', reason: 'Clean' }; else if (scanAct === 'stage') e = { bag: bag, type: 'progress', reason: stg, note: note };
      else {
        var wt = String(it.w || '').trim(), wv = parseFloat(wt), weigh = !!wt && sentToFruiting(st);
        if (weigh && !(wv > 0 && wv <= 20000)) { keep.push(it); badW++; return; }   // a block weight that is not one: stays on the list
        e = { bag: bag, type: 'discard', reason: why, note: note };
        if (weigh) e.block = Math.round(wv * 10) / 10;
      }
      e.bulk = tag; addEvent(e, true); last = e; done++;
    });
    persist(); sync();
    L.items = keep; if (!keep.length) L.kind = ''; saveScanList();
    if (done) { scanLast = { id: tag, n: done, at: Date.now(), what: bulkWhat(last) }; scanPick = {}; scanNote = ''; }
    toast(done ? 'Saved for ' + plural(done, unit) + (skipped ? ', ' + skipped + ' done already' : '') +
                 (badW ? ', ' + badW + ' with a block weight to check left on the list' : keep.length ? ', ' + keep.length + ' without a weight left on the list' : '') :
          badW ? 'Check the block weights: ' + badW + ' left on the list' : skipped ? 'Nothing saved: already done' : 'Type the weights first');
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
                    moveLink: moveLink, renderMoveNote: renderMoveNote,
                    computeAlerts: computeAlerts, loadOverview: loadOverview, loadCult: loadCult, unitStatus: unitStatus,
                    nextFlush: nextFlush, flushGap: flushGap, bagBe: bagBe, activity: activity, lineOf: lineOf, board: board,
                    riskList: riskList, keptOf: keptOf, roomTarget: roomTarget, roomAlerts: roomAlerts, strainsData: strainsData, bagState: bagState,
                    state: function () { return { batches: batches, events: events, cfg: cfg, remote: remote, overview: overview, cult: cult }; } };
  applyTheme();
  applyOverview();
  CULT_KINDS.forEach(function (k) { applyCult(k); });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(function () {});
  updateSyncUi();
  autoRemove();
  // labels.html links here for species defaults (#settings) and back to Substrate (#sub); #agar / #lc / #spawn open those lists;
  // #guide opens the grow guide
  var HASH_KIND = { '#spores': 'SR', '#agar': 'AG', '#lc': 'LC', '#spawn': 'SP' };
  if (HASH_KIND[location.hash]) curKind = HASH_KIND[location.hash];
  show(location.hash === '#settings' ? 'settings' : location.hash === '#sub' ? 'sub' : HASH_KIND[location.hash] ? 'cult' :
       location.hash === '#rooms' && on('rooms') ? 'rooms' : location.hash === '#strains' && on('strains') ? 'strains' : location.hash === '#guide' ? 'guide' : 'home');
  if (movedIn) setTimeout(function () { toast(cfg.device ? 'Settings brought over' : 'Settings brought over. Now name this phone: Settings, top right'); }, 700);
  // check batches scanned offline, then tell the user about any the tracker does not know
  checkBatches(function () { setTimeout(alertMissing, 300); });
  sync();
  loadOverview();
  CULT_KINDS.forEach(function (k) { loadCult(k); });
  loadRooms();
  loadCosts();
})();
