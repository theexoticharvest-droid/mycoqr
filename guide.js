/* MycoQR grow guides: what the team needs to know about each species (Home > Guide), in the owner's order (2026-12-07). Words
   and pictures only; app.js draws the pages and works out the dates.
   Written for the farm from the growing guides on mycoqr.com (King Trumpet read 2026-12-06; Lion's Mane, Shiitake, Chestnut and
   Reishi read 2026-12-07) and the guides and studies they cite. mycoqr.com has no Black Pearl guide: that one is from the growing
   sheets of Field & Forest Products and North Spore (read 2026-12-07), on the king trumpet calendar. The stage days, hold times and
   storage times are those sources'. The planners use these days, not the ones in Settings (owner 2026-12-07: "follow guide for
   now, we'll change in future"). The pictures are drawn for MycoQR (no photos copied), in a 120 x 120 box with the ground at
   y 113, so they line up side by side. */
(function () {
  'use strict';

  // Every guide has:
  //   glance   [what, value, small line under it]
  //   stages   the timeline. day = days from the day the substrate bags are inoculated (day 0); to = the phase of the stretch to the
  //            next stage; art = its picture
  //   hold     how long a bag that is ready to fruit can wait: room = days at room temperature (0 = open it straight away),
  //            cold = days in the cold; what = what waits (a fully colonised bag unless said); note = one more line
  //   steps    stage by stage [title, text]
  //   pick     marks = what the markers 1 and 2 on the "pick now" picture show; late = the one left too long; keep = after picking
  //   problems [problem, cause and fix]
  //   keeps    how long things keep [what, room temperature, cold]; keepNote = a line under the table
  var PHASES = { cult: 'Culture and spawn', inc: 'Incubation', fruit: 'Fruiting' };
  function culture(day) { return { key: 'culture', day: day, title: 'Agar or LC jar', sub: 'started', art: 'culture', to: 'cult' }; }
  function spawn(day) { return { key: 'spawn', day: day, title: 'Grain spawn', sub: 'inoculated from the culture', art: 'grain', to: 'cult' }; }
  var BAGS = { key: 'bags', day: 0, title: 'Substrate bags', sub: 'inoculated with the grain spawn', art: 'block', to: 'inc' };

  var GUIDES = [{
    id: 'KO',
    name: 'King Trumpet',
    aka: 'King oyster',
    latin: 'Pleurotus eryngii',
    species: 'King Oyster (P. Eryngii)',   // the name in defaults.js and on the labels
    intro: 'A thick, white, meaty stem under a small brown cap. Unlike the other oysters it grows upright from the top of the bag, ' +
           'each mushroom on its own stem, not in shelf-like clusters from the sides. King trumpet and king oyster are the same mushroom.',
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
    stages: [
      culture(-28), spawn(-14), BAGS,
      { key: 'fruit', day: 14, title: 'Fully colonised', sub: 'send to fruiting, open the bag', art: 'colonised', to: 'fruit' },
      { key: 'h1', day: 28, title: 'First harvest', sub: '', art: 'harvest1', to: 'fruit' },
      { key: 'h2', day: 42, title: 'Second harvest', sub: 'if the bag flushes again', art: 'harvest2' }
    ],
    phases: PHASES,
    hold: { stage: 'fruit', room: 30, cold: 60 },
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
    pick: {
      marks: ['Cap still rounded, its edge turned under: about 2.5–5 cm across.', 'Stem thick and firm. It can grow to about 20 cm.'],
      late: 'Cap gone flat, or its edge turning up.',
      keep: 'Fresh mushrooms keep about a week in the fridge, in a paper or perforated bag.'
    },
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
    keeps: [['Agar plates', '~30 days', '~90 days'], ['Liquid culture', '~60 days', '~120 days'], ['Grain spawn', '~30 days', '~60 days'],
            ['Colonised bags', '~30 days', '~60 days'], ['Fresh mushrooms', '', '~7 days']],
    source: 'From the King Oyster guide on mycoqr.com (read 6 Dec 2026) and the growing guides and studies it cites. The stage days ' +
            'and keeping times are that guide\'s: your own bags may run faster or slower with the strain and the rooms.'
  }, {
    id: 'BP',
    name: 'Black Pearl King Trumpet',
    aka: 'Black Pearl oyster, Black King',
    latin: 'Pleurotus hybrid',
    intro: 'A Japanese oyster hybrid, also sold as Black King or Shimofuri Hiratake. It grows in clusters like an oyster mushroom, but ' +
           'on thick, meaty stems like a king trumpet, under grey-brown to nearly black caps that look marbled. It wants a cool room: ' +
           'the cooler it is, the darker the caps.',
    glance: [
      ['Incubation', '20–24 °C', 'as for other oysters; never above 27 °C'],
      ['Fruiting room', '12–18 °C', 'it fruits poorly in a warm room'],
      ['Humidity', '85–95%', ''],
      ['Fresh air', 'CO₂ 500–900 ppm', 'the air should never feel stale'],
      ['Light', '10–12 hours a day', 'indirect, no sun on the bags'],
      ['Substrate', 'As for king trumpet', 'supplemented hardwood sawdust, sterilised'],
      ['Opening the bag', 'Cut the top off', 'leave about 15 cm of the sides standing'],
      ['Harvests', '1–2 flushes', 'the second is not reliable']
    ],
    stages: [
      culture(-28), spawn(-14), BAGS,
      { key: 'fruit', day: 14, title: 'Fully colonised', sub: 'cut the top off, move to fruiting', art: 'colonised', to: 'fruit' },
      { key: 'h1', day: 28, title: 'First harvest', sub: '', art: 'harvest1', to: 'fruit' },
      { key: 'h2', day: 42, title: 'Second harvest', sub: 'if the bag flushes again', art: 'harvest2' }
    ],
    phases: PHASES,
    hold: { stage: 'fruit', room: 0, cold: 14 },
    steps: [
      ['Culture', 'Start an agar plate or LC jar about four weeks before the bags, as for king trumpet. About 14 days to be ready for grain.'],
      ['Grain spawn', 'Inoculate the grain from the plate or jar. About 14 days until it is fully colonised.'],
      ['Substrate bags (day 0)', 'The same sterilised, supplemented sawdust as king trumpet. Incubate at 20–24 °C, never above 27 °C.'],
      ['Colonising', 'About two weeks: Black Pearl grows fast, and a colonised bag soon starts to pin by itself, so open it on time. ' +
        'If it has to wait, keep it in the cold, for up to about two weeks.'],
      ['Fruiting', 'Move the bag to the cool fruiting room and cut the top off just above the filter patch, leaving about 15 cm of the ' +
        'sides standing. That collar holds damp air over the block while the pins form, 7–12 days after opening. Keep the humidity at ' +
        '85–95%, with 10–12 hours of indirect light and plenty of fresh air.'],
      ['First harvest (about day 28)', '10–20 days after opening. Take the whole cluster at once.'],
      ['Second harvest (about day 42)', 'Not reliable: one grower calls Black Pearl a one-flush mushroom, another gets two or three. To try ' +
        'for one, rest the bag a few days, soak it overnight in clean water, drain it well and put it back in the fruiting room.']
    ],
    pick: {
      marks: ['Caps opened out, but their edges still turned down.', 'Twist the whole cluster off at its base.'],
      late: 'Edges turning up, and white spore dust on and around the mushrooms.',
      keep: 'Into the fridge soon after picking, in a container that breathes, so they stay dry.'
    },
    problems: [
      ['No pins', 'The room is too warm. Black Pearl needs a cool room, and in hot weather it may not fruit at all until the room is cooled.'],
      ['Pins dry out and stop', 'The air is too dry. Raise the humidity, or mist the bags lightly every day.'],
      ['Long stems, small caps', 'Too little light, or too much CO₂. Give more light and more fresh air.'],
      ['Caps opening flat like a common oyster', 'A lot of fresh air opens the caps. A little less gives the thicker, king-like stems, ' +
        'but too little stretches them.'],
      ['Misshapen caps, slow growth', 'Not enough fresh air.'],
      ['Pale caps', 'A warm room. Cooler rooms give darker, more marbled caps.'],
      ['Bacteria or mould on the block', 'The surface is kept too wet. It should stay damp, not wet: mist the air rather than the block.']
    ],
    keeps: [['Colonised bags', 'open now', '~14 days']],
    keepNote: 'There are no Black Pearl figures for plates, LC or grain spawn: go by king trumpet\'s.',
    source: 'mycoqr.com has no Black Pearl guide. This one is from the Black Pearl growing sheets of Field & Forest Products and North ' +
            'Spore (read 7 Dec 2026), which differ in places. The stage days follow the king trumpet calendar as a first guess: your ' +
            'own bags will show the real days.'
  }, {
    id: 'LM',
    name: 'Lion\'s Mane',
    aka: 'Monkey head',
    latin: 'Hericium erinaceus',
    species: 'Lion\'s Mane (H. Erinaceus)',
    intro: 'A round, white mushroom made of soft hanging spines, with no cap and no gills. It grows on sterilised, supplemented sawdust ' +
           'and fruits from cuts in the side of the bag. It bruises easily, so handle it gently.',
    glance: [
      ['Incubation', '21–24 °C', 'in the dark'],
      ['Fruiting room', '16–21 °C', 'a few degrees cooler than incubation'],
      ['Humidity', '85–95%', '90–95% while pins form'],
      ['Fresh air', 'CO₂ under 800 ppm', 'the freshest air of all the species'],
      ['Light', '12 hours a day', ''],
      ['Spawn rate', '3–5%', 'of the wet substrate weight'],
      ['Substrate', 'Masters mix', 'hardwood sawdust and soy hulls, sterilised'],
      ['Opening the bag', 'A cut or a small X', '7–15 cm, in the side of the bag'],
      ['To start fruiting', 'A drop of 3–6 °C', 'for 3–6 days; no fridge, no soak'],
      ['Harvests', '2–3 flushes', 'about 16 days apart']
    ],
    stages: [
      culture(-32), spawn(-18), BAGS,
      { key: 'fruit', day: 14, title: 'Fully colonised', sub: 'cut the side, move to fruiting', art: 'colonised', to: 'fruit' },
      { key: 'h1', day: 28, title: 'First harvest', sub: '', art: 'harvest1', to: 'fruit' },
      { key: 'h2', day: 44, title: 'Second harvest', sub: 'a third can follow', art: 'harvest2' }
    ],
    phases: PHASES,
    hold: { stage: 'fruit', room: 30, cold: 60, note: 'If pins start inside a waiting bag, cut it open there.' },
    steps: [
      ['Culture', 'Start an agar plate or LC jar about a month before the bags. About 14 days to be ready for grain.'],
      ['Grain spawn', 'Inoculate the grain from the plate or jar. About 18 days until it is fully colonised.'],
      ['Substrate bags (day 0)', 'Masters mix, sterilised. Spawn at 3–5% of the wet weight. Incubate at 21–24 °C, in the dark.'],
      ['Colonising', 'About 14 days. Lion\'s mane mycelium is thin and wispy, so a finished bag can look unfinished: check that it has ' +
        'grown all through the substrate, not how white it is.'],
      ['Fruiting', 'Cut the side of the bag: a straight cut 7–15 cm long, or a small X. Longer slits give bigger heads but dry the block ' +
        'over later flushes. Move it to the fruiting room, a few degrees cooler than incubation, with fresh air, humidity and light: ' +
        'that is the trigger, with no fridge and no soak. Move the air gently, never with a fan blowing on the fruit.'],
      ['First harvest (about day 28)', 'When the spines have grown out and growth has slowed, while the head is still white all over.'],
      ['Next harvests', 'About 16 days apart, the second about day 44. Clear what is left of the old head from the cut first. A bag gives ' +
        '2–3 flushes worth picking, though many commercial growers pick only the first and start a new bag.']
    ],
    pick: {
      marks: ['Spines grown out, about 6 mm long.', 'Still white all over, with no yellow.'],
      late: 'Yellow or brown, and dropping white spore dust.',
      keep: 'About 7 days in the fridge, in a container that lets moisture out. Pack it gently: it bruises.'
    },
    problems: [
      ['Yellow or brown fruit', 'Dry air, or it was left too long. Yellow patches that look wet or slimy are the opposite: bacteria, ' +
        'from air that is too wet or too still.'],
      ['Lumpy head, short fuzzy spines', 'Too much CO₂. Give the room more fresh air.'],
      ['A small, tight knot', 'A young head starts as a dense knot, so give it a few days. If it stays that way, the air is too dry.'],
      ['Rot on the fruit', 'Water sitting on it, or a room kept too wet once it is growing. Mist the air, not the mushroom.'],
      ['Fruit dries after more fresh air', 'Raise the humidity whenever you raise the fresh air.'],
      ['No fruit at all', 'Check the fresh air first.']
    ],
    keeps: [['Agar plates', '~30 days', '~90 days'], ['Liquid culture', '~60 days', '~120 days'], ['Grain spawn', '~30 days', '~90 days'],
            ['Colonised bags', '~30 days', '~60 days'], ['Fresh mushrooms', '', '~7 days']],
    source: 'From the Lion\'s Mane guide on mycoqr.com (read 7 Dec 2026) and the growing guides it cites. The stage days and keeping ' +
            'times are that guide\'s: your own bags may run faster or slower with the strain and the rooms.'
  }, {
    id: 'SH',
    name: 'Shiitake',
    aka: 'Black forest mushroom',
    latin: 'Lentinula edodes',
    intro: 'A brown cap on a short, tough stem, grown here on blocks of sterilised, supplemented sawdust rather than on logs. A white ' +
           'block is not ready: it has to go bumpy and brown in its bag first, which takes about seven weeks. Strains are sold as cold, ' +
           'warm or wide-range; these numbers suit a wide-range strain, so check the spawn maker\'s numbers too.',
    glance: [
      ['Incubation', '21–27 °C', 'while the bags colonise and brown'],
      ['Fruiting room', '13–18 °C', ''],
      ['Humidity', '60–85%', '95% or more while pins form'],
      ['Fresh air', 'CO₂ under 1,000 ppm', ''],
      ['Light', '12 hours a day', ''],
      ['Spawn rate', '10–15%', 'of the wet substrate weight'],
      ['Substrate', 'Hardwood pellets and wheat bran', 'gypsum optional; no conifer sawdust'],
      ['Opening the bag', 'Take the block out', 'it fruits bare, from the top and sides'],
      ['To start fruiting', 'A cold shock', '12–24 h in the fridge, or a 6–12 h cold soak'],
      ['Harvests', '4–6 flushes', 'about 3 weeks apart, each smaller']
    ],
    stages: [
      culture(-34), spawn(-20), BAGS,
      { key: 'fruit', day: 50, title: 'Browned', sub: 'take it out of the bag to fruit', art: 'browned', to: 'fruit' },
      { key: 'h1', day: 58, title: 'First harvest', sub: '', art: 'harvest1', to: 'fruit' },
      { key: 'h2', day: 79, title: 'Second harvest', sub: 'then about every 3 weeks', art: 'harvest2' }
    ],
    phases: PHASES,
    hold: { stage: 'fruit', room: 30, cold: 90, what: 'a browned block' },
    steps: [
      ['Culture', 'Start an agar plate or LC jar about five weeks before the bags. About 14 days to be ready for grain.'],
      ['Grain spawn', 'Inoculate the grain from the plate or jar. About 20 days until it is fully colonised.'],
      ['Substrate bags (day 0)', 'Hardwood pellets with wheat bran, gypsum optional, sterilised. Never conifer sawdust. Spawn at 10–15% of ' +
        'the wet weight, far more than the other species. Shiitake is prone to green mould, so sterilise fully and keep the bags unpunctured.'],
      ['Colonising and browning', 'About 50 days at 21–27 °C. The bag goes white, then bumpy (growers call it popcorning), then turns brown ' +
        'from about week 5. The brown skin works like bark: it holds water in and keeps moulds out. Brown liquid in the bottom of the bag ' +
        'is normal. Leave a hand\'s width between bags, and keep the room above 13 °C late in the run, or blocks fruit early instead of ' +
        'browning and give far less.'],
      ['Fruiting (about day 50)', 'Once at least three quarters of the block is brown and bumpy: opened early, it gives small, thin caps. ' +
        'Take the block out of its bag. Most growers give a cold shock first, 12–24 hours in the fridge or a 6–12 hour soak in cold ' +
        'water; soaking can raise the yield, and a fully brown block often fruits without either. Pins break through the brown skin ' +
        '4–10 days later. A bare block dries fast: keep the air very humid while pins form, then a little drier.'],
      ['First harvest (about day 58)', 'Cut each mushroom at the block with a knife. Twisting can tear the block and cost later flushes.'],
      ['Next flushes', 'About every 3 weeks, the second about day 79. Rest the block, then soak it in cold water for 6–24 hours, weighed ' +
        'down because a dry block floats. A soaked block feels heavier, and it gets lighter after every flush. Expect 4–6 flushes, each ' +
        'smaller than the last.']
    ],
    pick: {
      marks: ['Caps mostly open, the edges still curled under: the veil underneath is just stretching and tearing.',
              'Cut the stem at the block with a knife.'],
      late: 'Caps flat with the edges turning up, dropping white spores. They keep less well.',
      keep: 'About 7 days in the fridge (1–3 °C is best), in a container that breathes. It keeps better than oyster or lion\'s mane.'
    },
    problems: [
      ['Block will not brown, or browns in patches', 'In studies: light from the very first day, or none at all. Also bags packed touching ' +
        'each other, or a cold spell late in the run.'],
      ['Green mould', 'Incomplete sterilisation, a punctured bag, or heat: in a 27 °C room the middle of a bag can reach 35 °C. A block ' +
        'that has not browned has no skin to keep mould out. Brown liquid is normal; mould growing in it is not.'],
      ['No pins after the chill or soak', 'The block was not ready, or it is too dry. Then check the room: the right temperature, humidity ' +
        'over 85% in the first days, and enough fresh air.'],
      ['Small, thin caps', 'The block was opened before it browned.'],
      ['Long stems, small caps', 'Too much CO₂, or too little light.'],
      ['Leathery or cracked caps', 'Dry air, and the pins may stall. Some cracking is normal as caps mature, so check the room before ' +
        'blaming the cracks.']
    ],
    keeps: [['Agar plates', '~60 days', '~120 days'], ['Liquid culture', '~60 days', '~120 days'], ['Grain spawn', '~30 days', '~60 days'],
            ['Browned blocks', '~30 days', '~90 days'], ['Fresh mushrooms', '', '~7 days']],
    source: 'From the Shiitake guide on mycoqr.com (read 7 Dec 2026) and the growing guides and studies it cites. The stage days and ' +
            'keeping times are that guide\'s; other guides give 6 to 12 weeks for colonising and browning.'
  }, {
    id: 'CN',
    name: 'Chestnut',
    aka: 'Chestnut mushroom',
    latin: 'Pholiota adiposa',
    intro: 'Tight clusters of golden-brown, scaly caps on long stems, grown on wood. Not the brown button mushroom sold as "chestnut" ' +
           'in the UK, which is a cremini, and not its cousin nameko. The bag turns orange as it finishes colonising: that is the sign ' +
           'to fruit it.',
    glance: [
      ['Incubation', '20–25 °C', 'in the dark'],
      ['Fruiting room', '12–19 °C', 'the cooler room starts the pins'],
      ['Humidity', '95–98%', 'keep it steady'],
      ['Fresh air', 'CO₂ under 3,000 ppm', ''],
      ['Light', '12 hours a day', ''],
      ['Spawn rate', '2–5%', 'of the wet substrate weight'],
      ['Substrate', 'Masters mix', 'hardwood pellets and soy hulls, 50/50 or 60/40'],
      ['Opening the bag', 'Top or side', 'side cuts fit more bags on a shelf'],
      ['To start fruiting', 'Drop the temperature', 'by about 10 °C'],
      ['Harvests', '1–2 flushes', 'the second is not sure']
    ],
    stages: [
      culture(-34), spawn(-20), BAGS,
      { key: 'fruit', day: 20, title: 'Fully colonised', sub: 'turned orange: open it to fruit', art: 'colonised', to: 'fruit' },
      { key: 'h1', day: 27, title: 'First harvest', sub: '', art: 'harvest1', to: 'fruit' },
      { key: 'h2', day: 41, title: 'Second harvest', sub: 'if the bag flushes again', art: 'harvest2' }
    ],
    phases: PHASES,
    hold: { stage: 'fruit', room: 30, cold: 60 },
    steps: [
      ['Culture', 'Start an agar plate or LC jar about five weeks before the bags. About 14 days to be ready for grain.'],
      ['Grain spawn', 'Inoculate the grain from the plate or jar. About 20 days until it is fully colonised.'],
      ['Substrate bags (day 0)', 'Masters mix, 50/50 or 60/40 hardwood pellets and soy hulls, sterilised. Spawn at 2–5% of the wet weight. ' +
        'Green mould is the main risk on a rich mix. Incubate at 20–25 °C, in the dark.'],
      ['Colonising', 'About 20 days. Do not judge it by how white it is: the bag turns orange as it finishes, and that is the time to fruit it.'],
      ['Fruiting', 'Open the top of the bag and fold it back, or cut the side: side cuts fit more bags on a shelf. If pins start under the ' +
        'plastic, cut it open over them. Move it to the fruiting room, about 10 °C cooler: the drop starts the pins. Keep the air very ' +
        'humid and steady, as young pins stall if it dries.'],
      ['First harvest (about day 27)', 'About a week after opening, once the veil has broken. Twist the whole cluster off the block in one piece.'],
      ['Second harvest (about day 41)', 'About 14 days later, if it comes: not every bag gives one.']
    ],
    pick: {
      marks: ['Caps still cupped, the edges curled under, the veil just broken.', 'Take the whole cluster at its base.'],
      late: 'Caps gone flat: they keep less well.',
      keep: 'About 5 days in the fridge, in a container that breathes, not packed deep. The colour rubs off on paler mushrooms packed with it.'
    },
    problems: [
      ['Long stems, small caps', 'Long stems are normal for chestnut. Long stems with small caps mean too much CO₂: give more fresh air.'],
      ['Pins stall; dry or cracked caps', 'The air is too dry. Young pins stop growing when the humidity drops.'],
      ['Green mould or bacteria', 'The room is too wet, or the mix has too much bran.'],
      ['Slow pins', 'Chestnut can be slow to pin. Give the bag time before judging it.']
    ],
    keeps: [['Agar plates', '~30 days', '~90 days'], ['Liquid culture', '~60 days', '~120 days'], ['Grain spawn', '~45 days', '~60 days'],
            ['Colonised bags', '~30 days', '~60 days'], ['Fresh mushrooms', '', '~5 days']],
    source: 'From the Chestnut guide on mycoqr.com (read 7 Dec 2026) and the growing guides and studies it cites. The stage days and ' +
            'keeping times are that guide\'s: your own bags may run faster or slower.'
  }, {
    id: 'NM',
    name: 'Nameko',
    aka: 'Butterscotch mushroom',
    latin: 'Pholiota microspora',
    intro: 'Small, glossy orange-brown caps on pale stems, packed in tight clusters on hardwood; sold as Pholiota nameko. A cousin of the ' +
           'chestnut mushroom, but smaller and slippery. It pins only in a cool, very humid room, and young pins die if the surface ' +
           'dries, so it is not an easy first grow.',
    glance: [
      ['Incubation', '19–24 °C', 'never 25 °C or more; it needs no light'],
      ['Fruiting room', '12–18 °C', 'best mushrooms at 10–14 °C'],
      ['Humidity', '90–95%', '98–100% while pins form'],
      ['Fresh air', 'CO₂ under 1,200 ppm', ''],
      ['Light', '8 hours a day', 'low light is enough'],
      ['Spawn rate', '2–5%', 'of the wet substrate weight'],
      ['Substrate', 'Masters mix', 'wetter than most: about 65% water'],
      ['Opening the bag', 'Cut the top off', 'leave about 10 cm standing; scratch the top lightly'],
      ['To start fruiting', 'A cool, very humid room', 'a chill first is optional'],
      ['Harvests', '1–2 flushes', 'the second is hard to get']
    ],
    stages: [
      culture(-36), spawn(-22), BAGS,
      { key: 'fruit', day: 14, title: 'Fully colonised', sub: 'cut the top off, scratch it lightly', art: 'colonised', to: 'fruit' },
      { key: 'h1', day: 28, title: 'First harvest', sub: '', art: 'harvest1', to: 'fruit' },
      { key: 'h2', day: 49, title: 'Second harvest', sub: 'if the bag gives one', art: 'harvest2' }
    ],
    phases: PHASES,
    hold: { stage: 'fruit', room: 30, cold: 60 },
    steps: [
      ['Culture', 'Start an agar plate or LC jar about five weeks before the bags. About 14 days to be ready for grain.'],
      ['Grain spawn', 'Inoculate the grain from the plate or jar. About 22 days until it is fully colonised.'],
      ['Substrate bags (day 0)', 'Masters mix, sterilised, made wetter than usual: about 65% water. Spawn at 2–5% of the wet weight. ' +
        'Incubate at 19–24 °C; the mycelium needs no light, and a room at 25 °C or more hurts it at any stage.'],
      ['Colonising', 'About 14 days. It keeps ripening after the bag looks full: a bag left warm a little longer pins sooner once opened.'],
      ['Fruiting', 'Cut the top off the bag, leaving about 10 cm of plastic standing, and scratch the top of the block lightly: deep ' +
        'scratches break the mycelium up. Move it to a cool room, 12–18 °C (10–14 °C gives the best mushrooms), with the air as wet ' +
        'as you can make it while pins form, 98–100%, then 90–95%. Low light is enough. A chill first is optional.'],
      ['First harvest (about day 28)', 'Pins are ready 5–10 days after they show, so check every day. Cut the whole cluster at its base.'],
      ['Second harvest (about day 49)', 'About 3 weeks later, if it comes: it is hard to get, and smaller. Cut the old stems back to the ' +
        'surface, rest the bag a week without misting, then soak it for 20 minutes in cold water.']
    ],
    pick: {
      marks: ['Caps still rounded and glossy, the veils under them unbroken.', 'Cut the whole cluster at its base.'],
      late: 'Caps opened out flat.',
      keep: 'About 5 days in the fridge: cool it as soon as it is picked, loose in a paper bag or a container that breathes.'
    },
    problems: [
      ['Pins turn brown and die', 'The surface dried out. Keep the humidity at its highest while they form.'],
      ['No pins', 'The room is too warm, or too dry while pins should form: nameko needs the drop to a cool fruiting room.'],
      ['Soft flesh, stretched stems', 'Too warm: trials saw it from about 17 °C.'],
      ['Long, stringy stems, small caps', 'Too much CO₂. Give the room more fresh air.'],
      ['Dull, dry caps', 'Humidity under about 88–90%, or air blowing straight onto the fruit.'],
      ['Green mould', 'Green, powdery patches; bags that are slow to pin carry more risk.']
    ],
    keeps: [['Agar plates', '~30 days', '~90 days'], ['Liquid culture', '~60 days', '~120 days'], ['Grain spawn', '~30 days', '~60 days'],
            ['Colonised bags', '~30 days', '~60 days'], ['Fresh mushrooms', '', '~5 days']],
    source: 'From the Nameko guide on mycoqr.com (read 13 Dec 2026) and the growing guides and studies it cites. The stage days and ' +
            'keeping times are that guide\'s: your own bags may run faster or slower.'
  }, {
    id: 'PP',
    name: 'Pioppino',
    aka: 'Black poplar mushroom',
    latin: 'Cyclocybe aegerita',
    intro: 'Brown caps on long, crisp, pale stems, often with a ring where the veil tore, in clusters on hardwood. Not the chestnut ' +
           'mushroom and not shimeji, though it is sometimes sold under those names. It is slow: about 40 days from the bags to the first harvest.',
    glance: [
      ['Incubation', '21–26 °C', ''],
      ['Fruiting room', '12–18 °C', 'a 5–10 °C drop starts the pins'],
      ['Humidity', '90–95%', '95–100% while pins form'],
      ['Fresh air', 'CO₂ under 2,000 ppm', ''],
      ['Light', '12 hours a day', ''],
      ['Spawn rate', '2–5%', 'of the wet substrate weight'],
      ['Substrate', 'Masters mix', 'hardwood sawdust and soy hulls, sterilised'],
      ['Opening the bag', 'An X or a small split', 'usually in the side of the bag'],
      ['Harvests', '1–2 flushes', 'the second is not sure']
    ],
    stages: [
      culture(-42), spawn(-28), BAGS,
      { key: 'fruit', day: 20, title: 'Fully colonised', sub: 'cut an X, move to fruiting', art: 'colonised', to: 'fruit' },
      { key: 'h1', day: 40, title: 'First harvest', sub: '', art: 'harvest1', to: 'fruit' },
      { key: 'h2', day: 54, title: 'Second harvest', sub: 'if the bag flushes again', art: 'harvest2' }
    ],
    phases: PHASES,
    hold: { stage: 'fruit', room: 30, cold: 60, note: 'A waiting bag may pin inside: pins that start in the bag usually abort, so scrape them off before opening it.' },
    steps: [
      ['Culture', 'Start an agar plate or LC jar about six weeks before the bags. About 14 days to be ready for grain.'],
      ['Grain spawn', 'Inoculate the grain from the plate or jar. About 28 days until it is fully colonised. Its mycelium is fine, so ' +
        'finished spawn may not look thick and white.'],
      ['Substrate bags (day 0)', 'Masters mix, sterilised. Spawn at 2–5% of the wet weight. Incubate at 21–26 °C.'],
      ['Colonising', 'About 20 days. The finished bag may not look very white either. A bag left waiting may start pins inside; they ' +
        'usually abort, so scrape them off before opening.'],
      ['Fruiting', 'Cut an X or a small split, usually in the side of the bag, and move it to a humid, lit fruiting room 5–10 °C cooler ' +
        'than incubation (12–18 °C). Young pins dry out easily: keep the air at 95–100% while they form, then 85–95%.'],
      ['First harvest (about day 40)', 'When the caps have opened and their edges begin to roll, as the veils break. Twist the whole ' +
        'cluster off at once; the torn veil stays on each stem as its ring.'],
      ['Second harvest (about day 54)', 'About 14 days later, if it comes: some growers get a second flush, others do not.']
    ],
    pick: {
      marks: ['Caps open, edges starting to roll, the first veils breaking.', 'Take the whole cluster at its base.'],
      late: 'Caps opened right out and flattened: they keep less well.',
      keep: 'About 7 days in the fridge, in a paper bag. Picked before the veils break, they keep longer.'
    },
    problems: [
      ['Pins stall or dry out', 'The humidity dropped, even briefly: young pioppino pins dry out easily.'],
      ['Pale or stretched fruit', 'Too warm, too dark, or too much CO₂.'],
      ['No fruit from one strain', 'Strains differ a lot: some fruit well, others not at all. Buy a strain sold for blocks.'],
      ['Pins inside a waiting bag', 'They usually abort: scrape them off before opening the bag.']
    ],
    keeps: [['Agar plates', '~30 days', '~90 days'], ['Liquid culture', '~60 days', '~120 days'], ['Grain spawn', '~45 days', '~60 days'],
            ['Colonised bags', '~30 days', '~60 days'], ['Fresh mushrooms', '', '~7 days']],
    source: 'From the Pioppino guide on mycoqr.com (read 13 Dec 2026) and the growing guides and studies it cites. The stage days and ' +
            'keeping times are that guide\'s: your own bags may run faster or slower.'
  }, {
    id: 'MT',
    name: 'Maitake',
    aka: 'Hen of the woods',
    latin: 'Grifola frondosa',
    intro: 'A soft, grey-brown rosette of wavy, overlapping fronds on one thick, branched base. Not chicken of the woods. It is hard ' +
           'to grow: slow, fussy about the strain, and it forms a primordium in the sealed bag before it is opened. Left waiting too ' +
           'long, it fruits badly inside the bag.',
    glance: [
      ['Incubation', '20–24 °C', 'the block runs 2–3 °C warmer than the air'],
      ['Fruiting room', '12–18 °C', ''],
      ['Humidity', '75–85%', '95% in the sealed bag while the primordium forms'],
      ['Fresh air', 'CO₂ under 1,000 ppm', 'once open; 2,000–5,000 in the sealed bag first'],
      ['Light', '8 hours a day', 'some growers give more light than for most'],
      ['Spawn rate', '3–6%', 'of the wet substrate weight'],
      ['Substrate', 'Oak sawdust', 'masters mix works; drier than most, 57–63% water'],
      ['Opening the bag', 'Cut the corners', 'open more once the fronds are a few cm long'],
      ['To start fruiting', '10–16 °C, 95% RH', '5–10 days in the sealed bag, 4–8 air changes an hour'],
      ['Harvests', '1–2 flushes', 'often just one']
    ],
    stages: [
      culture(-34), spawn(-20), BAGS,
      { key: 'fruit', day: 30, title: 'Fully colonised', sub: 'keep it sealed until the primordium forms', art: 'primordium', to: 'fruit' },
      { key: 'h1', day: 75, title: 'First harvest', sub: '', art: 'harvest1', to: 'fruit' },
      { key: 'h2', day: 105, title: 'Second harvest', sub: 'if the bag gives one', art: 'harvest2' }
    ],
    phases: PHASES,
    hold: { stage: 'fruit', room: 30, cold: 90, note: 'A warm wait is not a pause: check waiting bags for a dark primordium inside. Left too long, the fronds come out badly.' },
    steps: [
      ['Culture', 'Start an agar plate or LC jar about five weeks before the bags. About 14 days to be ready for grain.'],
      ['Grain spawn', 'Inoculate the grain from the plate or jar. About 20 days until it is fully colonised.'],
      ['Substrate bags (day 0)', 'Oak sawdust if you can; masters mix works. Run it a little drier than most (57–63% water) and keep ' +
        'the bran modest: maitake loses easily to moulds. Spawn at 3–6%. Buy a strain sold for indoor blocks: many fruit poorly.'],
      ['Colonising', 'About 30 days at 20–24 °C; set the room for the block, which runs 2–3 °C warmer than the air. A white bag is not ' +
        'a finished one: it goes on maturing and grows a skin on top, sometimes with orange-brown patches.'],
      ['The primordium', 'A dark grey, brain-like lump forms on top of the block inside the sealed bag, often beaded with yellowish ' +
        'drops: leave them alone. Keep the bag sealed (inside it the air is about 95% humid and high in CO₂) and cool it to 10–16 °C ' +
        'for 5–10 days.'],
      ['Opening and fruiting', 'Open when the grey knobs begin to branch, or the primordium nearly touches the filter: cut the bag\'s ' +
        'corners first, then open more once the fronds are a few cm long. Opened too early it can abort; too late, the fronds form ' +
        'badly. Then 12–18 °C, 75–85% humidity and CO₂ under 1,000 ppm, in a room of its own if you can.'],
      ['First harvest (about day 75)', 'When the fronds have grown out and darkened, still firm. Turn a frond over: the pores should stop ' +
        '2–3 mm short of its edge. Hold the cluster by its base and cut the thick base with a sharp knife.'],
      ['Second harvest (about day 105)', 'About 30 days later on a bag that gives one, often 30–50% lighter. Many growers harvest once ' +
        'and start a new bag instead.']
    ],
    pick: {
      marks: ['Fronds open and darkened, their edges still curled under.', 'Cut the whole cluster at its thick base.'],
      late: 'Soft, dropping white spores, or smelling fishy.',
      keep: 'About 5 days in the fridge, wrapped in paper, its surface dry.'
    },
    problems: [
      ['No fruit, or poor fruit', 'The strain: many maitake strains fruit poorly or not at all. Test a new strain before growing it at scale.'],
      ['Primordium aborts or grows badly', 'The bag was opened at the wrong time: too early, or too late.'],
      ['Small, thin caps', 'Too much CO₂ once the bag is open, above about 1,500 ppm. Give more fresh air.'],
      ['Dry, shrivelled primordium', 'The air is too dry.'],
      ['A sour smell', 'Bacteria, from water on the fruit or condensation when the room\'s temperature swings. Mist the air, not the ' +
        'mushroom, keep the temperature steady, and stop misting a day before harvest.'],
      ['Green mould on the block', 'Maitake competes poorly, and a rich mix feeds moulds: keep the bran modest.'],
      ['Soft, fishy-smelling cluster', 'Left too long. Pick on time.']
    ],
    keeps: [['Agar plates', '~30 days', '~90 days'], ['Liquid culture', '~60 days', '~120 days'], ['Grain spawn', '~30 days', '~60 days'],
            ['Colonised bags', '~30 days', '~90 days'], ['Fresh mushrooms', '', '~5 days']],
    source: 'From the Maitake guide on mycoqr.com (read 13 Dec 2026) and the growing guides and studies it cites. The stage days and ' +
            'keeping times are that guide\'s; published spawn runs for maitake range from under three weeks to ten.'
  }, {
    id: 'CM',
    name: 'Cordyceps',
    aka: 'Scarlet caterpillar club',
    latin: 'Cordyceps militaris',
    intro: 'Orange clubs with no cap and no gills, grown in jars of brown rice and broth. There is no grain spawn: liquid culture goes ' +
           'straight into the jar, which is also where it fruits, once. Dark while the rice colonises, then light.',
    glance: [
      ['Incubation', '18–21 °C', 'in the dark; above 20 °C a white mould comes'],
      ['Fruiting room', '16–20 °C', 'in the light; a spike into the high 20s aborts every pin'],
      ['Humidity', '80–90%', 'the room\'s air: the jar stays closed'],
      ['Light', '12–16 hours a day', 'on a timer, a light on each shelf'],
      ['Substrate', 'Brown rice and broth', 'in filter-lid jars, sterilised; e.g. 28 g rice and 46 ml broth a pint jar'],
      ['Inoculation', '1–2 ml of liquid culture', 'through the lid\'s filter'],
      ['Harvests', 'One per jar', '']
    ],
    stages: [
      { key: 'culture', day: -14, title: 'Liquid culture', sub: 'made ready before the jars', art: 'culture', to: 'cult' },
      { key: 'bags', day: 0, title: 'Jars made', sub: 'rice and broth, sterilised, inoculated', art: 'jar', to: 'inc' },
      { key: 'fruit', day: 15, title: 'Light on', sub: 'once the rice is colonised', art: 'jarlit', to: 'fruit' },
      { key: 'h1', day: 55, title: 'Harvest', sub: 'one harvest a jar', art: 'harvest1' }
    ],
    phases: { cult: 'Liquid culture', inc: 'Dark', fruit: 'Light' },
    hold: null,
    steps: [
      ['Liquid culture', 'Make the LC ready before the jars. Keep a known-good stock in the fridge (4 °C) and count the transfers from ' +
        'it: most lines stop fruiting after 2 to 6 transfers, though the mycelium still grows.'],
      ['Jars (day 0)', 'Brown rice with a nutrient broth (a protein or yeast source, a sugar or starch, and minerals) in filter-lid jars: ' +
        'for example 28 g of rice and 46 ml of broth in a pint jar. Pressure-sterilise for 30 minutes to 3 hours, let them cool, then ' +
        'put 1–2 ml of LC in through the filter. No grain spawn: bags of grain spawn did not colonise well in a farm trial.'],
      ['Dark (about 15 days)', 'Keep the jars dark at 18–21 °C while the rice colonises. Warmer than 20 °C invites a white mould, Calcarisporium.'],
      ['Light (from about day 15)', 'Move the colonised jars to a cooler room, 16–20 °C, with light on a timer, 12–16 hours a day. The lid ' +
        'stays on. The jar turns orange and the clubs grow toward the light, so light each shelf evenly. Never let it get hot: a spike ' +
        'into the high 20s aborted every pin in a farm trial.'],
      ['Harvest (about day 55)', 'When the clubs stop growing or reach the lid; in some strains the tips swell and get bumpy. One harvest a jar.'],
      ['Drying', 'Dry at 35–55 °C until crisp; dried clubs weigh about 13% of the fresh weight. Fresh, they keep up to 3 days in the fridge.']
    ],
    pick: {
      marks: ['Clubs at full height, up near the lid.', 'Tips swollen and bumpy, in some strains.'],
      late: 'Clubs still short and growing: give it more days in the light.',
      lateLabel: 'Not yet',
      keep: 'Fresh: up to 3 days in the fridge, in a bag with a paper towel round them. Most cordyceps is dried.'
    },
    problems: [
      ['Jars colonise but never fruit', 'The strain, or a tired culture line. Try another strain, or go back to the cold stock.'],
      ['Pins stop and die', 'Heat: a spike into the high 20s °C.'],
      ['Twisted clubs, or none', 'Too warm: above about 20 °C it deforms or does not grow.'],
      ['White fuzz over the mycelium', 'Calcarisporium, a mould that comes with a warm start. The jar\'s own mycelium is white too, until light turns it orange.'],
      ['Clubs leaning one way', 'Light from one side: light each shelf evenly.'],
      ['Jar still white', 'Not enough light, or a culture line fading over transfers.']
    ],
    keeps: [['Fresh clubs', '', '~3 days']],
    keepNote: 'Keep a known-good culture stock cold (4 °C) and count transfers from it: most lines lose their fruiting after 2 to 6 transfers.',
    source: 'From the Cordyceps guide on mycoqr.com (read 13 Dec 2026) and the farm trial and lab papers it cites. Its days are that guide\'s ' +
            'reading of a jar; sources differ, from about 6 weeks to 75 days to harvest.'
  }, {
    id: 'GL',
    name: 'Reishi',
    aka: 'Lingzhi',
    latin: 'Ganoderma lucidum',
    species: 'Reishi (G. Lucidum)',
    intro: 'A hard, woody shelf mushroom: a shiny red-brown cap with a pale growing rim and a white, finely pored underside. Fresh air ' +
           'makes the flat shelf, the conk; still air heavy with CO₂ makes finger-like antlers instead. It is slow, about 80 days from ' +
           'the bags to the first harvest, and is mostly sold dried.',
    glance: [
      ['Incubation', '20–26 °C', 'in the dark'],
      ['Fruiting room', '21–27 °C', 'warmer than the other species'],
      ['Humidity', '80–95%', 'some growers lower it as the conk hardens'],
      ['Fresh air', 'CO₂ under 2,000 ppm', 'about 1,000 while the cap forms; more gives antlers'],
      ['Light', '12 hours a day', 'it will not pin in the dark; no direct sun'],
      ['Spawn rate', '3–5%', 'of the wet substrate weight'],
      ['Substrate', 'Masters mix', 'oak is a favourite; more bran, more contamination'],
      ['Opening the bag', 'Top or side', 'the top for tall growth, a side cut for shelves'],
      ['Harvests', '1–2 flushes', 'the second about 120 days after the first']
    ],
    stages: [
      culture(-34), spawn(-20), BAGS,
      { key: 'fruit', day: 20, title: 'Fully colonised', sub: 'keep it closed until antlers form', art: 'antlers', to: 'fruit' },
      { key: 'h1', day: 80, title: 'First harvest', sub: '', art: 'harvest1', to: 'fruit' },
      { key: 'h2', day: 200, title: 'Second harvest', sub: 'if the bag gives one', art: 'harvest2' }
    ],
    phases: PHASES,
    hold: { stage: 'fruit', room: 60, cold: 90, what: 'a colonised bag', note: 'At room temperature, antlers often start inside the bag as soon as it is colonised.' },
    steps: [
      ['Culture', 'Start an agar plate or LC jar about five weeks before the bags. About 14 days to be ready for grain.'],
      ['Grain spawn', 'Inoculate the grain from the plate or jar. About 20 days until it is fully colonised.'],
      ['Substrate bags (day 0)', 'Masters mix, sterilised; growers like oak. Spawn at 3–5% of the wet weight. More bran feeds it but raises ' +
        'the risk of contamination. Incubate at 20–26 °C, in the dark.'],
      ['Colonising', 'About 20 days.'],
      ['Antlers first', 'Keep the bag closed until antlers form inside it: finger-like stalks reaching for air. Decide early, by the time ' +
        'they are 5–8 cm tall: open the bag for conks, or keep it shut for antlers. Switching late gives misshapen mushrooms that are neither.'],
      ['Fruiting the conks', 'Open the top of the bag for tall growth, or cut the side and fold the bag for shelf-like growth. Give fresh ' +
        'air, about 1,000 ppm of CO₂ while the cap forms, and 12 hours of light at 21–27 °C: the antler tips flatten into caps. Keep the ' +
        'air moving gently, and no direct sun.'],
      ['First harvest (about day 80)', 'Twist the conk off at its base and trim off any substrate. Leave no stub on the block: stubs rot ' +
        'and invite contamination before a second flush.'],
      ['Second harvest (about day 200)', 'About 120 days after the first, on a bag that gives one: many growers get only one.'],
      ['Drying', 'Slice the conks within a couple of hours of picking, about 6 mm thick: a dried conk is too hard to cut. Dry at 35–46 °C, ' +
        'never above 50 °C, until a slice snaps cleanly, and store it sealed with a desiccant. Dried reishi weighs a little under half the ' +
        'fresh weight, so weigh harvests fresh.']
    ],
    pick: {
      marks: ['The white growing rim has shrunk to a thin line, or gone.', 'The cap evenly red-brown and still shiny.'],
      late: 'Brown spore dust on the cap: a finger wiped across it comes away brown.',
      keep: 'About 14 days fresh in the fridge, but most reishi is sliced and dried straight after picking.'
    },
    problems: [
      ['Antlers stay antlers after opening', 'Too much CO₂. Cut the bag wide open across the top and move it into fresh air: caps form ' +
        'over the next 2–3 weeks.'],
      ['Dry, cracked or woody edges', 'The air is too dry, below about 80%. A cracked edge stops that cap growing for the flush.'],
      ['Green or cobweb mould on the conk', 'Too wet, the air too still, or a room shared with other mushrooms. A small fan helps.'],
      ['Mould after the bag is opened', 'Reishi is slow, so an opened bag is exposed for weeks. Less bran in the mix lowers the risk.'],
      ['Pins that stop', 'Humidity below 80% while they form, a spike above 29 °C, or a bag opened before it finished colonising.'],
      ['Nothing grows', 'Too dark: reishi needs light to pin.'],
      ['Scorched edges', 'Direct sun on the growing edge.']
    ],
    keeps: [['Agar plates', '~30 days', '~90 days'], ['Liquid culture', '~60 days', '~120 days'], ['Grain spawn', '~45 days', '~90 days'],
            ['Colonised bags', '~60 days', '~90 days'], ['Fresh conks', '', '~14 days']],
    source: 'From the Reishi guide on mycoqr.com (read 7 Dec 2026) and the growing guides and studies it cites. The stage days and ' +
            'keeping times are that guide\'s; growers differ widely on reishi, from one flush to three.'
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
  function stops(list) {
    return list.map(function (s) { return '<stop offset="' + s[0] + '" stop-color="' + s[1] + '"' + (s[2] != null ? ' stop-opacity="' + s[2] + '"' : '') + '/>'; }).join('');
  }
  function lin(id, x2, y2, list) { return '<linearGradient id="' + id + '" x1="0" y1="0" x2="' + x2 + '" y2="' + y2 + '">' + stops(list) + '</linearGradient>'; }
  function rad(id, cx, cy, r, list) { return '<radialGradient id="' + id + '" cx="' + cx + '" cy="' + cy + '" r="' + r + '">' + stops(list) + '</radialGradient>'; }
  function el(cx, cy, rx, ry, fill, more) {
    return '<ellipse cx="' + r1(cx) + '" cy="' + r1(cy) + '" rx="' + r1(rx) + '" ry="' + r1(ry) + '" fill="' + fill + '"' + (more || '') + '/>';
  }
  // a numbered marker with a short line to what it points at
  function mark(x, y, n, toX, toY) {
    return '<path d="M' + toX + ' ' + toY + ' L' + x + ' ' + y + '" stroke="#1f6b3a" stroke-width="1.2"/><circle cx="' + toX + '" cy="' + toY + '" r="1.8" fill="#1f6b3a"/>' +
      '<circle cx="' + x + '" cy="' + y + '" r="7" fill="#1f6b3a"/><text x="' + x + '" y="' + (y + 3.4) + '" text-anchor="middle" font-size="9.5" font-weight="700" ' +
      'font-family="system-ui, sans-serif" fill="#ffffff">' + n + '</text>';
  }
  // fine dust (spores) over a box
  function dust(seed, x0, x1, y0, y1, colour, n) {
    var R = rng(seed), s = '';
    for (var i = 0; i < (n || 26); i++) s += el(x0 + R() * (x1 - x0), y0 + R() * (y1 - y0), .45 + R() * .5, .35 + R() * .35, colour, ' opacity=".75"');
    return s;
  }

  // the filter-patch bag. Its contents fill the bag from y = top down; fill(id) draws them (clipped to the bag); inside: what grows
  // in the bag above them (seen through the plastic)
  var BAG = 'M34 19 L31 50 Q29.5 55 29.5 62 L29.5 104 Q29.5 110 35.5 110 L84.5 110 Q90.5 110 90.5 104 L90.5 62 Q90.5 55 89 50 L86 19 Z';
  function contents(top) {
    return 'M30.5 ' + (top + 4) + ' C40 ' + (top - 1) + ' 80 ' + (top - 1) + ' 89.5 ' + (top + 4) + ' L89.5 104 Q89.5 109 84.5 109 L35.5 109 Q30.5 109 30.5 104 Z';
  }
  function bag(id, top, fill, inside) {
    var s = '<defs>' + lin(id + 'p', 1, 0, [[0, '#ffffff', .55], [.18, '#ffffff', .12], [.8, '#ffffff', 0], [1, '#9fb1ba', .22]]) +
      '<clipPath id="' + id + 'c"><path d="' + contents(top) + '"/></clipPath></defs>' + shadow(33);
    s += '<path d="' + BAG + '" fill="#dbe4e8" fill-opacity=".38"/>';                      // the plastic behind
    s += '<g clip-path="url(#' + id + 'c)">' + fill(id) + '</g>' + (inside || '');           // what is in the bag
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
  // the white of a colonised block: soft, cotton-like patches and a few specks of the mix showing through
  function cotton(seed, y0, aged) {
    return scatter(seed, 95, y0, aged ? ['#e9dec5', '#eee6d4', '#e4d8bd'] : ['#eeeae1', '#f2efe8', '#e9e4d9'], [1.6, 3.4], [1.2, 2.4], true) +
      scatter(seed + 1, 34, y0, aged ? ['#cfb68e', '#d9c4a0'] : ['#d9c8a9', '#e1d2b6'], [.35, .7]);
  }
  // fills for bag(): white all through; lion's mane's thin, wispy white over the brown mix; chestnut turning orange; shiitake browned
  function white(seed) {
    return function () { return '<rect x="28" y="50" width="64" height="62" fill="#f6f3eb"/>' + cotton(seed, 52) + '<rect x="78" y="50" width="14" height="62" fill="#c9bfa9" opacity=".16"/>'; };
  }
  function wispy(seed, aged, base) {
    return function () {
      return '<rect x="28" y="50" width="64" height="62" fill="' + (base || (aged ? '#e9dcc0' : '#efe6d3')) + '"/>' +
        scatter(seed, 90, 50, ['#d2b386', '#c6a274'], [.35, .7]) +
        scatter(seed + 1, 110, 51, ['#fbf8f1', '#f7f2e8'], [1.6, 3.2], [1.1, 2], true);
    };
  }
  function amber(seed, y0) {
    return scatter(seed, 70, y0, ['#f3ead8', '#f6efe2', '#ede1c8'], [1.6, 3.4], [1.2, 2.4], true) +
      scatter(seed + 1, 75, y0, ['#efb46a', '#e9a150', '#f3c88d', '#e2924a'], [1.3, 3], [1, 2.1], true) +
      scatter(seed + 2, 22, y0, ['#c9743a'], [.35, .7]);
  }
  function browned(seed) {
    return function () {
      return '<rect x="28" y="50" width="64" height="62" fill="#8a5229"/>' +
        scatter(seed, 150, 50, ['#a3653a', '#74421f', '#b07445', '#93582d'], [1.3, 2.8], [1, 2.1], true) +
        scatter(seed + 1, 40, 50, ['#cf9a66'], [.4, .8]) +
        '<path d="M28 100 Q60 97.5 92 100 L92 112 L28 112 Z" fill="#5a2f12" opacity=".72"/>' +               // brown liquid in the bottom
        '<path d="M30 100.6 Q60 98.4 90 100.6" fill="none" stroke="#b27a45" stroke-width=".7" opacity=".8"/>';
    };
  }
  // a colonised block in its bag, its top cut off, for the harvest pictures: the plastic behind, the block, the mushrooms on top,
  // then the plastic in front with its cut edge. o: aged (an older, yellower block), defs, face and top (colours), rim, tex (texture)
  var FACE = 'M30.5 68 L89.5 68 L89.5 104 Q89.5 109 84.5 109 L35.5 109 Q30.5 109 30.5 104 Z';
  function opened(id, o, mushrooms) {
    var face = o.face || (o.aged ? '#f1e8d3' : '#f7f4ec'), topc = o.top || (o.aged ? '#f6efdd' : '#fcfaf5');
    var s = '<defs>' + (o.defs || '') + lin(id + 'p', 1, 0, [[0, '#ffffff', .5], [.2, '#ffffff', .1], [.8, '#ffffff', 0], [1, '#9fb1ba', .22]]) +
      lin(id + 'f', 1, 0, [[0, '#ffffff', 0], [.75, '#ffffff', 0], [1, '#b9ab90', .22]]) +
      '<clipPath id="' + id + 'c"><path d="' + FACE + '"/></clipPath></defs>' + shadow(33);
    s += '<path d="M29.5 60 L90.5 60 L90.5 104 Q90.5 110 84.5 110 L35.5 110 Q29.5 110 29.5 104 Z" fill="#dbe4e8" fill-opacity=".4"/>';   // plastic behind
    s += '<path d="' + FACE + '" fill="' + face + '"/>';                                                                                  // block, front face
    s += '<g clip-path="url(#' + id + 'c)">' + (o.tex || cotton(o.aged ? 71 : 17, 69, o.aged)) + '</g><path d="' + FACE + '" fill="url(#' + id + 'f)"/>';
    s += '<ellipse cx="60" cy="68" rx="29.5" ry="4.6" fill="' + topc + '" stroke="' + (o.rim || '#e3dbc9') + '" stroke-width=".6"/>';     // block, top
    s += mushrooms;
    s += '<path d="M29.5 60 Q36 62.5 42 60.6 Q50 63 58 60.4 Q66 62.8 74 60.5 Q82 62.6 90.5 60 L90.5 104 Q90.5 110 84.5 110 L35.5 110 Q29.5 110 29.5 104 Z" ' +
         'fill="url(#' + id + 'p)" stroke="#9fb0b8" stroke-width="1.1"/>';                                                                   // plastic in front, cut edge
    s += '<path d="M33 66 Q32.8 86 33.2 104" fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" opacity=".75"/>';
    return s;
  }
  // the fused base of a cluster
  function knot(cx, cy, rx, fill, line) {
    return '<path d="M' + r1(cx - rx) + ' ' + r1(cy + 1) + ' Q' + r1(cx - rx * .8) + ' ' + r1(cy - 4) + ' ' + r1(cx) + ' ' + r1(cy - 4.6) +
      ' Q' + r1(cx + rx * .8) + ' ' + r1(cy - 4) + ' ' + r1(cx + rx) + ' ' + r1(cy + 1) + ' Z" fill="' + (fill || '#f3ecdf') + '" stroke="' + (line || '#d6c8af') + '" stroke-width=".6"/>';
  }

  // ---- king trumpet and Black Pearl: a stem from its base (bx, by) to the cap (tx, ty), stem width w, cap width cw and height ch.
  // late: an old cap, flat with its edge turning up. p: the colours (Black Pearl's caps are dark and marbled)
  var PAL = {
    KO: { k: ['#7c5637', '#96693f', '#b48c62'], ks: '#6f5038', o: ['#c7ab8b', '#a78a6b'], os: '#8d7458' },
    BP: { k: ['#25221f', '#3d3833', '#6b635b'], ks: '#1d1a18', o: ['#9b9188', '#7c736b'], os: '#5b534c', marble: true }
  };
  function kingDefs(id, p) {
    p = p || PAL.KO;   // the stem; the cap, darker in the middle and paler to the rim; an old cap
    return lin(id + 's', 1, 0, [[0, '#fffdf7'], [.55, '#f4ecdf'], [1, '#dccfb8']]) + rad(id + 'k', .5, .15, .95, [[0, p.k[0]], [.55, p.k[1]], [1, p.k[2]]]) +
      lin(id + 'o', 0, 1, [[0, p.o[0]], [1, p.o[1]]]);
  }
  function king(id, bx, by, tx, ty, w, cw, ch, late, p) {
    p = p || PAL.KO;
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
           ' Q' + r1(tx + cw * .42) + ' ' + r1(ty + ch * .25) + ' ' + r1(tx) + ' ' + r1(ty + ch * .32) + ' Q' + r1(tx - cw * .42) + ' ' + r1(ty + ch * .25) + ' ' + r1(tx - cw / 2) + ' ' + r1(ty - ch * .55) + ' Z" fill="url(#' + id + 'o)" stroke="' + p.os + '" stroke-width=".8"/>';
      c += '<path d="M' + r1(tx - cw * .4) + ' ' + r1(ty + ch * .05) + ' Q' + r1(tx) + ' ' + r1(ty + ch * .38) + ' ' + r1(tx + cw * .4) + ' ' + r1(ty + ch * .05) + '" fill="none" stroke="#e8dcc6" stroke-width="1.6" opacity=".9"/>';
    } else {      // a firm dome, its edge turned under
      c += '<path d="M' + r1(tx - cw / 2) + ' ' + r1(ty + 1.2) +
           ' C' + r1(tx - cw / 2) + ' ' + r1(ty - ch * .95) + ' ' + r1(tx - cw * .24) + ' ' + r1(ty - ch) + ' ' + r1(tx) + ' ' + r1(ty - ch) +
           ' C' + r1(tx + cw * .24) + ' ' + r1(ty - ch) + ' ' + r1(tx + cw / 2) + ' ' + r1(ty - ch * .95) + ' ' + r1(tx + cw / 2) + ' ' + r1(ty + 1.2) +
           ' Q' + r1(tx) + ' ' + r1(ty + ch * .42) + ' ' + r1(tx - cw / 2) + ' ' + r1(ty + 1.2) + ' Z" fill="url(#' + id + 'k)" stroke="' + p.ks + '" stroke-width=".7"/>';
      if (p.marble) {   // Black Pearl: paler marbling on the dark cap
        var R = rng(Math.round(tx * 31 + ty * 17));
        for (var m = 0; m < 7; m++) c += el(tx + (R() - .5) * cw * .62, ty - ch * (.28 + R() * .46), cw * (.04 + R() * .05), ch * (.06 + R() * .06), '#a2988e', ' opacity=".3"');
      }
      // the pale gills just under the rim, and a soft shine on the cap
      c += '<path d="M' + r1(tx - cw * .42) + ' ' + r1(ty + 1.6) + ' Q' + r1(tx) + ' ' + r1(ty + ch * .36) + ' ' + r1(tx + cw * .42) + ' ' + r1(ty + 1.6) + '" fill="none" stroke="#efe5d3" stroke-width="1.4" opacity=".85"/>';
      c += '<ellipse cx="' + r1(tx - cw * .17) + '" cy="' + r1(ty - ch * .58) + '" rx="' + r1(cw * .17) + '" ry="' + r1(ch * .2) + '" fill="#ffffff" opacity="' + (p.marble ? '.18' : '.28') + '" transform="rotate(-14 ' + r1(tx - cw * .17) + ' ' + r1(ty - ch * .58) + ')"/>';
    }
    return s + c + '</g>';
  }

  // ---- lion's mane: a soft round mass covered in hanging spines, longer towards the bottom. late: yellowed
  function maneDefs(id, late) {
    return rad(id + 'm', .42, .3, .75, late ? [[0, '#f7e7b8'], [.6, '#e8cb86'], [1, '#cfa760']] : [[0, '#ffffff'], [.6, '#f6f1e7'], [1, '#e2d8c5']]);
  }
  function mane(id, cx, cy, W, H, seed, late) {
    var R = rng(seed), a = W / 2, b = H / 2, i, u, v, s = '';
    var light = late ? ['#f2dc9f', '#ead08b', '#e0c27a'] : ['#ffffff', '#fbf8f1', '#f3eee4'];
    var dark = late ? '#b48644' : '#d5cab7', fur = late ? '#c99f5a' : '#e2d9ca';
    var s = el(cx, cy, a, b, 'url(#' + id + 'm)') + el(cx + a * .08, cy + b * .45, a * .82, b * .5, late ? '#b88c48' : '#cdbfa6', ' opacity=".22"');   // the shaded underside
    // fine fur all over: short spines pointing down
    var f = '';
    for (i = 0; i < W * H / 8; i++) {
      do { u = R() * 2 - 1; v = R() * 2 - 1; } while (u * u + v * v > .92);
      f += 'M' + r1(cx + u * a) + ' ' + r1(cy + v * b) + ' l' + r1((R() - .5) * .5) + ' ' + r1(1.6 + R() * 2.2);
    }
    s += '<path d="' + f + '" fill="none" stroke="' + fur + '" stroke-width=".6" stroke-linecap="round"/>';
    // spines over the whole head, longer the lower they start, the lower ones hanging over the upper ones; most with a darker edge
    var sp = [];
    for (i = 0; i < W * 2.2; i++) {
      var dx = (R() * 2 - 1) * .95, edge = b * Math.sqrt(1 - dx * dx), t = R();   // t: 0 high on the head, 1 at its bottom edge
      sp.push([cx + dx * a, cy - edge * .55 + t * edge * 1.45, H * (.06 + Math.pow(t, 1.5) * .36) * (.7 + R() * .5) * (1 - dx * dx * .4), dx, t]);
    }
    sp.sort(function (p, q) { return p[1] - q[1]; });
    sp.forEach(function (p) {
      var sway = (R() - .5) * (.6 + p[4]), w = .8 + R() * .7, c = light[Math.min(2, Math.floor(R() * 2.4 + (p[3] > .3 ? .8 : 0)))];
      var d = 'M' + r1(p[0]) + ' ' + r1(p[1]) + ' Q' + r1(p[0] + sway * .3) + ' ' + r1(p[1] + p[2] * .6) + ' ' + r1(p[0] + sway) + ' ' + r1(p[1] + p[2]);
      if (R() < .25 + p[4] * .5) s += '<path d="' + d + '" fill="none" stroke="' + dark + '" stroke-width="' + r1(w + .7) + '" stroke-linecap="round"/>';
      s += '<path d="' + d + '" fill="none" stroke="' + c + '" stroke-width="' + r1(w) + '" stroke-linecap="round"/>';
    });
    if (late) for (var j = 0; j < 7; j++) s += el(cx + (R() - .5) * W * .7, cy + (R() - .3) * H * .6, 2 + R() * 3, 1.5 + R() * 2, '#9c6a2e', ' opacity=".25"');
    return s;
  }
  // a lion's mane head in front of its bag, with a soft shadow behind it so it stands out from the white block
  function maneOnBag(id, cx, cy, W, H, seed) { return el(cx + 1.5, cy + 3, W * .54, H * .52, '#5b4a2c', ' opacity=".24"') + mane(id, cx, cy, W, H, seed); }
  // a cut in the side of a bag, pulled open a little
  function slit(cx, y, hw) {
    return '<path d="M' + (cx - hw) + ' ' + y + ' Q' + cx + ' ' + (y + 3.6) + ' ' + (cx + hw) + ' ' + y + ' Q' + cx + ' ' + (y - .9) + ' ' + (cx - hw) + ' ' + y +
      ' Z" fill="#cfb994" stroke="#8b9ca4" stroke-width=".9" stroke-linejoin="round"/>';
  }

  // ---- shiitake: a short, firm stem from (bx, by) to the cap at (tx, ty); cap width cw and height ch.
  // late: flat, its edge turned up, cracked
  function shiiDefs(id) {
    return rad(id + 'h', .45, .2, .9, [[0, '#5a3016'], [.55, '#7f4720'], [1, '#a86d3c']]) +
      lin(id + 't', 1, 0, [[0, '#fbf4e6'], [.6, '#efe2c9'], [1, '#d8c19c']]) + lin(id + 'q', 0, 1, [[0, '#b37c4c'], [1, '#93603a']]) +
      lin(id + 'bf', 1, 0, [[0, '#a2653a'], [.55, '#8a522b'], [1, '#6c3c1d']]);
  }
  function shii(id, bx, by, tx, ty, w, cw, ch, late, seed) {
    var L = by - ty, lean = Math.atan2(tx - bx, L) * 180 / Math.PI, R = rng(seed);
    var s = '<path d="M' + r1(bx - w * .55) + ' ' + r1(by) + ' C' + r1(bx - w * .5) + ' ' + r1(by - L * .45) + ' ' + r1(tx - w * .5) + ' ' + r1(ty + L * .35) + ' ' + r1(tx - w * .45) + ' ' + r1(ty) +
      ' L' + r1(tx + w * .45) + ' ' + r1(ty) + ' C' + r1(tx + w * .5) + ' ' + r1(ty + L * .35) + ' ' + r1(bx + w * .5) + ' ' + r1(by - L * .45) + ' ' + r1(bx + w * .55) + ' ' + r1(by) +
      ' Z" fill="url(#' + id + 't)" stroke="#cbb48f" stroke-width=".6"/>';
    s += '<path d="M' + r1(tx - w * .1) + ' ' + r1(ty + 2) + ' Q' + r1((tx + bx) / 2) + ' ' + r1(ty + L * .5) + ' ' + r1(bx - w * .1) + ' ' + r1(by - 1.5) + '" fill="none" stroke="#e4d5b9" stroke-width=".7"/>';   // fibres
    var c = '<g transform="rotate(' + r1(lean * .7) + ' ' + r1(tx) + ' ' + r1(ty) + ')">';
    if (late) {
      c += '<path d="M' + r1(tx - cw / 2) + ' ' + r1(ty - ch * .5) + ' Q' + r1(tx - cw * .3) + ' ' + r1(ty - ch * .05) + ' ' + r1(tx) + ' ' + r1(ty - ch * .22) +
           ' Q' + r1(tx + cw * .3) + ' ' + r1(ty - ch * .05) + ' ' + r1(tx + cw / 2) + ' ' + r1(ty - ch * .5) +
           ' Q' + r1(tx + cw * .46) + ' ' + r1(ty + ch * .32) + ' ' + r1(tx) + ' ' + r1(ty + ch * .36) + ' Q' + r1(tx - cw * .46) + ' ' + r1(ty + ch * .32) + ' ' + r1(tx - cw / 2) + ' ' + r1(ty - ch * .5) +
           ' Z" fill="url(#' + id + 'q)" stroke="#6e4426" stroke-width=".7"/>';
      c += '<path d="M' + r1(tx - cw * .44) + ' ' + r1(ty - ch * .22) + ' Q' + r1(tx) + ' ' + r1(ty + ch * .5) + ' ' + r1(tx + cw * .44) + ' ' + r1(ty - ch * .22) + '" fill="none" stroke="#eadcc4" stroke-width="1.6"/>';   // gills under the raised edge
      var cr = '';
      for (var k = 0; k < 6; k++) {   // cracks in the dry skin
        var cx0 = tx + (R() - .5) * cw * .7, cy0 = ty - ch * (.05 + R() * .15);
        cr += 'M' + r1(cx0) + ' ' + r1(cy0) + ' l' + r1((R() - .5) * 4) + ' ' + r1(-1 - R() * 2) + ' l' + r1((R() - .5) * 3) + ' ' + r1(-.5 - R() * 1.5);
      }
      c += '<path d="' + cr + '" fill="none" stroke="#e6cfae" stroke-width=".6" stroke-linecap="round"/>';
    } else {
      // a dome, its edge rolled under, flecked white towards the edge
      c += '<path d="M' + r1(tx - cw / 2) + ' ' + r1(ty + ch * .1) + ' C' + r1(tx - cw * .5) + ' ' + r1(ty - ch * .8) + ' ' + r1(tx - cw * .25) + ' ' + r1(ty - ch) + ' ' + r1(tx) + ' ' + r1(ty - ch) +
           ' C' + r1(tx + cw * .25) + ' ' + r1(ty - ch) + ' ' + r1(tx + cw * .5) + ' ' + r1(ty - ch * .8) + ' ' + r1(tx + cw / 2) + ' ' + r1(ty + ch * .1) +
           ' Q' + r1(tx) + ' ' + r1(ty + ch * .38) + ' ' + r1(tx - cw / 2) + ' ' + r1(ty + ch * .1) + ' Z" fill="url(#' + id + 'h)" stroke="#4b2812" stroke-width=".7"/>';
      c += '<path d="M' + r1(tx - cw * .48) + ' ' + r1(ty + ch * .07) + ' Q' + r1(tx) + ' ' + r1(ty + ch * .4) + ' ' + r1(tx + cw * .48) + ' ' + r1(ty + ch * .07) + '" fill="none" stroke="#bb8553" stroke-width="1.5" opacity=".9"/>';   // the rolled edge
      for (var i = 0; i < 16; i++) {
        var u = (R() - .5) * 1.7, v = .35 + R() * .5;
        c += el(tx + u * cw * .42, ty - ch * (1 - v) + Math.abs(u) * ch * .15, .5 + R() * 1.1, .35 + R() * .5, '#f4e8d4', ' opacity=".85"');
      }
      c += el(tx - cw * .15, ty - ch * .62, cw * .16, ch * .16, '#ffffff', ' opacity=".18"');
    }
    return s + c + '</g>';
  }
  // bumps on a browned block's skin
  function bumps(seed, x0, x1, y0, y1, n) {
    var R = rng(seed), s = '';
    for (var i = 0; i < n; i++) {
      var x = x0 + R() * (x1 - x0), y = y0 + R() * (y1 - y0), r = 1.3 + R() * 2.3, lit = x < (x0 + x1) / 2;
      s += el(x, y, r, r * .82, lit ? '#a96d40' : '#8d5530') + el(x - r * .28, y - r * .32, r * .42, r * .3, lit ? '#c48a58' : '#a66c40', ' opacity=".85"');
    }
    return s;
  }
  // a browned block out of its bag: a brown, bumpy, leathery skin. Needs shiiDefs
  function bare(id, x0, x1, top, seed) {
    var cx = (x0 + x1) / 2, rx = (x1 - x0) / 2;
    var face = 'M' + x0 + ' ' + top + ' L' + x1 + ' ' + top + ' L' + x1 + ' 107 Q' + x1 + ' 111 ' + (x1 - 4) + ' 111 L' + (x0 + 4) + ' 111 Q' + x0 + ' 111 ' + x0 + ' 107 Z';
    var s = '<defs><clipPath id="' + id + 'bc"><path d="' + face + '"/></clipPath></defs>' + shadow(rx + 3, cx) + '<path d="' + face + '" fill="url(#' + id + 'bf)"/>';
    s += '<g clip-path="url(#' + id + 'bc)">' + bumps(seed, x0, x1, top, 111, 62) + '</g>';
    s += el(cx, top, rx, rx * .15, '#9c6238', ' stroke="#74421f" stroke-width=".6"');
    var R = rng(seed + 9);
    for (var i = 0; i < 9; i++) s += el(cx + (R() - .5) * rx * 1.5, top + (R() - .5) * rx * .16, 1.2 + R() * 1.6, .6 + R() * .6, '#b47a48', ' opacity=".8"');
    return s;
  }
  // the top of a browned block, for the pick pictures. Needs shiiDefs
  function slab(id, seed) {
    var face = 'M18 99 L102 99 L102 108 Q102 111 99 111 L21 111 Q18 111 18 108 Z';
    return '<defs><clipPath id="' + id + 'bc"><path d="' + face + '"/></clipPath></defs>' + shadow(44) + '<path d="' + face + '" fill="url(#' + id + 'bf)"/>' +
      '<g clip-path="url(#' + id + 'bc)">' + bumps(seed, 18, 102, 99, 111, 34) + '</g>' + el(60, 99, 42, 4, '#9c6238', ' stroke="#74421f" stroke-width=".6"');
  }

  // ---- chestnut: a long, slender stem with the ring left by the veil, and a small scaly cap, golden-brown and shiny.
  // late: opened flat and paler
  // the same small-capped cluster mushroom in other colours: chestnut (golden, scaly), nameko (glossy orange, slippery), pioppino
  // (dark brown, paler rim, a clear ring)
  var CPAL = {
    CN: { cap: ['#7a3812', '#a5551c', '#d28a3b'], stem: ['#fbf2dc', '#f0e0bc', '#d9c193'], old: ['#d39a55', '#b47a3c'], line: '#6b300f', oldLine: '#8a5424',
          stemLine: '#cdb385', ring: '#c4904e', scales: '#5a260b', shine: .5 },
    NM: { cap: ['#8d3c0c', '#c0601c', '#e2873a'], stem: ['#fdf6e8', '#f3e6cc', '#e0cca4'], old: ['#d9944a', '#bf7630'], line: '#7a320b', oldLine: '#9a5a22',
          stemLine: '#dccaa6', ring: '', scales: '', shine: .75 },
    PP: { cap: ['#3f2a1b', '#6a4a31', '#b08b66'], stem: ['#fbf7ee', '#efe6d4', '#d8c8aa'], old: ['#9c7b5a', '#7d5f43'], line: '#2f1f14', oldLine: '#5c4430',
          stemLine: '#d3c3a4', ring: '#a08664', scales: '', shine: .3 }
  };
  function chestDefs(id, p) {
    p = p || CPAL.CN;
    return rad(id + 'n', .5, .2, .85, [[0, p.cap[0]], [.5, p.cap[1]], [1, p.cap[2]]]) +
      lin(id + 'u', 1, 0, [[0, p.stem[0]], [.6, p.stem[1]], [1, p.stem[2]]]) + lin(id + 'v', 0, 1, [[0, p.old[0]], [1, p.old[1]]]);
  }
  function chest(id, bx, by, tx, ty, w, cw, ch, late, seed, p) {
    p = p || CPAL.CN;
    var L = by - ty, lean = Math.atan2(tx - bx, L) * 180 / Math.PI, R = rng(seed), mx = (bx + tx) / 2 + (R() - .5) * 3, my = ty + L * .5;
    var s = '<path d="M' + r1(bx - w / 2) + ' ' + r1(by) + ' Q' + r1(mx - w / 2) + ' ' + r1(my) + ' ' + r1(tx - w * .42) + ' ' + r1(ty + 1) +
      ' L' + r1(tx + w * .42) + ' ' + r1(ty + 1) + ' Q' + r1(mx + w / 2) + ' ' + r1(my) + ' ' + r1(bx + w / 2) + ' ' + r1(by) + ' Z" fill="url(#' + id + 'u)" stroke="' + p.stemLine + '" stroke-width=".45"/>';
    var ry = ty + Math.min(5, L * .22), rx = tx + (mx - tx) * .2;
    if (p.ring) s += '<path d="M' + r1(rx - w * .55) + ' ' + r1(ry) + ' Q' + r1(rx) + ' ' + r1(ry + 1.2) + ' ' + r1(rx + w * .55) + ' ' + r1(ry) + '" fill="none" stroke="' + p.ring + '" stroke-width=".8"/>';
    var c = '<g transform="rotate(' + r1(lean * .75) + ' ' + r1(tx) + ' ' + r1(ty) + ')">';
    if (late) {
      c += '<path d="M' + r1(tx - cw / 2) + ' ' + r1(ty - ch * .1) + ' Q' + r1(tx - cw * .25) + ' ' + r1(ty - ch * .55) + ' ' + r1(tx) + ' ' + r1(ty - ch * .6) +
           ' Q' + r1(tx + cw * .25) + ' ' + r1(ty - ch * .55) + ' ' + r1(tx + cw / 2) + ' ' + r1(ty - ch * .1) +
           ' Q' + r1(tx + cw * .25) + ' ' + r1(ty + ch * .35) + ' ' + r1(tx) + ' ' + r1(ty + ch * .2) + ' Q' + r1(tx - cw * .25) + ' ' + r1(ty + ch * .35) + ' ' + r1(tx - cw / 2) + ' ' + r1(ty - ch * .1) +
           ' Z" fill="url(#' + id + 'v)" stroke="' + p.oldLine + '" stroke-width=".6"/>';
      c += '<path d="M' + r1(tx - cw * .42) + ' ' + r1(ty) + ' Q' + r1(tx) + ' ' + r1(ty + ch * .4) + ' ' + r1(tx + cw * .42) + ' ' + r1(ty) + '" fill="none" stroke="#ead4a8" stroke-width="1.1"/>';
    } else {
      c += '<path d="M' + r1(tx - cw / 2) + ' ' + r1(ty + ch * .15) + ' C' + r1(tx - cw / 2) + ' ' + r1(ty - ch * .85) + ' ' + r1(tx - cw * .24) + ' ' + r1(ty - ch) + ' ' + r1(tx) + ' ' + r1(ty - ch) +
           ' C' + r1(tx + cw * .24) + ' ' + r1(ty - ch) + ' ' + r1(tx + cw / 2) + ' ' + r1(ty - ch * .85) + ' ' + r1(tx + cw / 2) + ' ' + r1(ty + ch * .15) +
           ' Q' + r1(tx) + ' ' + r1(ty + ch * .45) + ' ' + r1(tx - cw / 2) + ' ' + r1(ty + ch * .15) + ' Z" fill="url(#' + id + 'n)" stroke="' + p.line + '" stroke-width=".55"/>';
      if (p.scales) for (var i = 0; i < 8; i++) {   // the scales
        var u = (R() - .5) * 1.5, sx = tx + u * cw * .38, sy = ty - ch * (.7 - R() * .45) + Math.abs(u) * ch * .12, sz = cw * .045;
        c += '<path d="M' + r1(sx - sz) + ' ' + r1(sy) + ' L' + r1(sx + sz) + ' ' + r1(sy) + ' L' + r1(sx + u * .3) + ' ' + r1(sy + sz * 1.6) + ' Z" fill="' + p.scales + '" opacity=".7"/>';
      }
      c += el(tx - cw * .15, ty - ch * .6, cw * .15, ch * .14, '#fff3d6', ' opacity="' + p.shine + '"');   // a wet shine
    }
    return s + c + '</g>';
  }
  // a chestnut cluster from one base at (x, y): each [dx, dy to the cap, stem width, cap width, cap height], scaled by k
  var CN_BAG = [[-16, -27, 3.4, 13, 6], [17, -29, 3.4, 13, 6], [0, -38, 3.8, 15, 6.5], [-10, -21, 3.2, 12, 5.5], [11, -20, 3.2, 12, 5.5],
                [-23, -13, 3, 11, 5], [24, -14, 3, 11, 5], [1, -11, 3, 11, 5]];
  var CN_FEW = [[-12, -37, 3.4, 14, 6.5], [13, -39, 3.4, 14, 6.5], [0, -49, 3.6, 15, 7], [-22, -25, 3.2, 13, 6], [22, -27, 3.2, 13, 6]];
  function chestCluster(id, x, y, k, late, list, p) {
    p = p || CPAL.CN;
    return list.map(function (m, i) {
      return chest(id, x + m[0] * .3 * k, y, x + m[0] * k, y + m[1] * k, m[2] * k, m[3] * k * (late ? 1.35 : 1), m[4] * k, late, 20 + i, p);
    }).join('') + knot(x, y, 8 * k, p.stem[1], p.stemLine);
  }
  // nameko: a dense mound of small round caps on short stems; pioppino: fewer, bigger caps on long stems
  var NM_BAG = [[-14, -16, 3.2, 10, 5.5], [14, -17, 3.2, 10, 5.5], [0, -24, 3.4, 11, 6], [-7, -11, 3, 9.5, 5.2], [8, -12, 3, 9.5, 5.2],
                [-21, -8, 3, 9, 5], [21, -9, 3, 9, 5], [0, -9, 3, 10, 5.4], [-10, -21, 3, 9.5, 5.2], [11, -22, 3, 9.5, 5.2]];
  var NM_FEW = [[-11, -22, 3.4, 13, 7], [12, -24, 3.4, 13, 7], [0, -31, 3.6, 14, 7.5], [-21, -14, 3.2, 12, 6.5], [21, -15, 3.2, 12, 6.5], [1, -13, 3.2, 12, 6.5]];
  var PP_BAG = [[-14, -32, 3.4, 16, 6.5], [15, -34, 3.4, 16, 6.5], [0, -44, 3.8, 18, 7.5], [-24, -18, 3.2, 14, 6], [24, -20, 3.2, 14, 6]];
  var PP_FEW = [[-13, -40, 3.6, 18, 7.5], [14, -42, 3.6, 18, 7.5], [0, -52, 3.8, 20, 8], [-24, -26, 3.4, 16, 7], [24, -28, 3.4, 16, 7]];

  // ---- maitake: a rosette of wavy, overlapping fronds, grey-brown at the edge and pale towards the thick white base
  // one frond: a fan from (x, y) towards angle a (degrees, 0 = up), r long and w wide (degrees)
  function frond(x, y, a, r, w, seed, late) {
    var R = rng(seed), pts = [], n = 7, i;
    for (i = 0; i <= n; i++) {
      var t = i / n, ang = (a - w / 2 + t * w) * Math.PI / 180, rr = r * (.8 + .2 * Math.sin(t * Math.PI) + (R() - .5) * .07);
      pts.push([x + Math.sin(ang) * rr, y - Math.cos(ang) * rr]);
    }
    // a smooth, gently wavy edge through the points
    var edge = 'M' + r1(pts[0][0]) + ' ' + r1(pts[0][1]);
    for (i = 1; i < n; i++) edge += ' Q' + r1(pts[i][0]) + ' ' + r1(pts[i][1]) + ' ' + r1((pts[i][0] + pts[i + 1][0]) / 2) + ' ' + r1((pts[i][1] + pts[i + 1][1]) / 2);
    edge += ' L' + r1(pts[n][0]) + ' ' + r1(pts[n][1]);
    var body = 'M' + r1(x) + ' ' + r1(y) + ' ' + edge.replace(/^M/, 'L') + ' Z';
    var inner = 'M' + r1(x) + ' ' + r1(y) + ' ' + pts.map(function (q) { return 'L' + r1(x + (q[0] - x) * .55) + ' ' + r1(y + (q[1] - y) * .55); }).join(' ') + ' Z';
    var s = '<path d="' + body + '" fill="' + (late ? '#a8988a' : '#7a6c5f') + '" stroke="' + (late ? '#7d7066' : '#4f443b') + '" stroke-width=".55" stroke-linejoin="round"/>';
    s += '<path d="' + inner + '" fill="' + (late ? '#e4ddd3' : '#d9d0c3') + '" opacity=".75"/>';
    s += '<path d="' + edge + '" fill="none" stroke="' + (late ? '#8d7f73' : '#4a3f36') + '" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" opacity=".85"/>';   // the darker rim
    var ln = '';
    for (i = 1; i < n; i += 2) ln += 'M' + r1(x + (pts[i][0] - x) * .25) + ' ' + r1(y + (pts[i][1] - y) * .25) + ' L' + r1(x + (pts[i][0] - x) * .9) + ' ' + r1(y + (pts[i][1] - y) * .9);
    return s + '<path d="' + ln + '" stroke="#3d342d" stroke-width=".4" opacity=".35"/>';
  }
  // the whole cluster from its base at (x, y), k = size
  function maitake(id, x, y, k, seed, late) {
    var R = rng(seed), s = '', i;
    // the thick, branched white base
    s += '<path d="M' + r1(x - 9 * k) + ' ' + r1(y) + ' Q' + r1(x - 7 * k) + ' ' + r1(y - 9 * k) + ' ' + r1(x) + ' ' + r1(y - 12 * k) + ' Q' + r1(x + 7 * k) + ' ' + r1(y - 9 * k) + ' ' +
         r1(x + 9 * k) + ' ' + r1(y) + ' Z" fill="#efe9de" stroke="#cfc4b2" stroke-width=".6"/>';
    // back row, then middle, then front: each frond from a point on the base, fanning out and up
    // [first angle, last angle, fronds, length, fan width (degrees), height of the row on the base]: broad fans, the lower rows
    // spreading out sideways, overlapping like the layers of a bush
    var rows = [[-55, 55, 6, 25, 44, -11], [-80, 80, 6, 21, 46, -7], [-100, 100, 6, 16, 48, -3]];
    rows.forEach(function (rw, ri) {
      for (i = 0; i < rw[2]; i++) {
        var a = rw[0] + (i + .5) * (rw[1] - rw[0]) / rw[2] + (R() - .5) * 8, ax = x + Math.sin(a * Math.PI / 180) * 4 * k, ay = y + rw[5] * k + (R() - .5) * 2 * k;
        s += frond(ax, ay, a, rw[3] * k * (.85 + R() * .3), rw[4] + R() * 12, seed * 31 + ri * 7 + i, late);
      }
    });
    if (late) for (i = 0; i < 30; i++) s += el(x + (R() - .5) * 50 * k, y - R() * 30 * k, .5 + R() * .4, .4 + R() * .3, '#fbfbf7', ' opacity=".9"');   // white spore dust
    return s;
  }
  // the primordium in the sealed bag: a dark grey, brain-like lump on top of the block, beaded with yellowish drops
  function primordium(cx, cy, seed) {
    var R = rng(seed), s = '';
    for (var i = 0; i < 9; i++) {
      var x = cx + (R() - .5) * 20, y = cy - R() * 6, r = 3 + R() * 3.2;
      s += el(x, y, r, r * .8, '#6b6661', ' stroke="#4c4844" stroke-width=".5"') + el(x - r * .3, y - r * .3, r * .4, r * .25, '#8f8a84', ' opacity=".8"');
    }
    for (i = 0; i < 6; i++) s += el(cx + (R() - .5) * 18, cy - 2 - R() * 6, .9, .9, '#e8c35a', ' opacity=".9"');
    return s;
  }

  // ---- cordyceps: a filter-lid jar of brown rice and broth; the rice goes white in the dark, then orange clubs grow up in the light
  // stage: 0 just made, 1 colonised and turning orange, 2 clubs growing (h = how tall, 0 to 1); bumpy: swollen tips
  function jar(id, stage, h, seed, bumpy) {
    var R = rng(seed), s = '<defs>' + lin(id + 'jg', 1, 0, [[0, '#ffffff', .6], [.22, '#ffffff', .12], [.8, '#ffffff', .04], [1, '#9fb1ba', .28]]) +
      lin(id + 'cl', 1, 0, [[0, '#f59a3a'], [.5, '#ec7a1c'], [1, '#d6620d']]) + '</defs>' + shadow(30);
    s += '<rect x="31" y="36" width="58" height="74" rx="9" fill="#e3ebee" fill-opacity=".45"/>';   // the glass behind
    var top = 88, rice = stage === 0 ? '#e9dcc0' : stage === 1 ? '#f6efe2' : '#f3b46e';
    var bed = 'M32 ' + top + ' Q60 ' + (top - 3) + ' 88 ' + top + ' L88 102 Q88 109 81 109 L39 109 Q32 109 32 102 Z';
    s += '<defs><clipPath id="' + id + 'rc"><path d="' + bed + '"/></clipPath></defs><path d="' + bed + '" fill="' + rice + '"/>';
    s += '<g clip-path="url(#' + id + 'rc)">' + scatter(seed, 70, top - 2, stage === 0 ? ['#d8c6a0', '#cdb88e', '#e2d3b3'] : stage === 1 ? ['#ffffff', '#efe6d6', '#f4d2a8'] :
                                                ['#f6c58c', '#ef9f4f', '#fbe0bd'], [.7, 1.5], [.5, 1], true) + '</g>';
    if (stage === 0) s += '<path d="M32.5 104 Q60 102.5 87.5 104 L87.5 106 Q60 107.5 32.5 106 Z" fill="#c9a96e" opacity=".5"/>';   // broth in the bottom
    if (stage === 1) for (var p = 0; p < 7; p++) s += el(38 + R() * 44, top - 1 - R() * 2, 1.1, 1.6, '#f08a2a');   // the first pins
    if (stage === 2) {
      var n = 11, cl = '';
      for (var i = 0; i < n; i++) {
        var x = 38 + (i + R() * .6) * 44 / n, len = (24 + R() * 22) * h, lean = (R() - .5) * 6, w = 2.4 + R() * .8, ty = top - len;
        cl += '<path d="M' + r1(x) + ' ' + top + ' Q' + r1(x + lean * .3) + ' ' + r1(top - len * .5) + ' ' + r1(x + lean) + ' ' + r1(ty) + '" fill="none" stroke="url(#' + id + 'cl)" stroke-width="' + r1(w) + '" stroke-linecap="round"/>';
        cl += el(x + lean, ty - (bumpy ? 1.2 : .4), w * (bumpy ? .95 : .62), w * (bumpy ? 1.35 : .8), bumpy ? '#e0661a' : '#ef8a2c');
        if (bumpy) for (var b = 0; b < 4; b++) cl += el(x + lean + (R() - .5) * w * 1.2, ty - 1.2 + (R() - .5) * w * 1.6, .45, .45, '#f8b26a');
        cl += '<path d="M' + r1(x - w * .2) + ' ' + (top - 2) + ' Q' + r1(x + lean * .3 - w * .2) + ' ' + r1(top - len * .5) + ' ' + r1(x + lean - w * .2) + ' ' + r1(ty + 2) + '" fill="none" stroke="#ffd39b" stroke-width=".6" opacity=".7"/>';
      }
      s += cl;
    }
    s += '<rect x="31" y="36" width="58" height="74" rx="9" fill="url(#' + id + 'jg)" stroke="#9fb0b8" stroke-width="1.1"/>';            // glass
    s += '<path d="M35.5 44 Q34.5 74 35.5 103" fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" opacity=".8"/>';
    s += '<rect x="34" y="27" width="52" height="10" rx="2" fill="#a7b0b5" stroke="#8a949a" stroke-width=".8"/>' +                        // metal band
      '<path d="M35 30h50M35 33h50" stroke="#c3cacd" stroke-width=".7"/>';
    s += '<ellipse cx="60" cy="27" rx="26" ry="3.2" fill="#bcc4c8" stroke="#8a949a" stroke-width=".8"/>' + el(60, 27, 9, 1.6, '#fbfbf8', ' stroke="#d5dadc" stroke-width=".5"');   // lid and filter
    return s;
  }

  // ---- reishi: a conk on its stem. The stem from (sx, sy) up under the cap; the cap's top centred at (cx, cy), rw wide and rh deep.
  // rim: the width of the pale growing edge (0 = gone); dust: brown spores over it
  function conkDefs(id) {
    return rad(id + 'g', .5, .02, 1.05, [[0, '#3c0e08'], [.38, '#6a1c0f'], [.72, '#963316'], [1, '#bb5a26']]) +
      lin(id + 'e', 0, 1, [[0, '#fbf3d9'], [1, '#ecd9a6']]) + lin(id + 'w', 1, 0, [[0, '#6e2010'], [.45, '#9a3a1b'], [1, '#55170c']]);
  }
  // the cap seen from the front and a little above: kidney-shaped, with a notch at the back where the stem joins
  function kidney(cx, cy, rw, rh) {
    return 'M' + r1(cx - rw) + ' ' + r1(cy) +
      ' C' + r1(cx - rw) + ' ' + r1(cy - rh * 1.12) + ' ' + r1(cx - rw * .35) + ' ' + r1(cy - rh * 1.08) + ' ' + r1(cx - rw * .12) + ' ' + r1(cy - rh * .94) +
      ' Q' + r1(cx) + ' ' + r1(cy - rh * .84) + ' ' + r1(cx + rw * .12) + ' ' + r1(cy - rh * .94) +
      ' C' + r1(cx + rw * .35) + ' ' + r1(cy - rh * 1.08) + ' ' + r1(cx + rw) + ' ' + r1(cy - rh * 1.12) + ' ' + r1(cx + rw) + ' ' + r1(cy) +
      ' C' + r1(cx + rw) + ' ' + r1(cy + rh * 1.3) + ' ' + r1(cx - rw) + ' ' + r1(cy + rh * 1.3) + ' ' + r1(cx - rw) + ' ' + r1(cy) + ' Z';
  }
  function conk(id, sx, sy, cx, cy, rw, rh, rim, dusty, seed) {
    var z = id + 'z' + seed, sw = Math.max(3, rw * .12), mid = sy - (sy - cy) * .5;
    var s = '<path d="M' + r1(sx - sw) + ' ' + r1(sy) + ' C' + r1(sx - sw * 1.1) + ' ' + r1(mid) + ' ' + r1(cx - sw) + ' ' + r1(cy + rh * .5) + ' ' + r1(cx - sw * .9) + ' ' + r1(cy - rh * .2) +
      ' L' + r1(cx + sw * .9) + ' ' + r1(cy - rh * .2) + ' C' + r1(cx + sw) + ' ' + r1(cy + rh * .5) + ' ' + r1(sx + sw * 1.1) + ' ' + r1(mid) + ' ' + r1(sx + sw) + ' ' + r1(sy) +
      ' Z" fill="url(#' + id + 'w)"/>';
    s += '<path d="M' + r1(sx - sw * .45) + ' ' + r1(sy - 1.5) + ' C' + r1(sx - sw * .5) + ' ' + r1(mid) + ' ' + r1(cx - sw * .45) + ' ' + r1(cy + rh * .6) + ' ' + r1(cx - sw * .4) + ' ' + r1(cy + rh) +
      '" fill="none" stroke="#d07a4c" stroke-width=".9" opacity=".55"/>';                                    // the stem's shine
    s += '<path d="' + kidney(cx, cy + Math.max(1.6, rh * .2), rw * .985, rh) + '" fill="#efe6d3" stroke="#cfc1a2" stroke-width=".5"/>';   // the white underside
    var inner = rim ? kidney(cx, cy - rim * .25, rw - rim, rh - rim * .5) : kidney(cx, cy, rw, rh);
    if (rim) s += '<path d="' + kidney(cx, cy, rw, rh) + '" fill="url(#' + id + 'e)" stroke="#d6bd88" stroke-width=".5"/>';          // the growing rim
    s += '<defs><clipPath id="' + z + '"><path d="' + inner + '"/></clipPath></defs>';
    s += '<path d="' + inner + '" fill="url(#' + id + 'g)"' + (rim ? '' : ' stroke="#4a140b" stroke-width=".55"') + '/>';
    var zs = '';   // growth zones: rings round the back of the cap
    [.32, .52, .72, .9].forEach(function (k) {
      var rx = rw * k, ry = rh * k * 1.25, y = cy - rh * .62;
      zs += 'M' + r1(cx - rx) + ' ' + r1(y) + ' A' + r1(rx) + ' ' + r1(ry) + ' 0 0 0 ' + r1(cx + rx) + ' ' + r1(y);
    });
    s += '<g clip-path="url(#' + z + ')"><path d="' + zs + '" fill="none" stroke="#2e0a05" stroke-width=".7" opacity=".3"/>';
    if (dusty) s += '<path d="' + inner + '" fill="#8b5a3c" opacity=".55"/>' + dust(seed + 50, cx - rw, cx + rw, cy - rh * 1.1, cy + rh, '#6e3f26', 60);
    else s += el(cx - rw * .28, cy - rh * .35, rw * .26, rh * .22, '#ffffff', ' opacity=".26"') + el(cx - rw * .32, cy - rh * .4, rw * .1, rh * .08, '#ffffff', ' opacity=".45"');
    return s + '</g>';
  }
  // reishi antlers: red-brown fingers reaching up for air, pale where they grow, with one short branch
  function antler(x, y, h, lean, seed) {
    var R = rng(seed), tx = x + lean, ty = y - h, mx = x + lean * .3 + (R() - .5) * 3, my = y - h * .5;
    var t = 'M' + x + ' ' + y + ' Q' + r1(mx) + ' ' + r1(my) + ' ' + r1(tx) + ' ' + r1(ty);
    var side = R() > .5 ? 1 : -1, bx = .25 * x + .5 * mx + .25 * tx, by = .25 * y + .5 * my + .25 * ty, ex = bx + side * (4 + R() * 3), ey = by - h * .3;
    var b = 'M' + r1(bx) + ' ' + r1(by) + ' Q' + r1(bx + side * 1.5) + ' ' + r1(by - h * .15) + ' ' + r1(ex) + ' ' + r1(ey);
    return '<path d="' + t + '" fill="none" stroke="#7e2914" stroke-width="4.6" stroke-linecap="round"/>' +
      '<path d="' + b + '" fill="none" stroke="#7e2914" stroke-width="3.4" stroke-linecap="round"/>' +
      '<path d="' + t + '" fill="none" stroke="#c0592f" stroke-width="1.2" stroke-linecap="round" opacity=".55" transform="translate(-1 0)"/>' +
      '<circle cx="' + r1(tx) + '" cy="' + r1(ty) + '" r="2.6" fill="#f5e3a9"/><circle cx="' + r1(ex) + '" cy="' + r1(ey) + '" r="2" fill="#f5e3a9"/>' +
      '<circle cx="' + r1(tx - .6) + '" cy="' + r1(ty - .7) + '" r="1" fill="#fffbea"/>';
  }

  // ---------- the pictures by name: the same for every species, then each species' own ----------
  var SHARED = {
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
    colonised: function (id) { return bag(id, 56, white(31)); }
  };

  var B = PAL.BP;
  var ART = {
    KO: {
      // the first flush: five firm king trumpets on the block
      harvest1: function (id) {
        return opened(id, { defs: kingDefs(id) },
          king(id, 49, 67, 47, 37, 8, 12.5, 6) + king(id, 71, 67, 73, 39, 8.5, 13, 6) +
          king(id, 41, 70, 35, 43, 10, 15, 7) + king(id, 79, 70, 85, 41, 10, 15, 7) + king(id, 60, 71, 60, 29, 12, 18, 8));
      },
      // the second flush: fewer and smaller, on an older block
      harvest2: function (id) {
        return opened(id, { aged: true, defs: kingDefs(id) },
          '<ellipse cx="51" cy="67.4" rx="3.4" ry="1.1" fill="#d9c7a2"/><ellipse cx="70" cy="68.4" rx="3" ry="1" fill="#d9c7a2"/>' +
          king(id, 46, 69, 43, 46, 9, 13, 6) + king(id, 77, 69, 80, 49, 8, 12, 5.5) + king(id, 62, 70, 63, 39, 10.5, 15, 7));
      },
      // When to pick: one at the right time, with markers 1 (cap) and 2 (stem), and one left too long
      ready: function (id) {
        return '<defs>' + kingDefs(id) + '</defs>' + shadow(18) + king(id, 60, 111, 60, 44, 20, 32, 14) + mark(88, 34, '1', 75, 40) + mark(90, 80, '2', 71, 80);
      },
      late: function (id) { return '<defs>' + kingDefs(id) + '</defs>' + shadow(18) + king(id, 60, 111, 60, 52, 18, 46, 13, true); },
      // the Home tile: two king trumpets
      tile: function (id) { return '<defs>' + kingDefs(id) + '</defs>' + king(id, 44, 108, 40, 52, 17, 26, 12) + king(id, 70, 110, 74, 34, 21, 32, 15); }
    },
    BP: {
      // a cluster of dark caps on thick white stems, all from one base
      harvest1: function (id) {
        return opened(id, { defs: kingDefs(id, B) },
          king(id, 57, 70, 40, 46, 6.5, 22, 7, false, B) + king(id, 63, 70, 80, 44, 6.5, 22, 7, false, B) +
          king(id, 60, 71, 60, 32, 8, 27, 8.5, false, B) +
          king(id, 58, 71, 45, 58, 7, 20, 6.5, false, B) + king(id, 62, 71, 76, 57, 7, 21, 6.5, false, B) + knot(60, 71, 10));
      },
      harvest2: function (id) {
        return opened(id, { aged: true, defs: kingDefs(id, B) }, '<ellipse cx="44" cy="67.6" rx="3.6" ry="1.1" fill="#d9c7a2"/>' +
          king(id, 58, 70, 47, 49, 6.5, 20, 6.5, false, B) + king(id, 62, 70, 75, 46, 7, 22, 7, false, B) + knot(60, 70, 8));
      },
      ready: function (id) {
        return '<defs>' + kingDefs(id, B) + '</defs>' + shadow(30) +
          king(id, 57, 111, 32, 76, 12, 38, 11, false, B) + king(id, 63, 111, 88, 74, 12, 38, 11, false, B) +
          king(id, 60, 112, 60, 55, 14, 44, 13, false, B) + knot(60, 112, 15) + mark(104, 32, '1', 81, 55) + mark(102, 102, '2', 72, 109);
      },
      late: function (id) {
        return '<defs>' + kingDefs(id, B) + '</defs>' + shadow(32) +
          king(id, 57, 111, 30, 80, 11, 44, 12, true, B) + king(id, 63, 111, 90, 78, 11, 44, 12, true, B) +
          king(id, 60, 112, 60, 60, 13, 50, 13, true, B) + knot(60, 112, 15) + dust(7, 12, 108, 50, 84, '#fbf9f5', 46);
      },
      tile: function (id) {
        return '<defs>' + kingDefs(id, B) + '</defs>' + king(id, 56, 110, 34, 66, 11, 34, 11, false, B) + king(id, 64, 110, 84, 50, 12, 38, 12, false, B) + knot(60, 110, 12);
      }
    },
    LM: {
      colonised: function (id) { return bag(id, 56, wispy(41)); },
      // the head comes out of a cut in the side of the bag
      harvest1: function (id) { return '<defs>' + maneDefs(id) + '</defs>' + bag(id, 56, wispy(43, false, '#e2cfab')) + slit(60, 74, 23) + maneOnBag(id, 60, 85, 44, 28, 7); },
      // the next head from a second cut; the first cut has closed up
      harvest2: function (id) {
        return '<defs>' + maneDefs(id) + '</defs>' + bag(id, 56, wispy(47, true, '#dcc6a0')) +
          '<path d="M43 69 Q51 71 59 69" fill="none" stroke="#a5b3b9" stroke-width="1.1" stroke-linecap="round"/>' + slit(64, 83, 17) + maneOnBag(id, 64, 92, 32, 20, 9);
      },
      ready: function (id) { return '<defs>' + maneDefs(id) + '</defs>' + shadow(28) + mane(id, 60, 64, 60, 46, 11) + mark(104, 100, '1', 82, 97) + mark(102, 22, '2', 68, 44); },
      late: function (id) { return '<defs>' + maneDefs(id, true) + '</defs>' + shadow(28) + mane(id, 60, 64, 60, 46, 13, true); },
      tile: function (id) { return '<defs>' + maneDefs(id) + '</defs>' + mane(id, 60, 58, 66, 48, 15); }
    },
    SH: {
      // browned in its bag: bumpy brown skin, brown liquid in the bottom
      browned: function (id) { return bag(id, 56, browned(51)); },
      // the bare block fruiting from its top and sides
      harvest1: function (id) {
        return '<defs>' + shiiDefs(id) + '</defs>' + bare(id, 30, 90, 64, 53) +
          shii(id, 34, 86, 24, 80, 6, 20, 7, false, 3) + shii(id, 86, 92, 97, 87, 6, 19, 7, false, 4) +
          shii(id, 46, 63, 42, 52, 7, 24, 9, false, 5) + shii(id, 73, 63, 78, 50, 7, 24, 9, false, 6) + shii(id, 60, 64, 60, 44, 8, 28, 10, false, 7);
      },
      harvest2: function (id) {
        return '<defs>' + shiiDefs(id) + '</defs>' + bare(id, 32, 88, 68, 57) +
          shii(id, 47, 67, 44, 54, 6.5, 22, 8, false, 8) + shii(id, 70, 67, 75, 52, 7, 25, 9, false, 9) + shii(id, 85, 94, 95, 90, 5.5, 16, 6, false, 10);
      },
      ready: function (id) {
        return '<defs>' + shiiDefs(id) + '</defs>' + slab(id, 61) + shii(id, 60, 99, 60, 74, 16, 66, 23, false, 12) + mark(106, 46, '1', 91, 76) + mark(104, 88, '2', 70, 97);
      },
      late: function (id) {
        return '<defs>' + shiiDefs(id) + '</defs>' + slab(id, 63) + shii(id, 60, 99, 60, 77, 15, 78, 20, true, 14) + dust(5, 24, 96, 93, 104, '#f7f2ea', 34);
      },
      tile: function (id) { return '<defs>' + shiiDefs(id) + '</defs>' + shii(id, 44, 110, 40, 82, 12, 46, 15, false, 16) + shii(id, 74, 110, 78, 68, 13, 54, 18, false, 17); }
    },
    CN: {
      // colonised and turning orange: the sign to fruit
      colonised: function (id) {
        return bag(id, 56, function () {
          return '<defs>' + lin(id + 'oa', 0, 1, [[0, '#e8953d', .5], [.55, '#e8953d', .12], [1, '#e8953d', 0]]) + '</defs>' +
            '<rect x="28" y="50" width="64" height="62" fill="#f4e6cd"/>' + amber(61, 52) + '<rect x="28" y="50" width="64" height="62" fill="url(#' + id + 'oa)"/>';
        });
      },
      harvest1: function (id) {
        return opened(id, { defs: chestDefs(id), face: '#f5e3c4', top: '#f3d9ad', rim: '#e2bd84', tex: amber(67, 69) }, chestCluster(id, 60, 70, 1, false, CN_BAG));
      },
      harvest2: function (id) {
        return opened(id, { aged: true, defs: chestDefs(id), face: '#efd8b3', top: '#ecd0a2', rim: '#dbb57c', tex: amber(73, 69) },
          chestCluster(id, 58, 70, .85, false, CN_FEW));
      },
      ready: function (id) {
        return '<defs>' + chestDefs(id) + '</defs>' + shadow(26) + chestCluster(id, 60, 111, 1.55, false, CN_FEW) + mark(102, 20, '1', 70, 37) + mark(100, 100, '2', 67, 108);
      },
      late: function (id) { return '<defs>' + chestDefs(id) + '</defs>' + shadow(28) + chestCluster(id, 60, 111, 1.55, true, CN_FEW); },
      tile: function (id) { return '<defs>' + chestDefs(id) + '</defs>' + chestCluster(id, 60, 110, 1.6, false, CN_FEW.slice(0, 3)); }
    },
    NM: {
      harvest1: function (id) {
        return opened(id, { defs: chestDefs(id, CPAL.NM) }, '<ellipse cx="60" cy="68" rx="26" ry="3.6" fill="#e6dccb" opacity=".8"/>' +   // the scratched top
          chestCluster(id, 60, 70, 1, false, NM_BAG, CPAL.NM));
      },
      harvest2: function (id) { return opened(id, { aged: true, defs: chestDefs(id, CPAL.NM) }, chestCluster(id, 60, 70, .9, false, NM_FEW.slice(0, 4), CPAL.NM)); },
      ready: function (id) {
        return '<defs>' + chestDefs(id, CPAL.NM) + '</defs>' + shadow(26) + chestCluster(id, 60, 111, 1.7, false, NM_FEW, CPAL.NM) + mark(102, 34, '1', 72, 58) + mark(100, 100, '2', 68, 108);
      },
      late: function (id) { return '<defs>' + chestDefs(id, CPAL.NM) + '</defs>' + shadow(28) + chestCluster(id, 60, 111, 1.7, true, NM_FEW, CPAL.NM); },
      tile: function (id) { return '<defs>' + chestDefs(id, CPAL.NM) + '</defs>' + chestCluster(id, 60, 108, 2, false, NM_FEW.slice(0, 4), CPAL.NM); }
    },
    PP: {
      // fruiting from a split in the side of the bag
      harvest1: function (id) {
        return '<defs>' + chestDefs(id, CPAL.PP) + '</defs>' + bag(id, 56, white(35)) + slit(60, 84, 9) + chestCluster(id, 60, 86, .78, false, PP_BAG, CPAL.PP);
      },
      harvest2: function (id) {
        return '<defs>' + chestDefs(id, CPAL.PP) + '</defs>' + bag(id, 56, white(37)) + '<path d="M54 84 Q60 85.6 66 84" fill="none" stroke="#a5b3b9" stroke-width="1.1" stroke-linecap="round"/>' +
          slit(64, 96, 8) + chestCluster(id, 64, 98, .62, false, PP_BAG.slice(0, 3), CPAL.PP);
      },
      ready: function (id) {
        return '<defs>' + chestDefs(id, CPAL.PP) + '</defs>' + shadow(26) + chestCluster(id, 60, 111, 1.45, false, PP_FEW, CPAL.PP) + mark(104, 22, '1', 72, 34) + mark(100, 100, '2', 68, 108);
      },
      late: function (id) { return '<defs>' + chestDefs(id, CPAL.PP) + '</defs>' + shadow(28) + chestCluster(id, 60, 111, 1.45, true, PP_FEW, CPAL.PP); },
      tile: function (id) { return '<defs>' + chestDefs(id, CPAL.PP) + '</defs>' + chestCluster(id, 60, 110, 1.55, false, PP_FEW.slice(0, 3), CPAL.PP); }
    },
    MT: {
      // colonised and sealed: the dark primordium forming on top inside the bag
      primordium: function (id) { return bag(id, 66, white(39), primordium(60, 69, 41)); },
      harvest1: function (id) { return opened(id, {}, maitake(id, 60, 70, 1.05, 43)); },
      harvest2: function (id) { return opened(id, { aged: true }, maitake(id, 60, 70, .75, 45)); },
      ready: function (id) { return shadow(30) + maitake(id, 60, 108, 1.75, 47) + mark(106, 30, '1', 90, 52) + mark(100, 104, '2', 70, 104); },
      late: function (id) { return shadow(30) + maitake(id, 60, 108, 1.75, 49, true); },
      tile: function (id) { return maitake(id, 60, 106, 1.9, 51); }
    },
    CM: {
      jar: function (id) { return jar(id, 0, 0, 61); },
      jarlit: function (id) { return jar(id, 1, 0, 63); },
      harvest1: function (id) { return jar(id, 2, 1, 65, true); },
      ready: function (id) { return jar(id, 2, 1.05, 67, true) + mark(104, 34, '1', 84, 44) + mark(104, 70, '2', 80, 50); },
      late: function (id) { return jar(id, 2, .4, 69); },
      tile: function (id) { return jar(id, 2, .95, 71, true); }
    },
    GL: {
      // colonised, the bag still closed: antlers rising inside it
      antlers: function (id) { return bag(id, 72, white(33), antler(47, 75, 21, -5, 3) + antler(60, 75, 27, 2, 4) + antler(73, 75, 19, 6, 5)); },
      harvest1: function (id) {
        return opened(id, { defs: conkDefs(id) }, conk(id, 48, 69, 47, 45, 23, 8, 1.6, false, 3) + conk(id, 74, 69, 76, 56, 14, 5, 2.4, false, 4));
      },
      harvest2: function (id) { return opened(id, { aged: true, defs: conkDefs(id) }, conk(id, 58, 69, 57, 51, 17, 6, 1.2, false, 6)); },
      ready: function (id) { return '<defs>' + conkDefs(id) + '</defs>' + shadow(20) + conk(id, 60, 112, 60, 62, 40, 13, 1.4, false, 7) + mark(104, 92, '1', 91, 71) + mark(18, 28, '2', 46, 58); },
      late: function (id) { return '<defs>' + conkDefs(id) + '</defs>' + shadow(24) + conk(id, 60, 112, 60, 62, 40, 13, 0, true, 8) + dust(9, 22, 98, 104, 112, '#7a4a30', 40); },
      tile: function (id) { return '<defs>' + conkDefs(id) + '</defs>' + conk(id, 60, 112, 60, 60, 46, 15, 2, false, 9); }
    }
  };
  // a picture: g is the guide (or its id), name the picture (a stage's art, or hero, ready, late, tile)
  function art(g, name, cls) {
    var set = ART[g && g.id || g] || {}, f = set[name] || SHARED[name];
    if (!f) return '';
    var id = 'ga' + (++N) + '-';
    return '<svg class="gart' + (cls ? ' ' + cls : '') + '" viewBox="0 0 120 120" aria-hidden="true">' + f(id) + '</svg>';
  }

  window.MQGuide = {
    list: GUIDES,
    get: function (id) { return GUIDES.filter(function (g) { return g.id === id; })[0] || null; },
    art: art
  };
})();
