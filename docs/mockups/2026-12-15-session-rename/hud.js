// The mockup's behaviour: made-up sessions, the menu, renaming, the model list.
'use strict';
(function () {
  const sessions = [
    { id: 'a1', cs: 'MIRA', ti: 'Factuurexport naar CSV voor de maandafsluiting', rp: 'ledger', br: 'export-csv', tok: 84213, win: 1000000, cap: 650000, model: 'Opus 5.5', st: 'busy', act: 'terminal', host: 'terminal (WSL)' },
    { id: 'a2', cs: 'ORION', ti: 'HUD: rechtsklikmenu', rp: 'jarvis-core', br: 'session-rename', tok: 212480, win: 1000000, cap: 650000, model: 'Opus 5.5', st: 'busy', act: 'denkt', host: 'desktop-app' },
    { id: 'a3', cs: 'CAPELLA', ti: 'Onderzoek naar compute-geschiktheid van de nieuwe server', rp: '', tok: 31022, win: 200000, cap: 167000, model: 'Sonnet 5.5', st: 'done', act: 'klaar', host: 'desktop-app' },
    { id: 'a4', cs: 'ANTARES', ti: 'PR-watch', rp: 'orbit-ui', br: 'main', tok: 9310, win: 200000, cap: 167000, model: 'Haiku 5.5', st: 'done', act: 'klaar', host: 'terminal (Windows)' },
    { id: 'a5', cs: 'VEGA', ti: 'Logging voor de importjob en een retry bij time-outs', rp: '', tok: 147600, win: 200000, cap: 167000, model: 'Sonnet 5.5', st: 'done', act: 'klaar', host: 'desktop-app' },
    { id: 'a6', cs: 'RIGEL', ti: 'Pack voor servicemeldingen', rp: 'notify-pack', br: 'main', tok: 128400, win: 1000000, cap: 650000, model: 'Opus 5.5', st: 'done', act: 'klaar', host: 'desktop-app' },
    { id: 'a7', cs: 'ALTAIR', ti: 'Dependency-updates automatisch mergen', rp: 'website', br: 'deps-automerge', tok: 596800, win: 1000000, cap: 650000, model: 'Opus 5.5', st: 'wait', act: 'wacht 2m', host: 'desktop-app' },
  ];
  const models = { opus: 'Opus 5.5', sonnet: 'Sonnet 5.5', haiku: 'Haiku 5.5' };
  let model = 'sonnet';
  let sel = sessions[0];
  let target = null;
  let editing = null;

  const $ = (id) => document.getElementById(id);
  const desk = $('desk'), list = $('list'), menu = $('menu'), mdrop = $('mdrop'), rn = $('rn'), pill = $('pill-model');
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const none = () => document.body.dataset.align !== 'now';

  function draw() {
    list.innerHTML = sessions.map((a, i) =>
      '<li><button class="ag-row ' + a.st + (a === sel ? ' sel' : '') + (a === target && !menu.hidden ? ' menu-on' : '') + (a === editing ? ' editing' : '') + '" data-id="' + a.id + '">' +
      '<i></i><span class="k">' + (i + 1) + '</span><b>' + a.cs + '</b>' +
      '<span class="wr">' + (a === editing && document.body.dataset.rename === 'a'
        ? '<input class="ti-edit" id="ti-edit" maxlength="80" spellcheck="false" value="' + esc(a.ti) + '">'
        : '<span class="ti">' + esc(a.ti) + '</span>') +
      '<span class="rp' + (a.rp ? '' : ' none') + '">' + (a.rp || (none() ? '—' : 'geen repository')) + '</span></span>' +
      '<span class="st">' + (a === editing ? '↵ · esc' : a.act) + '</span></button></li>').join('');
    $('d-name').textContent = sel.cs;
    $('d-badge').textContent = sel.act.toUpperCase();
    $('d-ti').textContent = sel.ti;
    $('d-meta').textContent = sel.host + ' · ' + (sel.rp ? sel.rp + (sel.br ? ' · ' + sel.br : '') : 'geen repository');
    $('cx').outerHTML = gauge(sel);
    const input = $('ti-edit');
    if (input) { input.focus(); input.select(); }
  }

  /* The context gauge: used against the compact point, the window behind it. */
  const k = (n) => n >= 999500 ? (n / 1e6).toFixed(n % 1e6 ? 1 : 0).replace('.0', '') + 'M' : Math.round(n / 1000) + 'k';
  function gauge(a) {
    const pct = Math.round((a.tok / a.cap) * 100);
    const lvl = pct >= 90 ? ' hot' : pct >= 70 ? ' warm' : '';
    const head = '<div class="cx-lbl">Context<span class="m">' + a.model + ' · ' + k(a.win) + '</span></div>';
    if (document.body.dataset.ctx === 'ring') {
      const R = 44, C = 2 * Math.PI * R;
      const capF = a.cap / a.win, useF = a.tok / a.win;
      const ang = capF * 2 * Math.PI;
      const mx = 52 + Math.cos(ang) * 37, my = 52 + Math.sin(ang) * 37, nx = 52 + Math.cos(ang) * 51, ny = 52 + Math.sin(ang) * 51;
      return '<div class="cx' + lvl + '" id="cx">' + head + '<div class="cx-ringrow"><div class="cx-ring">' +
        '<svg viewBox="0 0 104 104"><defs><pattern id="hatch" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2" height="4" fill="hsla(200,60%,70%,0.22)"/></pattern></defs>' +
        '<circle class="trk" cx="52" cy="52" r="' + R + '" stroke-dasharray="' + (capF * C) + ' ' + C + '"/>' +
        '<circle class="past" cx="52" cy="52" r="' + R + '" stroke-dasharray="0 ' + (capF * C) + ' ' + ((1 - capF) * C) + ' 0"/>' +
        '<circle class="use" cx="52" cy="52" r="' + R + '" stroke-dasharray="' + (useF * C) + ' ' + C + '"/>' +
        '<circle class="ticks" cx="52" cy="52" r="' + R + '"/>' +
        '<line class="mk" x1="' + mx + '" y1="' + my + '" x2="' + nx + '" y2="' + ny + '"/></svg>' +
        '<div class="ctr"><b>' + pct + '%</b><span>tot compact</span></div></div>' +
        '<div class="cx-stats">' +
        '<div style="--c:var(--lvl)"><span>in context</span><b>' + k(a.tok) + '</b></div>' +
        '<div style="--c:var(--cyan-bright)"><span>auto-compact</span><b>' + k(a.cap) + '</b></div>' +
        '<div style="--c:hsla(200,80%,65%,0.25)"><span>ruimte over</span><b>' + k(a.cap - a.tok) + '</b></div>' +
        '</div></div></div>';
    }
    const N = 40;
    const on = Math.max(1, Math.round((a.tok / a.win) * N));
    const cap = Math.round((a.cap / a.win) * N);
    let ticks = '';
    for (let i = 0; i < N; i++) ticks += '<i class="' + (i < on ? 'on' + (i === on - 1 ? ' head' : '') : i >= cap ? 'past' : '') + '"></i>';
    return '<div class="cx' + lvl + '" id="cx">' + head +
      '<div class="cx-fig"><b>' + k(a.tok) + '</b><em>tokens</em><span class="pct">' + pct + '%<small>van compact</small></span></div>' +
      '<div class="cx-bar"><div class="cx-ticks" style="--n:' + N + '">' + ticks + '</div>' +
      '<span class="cx-mark" style="left:calc(' + (cap / N) * 100 + '% - 1px)"><span>auto-compact ' + k(a.cap) + '</span></span></div>' +
      '<div class="cx-foot"><span class="left"><b>' + k(a.cap - a.tok) + '</b> tot compact</span><span></span><span>venster <b>' + k(a.win) + '</b></span></div></div>';
  }

  function place(box, x, y) {
    const r = desk.getBoundingClientRect();
    box.hidden = false;
    const w = box.offsetWidth, h = box.offsetHeight;
    box.style.left = Math.min(x - r.left, r.width - w - 8) + 'px';
    box.style.top = Math.min(y - r.top, r.height - h - 8) + 'px';
  }

  function closeAll() {
    menu.hidden = true; mdrop.hidden = true; rn.hidden = true;
    pill.setAttribute('aria-expanded', 'false');
    target = null;
    draw();
  }

  function toast(html) {
    const t = $('toast');
    t.innerHTML = html;
    t.classList.add('on');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => t.classList.remove('on'), 2600);
  }

  function openMenu(a, x, y) {
    closeAll();
    target = a; sel = a;
    $('m-name').textContent = a.cs;
    $('m-meta').textContent = (a.rp || 'geen repository') + ' · ' + a.act;
    draw();
    place(menu, x, y);
    menu.querySelector('.cm-i').focus();
  }

  function startRename(a) {
    const row = list.querySelector('[data-id="' + a.id + '"]');
    menu.hidden = true;
    if (document.body.dataset.rename === 'a') { editing = a; draw(); return; }
    $('rn-who').textContent = a.cs + ' · ' + (a.rp || 'geen repository');
    $('rn-in').value = a.ti;
    editing = a;
    const b = row.getBoundingClientRect();
    place(rn, b.left + 120, b.bottom + 4);
    $('rn-in').focus(); $('rn-in').select();
  }

  function finish(save) {
    if (!editing) return;
    const a = editing;
    const field = document.body.dataset.rename === 'a' ? $('ti-edit') : $('rn-in');
    const name = field ? field.value.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
    editing = null; rn.hidden = true;
    if (save && name && name !== a.ti) {
      a.ti = name;
      toast('<b>' + a.cs + '</b> heet nu “' + esc(name) + '”');
    }
    draw();
  }

  function pickModel(m) {
    model = m;
    $('model-val').textContent = models[m];
    document.querySelectorAll('#seg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.m === m)));
    mdrop.querySelectorAll('.cm-i').forEach((b) => {
      b.classList.toggle('on', b.dataset.m === m);
      b.firstElementChild.className = b.dataset.m === m ? 'chk' : '';
    });
    mdrop.hidden = true;
    pill.setAttribute('aria-expanded', 'false');
  }

  list.addEventListener('contextmenu', (e) => {
    const row = e.target.closest('.ag-row');
    if (!row || editing) return;
    e.preventDefault();
    openMenu(sessions.find((a) => a.id === row.dataset.id), e.clientX, e.clientY);
  });
  list.addEventListener('click', (e) => {
    const row = e.target.closest('.ag-row');
    if (!row || editing) return;
    sel = sessions.find((a) => a.id === row.dataset.id);
    closeAll();
  });
  list.addEventListener('dblclick', (e) => {
    const row = e.target.closest('.ag-row');
    if (row && !editing) toast('→ <b>' + sessions.find((a) => a.id === row.dataset.id).cs + '</b> · vooraan');
  });
  menu.addEventListener('click', (e) => {
    const item = e.target.closest('.cm-i');
    if (!item) return;
    const a = target;
    if (item.dataset.do === 'rename') startRename(a);
    else { closeAll(); toast('→ <b>' + a.cs + '</b> · vooraan'); }
  });
  rn.addEventListener('click', (e) => {
    const b = e.target.closest('[data-rn]');
    if (b) finish(b.dataset.rn === 'ok');
  });
  pill.addEventListener('click', (e) => {
    if (document.body.dataset.drop === 'b') {
      const b = e.target.closest('#seg button');
      if (b) pickModel(b.dataset.m);
      return;
    }
    if (!mdrop.hidden) { closeAll(); return; }
    closeAll();
    const r = pill.getBoundingClientRect();
    pill.setAttribute('aria-expanded', 'true');
    place(mdrop, r.left + r.width / 2 - 136, r.bottom + 8);
    pickModel.current = model;
    mdrop.hidden = false;
  });
  mdrop.addEventListener('click', (e) => {
    const b = e.target.closest('.cm-i');
    if (b) { pickModel(b.dataset.m); toast('JARVIS antwoordt nu op <b>' + models[b.dataset.m] + '</b>'); }
  });

  document.addEventListener('keydown', (e) => {
    if (editing) {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      return;
    }
    if (e.key === 'Escape') closeAll();
    else if (e.key === 'F2') { e.preventDefault(); startRename(sel); }
    else if (!menu.hidden && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      const items = [...menu.querySelectorAll('.cm-i')];
      const i = items.indexOf(document.activeElement);
      items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
    } else if (!mdrop.hidden && /^[123]$/.test(e.key)) pickModel(['opus', 'sonnet', 'haiku'][Number(e.key) - 1]);
  });
  document.addEventListener('mousedown', (e) => {
    if (editing && !e.target.closest('.ti-edit, #rn')) finish(false);
    else if (!e.target.closest('.cm, #pill-model, .ag-row')) closeAll();
  });

  // The switches above the desk.
  const bar = $('bar');
  function mark() {
    bar.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(document.body.dataset[b.dataset.set] === b.dataset.v)));
  }
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    editing = null;
    document.body.dataset[b.dataset.set] = b.dataset.v;
    mark();
    closeAll();
  });

  pickModel('sonnet');
  mark();
  draw();
})();
