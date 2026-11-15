/* MycoQR species defaults - shared by labels.html (fills the form) and the app's Settings (edits them).
   Stored in this browser only (localStorage 'mq_species_defaults'), so edit them on the device you print from. */
(function () {
  'use strict';
  var KEY = 'mq_species_defaults';
  var BUILT_IN = {
    species: [
      { name: "Lion's Mane (H. Erinaceus)", code: 'LM', days: 21, pellets: 'GFG', nutrition: 'Soy Hull', gypsum: 'yes', weight: 1500 },
      { name: 'King Oyster (P. Eryngii)', code: 'KO', days: 28, pellets: 'GFG', nutrition: 'Soy Hull', gypsum: 'yes', weight: 1500 },
      { name: 'Reishi (G. Lucidum)', code: 'GL', days: 30, pellets: 'GFG', nutrition: 'Wheat Bran', gypsum: 'yes', weight: 2000 }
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
        if (mine) ['days', 'pellets', 'nutrition', 'gypsum', 'weight'].forEach(function (k) { if (mine[k] != null) sp[k] = mine[k]; });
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
  window.MQDefaults = { load: load, save: save, reset: reset, forSpecies: forSpecies, PELLETS: PELLETS, NUTRITION: NUTRITION };
})();
