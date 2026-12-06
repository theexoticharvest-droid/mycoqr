/* MycoQR labels and the print queue - shared by the app (Send to Print), labels.html (preview + Send to Print)
   and print.html (prints everything queued). Label looks: labelkit.css. Drawing a label needs vendor/qrcode.js.

   Queue item: { id, kind: 'SUB' | 'SP' | 'LC' | 'AG' | 'PK', batch, n (bags / jars / plates in the batch), units: [1, 2, ...], at, data }
     SUB data: header, species, inoc, days, spawn, recipeShort, weight, code   (substrate bag, MQR1 QR)
     SP  data: species, inoc, days, parent, gen, grain, weight                 (grain spawn bag, MQR2 QR)
     LC  data: species, inoc, recipe                                           (LC jar, MQR2 QR)
     AG  data: species, inoc, recipe (the medium)                              (agar plate, MQR2 QR)
     PK  data: name, date (harvested), weight (text), cold, company, tm, phone (mushroom pack sticker, no QR;
               batch = the mushroom name, n = units.length = how many stickers; the Delivery sticker maker's design)
   SUB, SP and PK print on bag-label sheets (12 or 10 per A4), LC and AG on the small-label sheets (44 per A4).
   Everything is kept in this browser only (localStorage): send and print on the same computer. */
