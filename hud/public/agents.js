/* Coding agents around the orb.

   A pack that watches the coding sessions on a workstation publishes them on
   the `agents` topic: who is busy, who is waiting for an answer, who is done,
   and where two of them work on the same file. This draws that in two places.
   Around the orb, each session is a small orb of its own on an orbit, placed
   by what it is doing; one that waits for the user leaves the orbit and comes
   to the front, orange. Under the orb, one panel lists them and shows the one
   selected, with the button that brings its window to the front -- which is
   the only thing this file ever asks the brain to do, through `pack_action`.

   Nothing is drawn until a reading arrives, so a deployment without the pack
   looks exactly as it did. Keys: 1-9 select, Enter brings the selected window
   to the front, G selects the session that has waited longest and does the
   same. */
(function () {
  'use strict';

  const TOPIC = 'agents';
  /* Where on the orbit each kind of work sits; the front (pi/2) stays free for
     the sessions that wait for the user. */
  /* Sessions sit on the two sides of the orbit, where it runs beside the orb
     rather than behind or across it: a session is never hidden by the orb.
     Busy ones grouped by what they do, idle ones last, as dots. */
  const ARC = ['read', 'write', 'think', 'term', 'web'];
  const ACT_LABEL = { think: 'thinking', read: 'reading', write: 'writing', term: 'terminal', web: 'web' };
  const SPEED = { think: 'slow', write: 'fast', term: 'fast' };
  const HOST_LABEL = { desktop: 'desktop app', terminal: 'terminal', tmux: 'tmux', background: 'background', runner: 'runner' };
  const WAIT_LABEL = { permission: 'waits for approval', question: 'asks a question', plan: 'plan ready' };
  const WAIT_SHORT = { permission: 'waiting', question: 'question', plan: 'plan' };
  /* From this many sessions on, busy ones on the orbit become dots, so the
     ones that need the user keep their names. */
  const DOTS_FROM = 8;
  const ROWS = 7;
  const ROW_HEIGHT = 22;
  const TAU = Math.PI * 2;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');

  let link = null;
  let pack = '';
  let agents = [];
  let laps = [];
  let clockOffset = 0;
  let selectedId = null;
  let built = false;
  let layer, svg, panel, pill, toast;
  const tokens = new Map();
  const positions = new Map();
  let frameQueued = false;

  const t = (text) => (window.JarvisI18n ? window.JarvisI18n.t(text) : text);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const mmss = (ms) => {
    const s = Math.max(0, Math.floor(ms / 1000));
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  };
  const now = () => Date.now() - clockOffset;
  const shown = () => agents.filter((a) => !a.quiet);
  const waiting = () => agents.filter((a) => a.state === 'wait').sort((x, y) => (x.waitSince || 0) - (y.waitSince || 0));
  const forYou = (a) => a.state === 'wait' || a.state === 'done';
  const actOf = (a) => (ARC.indexOf(a.act) >= 0 ? a.act : 'think');
  const selected = () => agents.find((a) => a.id === selectedId) || waiting()[0] || shown()[0] || null;
  /* The panel's order: the active ones, then the ones folded away as quiet,
     so that everything the panel counts can also be found in it. */
  const inPanel = () => [...shown(), ...agents.filter((a) => a.quiet)];
  const lapOf = (a) => laps.find((l) => l.a === a.id || l.b === a.id) || null;
  const byId = (id) => agents.find((a) => a.id === id) || null;

  function stateLine(a) {
    if (a.state === 'wait') return t(WAIT_LABEL[a.waitKind] || 'waits for approval');
    if (a.state === 'done') return t('done · your turn');
    if (a.state === 'idle') return t('idle');
    return t(ACT_LABEL[actOf(a)]);
  }
  function stateShort(a) {
    if (a.state === 'wait') return t(WAIT_SHORT[a.waitKind] || 'waiting') + ' ' + mmss(now() - (a.waitSince || now()));
    if (a.state === 'done') return t('done');
    if (a.state === 'idle') return t('idle');
    return t(ACT_LABEL[actOf(a)]);
  }
  const where = (a) => [a.repo, a.branch].filter(Boolean).join(' · ') || t('no repository');
  const titleOf = (a) => (typeof a.title === 'string' ? a.title : '');
  const hostLine = (a) => t(HOST_LABEL[a.host] || 'session') + (a.os === 'wsl' ? ' (WSL)' : '');

  /* Elements are made once and then only changed: a panel rebuilt on every
     reading would swallow a click that lands between mousedown and mouseup. */
  function el(tag, cls, parent) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (parent) parent.appendChild(node);
    return node;
  }
  function setText(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }
  function setClass(node, cls) {
    if (node.className !== cls) node.className = cls;
  }

  /* A small orb: three rings and a core, coloured by state. */
  function makeOrb(parent) {
    const orb = el('span', 'ag-orb', parent);
    orb.setAttribute('aria-hidden', 'true');
    el('i', 'r', orb);
    el('i', 'r r2', orb);
    el('i', 'c', orb);
    return orb;
  }
  function styleOrb(orb, a, size) {
    const speed = a.state === 'busy' ? SPEED[actOf(a)] || '' : '';
    setClass(orb, ('ag-orb ' + a.state + ' ' + speed).trim());
    const s = size + 'px';
    if (orb.style.getPropertyValue('--s') !== s) orb.style.setProperty('--s', s);
  }

  /* ---------- building the layer, once a reading has arrived ---------- */
  function build() {
    if (built) return;
    built = true;
    layer = document.createElement('div');
    layer.id = 'ag-layer';
    layer.setAttribute('aria-hidden', 'true');
    layer.innerHTML = '<svg id="ag-svg"></svg>';
    document.body.appendChild(layer);
    svg = layer.querySelector('svg');

    panel = document.createElement('section');
    panel.id = 'ag-panel';
    panel.className = 'ag-panel';
    panel.setAttribute('aria-label', 'Agents');
    document.body.appendChild(panel);
    narrow.addEventListener('change', dockPanel);
    dockPanel();

    toast = document.createElement('div');
    toast.id = 'ag-toast';
    toast.setAttribute('role', 'status');
    document.body.appendChild(toast);

    const pills = document.querySelector('.status-pills');
    if (pills) {
      pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'pill ag-pill';
      pill.innerHTML = '<span class="dot"></span><span class="ag-pill-t"></span>';
      pills.appendChild(pill);
    }

    document.addEventListener('click', onClick, true);
    document.addEventListener('dblclick', onDoubleClick);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('jarvis:ui-lang', render);
    setInterval(() => { if (waiting().length) render(); }, 1000);
  }

  /* ---------- a new reading ---------- */
  function apply(fromPack, data) {
    if (!data || !Array.isArray(data.agents)) return;
    const before = new Map(agents.map((a) => [a.id, a.state]));
    pack = String(fromPack || pack);
    agents = data.agents.filter((a) => a && typeof a.id === 'string');
    laps = Array.isArray(data.laps) ? data.laps : [];
    if (typeof data.now === 'number') clockOffset = Date.now() - data.now;
    if (agents.length === 0 && !built) return;
    build();
    if (agents.some((a) => a.state === 'wait' && before.has(a.id) && before.get(a.id) !== 'wait')) chime();
    for (const id of [...tokens.keys()]) {
      if (!byId(id)) { tokens.get(id).remove(); tokens.delete(id); positions.delete(id); }
    }
    render();
    queueFrame();
  }

  /* ---------- the panel, the pill and the tokens' contents ---------- */
  function render() {
    if (!built) return;
    const w = waiting();
    const list = shown();
    document.documentElement.classList.toggle('ag-wait', w.length > 0);
    document.documentElement.classList.toggle('ag-on', agents.length > 0);

    if (pill) {
      pill.classList.toggle('wait', w.length > 0);
      pill.hidden = agents.length === 0;
      const text = w.length > 0
        ? w.length + ' ' + t(w.length === 1 ? 'agent waiting' : 'agents waiting')
        : list.length + ' ' + t(list.length === 1 ? 'agent' : 'agents');
      const label = pill.querySelector('.ag-pill-t');
      if (label && label.textContent !== text) label.textContent = text;
    }

    const dots = list.length >= DOTS_FROM;
    for (const a of list) {
      let tok = tokens.get(a.id);
      if (!tok) {
        tok = el('button', 'ag-tok', layer);
        tok.type = 'button';
        tok.dataset.ag = a.id;
        tok.tabIndex = -1;
        tok._orb = makeOrb(tok);
        tok._name = el('b', '', tok);
        tok._line = el('span', 'ag-line', tok);
        tokens.set(a.id, tok);
      }
      const dot = a.id !== selectedId && (a.state === 'idle' || (dots && a.state === 'busy'));
      setClass(tok, 'ag-tok ' + a.state + (a.id === (selected() || {}).id ? ' sel' : '') + (dot ? ' dot' : ''));
      styleOrb(tok._orb, a, dot ? 12 : narrow.matches ? (a.state === 'busy' ? 20 : 24) : (a.state === 'busy' ? 26 : 32));
      setText(tok._name, a.callsign);
      setText(tok._line, a.state === 'busy' && a.tool ? stateLine(a) + ' · ' + a.tool : stateLine(a));
    }
    for (const [id, el] of tokens) {
      const a = byId(id);
      if (!a || a.quiet) el.hidden = true; else el.hidden = false;
    }

    renderPanel();
  }

  /* The panel's parts, made once. */
  let parts = null;
  function panelParts() {
    if (parts) return parts;
    const title = el('div', 'ag-title', panel);
    const h2 = el('h2', '', title);
    const em = el('em', '', title);
    const count = el('span', '', em);
    em.appendChild(document.createTextNode(' · '));
    setText(el('span', 'ag-keys', em), '1–9 · ↵ · G');
    const grid = el('div', 'ag-grid', panel);
    const col = el('div', 'ag-col', grid);
    const list = el('ul', 'ag-list', col);
    const more = el('button', 'ag-more', col);
    more.type = 'button';
    more.hidden = true;
    list.addEventListener('scroll', updateMore, { passive: true });
    more.addEventListener('click', () => list.scrollBy({ top: list.clientHeight, behavior: still.matches ? 'auto' : 'smooth' }));
    const det = el('div', 'ag-det', grid);
    parts = {
      h2, count, list, more, rows: [], det,
      h3: el('h3', '', det),
      ti: el('div', 'ti', det),
      wh: el('div', 'wh', det),
      code: el('code', '', det),
      lap: el('div', 'lapw', det),
      button: el('button', 'ag-btn', det),
    };
    parts.button.type = 'button';
    return parts;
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
      const mid = el('span', 'wr', button);
      p.rows[i] = { li, button, key, name, title: el('span', 'ti', mid), repo: el('span', 'rp', mid), state: el('span', 'st', button) };
    }
    return p.rows[i];
  }

  function renderPanel() {
    const list = shown();
    const quiet = agents.length - list.length;
    const sel = selected();
    if (sel && selectedId === null) selectedId = sel.id;
    panel.hidden = agents.length === 0;
    const p = panelParts();
    const rows = inPanel();

    setText(p.h2, t('Agents'));
    setText(p.count, list.length + ' ' + t(list.length === 1 ? 'session' : 'sessions') + ' · ' + waiting().length + ' ' + t('waiting') +
      (quiet > 0 ? ' · ' + quiet + ' ' + t('folded') : ''));

    rows.forEach((a, i) => {
      const r = row(i);
      if (r.li.parentElement !== p.list || p.list.children[i] !== r.li) p.list.insertBefore(r.li, p.list.children[i] || null);
      setClass(r.button, 'ag-row ' + a.state + (a.quiet ? ' quiet' : '') + (lapOf(a) ? ' lap' : '') + (sel && a.id === sel.id ? ' sel' : ''));
      r.button.dataset.ag = a.id;
      setText(r.key, i < 9 ? String(i + 1) : '');
      setText(r.name, a.callsign);
      setText(r.title, titleOf(a));
      r.title.hidden = titleOf(a) === '';
      setText(r.repo, (lapOf(a) ? '▲ ' : '') + (a.repo || t('no repository')));
      setText(r.state, a.quiet ? t('folded') : stateShort(a));
    });
    for (let i = rows.length; i < p.rows.length; i++) p.rows[i].li.remove();
    // The list scrolls; this many rows fit before it does.
    const height = rowsFit * ROW_HEIGHT + 'px';
    if (p.list.style.maxHeight !== height) p.list.style.maxHeight = height;
    updateMore();

    p.det.hidden = !sel;
    if (!sel) return;
    const lap = lapOf(sel);
    const other = lap ? byId(lap.a === sel.id ? lap.b : lap.a) : null;
    setClass(p.det, 'ag-det ' + sel.state);
    setText(p.h3, sel.callsign + ' · ' + hostLine(sel));
    setText(p.ti, titleOf(sel));
    p.ti.hidden = titleOf(sel) === '';
    setText(p.wh, where(sel));
    setText(p.code, (sel.state === 'wait' ? '▲ ' : '') + stateLine(sel) + (sel.tool ? ' · ' + sel.tool : ''));
    p.lap.hidden = !other;
    if (other) setText(p.lap, '▲ ' + t('Overlap') + ': ' + other.callsign + (lap.file ? ' · ' + lap.file : ''));
    setClass(p.button, 'ag-btn' + (sel.state === 'wait' ? ' wait' : ''));
    p.button.dataset.open = sel.id;
    p.button.disabled = sel.canFocus === false;
    if (sel.canFocus === false) p.button.title = t('Type once in that session first');
    else p.button.removeAttribute('title');
    setText(p.button, '↵ ' + t('To window'));
  }

  /* "+N more" counts the rows below the visible part of the list, and
     scrolls to them; nothing is counted that cannot be reached. */
  function updateMore() {
    if (!parts) return;
    const { list, more } = parts;
    const bottom = list.scrollTop + list.clientHeight + 1;
    let below = 0;
    for (const li of list.children) if (li.offsetTop + li.offsetHeight > bottom) below++;
    more.hidden = below === 0;
    if (below > 0) setText(more, '+ ' + below + ' ' + t('more'));
  }

  /* ---------- the orbit, every frame while something moves ---------- */
  function queueFrame() {
    if (frameQueued || !built) return;
    frameQueued = true;
    requestAnimationFrame(frame);
  }

  function goal(a, g, list) {
    if (forYou(a)) {
      // In front, beside the orb's own state line rather than over it: the
      // first to the left of it, the next to the right, and outwards from there.
      const i = list.filter(forYou).indexOf(a);
      const side = i % 2 === 0 ? -1 : 1;
      const step = Math.floor(i / 2);
      const reach = narrow.matches ? 24 + step * 34 : 56 + step * 96;
      return { free: true, x: g.cx + side * (g.half + reach), y: g.front };
    }
    // Alternately right and left, each side filled from the front upwards,
    // within the part of the orbit that is clear of the orb.
    const line = onArc(list);
    const i = line.indexOf(a);
    const right = i % 2 === 0;
    const n = right ? Math.ceil(line.length / 2) : Math.floor(line.length / 2);
    const j = Math.floor(i / 2);
    const step = (2 * g.side) / n;
    // A crowded side staggers its names over a second, slightly wider lane,
    // as far as the screen allows; on a narrow screen there are only dots.
    const lane = !narrow.matches && n > 3 && j % 2 === 1 ? Math.min(1.12, g.edge / g.rx) : 1;
    const t = right ? g.side - (j + 0.5) * step : Math.PI - g.side + (j + 0.5) * step;
    return { t, rx: g.rx * lane, ry: g.ry * lane };
  }

  function onArc(list) {
    const busy = ARC.flatMap((act) => list.filter((x) => x.state === 'busy' && actOf(x) === act));
    return [...busy, ...list.filter((x) => x.state === 'idle')];
  }

  /* An angle on the orbit, kept between the back (-90 degrees) and once round:
     moving from one side to the other then always passes in front of the orb. */
  function around(t) {
    let x = t % TAU;
    if (x <= -Math.PI / 2) x += TAU;
    if (x > 1.5 * Math.PI) x -= TAU;
    return x;
  }

  function frame(time) {
    frameQueued = false;
    const orb = document.getElementById('orb');
    const list = shown();
    if (!orb || list.length === 0 || document.hidden) {
      if (svg) svg.innerHTML = '';
      return;
    }
    const box = orb.getBoundingClientRect();
    if (box.width < 40) { svg.innerHTML = ''; queueLater(); return; }
    const dock = document.querySelector('.orb-label');
    const label = dock ? dock.getBoundingClientRect() : null;
    const cx = box.left + box.width / 2;
    // Never wider than the screen: on a phone the orb fills it already.
    // The visible sphere is a little smaller than the orb's box. The orbit is
    // wide enough to leave room beside it, but never wider than the screen.
    const sphere = box.width * 0.46;
    const rx = Math.min(Math.max(box.width * 0.62, sphere * 1.6), cx - 20, window.innerWidth - cx - 20);
    const g = {
      cx,
      cy: box.top + box.height / 2,
      rx,
      ry: rx * 0.44,
      edge: Math.min(cx - 16, window.innerWidth - cx - 16),
      // How far up and down a side reaches while staying clear of the sphere.
      side: Math.max(0.25, Math.acos(Math.min(0.97, (sphere + 14) / rx))),
      half: label && label.width > 0 ? label.width / 2 : 90,
      front: label && label.height > 0 ? label.top - 2 : box.bottom,
    };
    placePanel(label);
    const snap = still.matches;
    const out = [];
    out.push('<defs><linearGradient id="ag-grad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="hsl(200,100%,75%)" stop-opacity=".08"/>' +
      '<stop offset="1" stop-color="hsl(200,100%,75%)" stop-opacity=".45"/></linearGradient></defs>');
    out.push('<ellipse cx="' + g.cx + '" cy="' + g.cy + '" rx="' + g.rx + '" ry="' + g.ry + '" fill="none" stroke="url(#ag-grad)" stroke-width="1.2"/>');
    out.push('<ellipse cx="' + g.cx + '" cy="' + g.cy + '" rx="' + g.rx * 1.1 + '" ry="' + g.ry * 1.1 + '" fill="none" stroke="url(#ag-grad)" stroke-dasharray="2 7"/>');
    const near = list.filter(forYou).length;
    if (near > 0 && !narrow.matches) {
      const caption = esc(t('For you').toUpperCase());
      out.push('<text class="near" x="' + (g.cx - g.half - 56) + '" y="' + (g.front - 26) + '" text-anchor="middle">' + caption + '</text>');
      if (near > 1) out.push('<text class="near" x="' + (g.cx + g.half + 56) + '" y="' + (g.front - 26) + '" text-anchor="middle">' + caption + '</text>');
    }

    let moving = false;
    list.forEach((a, index) => {
      const q = goal(a, g, list);
      let p = positions.get(a.id);
      if (!p) {
        p = q.free ? { mode: 'free', x: q.x - g.cx, y: q.y - g.cy, sx: q.x, sy: q.y } : { mode: 'polar', t: q.t, rx: q.rx, ry: q.ry, sx: 0, sy: 0 };
        positions.set(a.id, p);
      }
      const ease = snap ? 1 : 0.06;
      if (q.free) {
        // Kept relative to the orb, like the orbit is: when the page scrolls
        // the token goes along at once instead of drifting after it.
        const qx = q.x - g.cx, qy = q.y - g.cy;
        if (p.mode !== 'free') { p.mode = 'free'; p.x = p.sx - g.cx; p.y = p.sy - g.cy; }
        p.x += (qx - p.x) * ease;
        p.y += (qy - p.y) * ease;
        p.sx = g.cx + p.x; p.sy = g.cy + p.y; p.depth = 1;
        if (Math.abs(qx - p.x) + Math.abs(qy - p.y) > 0.5) moving = true;
      } else {
        if (p.mode !== 'polar') {
          p.mode = 'polar';
          p.t = around(Math.atan2((p.sy - g.cy) / (q.ry / q.rx), p.sx - g.cx));
          p.rx = Math.hypot(p.sx - g.cx, (p.sy - g.cy) * q.rx / q.ry);
          p.ry = p.rx * q.ry / q.rx;
        }
        const d = around(q.t) - around(p.t);
        p.t = around(p.t) + d * (snap ? 1 : 0.045);
        p.rx += (q.rx - p.rx) * ease;
        p.ry += (q.ry - p.ry) * ease;
        p.sx = g.cx + p.rx * Math.cos(p.t);
        p.sy = g.cy + p.ry * Math.sin(p.t);
        // Front half only, so nearer the sides is only a little further away.
        p.depth = 1;
        if (Math.abs(d) > 0.002 || Math.abs(q.rx - p.rx) > 0.5) moving = true;
      }
      const bob = a.state === 'busy' && !snap ? Math.sin(time / 700 + index * 1.7) * 2.5 : 0;
      if (bob !== 0) moving = true;
      p.by = p.sy + bob;
      const el = tokens.get(a.id);
      if (el) {
        el.style.transform = 'translate(' + p.sx + 'px,' + p.by + 'px) translate(-50%,-14px) scale(' + (0.78 + 0.22 * p.depth) + ')';
        el.style.opacity = String(0.5 + 0.5 * p.depth);
        el.style.zIndex = String(Math.round(p.depth * 100));
      }
    });

    for (const lap of laps) {
      const p = positions.get(lap.a);
      const q = positions.get(lap.b);
      if (!p || !q || !byId(lap.a) || !byId(lap.b) || byId(lap.a).quiet || byId(lap.b).quiet) continue;
      const mx = (p.sx + q.sx) / 2, my = (p.by + q.by) / 2, dx = q.sx - p.sx, dy = q.by - p.by, dl = Math.hypot(dx, dy) || 1;
      let nx = -dy / dl, ny = dx / dl;
      if (nx * (g.cx - mx) + ny * (g.cy - my) > 0) { nx = -nx; ny = -ny; }
      const bend = Math.max(36, dl * 0.4), c1 = mx + nx * bend, c2 = my + ny * bend;
      out.push('<path class="lap" d="M' + p.sx + ',' + p.by + ' Q' + c1 + ',' + c2 + ' ' + q.sx + ',' + q.by + '"/>');
      out.push('<text class="lap" x="' + ((mx + c1) / 2 + nx * 12) + '" y="' + ((my + c2) / 2 + ny * 12) + '" text-anchor="middle">' +
        esc(t('Overlap').toUpperCase()) + (lap.file ? ' · ' + esc(lap.file) : '') + '</text>');
    }
    svg.innerHTML = out.join('');

    // The orb itself moves (the stage tilts, the dock slides), so keep
    // following it while anything is on the orbit; slowly when nothing moves.
    if (moving) queueFrame(); else queueLater();
  }

  /* Below the 3D stage the desk is one column that scrolls, and a panel fixed
     to the bottom would cover it: there the panel joins the column, straight
     under the orb. */
  const narrow = window.matchMedia('(max-width: 1100px)');
  function dockPanel() {
    const stage = document.querySelector('.stage');
    const orbWrap = document.querySelector('.orb-wrap');
    if (narrow.matches && stage && orbWrap) {
      if (panel.parentElement !== stage) orbWrap.after(panel);
      panel.classList.add('in-flow');
    } else {
      if (panel.parentElement !== document.body) document.body.appendChild(panel);
      panel.classList.remove('in-flow');
    }
    panelTop = -1;
    panel.style.top = '';
    panel.style.maxHeight = '';
    if (agents.length > 0) render();
    queueFrame();
  }

  /* The panel starts under the orb's state line and ends above the command
     bar; how many rows fit follows from that, and the rest is "+ N more". */
  let rowsFit = ROWS;
  let panelTop = -1;
  function placePanel(label) {
    if (!panel || panel.hidden) return;
    if (narrow.matches || !label || label.height === 0) {
      if (panelTop !== -1) { panelTop = -1; panel.style.top = ''; panel.style.maxHeight = ''; }
      if (narrow.matches && rowsFit !== ROWS) { rowsFit = ROWS; renderPanel(); }
      return;
    }
    const bottom = 64;
    let top = Math.round(label.bottom + 10);
    const room = window.innerHeight - bottom - top;
    if (room < 140) top = window.innerHeight - bottom - 140;
    if (top !== panelTop) {
      panelTop = top;
      panel.style.top = top + 'px';
      panel.style.maxHeight = (window.innerHeight - bottom - top) + 'px';
    }
    const fit = Math.max(3, Math.min(ROWS, Math.floor((window.innerHeight - bottom - top - 62) / 22)));
    if (fit !== rowsFit) { rowsFit = fit; renderPanel(); }
  }

  let later = 0;
  function queueLater() {
    clearTimeout(later);
    later = setTimeout(queueFrame, 250);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) queueFrame(); });
  window.addEventListener('resize', queueFrame);
  window.addEventListener('scroll', queueFrame, { passive: true });

  /* ---------- a soft chime when a session starts waiting ---------- */
  let audio = null;
  const unlock = () => { if (!audio) { try { audio = new AudioContext(); } catch (e) { audio = null; } } };
  window.addEventListener('pointerdown', unlock, { once: true });
  window.addEventListener('keydown', unlock, { once: true });
  function chime() {
    if (!audio || document.documentElement.dataset.voice === 'speaking') return;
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
    if (!toast) return;
    toast.textContent = text;
    toast.classList.add('on');
    clearTimeout(say.timer);
    say.timer = setTimeout(() => toast.classList.remove('on'), 2800);
  }

  function open(a) {
    if (!a) return;
    if (a.canFocus === false) { say(t('Type once in that session first')); return; }
    if (!link || typeof link.packAction !== 'function') { say(t('Brain offline')); return; }
    say('→ ' + a.callsign);
    link.packAction(pack, 'focus', a.id).then((result) => {
      say(result.ok ? '→ ' + a.callsign + ' · ' + t('in front') : a.callsign + ': ' + (result.message || t('That did not work.')));
    });
  }

  function select(a) {
    if (!a) return;
    selectedId = a.id;
    render();
    queueFrame();
    const r = parts && parts.rows.find((x) => x.button.dataset.ag === a.id && x.li.isConnected);
    if (r) r.li.scrollIntoView({ block: 'nearest' });
  }

  function onClick(e) {
    if (!built) return;
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;
    const button = target.closest('[data-open]');
    if (button && panel.contains(button)) { open(byId(button.dataset.open)); return; }
    const hit = target.closest('[data-ag]');
    if (hit && (panel.contains(hit) || layer.contains(hit))) { select(byId(hit.dataset.ag)); return; }
    if (pill && pill.contains(target)) select(waiting()[0] || selected());
  }

  function onDoubleClick(e) {
    const hit = e.target instanceof Element ? e.target.closest('[data-ag]') : null;
    if (hit && (panel.contains(hit) || layer.contains(hit))) open(byId(hit.dataset.ag));
  }

  function onKey(e) {
    if (!built || agents.length === 0 || e.ctrlKey || e.metaKey || e.altKey) return;
    const el = e.target;
    if (el && (/^(input|textarea|select)$/i.test(el.tagName) || el.isContentEditable)) return;
    const list = inPanel().slice(0, 9);
    const n = Number.parseInt(e.key, 10);
    let used = true;
    if (n >= 1 && n <= list.length) select(list[n - 1]);
    else if (e.key === 'Enter' && !(el && /^(button|a)$/i.test(el.tagName))) open(selected());
    else if (e.key === 'g' || e.key === 'G') {
      const first = waiting()[0];
      if (first) { select(first); open(first); } else used = false;
    } else used = false;
    if (used) { e.preventDefault(); e.stopImmediatePropagation(); }
  }

  window.JarvisAgents = {
    /** Listens to a CoreLink for readings on the agents topic. */
    wire(l) {
      link = l;
      if (l && typeof l.onLive === 'function') {
        l.onLive((m) => { if (m && m.topic === TOPIC) apply(m.pack, m.data); });
      }
    },
    /** Test hook: draw a reading without a brain. */
    _apply: apply,
  };
})();
