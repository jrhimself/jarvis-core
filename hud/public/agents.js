/* The centre column of the desk, and the coding agents that stand in it.

   On the wide desk the middle of the stage is one column, laid out rather than
   overlaid: the swarm, its state line with whoever waits for the user beside
   it, a row for pack windows, a gutter, the words of a turn, and the agents
   panel. The swarm takes the room that is left, so it grows when the panel
   folds. This file owns that column whether or not anything runs in it.

   A pack that watches the coding sessions on a workstation publishes them on
   the `agents` topic: who is busy, who is waiting for an answer, who is done,
   and where two of them work on the same file. The jobs JARVIS handed to a
   runner on another machine join them from the runner board, since the radar
   does not look there: sessions like the rest, only without a window here.
   Each session is a small orb of its own on an orbit round the swarm, placed
   by what it is doing; one that
   waits for the user, or is done, leaves the orbit and stands beside the state
   line. The panel lists them and shows the one selected, with the button that
   brings its window to the front -- which is the only thing this file ever
   asks the brain to do, through `pack_action`.

   The orbit is a ring by default, or a projector that throws the swarm up from
   a platform; the choice is the device's and is remembered on it.

   Keys: 1-9 select, Enter brings the selected window to the front, G selects
   the session that has waited longest and does the same, F folds the panel to
   one line and back, O opens the menu of looks. */
