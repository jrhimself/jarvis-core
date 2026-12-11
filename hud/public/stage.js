/* The desk in three dimensions.

   Every panel sits at the centre of the stage and is placed only by transform,
   so the same six boxes read as two arrangements of one room: the core view,
   where three panels stand angled either side of the orb, and the carousel,
   where one of them turns to face the viewer and the orb withdraws to the
   corner. One eased number, `mix`, is the whole distance between the two,
   which is why a view can be changed in the middle of a briefing without
   anything falling out of step: there is no second layout to drift from, only
   a position along the way.

   A panel at rest is never a scaled picture of another size. It wears one of
   three faces -- the desk's, a summary at the side of the carousel, the full
   one at its centre -- and each is laid out at the size it is seen at. Only a
   panel on its way between two of them is scaled, by exactly what separates
   the face it wears from the size it has reached.

   The orb leaves the middle because something else has the floor. The carousel
   is one such thing and a camera feed is another, so both raise `busy` and the
   orb travels the same path for either.

   Nothing here reads the WebSocket. app.js decides what has the floor and says
   so; this file only knows where things go. Layout is written straight to
   style from `frame()`, which the paint loop in app.js calls, because at sixty
   frames a second the shortest path from a number to the screen is the one
   that stays readable. */
(function () {
  'use strict';

  /* Where a panel stands in the core view: which side of the orb, and which of
     the three rows. Both angles follow from those two numbers, which is why the
     table is this short and why a panel cannot be given a pose by hand. */
  const SLOTS = {
    weather: { side: -1, row: -1 },
    agenda: { side: -1, row: 0 },
    notes: { side: -1, row: 1 },
    mail: { side: 1, row: -1 },
    work: { side: 1, row: 0 },
    system: { side: 1, row: 1 },
  };

  /* The order the carousel turns in: a briefing's reading order, with the facts
     last because that is where a briefing ends. */
  const RING = ['weather', 'agenda', 'mail', 'work', 'system', 'notes'];
  const N = RING.length;

  /* The box a panel is on the desk. The core view is measured from it and
     shrinks as a whole; the carousel has measures of its own (DECK). The wall
     tablet's type is large enough to read from across a room, so its panels
     have to be larger too or the figures would be clipped. Full mode keeps
     the desk it was drawn at. */
  const TABLET = !!window.JARVIS_TABLET;
  const BASE_W = TABLET ? 500 : 288;
  const BASE_H = TABLET ? 268 : 200;

  /* The carousel at the desk's type size: the panel being read, a neighbour's
     summary, and the gap between them. deckFor fits these to the stage. The
     tablet's are larger by about what its type is.

     say is how far up from the stage's lower edge the words of a turn reach
     at their fullest, a question over a two-line answer during a briefing,
     with a little air above them. They grow upward from the pager, and the
     panel ends above this line so that they never land on it. */
  const DECK = TABLET
    ? { w: 1140, h: 640, sw: 440, sh: 236, gap: 56, say: 126 }
    : { w: 760, h: 430, sw: 320, sh: 176, gap: 48, say: 42 };

  /* The stage's perspective, as the stylesheet sets it. The two have to agree:
     it is what says how far out a turned panel reaches once it is drawn. */
  const PERSPECTIVE = 1600;

  /* The corner the orb retires to: how far its middle stands from the left
     edge and from the floor of the stage, and what is left of its 560 pixels
     there. The carousel keeps clear of it, so it has to know the same numbers. */
  const ORB_SIZE = 560;
  const ORB_MINI = 0.2;
  const CORNER_X = 92;
  const CORNER_UP = 86;

  /* What the panel at the centre keeps between itself and the stage's edges. */
  const EDGE = 14;

  /* Long enough that the room turns rather than cuts, short enough that a
     briefing's next line does not wait for it. */
  const VIEW_MS = 1500;
  /* A card is quicker to arrive than a view is to turn, so the orb gets out of
     its way sooner. */
  const BUSY_MS = 1100;

  /* The stage is only three-dimensional where there is room for two panels
     either side of the orb. Below that the stacked layout in the stylesheet
     is the layout, and this file does nothing at all. */
  const WIDE_ENOUGH = '(min-width: 1101px)';
  const STILL = '(prefers-reduced-motion: reduce)';

  const state = {
    view: 'dash',
    mix: 0,
    mixFrom: 0,
    mixTo: 0,
    mixT0: -99,
    busy: false,
    busyMix: 0,
    busyFrom: 0,
    busyTo: 0,
    busyT0: -99,
    pos: 0,
    target: 0,
    active: null,
    sub: '',
    flashAt: Object.create(null),
    /* The face each panel wears, since when, and the height it was laid out
       at. A size is written when a face is put on and never while it moves. */
    face: Object.create(null),
    facedAt: Object.create(null),
    laidH: Object.create(null),
    /* The height a panel at the centre wants beyond the standard one, and how
       much of it the eye has been shown so far. */
    more: Object.create(null),
    grown: Object.create(null),
    /* The face a panel's rows were last fitted to. */
    fitted: Object.create(null),
    /* Panels whose content changed since they were last measured. */
    stale: Object.create(null),
    tick: -1,
    said: '',
  };

  let els = null;
  let deck = null;
  let watcher = null;

  function smooth(x) {
    const c = Math.max(0, Math.min(1, x));
    return c * c * (3 - 2 * c);
  }

  function clamp01(x) {
    return Math.max(0, Math.min(1, x));
  }

  function even(v) {
    return Math.round(v / 2) * 2;
  }

  /* Exactly the ends at the ends: a panel that has arrived must have the
     numbers of where it is, not a sum that is off by a rounding. */
  function between(a, b, t) {
    if (t <= 0) return a;
    if (t >= 1) return b;
    return a + (b - a) * t;
  }

  /* matchMedia builds a list. Asked twice a frame, that is two queries the
     answer of which does not change until the window does. */
  let wideMq = null;
  let stillMq = null;
  function enabled() {
    if (typeof matchMedia !== 'function') return false;
    if (!wideMq) {
      wideMq = matchMedia(WIDE_ENOUGH);
      stillMq = matchMedia(STILL);
    }
    return wideMq.matches && !stillMq.matches;
  }

  function nodes() {
    if (els && els.stage.isConnected) return els;
    const stage = document.querySelector('.stage');
    if (!stage) return null;
    const panels = Object.create(null);
    const flashes = Object.create(null);
    const scans = Object.create(null);
    const bodies = Object.create(null);
    Object.keys(SLOTS).forEach(function (id) {
      const el = stage.querySelector('.panel[data-panel="' + id + '"]');
      if (!el) return;
      panels[id] = el;
      flashes[id] = el.querySelector('.panel-flash');
      scans[id] = el.querySelector('.panel-scan');
      bodies[id] = el.querySelector('.panel-body');
    });
    els = {
      stage: stage,
      panels: panels,
      flashes: flashes,
      scans: scans,
      bodies: bodies,
      orb: stage.querySelector('.orb-core'),
      dock: stage.querySelector('.orb-dock'),
      chip: document.getElementById('stage-chip'),
      banner: document.getElementById('offline-banner'),
      foot: document.querySelector('.stage-foot'),
      label: document.getElementById('stage-label'),
      place: document.getElementById('stage-place'),
      ticks: document.getElementById('stage-ticks'),
      sub: document.getElementById('stage-sub'),
    };
    if (els.ticks && !els.ticks.children.length) {
      RING.forEach(function () {
        els.ticks.appendChild(document.createElement('li'));
      });
    }
    watch(els);
    return els;
  }

  /* A panel at the centre is as tall as its rows need, and its rows can change
     while it stands there; so can its title, which gains a line when the panel
     is showing what it last heard. Both are watched, so that this is noticed
     when it happens rather than looked for sixty times a second. */
  function watch(n) {
    if (watcher || typeof MutationObserver !== 'function') return;
    watcher = new MutationObserver(function (records) {
      records.forEach(function (r) {
        const panel = r.target.closest ? r.target.closest('.panel[data-panel]') : null;
        if (panel) state.stale[panel.getAttribute('data-panel')] = true;
      });
    });
    Object.keys(n.panels).forEach(function (id) {
      const title = n.panels[id].querySelector('.panel-title');
      if (title) watcher.observe(title, { childList: true });
      if (n.bodies[id]) watcher.observe(n.bodies[id], { childList: true, subtree: true });
    });
  }

  /* ---------- the ring ---------- */

  function ringIndex(id) {
    return RING.indexOf(id);
  }

  function idAt(pos) {
    return RING[((Math.round(pos) % N) + N) % N];
  }

  /* The target that reaches ring position k the short way round, so stepping
     from the last panel to the first turns forwards by one rather than back
     by five. */
  function near(k) {
    const cur = Math.round(state.target);
    let d = ((k - cur) % N + N) % N;
    if (d > N / 2) d -= N;
    return cur + d;
  }

  /* ---------- selection ---------- */

  /* Twice up and twice down inside a fifth of a second, then a decay: a
     contact being made, not a fade being played. It ends, so that a panel at
     rest is at rest and not forever a ten-thousandth larger than itself. */
  function flashCurve(e) {
    if (e < 0) return 0;
    if (e < 0.07) return e / 0.07;
    if (e < 0.14) return 1 - ((e - 0.07) / 0.07) * 0.7;
    if (e < 0.21) return 0.3 + ((e - 0.14) / 0.07) * 0.7;
    const tail = Math.exp(-(e - 0.21) * 3.2);
    return tail < 0.003 ? 0 : tail;
  }

  function clock() {
    return performance.now() / 1000;
  }

  function setView(v, delay) {
    if (state.view === v) return;
    state.view = v;
    state.mixFrom = state.mix;
    state.mixTo = v === 'car' ? 1 : 0;
    state.mixT0 = clock() + (delay || 0);
  }

  function setBusy(on) {
    const want = !!on;
    if (state.busy === want) return;
    state.busy = want;
    state.busyFrom = state.busyMix;
    state.busyTo = want ? 1 : 0;
    state.busyT0 = clock();
  }

  /* Give a panel the floor. `carousel` turns the room so it faces the viewer;
     without it the desk stays as it is and the panel is only lit, which is
     what a single answer deserves. */
  function select(id, opts) {
    if (!SLOTS[id]) return;
    const o = opts || {};
    const k = ringIndex(id);
    const fromDash = state.view === 'dash';
    state.active = id;

    if (o.carousel) {
      if (fromDash) {
        state.pos = k;
        state.target = k;
        setView('car', 0);
      } else {
        state.target = near(k);
      }
      /* The flash is for arriving, so it waits for the turn. From the core
         view that is the whole morph; within the carousel, one step of it. */
      state.flashAt[id] = clock() + (o.delay != null ? o.delay : fromDash ? 1.45 : 0.55);
      return;
    }

    /* Staying put. Line the carousel up anyway, so opening it later shows the
       panel that was last spoken about rather than whatever was centred
       before. On the desk nothing is seen to move, so the ring is simply set;
       a carousel that is already open turns to it like any other step. */
    state.target = near(k);
    if (fromDash) state.pos = state.target;
    state.flashAt[id] = clock() + (o.delay != null ? o.delay : fromDash ? 0.25 : 0.55);
  }

  function release() {
    state.active = null;
    setView('dash');
  }

  function browse(dir) {
    state.target = Math.round(state.target) + dir;
    const id = idAt(state.target);
    state.active = id;
    state.flashAt[id] = clock() + 0.55;
    return id;
  }

  /* ---------- writing to the page ---------- */

  /* Last value written per element, so a still desk does not touch style
     every frame. A write that repeats the same string still invalidates. */
  const painted = Object.create(null);
  function slotFor(key) {
    return painted[key] || (painted[key] = Object.create(null));
  }
  function writeStyle(key, el, prop, value) {
    const slot = slotFor(key);
    if (slot[prop] === value) return;
    slot[prop] = value;
    el.style[prop] = value;
  }
  function writeVar(key, el, name, value) {
    const slot = slotFor(key);
    const prop = 'var:' + name;
    if (slot[prop] === value) return;
    slot[prop] = value;
    el.style.setProperty(name, value);
  }
  function writeAttr(key, el, name, value) {
    const slot = slotFor(key);
    const prop = 'attr:' + name;
    if (slot[prop] === value) return;
    slot[prop] = value;
    if (value == null) el.removeAttribute(name);
    else el.setAttribute(name, value);
  }

  /* ---------- the pager ---------- */

  function panelName(id) {
    const n = nodes();
    const el = n && n.panels[id];
    const h = el && el.querySelector('.panel-title h2');
    return h ? h.textContent.trim().toUpperCase() : '';
  }

  function setSub(text) {
    state.sub = text || '';
  }

  /* Which panel, where it is in the round, and the way to the next one. The
     line under it is the briefing's own count and is empty outside one: the
     way out is a button beside the pager, with its key named on it where there
     is a keyboard, so nothing has to stand in for it. */
  function paintFoot() {
    const n = nodes();
    if (!n || !n.foot) return;
    const car = state.view === 'car';
    writeAttr('foot', n.foot, 'data-on', car || state.active ? '1' : '0');
    writeAttr('foot', n.foot, 'data-view', state.view);
    const id = car ? idAt(state.pos) : state.active;
    const name = id ? panelName(id) : '';
    if (n.label && n.label.textContent !== name) n.label.textContent = name;
    const at = id ? ringIndex(id) : -1;
    const place = at < 0 ? '' : at + 1 + ' / ' + N;
    if (n.place && n.place.textContent !== place) n.place.textContent = place;
    if (n.ticks && state.tick !== at) {
      state.tick = at;
      for (let i = 0; i < n.ticks.children.length; i++) {
        n.ticks.children[i].classList.toggle('on', i === at);
      }
    }
    if (n.sub && n.sub.textContent !== state.sub) n.sub.textContent = state.sub;

    /* What the rest of the page may want to know, said once per change: the
       stylesheet reads the attribute, a script can listen for the event. */
    const said = state.view + ':' + (id || '');
    if (said !== state.said) {
      state.said = said;
      document.documentElement.setAttribute('data-stage', state.view);
      window.dispatchEvent(new CustomEvent('jarvis:stage', { detail: { view: state.view, panel: id || null } }));
    }
  }

  /* ---------- the carousel's measures ---------- */

  /* How far out a panel may stand and still keep its outer edge on the stage.
     Turned towards the viewer, that edge is nearer than the panel's middle and
     so is drawn larger, which is why half its width is not the answer. */
  function reach(limit, width, deg, z) {
    const a = (deg * Math.PI) / 180;
    const edgeZ = z + (width / 2) * Math.sin(a);
    return (limit * (PERSPECTIVE - edgeZ)) / PERSPECTIVE - (width / 2) * Math.cos(a);
  }

  /* One panel at the size it is read at, and a summary of its neighbours
     either side. The sizes follow the root's rem, so a display that sets its
     type larger gets a larger panel from the same numbers; they are even, and
     the positions whole, so the panel being read lands on the pixel grid and
     its type is type rather than a smear of it. */
  function deckFor(w, h, box) {
    const type = document.documentElement.getAttribute('data-type') || '';
    /* The notice that the brain is away hangs under the header, over the top
       of the stage. While it is there the panel being read starts under it. */
    const banner = els && els.banner;
    const hung = !!(banner && !banner.hidden);
    const key = w + 'x' + h + '@' + type + (hung ? '!' : '');
    if (deck && deck.key === key) return deck;
    const r = (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16;
    let head = EDGE;
    if (hung) {
      const top = (box || els.stage.getBoundingClientRect()).top;
      head = Math.max(EDGE, Math.ceil(banner.getBoundingClientRect().bottom - top) + 10);
    }
    const say = Math.max(EDGE, DECK.say * r);
    const maxH = Math.floor((h - head - say) / 2) * 2;
    const fw = even(Math.min(DECK.w * r, w * 0.5));
    const fh = even(Math.max(BASE_H, Math.min(DECK.h * r, maxH)));
    /* A little above the middle: what is said about the panel stands under it. */
    const cy = -Math.round(h * 0.02);
    const sw = even(Math.max(240, Math.min(DECK.sw * r, w * 0.2)));
    /* A summary is a name and one figure, and it ends above the orb's corner. */
    const orbTop = h / 2 - CORNER_UP - (ORB_SIZE * ORB_MINI) / 2;
    const sh = even(Math.max(120, Math.min(DECK.sh * r, fh * 0.5, 2 * (orbTop - EDGE - cy))));
    const edge = w / 2 - 6;
    const x1 = Math.round(Math.min(fw / 2 + DECK.gap + sw / 2, reach(edge, sw, 24, -80)));
    const x2 = Math.round(Math.min(x1 + sw * 0.56, reach(edge, sw, 40, -260)));
    deck = {
      key: key,
      fw: fw,
      fh: fh,
      maxH: Math.max(fh, maxH),
      head: head,
      say: say,
      cy: cy,
      sw: sw,
      sh: sh,
      x1: x1,
      x2: x2,
    };
    return deck;
  }

  /* Where the middle of a panel of this height stands at the centre: the
     usual line, unless the panel has grown too tall to stand on it, the
     notice above has taken the room, or the words below would. Keeping clear
     of what is above wins. */
  function centreY(G, h, height) {
    const lo = G.head + height / 2 - h / 2;
    const hi = h / 2 - G.say - height / 2;
    return Math.max(lo, Math.min(hi, G.cy));
  }

  function fit(id) {
    if (window.LiveBridge && LiveBridge.fitPanel) LiveBridge.fitPanel(id);
  }

  /* Give a panel the face it should wear, at the size that face is laid out
     at. The one at the centre gets back the rows that did not fit on the desk,
     and is measured for the height they need.

     Once per arrival, and in this order: the width and the rows have to be its
     own before the height it needs is the right number. Measuring it every
     frame instead would chase the height just given -- the rows fit, so
     nothing overflows, so the panel shrinks, so they do not fit. This is also
     the only place the stage reads the page back after writing to it. */
  function wear(id, el, face, G, tNow) {
    const key = face === 'centre' ? 'c' + G.fw + 'x' + G.fh + '/' + G.maxH : face === 'side' ? 's' + G.sw + 'x' + G.sh : 'd';
    const changed = state.face[id] !== key;
    if (!changed && !(face === 'centre' && state.stale[id])) {
      state.stale[id] = false;
      return;
    }
    state.face[id] = key;
    state.stale[id] = false;
    const height = face === 'centre' ? G.fh : face === 'side' ? G.sh : BASE_H;
    if (changed) {
      el.classList.toggle('is-centre', face === 'centre');
      el.classList.toggle('is-side', face === 'side');
      writeVar(id, el, '--pw', (face === 'centre' ? G.fw : face === 'side' ? G.sw : BASE_W) + 'px');
      /* A still frame has no clock, and nothing to fade in from. */
      state.facedAt[id] = isFinite(tNow) ? tNow : null;
    }
    writeVar(id, el, '--ph', height + 'px');
    state.laidH[id] = height;
    state.more[id] = 0;
    if (face !== 'centre') return;
    fit(id);
    state.fitted[id] = key;
    const body = els && els.bodies[id];
    const over = body ? Math.max(0, body.scrollHeight - body.clientHeight) : 0;
    const more = Math.min(Math.ceil(over / 2) * 2, G.maxH - G.fh);
    if (!more) return;
    state.more[id] = more;
    state.laidH[id] = height + more;
    writeVar(id, el, '--ph', height + more + 'px');
  }

  const SLOT_IDS = Object.keys(SLOTS);
  const POSE_KEYS = ['x', 'y', 'z', 'ry', 'rx', 'w', 'h', 'o', 'b', 'sat', 'e', 'zi'];
  const poses = Object.create(null);
  function pose(id) {
    return poses[id] || (poses[id] = { dash: {}, car: {}, v: {} });
  }

  function layout(dt, live, w, h, box) {
    const n = nodes();
    if (!n) return;
    const mix = state.mix;
    const G = deckFor(w, h, box);
    const tNow = live ? clock() : Infinity;
    /* Until the desk says it is ready, the boot choreography owns what can be
       seen: each panel fades in one after another. The stage still places them,
       because the fade has to happen in the right spot, but says nothing about
       whether they are visible. */
    const curtain = !document.documentElement.hasAttribute('data-ready');

    /* Core view: the desk shrinks as a whole rather than rearranging, so a
       short window gives a smaller desk and not a different one. The tablet
       panels are wider, so their spread is fitted to the stage instead of
       the full-mode constants. */
    let k0;
    let X;
    let Y;
    if (!TABLET) {
      k0 = Math.min(1, h / 660, w / 1300);
      X = w / 2 - 162 * k0;
      Y = 214 * k0;
    } else {
      const fitH = (h * 0.9) / (BASE_H * 3 + 36);
      const fitW = (w * 0.96) / (BASE_W * 2 + 640);
      k0 = Math.max(0.42, Math.min(1, fitH, fitW));
      const halfW = (BASE_W / 2) * k0;
      const halfH = (BASE_H / 2) * k0;
      const orbR = 260 * Math.min(1, h / 700, w / 1300);
      const minX = halfW + orbR + 24;
      const maxX = Math.max(minX, w / 2 - halfW - 16);
      X = Math.min(maxX, Math.max(minX, w * 0.31));
      const minY = halfH * 2 + 12;
      const maxY = Math.max(minY, h / 2 - halfH - 8);
      Y = Math.min(maxY, Math.max(minY, h * 0.29));
    }

    const centreId = idAt(state.pos);
    const atRest = (mix === 0 || mix === 1) && state.pos === state.target;

    /* The stage is as wide and as tall as the window leaves it, which is
       rarely a whole even number of pixels. The panel at the centre is nudged
       onto the grid by what that leaves over, and the others with it so the
       gaps stay the gaps. */
    const restH = G.fh + (state.more[centreId] || 0);
    let snapX = 0;
    let snapY = 0;
    if (box) {
      const edgeX = box.left + box.width / 2 - G.fw / 2;
      const edgeY = box.top + box.height / 2 + centreY(G, h, restH) - restH / 2;
      snapX = Math.round(edgeX) - edgeX;
      snapY = Math.round(edgeY) - edgeY;
    }

    SLOT_IDS.forEach(function (id) {
      const el = n.panels[id];
      if (!el) return;
      const slot = SLOTS[id];
      const bag = pose(id);
      const dash = bag.dash;
      const car = bag.car;
      const v = bag.v;

      const face = mix > 0.5 ? (id === centreId ? 'centre' : 'side') : 'desk';
      wear(id, el, face, G, tNow);

      /* The extra height is shown eased, so a panel that arrives and finds it
         needs more room opens to it instead of jumping. */
      const want = state.more[id] || 0;
      let grown = state.grown[id] || 0;
      grown = live ? grown + (want - grown) * (1 - Math.exp(-dt * 9)) : want;
      if (Math.abs(want - grown) < 0.5) grown = want;
      state.grown[id] = grown;
      const full = G.fh + grown;

      /* One yaw and one depth for the whole column. The middle row used to
         face the room more than the rows above and below it, so it stuck out
         of the arc. */
      dash.x = slot.side * X;
      dash.y = slot.row * Y;
      dash.z = -48 * k0;
      dash.ry = -slot.side * 22;
      dash.rx = -slot.row * 8;
      dash.w = BASE_W * k0;
      dash.h = BASE_H * k0;
      dash.o = TABLET || !slot.row ? 1 : 0.92;
      dash.b = 1;
      dash.sat = 1;
      dash.e = 0;
      dash.zi = 50;

      let d = ((ringIndex(id) - state.pos) % N + N) % N;
      if (d > N / 2) d -= N;
      const sg = Math.sign(d);
      const a = Math.abs(d);
      const m = Math.min(a, 1);
      const far = clamp01(a - 1);
      const gone = clamp01(a - 2);
      /* One step out a panel is a summary beside the centre; two steps out it
         is a shape behind that one; three, and it is behind the room. Its
         outer edge fades as it goes, so nothing ends at the edge of the stage
         as though the screen had cut it off. The tablet has neither the
         filter nor the mask to spend: its summaries are dimmed by the
         stylesheet, once, and the shape behind them by more of its opacity. */
      const thin = TABLET ? 0.5 : 0.3;
      car.x = sg * (m * G.x1 + far * (G.x2 - G.x1)) + snapX;
      car.y = between(centreY(G, h, full), G.cy, m) + snapY;
      car.z = -(m * 80 + far * 180 + gone * 260);
      car.ry = -sg * (m * 24 + far * 16);
      car.rx = 0;
      car.w = between(G.fw, G.sw, m);
      car.h = between(full, G.sh, m);
      car.o = 1 - far * thin - gone * (1 - thin);
      car.b = 1 - m * 0.28 - far * 0.34;
      car.sat = 1 - m * 0.15 - far * 0.15;
      car.e = m * 0.9;
      car.zi = 100 - Math.round(a * 10);

      for (let i = 0; i < POSE_KEYS.length; i++) {
        const key = POSE_KEYS[i];
        v[key] = between(dash[key], car[key], mix);
      }

      const lit = state.flashAt[id];
      const fe = lit == null ? -1 : tNow - lit;
      const f = flashCurve(fe);

      /* The face is laid out at its own size and never resized on the way:
         what separates that size from the one the panel has reached is made
         up by the scale, so a moving panel costs the browser a transform and
         nothing else. At rest the two are the same and there is no scale.

         The centring comes first, so it is the only step not multiplied by
         the scale that follows it. A turn or a scale of nothing is left out
         altogether: the panel being read is then a box that was moved, which
         is the only kind the browser draws as sharply as one that was not. */
      /* The flash's light may linger; its swell may not. Squared, it is over
         within a second, and the panel being read is a still one again. */
      const beat = f * f;
      const pulse = beat < 0.008 ? 1 : 1 + beat * 0.035;
      const sx = (v.w / (face === 'centre' ? G.fw : face === 'side' ? G.sw : BASE_W)) * pulse;
      const sy = (v.h / state.laidH[id]) * pulse;
      let tf =
        'translate(-50%,-50%)' +
        ' translate3d(' + v.x.toFixed(2) + 'px,' + v.y.toFixed(2) + 'px,' + v.z.toFixed(1) + 'px)';
      if (Math.abs(v.ry) > 0.004 || Math.abs(v.rx) > 0.004) {
        tf += ' rotateY(' + v.ry.toFixed(2) + 'deg) rotateX(' + v.rx.toFixed(2) + 'deg)';
      }
      if (Math.abs(sx - 1) > 0.00004 || Math.abs(sy - 1) > 0.00004) {
        tf += ' scale(' + sx.toFixed(4) + ',' + sy.toFixed(4) + ')';
      }
      writeStyle(id, el, 'transform', tf);
      if (!curtain) {
        writeStyle(id, el, 'opacity', v.o.toFixed(3));
        writeStyle(id, el, 'visibility', v.o < 0.01 ? 'hidden' : 'visible');
      }
      writeStyle(id, el, 'zIndex', String(Math.round(v.zi)));

      /* A filter keeps a filtered layer alive and a mask is another surface to
         draw through. The tablet has neither. */
      if (!TABLET) {
        const bright = v.b * (1 + f * 0.45);
        writeStyle(id, el, 'filter',
          Math.abs(bright - 1) < 0.002 && v.sat > 0.998
            ? ''
            : 'brightness(' + bright.toFixed(3) + ') saturate(' + v.sat.toFixed(3) + ')');
        writeAttr(id, el, 'data-side', v.e > 0.004 ? (sg < 0 ? 'l' : 'r') : null);
        writeVar(id, el, '--edge', v.e.toFixed(3));
      }

      /* A face is changed in one frame, and what is written on it would be
         seen to jump. So the writing fades out as the change comes and in
         again after it, while the glass it is written on never stops moving.
         Out by where the panel is, because that is what says a change is
         coming; in by the clock as well, because a room turning two steps at
         once is past that place before a frame has been drawn there. */
      let ink = smooth(Math.abs(mix - 0.5) / 0.14);
      if (mix > 0.5 && a < 1) ink = Math.min(ink, smooth(Math.abs(a - 0.5) / 0.16));
      if (state.facedAt[id] != null) ink = Math.min(ink, smooth((tNow - state.facedAt[id]) / 0.24));
      /* Two steps out a panel stands behind its neighbour's fading edge, and
         two summaries seen through one another are neither. It is kept as
         glass and nothing else: the round goes on, and that is all it says. */
      if (mix > 0.5) ink = Math.min(ink, 1 - far);
      /* A fade of what is inside a panel is a repaint of the panel for every
         step of it. The tablet gets the two ends and no steps between. */
      if (TABLET) ink = ink < 0.5 ? 0 : 1;
      writeVar(id, el, '--inked', ink > 0.995 ? '' : ink.toFixed(2));

      if (atRest && grown === want && state.fitted[id] !== state.face[id]) {
        state.fitted[id] = state.face[id];
        fit(id);
      }

      /* After the flash has decayed the panel with the floor keeps a low glow,
         so what is being talked about is still marked once the room is still. */
      const held = id === state.active && fe >= 0 ? 0.28 : 0;
      const fl = n.flashes[id];
      if (fl) writeStyle('flash:' + id, fl, 'opacity', Math.max(f, held).toFixed(3));
      const sc = n.scans[id];
      if (sc) {
        const liveScan = fe >= 0 && fe < 0.55;
        const p = liveScan ? Math.max(0, Math.min(1, fe / 0.5)) : 0;
        writeVar('scan:' + id, sc, '--scan', p.toFixed(3));
        writeStyle('scan:' + id, sc, 'opacity', liveScan ? '1' : '0');
      }
    });

    publish(G, h, restH);
  }

  /* The centre panel's measures, for whatever stands around it: the words of a
     turn are as wide as the panel and sit in the gap under it. */
  function publish(G, h, restH) {
    const below = Math.round(h / 2 - (centreY(G, h, restH) + restH / 2));
    const key = G.fw + '/' + restH + '/' + below;
    if (publish.last === key) return;
    publish.last = key;
    const root = document.documentElement.style;
    root.setProperty('--deck-w', G.fw + 'px');
    root.setProperty('--deck-h', restH + 'px');
    root.setProperty('--deck-below', below + 'px');
  }

  /* The orb's whole journey out of the middle, from whichever reason has the
     floor. It ends about a hundred pixels across in the bottom-left corner,
     where it reads as a light left on rather than a thing being used. */
  function layoutOrb(w, h) {
    const n = nodes();
    if (!n || !n.orb) return;
    const e = smooth(Math.max(state.mix, state.busyMix));
    /* Sized from the room left over, with the state line under it counted in:
       the orb may fill the stage, but not at the price of its own caption. */
    const rest = Math.min(1, h / 700, w / 1300);
    const s = rest + (ORB_MINI - rest) * e;
    const tx = (CORNER_X - w / 2) * e;
    const ty = (h / 2 - CORNER_UP) * e;
    writeStyle('orb', n.orb, 'transform',
      'translate(' + tx.toFixed(1) + 'px,' + ty.toFixed(1) + 'px) scale(' + s.toFixed(4) + ')');
    /* Reachable wherever it stands: the swarm is turned by hand, and the middle
       of the stage is empty anyway. */
    writeStyle('orb', n.orb, 'pointerEvents', 'auto');
    if (n.dock) {
      /* The dock travels with the orb but is not scaled, so the state line and
         the pack strip stay readable in the corner. Under the orb while it is
         in the middle and centred on it; beside the orb once it is in the
         corner and anchored by its left edge, or a strip of pack cards would
         run off the stage rather than into the room. */
      const dx = tx - 56 * e;
      const dy = ty + (280 * rest + 18) * (1 - e) + 64 * e;
      writeStyle('dock', n.dock, 'transform',
        'translate(' + (-50 + 50 * e).toFixed(1) + '%,0)' +
        ' translate(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px)');
      const mini = e > 0.6 ? '1' : '0';
      if (n.dock.getAttribute('data-mini') !== mini) {
        n.dock.setAttribute('data-mini', mini);
        paintChip();
      }
    }
  }

  /* ---------- the sessions chip ---------- */

  /* With the orb in the corner there is no orbit left to draw sessions on, so
     they fold into one line beside it. The agents layer says what the line is
     (JarvisAgents.summary) and when it has changed (jarvis:agents); this file
     only knows where the corner is. Without that layer there is no chip. */
  function paintChip() {
    const n = nodes();
    if (!n || !n.dock) return;
    const agents = window.JarvisAgents;
    const sum = agents && typeof agents.summary === 'function' ? agents.summary() : null;
    const on = !!(sum && sum.count > 0 && sum.label && n.dock.getAttribute('data-mini') === '1');
    if (!n.chip) {
      if (!on) return;
      n.chip = document.createElement('div');
      n.chip.id = 'stage-chip';
      n.chip.className = 'stage-chip';
      n.chip.appendChild(document.createElement('span')).className = 'chip-dot';
      n.chip.appendChild(document.createElement('span')).className = 'chip-line';
      const label = n.dock.querySelector('.orb-label');
      n.dock.insertBefore(n.chip, label ? label.nextSibling : n.dock.firstChild);
    }
    n.chip.hidden = !on;
    if (!on) return;
    n.chip.setAttribute('data-waiting', sum.waiting > 0 ? '1' : '0');
    const line = n.chip.querySelector('.chip-line');
    if (line.textContent !== sum.label) line.textContent = sum.label;
  }

  function frame(t, animate) {
    if (!enabled()) return;
    const live = animate !== false;
    const wall = clock();
    state.mix = live
      ? state.mixFrom + (state.mixTo - state.mixFrom) * smooth((wall - state.mixT0) / (VIEW_MS / 1000))
      : state.mixTo;
    state.busyMix = live
      ? state.busyFrom + (state.busyTo - state.busyFrom) * smooth((wall - state.busyT0) / (BUSY_MS / 1000))
      : state.busyTo;

    let dt = 0;
    if (live) {
      dt = Math.min(0.05, Math.max(0, t - (frame.last == null ? t : frame.last)));
      frame.last = t;
      state.pos += (state.target - state.pos) * (1 - Math.exp(-dt * 7));
      if (Math.abs(state.target - state.pos) < 0.0005) state.pos = state.target;
    } else {
      state.pos = state.target;
    }

    /* Measured once, before any write, so the panel styles below do not force
       a layout just to be read back. Where the stage stands only matters to
       the carousel, which is put on the pixel grid; the desk is not asked. */
    const n = nodes();
    if (!n) return;
    const w = n.stage.clientWidth;
    const h = n.stage.clientHeight;
    const box = state.mix > 0 ? n.stage.getBoundingClientRect() : null;
    layout(dt, live, w, h, box);
    layoutOrb(w, h);
    paintFoot();
  }

  /* Hand the stage back the panels it borrowed, for the stacked layout and for
     a window that was narrowed while a panel had the floor. */
  function reset() {
    const n = nodes();
    if (!n) return;
    Object.keys(n.panels).forEach(function (id) {
      const el = n.panels[id];
      el.style.transform = '';
      el.style.opacity = '';
      el.style.visibility = '';
      el.style.zIndex = '';
      el.style.filter = '';
      el.style.removeProperty('--pw');
      el.style.removeProperty('--ph');
      el.style.removeProperty('--edge');
      el.style.removeProperty('--inked');
      el.removeAttribute('data-side');
      el.classList.remove('is-centre', 'is-side');
      const fl = n.flashes[id];
      if (fl) fl.style.opacity = '0';
    });
    ['face', 'facedAt', 'laidH', 'more', 'grown', 'fitted', 'stale'].forEach(function (key) {
      state[key] = Object.create(null);
    });
    state.tick = -1;
    state.said = '';
    deck = null;
    publish.last = '';
    Object.keys(painted).forEach(function (k) { delete painted[k]; });
    const root = document.documentElement;
    root.removeAttribute('data-stage');
    root.style.removeProperty('--deck-w');
    root.style.removeProperty('--deck-h');
    root.style.removeProperty('--deck-below');
    if (n.orb) {
      n.orb.style.transform = '';
      n.orb.style.pointerEvents = '';
    }
    if (n.dock) {
      n.dock.style.transform = '';
      n.dock.setAttribute('data-mini', '0');
    }
    if (n.chip) n.chip.hidden = true;
    if (n.foot) {
      n.foot.setAttribute('data-on', '0');
      n.foot.removeAttribute('data-view');
      if (n.ticks) {
        for (let i = 0; i < n.ticks.children.length; i++) n.ticks.children[i].classList.remove('on');
      }
    }
  }

  window.addEventListener('resize', function () {
    els = null;
    if (!enabled()) reset();
  });
  window.addEventListener('jarvis:agents', paintChip);

  window.JarvisStage = {
    frame: frame,
    enabled: enabled,
    has: function (id) {
      return !!SLOTS[id];
    },
    select: select,
    release: release,
    browse: browse,
    setView: setView,
    setBusy: setBusy,
    setSub: setSub,
    reset: reset,
    view: function () {
      return state.view;
    },
    active: function () {
      return state.active;
    },
    centre: function () {
      return idAt(state.pos);
    },
    order: RING.slice(),
  };
})();
