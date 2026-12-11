/* HUD polish mockup: invented data, no brain, no build.

   The script only does what CSS cannot: it has swarm.js draw the orb, places
   the orbit and the sessions on it from the orb's own box (as agents.js does),
   runs the start-up in the order the desk has today, and keeps the mockup's
   switches in the address so a variant can be linked to. */
(function () {
  'use strict';

  const TAU = Math.PI * 2;
  const root = document.documentElement;
  const $ = (s, p) => (p || document).querySelector(s);
  const $$ = (s, p) => Array.from((p || document).querySelectorAll(s));
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const rem = () => parseFloat(getComputedStyle(root).fontSize) / 16;

  const S = { view: 'desk', orbit: 'a', car: 'a', type: 'desk', state: 'calm', notes: '0', focus: 3, delta: 'done', lyra: 'done', dock: 'open', voice: 'idle', wave: 'under' };
  // What either session of the overlapping pair can be doing: the first two stand in the bay, the rest on the ring.
  const PAIR = ['done', 'wait', 'write', 'term', 'read', 'web', 'think', 'idle'];
  const CYCLE = {
    view: ['desk', 'car'], orbit: ['a', 'c'], car: ['a', 'b'], type: ['desk', 'tv'], state: ['calm', 'wait'], notes: ['0', '1'], delta: PAIR, lyra: PAIR,
    dock: ['open', 'min'], voice: ['idle', 'listening', 'thinking', 'speaking'], wave: ['under', 'voice', 'off'],
  };
  const KEYS = { v: 'view', o: 'orbit', c: 'car', t: 'type', w: 'state', n: 'notes', d: 'delta', l: 'lyra', f: 'dock', s: 'voice' };

  /* ---------- the six panels: a summary face and a full face each ---------- */
  const RING = ['weather', 'agenda', 'mail', 'work', 'system', 'facts'];
  const P = {
    weather: {
      title: 'Weather', meta: 'now', rail: '7° · light rain',
      s: '<div class="hero-row"><span class="t-hero">7<sup>°</sup></span><div class="cap"><span class="t-body">Light rain</span><span class="t-label dim">Harbour town</span></div></div>' +
        '<div class="cols3"><div><span class="t-label dim">Sat</span><span class="t-body">8° · 3°</span></div><div><span class="t-label dim">Sun</span><span class="t-body">6° · 2°</span></div><div><span class="t-label dim">Mon</span><span class="t-body">9° · 5°</span></div></div>',
      f: '<div class="f-top"><span class="t-hero">7<sup>°</sup></span><div class="cap"><span class="t-title">Light rain</span><span class="t-label dim">Harbour town</span></div>' +
        '<div class="right"><div class="stat"><span class="t-label dim">Feels</span><span class="t-figure">4°</span></div><div class="stat"><span class="t-label dim">Wind</span><span class="t-figure">22 <span class="t-meta dim">km/h W</span></span></div><div class="stat"><span class="t-label dim">Rain</span><span class="t-figure">70%</span></div><div class="stat"><span class="t-label dim">Sunset</span><span class="t-figure">16:31</span></div></div></div>' +
        '<div class="hours">' + [['11:00', 70, '7°'], ['12:00', 80, '7°'], ['13:00', 65, '8°'], ['14:00', 40, '8°'], ['15:00', 15, '7°'], ['16:00', 5, '6°']].map(function (h) {
          return '<div><span class="t-meta dim">' + h[0] + '</span><span class="rain"><i style="width:' + h[1] + '%"></i></span><span class="t-title">' + h[2] + '</span></div>';
        }).join('') + '</div>' +
        '<div class="days"><div><span class="t-label dim">Sat</span><span class="t-body">8° · 3°</span><span class="t-meta dim">showers</span></div><div><span class="t-label dim">Sun</span><span class="t-body">6° · 2°</span><span class="t-meta dim">clear</span></div><div><span class="t-label dim">Mon</span><span class="t-body">9° · 5°</span><span class="t-meta dim">cloud</span></div></div>' +
        '<div class="f-foot t-meta"><span>Rain eases after 15:00, dry evening</span><span>updated 10:20</span></div>',
    },
    agenda: {
      title: 'Agenda', meta: '3 today', rail: '3 today',
      s: '<ul class="rows"><li><span class="lead t-meta">09:30</span><span class="t-body clip">Stand-up platform team</span><span class="t-label dim">done</span></li><li><span class="lead t-meta">13:00</span><span class="t-body clip">Review release plan</span><span class="t-label cy">next</span></li><li><span class="lead t-meta">16:15</span><span class="t-body clip">Dentist</span><span></span></li></ul>',
      f: '<div class="f-top"><span class="t-hero">3</span><div class="cap"><span class="t-label dim">Items today</span><span class="t-meta soft">Next: Review release plan · in 2 h 36 min</span></div></div>' +
        '<ul class="frows"><li><span class="lead t-meta">09:30</span><div class="mid"><span class="t-title clip soft">Stand-up platform team</span><span class="t-meta dim">15 min · call</span></div><div class="end"><span class="chip t-label">done</span></div></li>' +
        '<li><span class="lead t-meta">13:00</span><div class="mid"><span class="t-title clip">Review release plan</span><span class="t-meta dim">45 min · room 2 · 4 people</span></div><div class="end"><span class="chip ok t-label">next</span></div></li>' +
        '<li><span class="lead t-meta">16:15</span><div class="mid"><span class="t-title clip">Dentist</span><span class="t-meta dim">30 min · leave by 15:50</span></div><div class="end"></div></li></ul>' +
        '<div class="f-foot t-meta"><span>Tomorrow: 2 items, first at 10:00</span><span>Fri 11 Dec</span></div>',
    },
    mail: {
      title: 'Mail', meta: 'inbox', rail: '2 unread',
      s: '<div class="hero-row"><span class="t-hero">2</span><div class="cap"><span class="t-label dim">Unread</span><span class="t-meta dim">14 today</span></div></div>' +
        '<ul class="rows"><li><span class="lead t-label">Build bot</span><span class="t-body clip">Nightly run finished with 2 warnings</span><span></span></li><li><span class="lead t-label">Alex E.</span><span class="t-body clip">Re: quarterly numbers, second draft</span><span></span></li></ul>',
      f: '<div class="f-top"><span class="t-hero">2</span><div class="cap"><span class="t-label dim">Unread</span><span class="t-meta soft">14 today · 1 flagged</span></div></div>' +
        '<ul class="frows"><li><span class="sdot"></span><div class="mid"><span class="t-label cy">Build bot</span><span class="t-title clip">Nightly run finished with 2 warnings</span><span class="t-body soft clip">Both in the lint step; no test failed.</span></div><div class="end"><span class="t-meta dim">07:12</span></div></li>' +
        '<li><span class="sdot"></span><div class="mid"><span class="t-label cy">Alex Example</span><span class="t-title clip">Re: quarterly numbers, second draft</span><span class="t-body soft clip">Looks right now. One question about the table on page 3.</span></div><div class="end"><span class="chip warn t-label">flagged</span><span class="t-meta dim">09:48</span></div></li>' +
        '<li><span class="sdot" style="visibility:hidden"></span><div class="mid"><span class="t-label dim">Sam Sample</span><span class="t-title clip soft">Lunch on Thursday?</span><span class="t-body dim clip">The place by the station has a table at 12:30.</span></div><div class="end"><span class="t-meta dim">10:05</span></div></li></ul>',
    },
    work: {
      title: 'Work · PRs', meta: '4 open', rail: '4 open',
      s: '<div class="hero-row"><span class="t-hero">4</span><div class="cap"><span class="t-label dim">Open pull requests</span><span class="t-meta dim">1 needs review</span></div></div>' +
        '<ul class="rows"><li><span class="idb t-meta">#42</span><span class="t-body clip">Add retry with backoff to the sync worker</span><span></span></li><li><span class="idb t-meta">#57</span><span class="t-body clip">Bump toolchain to the current LTS</span><span></span></li></ul>',
      f: '<div class="f-top"><span class="t-hero">4</span><div class="cap"><span class="t-label dim">Open pull requests</span><span class="t-meta soft">1 needs review · 1 failing</span></div></div>' +
        '<ul class="frows">' + [
          ['#42', 'Add retry with backoff to the sync worker', 'demo/app · opened 2 h ago', '<span class="chip ok t-label">checks</span><span class="chip warn t-label">review</span>'],
          ['#57', 'Bump toolchain to the current LTS', 'demo/site · 1 day', '<span class="chip ok t-label">checks</span><span class="chip ok t-label">approved</span>'],
          ['#61', 'Split the settings page into sections', 'demo/site · 3 days', '<span class="chip bad t-label">failing</span>'],
          ['#38', 'Cache weather readings for an hour', 'demo/app · 5 days', '<span class="chip t-label">draft</span>'],
        ].map(function (r) {
          return '<li><span class="idb t-meta">' + r[0] + '</span><div class="mid"><span class="t-title clip">' + r[1] + '</span><span class="t-meta dim">' + r[2] + '</span></div><div class="end">' + r[3] + '</div></li>';
        }).join('') + '</ul>',
    },
    system: {
      title: 'System', meta: 'up 12 d', rail: 'all nominal',
      s: '<ul class="rows"><li><span class="sdot"></span><span class="t-label soft">Display</span><span class="t-meta dim">in-process</span></li><li><span class="sdot"></span><span class="t-label soft">Memory</span><span class="t-meta dim">answers</span></li><li><span class="sdot"></span><span class="t-label soft">Insight</span><span class="t-meta dim">86 k obs</span></li><li><span class="sdot"></span><span class="t-label soft">Delegate</span><span class="t-meta dim">3 / 3 free</span></li></ul>',
      f: '<div class="f-top"><span class="t-hero">6<span class="dim"> / 6</span></span><div class="cap"><span class="t-label dim">Checks pass</span><span class="t-meta soft">up 12 d 4 h · version 2.6.0</span></div></div>' +
        '<div class="checks">' + [['Display', 'in-process'], ['Memory', 'database answers'], ['Insight', '86 393 observations'], ['Delegate', '3 of 3 slots free'], ['Bridge', 'answers in 40 ms'], ['Backup', 'last night 03:00']].map(function (c) {
          return '<div><span class="sdot"></span><span class="t-label soft">' + c[0] + '</span><span class="t-body soft clip">' + c[1] + '</span></div>';
        }).join('') + '</div>' +
        '<div class="f-foot t-meta"><span>Nothing needs attention</span><span>checked 10:24</span></div>',
    },
    facts: {
      title: 'Facts', meta: '128', rail: '128 facts',
      s: '<div class="hero-row"><span class="t-hero">128</span><div class="cap"><span class="t-label dim">Facts</span><span class="t-meta dim">3 new this week</span></div></div>' +
        '<ul class="rows"><li><span class="lead t-label">Home</span><span class="t-body clip">Bins go out on Tuesday evening</span><span></span></li></ul>',
      f: '<div class="f-top"><span class="t-hero">128</span><div class="cap"><span class="t-label dim">Facts</span><span class="t-meta soft">3 new this week</span></div></div>' +
        '<ul class="frows"><li><span class="lead t-label">Home</span><div class="mid"><span class="t-title clip">Bins go out on Tuesday evening</span><span class="t-meta dim">learned 9 Dec</span></div><div class="end"></div></li>' +
        '<li><span class="lead t-label">Work</span><div class="mid"><span class="t-title clip">Briefings in English before 09:00</span><span class="t-meta dim">learned 7 Dec</span></div><div class="end"></div></li>' +
        '<li><span class="lead t-label">Home</span><div class="mid"><span class="t-title clip">Coffee machine descales on the first Sunday</span><span class="t-meta dim">learned 6 Dec</span></div><div class="end"></div></li></ul>',
    },
  };

  function panelHTML(id, face) {
    const p = P[id];
    return '<header class="ph"><h2 class="t-label">' + p.title + '</h2><span class="meta t-meta">' + p.meta + '</span></header><div class="pb">' + p[face] + '</div>';
  }

  function buildPanels() {
    const side = function (id, pin) {
      return '<section class="panel" data-p="' + id + '">' + panelHTML(id, 's') + (pin || '') + '</section>';
    };
    $('#col-left').innerHTML = side('weather', '<i class="pin" style="right:-10px;top:-10px" data-tip="2 · One recipe for every panel: lit top edge, hairline that fades, two brackets. Each column is one plane; no panel has a pose of its own, and none of them breathes unless it has the floor.">2</i>') + side('agenda') + side('facts');
    $('#col-right').innerHTML = side('mail') + side('work') + side('system');
    $('#deck').innerHTML = RING.map(function (id) {
      return '<article class="panel card" data-p="' + id + '"><div class="face face-s">' + panelHTML(id, 's') + '</div><div class="face face-f">' + panelHTML(id, 'f') + '</div><i class="shade"></i></article>';
    }).join('') +
      '<i class="pin" id="pin8" data-tip="8 · The panel with the floor is laid out at its real size. No transform scale, so a title is 16 px here and everywhere else, and every edge is one sharp pixel.">8</i>' +
      '<i class="pin" id="pin9" data-tip="9 · A neighbour shows its summary, stands inside the stage and fades at its outer edge. Today it is the full panel at 38°, cut off by the side of the screen.">9</i>';
    $('#ticks').innerHTML = RING.map(function (id, i) { return '<li data-i="' + i + '" title="' + P[id].title + '"></li>'; }).join('');
    $('#rail').innerHTML = RING.map(function (id, i) {
      return '<button type="button" data-i="' + i + '"><span class="t-label">' + P[id].title + '</span><span class="t-body clip">' + P[id].rail + '</span></button>';
    }).join('');
  }

  /* ---------- sessions ---------- */
  const ANGLE = { think: -Math.PI / 2, read: -0.3, write: 0.75, term: Math.PI - 0.75, web: Math.PI + 0.3 };
  // Open with nothing running: a quiet place of its own at the back, beside the thinkers.
  const IDLE_AT = -Math.PI / 2 - 0.62;
  const ACT = { think: 'thinking', read: 'reading', write: 'writing', term: 'terminal', web: 'web' };
  const TOOL = { think: '', read: 'Read', write: 'Edit', term: 'Bash', web: 'Fetch' };
  const PAIR_NAME = { done: 'done', wait: 'waiting', write: 'writing', term: 'terminal', read: 'reading', web: 'web', think: 'thinking', idle: 'idle' };
  const BASE = [
    { id: 'nova', cs: 'NOVA', state: 'busy', act: 'term', tool: 'Bash', host: 'terminal', task: 'Retry with backoff for the sync worker', repo: 'demo-app', branch: 'feat/retry', last: 'npm test, running' },
    { id: 'vega', cs: 'VEGA', state: 'busy', act: 'write', tool: 'Edit', host: 'desktop app', task: 'Split the settings page into sections', repo: 'demo-site', branch: 'feat/settings', last: 'settings.css' },
    { id: 'atlas', cs: 'ATLAS', state: 'done', host: 'desktop app', task: 'Watch pull requests on the build server', repo: '', branch: '', last: 'finished 4 min ago' },
    { id: 'delta', cs: 'DELTA', state: 'done', host: 'desktop app', task: 'Draw coding sessions around the orb', repo: 'demo-core', branch: 'main', lap: 'lyra', last: 'finished 9 min ago' },
    { id: 'lyra', cs: 'LYRA', state: 'done', host: 'desktop app', task: 'Wall display layout for the HUD', repo: 'demo-core', branch: 'main', lap: 'delta', last: 'finished 2 min ago' },
    { id: 'orion', cs: 'ORION', state: 'idle', host: 'terminal', task: 'No task yet', repo: '', branch: '', last: 'open, nothing running' },
  ];
  let sel = 'lyra';
  /* DELTA and LYRA share a working tree. What each of them is doing is a switch,
     so the link between them can be looked at for every pair of states. */
  function cast(a, st) {
    if (st === 'wait') return Object.assign({}, a, { state: 'wait', cmd: 'Bash · npm run release -- --dry-run', last: 'asked 1 min 42 s ago' });
    if (st === 'idle') return Object.assign({}, a, { state: 'idle', last: 'open, nothing running' });
    if (st === 'done') return a;
    return Object.assign({}, a, { state: 'busy', act: st, tool: TOOL[st], last: st === 'write' ? 'editing hud/app.js now' : ACT[st] + ' now' });
  }
  function agents() {
    return BASE.map(function (a) { return a.id === 'delta' ? cast(a, S.delta) : a.id === 'lyra' ? cast(a, S.lyra) : a; });
  }
  const forYou = function (a) { return a.state === 'wait' || a.state === 'done'; };
  const where = function (a) { return [a.repo, a.branch].filter(Boolean).join(' · ') || 'no repository'; };
  function line(a) {
    if (a.state === 'wait') return 'waits for approval';
    if (a.state === 'done') return 'done · your turn';
    if (a.state === 'idle') return 'idle';
    return ACT[a.act] + (a.tool ? ' · ' + a.tool : '');
  }
  /* Under a session that stands in the bay: the caption above it already says whose turn it is. */
  function brief(a) {
    if (a.state === 'wait') return 'needs approval';
    if (a.state === 'done') return 'your turn';
    return line(a);
  }
  function short(a) {
    if (a.state === 'wait') return 'approval 01:42';
    if (a.state === 'done') return 'done';
    if (a.state === 'idle') return 'idle';
    return ACT[a.act];
  }
  function tokHTML(a, onOrbit) {
    let sub = onOrbit ? line(a) : brief(a);
    if (onOrbit && a.state === 'busy') sub = a.tool || ACT[a.act];
    const dot = onOrbit && a.state === 'idle' && a.id !== sel;
    return '<button class="tok ' + a.state + (a.id === sel ? ' sel' : '') + (dot ? ' dot' : '') + '" data-id="' + a.id + '" type="button">' +
      '<span class="orb"><i class="ring"></i><i class="core"></i></span><span class="txt"><b class="t-label">' + a.cs + '</b><em class="t-meta">' + sub + '</em></span></button>';
  }

  function renderAgents() {
    const list = agents();
    if (!list.some(function (a) { return a.id === sel; })) sel = list[0].id;
    const cur = list.find(function (a) { return a.id === sel; });
    const fy = list.filter(forYou);
    const waiting = list.filter(function (a) { return a.state === 'wait'; });

    // The first stands left of the state line, the next right, and outwards from there.
    const L = [], R = [];
    fy.forEach(function (a, i) { if (i % 2 === 0) L.unshift(a); else R.push(a); });
    const cap = function (n) { return '<span class="you-cap t-label">For you <b>' + n + '</b></span>'; };
    $('#you-l').innerHTML = L.length ? cap(L.length) + L.map(function (a) { return tokHTML(a); }).join('') +
      '<i class="pin up" style="left:-40px;top:-6px" data-tip="5 · One caption per group, centred on the group and counted. Today the caption sits at a fixed offset, so it lands above one session and beside another.">5</i>' +
      '<i class="pin up" style="left:-40px;top:28px" data-tip="4 · Selection is a reticle: four corners, one pixel, in the state\'s colour. It replaces the rotated square.">4</i>' : '';
    $('#you-r').innerHTML = R.length ? cap(R.length) + R.map(function (a) { return tokHTML(a); }).join('') : '';

    $('#tok-layer').innerHTML = list.filter(function (a) { return !forYou(a); }).map(function (a) { return tokHTML(a, true); }).join('') +
      '<i class="pin" id="pin3" data-tip="3 · An orbit with depth: it passes behind the orb and in front of it, and what labels it sits on it. Three ways to draw it: Orbit A, B and C in the bar above.">3</i>';

    $('#dock-stats').innerHTML = '<span><b>' + list.length + '</b> sessions</span><span><b>' + fy.length + '</b> for you</span><span class="' + (waiting.length ? 'w' : '') + '"><b>' + waiting.length + '</b> waiting</span>';
    $('#alist').innerHTML = list.map(function (a, i) {
      return '<li><button class="arow ' + a.state + (a.lap ? ' lap' : '') + (a.id === sel ? ' sel' : '') + '" data-id="' + a.id + '" type="button"><i></i>' +
        '<span class="k t-meta">' + (i + 1) + '</span><b class="t-label">' + a.cs + '</b><span class="what t-body clip">' + a.task + '</span>' +
        '<span class="repo t-meta">' + (a.lap ? '<span class="dia"></span>' : '') + '<span class="rt">' + (a.repo || '') + '</span></span><span class="st t-meta">' + short(a) + '</span></button></li>';
    }).join('');

    const other = cur.lap ? list.find(function (a) { return a.id === cur.lap; }) : null;
    $('#detail').innerHTML =
      '<div class="d-head"><h3 class="t-title">' + cur.cs + '</h3><span class="badge ' + cur.state + ' t-label">' + line(cur) + '</span></div>' +
      '<p class="t-body clip">' + cur.task + '</p>' +
      '<p class="t-meta dim clip">' + cur.host + ' · ' + where(cur) + ' · ' + cur.last + '</p>' +
      (cur.state === 'wait' ? '<p class="d-cmd t-meta clip">' + cur.cmd + '</p>' : '') +
      (other ? '<p class="d-lap t-meta clip"><span class="dia"></span>' + (other.state === 'busy' ? (other.act === 'write' ? other.cs + ' is writing hud/app.js' : other.cs + ' at work here · ' + ACT[other.act]) : 'Overlap with ' + other.cs + ' · hud/app.js') + '</p>' : '') +
      '<div class="d-actions"><button class="btn ' + (cur.state === 'wait' ? 'wait ' : '') + 't-label" type="button">' + (cur.state === 'wait' ? 'Answer in window' : 'Open window') + ' <kbd>↵</kbd></button>' +
      '<span class="t-meta dim clip">double-click also opens</span></div>';

    const pill = $('#pill-agents');
    pill.classList.toggle('wait', waiting.length > 0);
    $('span', pill).textContent = waiting.length ? waiting.length + ' agent waiting' : list.length + ' agents';
    $('#dock-call').innerHTML = waiting.length ? '<b>' + waiting[0].cs + '</b> needs approval · ' + waiting[0].cmd : '';
    $('#mini-chip').innerHTML = waiting.length ? '<i></i>' + waiting.length + ' waiting · ' + waiting[0].cs : '<i></i>' + list.length + ' agents · ' + fy.length + ' for you';
  }

  /* ---------- the swarm: the HUD's own orb, drawn by swarm.js ---------- */
  const HUE = { idle: 200, listening: 268, thinking: 38, speaking: 145 };
  const WORD = {
    idle: ['STANDBY', 'Neural core · idle'], listening: ['LISTENING', 'Voice · incoming'],
    thinking: ['THINKING', 'Neural core · at work'], speaking: ['SPEAKING', 'Voice · outgoing'],
  };
  function Orb(canvas) { this.c = canvas; this.x = canvas.getContext('2d'); this.px = 0; this.hpx = 0; this.d = 1; }
  Orb.prototype.size = function (px, hpx) {
    const d = Math.min(window.devicePixelRatio || 1, 2);
    hpx = hpx || px;
    this.c.style.width = px + 'px';
    this.c.style.height = hpx + 'px';
    this.c.width = Math.round(px * d);
    this.c.height = Math.round(hpx * d);
    this.px = px; this.hpx = hpx; this.d = d;
  };
  const orb = new Orb($('#orb')), mini = new Orb($('#orb-mini'));
  // What the core is doing, eased: its colour, how loud it speaks, how far the voice line swings.
  const core = { hue: 200, amp: 0, wave: 0, t: 4200 };
  // The start-up. `ms` is where the sequence is; `hold` freezes it there so one moment can be looked at.
  const boot = { on: false, t0: 0, ms: 0, hold: null, core: 1 };
  // The agents panel folding: 0 open, 1 folded, eased so the swarm grows rather than jumps.
  const fold = { k: 0, to: 0, until: 0, first: true };
  let held = false, was = null; // the panel is held open for a session that started waiting
  let lens = null;  // where the projector's lens is on the orb's own canvas, when there is one
  let spray = null; // the swarm arriving once more on its own, when the way it is drawn changes

  /* ---------- the words of a turn ----------

     What was asked and what is being said stand under the state line, and
     while they do the agents panel shows only its one line. With the panel
     open they take exactly the room its body had, so nothing else moves;
     folded by hand, that room is kept free, as the desk keeps it today. The
     answer is shown as far as the voice has got and stays six seconds after
     it, both as today. */
  const ASKED = 'What does the rest of today look like?';
  const SAID = 'Two things left today. The release plan review is at one, the dentist at a quarter past four. Seven degrees and light rain, so take a coat. One pull request is failing its checks.';
  const HOLD_MS = 6000, FADE_MS = 600, HEAR_MS = 260, SAY_MS = 330;
  // `until` is when the answer starts to leave; `n` how many of its words the voice has reached; `body` the room the panel's
  // body has, and `h` the room the words were given when they came up.
  const talk = { voice: 'idle', t0: 0, until: 0, shut: false, n: 0, shown: null, play: [], body: 0, h: 0, calm: 0, dock: null, say: null, type: null };

  function wordsOn() { return !talk.shut && (S.voice !== 'idle' || talk.until > 0); }
  // Called on every switch: notices the core going from one state to the next.
  function talkSeen() {
    if (S.voice === talk.voice) return;
    const now = performance.now();
    if (talk.voice === 'idle') { talk.shut = false; talk.n = 0; }
    talk.until = S.voice === 'idle' && !still && !talk.shut ? now + HOLD_MS : 0;
    talk.voice = S.voice; talk.t0 = now;
  }
  // As much of the answer as fits, ending where the voice is: whole sentences go first, then words.
  function fit(el, text) {
    el.textContent = text;
    if (!el.clientHeight) return;
    let s = text, guard = 0;
    while (el.scrollHeight > el.clientHeight + 1 && guard++ < 80) {
      const cut = s.replace(/^…/, ''), stop = cut.search(/[.!?]\s+\S/), space = cut.indexOf(' ');
      if (stop >= 0 && stop < cut.length / 2) s = cut.slice(stop + 1).trim();
      else if (space >= 0) s = '…' + cut.slice(space + 1);
      else break;
      el.textContent = s;
    }
  }
  function sayStep(now, force) {
    if (!wordsOn()) return;
    const v = S.voice, dt = now - talk.t0, aw = ASKED.split(' '), sw = SAID.split(' ');
    let asked = ASKED, said = '';
    if (v === 'listening') {
      const n = still ? aw.length : Math.min(aw.length, Math.floor(dt / HEAR_MS) + 1);
      asked = aw.slice(0, n).join(' ') + (n < aw.length ? '…' : '');
    }
    if (v === 'speaking') talk.n = still ? sw.length : Math.max(talk.n, Math.min(sw.length, Math.floor(dt / SAY_MS) + 1));
    if (v === 'speaking' || v === 'idle') said = sw.slice(0, talk.n).join(' ');
    const key = asked + '|' + said;
    if (!force && key === talk.shown) return;
    talk.shown = key;
    // An empty answer still holds its first line, so the question does not shift when the answer starts.
    $$('.say').forEach(function (el) { $('.asked', el).textContent = asked; fit($('.said', el), said || '​'); });
  }
  // Two frames without easing: one to lay out, one to draw.
  function settle() {
    root.classList.add('setup');
    requestAnimationFrame(function () { requestAnimationFrame(function () { root.classList.remove('setup'); }); });
  }
  function stopTalk() { talk.play.forEach(clearTimeout); talk.play = []; }
  // One turn from silence: a question, a moment of thought, the answer.
  function playTalk() {
    stopTalk();
    talk.until = 0; talk.shut = true; S.voice = 'idle';
    apply();
    if (still) { S.voice = 'speaking'; apply(); return; }
    const go = function (v, ms) { talk.play.push(setTimeout(function () { S.voice = v; apply(); }, ms)); };
    const hear = ASKED.split(' ').length * HEAR_MS + 600, think = 1300, say = SAID.split(' ').length * SAY_MS + 500;
    go('listening', 80); go('thinking', 80 + hear); go('speaking', 80 + hear + think); go('idle', 80 + hear + think + say);
  }

  function paint(o, t, more) {
    if (!o.px || typeof drawSwarmOrb !== 'function') return;
    const d = o.d;
    const env = { hue: core.hue, state: S.voice, amp: core.amp, energy: 0.4, boot: 1, frozen: still, centre: { x: o.c.width / 2, y: o.px * d / 2 }, radius: o.px * d / 2 * 0.9 };
    drawSwarmOrb(o.x, o.c.width, o.c.height, t / 1000, Object.assign(env, more));
  }
  function paintOrb(t) {
    const more = { boot: boot.core, frozen: still || boot.hold !== null, origin: lens ? 'base' : 'round' };
    if (lens) more.base = { x: lens.x * orb.d, y: lens.y * orb.d };
    paint(orb, t, more);
  }

  function voiceStep(t) {
    const want = HUE[S.voice], dh = ((want - core.hue + 540) % 360) - 180;
    const hue = Math.abs(dh) < 0.5 ? want : (core.hue + dh * 0.06 + 360) % 360;
    if (Math.round(hue) !== Math.round(core.hue) || hue === want) root.style.setProperty('--vh', String(Math.round(hue)));
    core.hue = hue;
    const sec = t / 1000;
    // No microphone here: a voice that rises and falls the way speech does.
    core.amp = S.voice === 'speaking' ? 2.2 * Math.max(0, Math.min(1, 0.12 + 0.88 * Math.abs(Math.sin(sec * 5.1)) * (0.55 + 0.45 * Math.sin(sec * 1.7 + 1)))) : 0;
    const level = S.voice === 'speaking' ? 0.25 + 0.75 * core.amp / 2.2 : S.voice === 'listening' ? 0.42 + 0.2 * Math.sin(sec * 2.3) : 0;
    core.wave += (level - core.wave) * 0.18;
  }

  /* The voice line. At rest it is a hairline under the word; a voice makes it swing. */
  function drawWave(t) {
    const c = $('#wave'), w = c.clientWidth, h = c.clientHeight;
    if (!w) return;
    const d = Math.min(window.devicePixelRatio || 1, 2);
    if (c.width !== Math.round(w * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); }
    const x = c.getContext('2d'), sec = t / 1000, a = core.wave;
    x.setTransform(d, 0, 0, d, 0, 0);
    x.clearRect(0, 0, w, h);
    const g = x.createLinearGradient(0, 0, w, 0), col = 'hsla(' + Math.round(core.hue) + ',100%,76%,';
    g.addColorStop(0, col + '0)');
    g.addColorStop(0.5, col + (0.34 + 0.6 * Math.min(1, a * 1.6)).toFixed(2) + ')');
    g.addColorStop(1, col + '0)');
    x.strokeStyle = g;
    x.lineWidth = 1.25;
    x.beginPath();
    for (let i = 0; i <= w; i += 2) {
      const u = i / w, taper = Math.pow(Math.sin(Math.PI * u), 1.4);
      const y = h / 2 + a * taper * (h / 2 - 2) * (0.62 * Math.sin(u * 21 - sec * 9) + 0.38 * Math.sin(u * 37 + sec * 13.5));
      if (i) x.lineTo(i, y); else x.moveTo(i, y);
    }
    x.stroke();
  }

  /* ---------- start-up ----------

     The desk's own order: the swarm arrives, then the header, the six panels
     one after another, the state line and the footer. What is new stands in
     it where it belongs: the ring is drawn while the panels come in, the
     sessions take their places on it, then the bay, the agents panel and last
     the link between two of them. On the projector the platform lights first:
     there is nothing to project from before it does. */
  const SWARM_MS = 2400;
  function bootPlan() {
    const holo = S.orbit === 'c', s0 = holo ? 500 : 0, c0 = s0 + SWARM_MS, plan = [];
    plan.push([$$('.orbit'), holo ? 0 : c0 + 250]);
    plan.push([[$('.header')], c0]);
    ['weather', 'agenda', 'facts', 'mail', 'work', 'system'].forEach(function (id, i) { plan.push([[$('.col [data-p="' + id + '"]')], c0 + 160 + i * 170]); });
    $$('#tok-layer .tok').forEach(function (el, i) { plan.push([[el], c0 + 620 + i * 70]); });
    plan.push([[$('.core-state')], c0 + 1100]);
    plan.push([$$('.you'), c0 + 1180]);
    plan.push([[$('.words'), $('.dock')], c0 + 1280]);
    plan.push([[$('#trace'), $('#lap-chip'), $('.footer')], c0 + 1500]);
    return { s0: s0, end: c0 + 2000, plan: plan };
  }
  function bootMark() {
    if (!boot.on) return;
    const p = bootPlan();
    p.plan.forEach(function (step) { if (boot.ms >= step[1]) step[0].forEach(function (el) { if (el) el.classList.add('in'); }); });
    // A session's post on the platform arrives with the session.
    $$('.orbit .post').forEach(function (n) { const tk = $('#tok-layer [data-id="' + n.dataset.for + '"]'); n.classList.toggle('in', !!tk && tk.classList.contains('in')); });
    const x = Math.max(0, Math.min(1, (boot.ms - p.s0) / SWARM_MS));
    boot.core = 1 - Math.pow(1 - x, 1.3);
    if (boot.hold === null && boot.ms >= p.end) bootEnd();
  }
  function bootEnd() {
    boot.on = false; boot.hold = null; boot.core = 1;
    root.classList.remove('booting');
    $$('.in').forEach(function (el) { el.classList.remove('in'); });
  }
  function bootStart(hold) {
    bootEnd();
    spray = null;
    root.classList.add('booting');
    boot.on = true; boot.t0 = performance.now(); boot.hold = hold === undefined ? null : hold; boot.ms = boot.hold === null ? 0 : boot.hold;
    bootMark();
  }
  // Ring to projector and back: the swarm lets go and arrives again the new way.
  function reproject() { if (!still && !boot.on) spray = { t0: performance.now(), dur: 1500 }; }

  /* ---------- the orbit ---------- */
  const pt = function (g, t, k) { k = k || 1; return [g.cx + g.rx * k * Math.cos(t), g.cy + g.ry * k * Math.sin(t)]; };
  function arc(g, t0, t1, k) {
    const n = Math.max(6, Math.ceil(Math.abs(t1 - t0) / 0.05));
    let d = '';
    for (let i = 0; i <= n; i++) { const p = pt(g, t0 + (t1 - t0) * i / n, k); d += (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); }
    return d;
  }
  const ell = function (g, k, attrs) {
    return '<ellipse cx="' + g.cx.toFixed(1) + '" cy="' + g.cy.toFixed(1) + '" rx="' + (g.rx * k).toFixed(1) + '" ry="' + (g.ry * k).toFixed(1) + '" fill="none" ' + attrs + '/>';
  };
  const ellPath = function (g, k) {
    const rx = (g.rx * k).toFixed(1), ry = (g.ry * k).toFixed(1), x0 = (g.cx - g.rx * k).toFixed(1), x1 = (g.cx + g.rx * k).toFixed(1), y = g.cy.toFixed(1);
    return 'M' + x0 + ' ' + y + 'A' + rx + ' ' + ry + ' 0 1 0 ' + x1 + ' ' + y + 'A' + rx + ' ' + ry + ' 0 1 0 ' + x0 + ' ' + y + 'Z';
  };
  const HI = 'hsl(200,100%,82%)';

  /* The projector's platform is as wide as the swarm asks for, and never narrower than the sessions on it
     need to stand beside their names. */
  function platform(px, half) {
    const r = rem(), most = half - 70 * r;
    return Math.min(most, Math.max(px * 0.8, 215 * r));
  }

  function drawOrbit(m, mute) {
    const v = S.orbit;
    const list = agents().filter(function (a) { return !forYou(a); });
    const busy = list.filter(function (a) { return a.state === 'busy'; });
    const g = { cx: m.cx, cy: m.cy, rx: 0, ry: 0 };
    // Beside the ring there stays a lane: for a caption at its tip, and for a lead that comes round it.
    if (v === 'a') { g.rx = Math.min(m.R * 1.9, m.half - 44 * rem()); g.ry = g.rx * 0.3; }
    // The projector's platform lies under the swarm, far enough down for the light between them to be seen.
    if (v === 'c') { g.rx = platform(m.R / 0.4, m.half); g.ry = g.rx * 0.2; g.cy = m.cy + m.R * 1.36; }

    // Every session on the ring has a caption's width to itself. Each starts at the
    // place its kind of work has; where two want the same place they move apart
    // along the ring, the front and the back each on its own.
    const at = {};
    const need = (v === 'c' ? 144 : 108) * rem(), reach = g.rx * (v === 'c' ? 0.93 : 0.965);
    // The two halves meet at the tips of the ring. There a session at the back stands clear of the one in
    // front of it: as far round the back as its own height asks for.
    const tall = (v === 'c' ? 38 : 62) * rem() / g.ry, lim = { '-1': reach, 1: reach };
    [1, -1].forEach(function (half) {
      const items = list.map(function (a) {
        const t0 = a.state === 'idle' ? IDLE_AT : ANGLE[a.act];
        const dot = a.state === 'idle' && a.id !== sel;
        return { id: a.id, t0: t0, x: g.rx * Math.cos(t0), w: dot ? need * 0.4 : need, dot: dot };
      }).filter(function (it) { return (Math.sin(it.t0) > 0 ? 1 : -1) === half; });
      if (half < 0) items.forEach(function (it) { const sd = it.x > 0 ? 1 : -1; it.x = sd * Math.min(Math.abs(it.x), lim[sd]); });
      // The projector's beam stands on the middle of the platform. A session behind it stands beside the
      // light, not in it: the one whose place is the middle takes the emptier side.
      let keep = 0;
      if (half < 0 && v === 'c') {
        const wl = g.rx * 0.15, wt = m.R * 0.94, up = Math.min(1, (g.ry + 34 * rem()) / (m.R * 1.48));
        keep = Math.min(wl + (wt - wl) * up + 16 * rem(), Math.min(lim[-1], lim[1]) * 0.6);
        const load = { '-1': 0, 1: 0 };
        items.forEach(function (it) { if (Math.abs(it.x) >= 1) { it.sd = it.x > 0 ? 1 : -1; load[it.sd] += it.w; } });
        items.forEach(function (it) { if (!it.sd) { it.sd = load[1] <= load[-1] ? 1 : -1; load[it.sd] += it.w; it.x = it.sd * keep; } });
        const side = function (sd) { return items.filter(function (it) { return it.sd === sd; }).sort(function (p, q) { return Math.abs(p.x) - Math.abs(q.x); }); };
        const span = function (mine) { let n = 0; for (let i = 1; i < mine.length; i++) n += (mine[i].w + mine[i - 1].w) / 2; return n; };
        // A side with more sessions than it holds, even standing close, hands the one nearest the beam across.
        [-1, 1].forEach(function (sd) {
          for (let n = 0; n < 3; n++) {
            const mine = side(sd);
            if (mine.length < 2 || span(mine) * 0.64 <= lim[sd] - keep) break;
            if (span([mine[0]].concat(side(-sd))) * 0.64 > lim[-sd] - keep) break;
            mine[0].sd = -sd; mine[0].x = -sd * keep;
          }
        });
        // An idle session is a dot. Where the sessions at work on its side would push it out to the tip, among
        // the ones in front, it waits behind the beam instead: a dot in the light is in nobody's way.
        [-1, 1].forEach(function (sd) {
          const mine = side(sd), dots = mine.filter(function (it) { return it.dot; });
          if (!dots.length || dots.length === mine.length || keep + span(mine) <= g.rx * 0.8) return;
          dots.forEach(function (it, i) { it.park = true; it.sd = 0; it.x = sd * keep * (0.45 - 0.3 * i); });
        });
        [-1, 1].forEach(function (sd) {
          const mine = side(sd), wide = span(mine), room = lim[sd] - keep;
          if (wide > room) mine.forEach(function (it) { it.w *= Math.max(0.64, room / wide); });
        });
      }
      // More sessions than the half has room for: they stand closer rather than on top of each other.
      const want = items.reduce(function (n, it) { return n + it.w; }, 0), room = half < 0 ? lim[-1] + lim[1] : reach * 2;
      if (want > room) items.forEach(function (it) { it.w *= Math.max(0.64, room / want); });
      const live = items.filter(function (it) { return !it.park; }).sort(function (p, q) { return p.x - q.x; });
      for (let pass = 0; pass < 80; pass++) {
        let moved = false;
        for (let i = 0; i < live.length - 1; i++) {
          const p = live[i], q = live[i + 1], lack = (p.w + q.w) / 2 - (q.x - p.x);
          if (lack > 0.5) { p.x -= lack / 2; q.x += lack / 2; moved = true; }
        }
        live.forEach(function (it) {
          it.x = Math.max(half < 0 ? -lim[-1] : -reach, Math.min(half < 0 ? lim[1] : reach, it.x));
          if (keep && it.x * it.sd < keep) it.x = it.sd * keep;
        });
        if (!moved) break;
      }
      items.forEach(function (it) { at[it.id] = half * Math.acos(Math.max(-1, Math.min(1, it.x / g.rx))); });
      if (half > 0) {
        [-1, 1].forEach(function (sd) {
          const lows = items.filter(function (it) { return it.x * sd > 0; }).map(function (it) { return Math.sin(at[it.id]); });
          if (!lows.length) return;
          const sin = Math.max(-1, Math.min(-0.29, Math.min.apply(null, lows) - tall));
          lim[sd] = Math.min(reach, g.rx * Math.sqrt(1 - sin * sin));
        });
      }
    });
    G = { g: g, at: {} };

    const defs = '<defs>' +
      '<linearGradient id="gd" gradientUnits="userSpaceOnUse" x1="0" y1="' + (g.cy - g.ry * 1.2).toFixed(1) + '" x2="0" y2="' + (g.cy + g.ry * 1.2).toFixed(1) + '">' +
      '<stop offset="0" stop-color="' + HI + '" stop-opacity=".1"/><stop offset=".45" stop-color="' + HI + '" stop-opacity=".24"/><stop offset="1" stop-color="' + HI + '" stop-opacity=".92"/></linearGradient>' +
      '<linearGradient id="gc" gradientUnits="userSpaceOnUse" x1="0" y1="' + g.cy.toFixed(1) + '" x2="0" y2="' + (m.cy - m.R * 0.12).toFixed(1) + '">' +
      '<stop offset="0" stop-color="hsl(195,100%,72%)" stop-opacity=".36"/><stop offset=".35" stop-color="hsl(200,100%,66%)" stop-opacity=".11"/><stop offset="1" stop-color="hsl(200,100%,62%)" stop-opacity="0"/></linearGradient>' +
      '<linearGradient id="ge" gradientUnits="userSpaceOnUse" x1="0" y1="' + g.cy.toFixed(1) + '" x2="0" y2="' + (m.cy - m.R * 0.12).toFixed(1) + '">' +
      '<stop offset="0" stop-color="' + HI + '" stop-opacity=".75"/><stop offset=".6" stop-color="' + HI + '" stop-opacity=".12"/><stop offset="1" stop-color="' + HI + '" stop-opacity="0"/></linearGradient>' +
      '<radialGradient id="gl"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset=".3" stop-color="hsl(192,100%,74%)" stop-opacity=".6"/><stop offset="1" stop-color="hsl(200,100%,60%)" stop-opacity="0"/></radialGradient>' +
      '<radialGradient id="gp"><stop offset="0" stop-color="hsl(200,100%,65%)" stop-opacity=".32"/><stop offset=".6" stop-color="hsl(200,100%,60%)" stop-opacity=".06"/><stop offset="1" stop-color="hsl(200,100%,60%)" stop-opacity="0"/></radialGradient>' +
      '<clipPath id="clB"><rect x="-3000" y="-3000" width="9000" height="' + (g.cy + 3000).toFixed(1) + '"/></clipPath>' +
      '<clipPath id="clF"><rect x="-3000" y="' + g.cy.toFixed(1) + '" width="9000" height="6000"/></clipPath></defs>';

    let body = '', top = '', under = '';
    const ticks = function (count, k0, len, every) {
      for (let i = 0; i < count; i++) {
        const t = i / count * TAU, major = i % every === 0, depth = (Math.sin(t) + 1) / 2;
        const p1 = pt(g, t, k0), p2 = pt(g, t, k0 + (major ? len * 2 : len) / g.rx);
        body += '<line x1="' + p1[0].toFixed(1) + '" y1="' + p1[1].toFixed(1) + '" x2="' + p2[0].toFixed(1) + '" y2="' + p2[1].toFixed(1) + '" stroke="' + HI + '" stroke-opacity="' + ((0.1 + 0.55 * depth) * (major ? 1 : 0.65)).toFixed(2) + '" stroke-width="' + (major ? 1 : 0.75) + '"/>';
      }
    };
    const sector = function (lo, hi, kText, gap, n, label, quiet) {
      const front = Math.sin((lo + hi) / 2) > 0, left = Math.cos((lo + hi) / 2) < 0;
      body += '<path class="sec-arc" d="' + arc(g, lo - 0.2, hi + 0.2, 1) + '"/>';
      // An overlap lead runs here: the name gives way and the sessions say it themselves.
      if (quiet) return false;
      // The name runs along the ring from the session towards the middle of
      // its half, where the arc is long and nearly level, and never under it.
      const s = front === left ? -1 : 1;
      // Measured from the session nearest the middle, so the name clears all of them.
      const a = s > 0 ? hi : lo;
      const speed = Math.hypot(g.rx * Math.sin(a), g.ry * Math.cos(a));
      const near = a + s * gap / speed, far = near + s * 0.9;
      // Only where it fits between the session and the middle of the ring; two names never meet.
      const room = Math.abs((front ? 1 : -1) * Math.PI / 2 - near) * (speed + g.rx) / 2 - 14;
      if (room < (label.length + 2) * 8.2 * rem()) return false;
      const d = left ? arc(g, near, far, kText) : arc(g, far, near, kText);
      top += '<path id="sp-' + label + '" d="' + d + '" fill="none"/><text class="sec"><textPath href="#sp-' + label + '" startOffset="' + (left ? '0' : '100%') + '" text-anchor="' + (left ? 'start' : 'end') + '">' +
        label.toUpperCase() + ' <tspan class="n">' + n + '</tspan></textPath></text>';
      return true;
    };

    if (v === 'a') {
      body += ell(g, 1, 'stroke="url(#gd)" stroke-width="1.25"') + ell(g, 0.94, 'stroke="url(#gd)" stroke-width=".75" opacity=".5"');
      ticks(72, 1.014, 4, 6);
      body += ell(g, 1, 'class="comet" pathLength="1000"');
    }
    if (v === 'c') {
      const f1 = function (n) { return n.toFixed(1); }, flat = g.ry / g.rx;
      // The projector: a lens in the middle of the platform, and the light it throws up into the swarm.
      const wl = g.rx * 0.15, wt = m.R * 0.94, y0 = g.cy, y1 = m.cy - m.R * 0.12;
      under += '<path class="cone" d="M' + f1(g.cx - wl) + ' ' + f1(y0) + 'L' + f1(g.cx - wt) + ' ' + f1(y1) + 'L' + f1(g.cx + wt) + ' ' + f1(y1) + 'L' + f1(g.cx + wl) + ' ' + f1(y0) + 'Z" fill="url(#gc)"/>';
      [-1, 1].forEach(function (sd) {
        under += '<line class="cone-edge" x1="' + f1(g.cx + sd * wl) + '" y1="' + f1(y0) + '" x2="' + f1(g.cx + sd * wt) + '" y2="' + f1(y1) + '" stroke="url(#ge)"/>';
      });
      for (let i = 0; i < 7; i++) {
        const u = (i + 0.5) / 7 * 2 - 1;
        under += '<line class="ray" style="animation-delay:-' + (i * 0.53).toFixed(2) + 's" x1="' + f1(g.cx + u * wl * 0.8) + '" y1="' + f1(y0) + '" x2="' + f1(g.cx + u * wt * 0.92) + '" y2="' + f1(y1) + '" stroke="url(#ge)"/>';
      }
      if (!still) {
        // A plane of light that climbs the cone, the way a scan does.
        const an = function (attr, a, b) { return '<animate attributeName="' + attr + '" from="' + f1(a) + '" to="' + f1(b) + '" dur="5.2s" repeatCount="indefinite"/>'; };
        under += '<ellipse class="scan" cx="' + f1(g.cx) + '" fill="none" stroke="' + HI + '" stroke-width="1" opacity="0">' + an('cy', y0, y1) + an('rx', wl, wt) + an('ry', wl * flat, wt * flat) +
          '<animate attributeName="opacity" values="0;.55;.3;0" keyTimes="0;.1;.7;1" dur="5.2s" repeatCount="indefinite"/></ellipse>';
      }
      body += '<ellipse cx="' + f1(g.cx) + '" cy="' + f1(g.cy) + '" rx="' + f1(g.rx * 0.95) + '" ry="' + f1(g.ry * 0.95) + '" fill="url(#gp)"/>';
      body += ell(g, 1, 'stroke="url(#gd)" stroke-width="1.25"') + ell(g, 0.93, 'stroke="url(#gd)" stroke-width=".75" opacity=".6"') +
        ell(g, 0.62, 'stroke="url(#gd)" stroke-width="1" stroke-dasharray="1 6" opacity=".8"') + ell(g, 0.24, 'stroke="url(#gd)" stroke-width="1" opacity=".8"');
      // The platform is a plate, not a line on the floor: its front edge has a thickness.
      body += '<path class="slab" d="' + arc(g, 0, Math.PI, 1) + '" transform="translate(0 5)"/>';
      ticks(60, 0.93, g.rx * 0.07 / 2, 5);
      body += '<ellipse cx="' + f1(g.cx) + '" cy="' + f1(g.cy) + '" rx="' + f1(wl * 2.6) + '" ry="' + f1(wl * 2.6 * flat * 1.5) + '" fill="url(#gl)" opacity=".7"/>' +
        '<ellipse class="lens" cx="' + f1(g.cx) + '" cy="' + f1(g.cy) + '" rx="' + f1(wl) + '" ry="' + f1(wl * flat) + '" fill="url(#gl)"/>';
      body += ell(g, 1, 'class="comet" pathLength="1000"');
    }
    const named = {};
    Object.keys(ANGLE).forEach(function (act) {
      const ts = busy.filter(function (a) { return a.act === act; }).map(function (a) { return at[a.id]; }), n = ts.length;
      if (n) named[act] = sector(Math.min.apply(null, ts), Math.max.apply(null, ts), v === 'c' ? 0.8 : 1 + 17 * rem() / g.ry, (v === 'c' ? 30 : 62) * rem(), n, ACT[act], mute && mute[act]);
    });

    // Sessions, by where they are on the ring.
    list.forEach(function (a) {
      const el = $('#tok-layer [data-id="' + a.id + '"]');
      if (!el) return;
      // Where the ring carries the sector's name the session only says its tool.
      const em = $('em', el);
      if (em && a.state === 'busy') em.textContent = named[a.act] || v === 'c' ? a.tool || ACT[a.act] : line(a);
      const t = at[a.id], lane = 1;
      G.at[a.id] = { t: t, k: lane };
      const p = pt(g, t, lane), depth = (Math.sin(t) + 1) / 2;
      el.classList.remove('row', 'rev');
      if (v === 'c' && !el.classList.contains('dot')) {
        const left = Math.cos(t) < 0;
        el.classList.add('row');
        if (left) el.classList.add('rev');
        el.style.transform = 'translate(' + p[0].toFixed(1) + 'px,' + (p[1] - 30).toFixed(1) + 'px) translate(' + (left ? 'calc(-100% + 13px)' : '-13px') + ',-13px)';
        top += '<g class="post" data-for="' + a.id + '"><line x1="' + p[0].toFixed(1) + '" y1="' + (p[1] - 16).toFixed(1) + '" x2="' + p[0].toFixed(1) + '" y2="' + p[1].toFixed(1) + '" stroke="' + HI + '" stroke-opacity=".7" stroke-width="1"/>' +
          '<ellipse cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" rx="5" ry="1.6" fill="' + HI + '"/></g>';
      } else if (el.classList.contains('dot')) {
        el.style.transform = 'translate(' + p[0].toFixed(1) + 'px,' + p[1].toFixed(1) + 'px) translate(-50%,-50%)';
      } else {
        el.style.transform = 'translate(' + p[0].toFixed(1) + 'px,' + p[1].toFixed(1) + 'px) translate(-50%,-13px) scale(' + (0.8 + 0.2 * depth).toFixed(3) + ')';
      }
      el.style.opacity = (0.5 + 0.5 * depth).toFixed(2);
      el.style.zIndex = String(Math.round(depth * 100));
    });

    $('.orbit-back').innerHTML = defs + under + '<g clip-path="url(#clB)">' + body + '</g>';
    $('.orbit-front').innerHTML = '<g clip-path="url(#clF)">' + body + '</g>' + top;
    const pin = $('#pin3');
    if (pin) { const q = pt(g, -0.18, 1); pin.style.left = (q[0] + 8) + 'px'; pin.style.top = (q[1] - 26) + 'px'; }
  }

  /* ---------- the overlap link ----------

     The name of an overlap hangs under the sessions it joins: in the gutter as
     soon as one of them stands in the bay, on a rail under the ring while both
     are at work. Each session then has a lead to that name. A session in front
     lets its lead straight down. One at the back hands it round the side of the
     ring first, the way its own token travels, and never across the orb. */
  function route(pts, r, cont) {
    const f = function (p) { return p[0].toFixed(1) + ' ' + p[1].toFixed(1); };
    let d = (cont ? 'L' : 'M') + f(pts[0]);
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i], q = pts[i - 1], n = pts[i + 1];
      if (!n) { d += 'L' + f(p); break; }
      const d1 = Math.hypot(p[0] - q[0], p[1] - q[1]), d2 = Math.hypot(n[0] - p[0], n[1] - p[1]);
      const rr = Math.min(r, d1 / 2, d2 / 2);
      if (rr < 0.5) { d += 'L' + f(p); continue; }
      d += 'L' + f([p[0] - (p[0] - q[0]) / d1 * rr, p[1] - (p[1] - q[1]) / d1 * rr]) +
        'Q' + f(p) + ' ' + f([p[0] + (n[0] - p[0]) / d2 * rr, p[1] + (n[1] - p[1]) / d2 * rr]);
    }
    return d;
  }

  let G = null; // the ring as last drawn, and where each session stands on it

  function drawTrace(sr) {
    const svg = $('#trace'), chip = $('#lap-chip');
    const off = function () { svg.innerHTML = ''; chip.hidden = true; };
    const list = agents();
    const one = list.find(function (a) { return a.lap; });
    const two = one && list.find(function (a) { return a.id === one.lap; });
    if (!one || !two || !G) return off();
    const g = G.g;
    const rc = function (el) { const b = el.getBoundingClientRect(); return { l: b.left - sr.left, t: b.top - sr.top, r: b.right - sr.left, b: b.bottom - sr.top }; };
    const find = function (id) { return $('.bay [data-id="' + id + '"]') || $('#tok-layer [data-id="' + id + '"]'); };

    const ends = [one, two].map(function (a) {
      const el = find(a.id);
      if (!el) return null;
      const o = rc($('.orb', el)), row = el.classList.contains('row');
      const e = { id: a.id, el: el, bay: !!el.closest('.bay'), busy: a.state === 'busy', row: row, x: (o.l + o.r) / 2, foot: rc(el).b + (row ? 22 : 6), back: false };
      const on = G.at[a.id];
      if (!e.bay && on) { e.k = on.k; e.p = pt(g, on.t, on.k); e.back = Math.sin(on.t) <= 0; if (e.back) e.x = e.p[0]; }
      return e;
    });
    if (!ends[0] || !ends[1]) return off();

    // What a link may not run through: every caption on the ring, the bay and what stands in it.
    const texts = [], orbs = [];
    $$('#tok-layer .tok').forEach(function (el) {
      $$('b, em', el).forEach(function (n) { const q = rc(n); if (q.r - q.l > 1) { q.id = el.dataset.id; texts.push(q); } });
      const q = rc($('.orb', el)); q.id = el.dataset.id; orbs.push(q);
    });
    const bay = [];
    $$('.you').forEach(function (y) {
      const q = rc(y);
      if (q.r - q.l < 1) return;
      const c = $('.you-cap', y), cq = c ? rc(c) : q;
      bay.push({ l: Math.min(q.l, cq.l) - 6, t: Math.min(q.t, cq.t), r: Math.max(q.r, cq.r) + 6, b: q.b + 8 });
    });
    const cs = rc($('.core-state'));
    bay.push({ l: cs.l - 6, t: cs.t, r: cs.r + 6, b: cs.b + 8 });

    chip.hidden = false;
    const cw = chip.offsetWidth, ch = chip.offsetHeight, col = rc($('.centre'));
    const gut = rc($('.gutter')), gy = Math.round((gut.t + gut.b) / 2) + 0.5;
    // The rail: under every caption on the front of the ring, and clear of the bay.
    let low = g.cy + g.ry + 24 * rem();
    $$('#tok-layer .tok').forEach(function (el) {
      const on = G.at[el.dataset.id];
      if (on && Math.sin(on.t) > 0) low = Math.max(low, rc(el).b + (el.classList.contains('row') ? 22 : 0));
    });
    const roof = Math.min.apply(null, bay.map(function (q) { return q.t; }));
    const rail = Math.round(Math.min(low + 40, Math.max(low + 25, roof - ch / 2 - 10))) + 0.5;

    const inBay = ends.filter(function (e) { return e.bay; }), onRing = ends.filter(function (e) { return !e.bay; });
    const fronts = onRing.filter(function (e) { return !e.back; }), backs = onRing.filter(function (e) { return e.back; });
    const own = function (e) { const dx = e.x - g.cx; return Math.abs(dx) > g.rx * 0.3 ? (dx > 0 ? 1 : -1) : 0; };
    const fit = function (x) { return Math.max(col.l + 8, Math.min(col.r - 8, Math.round(x) + 0.5)); };

    // Where the name hangs.
    let level = inBay.length ? gy : rail, at = null;
    if (inBay.length === 2) at = (inBay[0].x + inBay[1].x) / 2;
    else if (inBay.length === 1) at = inBay[0].x;
    else if (fronts.length === 2) {
      const d = Math.abs(fronts[0].x - fronts[1].x);
      at = d >= cw + 44 || d < cw - 28 ? (fronts[0].x + fronts[1].x) / 2 : Math.min(fronts[0].x, fronts[1].x);
    } else if (fronts.length === 1) at = fronts[0].x;
    if (at !== null) at = Math.max(col.l + cw / 2 + 8, Math.min(col.r - cw / 2 - 8, at));

    const clearX = function (x, s, y0, y1, rects) {
      for (let i = 0; i < 8; i++) {
        const hit = rects.filter(function (q) { return x > q.l - 12 && x < q.r + 12 && y1 > q.t && y0 < q.b; });
        if (!hit.length) break;
        x = s > 0 ? Math.max.apply(null, hit.map(function (q) { return q.r; })) + 14 : Math.min.apply(null, hit.map(function (q) { return q.l; })) - 14;
      }
      return fit(x);
    };
    // A lead never comes down through the name; it arrives at its end.
    const past = function (x, s) { return at !== null && Math.abs(x - at) < cw / 2 + 22 ? fit(at + s * (cw / 2 + 22)) : x; };
    const into = function (x) { return at + (x > at ? 1 : -1) * (cw / 2 - 6); };
    const paths = [], nodes = [], sides = [];

    // Straight down from under a session.
    const plug = function (e) {
      const F = [e.x, e.foot];
      if ((e.bay || level === rail) && Math.abs(e.x - at) <= cw / 2 - 14) {
        const top = level - ch / 2;
        if (top - e.foot >= 6) { paths.push({ d: route([F, [e.x, top + 3]], 9), live: e.busy }); nodes.push({ p: F, src: e.busy }); }
        return;
      }
      let x = e.x;
      if (!e.bay) {
        const s = e.x >= g.cx ? 1 : -1, jog = e.foot + 14;
        const others = texts.concat(orbs).filter(function (q) { return q.id !== e.id; });
        x = clearX(e.x, s, jog, level, level === gy ? others.concat(bay) : others);
        x = past(x, x >= at ? 1 : -1);
        if (Math.abs(x - e.x) > 3) {
          paths.push({ d: route([F, [e.x, jog], [x, jog], [x, level], [into(x), level]], 9), live: e.busy });
          nodes.push({ p: F, src: e.busy }); sides.push(x > at ? 1 : -1);
          return;
        }
        x = e.x;
      }
      paths.push({ d: route([F, [x, level], [into(x), level]], 9), live: e.busy });
      nodes.push({ p: F, src: e.busy }); sides.push(x > at ? 1 : -1);
    };

    // Round the side: from the session along the back of the ring to a way down outside it.
    const sweep = function (e, x, s) {
      const a = Math.abs(x - g.cx), th0 = -Math.acos(Math.max(-0.999, Math.min(0.999, (e.p[0] - g.cx) / a)));
      const b = (e.p[1] - g.cy) / Math.sin(th0), th1 = s > 0 ? 0 : -Math.PI;
      const n = Math.max(10, Math.ceil(Math.abs(th1 - th0) / 0.05)), pts = [];
      for (let i = 0; i <= n; i++) { const th = th0 + (th1 - th0) * i / n; pts.push([g.cx + a * Math.cos(th), g.cy + b * Math.sin(th)]); }
      // It comes out from behind the session's own orb.
      const skip = e.row ? 3 : 15;
      while (pts.length > 2 && Math.hypot(pts[0][0] - e.p[0], pts[0][1] - e.p[1]) < skip) pts.shift();
      return pts;
    };
    const wayDown = function (e, s) {
      const others = texts.concat(orbs.filter(function (q) { return q.id !== e.id; }));
      let x = clearX(g.cx + s * (g.rx * e.k + 8), s, g.cy, level, level === gy ? others.concat(bay) : others);
      x = past(x, s);
      for (let i = 0; i < 10; i++) {
        const hit = sweep(e, x, s).some(function (p) { return texts.some(function (q) { return p[0] > q.l - 4 && p[0] < q.r + 4 && p[1] > q.t - 3 && p[1] < q.b + 3; }); });
        if (!hit || x !== fit(x + s * 10) && false) break;
        const nx = fit(x + s * 10);
        if (nx === x) break;
        x = nx;
      }
      return x;
    };
    const round = function (e, s, x, joins) {
      const pts = sweep(e, x, s), f = function (p) { return p[0].toFixed(1) + ' ' + p[1].toFixed(1); };
      let d = 'M' + pts.map(f).join('L');
      if (!joins) { d += route([[x, g.cy], [x, level], [into(x), level]], 9, true); sides.push(x > at ? 1 : -1); }
      paths.push({ d: d, live: e.busy });
      nodes.push({ p: pts[0], src: e.busy });
    };

    // The projector: the lead of a session at the back runs along the rim of the platform, round the nearer
    // tip, to where it can drop to the name. It is the platform's own edge lighting up, not a line round it.
    const rim = function (e, s, xd) {
      const k = 1.045, t0 = G.at[e.id].t;
      const tf = Math.acos(Math.max(-0.985, Math.min(0.985, (xd - g.cx) / (g.rx * k))));
      const t1 = s > 0 ? tf : tf - TAU;
      const n = Math.max(12, Math.ceil(Math.abs(t1 - t0) / 0.05)), pts = [];
      for (let i = 0; i <= n; i++) pts.push(pt(g, t0 + (t1 - t0) * i / n, k));
      return pts;
    };

    if (S.orbit === 'c' && backs.length) {
      if (at === null) {
        const sa = own(backs[0]), sb = own(backs[1]);
        at = fit(sa && sb && sa !== sb ? g.cx : g.cx + (sa || sb || 1) * g.rx * 0.5);
      }
      const f = function (p) { return p[0].toFixed(1) + ' ' + p[1].toFixed(1); };
      const came = {};
      ends.forEach(function (e) { if (!e.back) plug(e); });
      // Of two that go the same way round, the one with the longer way goes first: the other joins the edge it has lit.
      const way = function (e) { return own(e) || (at >= g.cx ? 1 : -1); };
      backs.slice().sort(function (p, q) { return way(p) * (G.at[p.id].t - G.at[q.id].t); }).forEach(function (e) {
        if (fronts.length) {
          // The other one stands in front, on the same rim: the lead goes to it the short way round and
          // ends where it stands. From there the two have one way down to the name.
          const k = 1.045, t0 = G.at[e.id].t, tf = G.at[fronts[0].id].t, t1 = tf - t0 <= Math.PI ? tf : tf - TAU;
          const n = Math.max(12, Math.ceil(Math.abs(t1 - t0) / 0.05)), pts = [];
          for (let i = 0; i <= n; i++) pts.push(pt(g, t0 + (t1 - t0) * i / n, k));
          let run = 0;
          for (let i = 1; i < pts.length; i++) run += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
          paths.push({ d: 'M' + pts.map(f).join('L'), live: e.busy, rim: run });
          nodes.push({ p: pts[0], src: e.busy });
          return;
        }
        const s = way(e);
        let xd = clearX(at + s * (cw / 2 + 22), s, g.cy, level, level === gy ? texts.concat(bay) : texts);
        xd = past(xd, s);
        const pts = rim(e, s, xd), end = pts[pts.length - 1];
        nodes.push({ p: pts[0], src: e.busy });
        if (came[s]) { came[s].live = came[s].live || e.busy; return; }
        let run = 0;
        for (let i = 1; i < pts.length; i++) run += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
        came[s] = { d: 'M' + pts.map(f).join('L') + route([end, [end[0], level], [into(end[0]), level]], 9, true), live: e.busy, rim: run };
        paths.push(came[s]);
        sides.push(end[0] > at ? 1 : -1);
      });
    } else if (backs.length === 2 && own(backs[0]) && own(backs[1]) && own(backs[0]) !== own(backs[1])) {
      // One on either side: each comes down its own side, and the name hangs between them.
      const xs = backs.map(function (e) { at = g.cx; return wayDown(e, own(e)); });
      at = fit((xs[0] + xs[1]) / 2);
      backs.forEach(function (e, i) { round(e, own(e), xs[i]); });
    } else if (backs.length === 2) {
      // Both at the back: they share one way down, and the name hangs at its end.
      const s = own(backs[0]) || own(backs[1]) || 1;
      const x = s > 0 ? Math.max(wayDown(backs[0], s), wayDown(backs[1], s)) : Math.min(wayDown(backs[0], s), wayDown(backs[1], s));
      at = x - s * (cw / 2 + 22);
      const far = Math.abs(backs[0].x - x) >= Math.abs(backs[1].x - x) ? 0 : 1;
      round(backs[far], s, x);
      round(backs[1 - far], s, x, true);
    } else {
      ends.forEach(function (e) {
        if (!e.back) { plug(e); return; }
        const other = ends[0] === e ? ends[1] : ends[0];
        const s = own(e) || (other.x >= g.cx ? 1 : -1);
        round(e, s, wayDown(e, s));
      });
    }

    svg.innerHTML = paths.map(function (p) { return '<path class="lap-glow" d="' + p.d + '"/><path class="lap' + (p.live ? ' live' : '') + '"' + (p.rim ? ' data-rim="' + Math.round(p.rim) + '"' : '') + ' d="' + p.d + '"/>'; }).join('') +
      nodes.map(function (n) { return '<circle class="lap-node' + (n.src ? ' src' : '') + '" cx="' + n.p[0].toFixed(1) + '" cy="' + n.p[1].toFixed(1) + '" r="2.5"/>'; }).join('');
    chip.style.left = at + 'px';
    chip.style.top = level + 'px';
    if (!$('.pin', chip)) chip.insertAdjacentHTML('beforeend', '<i class="pin up" style="right:-30px;top:0" data-tip="6 · The overlap link is drawn above the panel layer and cannot disappear behind anything. Its name hangs under the sessions it joins: in a gutter of its own above the panel, or on a rail under the ring while both are at work. A lead moves only while its session is at work.">6</i>');
    // The note stands on the side no lead arrives from.
    const pin = $('.pin', chip), flip = sides.indexOf(1) >= 0 && sides.indexOf(-1) < 0;
    pin.style.right = flip ? 'auto' : '-30px';
    pin.style.left = flip ? '-30px' : 'auto';

    // A sector's name on the ring gives way to a lead that runs through it: say which.
    const crossed = [];
    $$('.orbit-front text').forEach(function (n) {
      const q = rc(n);
      const hit = $$('path.lap', svg).some(function (p) {
        const len = p.getTotalLength();
        for (let s = 0; s <= len; s += 4) { const o = p.getPointAtLength(s); if (o.x > q.l - 4 && o.x < q.r + 4 && o.y > q.t - 4 && o.y < q.b + 4) return true; }
        return false;
      });
      const tp = $('textPath', n), name = tp ? (tp.getAttribute('href') || '').replace('#sp-', '') : '';
      if (hit) Object.keys(ACT).forEach(function (k) { if (ACT[k] === name) crossed.push(k); });
    });
    return crossed;
  }

  /* ---------- layout ---------- */
  function layout() {
    const stage = $('.stage'), sr = stage.getBoundingClientRect();
    if (S.view === 'car') { layoutDeck(); return; }
    // The room the panel's body has, measured while it is open and at rest, for the words to take. Once they have
    // it they keep it: what the panel would show meanwhile may grow, and the words do not move for that.
    if (root.dataset.words !== 'on') {
      if (root.dataset.dock === 'open' && performance.now() > talk.calm) talk.body = $('.dock-body').getBoundingClientRect().height;
      talk.h = 0;
    } else if (!talk.h) talk.h = talk.body || $('.dock-grid').scrollHeight;
    root.style.setProperty('--body-h', (talk.h || talk.body || $('.dock-grid').scrollHeight) + 'px');
    const zone = $('.orb-zone'), zr = zone.getBoundingClientRect(), holo = S.orbit === 'c', r = rem();
    // With the agents panel folded the swarm has the room, and takes it.
    const cap = (470 + 170 * fold.k) * r, wide = zr.width * 0.62;
    // The canvas is wider than what is drawn on it: the swarm reaches 0.36 of it from its centre, and that is what
    // has to fit. Below the centre comes the front of the ring, or the projector's platform, and under that a lane
    // for the captions and for the name of an overlap.
    const H = zr.height, half = zr.width / 2 - 30, reach = 0.36, lane = (holo ? 74 : 87) * r;
    // Under the swarm's centre: the front of the ring, or the way down to the platform and the platform's own front.
    const under = function (p) { return holo ? 0.544 * p + 0.2 * platform(p, half) : 0.228 * p; };
    let tall = (H + 6 - lane) / (reach + (holo ? 0.704 : 0.228));
    if (holo && platform(tall, half) !== tall * 0.8) tall = (H + 6 - lane - 0.2 * platform(tall, half)) / (reach + 0.544);
    const px = Math.round(Math.max(170, Math.min(tall, cap, wide)));
    const hpx = holo ? Math.round(px * 1.14) : px;
    const slack = Math.max(0, H + 6 - lane - reach * px - under(px));
    // The swarm's centre, from the top of its zone: in the middle while there is room, higher where there is not.
    const oy = holo ? reach * px - 6 + slack / 2 : Math.min(H / 2, H - under(px) - lane);
    const top = Math.round(oy - px / 2);
    const resized = orb.px !== px || orb.hpx !== hpx;
    if (resized) orb.size(px, hpx);
    zone.style.setProperty('--orb', px + 'px');
    zone.style.setProperty('--orb-top', top + 'px');
    zone.style.setProperty('--orb-cy', Math.round(oy) + 'px');
    const cx = zr.left - sr.left + zr.width / 2, cy = zr.top - sr.top + top + px / 2;
    const m = { cx: cx, cy: cy, R: px * 0.4, half: half };
    lens = holo ? { x: px / 2, y: px / 2 + m.R * 1.36 } : null;
    drawOrbit(m);
    const crossed = drawTrace(sr) || [];
    if (crossed.length) {
      const mute = {};
      crossed.forEach(function (k) { mute[k] = true; });
      drawOrbit(m, mute);
      drawTrace(sr);
    }
    bootMark();
    // A canvas that changed size is empty until it is drawn again.
    if (resized || still) paintOrb(core.t);
    if (still) drawWave(core.t);
  }

  function layoutDeck() {
    const dk = $('#deck'), w = dk.clientWidth, h = dk.clientHeight, r = rem(), wide = S.car === 'b';
    // Even sizes on whole pixels: a panel centred on half a pixel is a blurred panel.
    const even = function (n) { return Math.round(n / 2) * 2; };
    const fw = even(Math.min((wide ? 860 : 760) * r, w * (wide ? 0.6 : 0.5)));
    // The words of a turn stand between the panel and the pager, and the panel leaves them the room.
    const say = $('#say-car'), sayH = Math.ceil(72 * r);
    const floor = $('.pager').getBoundingClientRect().top - dk.getBoundingClientRect().top - sayH - 22;
    const fh = even(Math.min(430 * r, h - 56, floor - 18));
    const sw = even(Math.max(240, Math.min(320 * r, w * 0.2)));
    const sh = even(Math.min(250 * r, fh * 0.66));
    const x1 = Math.round(fw / 2 + 48 + sw / 2), x2 = Math.round(x1 + sw * 0.56);
    const cxp = Math.round(w / 2), cyp = Math.round(Math.min(h * 0.48, floor - fh / 2));
    say.style.top = Math.round(floor + 12) + 'px';
    say.style.width = fw + 'px';
    // Set again at its new width: how much of the answer fits depends on it.
    sayStep(performance.now(), true);
    const set = { '--fw': fw, '--fh': fh, '--sw': sw, '--sh': sh, '--x1': x1, '--x2': x2, '--cx': cxp, '--cy': cyp };
    Object.keys(set).forEach(function (k) { dk.style.setProperty(k, set[k] + 'px'); });
    const fresh = mini.px !== 76;
    if (fresh) mini.size(76);
    const p8 = $('#pin8'), p9 = $('#pin9');
    p8.style.left = (cxp + fw / 2 - 10) + 'px'; p8.style.top = (cyp - fh / 2 - 10) + 'px';
    p9.style.left = (cxp - x1 * 0.95 - 10) + 'px'; p9.style.top = (cyp - sh / 2 - 26) + 'px';
    p9.style.display = wide ? 'none' : '';
    if (fresh || still) paint(mini, core.t);
  }

  function placeCards() {
    $$('.card').forEach(function (c, i) {
      let d = ((i - S.focus) % 6 + 6) % 6;
      if (d > 3) d -= 6;
      c.className = 'panel card ' + (d === 0 ? 'p0' : d === -1 ? 'pl1' : d === 1 ? 'pr1' : d === -2 ? 'pl2' : d === 2 ? 'pr2' : 'ph');
    });
    $$('#ticks li').forEach(function (li, i) { li.classList.toggle('on', i === S.focus); });
    $$('#rail button').forEach(function (b, i) { b.classList.toggle('on', i === S.focus); });
    $('#pg-name').textContent = P[RING[S.focus]].title;
    $('#pg-n').textContent = (S.focus + 1) + ' / 6';
  }

  /* ---------- switches ---------- */
  function readHash() {
    new URLSearchParams(location.hash.slice(1)).forEach(function (val, k) {
      if (k === 'focus') S.focus = ((parseInt(val, 10) || 0) % 6 + 6) % 6;
      else if (CYCLE[k] && CYCLE[k].indexOf(val) >= 0) S[k] = val;
      // Links from before either session could be switched on its own.
      else if (k === 'state' && val === 'mix') S.delta = 'write';
    });
    const given = new URLSearchParams(location.hash.slice(1));
    if (given.get('state') === 'wait' && !given.has('delta')) S.delta = 'wait';
    if (S.delta === 'wait') sel = 'delta';
  }
  const NAME = {
    view: { desk: 'Desk', car: 'Carousel' }, orbit: { a: 'A · Ring', c: 'C · Projector' }, car: { a: 'A · Deck', b: 'B · Rail' }, type: { desk: 'Desk', tv: 'Wall +12%' },
    notes: { 0: 'off', 1: 'on' }, voice: { idle: 'standby', listening: 'listening', thinking: 'thinking', speaking: 'speaking' }, wave: { under: 'under', voice: 'voice only', off: 'off' },
    delta: PAIR_NAME, lyra: PAIR_NAME,
  };
  function preset(name) {
    S.lyra = 'done';
    if (name === 'wait') { S.delta = 'wait'; sel = 'delta'; } else { S.delta = 'done'; sel = 'lyra'; }
  }
  function apply() {
    // The room turns orange for whoever waits, whichever of the two it is.
    S.state = S.delta === 'wait' || S.lyra === 'wait' ? 'wait' : 'calm';
    Object.keys(CYCLE).forEach(function (k) { root.dataset[k] = S[k]; });
    $$('.mk-bar [data-set]').forEach(function (b) {
      const kv = b.dataset.set.split('=');
      const on = kv[0] === 'state' ? S.lyra === 'done' && S.delta === (kv[1] === 'wait' ? 'wait' : 'done') : S[kv[0]] === kv[1];
      b.setAttribute('aria-pressed', String(on));
    });
    $$('.mk-bar [data-cycle]').forEach(function (b) { const k = b.dataset.cycle; $('b', b).textContent = NAME[k][S[k]]; });
    // A folded panel opens by itself for a session that starts waiting, and folds back once it is answered.
    const waiting = S.state === 'wait';
    if (was === null) was = waiting;
    if (waiting && !was && S.dock === 'min') held = true;
    if (!waiting) held = false;
    was = waiting;
    // While there are words the panel is its one line; a waiting session still shows in it. A folded panel stays
    // folded for them, and opens for a session that started waiting once they have gone.
    talkSeen();
    const say = wordsOn();
    const dock = S.dock === 'min' && (!held || say) ? 'min' : 'open';
    root.dataset.dock = dock;
    if (talk.dock !== dock || talk.say !== say) {
      talk.calm = performance.now() + 600; talk.dock = dock; talk.say = say;
      // Laid out once more when the panel has come to rest, so its body is measured as it stands.
      setTimeout(function () { requestAnimationFrame(layout); }, 660);
    }
    // Another type size is another measure: the room is taken at once, not eased.
    if (talk.type !== S.type) { if (talk.type) settle(); talk.type = S.type; talk.body = 0; talk.h = 0; }
    root.dataset.words = say ? 'on' : 'off';
    fold.to = dock === 'min' ? 1 : 0;
    if (fold.first || still) { fold.k = fold.to; fold.first = false; } else if (fold.k !== fold.to) fold.until = performance.now() + 640;
    const fb = $('#dock-fold');
    $('span', fb).textContent = dock === 'min' || say ? 'Expand' : 'Minimise';
    fb.setAttribute('aria-expanded', String(dock !== 'min' && !say));
    $('#orbit-sw span').textContent = 'Orbit · ' + (S.orbit === 'c' ? 'Projector' : 'Ring');
    $('#core-word').textContent = WORD[S.voice][0];
    $('#core-sub').textContent = WORD[S.voice][1];
    $('.mini .state').textContent = WORD[S.voice][0];
    if (still) { core.hue = HUE[S.voice]; core.wave = S.voice === 'speaking' ? 0.7 : S.voice === 'listening' ? 0.42 : 0; root.style.setProperty('--vh', String(core.hue)); }
    renderAgents();
    placeCards();
    sayStep(performance.now(), true);
    const p = new URLSearchParams();
    Object.keys(S).forEach(function (k) { p.set(k, S[k]); });
    history.replaceState(null, '', '#' + p.toString());
    requestAnimationFrame(layout);
  }
  function step(dir) { S.focus = ((S.focus + dir) % 6 + 6) % 6; placeCards(); apply(); }
  function foldDock() {
    // Folded for the words: asking for the panel brings it back at once, and the words of this turn go.
    if (wordsOn()) { talk.shut = true; talk.until = 0; S.dock = 'open'; }
    else if (root.dataset.dock === 'min') S.dock = 'open'; else { S.dock = 'min'; held = false; }
    apply();
  }
  function turn(key, back) {
    const o = CYCLE[key];
    if (key === 'dock') { foldDock(); return; }
    if (key === 'voice') stopTalk();
    if (key === 'state') preset(S.state === 'wait' ? 'calm' : 'wait');
    else S[key] = o[(o.indexOf(S[key]) + (back ? o.length - 1 : 1)) % o.length];
    if ((key === 'delta' || key === 'lyra') && S[key] === 'wait') sel = key;
    apply();
    if (key === 'orbit') reproject();
  }
  function replay() {
    if (still) return;
    if (S.view !== 'desk') { S.view = 'desk'; apply(); }
    bootStart();
  }

  document.addEventListener('click', function (e) {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    const set = t.closest('[data-set]');
    if (set) { const kv = set.dataset.set.split('='); if (kv[0] === 'state') preset(kv[1]); else S[kv[0]] = kv[1]; apply(); return; }
    const cyc = t.closest('[data-cycle]');
    if (cyc) { turn(cyc.dataset.cycle, e.shiftKey); return; }
    if (t.closest('#dock-fold')) { foldDock(); return; }
    if (t.closest('#orbit-sw')) { turn('orbit'); return; }
    if (t.closest('[data-act="boot"]')) { replay(); return; }
    if (t.closest('[data-act="talk"]')) { playTalk(); return; }
    const ag = t.closest('[data-id]');
    if (ag) { sel = ag.dataset.id; renderAgents(); requestAnimationFrame(layout); return; }
    const idx = t.closest('#ticks [data-i], #rail [data-i]');
    if (idx) { S.focus = Number(idx.dataset.i); apply(); return; }
    const card = t.closest('.card');
    if (card && !card.classList.contains('p0')) { S.focus = RING.indexOf(card.dataset.p); apply(); return; }
    if (t.closest('#pg-prev')) step(-1);
    if (t.closest('#pg-next')) step(1);
    if (t.closest('#mini-chip')) { S.view = 'desk'; apply(); }
  });
  window.addEventListener('keydown', function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (KEYS[k]) { turn(KEYS[k], e.shiftKey); return; }
    if (k === 'b') { replay(); return; }
    if (S.view === 'car') {
      if (e.key === 'ArrowLeft') step(-1);
      if (e.key === 'ArrowRight') step(1);
      if (e.key === 'Escape') { S.view = 'desk'; apply(); }
      return;
    }
    const n = parseInt(e.key, 10), list = agents();
    if (n >= 1 && n <= list.length) { sel = list[n - 1].id; renderAgents(); requestAnimationFrame(layout); }
  });
  window.addEventListener('resize', function () { talk.body = 0; talk.h = 0; talk.shown = null; requestAnimationFrame(layout); });
  window.addEventListener('hashchange', function () { readHash(); apply(); });

  // A hand on the swarm turns it, as it does today.
  (function () {
    const c = $('#orb');
    let last = null;
    const end = function () { last = null; c.classList.remove('turning'); };
    c.addEventListener('pointerdown', function (e) { last = [e.clientX, e.clientY]; c.setPointerCapture(e.pointerId); c.classList.add('turning'); });
    c.addEventListener('pointermove', function (e) {
      if (!last || !window.JarvisSwarm) return;
      window.JarvisSwarm.drag(e.clientX - last[0], e.clientY - last[1]);
      last = [e.clientX, e.clientY];
      if (still) paintOrb(core.t);
    });
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
  })();

  function tick(t) {
    core.t = boot.hold !== null ? 4200 : t;
    if (boot.on && boot.hold === null) { boot.ms = t - boot.t0; bootMark(); }
    if (spray) {
      const x = (t - spray.t0) / spray.dur;
      if (x >= 1) { spray = null; boot.core = 1; } else boot.core = 1 - Math.pow(1 - x, 1.3);
    }
    fold.k = Math.abs(fold.to - fold.k) > 0.002 ? fold.k + (fold.to - fold.k) * 0.22 : fold.to;
    if (t < fold.until) layout();
    // Six seconds after the answer its words leave, and then the panel has its room back.
    if (talk.until && t >= talk.until + FADE_MS) { talk.until = 0; apply(); }
    root.classList.toggle('say-out', talk.until > 0 && t >= talk.until);
    sayStep(t);
    voiceStep(t);
    if (S.view === 'desk') { paintOrb(core.t); drawWave(core.t); } else paint(mini, core.t);
    requestAnimationFrame(tick);
  }

  // Read before the first apply(), which writes the switches back into the address.
  const given = new URLSearchParams(location.hash.slice(1));
  buildPanels();
  readHash();
  // Nothing eases into place on the first frame.
  settle();
  apply();
  // What stands on the words' room is placed again once that room has stopped moving.
  $('#words').addEventListener('transitionend', function (e) { if (e.target === e.currentTarget && e.propertyName === 'height') requestAnimationFrame(layout); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { requestAnimationFrame(layout); });
  // The start-up plays on every load, as it does on the desk. `boot=0` in the address skips it, `bootat=<ms>` holds one moment of it.
  if (!still && S.view === 'desk' && given.get('boot') !== '0') bootStart(given.has('bootat') ? Number(given.get('bootat')) || 0 : undefined);
  if (!still) requestAnimationFrame(tick);
})();