(function () {
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var QKEY = 'mq_print_queue', DONE = 'mq_print_done', CFG = 'mq_print';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function pad(n) { n = String(n); return n.length < 2 ? '0' + n : n; }
  function clean(s) { return String(s == null ? '' : s).replace(/\|/g, '/').trim(); }
  function day(iso, plus) {
    var p = String(iso || '').split('-'); if (p.length !== 3) return null;
    return new Date(+p[0], +p[1] - 1, +p[2] + (plus || 0));
  }
  function longDate(iso, plus) { var d = day(iso, plus); return d ? d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear() : ''; }
  function shortDate(iso) { var d = day(iso); return d ? d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + String(d.getFullYear()).slice(2) : ''; }
  function load(k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }
  function store(k, v) { localStorage.setItem(k, JSON.stringify(v)); }
  // the line at the top of bag labels (set on the Labels page)
  function company() { return load('mq_label_form', {}).company || 'TheFungiCompany'; }
  function qrSvg(payload, cell, margin) {
    qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
    var qr = qrcode(0, 'M'); qr.addData(payload, 'Byte'); qr.make();
    return qr.createSvgTag({ cellSize: cell, margin: margin, scalable: true });
  }
  // "Lion's Mane (H. Erinaceus)" -> ["Lion's Mane", "H. Erinaceus"]; the latin name from the species defaults when missing
  function speciesParts(s, lookup) {
    s = String(s || '');
    var common = s.split('(')[0].trim(), latin = (s.split('(')[1] || '').replace(')', '').trim();
    if (!latin && lookup && window.MQDefaults) {
      var d = MQDefaults.load().species.filter(function (x) { return x.name.split('(')[0].trim().toLowerCase() === common.toLowerCase(); })[0];
      if (d) latin = (d.name.split('(')[1] || '').replace(')', '').trim();
    }
    return [common, latin];
  }
  // "White Proso Millet" -> "WPM"; one word stays as it is
  function grainShort(g) {
    var w = String(g || '').trim().split(/\s+/).filter(Boolean);
    return w.length > 1 ? w.map(function (x) { return x[0]; }).join('').toUpperCase() : String(g || '').trim();
  }

  // ---------- bag labels: substrate (SUB) and grain spawn (SP) ----------
  function bagLabel(it, k) {
    var d = it.data || {}, n = it.n, unit = it.batch + '-' + pad(k);
    var sp = speciesParts(d.species, it.kind === 'SP'), head, rows, write, payload, code;
    if (it.kind === 'SP') {
      code = it.batch.split('-')[1] || '';
      head = '<span>' + esc(company()) + '</span><span><b>GRAIN SPAWN</b> - bag ' + k + ' of ' + n + '</span>';
      var grainTxt = grainShort(d.grain) + (d.weight ? ', ' + d.weight + ' g' : '');
      rows = '<tr><td>Inoculated</td><td>' + esc(longDate(d.inoc)) + '</td></tr>' +
             '<tr><td>Ready from</td><td>' + esc(d.days ? longDate(d.inoc, d.days) + ' (+' + d.days + ' d)' : '-') + '</td></tr>' +
             '<tr><td>From</td><td>' + esc(d.parent || '-') + '</td></tr>' +
             '<tr><td>Generation</td><td>' + esc(d.gen || '-') + '</td></tr>' +
             '<tr><td>Grain</td><td>' + esc(grainTxt || '-') + '</td></tr>';
      write = '<div>Shaken (date)</div><div>Used (date)</div>';
      payload = ['MQR2', 'SP', unit, n, clean(d.species), d.inoc, d.days || 0, clean(d.parent), clean(d.gen)].join('|');
    } else {
      code = d.code || (it.batch.match(/^[A-Z]+/) || [''])[0];
      head = '<span>' + esc(d.header || company()) + '</span><span>Substrate bag ' + k + ' of ' + n + '</span>';
      rows = '<tr><td>Inoculated</td><td>' + longDate(d.inoc) + '</td></tr>' +
             '<tr><td>Fruiting from</td><td>' + longDate(d.inoc, d.days) + ' (+' + (d.days || 0) + ' d)</td></tr>' +
             '<tr><td>Spawn</td><td>' + esc(d.spawn) + '</td></tr>' +
             '<tr><td>Substrate</td><td class="wrap">' + esc(d.recipeShort) + '</td></tr>' +
             (d.weight ? '<tr><td>Substrate wt</td><td>' + d.weight + ' g</td></tr>' : '');
      // write-in boxes: one harvest, or two flushes for Lion's Mane (the only one that gives a second)
      write = /lion/i.test(d.species) ? '<div>Flush 1 (g)</div><div>Flush 2 (g)</div>' : '<div>Harvest (g)</div>';
      // read by the MycoQR app: MQR1|bag id|bag count|species|inoculation|days to fruiting|spawn
      payload = ['MQR1', unit, n, clean(d.species), d.inoc, d.days || 0, clean(d.spawn)].join('|');
    }
    return '<div class="label"><div class="head">' + head + '</div>' +
      '<div class="body"><div class="left"><div class="info">' +
        '<div class="sp"><div class="code">' + esc(code) + '</div><div class="name">' + esc(sp[0]) + (sp[1] ? '<small>' + esc(sp[1]) + '</small>' : '') + '</div></div>' +
        '<div class="bagid' + (unit.length > 13 ? ' long' : '') + '">' + esc(it.batch + '-') + '<b>' + pad(k) + '</b></div>' +
        '<table>' + rows + '</table>' +
        '</div><div class="write">' + write + '</div></div>' +
      '<div class="qr">' + qrSvg(payload, 4, 8) + '</div></div></div>';
  }
  // ---------- small labels: LC jars and agar plates (same sheet, 44 per A4) ----------
  function jarLabel(it, k) {
    var d = it.data || {}, unit = it.batch + '-' + pad(k), code = (it.batch.split('-')[1] || '').slice(0, 3);
    var ag = it.kind === 'AG', tag = ag ? 'AG' : 'LC';
    // MQR2|kind|unit|count|species|start|days|parent|gen; days / parent / gen come from the tracker
    var payload = ['MQR2', tag, unit, it.n, clean(d.species), d.inoc, '', '', ''].join('|');
    // a plate shows its medium short ("MEA"), a jar its recipe
    var what = ag ? String(d.recipe || '').split('(')[0].trim() : d.recipe || '';
    return '<div class="label"><div class="qr">' + qrSvg(payload, 2, 2) + '</div>' +
      '<div class="txt"><div class="code"><b>' + tag + '</b><span>' + esc(code) + ' ' + esc(String(d.species || '').split('(')[0].trim()) + '</span></div>' +
      '<div class="id">' + esc(it.batch) + '-<em>' + pad(k) + '</em></div>' +
      '<div class="small">' + esc(shortDate(d.inoc)) + ' - ' + (ag ? 'plate ' : 'jar ') + k + '/' + it.n + '</div>' +
      '<div class="small">' + esc(what) + '</div></div></div>';
  }
  // ---------- pack stickers (PK): mushroom name, harvest date, company and phone - black only, Poppins ----------
  // The same design as the Delivery sticker maker (Company Systems\Delivery\sticker-delivery-HoReCa), on a bag-label
  // space so pack stickers fill the bag-label sheets. The name shrinks to fit the width: fitPack() after drawing.
  var PACK_DEF = { company: 'THE FUNGI COMPANY', tm: true, phone: '+91 80740 49205', cold: false };
  var PACK_NAMES = ['King Trumpet', 'Lion’s Mane', 'Shiitake', 'Shimeji', 'Enoki', 'Grey Oyster', 'Pink Oyster'];
  function packLabel(it) {
    var d = it.data || {}, name = String(d.name || it.batch || 'Mushroom').trim().toUpperCase();
    var extra = [d.weight ? 'Net wt ' + String(d.weight).trim() : '', d.cold ? 'Keep at 2–4 °C' : ''].filter(Boolean).join('  ·  ');
    var brand = String(d.company || '').trim().toUpperCase();
    return '<div class="label pk"><div class="top">' +
      '<div class="nm">' + esc(name) + '</div>' +
      '<div class="hv">Harvested <b>' + esc(longDate(d.date) || '-') + '</b></div>' +
      (extra ? '<div class="ex">' + esc(extra) + '</div>' : '') + '</div>' +
      '<div class="foot">' + (brand ? '<b>' + esc(brand) + (d.tm ? '<sup>™</sup>' : '') + '</b>' : '<span></span>') +
      '<span>' + esc(String(d.phone || '').trim()) + '</span></div></div>';
  }
  // shrink long mushroom names to the label's width; needs the sheets on the page (and again once the font has loaded)
  function fitPack(root) {
    Array.prototype.forEach.call((root || document).querySelectorAll('.pk .nm'), function (el) {
      el.style.fontSize = '';
      var size = parseFloat(getComputedStyle(el).fontSize), min = size * 0.3;
      while (el.scrollWidth > el.clientWidth + 0.5 && size > min) { size *= 0.95; el.style.fontSize = size.toFixed(2) + 'px'; }
    });
  }
  function packCfg() { var c = load('mq_pack', {}), out = {}; for (var k in PACK_DEF) out[k] = k in c ? c[k] : PACK_DEF[k]; out.name = c.name || PACK_NAMES[0]; out.weight = c.weight || ''; return out; }

  var STOCK = {
    bags: { kinds: ['SUB', 'SP', 'PK'], name: 'Bag labels', what: 'substrate and spawn bags, pack stickers' },
    jars: { kinds: ['LC', 'AG'], name: 'Small labels', what: 'LC jars and agar plates' }
  };
  function stockOf(kind) { return kind === 'LC' || kind === 'AG' ? 'jars' : 'bags'; }
  function perPage(stock) { return stock === 'jars' ? 44 : (cfg().per === 10 ? 10 : 12); }
  // A4 sheets for a list of labels [{item, k}]; every print starts on a new sheet (used sheets can't go back in)
  function sheets(stock, list) {
    var per = perPage(stock), out = '', slot = 0, open = false;
    function cell(html) {
      if (slot % per === 0) { if (open) out += '</div>'; out += '<div class="sheet ' + stock + (stock === 'bags' ? ' r' + per / 2 : '') + '">'; open = true; }
      slot++;
      out += stock === 'jars' ? '<div class="cell">' + html + '</div>' : (html || '<div class="blank"></div>');
    }
    list.forEach(function (x) { cell(stock === 'jars' ? jarLabel(x.item, x.k) : x.item.kind === 'PK' ? packLabel(x.item) : bagLabel(x.item, x.k)); });
    return out + (open ? '</div>' : '');
  }

  // ---------- the queue ----------
  function cfg() { var c = load(CFG, null) || { per: String(load('mq_label_form', {}).per) === '10' ? 10 : 12 }; delete c.pos; return c; }
  // a batch's labels sent again replace the ones waiting; pack stickers are never merged (each Add is its own line)
  function keyOf(it) { return it.kind === 'PK' ? 'PK|' + (it.id || '') : it.kind + '|' + it.batch + '|' + it.units.join(','); }
  function list() { return load(QKEY, []); }
  // add (or, if the same labels are already waiting, refresh) an item; -> {replaced, labels}
  function add(it) {
    var q = list(), key = keyOf(it), at = -1;
    q.forEach(function (x, i) { if (keyOf(x) === key) at = i; });
    it.id = at >= 0 ? q[at].id : Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    it.at = new Date().toISOString();
    if (at >= 0) q[at] = it; else q.push(it);
    store(QKEY, q);
    return { replaced: at >= 0, labels: it.units.length };
  }
  function waiting() { return list().reduce(function (s, x) { return s + x.units.length; }, 0); }
  // Send to Print opens the Print tab in its own browser tab (named, so it is reused, never a second one).
  // Once this page has opened it, later sends leave you where you are: the Print tab picks them up by itself.
  // show = switch to it even when it is already open (Home > Print).
  // -> 'opened', 'open' (already open, updated in the background) or '' (blocked by the browser)
  var printWin = null;
  function open(show) {
    if (!show && printWin && !printWin.closed) return 'open';
    printWin = window.open('print.html', 'mycoqr-print');
    if (!printWin) return '';
    try { printWin.focus(); } catch (e) {}
    return 'opened';
  }
  function units(n) { var u = []; for (var i = 1; i <= n; i++) u.push(i); return u; }

  window.MQLabels = { esc: esc, pad: pad, bagLabel: bagLabel, jarLabel: jarLabel, packLabel: packLabel, fitPack: fitPack, sheets: sheets, perPage: perPage,
                      STOCK: STOCK, stockOf: stockOf, longDate: longDate, speciesParts: speciesParts, PACK_NAMES: PACK_NAMES };
  window.MQPrint = { list: list, add: add, waiting: waiting, open: open, units: units, cfg: cfg,
                     packCfg: packCfg, savePackCfg: function (c) { store('mq_pack', c); },
                     saveCfg: function (c) { store(CFG, c); }, saveList: function (q) { store(QKEY, q); },
                     done: function () { return load(DONE, []); }, saveDone: function (d) { store(DONE, d.slice(0, 30)); } };
})();