(function () {
  'use strict';

  const TOPIC = 'agents';
  /* Where on the orbit each kind of work stands. Thinking is what a session
     does most, so it has the middle of the front, between terminal and
     writing; behind the swarm its name could not be read. */
  const ANGLE = { think: Math.PI / 2, read: -0.3, write: 0.75, term: Math.PI - 0.75, web: Math.PI + 0.3 };
  /* Open with nothing running: a quiet place at the back. */
  const IDLE_AT = -Math.PI / 2 - 0.62;
  const ACTS = ['think', 'read', 'write', 'term', 'web'];
  const ACT_LABEL = { think: 'thinking', read: 'reading', write: 'writing', term: 'terminal', web: 'web' };
  const SPEED = { think: 'slow', write: 'fast', term: 'fast' };
  const HOST_LABEL = { desktop: 'desktop app', terminal: 'terminal', tmux: 'tmux', background: 'background', runner: 'runner', jarvis: 'started by JARVIS' };
  const WAIT_LABEL = { permission: 'waits for approval', question: 'asks a question', plan: 'plan ready' };
  const WAIT_SHORT = { permission: 'waiting', question: 'question', plan: 'plan' };
  /* Under a session beside the state line: the caption above it already says
     whose turn it is. */
  const WAIT_BRIEF = { permission: 'needs approval', question: 'asks a question', plan: 'plan ready' };
  /* From this many sessions on, busy ones on the orbit become dots, so the
     ones that need the user keep their names. */
  const DOTS_FROM = 8;
  /* A row on the wall tablet is a finger high, so fewer of them are shown. */
  const ROWS = window.JARVIS_TABLET ? 4 : 7;
  const ROWS_MIN = 3;
  /* The words of a turn stay this long after the answer, as the caption did;
     a question that got no answer leaves sooner, as the "You" chip did. */
  const HOLD_MS = 6000;
  const HEARD_MS = 3500;
  const FADE_MS = 600;
  const TAU = Math.PI * 2;
  const NS = 'http://www.w3.org/2000/svg';
  /* The orbit takes the desk's colour, which follows the voice. */
  const HI = 'currentColor';
  const TABLET = !!window.JARVIS_TABLET;
  /* Tablet mode sets its type nearly twice as large on the same root size, so
     a caption on the orbit, or a sector's name, is that much wider there. */
  const TYPE = TABLET ? 1.8 : 1;
  const root = document.documentElement;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  /* Below this the desk stacks and scrolls, and the column is not laid out. */
  const narrow = window.matchMedia('(max-width: 1100px)');

  let link = null;
  let pack = '';
  let agents = [];       // what the orbit shows: the pack's sessions, then JARVIS' own jobs
  let packAgents = [];
  let jobAgents = [];
  let laps = [];
  let clockOffset = 0;
  let selectedId = null;
  let seen = false;   // a reading has arrived
  let ui = null;      // every element this file makes or moves, once the stage is there
  let parts = null;   // the panel's own
  let live = !window.JarvisV2 || window.JarvisV2.animate !== false;
  const tokens = new Map();

  /* ---------- what the device remembers ---------- */
  function recall(key, allowed, fallback) {
    try {
      const v = localStorage.getItem(key);
      return allowed.indexOf(v) >= 0 ? v : fallback;
    } catch (e) { return fallback; }
  }
  function remember(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* a private window forgets; the choice still holds for the visit */ }
  }
  /* The look of the orb, picked from the footer's button (O): the swarm on a
     ring, the swarm over a projector, or the figure (orb-figure.js). The
     figure has no orbit: its column is laid out as the ring's, which
     agents.css leaves undrawn, and the sessions are in the panel. The wall
     tablet offers the first two only.
     The figure is a visit, not a setting: it goes back to the swarm by itself
     after FIGURE_FOR, however it came, and it is never what the screen
     remembers -- a screen that kept it would open on it every morning. */
  const LOOKS = window.JARVIS_TABLET ? ['ring', 'projector'] : ['ring', 'projector', 'figure'];
  const LOOK_LABEL = { ring: 'Orbit · Ring', projector: 'Orbit · Projector', figure: 'Figure' };
  const LOOK_ITEM = {
    ring: { label: 'Swarm on a ring' },
    projector: { label: 'Swarm over a projector' },
    figure: { label: 'Figure', sub: 'back to the swarm after a minute' },
  };
  const FIGURE_FOR = 60 * 1000;
  const stored = recall('jarvis.agents.orbit', LOOKS, 'ring');
  const pref = {
    /* ?orb=figure wins for the visit; a figure remembered by an older version is the ring. */
    orbit: root.classList.contains('orb-figure') ? 'figure' : stored === 'figure' ? 'ring' : stored,
    fold: recall('jarvis.agents.fold', ['open', 'min'], 'open'),
  };
  root.dataset.agOrbit = pref.orbit;

  /* ---------- small tools ---------- */
  const t = (text) => (window.JarvisI18n ? window.JarvisI18n.t(text) : text);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const mmss = (ms) => {
    const s = Math.max(0, Math.floor(ms / 1000));
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const f1 = (n) => n.toFixed(1);
  const rem = () => parseFloat(getComputedStyle(root).fontSize) / 16;
  const now = () => Date.now() - clockOffset;
  const shown = () => agents.filter((a) => !a.quiet);
  const waiting = () => agents.filter((a) => a.state === 'wait').sort((x, y) => (x.waitSince || 0) - (y.waitSince || 0));
  const forYou = (a) => a.state === 'wait' || a.state === 'done';
  const actOf = (a) => (ACTS.indexOf(a.act) >= 0 ? a.act : 'think');
  const selected = () => agents.find((a) => a.id === selectedId) || waiting()[0] || shown()[0] || null;
  /* The panel's order: the active ones, then the ones folded away as quiet,
     so that everything the panel counts can also be found in it. */
  const inPanel = () => [...shown(), ...agents.filter((a) => a.quiet)];
  const lapOf = (a) => laps.find((l) => l.a === a.id || l.b === a.id) || null;
  const byId = (id) => agents.find((a) => a.id === id) || null;
  /* A job JARVIS handed on runs on another machine: there is no window here
     to bring to the front, and he is the one watching it. */
  const ownJob = (a) => !!a && a.host === 'jarvis';

  function stateLine(a) {
    if (a.state === 'wait') return t(WAIT_LABEL[a.waitKind] || 'waits for approval');
    if (a.state === 'done') return t('done · your turn');
    if (a.state === 'idle') return t('idle');
    return t(ACT_LABEL[actOf(a)]);
  }
  function stateBrief(a) {
    if (a.state === 'wait') return t(WAIT_BRIEF[a.waitKind] || 'needs approval');
    if (a.state === 'done') return t('your turn');
    return stateLine(a);
  }
  function stateShort(a) {
    if (a.state === 'wait') return t(WAIT_SHORT[a.waitKind] || 'waiting') + ' ' + mmss(now() - (a.waitSince || now()));
    if (a.state === 'done') return t('done');
    if (a.state === 'idle') return t('idle');
    return t(ACT_LABEL[actOf(a)]);
  }
  const where = (a) => [a.repo, a.branch].filter(Boolean).join(' · ') || t('no repository');
  /* A name given here is shown at once, and held until the radar's own
     reading says the same, or for long enough that it plainly never will. */
  const renamed = new Map(); // id -> { title, until }
  const titleOf = (a) => {
    const given = renamed.get(a.id);
    const own = typeof a.title === 'string' ? a.title : '';
    if (given && (own === given.title || Date.now() > given.until)) renamed.delete(a.id);
    else if (given) return given.title;
    return own;
  };
  /* A session on another machine than the workstation says which: the pack
     names it (`VM`), and leaves it empty for the workstation's own. */
  const machineOf = (a) => (typeof a.machine === 'string' ? a.machine.slice(0, 12) : '');
  const hostLine = (a) => t(HOST_LABEL[a.host] || 'session') + (a.os === 'wsl' ? ' (WSL)' : '') + (machineOf(a) ? ' (' + machineOf(a) + ')' : '');
  /* Why a session's window cannot come to the front: on another machine there
     is nothing here that could bring it, however often it is typed in. */
  const noWindow = (a) => (machineOf(a) ? machineOf(a) + ' · ' + t('open it on that machine') : t('Type once in that session first'));

  /* Elements are made once and then only changed: a panel rebuilt on every
     reading would swallow a click that lands between mousedown and mouseup,
     and on the wall tablet every node written is counted as activity. */
  function el(tag, cls, parent) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (parent) parent.appendChild(node);
    return node;
  }
  function svgEl(cls) {
    const node = document.createElementNS(NS, 'svg');
    node.setAttribute('class', cls);
    node.setAttribute('aria-hidden', 'true');
    return node;
  }
  function setText(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }
  function setClass(node, cls) {
    if (node.className !== cls) node.className = cls;
  }
  function setAttr(node, name, value) {
    if (node.getAttribute(name) !== value) node.setAttribute(name, value);
  }
  function setVar(node, name, value) {
    if (node.style.getPropertyValue(name) !== value) node.style.setProperty(name, value);
  }
  function setHtml(node, html) {
    if (node._html !== html) { node._html = html; node.innerHTML = html; }
  }
  function setStyle(node, name, value) {
    if (node.style[name] !== value) node.style[name] = value;
  }

  /* ---------- building it, once the stage is there ---------- */
  function build() {
    if (ui) return true;
    const stage = document.querySelector('.stage');
    const wrap = stage && stage.querySelector('.orb-wrap');
    const canvas = document.getElementById('orb');
    if (!stage || !wrap || !canvas) return false;
    ui = {
      stage, wrap, canvas,
      core: wrap.querySelector('.orb-core'),
      dock: wrap.querySelector('.orb-dock'),
      label: wrap.querySelector('.orb-label'),
      strip: document.getElementById('pack-strip'),
      footer: document.querySelector('.footer'),
      banner: document.getElementById('offline-banner'),
    };
    /* In the order they are stacked; agents.css has the numbers. */
    ui.back = svgEl('ag-orbit ag-orbit-back');
    stage.insertBefore(ui.back, wrap);
    ui.front = svgEl('ag-orbit ag-orbit-front');
    ui.scan = el('div', 'ag-scan');
    ui.scan.setAttribute('aria-hidden', 'true');
    ui.toks = el('div', 'ag-toks');
    ui.centre = el('div', 'ag-centre');
    ui.trace = svgEl('ag-trace');
    ui.chip = el('div', 'ag-lap-chip');
    ui.chip.hidden = true;
    ui.chip.setAttribute('aria-hidden', 'true');
    el('span', 'ag-dia', ui.chip);
    ui.chipName = el('b', '', ui.chip);
    ui.chipFile = el('span', '', ui.chip);
    wrap.after(ui.front, ui.scan, ui.toks, ui.centre, ui.trace, ui.chip);

    ui.zone = el('div', 'ag-zone', ui.centre);
    ui.bay = el('div', 'ag-bay', ui.centre);
    ui.youL = el('div', 'ag-you l', ui.bay);
    ui.slot = el('div', 'ag-core-slot', ui.bay);
    ui.youR = el('div', 'ag-you r', ui.bay);
    ui.packs = el('div', 'ag-packs', ui.bay);
    ui.gutter = el('div', 'ag-gutter', ui.centre);
    ui.words = el('div', 'ag-words', ui.centre);
    const say = el('div', 'ag-say', ui.words);
    ui.whoMe = el('span', 'who me off', say);
    ui.asked = el('span', 'asked', say);
    ui.who = el('span', 'who off', say);
    setText(ui.who, 'Jarvis');
    ui.said = el('span', 'said', say);
    ui.said.setAttribute('aria-live', 'polite');
    ui.panel = el('section', 'ag-panel', ui.centre);
    ui.panel.hidden = true;
    buildPanel();

    ui.toast = el('div', '', document.body);
    ui.toast.id = 'ag-toast';
    ui.toast.setAttribute('role', 'status');

    const pills = document.querySelector('.status-pills');
    if (pills) {
      ui.pill = el('button', 'pill ag-pill', pills);
      ui.pill.type = 'button';
      ui.pill.hidden = true;
      el('span', 'dot', ui.pill);
      ui.pillText = el('span', 'ag-pill-t', ui.pill);
    }
    /* The orbit switch stands with the transcript's button, in the footer. */
    const spacer = document.querySelector('.footer-spacer');
    if (spacer) {
      ui.orbitBtn = el('button', 'btn-transcript');
      ui.orbitBtn.type = 'button';
      ui.orbitBtn.id = 'btn-orbit';
      ui.orbitBtn.setAttribute('aria-haspopup', 'listbox');
      ui.orbitBtn.setAttribute('aria-expanded', 'false');
      spacer.insertBefore(ui.orbitBtn, spacer.firstChild);
    }

    document.addEventListener('click', onClick, true);
    document.addEventListener('dblclick', onDoubleClick);
    document.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('pointerdown', onPressStart, true);
    document.addEventListener('pointermove', onPressMove, true);
    document.addEventListener('pointerup', onPressEnd, true);
    document.addEventListener('pointercancel', onPressEnd, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('jarvis:ui-lang', () => { bayKey = ''; talk.shown = null; render(); });
    window.addEventListener('resize', () => { geo.labelW = 0; geo.labelH = 0; talk.body = 0; talk.h = 0; talk.shown = null; bayKey = ''; if (car) carMeasure(); kick(120); });
    window.addEventListener('jarvis:stage', stageSeen);
    stageSeen();
    const flipped = () => { geo.mode = ''; bayKey = ''; refresh(); };
    narrow.addEventListener('change', flipped);
    still.addEventListener('change', flipped);
    if (typeof ResizeObserver === 'function') {
      /* What the column is laid out round can change size by itself: a pack
         gets a window, the state line a longer word, the panel another row. */
      const sizes = new ResizeObserver(() => kick());
      [stage, ui.label, ui.strip, ui.panel, ui.footer].forEach((n) => { if (n) sizes.observe(n); });
    }
    new MutationObserver(rootSeen).observe(root, { attributes: true, attributeFilter: ['class', 'data-ready', 'data-voice', 'data-type'] });
    [ui.strip, ui.banner].forEach((n) => { if (n) new MutationObserver(() => kick()).observe(n, { attributes: true, attributeFilter: ['hidden'] }); });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { bayKey = ''; talk.shown = null; kick(); });
    ui.words.addEventListener('transitionend', (e) => { if (e.target === ui.words && e.propertyName === 'height') kick(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) kick(); });
    /* The seconds a session has waited. Only that text is written, and app.js
       leaves it out of what counts as activity on the tablet, as it does the
       clock in the header. */
    setInterval(tickClocks, 1000);
    /* Something may have moved without saying so; look now and then. */
    setInterval(() => { if (!document.hidden) kick(); }, 2000);

    talk.voice = root.dataset.voice || 'idle';
    boot.on = root.classList.contains('boot-pending');
    root.classList.toggle('ag-booting', boot.on);
    render();
    return true;
  }

  function stat(parent) {
    const wrap = el('span', '', parent);
    const n = el('b', '', wrap);
    wrap.appendChild(document.createTextNode(' '));
    const label = el('span', '', wrap);
    return { wrap, n, label };
  }

  function buildPanel() {
    const panel = ui.panel;
    panel.setAttribute('aria-label', 'Agents');
    const head = el('header', 'ag-ph', panel);
    const p = parts = { rows: [] };
    p.h2 = el('h2', '', head);
    const stats = el('div', 'ag-stats', head);
    p.all = stat(stats);
    p.you = stat(stats);
    p.wait = stat(stats);
    p.quiet = stat(stats);
    p.call = el('div', 'ag-call', head);
    p.callName = el('b', '', p.call);
    p.callText = el('span', '', p.call);
    const right = el('div', 'ag-ph-r', head);
    const keys = el('div', 'ag-keys', right);
    p.keys = [['1–9', 'select'], ['↵', 'open'], ['F2', 'rename'], ['G', 'next waiting']].map(([key, what]) => {
      const pair = el('span', 'ag-key', keys);
      setText(el('kbd', '', pair), key);
      return { label: el('span', '', pair), what };
    });
    p.fold = el('button', 'ag-fold', right);
    p.fold.type = 'button';
    p.foldText = el('span', '', p.fold);

    p.body = el('div', 'ag-body', panel);
    p.grid = el('div', 'ag-grid', p.body);
    const col = el('div', 'ag-col', p.grid);
    p.list = el('ul', 'ag-list', col);
    p.more = el('button', 'ag-more', col);
    p.more.type = 'button';
    p.more.hidden = true;
    p.list.addEventListener('scroll', () => { updateMore(); placeNaming(); }, { passive: true });
    p.more.addEventListener('click', () => p.list.scrollBy({ top: p.list.clientHeight, behavior: still.matches || TABLET ? 'auto' : 'smooth' }));

    p.det = el('div', 'ag-det', p.grid);
    const dhead = el('div', 'ag-d-head', p.det);
    p.h3 = el('h3', '', dhead);
    p.badge = el('span', 'ag-badge', dhead);
    p.ti = el('p', 'ag-d-ti', p.det);
    p.meta = el('p', 'ag-d-meta', p.det);
    p.cmd = el('p', 'ag-d-cmd', p.det);
    p.lap = el('p', 'ag-d-lap', p.det);
    el('span', 'ag-dia', p.lap);
    p.lapText = el('span', '', p.lap);
    buildGauge(p);
  }

  /* The context gauge: how full the session's context is, against the point
     where Claude Code compacts it by itself, with the whole window behind it.
     Made once, like the rest of the panel; only its text and classes change. */
  const TICKS = 40;
  function buildGauge(p) {
    const cx = p.cx = { box: el('div', 'ag-cx', p.det) };
    const lbl = el('div', 'ag-cx-lbl', cx.box);
    cx.label = el('span', '', lbl);
    cx.model = el('span', 'm', lbl);
    const fig = el('div', 'ag-cx-fig', cx.box);
    cx.n = el('b', '', fig);
    cx.unit = el('em', '', fig);
    const pct = el('span', 'pct', fig);
    cx.pct = el('span', '', pct);
    cx.of = el('small', '', pct);
    cx.bar = el('div', 'ag-cx-bar', cx.box);
    const ticks = el('div', 'ag-cx-ticks', cx.bar);
    setVar(ticks, '--n', String(TICKS));
    cx.ticks = Array.from({ length: TICKS }, () => el('i', '', ticks));
    cx.mark = el('span', 'ag-cx-mark', cx.bar);
    cx.markText = el('span', '', cx.mark);
    const foot = el('div', 'ag-cx-foot', cx.box);
    const left = el('span', 'left', foot);
    cx.left = el('b', '', left);
    cx.leftWhat = el('span', '', left);
    const win = el('span', '', foot);
    cx.winWhat = el('span', '', win);
    cx.win = el('b', '', win);
  }

  /* 84213 -> 84k, 1000000 -> 1M, 1500000 -> 1.5M. */
  function kTokens(n) {
    if (n < 1000) return String(n);
    if (n < 999500) return Math.round(n / 1000) + 'k';
    return String(Math.round(n / 100000) / 10).replace(/\.0$/, '') + 'M';
  }
  /* claude-opus-5-5[1m] -> Opus 5.5; anything else as it came. */
  function modelName(id) {
    const m = /claude-(opus|sonnet|haiku|fable)-(\d+)-(\d+)/.exec(id || '');
    return m ? m[1][0].toUpperCase() + m[1].slice(1) + ' ' + m[2] + '.' + m[3] : (id || '');
  }
  const count = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : null);

  function renderGauge(a) {
    const cx = parts.cx;
    const used = count(a.tokens);
    cx.box.hidden = used === null;
    if (used === null) return;
    const win = count(a.window) || null;
    const cap = count(a.compactAt) && (!win || a.compactAt <= win) ? count(a.compactAt) : null;
    /* Measured against the compact point when it is known: that is where the
       session's room ends. Until a model has compacted once, the window. */
    const end = cap || win;
    const pct = end ? Math.round((used / end) * 100) : null;
    setClass(cx.box, 'ag-cx' + (pct === null ? '' : pct >= 90 ? ' hot' : pct >= 70 ? ' warm' : ''));
    setText(cx.label, t('Context'));
    setText(cx.model, [modelName(a.model), win ? kTokens(win) : ''].filter(Boolean).join(' · '));
    setText(cx.n, kTokens(used));
    setText(cx.unit, t('tokens'));
    cx.pct.parentElement.hidden = pct === null;
    setText(cx.pct, pct === null ? '' : pct + '%');
    setText(cx.of, t(cap ? 'of compact' : 'of window'));
    cx.bar.hidden = !win;
    cx.bar.parentElement.querySelector('.ag-cx-foot').hidden = !end;
    if (win) {
      const on = Math.min(TICKS, Math.max(1, Math.round((used / win) * TICKS)));
      const past = cap ? Math.round((cap / win) * TICKS) : TICKS;
      cx.ticks.forEach((tick, i) => setClass(tick, i < on ? (i === on - 1 ? 'on head' : 'on') : i >= past ? 'past' : ''));
      cx.mark.hidden = !cap;
      if (cap) {
        setStyle(cx.mark, 'left', 'calc(' + ((past / TICKS) * 100).toFixed(2) + '% - 1px)');
        setText(cx.markText, t('auto-compact') + ' ' + kTokens(cap));
      }
    }
    if (end) {
      setText(cx.left, kTokens(Math.max(0, end - used)));
      setText(cx.leftWhat, ' ' + t(cap ? 'to compact' : 'free'));
      setText(cx.winWhat, win ? t('window') + ' ' : '');
      setText(cx.win, win ? kTokens(win) : '');
    }
  }

  /* ---------- a new reading ---------- */
  function apply(fromPack, data) {
    if (!data || !Array.isArray(data.agents)) return;
    const before = new Map(agents.map((a) => [a.id, a.state]));
    pack = String(fromPack || pack);
    packAgents = data.agents.filter((a) => a && typeof a.id === 'string');
    laps = Array.isArray(data.laps) ? data.laps : [];
    if (typeof data.now === 'number') clockOffset = Date.now() - data.now;
    took(before);
  }

  /* One of JARVIS' own jobs, from a row of the runner board, in the shape the
     radar gives its sessions. What its last screen was judged to mean decides
     where it stands: a question he passed on to the user is a session waiting
     for an answer, like any other; one whose runner stopped, or has stood
     still, is idle at the back. */
  function jobAgent(r) {
    const job = r && r.job;
    if (!job || typeof job.id !== 'number') return null;
    const note = r.note || null;
    const a = {
      id: 'jarvis-job-' + job.id,
      callsign: String(job.name || 'JOB ' + job.id).toUpperCase(),
      title: String(job.topic || ''),
      host: 'jarvis',
      repo: '#' + job.id,
      act: 'think',
      canFocus: false,
      state: 'busy',
    };
    if (r.busy === false || (note && note.state === 'stalled')) a.state = 'idle';
    else if (note && note.state === 'asking') {
      const at = Date.parse(note.at);
      a.state = 'wait';
      a.waitKind = 'question';
      a.waitSince = Number.isNaN(at) ? now() : at;
      if (note.text) a.tool = note.text;
    } else if (note && note.state === 'done') a.state = 'done';
    return a;
  }

  function applyJobs(board) {
    const before = new Map(agents.map((a) => [a.id, a.state]));
    jobAgents = board && Array.isArray(board.runners) ? board.runners.map(jobAgent).filter(Boolean) : [];
    took(before);
  }

  /* A new reading from either side: the pack's sessions or JARVIS' jobs. */
  function took(before) {
    agents = [...packAgents, ...jobAgents];
    if (!build()) return;
    if (agents.some((a) => a.state === 'wait' && before.has(a.id) && before.get(a.id) !== 'wait')) chime();
    /* Whether someone was already waiting when the first reading came: that
       is not a session that starts waiting, and a folded panel stays folded. */
    if (!seen) { seen = true; was = waiting().length > 0; }
    epoch++;
    render();
  }

  /* ---------- what a reading changes: the pill, the sessions, the bay, the panel ---------- */
  function render() {
    if (!ui) return;
    const list = shown();
    const w = waiting();
    const sel = selected();
    if (sel && selectedId === null) selectedId = sel.id;
    root.classList.toggle('ag-wait', w.length > 0);
    root.classList.toggle('ag-on', agents.length > 0);

    if (ui.pill) {
      ui.pill.classList.toggle('wait', w.length > 0);
      ui.pill.hidden = agents.length === 0;
      setText(ui.pillText, w.length > 0
        ? w.length + ' ' + t(w.length === 1 ? 'agent waiting' : 'agents waiting')
        : list.length + ' ' + t(list.length === 1 ? 'agent' : 'agents'));
    }

    for (const id of [...tokens.keys()]) {
      const a = byId(id);
      if (!a || a.quiet) { tokens.get(id).remove(); tokens.delete(id); }
    }
    for (const a of list) {
      let tok = tokens.get(a.id);
      if (!tok) {
        tok = el('button', 'ag-tok', ui.toks);
        tok.type = 'button';
        tok.dataset.ag = a.id;
        tok.tabIndex = -1;
        tok._orb = el('span', 'ag-orb', tok);
        tok._orb.setAttribute('aria-hidden', 'true');
        el('i', 'r', tok._orb);
        el('i', 'c', tok._orb);
        const txt = el('span', 'ag-txt', tok);
        tok._name = el('b', '', txt);
        tok._line = el('em', '', txt);
        tok._form = 'col';
        tokens.set(a.id, tok);
      }
      const isSel = !!sel && a.id === sel.id;
      /* Beside the state line the room decides who keeps a name (fitBay). */
      tok._dot = forYou(a) ? bayDots.has(a.id) : ringDot(a, isSel, tight);
      tok._base = 'ag-tok ' + a.state + (a.state === 'busy' && SPEED[actOf(a)] ? ' ' + SPEED[actOf(a)] : '') + (isSel ? ' sel' : '');
      dress(tok);
      setText(tok._name, a.callsign);
      if (forYou(a)) setText(tok._line, stateBrief(a));
      else if (a.state !== 'busy') setText(tok._line, stateLine(a));
      setAttr(tok, 'aria-label', a.callsign + ' · ' + stateLine(a));
    }

    renderBay(list);
    renderPanel(list, w, sel);
    refresh();
    announce();
  }

  /* On the orbit an idle session is a dot, and so is a busy one in a crowd:
     from eight sessions on, or as soon as the ring is too short for the
     captions of the ones on it (`tight`, which drawOrbit works out). The
     tablet's middle is narrow and its type large, so there the ring always
     holds dots. The names are in the panel either way, and the selected
     session keeps its own. */
  let tight = false;
  function ringDot(a, isSel, crowd) {
    return !isSel && (a.state === 'idle' || (a.state === 'busy' && (TABLET || crowd || shown().length >= DOTS_FROM)));
  }

  /* A session's classes: what it is, and the form its place gives it. */
  function dress(tok) {
    const form = tok._form === 'row' ? ' row' : tok._form === 'rev' ? ' row rev' : '';
    setClass(tok, tok._base + (tok._dot ? ' dot' : form) + (tok._in ? ' ag-in' : ''));
  }

  /* Who stands beside the state line: the first to the left of it, the next to
     the right, and outwards from there. Each has a twin here that is laid out
     and not shown; the session itself travels to where its twin stands. */
  let bayIds = '';
  let bayKey = '';
  const bayDots = new Set();
  function renderBay(list) {
    const L = [];
    const R = [];
    list.filter(forYou).forEach((a, i) => { if (i % 2 === 0) L.unshift(a); else R.push(a); });
    const twin = (a) => '<span class="ag-tok ' + a.state + (bayDots.has(a.id) ? ' dot' : '') + '" data-twin="' + esc(a.id) + '"><span class="ag-orb"></span>' +
      '<span class="ag-txt"><b>' + esc(a.callsign) + '</b><em>' + esc(stateBrief(a)) + '</em></span></span>';
    const group = (side) => (side.length ? '<span class="ag-you-cap">' + esc(t('For you')) + ' <b>' + side.length + '</b></span>' + side.map(twin).join('') : '');
    const html = [group(L), group(R)];
    const ids = html.join('|').replace(/ dot"/g, '"');
    if (ids !== bayIds) { bayIds = ids; bayKey = ''; }
    setHtml(ui.youL, html[0]);
    setHtml(ui.youR, html[1]);
  }

  function row(i) {
    const p = parts;
    if (!p.rows[i]) {
      const li = el('li', '');
      const button = el('button', 'ag-row', li);
      button.type = 'button';
      el('i', '', button);
      const key = el('span', 'k', button);
      const name = el('b', '', button);
      /* The title has the row; where a session works is on the right. */
      const mid = el('span', 'wr', button);
      const title = el('span', 'ti', mid);
      el('span', 'ag-dia', mid);
      p.rows[i] = { li, button, key, name, mid, title, state: el('span', 'st', button) };
    }
    return p.rows[i];
  }

  let rowsFit = ROWS;
  function renderPanel(list, w, sel) {
    const p = parts;
    const quiet = agents.length - list.length;
    const you = list.filter(forYou).length;
    ui.panel.hidden = agents.length === 0;
    const rows = inPanel();

    setText(p.h2, t('Agents'));
    const count = (s, n, label) => { setText(s.n, String(n)); setText(s.label, label); };
    /* Every row in the list is counted, the quiet ones too; the pill counts only the active ones. */
    count(p.all, agents.length, t(agents.length === 1 ? 'session' : 'sessions'));
    count(p.you, you, t('for you'));
    count(p.wait, w.length, t('waiting'));
    setClass(p.wait.wrap, w.length ? 'w' : '');
    count(p.quiet, quiet, t('quiet'));
    p.quiet.wrap.hidden = quiet === 0;
    /* Folded while a session waits: the one line says who, and for what. */
    if (w.length) {
      setText(p.callName, w[0].callsign);
      setText(p.callText, ' ' + stateBrief(w[0]) + (w[0].tool ? ' · ' + w[0].tool : '') + (w.length > 1 ? ' · +' + (w.length - 1) : ''));
    }
    p.keys.forEach((k) => setText(k.label, t(k.what)));

    rows.forEach((a, i) => {
      const r = row(i);
      if (r.li.parentElement !== p.list || p.list.children[i] !== r.li) p.list.insertBefore(r.li, p.list.children[i] || null);
      const editing = !!naming && naming.id === a.id;
      setClass(r.button, 'ag-row ' + a.state + (a.quiet ? ' quiet' : '') + (lapOf(a) ? ' lap' : '') + (sel && a.id === sel.id ? ' sel' : '') + (editing ? ' editing' : ''));
      r.button.dataset.ag = a.id;
      setText(r.key, i < 9 ? String(i + 1) : '');
      setText(r.name, a.callsign);
      setText(r.title, titleOf(a));
      r.title.hidden = titleOf(a) === '';
      /* A quiet session still says what it is doing, in its own colour; the
         row is only dimmed. */
      setClass(r.state, 'st' + (a.state === 'wait' && !editing ? ' ag-clock' : ''));
      setText(r.state, editing ? t('↵ save · esc') : stateShort(a));
    });
    for (let i = rows.length; i < p.rows.length; i++) p.rows[i].li.remove();
    sizeList();
    placeNaming();

    p.det.hidden = !sel;
    if (!sel) return;
    const lap = lapOf(sel);
    const other = lap ? byId(lap.a === sel.id ? lap.b : lap.a) : null;
    setText(p.h3, sel.callsign);
    setClass(p.badge, 'ag-badge ' + sel.state);
    setText(p.badge, stateLine(sel));
    setText(p.ti, titleOf(sel));
    p.ti.hidden = titleOf(sel) === '';
    setText(p.meta, hostLine(sel) + ' · ' + where(sel));
    p.cmd.hidden = sel.state !== 'wait';
    setText(p.cmd, stateLine(sel) + (sel.tool ? ' · ' + sel.tool : ''));
    p.lap.hidden = !other;
    if (other) setText(p.lapText, t('Overlap') + ': ' + other.callsign + (lap.file ? ' · ' + lap.file : ''));
    renderGauge(sel);
  }

  /* The list scrolls; this many rows fit before it does. */
  function sizeList() {
    const p = parts;
    const first = p.list.firstElementChild;
    const step = first ? first.offsetHeight + 1 : 0;
    if (step > 1) setStyle(p.list, 'maxHeight', (rowsFit * step - 1) + 'px');
    updateMore();
  }

  /* "+ N more" counts the rows below the visible part of the list, and
     scrolls to them; nothing is counted that cannot be reached. */
  function updateMore() {
    if (!parts) return;
    const { list, more } = parts;
    const bottom = list.scrollTop + list.clientHeight + 1;
    let below = 0;
    for (const li of list.children) if (li.offsetTop + li.offsetHeight > bottom) below++;
    more.hidden = below === 0 || list.clientHeight === 0;
    if (below > 0) setText(more, '+ ' + below + ' ' + t('more'));
  }

  function tickClocks() {
    if (!parts || !waiting().length) return;
    inPanel().forEach((a, i) => {
      if (a.state === 'wait' && parts.rows[i] && !(naming && naming.id === a.id)) setText(parts.rows[i].state, stateShort(a));
    });
  }

  /* ---------- the panel folding, and what the words of a turn do to it ---------- */
  /* 0 open, 1 folded, eased so that the swarm grows rather than jumps. */
  const fold = { k: 0, to: 0, first: true };
  let held = false; // a folded panel held open for a session that started waiting
  let was = false;

  /* The carousel. stage.js says when a panel is being read at the centre
     (`data-stage="car"` on the root, and a `jarvis:stage` event); where it
     does not say so, this is never true. The orb is in its corner then and
     nothing is drawn round it; the sessions are a chip beside it, which
     stage.js writes from summary(). The panel stays, as its one line above the
     pager, and still opens by itself for a session that starts waiting. */
  let car = false;
  let carOpen = false; // opened there by hand
  function stageSeen(e) {
    const view = e && e.detail ? e.detail.view : root.getAttribute('data-stage');
    const now = view === 'car';
    if (now === car) return;
    car = now;
    carOpen = false;
    if (car) carMeasure(); else { rowsFit = ROWS; if (parts) sizeList(); }
    geo.e = -1;
    refresh();
  }
  /* Read when the carousel arrives, when the window changes and when the panel
     opens there; never per frame. The line sits on top of the pager, and an
     open panel reaches no higher than the panel at the centre comes down. */
  function carMeasure() {
    if (!ui) return;
    const pager = document.getElementById('stage-pager');
    if (pager && ui.footer) {
      const lift = ui.footer.getBoundingClientRect().top - pager.getBoundingClientRect().top - 12;
      if (lift > 0) setVar(ui.centre, '--ag-car-lift', Math.round(lift) + 'px');
    }
    const first = parts.list.firstElementChild;
    const step = first ? first.offsetHeight + 1 : 0;
    const below = parseFloat(getComputedStyle(root).getPropertyValue('--deck-below')) || 0;
    if (step > 1) { rowsFit = clamp(Math.floor((below + 60) / step), ROWS_MIN, ROWS); sizeList(); }
  }

  function refresh() {
    if (!ui) return;
    const clock = performance.now();
    const waitingNow = waiting().length > 0;
    /* In the carousel the panel is its one line whatever this device remembers. */
    const folded = car || pref.fold === 'min';
    if (seen) {
      if (waitingNow && !was && folded) held = true;
      if (!waitingNow) held = false;
      was = waitingNow;
    }
    /* While there are words the panel is its one line; a waiting session still
       shows in it. A folded panel stays folded for them, and opens for a
       session that started waiting once they have gone. Below the wide desk
       the words stand where they always did, and fold nothing. */
    const say = !narrow.matches && wordsOn();
    const dock = agents.length === 0 ? 'none' : folded && (!(held || (car && carOpen)) || say) ? 'min' : 'open';
    if (car && dock === 'open' && root.dataset.agDock !== 'open') carMeasure();
    setAttr(root, 'data-ag-dock', dock);
    setAttr(root, 'data-ag-words', say ? 'on' : 'off');
    if (talk.dock !== dock || talk.say !== say) {
      /* The room the panel's body has is measured once it has come to rest. */
      talk.calm = clock + (live ? 600 : 0);
      talk.dock = dock;
      talk.say = say;
      kick(700);
    }
    fold.to = dock === 'open' ? 0 : 1;
    if (fold.first || !live || still.matches) { fold.k = fold.to; fold.first = false; }
    const shut = dock === 'min' || say;
    setText(parts.foldText, t(shut ? 'Expand' : 'Minimise'));
    setAttr(parts.fold, 'aria-expanded', String(!shut));
    setAttr(parts.fold, 'title', t(shut ? 'Expand' : 'Minimise') + ' (F)');
    if (ui.orbitBtn) {
      setText(ui.orbitBtn, t(LOOK_LABEL[pref.orbit] || LOOK_LABEL.ring));
      setAttr(ui.orbitBtn, 'title', t('Look') + ' (O)');
    }
    sayStep(false);
    kick();
  }

  function foldPanel() {
    if (agents.length === 0) return;
    /* In the carousel it opens and folds for now, and nothing is remembered. */
    if (car) {
      if (root.dataset.agWords === 'on') return;
      if (root.dataset.agDock === 'open') { held = false; carOpen = false; } else carOpen = true;
      refresh();
      return;
    }
    /* Folded for the words: asking for the panel brings it back at once, and
       the words of this turn go. */
    if (root.dataset.agWords === 'on') { talk.shut = true; endHold(); pref.fold = 'open'; }
    else if (root.dataset.agDock === 'min') pref.fold = 'open';
    else { pref.fold = 'min'; held = false; }
    remember('jarvis.agents.fold', pref.fold);
    refresh();
  }

  let spray = null; // the swarm arriving once more on its own, when the orbit changes
  /* The swarm's orbit to go back to when the figure is put away: the one this
     screen remembers, even when the visit opened on the figure. */
  let swarmLook = stored === 'projector' ? 'projector' : 'ring';
  /* The figure's minute: started each time it is asked for, so asking again
     while it stands gives it a whole minute more. */
  let figureTimer = 0;
  function figureClock() {
    clearTimeout(figureTimer);
    figureTimer = pref.orbit === 'figure' ? setTimeout(() => setLook('swarm'), FIGURE_FOR) : 0;
  }
  figureClock();

  /* The button opens the desk's one menu with the looks in it, rather than
     stepping through them a press at a time. */
  function lookMenu() {
    if (!ui || !ui.orbitBtn || !window.JarvisMenu) return;
    if (JarvisMenu.closedBy(ui.orbitBtn)) return;
    JarvisMenu.show({
      anchor: ui.orbitBtn,
      role: 'listbox',
      title: t('Look'),
      meta: t('how JARVIS appears'),
      items: LOOKS.map((look, i) => ({
        label: t(LOOK_ITEM[look].label),
        sub: LOOK_ITEM[look].sub ? t(LOOK_ITEM[look].sub) : '',
        key: String(i + 1),
        checked: look === pref.orbit,
        run: () => setLook(look),
      })),
    });
  }
  /* 'swarm' is whichever orbit the swarm last had. A look this screen does not
     offer -- the figure on the wall tablet -- is left alone. */
  function setLook(look) {
    const next = look === 'swarm' ? swarmLook : look;
    if (LOOKS.indexOf(next) < 0) return;
    if (next === pref.orbit) { figureClock(); return; }
    pref.orbit = next;
    if (next !== 'figure') {
      swarmLook = next;
      remember('jarvis.agents.orbit', next);
    }
    figureClock();
    root.dataset.agOrbit = next;
    if (window.JarvisV2 && typeof window.JarvisV2.setOrb === 'function') window.JarvisV2.setOrb(next === 'figure' ? 'figure' : 'swarm');
    epoch++;
    refresh();
    /* Into the ring or the projector the swarm lets go and arrives again the
       new way; the figure assembles out of its own haze. */
    if (next !== 'figure' && live && !still.matches && !boot.on && !narrow.matches && window.JarvisV2 && window.JarvisV2.orbBoot) {
      spray = { t0: performance.now(), dur: 1500 };
    }
  }

  /* ---------- the words of a turn ----------

     What was asked and what is being said stand under the state line, and
     while they do the agents panel shows only its one line. With the panel
     open they take exactly the room its body had, so nothing else moves;
     folded, or with no panel at all, that room is kept free. The answer is
     shown as far as the voice has got and stays six seconds after it. */
  const MARKER = /⟦[^⟦⟧]{0,40}⟧/g;
  const clean = (text) => String(text || '').replace(MARKER, '').trim();
  /* `over`: the turn these words belong to has ended, so the next thing heard
     starts a clean line. `until`: when they begin to leave. `shut`: sent away
     for the rest of this turn, by hand or (`gone`) because the answer was cut
     short. `body` is the room the panel's body has, and `h` the room the
     words were given when they came up. */
  const talk = { voice: 'idle', asked: '', partial: false, said: '', turn: null, over: true, until: 0, shut: false, gone: false, shown: null, body: 0, h: 0, calm: 0, dock: null, say: null, t1: 0, t2: 0 };

  function wordsOn() { return !talk.shut && (talk.voice !== 'idle' || talk.until > 0); }
  function begin() {
    if (!talk.over) return;
    talk.over = false; talk.asked = ''; talk.partial = false; talk.said = ''; talk.turn = null; talk.shut = false; talk.gone = false;
    endHold();
  }
  function endHold() {
    clearTimeout(talk.t1);
    clearTimeout(talk.t2);
    talk.until = 0;
    root.classList.remove('ag-say-out');
  }
  /* Timers rather than frames: a page that is not animating still lets go. */
  function hold(ms) {
    endHold();
    if (talk.shut) return;
    talk.until = performance.now() + ms;
    talk.t1 = setTimeout(() => {
      root.classList.add('ag-say-out');
      talk.t2 = setTimeout(() => { endHold(); if (talk.gone) talk.shut = true; refresh(); }, live && !still.matches ? FADE_MS : 0);
    }, ms);
  }
  /* Silence starts the count; a voice stops it. */
  function settle() {
    if (talk.gone) return;
    if (talk.voice !== 'idle') { endHold(); return; }
    if (talk.said) hold(HOLD_MS); else if (talk.asked) hold(HEARD_MS); else endHold();
  }
  function voiceSeen() {
    const v = root.dataset.voice || 'idle';
    if (v === talk.voice) return;
    if (talk.voice === 'idle') begin();
    talk.voice = v;
    settle();
    refresh();
  }
  function heard(text, final, turn) {
    begin();
    talk.asked = clean(text);
    talk.partial = !final;
    if (turn !== undefined) { talk.turn = turn; talk.said = ''; }
    settle();
    refresh();
  }
  function spoken(text, turn) {
    if (turn !== talk.turn || talk.turn === null) return;
    const said = clean(text);
    if (!said) return;
    talk.said = said;
    settle();
    refresh();
  }
  /* Said without being asked: a notice, or the greeting on arrival. */
  function announced(text) {
    const said = clean(text);
    if (!said) return;
    talk.over = true;
    begin();
    talk.said = said;
    talk.over = true;
    settle();
    refresh();
  }
  function turnDone() {
    talk.over = true;
    settle();
    refresh();
  }
  /* An answer cut short has no `done` behind it; its words go at once. */
  function wordsRelease() {
    talk.over = true;
    talk.turn = null;
    /* They are on their way out, and the voice falling silent a moment later
       does not start their six seconds after all. */
    if (talk.until > 0 || talk.voice !== 'idle') { hold(0); talk.gone = true; refresh(); }
  }

  /* As much of the answer as fits, ending where the voice is: whole sentences
     go first, then words. */
  function fit(node, text) {
    node.textContent = text;
    if (!node.clientHeight) return;
    let s = text;
    let guard = 0;
    while (node.scrollHeight > node.clientHeight + 1 && guard++ < 80) {
      const cut = s.replace(/^…/, '');
      const stop = cut.search(/[.!?]\s+\S/);
      const space = cut.indexOf(' ');
      if (stop >= 0 && stop < cut.length / 2) s = cut.slice(stop + 1).trim();
      else if (space >= 0) s = '…' + cut.slice(space + 1);
      else break;
      node.textContent = s;
    }
  }
  function sayStep(force) {
    if (!ui) return;
    const asked = talk.asked + (talk.partial && talk.asked ? '…' : '');
    const key = asked + '|' + talk.said;
    if (!force && key === talk.shown) return;
    talk.shown = key;
    setText(ui.whoMe, t('You'));
    setText(ui.asked, asked);
    ui.whoMe.classList.toggle('off', !asked);
    ui.who.classList.toggle('off', !talk.said);
    /* An empty answer still holds its first line, so the question does not
       shift when the answer starts. */
    fit(ui.said, talk.said || '​');
  }

  /* ---------- start-up ----------

     The desk's own order: the swarm arrives, then the header, the six panels
     one after another, the state line and the footer. What is new stands in
     it where it belongs: the ring is drawn while the panels come in, the
     sessions take their places on it, then the bay, the agents panel and last
     the link between two of them. On the projector the platform lights first:
     there is nothing to project from before it does. app.js runs the sequence;
     this only watches it. `c0` is when the swarm had landed. */
  const boot = { on: false, c0: 0 };
  function rootSeen() {
    voiceSeen();
    const pending = root.classList.contains('boot-pending');
    /* The panels may have settled since they were measured. */
    geo.clearKey = '';
    if (pending && (!boot.on || boot.c0)) {
      boot.on = true; boot.c0 = 0; spray = null;
      root.classList.add('ag-booting');
      tokens.forEach((tok) => { tok._in = false; });
      bootMark(performance.now());
    } else if (!pending && boot.on && !boot.c0) {
      /* Skipped, or asked to keep still: everything is simply there. */
      if (root.classList.contains('boot-skip') || still.matches) bootEnd();
      else { boot.c0 = performance.now(); kick(2400); }
    }
    kick();
  }
  function bootEnd() {
    boot.on = false; boot.c0 = 0;
    root.classList.remove('ag-booting');
    [ui.back, ui.front, ui.youL, ui.youR, ui.words, ui.panel, ui.trace, ui.chip].forEach((n) => n.classList.remove('ag-in'));
    tokens.forEach((tok) => { tok._in = false; dress(tok); });
  }
  function bootMark(clock) {
    if (!boot.on || !ui) return;
    const ms = boot.c0 ? clock - boot.c0 : -1;
    const holo = pref.orbit === 'projector';
    const mark = (nodes, on) => nodes.forEach((n) => n.classList.toggle('ag-in', on));
    mark([ui.back, ui.front], holo || ms >= 250);
    let i = 0;
    for (const a of shown()) {
      const tok = tokens.get(a.id);
      if (!tok) continue;
      const on = forYou(a) ? ms >= 1610 : ms >= 620 + i++ * 70;
      if (tok._in !== on) { tok._in = on; dress(tok); }
    }
    /* A session's post on the platform arrives with the session. */
    ui.front.querySelectorAll('.post').forEach((n) => {
      const tok = tokens.get(n.getAttribute('data-for'));
      n.classList.toggle('ag-in', !!tok && !!tok._in);
    });
    mark([ui.youL, ui.youR], ms >= 1610);
    mark([ui.words, ui.panel], ms >= 1700);
    mark([ui.trace, ui.chip], ms >= 1900);
    if (boot.c0 && ms >= 2300) bootEnd();
  }

  /* ---------- geometry ---------- */
  const geo = { mode: '', W: 0, H: 0, rem: 0, labelW: 0, labelH: 0, clearKey: '', px: 0, hpx: 0, e: -1, dockX: 0, dockY: 0, desk: null };
  let kickUntil = 0;
  let dirty = true;
  let repaint = 0;
  let epoch = 0;      // rises when the sessions' places may have changed for a reason of their own
  let placed = -1;    // the epoch the sessions were last placed for
  let G = null;       // the orbit as last drawn, and where each session stands on it
  let O = null;       // the corner every layer here is measured from

  /* Ask for the column to be laid out again, on the next frame and for `ms`
     after it while something is still easing into place. */
  function kick(ms) {
    dirty = true;
    if (ms) kickUntil = Math.max(kickUntil, performance.now() + ms);
    /* A page that is not animating paints only when asked to. */
    if (!live && !repaint && window.JarvisV2 && typeof window.JarvisV2.paintFrame === 'function') {
      repaint = setTimeout(() => { repaint = 0; window.JarvisV2.paintFrame(window.JarvisV2.freezeT); }, 0);
    }
  }

  const rc = (node) => {
    const b = node.getBoundingClientRect();
    return { l: b.left - O.left, t: b.top - O.top, r: b.right - O.left, b: b.bottom - O.top };
  };
  const pt = (g, a, k) => { k = k || 1; return [g.cx + g.rx * k * Math.cos(a), g.cy + g.ry * k * Math.sin(a)]; };
  function arc(g, t0, t1, k) {
    const n = Math.max(6, Math.ceil(Math.abs(t1 - t0) / 0.05));
    let d = '';
    for (let i = 0; i <= n; i++) { const p = pt(g, t0 + (t1 - t0) * i / n, k); d += (i ? 'L' : 'M') + f1(p[0]) + ' ' + f1(p[1]); }
    return d;
  }
  const ell = (g, k, attrs) => '<ellipse cx="' + f1(g.cx) + '" cy="' + f1(g.cy) + '" rx="' + f1(g.rx * k) + '" ry="' + f1(g.ry * k) + '" fill="none" ' + attrs + '/>';

  /* The projector's platform is as wide as the swarm asks for, and never
     narrower than the sessions on it need to stand beside their names. */
  function platform(px, half, r) {
    return Math.min(half - 70 * r, Math.max(px * 0.8, 215 * r));
  }

  /* Where stage.js has the orb: at rest in the middle (e 0), in its corner
     while the carousel, a card or a camera feed has the floor (e 1), or on the
     way. Read from the style it writes, which costs no layout. */
  function stagePose() {
    const out = { tx: 0, ty: 0, s: 1, e: 0 };
    const m = ui.core ? /translate\(([-\d.]+)px,\s*([-\d.]+)px\)\s*scale\(([-\d.]+)\)/.exec(ui.core.style.transform || '') : null;
    if (!m || narrow.matches) return out;
    out.tx = Number(m[1]); out.ty = Number(m[2]); out.s = Number(m[3]) || 1;
    const far = 92 - geo.W / 2;
    out.e = geo.W && far ? clamp(out.tx / far, 0, 1) : 0;
    return out;
  }

  /* app.js sizes the canvas's store when the window changes; here it changes
     with the column, so it is sized here by the same rule. */
  function backing(cw, ch) {
    const d = Math.min(window.devicePixelRatio || 1, TABLET ? 1 : 2);
    const tw = Math.round(cw * d);
    const th = Math.round(ch * d);
    if (ui.canvas.width !== tw || ui.canvas.height !== th) { ui.canvas.width = tw; ui.canvas.height = th; }
  }

  /* Every frame app.js paints, before it draws the swarm. Cheap unless
     something asked for a layout. */
  let lastClock = 0;
  function frame(time, animate) {
    if (!ui && !build()) return;
    live = animate !== false;
    const clock = performance.now();
    const dt = Math.min(0.1, Math.max(0, (clock - (lastClock || clock)) / 1000));
    lastClock = clock;
    const mode = narrow.matches ? 'narrow' : 'wide';
    if (mode !== geo.mode) { geo.mode = mode; geo.e = -1; geo.clearKey = ''; dirty = true; if (mode === 'narrow') leaveWide(); }

    if (mode === 'wide') {
      if (!geo.W) geo.W = ui.stage.clientWidth;
      const st = stagePose();
      if (st.e !== geo.e) {
        /* Leaving hides this layer at once; coming back shows it as the orb
           arrives, not while it is still on its way. */
        let desk = geo.desk;
        if (car) desk = false;
        else if (st.e <= 0.02) desk = true;
        else if (st.e > geo.e + 1e-4) desk = false;
        else if (st.e < 0.3) desk = true;
        if (geo.desk !== desk) { geo.desk = desk; setAttr(root, 'data-ag-desk', desk ? '1' : '0'); }
        geo.e = st.e;
        dirty = true;
      }
      if (fold.k !== fold.to) {
        fold.k = live && !still.matches && Math.abs(fold.to - fold.k) > 0.002 ? fold.k + (fold.to - fold.k) * (1 - Math.exp(-dt * 15)) : fold.to;
        dirty = true;
      }
      if (spray) {
        const x = (clock - spray.t0) / spray.dur;
        if (boot.on) spray = null;
        else if (x >= 1) { spray = null; window.JarvisV2.orbBoot.core = 1; }
        else window.JarvisV2.orbBoot.core = 1 - Math.pow(1 - x, 1.3);
      }
      if (dirty || clock < kickUntil) { dirty = false; layoutWide(clock, st); }
    } else if (dirty || clock < kickUntil) { dirty = false; layoutNarrow(); }

    travel(clock);
    bootMark(clock);
  }

  /* ---------- the wide desk ---------- */
  function layoutWide(clock, st) {
    O = ui.toks.getBoundingClientRect();
    if (O.width < 300 || O.height < 200) return;
    geo.W = O.width; geo.H = O.height;
    const r = rem();
    /* Another type size is another measure. */
    if (r !== geo.rem) { geo.rem = r; geo.labelW = 0; geo.labelH = 0; talk.body = 0; talk.h = 0; talk.shown = null; bayKey = ''; }
    const mk = 1 - st.e;
    const atDesk = st.e < 0.001;

    /* The column runs down to the footer, and stays clear of the six panels. */
    const foot = ui.footer ? ui.footer.getBoundingClientRect().top : O.bottom;
    setVar(ui.centre, '--ag-under', Math.max(0, Math.round(foot - O.bottom)) + 'px');
    /* While the brain is away a banner hangs under the header, over the top
       of the stage; the column starts below it for as long as it is there. */
    let head = 24;
    if (ui.banner && !ui.banner.hidden) {
      const b = ui.banner.getBoundingClientRect();
      if (b.height) head = Math.max(head, Math.ceil(b.bottom - O.top) + 8);
    }
    setVar(ui.centre, '--ag-top', head + 'px');
    if (atDesk && !root.classList.contains('is-focusing')) {
      const key = Math.round(O.width) + 'x' + Math.round(O.height);
      if (key !== geo.clearKey) {
        let edge = 0;
        ui.stage.querySelectorAll('.col-left .panel').forEach((p) => { const b = p.getBoundingClientRect(); if (b.width) edge = Math.max(edge, b.right - O.left); });
        ui.stage.querySelectorAll('.col-right .panel').forEach((p) => { const b = p.getBoundingClientRect(); if (b.width) edge = Math.max(edge, O.right - b.left); });
        geo.clearKey = key;
        setVar(ui.centre, '--ag-clear', Math.max(0, Math.min(Math.ceil(edge) + 8, Math.round(O.width / 2 - 240))) + 'px');
      }
    }

    /* The state line's place in the bay is as large as the state line has
       been since the window last changed, so a longer word moves nothing. */
    if (atDesk && ui.label) {
      const lab = ui.label.getBoundingClientRect();
      geo.labelW = Math.max(geo.labelW, Math.ceil(lab.width));
      geo.labelH = Math.max(geo.labelH, Math.ceil(lab.height));
      if (geo.labelW) {
        setVar(ui.bay, '--ag-label-w', geo.labelW + 'px');
        setVar(ui.bay, '--ag-label-h', geo.labelH + 'px');
      }
    }
    /* Pack windows hang under the state line, in the dock; their row in the
       column is kept as large as they are. */
    const strip = ui.strip && !ui.strip.hidden ? ui.strip : null;
    const sh = strip ? strip.offsetHeight : 0;
    setVar(ui.bay, '--ag-packs-h', (sh ? sh + 18 : 0) + 'px');
    setVar(ui.bay, '--ag-packs-w', (sh ? strip.offsetWidth : 0) + 'px');

    /* The room the panel's body has, measured while it is open and at rest,
       for the words to take. Once they have it they keep it: what the panel
       would show meanwhile may grow, and the words do not move for that. */
    if (root.dataset.agWords !== 'on') {
      if (root.dataset.agDock === 'open' && clock >= talk.calm) talk.body = parts.body.getBoundingClientRect().height;
      talk.h = 0;
    } else if (!talk.h) talk.h = talk.body || parts.grid.scrollHeight;
    setVar(ui.centre, '--ag-body-h', Math.round(talk.h || talk.body || parts.grid.scrollHeight) + 'px');
    if (talk.shown === null) sayStep(true);
    if (atDesk) fitBay();

    const zr = ui.zone.getBoundingClientRect();
    if (zr.width < 120) return;
    const holo = pref.orbit === 'projector';
    /* With the agents panel folded the swarm has the room, and takes it. */
    const cap = (470 + 170 * fold.k) * r;
    const wide = zr.width * 0.62;
    /* The canvas is wider than what is drawn on it: the swarm reaches 0.36 of
       it from its centre, and that is what has to fit. Below the centre comes
       the front of the ring, or the projector's platform, and under that a
       lane for the captions and for the name of an overlap. */
    const H = zr.height;
    const half = zr.width / 2 - 30;
    const reach = 0.36;
    const lane = (holo ? 74 : 87) * r;
    const under = (p) => (holo ? 0.544 * p + 0.2 * platform(p, half, r) : 0.228 * p);
    let tall = (H + 6 - lane) / (reach + (holo ? 0.704 : 0.228));
    if (holo && platform(tall, half, r) !== tall * 0.8) tall = (H + 6 - lane - 0.2 * platform(tall, half, r)) / (reach + 0.544);
    const px = Math.round(Math.max(170, Math.min(tall, cap, wide)));
    const hpx = holo ? Math.round(px * 1.14) : px;
    const slack = Math.max(0, H + 6 - lane - reach * px - under(px));
    /* The swarm's centre, from the top of its zone: in the middle while there
       is room, higher where there is not. */
    const oy = holo ? reach * px - 6 + slack / 2 : Math.min(H / 2, H - under(px) - lane);
    /* On whole pixels: a canvas laid on half a pixel is a blurred swarm. */
    const left = Math.round(zr.left + zr.width / 2 - px / 2);
    const top = Math.round(zr.top + oy - px / 2);
    const m = { cx: left + px / 2 - O.left, cy: top + px / 2 - O.top, R: px * 0.4, half };

    /* The swarm is never smaller than 170 px. A window too short for even
       that gives rows of the list to it, and takes them back when there is
       room again. */
    if (!car && root.dataset.agDock === 'open' && root.dataset.agWords !== 'on' && clock >= talk.calm && fold.k === 0) {
      const first = parts.list.firstElementChild;
      const step = first ? first.offsetHeight + 1 : 0;
      const need = reach * 170 + under(170) + lane - 6;
      if (step > 1) {
        const next = clamp(rowsFit + Math.floor((H - need) / step), ROWS_MIN, ROWS);
        const short = parts.list.scrollHeight > parts.list.clientHeight + 1;
        if ((next < rowsFit) || (next > rowsFit && short)) { rowsFit = next; sizeList(); kick(); }
      }
    }

    /* The orb and its state line stay where stage.js keeps them in the page;
       they are carried to their place in the column by the translate and
       scale properties, which the browser applies outside stage.js's own
       transform. Away from the desk both are let go, by as much as stage.js
       has taken the orb away. */
    if (px !== geo.px || hpx !== geo.hpx) {
      geo.px = px; geo.hpx = hpx;
      setVar(ui.wrap, '--ag-orb', px + 'px');
      setVar(ui.wrap, '--ag-orb-h', hpx + 'px');
      backing(px, hpx);
    }
    if (ui.core) {
      const Z = st.s * 560 + (px - st.s * 560) * mk;
      const S = Z / (px * st.s);
      const Dx = m.cx - O.width / 2;
      const Dy = m.cy - O.height / 2;
      setStyle(ui.core, 'translate', f1(st.tx * (1 - S) + mk * (Dx - st.tx)) + 'px ' + f1(st.ty * (1 - S) + mk * (Dy - st.ty)) + 'px');
      setStyle(ui.core, 'scale', S.toFixed(5));
    }
    if (ui.dock && ui.label) {
      const lab = ui.label.getBoundingClientRect();
      const slot = ui.slot.getBoundingClientRect();
      const nx = lab.left - geo.dockX;
      const ny = lab.top - geo.dockY;
      geo.dockX = mk * (Math.round(slot.left + (slot.width - lab.width) / 2) - nx);
      geo.dockY = mk * (Math.round(slot.bottom - lab.height) - ny);
      setStyle(ui.dock, 'translate', f1(geo.dockX) + 'px ' + f1(geo.dockY) + 'px');
    }
    setVar(ui.scan, '--ag-sx', f1(m.cx - px / 2) + 'px');
    setVar(ui.scan, '--ag-sy', f1(m.cy - px / 2) + 'px');
    setVar(ui.scan, '--ag-ss', px + 'px');
    if (!atDesk) return;

    drawOrbit(m, null, holo, r);
    placeBay();
    const moving = placeAll(clock);
    /* A link is drawn between two sessions that stand still. */
    if (moving) { setHtml(ui.trace, ''); ui.chip.hidden = true; } else {
      const crossed = drawTrace(holo, r) || [];
      if (crossed.length) {
        const mute = {};
        crossed.forEach((k) => { mute[k] = true; });
        drawOrbit(m, mute, holo, r);
        placeAll(clock);
        drawTrace(holo, r);
      }
    }
    bootMark(clock);
  }

  /* Which of the sessions beside the state line keep their names: all of
     them while they fit, and from the outside in they become dots. */
  function fitBay() {
    const bw = ui.bay.clientWidth;
    const gap = parseFloat(getComputedStyle(ui.bay).columnGap) || 0;
    const room = Math.max(0, (bw - ui.slot.offsetWidth) / 2 - gap);
    const key = bayIds + '|' + Math.round(room);
    if (key === bayKey) return;
    bayKey = key;
    bayDots.clear();
    [ui.youL, ui.youR].forEach((group, side) => {
      const twins = Array.from(group.querySelectorAll('.ag-tok'));
      if (!twins.length) return;
      twins.forEach((n) => n.classList.remove('dot'));
      const g = parseFloat(getComputedStyle(group).columnGap) || 0;
      const inner = side === 0 ? twins.slice().reverse() : twins;
      const widths = inner.map((n) => n.offsetWidth);
      const total = (c) => widths.slice(0, c).reduce((n, w) => n + w, 0) + (inner.length - c) * 12 + (inner.length - 1) * g;
      let keep = inner.length;
      while (keep > 0 && total(keep) > room) keep--;
      inner.forEach((n, i) => { if (i >= keep) { n.classList.add('dot'); bayDots.add(n.getAttribute('data-twin')); } });
      /* The twins were changed by hand: what setHtml remembers is no longer what is there. */
      group._html = null;
    });
    tokens.forEach((tok, id) => {
      const a = byId(id);
      if (a && forYou(a)) { tok._dot = bayDots.has(id); dress(tok); }
    });
  }

  /* ---------- the orbit ---------- */
  function drawOrbit(m, mute, holo, r) {
    const all = shown();
    const list = all.filter((a) => !forYou(a));
    const busy = list.filter((a) => a.state === 'busy');
    const g = { cx: m.cx, cy: m.cy, rx: 0, ry: 0 };
    /* Beside the ring there stays a lane: for a caption at its tip, and for a
       lead that comes round it. The projector's platform lies under the swarm,
       far enough down for the light between them to be seen. */
    if (holo) { g.rx = platform(m.R / 0.4, m.half, r); g.ry = g.rx * 0.2; g.cy = m.cy + m.R * 1.36; }
    else { g.rx = Math.min(m.R * 1.9, m.half - 44 * r); g.ry = g.rx * 0.3; }
    G = { g, at: {}, holo };
    if (!holo && all.length === 0) {
      /* A ring with nobody on it is not drawn; the projector always is. */
      setHtml(ui.back, '');
      setHtml(ui.front, '');
      return;
    }

    /* Every session on the ring has a caption's width to itself. Each starts
       at the place its kind of work has; where two want the same place they
       move apart along the ring, the front and the back each on its own. */
    const at = {};
    const rt = r * TYPE;
    const need = (holo ? 144 : 108) * rt;
    const dotW = (holo ? 144 : 108) * r * 0.4;
    const reach = g.rx * (holo ? 0.93 : 0.965);
    /* The two halves meet at the tips of the ring. There a session at the back
       stands clear of the one in front of it: as far round the back as its own
       height asks for. */
    const tall = (holo ? 50 : 62) * r / g.ry;
    const lim = { '-1': reach, 1: reach };
    /* Standing a little closer is fine; closer than their captions are wide is
       not. Worked out from what each would take with its name, so that it does
       not change back the moment they are dots. */
    const sel = selected();
    const wish = [1, -1].map((half) => list.reduce((n, a) => {
      const t0 = a.state === 'idle' ? IDLE_AT : ANGLE[actOf(a)];
      if ((Math.sin(t0) > 0 ? 1 : -1) !== half) return n;
      return n + (ringDot(a, !!sel && a.id === sel.id, false) ? dotW : need);
    }, 0));
    const crowd = Math.max(wish[0], wish[1]) * 0.94 > reach * 2;
    if (crowd !== tight) {
      tight = crowd;
      list.forEach((a) => {
        const tok = tokens.get(a.id);
        if (tok) { tok._dot = ringDot(a, !!sel && a.id === sel.id, tight); dress(tok); }
      });
    }
    [1, -1].forEach((half) => {
      const items = list.map((a) => {
        const t0 = a.state === 'idle' ? IDLE_AT : ANGLE[actOf(a)];
        const dot = !!(tokens.get(a.id) && tokens.get(a.id)._dot);
        return { id: a.id, t0, x: g.rx * Math.cos(t0), w: dot ? dotW : need, dot };
      }).filter((it) => (Math.sin(it.t0) > 0 ? 1 : -1) === half);
      if (half < 0) items.forEach((it) => { const sd = it.x > 0 ? 1 : -1; it.x = sd * Math.min(Math.abs(it.x), lim[sd]); });
      /* The projector's beam stands on the middle of the platform. A session
         behind it stands beside the light, not in it: the one whose place is
         the middle takes the emptier side. */
      let keep = 0;
      if (half < 0 && holo) {
        const wl = g.rx * 0.15;
        const wt = m.R * 0.94;
        const up = Math.min(1, (g.ry + 34 * r) / (m.R * 1.48));
        keep = Math.min(wl + (wt - wl) * up + 16 * r, Math.min(lim[-1], lim[1]) * 0.6);
        const load = { '-1': 0, 1: 0 };
        items.forEach((it) => { if (Math.abs(it.x) >= 1) { it.sd = it.x > 0 ? 1 : -1; load[it.sd] += it.w; } });
        items.forEach((it) => { if (!it.sd) { it.sd = load[1] <= load[-1] ? 1 : -1; load[it.sd] += it.w; it.x = it.sd * keep; } });
        const side = (sd) => items.filter((it) => it.sd === sd).sort((p, q) => Math.abs(p.x) - Math.abs(q.x));
        const span = (mine) => { let n = 0; for (let i = 1; i < mine.length; i++) n += (mine[i].w + mine[i - 1].w) / 2; return n; };
        /* A side with more sessions than it holds, even standing close, hands
           the one nearest the beam across. */
        [-1, 1].forEach((sd) => {
          for (let n = 0; n < 3; n++) {
            const mine = side(sd);
            if (mine.length < 2 || span(mine) * 0.64 <= lim[sd] - keep) break;
            if (span([mine[0]].concat(side(-sd))) * 0.64 > lim[-sd] - keep) break;
            mine[0].sd = -sd; mine[0].x = -sd * keep;
          }
        });
        /* An idle session is a dot. Where the sessions at work on its side
           would push it out to the tip, among the ones in front, it waits
           behind the beam instead: a dot in the light is in nobody's way. */
        [-1, 1].forEach((sd) => {
          const mine = side(sd);
          const dots = mine.filter((it) => it.dot);
          if (!dots.length || dots.length === mine.length || keep + span(mine) <= g.rx * 0.8) return;
          dots.forEach((it, i) => { it.park = true; it.sd = 0; it.x = sd * keep * (0.45 - 0.3 * i); });
        });
        [-1, 1].forEach((sd) => {
          const mine = side(sd);
          const wide = span(mine);
          const room = lim[sd] - keep;
          if (wide > room) mine.forEach((it) => { it.w *= Math.max(0.64, room / wide); });
        });
      }
      /* More sessions than the half has room for: they stand closer rather
         than on top of each other. */
      const want = items.reduce((n, it) => n + it.w, 0);
      const room = half < 0 ? lim[-1] + lim[1] : reach * 2;
      if (want > room) items.forEach((it) => { it.w *= Math.max(0.64, room / want); });
      const free = items.filter((it) => !it.park).sort((p, q) => p.x - q.x);
      for (let pass = 0; pass < 80; pass++) {
        let moved = false;
        for (let i = 0; i < free.length - 1; i++) {
          const p = free[i];
          const q = free[i + 1];
          const lack = (p.w + q.w) / 2 - (q.x - p.x);
          if (lack > 0.5) { p.x -= lack / 2; q.x += lack / 2; moved = true; }
        }
        free.forEach((it) => {
          it.x = Math.max(half < 0 ? -lim[-1] : -reach, Math.min(half < 0 ? lim[1] : reach, it.x));
          if (keep && it.x * it.sd < keep) it.x = it.sd * keep;
        });
        if (!moved) break;
      }
      items.forEach((it) => { at[it.id] = half * Math.acos(clamp(it.x / g.rx, -1, 1)); });
      if (half > 0) {
        [-1, 1].forEach((sd) => {
          const lows = items.filter((it) => it.x * sd > 0).map((it) => Math.sin(at[it.id]));
          if (!lows.length) return;
          const sin = Math.max(-1, Math.min(-0.29, Math.min.apply(null, lows) - tall));
          lim[sd] = Math.min(reach, g.rx * Math.sqrt(1 - sin * sin));
        });
      }
    });

    const stop = (o, a) => '<stop offset="' + o + '" stop-color="' + HI + '" stop-opacity="' + a + '"/>';
    const defs = '<defs>' +
      '<linearGradient id="ag-gd" gradientUnits="userSpaceOnUse" x1="0" y1="' + f1(g.cy - g.ry * 1.2) + '" x2="0" y2="' + f1(g.cy + g.ry * 1.2) + '">' + stop(0, '.1') + stop('.45', '.24') + stop(1, '.92') + '</linearGradient>' +
      '<linearGradient id="ag-gc" gradientUnits="userSpaceOnUse" x1="0" y1="' + f1(g.cy) + '" x2="0" y2="' + f1(m.cy - m.R * 0.12) + '">' + stop(0, '.3') + stop('.35', '.09') + stop(1, '0') + '</linearGradient>' +
      '<linearGradient id="ag-ge" gradientUnits="userSpaceOnUse" x1="0" y1="' + f1(g.cy) + '" x2="0" y2="' + f1(m.cy - m.R * 0.12) + '">' + stop(0, '.75') + stop('.6', '.12') + stop(1, '0') + '</linearGradient>' +
      '<radialGradient id="ag-gl"><stop offset="0" stop-color="#fff" stop-opacity=".95"/>' + stop('.3', '.6') + stop(1, '0') + '</radialGradient>' +
      '<radialGradient id="ag-gp">' + stop(0, '.26') + stop('.6', '.05') + stop(1, '0') + '</radialGradient>' +
      '<clipPath id="ag-clb"><rect x="-3000" y="-3000" width="9000" height="' + f1(g.cy + 3000) + '"/></clipPath>' +
      '<clipPath id="ag-clf"><rect x="-3000" y="' + f1(g.cy) + '" width="9000" height="6000"/></clipPath></defs>';

    let body = '';
    let top = '';
    let under = '';
    const ticks = (count, k0, len, every) => {
      for (let i = 0; i < count; i++) {
        const a = i / count * TAU;
        const major = i % every === 0;
        const depth = (Math.sin(a) + 1) / 2;
        const p1 = pt(g, a, k0);
        const p2 = pt(g, a, k0 + (major ? len * 2 : len) / g.rx);
        body += '<line x1="' + f1(p1[0]) + '" y1="' + f1(p1[1]) + '" x2="' + f1(p2[0]) + '" y2="' + f1(p2[1]) + '" stroke="' + HI + '" stroke-opacity="' + ((0.1 + 0.55 * depth) * (major ? 1 : 0.65)).toFixed(2) + '" stroke-width="' + (major ? 1 : 0.75) + '"/>';
      }
    };
    const sector = (act, lo, hi, kText, gap, n, quiet) => {
      const label = t(ACT_LABEL[act]);
      const front = Math.sin((lo + hi) / 2) > 0;
      const left = Math.cos((lo + hi) / 2) < 0;
      body += '<path class="sec-arc" d="' + arc(g, lo - 0.2, hi + 0.2, 1) + '"/>';
      /* An overlap lead runs here: the name gives way and the sessions say it themselves. */
      if (quiet) return false;
      /* The name runs along the ring from the session towards the middle of
         its half, where the arc is long and nearly level, and never under it. */
      const s = front === left ? -1 : 1;
      /* Measured from the session nearest the middle, so the name clears all of them. */
      const a = s > 0 ? hi : lo;
      const speed = Math.hypot(g.rx * Math.sin(a), g.ry * Math.cos(a));
      const near = a + s * gap / speed;
      const far = near + s * 0.9;
      /* Only where it fits between the session and the middle of the ring; two names never meet. */
      const room = Math.abs((front ? 1 : -1) * Math.PI / 2 - near) * (speed + g.rx) / 2 - 14;
      if (room < (label.length + 2) * 8.2 * rt) return false;
      const d = left ? arc(g, near, far, kText) : arc(g, far, near, kText);
      top += '<path id="ag-sp-' + act + '" d="' + d + '" fill="none"/><text class="sec" data-act="' + act + '"><textPath href="#ag-sp-' + act + '" startOffset="' + (left ? '0' : '100%') + '" text-anchor="' + (left ? 'start' : 'end') + '">' +
        esc(label.toUpperCase()) + ' <tspan class="n">' + n + '</tspan></textPath></text>';
      return true;
    };

    if (!holo) {
      body += ell(g, 1, 'stroke="url(#ag-gd)" stroke-width="1.25"') + ell(g, 0.94, 'stroke="url(#ag-gd)" stroke-width=".75" opacity=".5"');
      ticks(72, 1.014, 4, 6);
      body += ell(g, 1, 'class="comet" pathLength="1000"');
    } else {
      const flat = g.ry / g.rx;
      /* The projector: a lens in the middle of the platform, and the light it throws up into the swarm. */
      const wl = g.rx * 0.15;
      const wt = m.R * 0.94;
      const y0 = g.cy;
      const y1 = m.cy - m.R * 0.12;
      under += '<path class="cone" d="M' + f1(g.cx - wl) + ' ' + f1(y0) + 'L' + f1(g.cx - wt) + ' ' + f1(y1) + 'L' + f1(g.cx + wt) + ' ' + f1(y1) + 'L' + f1(g.cx + wl) + ' ' + f1(y0) + 'Z" fill="url(#ag-gc)"/>';
      [-1, 1].forEach((sd) => {
        under += '<line class="cone-edge" x1="' + f1(g.cx + sd * wl) + '" y1="' + f1(y0) + '" x2="' + f1(g.cx + sd * wt) + '" y2="' + f1(y1) + '" stroke="url(#ag-ge)"/>';
      });
      for (let i = 0; i < 7; i++) {
        const u = (i + 0.5) / 7 * 2 - 1;
        under += '<line class="ray" style="animation-delay:-' + (i * 0.53).toFixed(2) + 's" x1="' + f1(g.cx + u * wl * 0.8) + '" y1="' + f1(y0) + '" x2="' + f1(g.cx + u * wt * 0.92) + '" y2="' + f1(y1) + '" stroke="url(#ag-ge)"/>';
      }
      if (live && !still.matches && !TABLET) {
        /* A plane of light that climbs the cone, the way a scan does. Where
           the page keeps still, or has a paint budget, it is left out. */
        const an = (attr, a, b) => '<animate attributeName="' + attr + '" from="' + f1(a) + '" to="' + f1(b) + '" dur="5.2s" repeatCount="indefinite"/>';
        under += '<ellipse class="scan" cx="' + f1(g.cx) + '" fill="none" stroke="' + HI + '" stroke-width="1" opacity="0">' + an('cy', y0, y1) + an('rx', wl, wt) + an('ry', wl * flat, wt * flat) +
          '<animate attributeName="opacity" values="0;.55;.3;0" keyTimes="0;.1;.7;1" dur="5.2s" repeatCount="indefinite"/></ellipse>';
      }
      body += '<ellipse cx="' + f1(g.cx) + '" cy="' + f1(g.cy) + '" rx="' + f1(g.rx * 0.95) + '" ry="' + f1(g.ry * 0.95) + '" fill="url(#ag-gp)"/>';
      body += ell(g, 1, 'stroke="url(#ag-gd)" stroke-width="1.25"') + ell(g, 0.93, 'stroke="url(#ag-gd)" stroke-width=".75" opacity=".6"') +
        ell(g, 0.62, 'stroke="url(#ag-gd)" stroke-width="1" stroke-dasharray="1 6" opacity=".8"') + ell(g, 0.24, 'stroke="url(#ag-gd)" stroke-width="1" opacity=".8"');
      /* The platform is a plate, not a line on the floor: its front edge has a thickness. */
      body += '<path class="slab" d="' + arc(g, 0, Math.PI, 1) + '" transform="translate(0 5)"/>';
      ticks(60, 0.93, g.rx * 0.07 / 2, 5);
      body += '<ellipse cx="' + f1(g.cx) + '" cy="' + f1(g.cy) + '" rx="' + f1(wl * 2.6) + '" ry="' + f1(wl * 2.6 * flat * 1.5) + '" fill="url(#ag-gl)" opacity=".7"/>' +
        '<ellipse class="lens" cx="' + f1(g.cx) + '" cy="' + f1(g.cy) + '" rx="' + f1(wl) + '" ry="' + f1(wl * flat) + '" fill="url(#ag-gl)"/>';
      body += ell(g, 1, 'class="comet" pathLength="1000"');
    }
    const named = {};
    ACTS.forEach((act) => {
      const ts = busy.filter((a) => actOf(a) === act).map((a) => at[a.id]);
      if (ts.length) named[act] = sector(act, Math.min.apply(null, ts), Math.max.apply(null, ts), holo ? 0.8 : 1 + 17 * rt / g.ry, (holo ? 30 : 62) * rt, ts.length, mute && mute[act]);
    });

    /* Sessions, by where they are on the ring. */
    list.forEach((a) => {
      const tok = tokens.get(a.id);
      if (!tok) return;
      /* Where the ring carries the sector's name the session only says its tool. */
      if (a.state === 'busy') setText(tok._line, named[actOf(a)] || holo ? a.tool || t(ACT_LABEL[actOf(a)]) : stateLine(a) + (a.tool ? ' · ' + a.tool : ''));
      const ang = at[a.id];
      G.at[a.id] = { t: ang, k: 1 };
      const p = pt(g, ang, 1);
      const depth = (Math.sin(ang) + 1) / 2;
      const goal = { x: p[0], y: p[1], form: 'col', sc: 1, op: 0.5 + 0.5 * depth, z: Math.round(depth * 100) };
      if (tok._dot) goal.form = 'dot';
      else if (holo) {
        /* On the platform a session stands on a post, beside its name. */
        goal.form = Math.cos(ang) < 0 ? 'rev' : 'row';
        goal.y = p[1] - 30;
        top += '<g class="post" data-for="' + esc(a.id) + '"><line x1="' + f1(p[0]) + '" y1="' + f1(p[1] - 16) + '" x2="' + f1(p[0]) + '" y2="' + f1(p[1]) + '" stroke="' + HI + '" stroke-opacity=".7" stroke-width="1"/>' +
          '<ellipse cx="' + f1(p[0]) + '" cy="' + f1(p[1]) + '" rx="5" ry="1.6" fill="' + HI + '"/></g>';
      } else goal.sc = 0.8 + 0.2 * depth;
      tok._goal = goal;
    });

    setHtml(ui.back, defs + under + '<g clip-path="url(#ag-clb)">' + body + '</g>');
    setHtml(ui.front, '<g clip-path="url(#ag-clf)">' + body + '</g>' + top);
  }

  /* Where the sessions beside the state line go: onto their twins. */
  function placeBay() {
    [ui.youL, ui.youR].forEach((group) => {
      group.querySelectorAll('.ag-tok').forEach((twin) => {
        const tok = tokens.get(twin.getAttribute('data-twin'));
        if (!tok) return;
        const o = rc(twin.firstElementChild);
        tok._goal = { x: (o.l + o.r) / 2, y: (o.t + o.b) / 2, form: tok._dot ? 'dot' : 'col', sc: 1, op: 1, z: 200 };
      });
    });
  }

  /* ---------- sessions travelling to their place ---------- */
  /* A session is held by the middle of its small orb; what stands round that
     depends on the form its place gives it. */
  const FORM = { col: ' translate(-50%,-13px)', row: ' translate(-13px,-13px)', rev: ' translate(calc(-100% + 13px),-13px)', dot: ' translate(-50%,-50%)' };
  function put(tok, x, y, sc, op) {
    tok._at = { x, y, sc, op };
    setStyle(tok, 'transform', 'translate(' + f1(x) + 'px,' + f1(y) + 'px)' + FORM[tok._form] + (sc !== 1 ? ' scale(' + sc.toFixed(3) + ')' : ''));
    setStyle(tok, 'opacity', op.toFixed(2));
  }
  /* Gives every session its place. One that had another place a moment ago,
     because of what it does and not because the window changed, travels
     there; returns whether any still is. */
  function placeAll(clock) {
    const fresh = placed !== epoch;
    placed = epoch;
    let moving = false;
    tokens.forEach((tok) => {
      const goal = tok._goal;
      if (!goal) return;
      const far = tok._at && Math.hypot(tok._at.x - goal.x, tok._at.y - goal.y) > 4;
      if (fresh && far && live && !still.matches && !boot.on) tok._trip = { from: tok._at, t0: clock, dur: TABLET ? 480 : 720 };
      if (tok._form !== goal.form) { tok._form = goal.form; dress(tok); }
      setStyle(tok, 'zIndex', String(goal.z));
      if (tok._trip) moving = true; else put(tok, goal.x, goal.y, goal.sc, goal.op);
    });
    return moving;
  }
  function travel(clock) {
    let landed = false;
    tokens.forEach((tok) => {
      const trip = tok._trip;
      const goal = tok._goal;
      if (!trip || !goal) return;
      const x = clamp((clock - trip.t0) / trip.dur, 0, 1);
      const k = x * x * (3 - 2 * x);
      const mix = (a, b) => a + (b - a) * k;
      put(tok, mix(trip.from.x, goal.x), mix(trip.from.y, goal.y), mix(trip.from.sc, goal.sc), mix(trip.from.op, goal.op));
      if (x >= 1) { tok._trip = null; landed = true; }
    });
    if (landed) kick();
  }

  /* ---------- the overlap link ----------

     The name of an overlap hangs under the sessions it joins: in the gutter as
     soon as one of them stands in the bay, on a rail under the ring while both
     are at work. Each session then has a lead to that name. A session in front
     lets its lead straight down. One at the back hands it round the side of the
     ring first, the way its own token travels, and never across the orb. */
  function route(pts, r, cont) {
    const f = (p) => f1(p[0]) + ' ' + f1(p[1]);
    let d = (cont ? 'L' : 'M') + f(pts[0]);
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i];
      const q = pts[i - 1];
      const n = pts[i + 1];
      if (!n) { d += 'L' + f(p); break; }
      const d1 = Math.hypot(p[0] - q[0], p[1] - q[1]);
      const d2 = Math.hypot(n[0] - p[0], n[1] - p[1]);
      const rr = Math.min(r, d1 / 2, d2 / 2);
      if (rr < 0.5) { d += 'L' + f(p); continue; }
      d += 'L' + f([p[0] - (p[0] - q[0]) / d1 * rr, p[1] - (p[1] - q[1]) / d1 * rr]) +
        'Q' + f(p) + ' ' + f([p[0] + (n[0] - p[0]) / d2 * rr, p[1] + (n[1] - p[1]) / d2 * rr]);
    }
    return d;
  }

  function drawTrace(holo, r) {
    const svg = ui.trace;
    const chip = ui.chip;
    const off = () => { setHtml(svg, ''); chip.hidden = true; };
    /* One link is drawn: the first overlap whose two sessions are both shown.
       Any other is marked in the panel's rows. */
    const lap = laps.find((l) => tokens.has(l.a) && tokens.has(l.b) && l.a !== l.b);
    if (!lap || !G) return off();
    const one = byId(lap.a);
    const two = byId(lap.b);
    const g = G.g;

    const ends = [one, two].map((a) => {
      const node = tokens.get(a.id);
      const o = rc(node._orb);
      const row = node._form === 'row' || node._form === 'rev';
      const e = { id: a.id, bay: forYou(a), busy: a.state === 'busy', row, x: (o.l + o.r) / 2, foot: rc(node).b + (row ? 22 : 6), back: false };
      const on = G.at[a.id];
      if (!e.bay && on) { e.k = on.k; e.p = pt(g, on.t, on.k); e.back = Math.sin(on.t) <= 0; if (e.back) e.x = e.p[0]; }
      return e;
    });

    /* What a link may not run through: every caption on the ring, the bay and what stands in it. */
    const texts = [];
    const orbs = [];
    const ringToks = [];
    tokens.forEach((node, id) => {
      const a = byId(id);
      if (!a || forYou(a)) return;
      ringToks.push(node);
      [node._name, node._line].forEach((n) => { const q = rc(n); if (q.r - q.l > 1) { q.id = id; texts.push(q); } });
      const q = rc(node._orb);
      q.id = id;
      orbs.push(q);
    });
    const bay = [];
    [ui.youL, ui.youR].forEach((y) => {
      const q = rc(y);
      if (q.r - q.l < 1) return;
      const c = y.querySelector('.ag-you-cap');
      /* A caption that is not shown (the wall tablet's) has no box to keep clear. */
      const cq = c && c.getClientRects().length ? rc(c) : q;
      bay.push({ l: Math.min(q.l, cq.l) - 6, t: Math.min(q.t, cq.t), r: Math.max(q.r, cq.r) + 6, b: q.b + 8 });
    });
    const cs = rc(ui.label);
    bay.push({ l: cs.l - 6, t: cs.t, r: cs.r + 6, b: cs.b + 8 });
    if (ui.strip && !ui.strip.hidden && ui.strip.offsetHeight) { const q = rc(ui.strip); bay.push({ l: q.l - 6, t: q.t, r: q.r + 6, b: q.b + 8 }); }

    setText(ui.chipName, t('Overlap'));
    setText(ui.chipFile, lap.file || '');
    chip.hidden = false;
    const cw = chip.offsetWidth;
    const ch = chip.offsetHeight;
    const col = rc(ui.centre);
    const gut = rc(ui.gutter);
    const gy = Math.round((gut.t + gut.b) / 2) + 0.5;
    /* The rail: under every caption on the front of the ring, and clear of the bay. */
    let low = g.cy + g.ry + 24 * r;
    ringToks.forEach((node) => {
      const on = G.at[node.dataset.ag];
      if (on && Math.sin(on.t) > 0) low = Math.max(low, rc(node).b + (node._form === 'row' || node._form === 'rev' ? 22 : 0));
    });
    const roof = Math.min.apply(null, bay.map((q) => q.t));
    const rail = Math.round(Math.min(low + 40, Math.max(low + 25, roof - ch / 2 - 10))) + 0.5;

    const inBay = ends.filter((e) => e.bay);
    const onRing = ends.filter((e) => !e.bay);
    const fronts = onRing.filter((e) => !e.back);
    const backs = onRing.filter((e) => e.back);
    const own = (e) => { const dx = e.x - g.cx; return Math.abs(dx) > g.rx * 0.3 ? (dx > 0 ? 1 : -1) : 0; };
    const fit = (x) => Math.max(col.l + 8, Math.min(col.r - 8, Math.round(x) + 0.5));

    /* Where the name hangs. */
    const level = inBay.length ? gy : rail;
    let at = null;
    if (inBay.length === 2) at = (inBay[0].x + inBay[1].x) / 2;
    else if (inBay.length === 1) at = inBay[0].x;
    else if (fronts.length === 2) {
      const d = Math.abs(fronts[0].x - fronts[1].x);
      at = d >= cw + 44 || d < cw - 28 ? (fronts[0].x + fronts[1].x) / 2 : Math.min(fronts[0].x, fronts[1].x);
    } else if (fronts.length === 1) at = fronts[0].x;
    if (at !== null) at = Math.max(col.l + cw / 2 + 8, Math.min(col.r - cw / 2 - 8, at));

    const clearX = (x, s, y0, y1, rects) => {
      for (let i = 0; i < 8; i++) {
        const hit = rects.filter((q) => x > q.l - 12 && x < q.r + 12 && y1 > q.t && y0 < q.b);
        if (!hit.length) break;
        x = s > 0 ? Math.max.apply(null, hit.map((q) => q.r)) + 14 : Math.min.apply(null, hit.map((q) => q.l)) - 14;
      }
      return fit(x);
    };
    /* A lead never comes down through the name; it arrives at its end. */
    const past = (x, s) => (at !== null && Math.abs(x - at) < cw / 2 + 22 ? fit(at + s * (cw / 2 + 22)) : x);
    const into = (x) => at + (x > at ? 1 : -1) * (cw / 2 - 6);
    const paths = [];
    const nodes = [];

    /* Straight down from under a session. */
    const plug = (e) => {
      const F = [e.x, e.foot];
      if ((e.bay || level === rail) && Math.abs(e.x - at) <= cw / 2 - 14) {
        const roofY = level - ch / 2;
        if (roofY - e.foot >= 6) { paths.push({ d: route([F, [e.x, roofY + 3]], 9), live: e.busy }); nodes.push({ p: F, src: e.busy }); }
        return;
      }
      let x = e.x;
      if (!e.bay) {
        const others = texts.concat(orbs).filter((q) => q.id !== e.id);
        const rects = level === gy ? others.concat(bay) : others;
        /* The lead steps sideways before it drops, and the step itself must
           pass under nothing: a dot beside a session with a caption (on the
           wall tablet the ring is dots round the selected one) would otherwise
           step straight through that caption. So the step rises above what it
           would cross while there is room under the session, and failing that
           it goes the other way round. */
        /* Clear of the name may put the way down back into what it was
           cleared of: from the middle of the front the gap between the state
           line and the name is narrower than the name's margin. The lead then
           comes down on the name's other side. */
        const shut = (x) => rects.some((q) => x > q.l - 12 && x < q.r + 12 && level > q.t && e.foot < q.b);
        const beyond = (v) => {
          const s0 = v >= at ? 1 : -1;
          const x1 = past(v, s0);
          if (x1 === v || !shut(x1)) return x1;
          const x2 = fit(at - s0 * (cw / 2 + 22));
          return shut(x2) ? x1 : x2;
        };
        const aside = (s) => {
          let jog = e.foot + 14;
          let to = beyond(clearX(e.x, s, jog, level, rects));
          for (let i = 0; i < 4; i++) {
            if (Math.abs(to - e.x) <= 3) return { x: e.x, jog: null };
            const lo = Math.min(e.x, to);
            const hi = Math.max(e.x, to);
            const hit = rects.filter((q) => hi > q.l - 4 && lo < q.r + 4 && jog > q.t - 4 && jog < q.b + 4);
            if (!hit.length) return { x: to, jog };
            jog = Math.min.apply(null, hit.map((q) => q.t)) - 6;
            if (jog < e.foot + 2) return null;
            to = beyond(clearX(to, s, jog, level, rects));
          }
          return null;
        };
        const s = e.x >= g.cx ? 1 : -1;
        const way = aside(s) || aside(-s);
        if (way && way.jog !== null) {
          paths.push({ d: route([F, [e.x, way.jog], [way.x, way.jog], [way.x, level], [into(way.x), level]], 9), live: e.busy });
          nodes.push({ p: F, src: e.busy });
          return;
        }
        if (!way) {
          const jog = e.foot + 14;
          x = beyond(clearX(e.x, s, jog, level, rects));
          if (Math.abs(x - e.x) > 3) {
            paths.push({ d: route([F, [e.x, jog], [x, jog], [x, level], [into(x), level]], 9), live: e.busy });
            nodes.push({ p: F, src: e.busy });
            return;
          }
        }
        x = e.x;
      }
      paths.push({ d: route([F, [x, level], [into(x), level]], 9), live: e.busy });
      nodes.push({ p: F, src: e.busy });
    };

    /* Round the side: from the session along the back of the ring to a way down outside it. */
    const sweep = (e, x, s) => {
      const a = Math.abs(x - g.cx);
      const th0 = -Math.acos(Math.max(-0.999, Math.min(0.999, (e.p[0] - g.cx) / a)));
      const b = (e.p[1] - g.cy) / Math.sin(th0);
      const th1 = s > 0 ? 0 : -Math.PI;
      const n = Math.max(10, Math.ceil(Math.abs(th1 - th0) / 0.05));
      const pts = [];
      for (let i = 0; i <= n; i++) { const th = th0 + (th1 - th0) * i / n; pts.push([g.cx + a * Math.cos(th), g.cy + b * Math.sin(th)]); }
      /* It comes out from behind the session's own orb. */
      const skip = e.row ? 3 : 15;
      while (pts.length > 2 && Math.hypot(pts[0][0] - e.p[0], pts[0][1] - e.p[1]) < skip) pts.shift();
      return pts;
    };
    const wayDown = (e, s) => {
      const others = texts.concat(orbs.filter((q) => q.id !== e.id));
      let x = clearX(g.cx + s * (g.rx * e.k + 8), s, g.cy, level, level === gy ? others.concat(bay) : others);
      x = past(x, s);
      for (let i = 0; i < 10; i++) {
        const hit = sweep(e, x, s).some((p) => texts.some((q) => p[0] > q.l - 4 && p[0] < q.r + 4 && p[1] > q.t - 3 && p[1] < q.b + 3));
        if (!hit) break;
        const nx = fit(x + s * 10);
        if (nx === x) break;
        x = nx;
      }
      return x;
    };
    /* Whether a lead can come down at x without running through a caption. Where the ring fills the
       column (the wall tablet) the caption of a session at its tip reaches the column's edge, and
       the way down on that side is shut: the lead then goes round the other side. */
    const lane = (x) => !texts.some((q) => x > q.l - 4 && x < q.r + 4 && level > q.t - 3 && g.cy < q.b + 3);
    const round = (e, s, x, joins) => {
      const pts = sweep(e, x, s);
      const f = (p) => f1(p[0]) + ' ' + f1(p[1]);
      let d = 'M' + pts.map(f).join('L');
      if (!joins) d += route([[x, g.cy], [x, level], [into(x), level]], 9, true);
      paths.push({ d, live: e.busy });
      nodes.push({ p: pts[0], src: e.busy });
    };

    /* The projector: the lead of a session at the back runs along the rim of
       the platform, round the nearer tip, to where it can drop to the name. It
       is the platform's own edge lighting up, not a line round it. */
    const rim = (e, s, xd) => {
      const k = 1.045;
      const t0 = G.at[e.id].t;
      const tf = Math.acos(Math.max(-0.985, Math.min(0.985, (xd - g.cx) / (g.rx * k))));
      const t1 = s > 0 ? tf : tf - TAU;
      const n = Math.max(12, Math.ceil(Math.abs(t1 - t0) / 0.05));
      const pts = [];
      for (let i = 0; i <= n; i++) pts.push(pt(g, t0 + (t1 - t0) * i / n, k));
      return pts;
    };

    if (holo && backs.length) {
      if (at === null) {
        const sa = own(backs[0]);
        const sb = own(backs[1]);
        at = fit(sa && sb && sa !== sb ? g.cx : g.cx + (sa || sb || 1) * g.rx * 0.5);
      }
      const f = (p) => f1(p[0]) + ' ' + f1(p[1]);
      const came = {};
      ends.forEach((e) => { if (!e.back) plug(e); });
      /* Of two that go the same way round, the one with the longer way goes
         first: the other joins the edge it has lit. */
      const way = (e) => own(e) || (at >= g.cx ? 1 : -1);
      backs.slice().sort((p, q) => way(p) * (G.at[p.id].t - G.at[q.id].t)).forEach((e) => {
        if (fronts.length) {
          /* The other one stands in front, on the same rim: the lead goes to
             it the short way round and ends where it stands. From there the
             two have one way down to the name. */
          const k = 1.045;
          const t0 = G.at[e.id].t;
          const tf = G.at[fronts[0].id].t;
          const t1 = tf - t0 <= Math.PI ? tf : tf - TAU;
          const n = Math.max(12, Math.ceil(Math.abs(t1 - t0) / 0.05));
          const pts = [];
          for (let i = 0; i <= n; i++) pts.push(pt(g, t0 + (t1 - t0) * i / n, k));
          let run = 0;
          for (let i = 1; i < pts.length; i++) run += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
          paths.push({ d: 'M' + pts.map(f).join('L'), live: e.busy, rim: run });
          nodes.push({ p: pts[0], src: e.busy });
          return;
        }
        const down = (s) => past(clearX(at + s * (cw / 2 + 22), s, g.cy, level, level === gy ? texts.concat(bay) : texts), s);
        /* A narrow platform ends before the way down does. The lead then
           leaves the rim at its tip and steps out along the rail, clear of
           whoever stands beside the state line. */
        const plan = (s) => {
          const xd = down(s);
          const pts = rim(e, s, xd);
          const end = pts[pts.length - 1];
          const tail = level !== rail && Math.abs(xd - end[0]) > 3
            ? [end, [end[0], rail], [xd, rail], [xd, level], [into(xd), level]]
            : [end, [end[0], level], [into(end[0]), level]];
          return { s, xd, pts, tail };
        };
        /* Off the rim the lead is a line like any other, and the caption of a
           session standing at the tip hangs right where it would drop: then it
           goes round the other tip, if that way is open. */
        const open = (p) => lane(p.xd) && !p.tail.some((q, i) => i > 0 && texts.some((r) => {
          const o = p.tail[i - 1];
          return Math.max(o[0], q[0]) > r.l - 4 && Math.min(o[0], q[0]) < r.r + 4 && Math.max(o[1], q[1]) > r.t - 3 && Math.min(o[1], q[1]) < r.b + 3;
        }));
        let p = plan(way(e));
        if (!open(p)) { const other = plan(-p.s); if (open(other)) p = other; }
        const { s, pts, tail } = p;
        nodes.push({ p: pts[0], src: e.busy });
        if (came[s]) { came[s].live = came[s].live || e.busy; return; }
        let run = 0;
        for (let i = 1; i < pts.length; i++) run += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
        came[s] = { d: 'M' + pts.map(f).join('L') + route(tail, 9, true), live: e.busy, rim: run };
        paths.push(came[s]);
      });
    } else if (backs.length === 2 && own(backs[0]) && own(backs[1]) && own(backs[0]) !== own(backs[1])) {
      /* One on either side: each comes down its own side, and the name hangs between them. */
      const xs = backs.map((e) => { at = g.cx; return wayDown(e, own(e)); });
      at = fit((xs[0] + xs[1]) / 2);
      backs.forEach((e, i) => { round(e, own(e), xs[i]); });
    } else if (backs.length === 2) {
      /* Both at the back: they share one way down, and the name hangs at its end. */
      const both = (s) => (s > 0 ? Math.max(wayDown(backs[0], s), wayDown(backs[1], s)) : Math.min(wayDown(backs[0], s), wayDown(backs[1], s)));
      let s = own(backs[0]) || own(backs[1]) || 1;
      let x = both(s);
      if (!lane(x) && lane(both(-s))) { s = -s; x = both(s); }
      at = x - s * (cw / 2 + 22);
      const far = Math.abs(backs[0].x - x) >= Math.abs(backs[1].x - x) ? 0 : 1;
      round(backs[far], s, x);
      round(backs[1 - far], s, x, true);
    } else {
      ends.forEach((e) => {
        if (!e.back) { plug(e); return; }
        const other = ends[0] === e ? ends[1] : ends[0];
        let s = own(e) || (other.x >= g.cx ? 1 : -1);
        let x = wayDown(e, s);
        if (!lane(x) && lane(wayDown(e, -s))) { s = -s; x = wayDown(e, s); }
        round(e, s, x);
      });
    }

    setHtml(svg, paths.map((p) => '<path class="lap-glow" d="' + p.d + '"/><path class="lap' + (p.live ? ' live' : '') + '"' + (p.rim ? ' data-rim="' + Math.round(p.rim) + '"' : '') + ' d="' + p.d + '"/>').join('') +
      nodes.map((n) => '<circle class="lap-node' + (n.src ? ' src' : '') + '" cx="' + f1(n.p[0]) + '" cy="' + f1(n.p[1]) + '" r="2.5"/>').join(''));
    setStyle(chip, 'left', f1(at) + 'px');
    setStyle(chip, 'top', f1(level) + 'px');

    /* A sector's name on the ring gives way to a lead that runs through it: say which. */
    const crossed = [];
    const leads = Array.from(svg.querySelectorAll('path.lap'));
    ui.front.querySelectorAll('text.sec').forEach((n) => {
      const q = rc(n);
      const hit = leads.some((p) => {
        const len = p.getTotalLength();
        for (let s = 0; s <= len; s += 4) { const o = p.getPointAtLength(s); if (o.x > q.l - 4 && o.x < q.r + 4 && o.y > q.t - 4 && o.y < q.b + 4) return true; }
        return false;
      });
      if (hit) crossed.push(n.getAttribute('data-act'));
    });
    return crossed;
  }

  /* ---------- below the wide desk ----------
     The desk stacks and scrolls. The panel is in the column, straight under
     the orb, and the sessions are dots on a plain ring round it: nothing
     there is laid out by this file but those dots. */
  function leaveWide() {
    root.removeAttribute('data-ag-desk');
    geo.desk = null; geo.px = 0; geo.hpx = 0; geo.dockX = 0; geo.dockY = 0;
    if (ui.core) { ui.core.style.translate = ''; ui.core.style.scale = ''; }
    if (ui.dock) ui.dock.style.translate = '';
    ui.wrap.style.removeProperty('--ag-orb');
    ui.wrap.style.removeProperty('--ag-orb-h');
    setHtml(ui.front, '');
    ui.chip.hidden = true;
    if (ui.canvas.offsetWidth) backing(ui.canvas.offsetWidth, ui.canvas.offsetHeight);
    G = null;
    refresh();
  }
  function layoutNarrow() {
    O = ui.toks.getBoundingClientRect();
    const list = shown();
    const box = ui.canvas.getBoundingClientRect();
    if (list.length === 0 || box.width < 40) { setHtml(ui.back, ''); setHtml(ui.trace, ''); return; }
    const lab = ui.label ? rc(ui.label) : null;
    const cx = box.left + box.width / 2 - O.left;
    const cy = box.top + box.height / 2 - O.top;
    /* Never wider than the screen: on a phone the orb fills it already. */
    const rx = Math.min(box.width * 0.62, cx - 20, O.width - cx - 20);
    const ry = rx * 0.44;
    const half = lab && lab.r > lab.l ? (lab.r - lab.l) / 2 : 90;
    const front = lab && lab.b > lab.t ? lab.t - 2 : cy + box.height / 2;
    const idle = list.filter((a) => a.state === 'idle');
    const mine = list.filter(forYou);
    list.forEach((a) => {
      const tok = tokens.get(a.id);
      if (!tok) return;
      let x;
      let y;
      let depth = 1;
      if (forYou(a)) {
        /* In front, beside the state line: the first to the left of it, the next to the right. */
        const i = mine.indexOf(a);
        x = cx + (i % 2 === 0 ? -1 : 1) * (half + 24 + Math.floor(i / 2) * 34);
        y = front;
      } else {
        let ang;
        let k = 1;
        if (a.state === 'idle') { ang = -Math.PI / 2 + (idle.indexOf(a) - (idle.length - 1) / 2) * 0.32; k = 1.18; }
        else {
          const same = list.filter((b) => b.state === 'busy' && actOf(b) === actOf(a));
          const i = same.indexOf(a);
          ang = ANGLE[actOf(a)] + (i - (same.length - 1) / 2) * 0.5;
          if (same.length > 1 && i % 2) k = 1.14;
        }
        x = cx + rx * k * Math.cos(ang);
        y = cy + ry * k * Math.sin(ang);
        depth = (Math.sin(ang) + 1) / 2;
      }
      tok._goal = { x, y, form: 'dot', sc: 1, op: 0.5 + 0.5 * depth, z: Math.round(depth * 100) };
    });
    setHtml(ui.back, '<ellipse cx="' + f1(cx) + '" cy="' + f1(cy) + '" rx="' + f1(rx) + '" ry="' + f1(ry) + '" fill="none" stroke="' + HI + '" stroke-opacity=".35" stroke-width="1.2"/>' +
      '<ellipse cx="' + f1(cx) + '" cy="' + f1(cy) + '" rx="' + f1(rx * 1.1) + '" ry="' + f1(ry * 1.1) + '" fill="none" stroke="' + HI + '" stroke-opacity=".25" stroke-dasharray="2 7"/>');
    const moving = placeAll(performance.now());
    let out = '';
    if (!moving) {
      for (const lap of laps) {
        const p = tokens.get(lap.a) && tokens.get(lap.a)._goal;
        const q = tokens.get(lap.b) && tokens.get(lap.b)._goal;
        if (!p || !q) continue;
        const mx = (p.x + q.x) / 2;
        const my = (p.y + q.y) / 2;
        const dl = Math.hypot(q.x - p.x, q.y - p.y) || 1;
        let nx = -(q.y - p.y) / dl;
        let ny = (q.x - p.x) / dl;
        if (nx * (cx - mx) + ny * (cy - my) > 0) { nx = -nx; ny = -ny; }
        const bend = Math.max(36, dl * 0.4);
        out += '<path class="lap" d="M' + f1(p.x) + ',' + f1(p.y) + ' Q' + f1(mx + nx * bend) + ',' + f1(my + ny * bend) + ' ' + f1(q.x) + ',' + f1(q.y) + '"/>';
      }
    }
    setHtml(ui.trace, out);
  }

  /* ---------- a soft chime when a session starts waiting ---------- */
  let audio = null;
  const unlock = () => { if (!audio) { try { audio = new AudioContext(); } catch (e) { audio = null; } } };
  window.addEventListener('pointerdown', unlock, { once: true });
  window.addEventListener('keydown', unlock, { once: true });
  function chime() {
    if (!audio || root.dataset.voice === 'speaking') return;
    const at = audio.currentTime;
    [[660, 0], [880, 0.14]].forEach(([hz, delay]) => {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = 'sine';
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0, at + delay);
      gain.gain.linearRampToValueAtTime(0.05, at + delay + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + delay + 0.45);
      osc.connect(gain).connect(audio.destination);
      osc.start(at + delay);
      osc.stop(at + delay + 0.5);
    });
  }

  /* ---------- acting on it ---------- */
  function say(text) {
    if (!ui) return;
    ui.toast.textContent = text;
    ui.toast.classList.add('on');
    clearTimeout(say.timer);
    say.timer = setTimeout(() => ui.toast.classList.remove('on'), 2800);
  }

  function open(a) {
    if (!a) return;
    if (ownJob(a)) { say(a.callsign + ' · ' + t('on the runner machine · ask JARVIS')); return; }
    if (a.canFocus === false) { say(noWindow(a)); return; }
    if (!link || typeof link.packAction !== 'function') { say(t('Brain offline')); return; }
    say('→ ' + a.callsign);
    link.packAction(pack, 'focus', a.id).then((result) => {
      say(result.ok ? '→ ' + a.callsign + ' · ' + t('in front') : a.callsign + ': ' + (result.message || t('That did not work.')));
    });
  }

  /* ---------- a session's own menu, and giving it a name ---------- */
  function menuFor(a, x, y) {
    if (!a || !window.JarvisMenu) return;
    stopNaming(false);
    select(a);
    const job = ownJob(a);
    const away = job ? t('on the runner machine · ask JARVIS') : '';
    window.JarvisMenu.show({
      x, y,
      title: a.callsign,
      meta: [a.repo, stateShort(a)].filter(Boolean).join(' · '),
      items: [
        { icon: 'rename', label: t('Rename'), key: 'F2', disabled: job, note: away, run: () => startNaming(a) },
        { sep: true },
        {
          icon: 'window',
          label: t(a.state === 'wait' ? 'Answer in window' : 'Open window'),
          key: '↵',
          disabled: job || a.canFocus === false,
          note: away || (a.canFocus === false ? noWindow(a) : ''),
          run: () => open(a),
        },
      ],
    });
  }

  /* The menu for the selected session, from the keyboard: beside its row. */
  function menuForSelected() {
    const a = selected();
    const r = a && parts && parts.rows.find((x) => x.button.dataset.ag === a.id && x.li.isConnected);
    if (!r) return;
    const box = r.title.getBoundingClientRect();
    menuFor(a, box.left, box.bottom + 4);
  }

  /* Renaming happens in the row: the title becomes a field, ↵ keeps it and Esc
     does not. The field is not inside the row, which is a button, but laid over
     it, so that a new reading that reorders the rows moves it along instead of
     handing it to another session. */
  let naming = null; // { id, input }
  function startNaming(a) {
    if (!a || !parts) return;
    if (ownJob(a)) { say(a.callsign + ' · ' + t('on the runner machine · ask JARVIS')); return; }
    if (!link || typeof link.packAction !== 'function') { say(t('Brain offline')); return; }
    stopNaming(false);
    select(a);
    const input = el('input', 'ag-name', parts.list.parentElement);
    input.type = 'text';
    input.maxLength = 80;
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.value = titleOf(a);
    input.setAttribute('aria-label', t('New name for') + ' ' + a.callsign);
    naming = { id: a.id, input };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); stopNaming(true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); stopNaming(false); }
    });
    input.addEventListener('blur', () => { if (naming && naming.input === input) stopNaming(false); });
    render();
    input.focus({ preventScroll: true });
    input.select();
  }

  function placeNaming() {
    if (!naming || !parts) return;
    const r = parts.rows.find((x) => x.button.dataset.ag === naming.id && x.li.isConnected);
    if (!r) { stopNaming(false); return; }
    const list = parts.list;
    const top = list.offsetTop + r.li.offsetTop - list.scrollTop;
    const inside = top >= list.offsetTop - 2 && top + r.li.offsetHeight <= list.offsetTop + list.clientHeight + 2;
    naming.input.hidden = !inside;
    setStyle(naming.input, 'top', (top + (r.li.offsetHeight - naming.input.offsetHeight) / 2) + 'px');
    setStyle(naming.input, 'left', (list.offsetLeft + r.button.offsetLeft + r.mid.offsetLeft - 6) + 'px');
    setStyle(naming.input, 'width', (r.mid.offsetWidth + 6) + 'px');
  }

  function stopNaming(keep) {
    if (!naming) return;
    const { id, input } = naming;
    naming = null;
    const name = input.value.replace(/\s+/g, ' ').trim();
    input.remove();
    const a = byId(id);
    if (keep && a && name && name !== titleOf(a)) rename(a, name);
    render();
  }

  function rename(a, name) {
    renamed.set(a.id, { title: name, until: Date.now() + 60000 });
    link.packAction(pack, 'rename', a.id, name).then((result) => {
      if (result.ok) say(a.callsign + ' ' + t('is now called') + ' “' + name + '”');
      else {
        renamed.delete(a.id);
        render();
        say(a.callsign + ': ' + t(result.message || 'That did not work.'));
      }
    });
  }

  /* On the wall tablet there is no right button: a long press opens the menu. */
  let press = null;
  function onPressStart(e) {
    if (e.pointerType !== 'touch' || !ui) return;
    const hit = e.target instanceof Element ? e.target.closest('[data-ag]') : null;
    if (!hit || !(ui.panel.contains(hit) || ui.toks.contains(hit))) return;
    const x = e.clientX;
    const y = e.clientY;
    press = { x, y, fired: false, timer: setTimeout(() => { press.fired = true; menuFor(byId(hit.dataset.ag), x, y); }, 550) };
  }
  function onPressMove(e) {
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) { clearTimeout(press.timer); press = null; }
  }
  function onPressEnd() {
    if (press) clearTimeout(press.timer);
    /* The click that follows a long press is the press, not a tap. */
    if (press && press.fired) setTimeout(() => { press = null; }, 0); else press = null;
  }

  function onContextMenu(e) {
    if (!ui) return;
    const hit = e.target instanceof Element ? e.target.closest('[data-ag]') : null;
    if (!hit || !(ui.panel.contains(hit) || ui.toks.contains(hit))) return;
    e.preventDefault();
    if (press && press.fired) return;
    menuFor(byId(hit.dataset.ag), e.clientX, e.clientY);
  }

  function select(a) {
    if (!a) return;
    selectedId = a.id;
    epoch++;
    render();
    const r = parts && parts.rows.find((x) => x.button.dataset.ag === a.id && x.li.isConnected);
    if (r && parts.list.clientHeight) {
      /* Within the list only: scrollIntoView would also move the page under a stacked desk. */
      const top = r.li.offsetTop;
      const bottom = top + r.li.offsetHeight;
      if (top < parts.list.scrollTop) parts.list.scrollTop = top;
      else if (bottom > parts.list.scrollTop + parts.list.clientHeight) parts.list.scrollTop = bottom - parts.list.clientHeight;
    }
  }

  function onClick(e) {
    if (!ui) return;
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;
    if (press && press.fired) { e.preventDefault(); e.stopPropagation(); return; }
    if (naming && naming.input === target) return;
    if (ui.orbitBtn && ui.orbitBtn.contains(target)) { lookMenu(); return; }
    if (parts.fold.contains(target)) { foldPanel(); return; }
    const hit = target.closest('[data-ag]');
    if (hit && (ui.panel.contains(hit) || ui.toks.contains(hit))) { select(byId(hit.dataset.ag)); return; }
    if (ui.pill && ui.pill.contains(target)) {
      /* Asking for the agents brings a folded panel back. */
      if (root.dataset.agDock === 'min' && root.dataset.agWords !== 'on') foldPanel();
      select(waiting()[0] || selected());
    }
  }

  function onDoubleClick(e) {
    if (!ui) return;
    const hit = e.target instanceof Element ? e.target.closest('[data-ag]') : null;
    if (hit && (ui.panel.contains(hit) || ui.toks.contains(hit))) open(byId(hit.dataset.ag));
  }

  function onKey(e) {
    if (!ui || e.ctrlKey || e.metaKey || e.altKey) return;
    /* An open menu has the keyboard: its own keys (1-3 for a model) are not a session's. */
    if (window.JarvisMenu && window.JarvisMenu.isOpen()) return;
    const node = e.target;
    if (node && (/^(input|textarea|select)$/i.test(node.tagName) || node.isContentEditable)) return;
    const key = e.key;
    const away = root.dataset.agDesk === '0';
    let used = true;
    if ((key === 'o' || key === 'O') && root.dataset.agDesk === '1') lookMenu();
    else if (agents.length === 0) used = false;
    else if ((key === 'f' || key === 'F') && (!away || car)) foldPanel();
    else {
      const list = inPanel().slice(0, 9);
      const n = Number.parseInt(key, 10);
      if (n >= 1 && n <= list.length) select(list[n - 1]);
      else if (key === 'Enter' && !(node && /^(button|a)$/i.test(node.tagName))) open(selected());
      else if (key === 'F2') startNaming(selected());
      else if (key === 'ContextMenu' || (key === 'F10' && e.shiftKey)) menuForSelected();
      else if (key === 'g' || key === 'G') {
        const first = waiting()[0];
        if (first) { select(first); open(first); } else used = false;
      } else used = false;
    }
    if (used) { e.preventDefault(); e.stopImmediatePropagation(); }
  }

  /* ---------- what the rest of the HUD may ask ---------- */
  function summary() {
    const list = shown();
    const w = waiting();
    if (!list.length) return null;
    const you = list.filter(forYou).length;
    const label = w.length
      ? w.length + ' ' + t('waiting') + ' · ' + w[0].callsign
      : list.length + ' ' + t(list.length === 1 ? 'agent' : 'agents') + (you ? ' · ' + you + ' ' + t('for you') : '');
    return { count: list.length, waiting: w.length, label };
  }
  let told = '';
  function announce() {
    const s = summary();
    const key = JSON.stringify(s);
    if (key === told) return;
    told = key;
    window.dispatchEvent(new CustomEvent('jarvis:agents', { detail: s }));
  }

  /* Where the swarm stands on its canvas. Under a projector the canvas is
     taller below the cloud than above it, and the cloud arrives from the lens
     on the platform. Below the wide desk the canvas is the swarm's own. */
  function swarm(W) {
    if (!ui || narrow.matches || !geo.px) return null;
    const holo = pref.orbit === 'projector';
    return {
      centre: { x: W / 2, y: W / 2 },
      radius: W / 2 * 0.9,
      origin: holo ? 'base' : 'round',
      base: holo ? { x: W / 2, y: W / 2 + W * 0.4 * 1.36 } : undefined,
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
  else build();

  window.JarvisAgents = {
    /** Listens to a CoreLink for the agents topic and for the words of a turn. */
    wire(l) {
      if (!l || l === link) return;
      link = l;
      if (typeof l.onLive === 'function') {
        l.onLive((m) => { if (m && m.topic === TOPIC) apply(m.pack, m.data); });
      }
      if (typeof l.on === 'function') {
        l.on('runners', applyJobs);
        l.on('transcript', (m) => heard(m && m.text, !!(m && m.final)));
        l.on('utterance', (m) => { if (m && clean(m.text)) heard(m.text, true, m.turnId); });
        l.on('spoken', (m) => { if (m) spoken(m.text, m.turnId); });
        l.on('done', turnDone);
        l.on('announce', (m) => announced(m && m.text));
      }
    },
    /** Called by app.js on every frame it paints, before the swarm is drawn. */
    frame,
    /** Where drawSwarmOrb should put the cloud on a canvas `W` wide. */
    swarm,
    /** How long the start-up waits before the swarm arrives: the projector's platform lights first. */
    bootLead: () => (pref.orbit === 'projector' && !narrow.matches && !still.matches ? 500 : 0),
    /** The orb's look: 'ring', 'projector', 'figure', or 'swarm' for the swarm's last orbit. The swarm's is remembered on this screen; the figure goes back to it after a minute. */
    setLook,
    /** `{ count, waiting, label }` for whoever shows the sessions in one line, or null when there are none; `jarvis:agents` on window says when it changed. */
    summary,
    /** An answer was cut short: its words leave now. */
    wordsRelease,
    /** Test hook: draw a reading without a brain. */
    _apply: apply,
    /** Test hook: draw a runner board without a brain. */
    _applyJobs: applyJobs,
  };
})();
