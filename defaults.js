/* MycoQR species defaults - shared by labels.html (fills the form) and the app's Settings (edits them).
   Stored in this browser only (localStorage 'mq_species_defaults'), so edit them on the device you print from. */
(function () {
  'use strict';
  var KEY = 'mq_species_defaults';
  var BUILT_IN = {
    species: [
      { name: "Lion's Mane (H. Erinaceus)", code: 'LM', days: 21, pellets: 'GFG', nutrition: 'Soy Hull', gypsum: 'yes', weight: 1500, flush: 14, leftGap: 7, spawnDays: 18, flushes: 2, flushGap: 14,
        holdWarn: 30, holdMust: 45, fridgeMust: 60, spawnMust: 30, spawnFridge: 90,
        incMin: 21, incMax: 24, fruitMin: 18, fruitMax: 24, rhMin: 85, rhMax: 95 },
      { name: 'King Oyster (P. Eryngii)', code: 'KO', days: 28, pellets: 'GFG', nutrition: 'Soy Hull', gypsum: 'yes', weight: 1500, flush: 14, leftGap: 10, spawnDays: 18, flushes: 1, flushGap: 14,
        holdWarn: 30, holdMust: 45, fridgeMust: 60, spawnMust: 30, spawnFridge: 60,
        incMin: 21, incMax: 27, fruitMin: 15, fruitMax: 20, rhMin: 85, rhMax: 90 },
      { name: 'Reishi (G. Lucidum)', code: 'GL', days: 30, pellets: 'GFG', nutrition: 'Wheat Bran', gypsum: 'yes', weight: 2000, flush: 14, leftGap: 10, spawnDays: 18, flushes: 1, flushGap: 14,
        holdWarn: 60, holdMust: 75, fridgeMust: 90, spawnMust: 45, spawnFridge: 90,
        incMin: 24, incMax: 29, fruitMin: 24, fruitMax: 29, rhMin: 85, rhMax: 95 }
    ],
    nutritionPct: { 'Wheat Bran': 15, 'Soy Hull': 50 }
  };
  var PELLETS = ['GFG', 'MAI'];
  var NUTRITION = ['Wheat Bran', 'Soy Hull', ''];   // '' = none (pellets only)

  function copy(o) { return JSON.parse(JSON.stringify(o)); }
  function load() {
    var d = copy(BUILT_IN), s = null;
    try { s = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
    if (s && s.species) {
      d.species.forEach(function (sp) {
        var mine = s.species.filter(function (x) { return x.name === sp.name; })[0];
        if (mine) ['days', 'pellets', 'nutrition', 'gypsum', 'weight', 'flush', 'leftGap', 'spawnDays', 'flushes', 'flushGap',
                          'holdWarn', 'holdMust', 'fridgeMust', 'spawnMust', 'spawnFridge', 'incMin', 'incMax', 'fruitMin', 'fruitMax', 'rhMin', 'rhMax'].forEach(function (k) { if (mine[k] != null) sp[k] = mine[k]; });
      });
    }
    if (s && s.nutritionPct) Object.keys(d.nutritionPct).forEach(function (k) { if (s.nutritionPct[k] > 0) d.nutritionPct[k] = s.nutritionPct[k]; });
    return d;
  }
  function save(d) { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch (e) {} }
  function reset() { try { localStorage.removeItem(KEY); } catch (e) {} }
  function forSpecies(name) {
    var n = String(name || '').trim().toLowerCase();
    return load().species.filter(function (x) { return x.name.toLowerCase() === n; })[0] || null;
  }
  // Alert timings for a species. Matches on the common name, so the tracker's "Reishi" finds "Reishi (G. Lucidum)".
  // flush = days a bag is expected to keep fruiting; leftGap = days to wait once most of its batch is discarded;
  // spawnDays = days a grain spawn bag takes to fully colonise (inoculation to ready).
  // flushes = harvests a bag usually gives (1 = no second flush); flushGap = first guess at the days from one harvest to the
  // next, used until the farm's own bags show the real gap (owner 2026-12-05: only Lion's Mane reflushes, 2 flushes, gap not known yet).
  // holdWarn / holdMust = days after a substrate bag is ready (inoculation + days, taken as colonised without a scan) that it can wait
  // as stock at room temperature: a heads-up, then it must go to fruiting; fridgeMust = days it can wait in the fridge (owner
  // 2026-12-13: "substrate at room temp for 30D. And in refrigerator for 60 days", heads-up at +30 and must fruit at +45, per
  // species; Reishi from its guide: 60 at room temperature, 90 cold). spawnMust / spawnFridge = days grain spawn can wait once
  // fully colonised, or after going in the fridge, before it must be used (the guides' storage tables).
  // inc / fruit = the room temperature (C) a species wants while colonising / fruiting, rh = fruiting humidity (%): [low, high].
  // First guesses from common growing guides (2026-12-05), for the Rooms page; the owner can change them in Settings.
  function rule(name) {
    var n = String(name || '').split('(')[0].trim().toLowerCase();
    var sp = load().species.filter(function (x) { return x.name.split('(')[0].trim().toLowerCase() === n; })[0];
    return { days: sp ? Number(sp.days) || 0 : 0, flush: sp && sp.flush > 0 ? Number(sp.flush) : 14, leftGap: sp && sp.leftGap > 0 ? Number(sp.leftGap) : 10,
             spawnDays: sp && sp.spawnDays > 0 ? Number(sp.spawnDays) : 18,
             flushes: sp && sp.flushes > 0 ? Number(sp.flushes) : 1, flushGap: sp && sp.flushGap > 0 ? Number(sp.flushGap) : 14,
             holdWarn: num(sp, 'holdWarn', 30), holdMust: num(sp, 'holdMust', 45), fridgeMust: num(sp, 'fridgeMust', 60),
             spawnMust: num(sp, 'spawnMust', 30), spawnFridge: num(sp, 'spawnFridge', 60),
             inc: pair(sp, 'incMin', 'incMax', [20, 27]), fruit: pair(sp, 'fruitMin', 'fruitMax', [16, 26]), rh: pair(sp, 'rhMin', 'rhMax', [85, 95]) };
  }
  function num(sp, k, d) { return sp && sp[k] > 0 ? Number(sp[k]) : d; }
  function pair(sp, lo, hi, d) {
    var a = sp ? Number(sp[lo]) : NaN, b = sp ? Number(sp[hi]) : NaN;
    return a > 0 && b >= a ? [a, b] : d;
  }
  window.MQDefaults = { load: load, save: save, reset: reset, forSpecies: forSpecies, rule: rule, PELLETS: PELLETS, NUTRITION: NUTRITION };
})();
