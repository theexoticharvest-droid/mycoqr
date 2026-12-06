/* MycoQR grow guides: what the team needs to know about each species (Home > Guide). Words and pictures only; app.js draws the
   pages and works out the dates.
   King Trumpet (2026-12-06): written for the farm from the King Oyster guide on mycoqr.com (read 2026-12-06) and the growing
   guides and studies it cites. The stage days, the hold times and the storage times are that guide's. The pictures are drawn
   for MycoQR (no photos copied), in a 120 x 120 box with the ground at y 113, so they line up side by side. */
(function () {
  'use strict';

  var GUIDES = [{
    id: 'KO',
    name: 'King Trumpet',
    aka: 'King oyster',
    latin: 'Pleurotus eryngii',
    species: 'King Oyster (P. Eryngii)',   // the name in defaults.js and on the labels
    tile: 'Timeline, date planner, growing notes',
    intro: 'A thick, white, meaty stem under a small brown cap. Unlike the other oysters it grows upright from the top of the bag, ' +
           'each mushroom on its own stem, not in shelf-like clusters from the sides. King trumpet and king oyster are the same mushroom.',
    // [what, value, small line under it]
    glance: [
      ['Incubation', '20–24 °C', 'while the bags colonise'],
      ['Fruiting room', '12–18 °C', 'it will not pin above 18 °C'],
      ['Humidity', '90–95%', 'higher in the bag while pins form'],
      ['Fresh air', 'CO₂ under 2,000 ppm', 'once the stems are up'],
      ['Light', '12 hours a day', ''],
      ['Spawn rate', '2–5%', 'of the wet substrate weight'],
      ['Substrate', 'Masters mix', 'hardwood sawdust and soy hulls, sterilised'],
      ['Harvests', '1–2 flushes', 'the second is not reliable']
    ],
    // the timeline: day = days from the day the substrate bags are inoculated (day 0); to = the phase of the stretch to the next stage
    stages: [
      { key: 'culture', day: -28, title: 'Agar or LC jar', sub: 'started', art: 'culture', to: 'cult' },
      { key: 'spawn', day: -14, title: 'Grain spawn', sub: 'inoculated from the culture', art: 'grain', to: 'cult' },
      { key: 'bags', day: 0, title: 'Substrate bags', sub: 'inoculated with the grain spawn', art: 'block', to: 'inc' },
      { key: 'fruit', day: 14, title: 'Fully colonised', sub: 'send to fruiting, open the bag', art: 'colonised', to: 'fruit' },
      { key: 'h1', day: 28, title: 'First harvest', sub: '', art: 'harvest1', to: 'fruit' },
      { key: 'h2', day: 42, title: 'Second harvest', sub: 'if the bag flushes again', art: 'harvest2' }
    ],
    phases: { cult: 'Culture and spawn', inc: 'Incubation', fruit: 'Fruiting' },
    // a fully colonised bag can wait this many days before it is opened
    hold: { stage: 'fruit', room: 30, cold: 60 },
    // stage by stage: [title, text]
    steps: [
      ['Culture', 'Start an agar plate or LC jar from a clean culture about four weeks before the bags. A tissue clone keeps its parent\'s ' +
        'genetics; spores give new genetics every time, so germinate them on agar and pick one strain first. About 14 days to be ready for grain.'],
      ['Grain spawn', 'Inoculate the grain from the plate or jar. About 14 days until it is fully colonised.'],
      ['Substrate bags (day 0)', 'Masters mix, sterilised: it is supplemented, so pasteurising is not enough. Spawn at 2–5% of the wet weight. ' +
        'More spawn colonises faster; under 5% can run slowly. Incubate at 20–24 °C.'],
      ['Colonising', 'About 14 days on this timeline. Growers report anything from 10 to 30 days, with the strain, the spawn rate and the room. ' +
        'A fully colonised bag can wait about 30 days at room temperature, or 60 days in the cold, before it is opened.'],
      ['Fruiting', 'Move the bag to the cool fruiting room (12–18 °C) and open it at the top: cut the top off a few centimetres above the ' +
        'substrate, or make a small slit or X. Keep the humidity very high until pins form. While the stems grow, keep the bag top mostly ' +
        'closed: king trumpets want more CO₂ than other oysters at this stage. Then give more fresh air.'],
      ['First harvest (about day 28)', 'Pick while the mushrooms are firm and growth has slowed, before the caps flatten.'],
      ['Second harvest (about day 42)', 'About 14 days after the first, if it comes. It is not reliable, and many growers finish the bag ' +
        'after one flush to keep bacteria away.']
    ],
    // when to pick: the markers 1 and 2 on the picture, and the one left too long
    pick: {
      cap: 'Cap still rounded, its edge turned under: about 2.5–5 cm across.',
      stem: 'Stem thick and firm. It can grow to about 20 cm.',
      late: 'Cap gone flat, or its edge turning up.',
      keep: 'Fresh mushrooms keep about a week in the fridge, in a paper or perforated bag.'
    },
    // what goes wrong: [problem, cause and fix]
    problems: [
      ['No pins', 'The room is above 18 °C, there is too much CO₂, or the bag is not fully colonised yet. A bag that is slow to pin can go in ' +
        'the fridge for 8 hours, still in its bag.'],
      ['Pins stall or dry out', 'The humidity dropped or swung, or a draught hit the top of the bag. Keep the air steady and very humid: ' +
        '95–100% inside the bag while pins form.'],
      ['Thin stems, small caps', 'Too much CO₂ for too long. Give more fresh air once the stems are up.'],
      ['Wide flat caps on short stems', 'Fresh air came too early, before the stems had grown.'],
      ['Brown wet spots on the caps', 'Bacterial blotch, from water sitting on the caps. Mist the air, not the mushrooms, and keep the air ' +
        'moving in the last days before picking.'],
      ['Spores in the room', 'King trumpets drop fewer spores than other oysters, but keep the fruiting room well ventilated.']
    ],
    // how long things keep: [what, room temperature, cold]
    keeps: [
      ['Agar plates', '~30 days', '~90 days'],
      ['Liquid culture', '~60 days', '~120 days'],
      ['Grain spawn', '~30 days', '~60 days'],
      ['Colonised bags', '~30 days', '~60 days'],
      ['Fresh mushrooms', '', '~7 days']
    ],
    source: 'From the King Oyster guide on mycoqr.com (read 6 Dec 2026) and the growing guides and studies it cites. The stage days ' +
            'and keeping times are that guide\'s: your own bags may run faster or slower with the strain and the rooms.'
  }];

  // ---------- pictures ----------
  var N = 0;   // every drawing gets its own ids, so the gradients of two pictures on one page never mix
  function r1(n) { return Math.round(n * 10) / 10; }
  // the same "random" texture every time (mulberry32)
  function rng(seed) {
    return function () {
      seed = seed + 0x6D2B79F5 | 0;
      var t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function shadow(rx, cx) { return '<ellipse cx="' + (cx || 60) + '" cy="113" rx="' + rx + '" ry="3.6" fill="#1d2a1f" opacity=".13"/>'; }
  function lin(id, x2, y2, stops) {
    return '<linearGradient id="' + id + '" x1="0" y1="0" x2="' + x2 + '" y2="' + y2 + '">' + stops.map(function (s) {
      return '<stop offset="' + s[0] + '" stop-color="' + s[1] + '"' + (s[2] != null ? ' stop-opacity="' + s[2] + '"' : '') + '/>';
    }).join('') + '</linearGradient>';
  }

  // the filter-patch bag. Its contents fill the bag from y = top down; fill(id) draws them (clipped to the bag)
  var BAG = 'M34 19 L31 50 Q29.5 55 29.5 62 L29.5 104 Q29.5 110 35.5 110 L84.5 110 Q90.5 110 90.5 104 L90.5 62 Q90.5 55 89 50 L86 19 Z';
  function contents(top) {
    return 'M30.5 ' + (top + 4) + ' C40 ' + (top - 1) + ' 80 ' + (top - 1) + ' 89.5 ' + (top + 4) + ' L89.5 104 Q89.5 109 84.5 109 L35.5 109 Q30.5 109 30.5 104 Z';
  }
  function bag(id, top, fill) {
    var s = '<defs>' + lin(id + 'p', 1, 0, [[0, '#ffffff', .55], [.18, '#ffffff', .12], [.8, '#ffffff', 0], [1, '#9fb1ba', .22]]) +
      '<clipPath id="' + id + 'c"><path d="' + contents(top) + '"/></clipPath></defs>' + shadow(33);
    s += '<path d="' + BAG + '" fill="#dbe4e8" fill-opacity=".38"/>';                      // the plastic behind
    s += '<g clip-path="url(#' + id + 'c)">' + fill(id) + '</g>';                            // what is in the bag
    s += '<path d="' + BAG + '" fill="url(#' + id + 'p)" stroke="#9fb0b8" stroke-width="1.1"/>';   // the plastic in front: sheen and edge
    // folds in the empty top of the bag
    s += '<g fill="none" stroke-linecap="round"><path d="M37 23 Q41 36 35 49 M83 23 Q79 36 85 49 M38 47 Q60 52 82 46" stroke="#ffffff" stroke-width="1.8" opacity=".9"/>' +
      '<path d="M38.4 24 Q42.4 36 36.4 49.6 M81.6 24 Q77.6 36 83.6 49.6 M38.5 48.6 Q60 53.6 81.5 47.6" stroke="#8fa2ab" stroke-width=".7" opacity=".45"/></g>';
    s += '<rect x="33" y="12.5" width="54" height="6.5" rx="1.6" fill="#eef2f3" stroke="#a7b6bd" stroke-width=".9"/>';   // heat seal
    s += '<rect x="47" y="24.5" width="26" height="15" rx="2.2" fill="#fbfbf8" stroke="#c3ccd0" stroke-width=".8"/>' +    // filter patch
      '<path d="M50 28.5h20M50 32h20M50 35.5h20" stroke="#e1e6e8" stroke-width=".8"/>';
    s += '<path d="M34.6 24 Q33 62 33.2 104" fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" opacity=".75"/>';   // shine
    return s;
  }
  // kernels or speckles scattered over the contents' box (the clip trims the edges)
  function scatter(seed, n, y0, colours, rx, ry, rot) {
    var R = rng(seed), s = '';
    for (var i = 0; i < n; i++) {
      var x = 30 + R() * 60, y = y0 + R() * (110 - y0), c = colours[Math.floor(R() * colours.length)];
      var a = rx[0] + R() * (rx[1] - rx[0]), b = ry ? ry[0] + R() * (ry[1] - ry[0]) : a;
      s += rot ? '<ellipse cx="' + r1(x) + '" cy="' + r1(y) + '" rx="' + r1(a) + '" ry="' + r1(b) + '" transform="rotate(' + Math.round(R() * 180) + ' ' + r1(x) + ' ' + r1(y) + ')" fill="' + c + '"/>'
               : '<circle cx="' + r1(x) + '" cy="' + r1(y) + '" r="' + r1(a) + '" fill="' + c + '"/>';
    }
    return s;
  }

  // a king trumpet: stem from its base (bx, by) to the cap (tx, ty), stem width w, cap width cw and height ch.
  // late: an old cap, flat with its edge turning up
  function king(id, bx, by, tx, ty, w, cw, ch, late) {
    // the stem swells a little below the middle, as king trumpet stems do
    var L = by - ty, wb = w * .98, wm = w * 1.22, lean = Math.atan2(tx - bx, L) * 180 / Math.PI;
    var stem = 'M' + r1(bx - wb / 2) + ' ' + by +
      ' C' + r1(bx - wm / 2) + ' ' + r1(by - L * .3) + ' ' + r1(tx - w * .6) + ' ' + r1(ty + L * .4) + ' ' + r1(tx - w / 2) + ' ' + r1(ty + 1.5) +
      ' L' + r1(tx + w / 2) + ' ' + r1(ty + 1.5) +
      ' C' + r1(tx + w * .6) + ' ' + r1(ty + L * .4) + ' ' + r1(bx + wm / 2) + ' ' + r1(by - L * .3) + ' ' + r1(bx + wb / 2) + ' ' + by + ' Z';
    var s = '<path d="' + stem + '" fill="url(#' + id + 's)" stroke="#cdbfa6" stroke-width=".7"/>';
    // a fine line down the stem, the cap's shadow, and the gills running down from under the cap
    s += '<path d="M' + r1(tx - w * .12) + ' ' + r1(ty + L * .22) + ' Q' + r1((tx + bx) / 2 - w * .2) + ' ' + r1(ty + L * .55) + ' ' + r1(bx - w * .12) + ' ' + r1(by - 4) +
         '" fill="none" stroke="#e3d7c2" stroke-width=".8" opacity=".9"/>';
    s += '<ellipse cx="' + r1(tx) + '" cy="' + r1(ty + 2.6) + '" rx="' + r1(w * .5) + '" ry="1.8" fill="#bda98a" opacity=".35"/>';
    var gl = '', gd = Math.max(5, L * .17);
    for (var g = -2; g <= 2; g++) {
      var gx = tx + g * w * .17;
      gl += 'M' + r1(gx) + ' ' + r1(ty + 2) + ' Q' + r1(gx + g * .5) + ' ' + r1(ty + gd * .6) + ' ' + r1(gx + g * .9) + ' ' + r1(ty + gd);
    }
    s += '<path d="' + gl + '" fill="none" stroke="#d3c4aa" stroke-width=".55" stroke-linecap="round" opacity=".9"/>';
    var c = '<g transform="rotate(' + r1(lean * .8) + ' ' + r1(tx) + ' ' + r1(ty) + ')">';
    if (late) {   // flat, wider, the edge up and wavy, paler
      c += '<path d="M' + r1(tx - cw / 2) + ' ' + r1(ty - ch * .55) + ' Q' + r1(tx - cw * .32) + ' ' + r1(ty - ch * .2) + ' ' + r1(tx - cw * .18) + ' ' + r1(ty - ch * .42) +
           ' Q' + r1(tx) + ' ' + r1(ty - ch * .62) + ' ' + r1(tx + cw * .2) + ' ' + r1(ty - ch * .4) + ' Q' + r1(tx + cw * .34) + ' ' + r1(ty - ch * .22) + ' ' + r1(tx + cw / 2) + ' ' + r1(ty - ch * .6) +
           ' Q' + r1(tx + cw * .42) + ' ' + r1(ty + ch * .25) + ' ' + r1(tx) + ' ' + r1(ty + ch * .32) + ' Q' + r1(tx - cw * .42) + ' ' + r1(ty + ch * .25) + ' ' + r1(tx - cw / 2) + ' ' + r1(ty - ch * .55) + ' Z" fill="url(#' + id + 'o)" stroke="#8d7458" stroke-width=".8"/>';
      c += '<path d="M' + r1(tx - cw * .4) + ' ' + r1(ty + ch * .05) + ' Q' + r1(tx) + ' ' + r1(ty + ch * .38) + ' ' + r1(tx + cw * .4) + ' ' + r1(ty + ch * .05) + '" fill="none" stroke="#e8dcc6" stroke-width="1.6" opacity=".9"/>';
    } else {      // a firm dome, its edge turned under
      c += '<path d="M' + r1(tx - cw / 2) + ' ' + r1(ty + 1.2) +
           ' C' + r1(tx - cw / 2) + ' ' + r1(ty - ch * .95) + ' ' + r1(tx - cw * .24) + ' ' + r1(ty - ch) + ' ' + r1(tx) + ' ' + r1(ty - ch) +
           ' C' + r1(tx + cw * .24) + ' ' + r1(ty - ch) + ' ' + r1(tx + cw / 2) + ' ' + r1(ty - ch * .95) + ' ' + r1(tx + cw / 2) + ' ' + r1(ty + 1.2) +
           ' Q' + r1(tx) + ' ' + r1(ty + ch * .42) + ' ' + r1(tx - cw / 2) + ' ' + r1(ty + 1.2) + ' Z" fill="url(#' + id + 'k)" stroke="#6f5038" stroke-width=".7"/>';
      // the pale gills just under the rim, and a soft shine on the cap
      c += '<path d="M' + r1(tx - cw * .42) + ' ' + r1(ty + 1.6) + ' Q' + r1(tx) + ' ' + r1(ty + ch * .36) + ' ' + r1(tx + cw * .42) + ' ' + r1(ty + 1.6) + '" fill="none" stroke="#efe5d3" stroke-width="1.4" opacity=".85"/>';
      c += '<ellipse cx="' + r1(tx - cw * .17) + '" cy="' + r1(ty - ch * .58) + '" rx="' + r1(cw * .17) + '" ry="' + r1(ch * .2) + '" fill="#ffffff" opacity=".28" transform="rotate(-14 ' + r1(tx - cw * .17) + ' ' + r1(ty - ch * .58) + ')"/>';
    }
    return s + c + '</g>';
  }
  function kingDefs(id) {
    // the cap: darker in the middle, paler to the rim
    return lin(id + 's', 1, 0, [[0, '#fffdf7'], [.55, '#f4ecdf'], [1, '#dccfb8']]) +
      '<radialGradient id="' + id + 'k" cx=".5" cy=".15" r=".95"><stop offset="0" stop-color="#7c5637"/><stop offset=".55" stop-color="#96693f"/>' +
      '<stop offset="1" stop-color="#b48c62"/></radialGradient>' +
      lin(id + 'o', 0, 1, [[0, '#c7ab8b'], [1, '#a78a6b']]);
  }
  // the white of a colonised block: soft, cotton-like patches and a few specks of the mix showing through
  function cotton(seed, y0, aged) {
    return scatter(seed, 95, y0, aged ? ['#e9dec5', '#eee6d4', '#e4d8bd'] : ['#eeeae1', '#f2efe8', '#e9e4d9'], [1.6, 3.4], [1.2, 2.4], true) +
      scatter(seed + 1, 34, y0, aged ? ['#cfb68e', '#d9c4a0'] : ['#d9c8a9', '#e1d2b6'], [.35, .7]);
  }
  // a colonised block cut open at the top, for the harvest pictures: its plastic, the block, then the mushrooms on top
  function block(id, aged, mushrooms) {
    var face = aged ? '#f1e8d3' : '#f7f4ec', topc = aged ? '#f6efdd' : '#fcfaf5';
    var FACE = 'M30.5 68 L89.5 68 L89.5 104 Q89.5 109 84.5 109 L35.5 109 Q30.5 109 30.5 104 Z';
    var s = '<defs>' + kingDefs(id) + lin(id + 'p', 1, 0, [[0, '#ffffff', .5], [.2, '#ffffff', .1], [.8, '#ffffff', 0], [1, '#9fb1ba', .22]]) +
      lin(id + 'f', 1, 0, [[0, '#ffffff', 0], [.75, '#ffffff', 0], [1, '#b9ab90', .22]]) +
      '<clipPath id="' + id + 'c"><path d="' + FACE + '"/></clipPath></defs>' + shadow(33);
    s += '<path d="M29.5 60 L90.5 60 L90.5 104 Q90.5 110 84.5 110 L35.5 110 Q29.5 110 29.5 104 Z" fill="#dbe4e8" fill-opacity=".4"/>';   // plastic behind
    s += '<path d="' + FACE + '" fill="' + face + '"/>';                                                                                  // block, front face
    s += '<g clip-path="url(#' + id + 'c)">' + cotton(aged ? 71 : 17, 69, aged) + '</g><path d="' + FACE + '" fill="url(#' + id + 'f)"/>';
    s += '<ellipse cx="60" cy="68" rx="29.5" ry="4.6" fill="' + topc + '" stroke="#e3dbc9" stroke-width=".6"/>';                           // block, top
    s += mushrooms;
    s += '<path d="M29.5 60 Q36 62.5 42 60.6 Q50 63 58 60.4 Q66 62.8 74 60.5 Q82 62.6 90.5 60 L90.5 104 Q90.5 110 84.5 110 L35.5 110 Q29.5 110 29.5 104 Z" ' +
         'fill="url(#' + id + 'p)" stroke="#9fb0b8" stroke-width="1.1"/>';                                                                   // plastic in front, cut edge
    s += '<path d="M33 66 Q32.8 86 33.2 104" fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" opacity=".75"/>';
    return s;
  }

  var ART = {
    // an agar plate grown out, and an LC jar with its cloud of mycelium
    culture: function (id) {
      var s = '<defs>' + lin(id + 'g', 1, 0, [[0, '#ffffff', .65], [.25, '#ffffff', .15], [.85, '#ffffff', .05], [1, '#9fb1ba', .3]]) +
        lin(id + 'l', 0, 1, [[0, '#f6ead0'], [1, '#ecd7a8']]) + '</defs>';
      s += shadow(20, 89) + shadow(36, 46);
      // the jar (behind the plate)
      s += '<rect x="71" y="52" width="36" height="58" rx="7" fill="#dfe8ec" fill-opacity=".5"/>';
      s += '<path d="M72 66 Q89 63.4 106 66 L106 103 Q106 109 100 109 L78 109 Q72 109 72 103 Z" fill="url(#' + id + 'l)"/>';            // broth
      s += '<ellipse cx="89" cy="65.6" rx="17" ry="2.2" fill="#fbf3e1"/>';
      s += '<path d="M75 108 Q73.5 100 78.5 97.5 Q80 91 86.5 92.5 Q90 87.6 95.5 91.6 Q102 91 102.6 97.6 Q106 101 104 108 Z" fill="#fbfaf6"/>' +   // mycelium
        '<path d="M79 98 Q83 95 86.5 96.5 M89 93 Q92 95 93.5 99 M97 95.5 Q99 98 98 101" fill="none" stroke="#ece5d6" stroke-width=".9"/>' +
        '<circle cx="84" cy="85" r="1.3" fill="#fbfaf6" opacity=".9"/><circle cx="93" cy="81" r="1" fill="#fbfaf6" opacity=".8"/><circle cx="89.5" cy="75" r=".8" fill="#fbfaf6" opacity=".7"/>';
      s += '<rect x="71" y="52" width="36" height="58" rx="7" fill="url(#' + id + 'g)" stroke="#9fb0b8" stroke-width="1.1"/>';               // glass
      s += '<path d="M75 58 Q74.2 82 75 104" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" opacity=".8"/>';
      s += '<rect x="74" y="45.5" width="30" height="7.5" rx="1.5" fill="#e7edf0" stroke="#9fb0b8" stroke-width=".9"/>' +                 // thread
        '<path d="M75 48h28M75 50.5h28" stroke="#c4d0d5" stroke-width=".7"/>';
      s += '<rect x="72" y="36" width="34" height="11" rx="2.6" fill="#87929a"/><rect x="72" y="36" width="34" height="3.6" rx="1.8" fill="#a3adb3"/>' +   // lid
        '<ellipse cx="82" cy="37" rx="4.6" ry="1.5" fill="#f4f4f1" stroke="#c9ced1" stroke-width=".6"/><circle cx="96" cy="37.2" r="1.6" fill="#e9ecec"/>';
      // the plate, in front
      s += '<path d="M9.5 91 L9.5 96 A36.5 11.6 0 0 0 82.5 96 L82.5 91" fill="#e4ecef" stroke="#9fb0b8" stroke-width="1"/>';
      s += '<ellipse cx="46" cy="91" rx="36.5" ry="11.6" fill="#eef3f4" stroke="#9fb0b8" stroke-width="1"/>';
      s += '<ellipse cx="46" cy="91.6" rx="33.4" ry="9.9" fill="#f0dcae"/>';                                                                   // agar
      s += '<ellipse cx="46" cy="91.6" rx="27.5" ry="8.1" fill="#ffffff" opacity=".55"/><ellipse cx="46" cy="91.6" rx="23" ry="6.7" fill="#fdfcf8"/>' +
        '<ellipse cx="46" cy="91.4" rx="10" ry="2.9" fill="#ffffff"/>';
      var R = rng(5), st = '';
      for (var i = 0; i < 22; i++) {   // the mycelium's fans
        var a = i / 22 * Math.PI * 2 + R() * .2, r = 18 + R() * 8;
        st += 'M' + r1(46 + Math.cos(a) * 8) + ' ' + r1(91.5 + Math.sin(a) * 2.4) + 'L' + r1(46 + Math.cos(a) * r) + ' ' + r1(91.5 + Math.sin(a) * r * .295);
      }
      s += '<path d="' + st + '" stroke="#efe9da" stroke-width=".8" opacity=".9"/>';
      s += '<path d="M14 87.4 Q30 80.6 52 80.2" fill="none" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round" opacity=".9"/>';   // shine on the lid
      return s;
    },
    // grain spawn, just inoculated: brown kernels (a smaller bag)
    grain: function (id) {
      return '<g transform="translate(60 112) scale(.86) translate(-60 -112)">' + bag(id, 60, function () {
        return '<rect x="28" y="54" width="64" height="58" fill="#8e5f33"/>' +
          scatter(11, 170, 54, ['#c08a52', '#a8743f', '#8a5a2e', '#d39d62', '#b37b45', '#9c6a38'], [2, 2.9], [1.3, 1.8], true) +
          scatter(12, 70, 54, ['#f1d2a2'], [.35, .6]);
      }) + '</g>';
    },
    // a substrate bag on day 0: brown mix with the white grain spawn through it
    block: function (id) {
      return bag(id, 56, function () {
        return '<rect x="28" y="50" width="64" height="62" fill="#b07f4b"/>' +
          scatter(21, 330, 50, ['#8a5c30', '#c99a63', '#9e6d3a', '#d8b07a', '#a9783f'], [.45, 1.1]) +
          scatter(22, 30, 54, ['#f6f1e4', '#ece3cf'], [1.8, 2.6], [1.2, 1.7], true);
      });
    },
    // fully colonised: white all through
    colonised: function (id) {
      return bag(id, 56, function () {
        return '<rect x="28" y="50" width="64" height="62" fill="#f6f3eb"/>' + cotton(31, 52) +
          '<rect x="78" y="50" width="14" height="62" fill="#c9bfa9" opacity=".16"/>';
      });
    },
    // the first flush: five firm king trumpets on the block
    harvest1: function (id) {
      return block(id, false,
        king(id, 49, 67, 47, 37, 8, 12.5, 6) + king(id, 71, 67, 73, 39, 8.5, 13, 6) +
        king(id, 41, 70, 35, 43, 10, 15, 7) + king(id, 79, 70, 85, 41, 10, 15, 7) + king(id, 60, 71, 60, 29, 12, 18, 8));
    },
    // the second flush: fewer and smaller, on an older block
    harvest2: function (id) {
      return block(id, true,
        '<ellipse cx="51" cy="67.4" rx="3.4" ry="1.1" fill="#d9c7a2"/><ellipse cx="70" cy="68.4" rx="3" ry="1" fill="#d9c7a2"/>' +
        king(id, 46, 69, 43, 46, 9, 13, 6) + king(id, 77, 69, 80, 49, 8, 12, 5.5) + king(id, 62, 70, 63, 39, 10.5, 15, 7));
    },
    // When to pick: one at the right time, with markers 1 (cap) and 2 (stem), and one left too long
    ready: function (id) {
      return '<defs>' + kingDefs(id) + '</defs>' + shadow(18) + king(id, 60, 111, 60, 44, 20, 32, 14) +
        mark(88, 34, '1', 75, 40) + mark(90, 80, '2', 71, 80);
    },
    late: function (id) {
      return '<defs>' + kingDefs(id) + '</defs>' + shadow(18) + king(id, 60, 111, 60, 52, 18, 46, 13, true);
    },
    // the Home tile: two king trumpets
    tile: function (id) {
      return '<defs>' + kingDefs(id) + '</defs>' + king(id, 44, 108, 40, 52, 17, 26, 12) + king(id, 70, 110, 74, 34, 21, 32, 15);
    }
  };
  // a numbered marker with a short line to what it points at
  function mark(x, y, n, toX, toY) {
    return '<path d="M' + toX + ' ' + toY + ' L' + x + ' ' + y + '" stroke="#1f6b3a" stroke-width="1.2"/><circle cx="' + toX + '" cy="' + toY + '" r="1.8" fill="#1f6b3a"/>' +
      '<circle cx="' + x + '" cy="' + y + '" r="7" fill="#1f6b3a"/><text x="' + x + '" y="' + (y + 3.4) + '" text-anchor="middle" font-size="9.5" font-weight="700" ' +
      'font-family="system-ui, sans-serif" fill="#ffffff">' + n + '</text>';
  }
  function art(name, cls) {
    var f = ART[name]; if (!f) return '';
    var id = 'ga' + (++N) + '-';
    return '<svg class="gart' + (cls ? ' ' + cls : '') + '" viewBox="0 0 120 120" aria-hidden="true">' + f(id) + '</svg>';
  }

  window.MQGuide = {
    list: GUIDES,
    get: function (id) { return GUIDES.filter(function (g) { return g.id === id; })[0] || null; },
    art: art
  };
})();
