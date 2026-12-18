/* Live bridge: CoreLink → JarvisV2.
   Single WebSocket owned by CoreLink. Relative asset; works at /v2-next/ and /. */
(function () {
  'use strict';

  const FIXED = ['weather', 'agenda', 'notes', 'mail', 'work', 'system'];
  const params = new URLSearchParams(location.search);
  const liveOff = params.get('live') === '0';
  const usageOverride = params.has('usage');
  const SPARK_N = 32;
  const sparkHist = { cpu: [], mem: [] };

  let link = null;
  let connState = 'offline';
  let sawDisconnect = liveOff;
  let packSlots = [];
  let freeCards = Object.create(null);
  let staleFocusTimer = null;
  let micNoticeTimer = null;
  const MIC_NOTICE_MS = 5000;

  /* Display pictures stay on this origin. A data URL is allowed only for a
     still bitmap, not SVG and not an arbitrary host that could track the tablet. */
  function allowedImageUrl(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    if (/^data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i.test(s)) {
      return s.length <= 1500000 ? s.replace(/\s+/g, '') : '';
    }
    let url;
    try { url = new URL(s, location.href); } catch (e) { return ''; }
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.origin !== location.origin) return '';
    return url.href;
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  const EMPTY_LABEL = 'Waiting for Jarvis core';
  function emptyHtml() {
    return '<div class="empty-state"><span class="empty-line"></span><span class="empty-label">' + EMPTY_LABEL + '</span></div>';
  }

  function setMeta(id, text) {
    const el = document.querySelector('[data-meta="' + id + '"]');
    if (el) el.textContent = text || '';
  }

  function setBody(id, html) {
    const el = document.querySelector('[data-body="' + id + '"]');
    if (el) el.innerHTML = html;
  }

  /* View models only. The desk used to share jarvis.v2.panel.* with a mock
     HTML blob, and an empty object was drawn as "0 items". */
  function cacheKey(id) {
    return 'jarvis.v2.live.' + id;
  }

  function isViewModel(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
    if (typeof data.html === 'string') return false;
    if (data.source === 'mock') return false;
    return true;
  }

  function cachePanel(id, data) {
    if (!isViewModel(data)) return;
    try {
      localStorage.setItem(cacheKey(id), JSON.stringify({ data: data, at: Date.now() }));
    } catch (e) {}
  }

  function readStored(key) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const p = JSON.parse(raw);
      if (!p || !isViewModel(p.data)) return null;
      return { data: p.data, at: typeof p.at === 'number' ? p.at : 0 };
    } catch (e) {
      return null;
    }
  }

  function loadCacheMeta(id) {
    const live = readStored(cacheKey(id));
    if (live) return live;
    const legacy = readStored('jarvis.v2.panel.' + id);
    if (!legacy) return null;
    try {
      localStorage.setItem(cacheKey(id), JSON.stringify(legacy));
      localStorage.removeItem('jarvis.v2.panel.' + id);
    } catch (e) {}
    return legacy;
  }

  function loadCache(id) {
    const hit = loadCacheMeta(id);
    return hit ? hit.data : null;
  }

  /* ---------- Weather icon ----------
     A small line drawing in the desk's own colour, moving the way the weather
     does: the sun turns, clouds drift, rain and snow fall, lightning flickers.
     Keyed on Home Assistant's condition enum; the words are the fallback for
     a condition that came in as text only. */
  const WI_CLOUD = '<path class="wi-cloud" d="M15 33h19a7 7 0 0 0 .8-13.95A10 10 0 0 0 15.4 17 8 8 0 0 0 15 33z"/>';
  function wiSun(cx, cy, r) {
    let rays = '';
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const x1 = cx + Math.cos(a) * (r + 3), y1 = cy + Math.sin(a) * (r + 3);
      const x2 = cx + Math.cos(a) * (r + 6), y2 = cy + Math.sin(a) * (r + 6);
      rays += '<line x1="' + x1.toFixed(1) + '" y1="' + y1.toFixed(1) + '" x2="' + x2.toFixed(1) + '" y2="' + y2.toFixed(1) + '"/>';
    }
    return '<g class="wi-sun"><circle cx="' + cx + '" cy="' + cy + '" r="' + r + '"/><g class="wi-rays">' + rays + '</g></g>';
  }
  function wiFall(kind, n) {
    let out = '<g class="wi-' + kind + '">';
    for (let i = 0; i < n; i++) {
      const x = 17 + i * (15 / Math.max(1, n - 1));
      out += kind === 'snow'
        ? '<circle cx="' + x.toFixed(1) + '" cy="37" r="1.3" style="animation-delay:' + (i * 0.45).toFixed(2) + 's"/>'
        : '<line x1="' + x.toFixed(1) + '" y1="36" x2="' + (x - 1.5).toFixed(1) + '" y2="40" style="animation-delay:' + (i * 0.27).toFixed(2) + 's"/>';
    }
    return out + '</g>';
  }
  const WI = {
    sunny: function () { return wiSun(24, 24, 7); },
    'clear-night': function () {
      return '<path class="wi-moon" d="M27 11a13 13 0 1 0 10 21 10.5 10.5 0 0 1-10-21z"/>' +
        '<g class="wi-stars"><path d="M36 12v4M34 14h4"/><path d="M40 22v3M38.5 23.5h3" style="animation-delay:1.1s"/></g>';
    },
    partlycloudy: function () { return wiSun(18, 18, 5) + '<g class="wi-drift">' + WI_CLOUD.replace('wi-cloud', 'wi-cloud wi-front') + '</g>'; },
    cloudy: function () { return '<g class="wi-drift">' + WI_CLOUD + '</g>'; },
    rainy: function () { return '<g class="wi-drift">' + WI_CLOUD + '</g>' + wiFall('rain', 3); },
    pouring: function () { return '<g class="wi-drift">' + WI_CLOUD + '</g>' + wiFall('rain fast', 5); },
    snowy: function () { return '<g class="wi-drift">' + WI_CLOUD + '</g>' + wiFall('snow', 3); },
    'snowy-rainy': function () { return '<g class="wi-drift">' + WI_CLOUD + '</g>' + wiFall('rain', 2) + wiFall('snow', 2); },
    hail: function () { return '<g class="wi-drift">' + WI_CLOUD + '</g>' + wiFall('snow fast', 4); },
    lightning: function () { return '<g class="wi-drift">' + WI_CLOUD + '</g><path class="wi-bolt" d="M25 31l-4 7h5l-3 7"/>'; },
    'lightning-rainy': function () { return '<g class="wi-drift">' + WI_CLOUD + '</g><path class="wi-bolt" d="M25 31l-4 7h5l-3 7"/>' + wiFall('rain', 2); },
    fog: function () {
      return '<g class="wi-fog"><path d="M11 20h26"/><path d="M8 26h28" style="animation-delay:.8s"/><path d="M12 32h26" style="animation-delay:1.6s"/></g>';
    },
    windy: function () {
      return '<g class="wi-wind"><path d="M8 19h20a4 4 0 1 0-4-4"/><path d="M8 26h28a4 4 0 1 1-4 4" style="animation-delay:.6s"/><path d="M8 33h14" style="animation-delay:1.2s"/></g>';
    },
  };
  WI['windy-variant'] = WI.windy;
  WI.exceptional = WI.cloudy;

  function weatherKind(icon, text) {
    if (icon && WI[icon]) return icon;
    const t = String(text || icon || '').toLowerCase();
    if (/thunder|lightning|onweer/.test(t)) return 'lightning';
    if (/pour|heavy rain|stortregen/.test(t)) return 'pouring';
    if (/snow|sneeuw/.test(t)) return 'snowy';
    if (/hail|hagel/.test(t)) return 'hail';
    if (/rain|drizzle|shower|regen|motregen|bui/.test(t)) return 'rainy';
    if (/fog|mist|haze|nevel/.test(t)) return 'fog';
    if (/wind/.test(t)) return 'windy';
    if (/partly|half|bewolkt met|part/.test(t)) return 'partlycloudy';
    if (/night|nacht/.test(t)) return 'clear-night';
    if (/sun|clear|zon|helder/.test(t)) return 'sunny';
    if (/cloud|overcast|bewolkt/.test(t)) return 'cloudy';
    return null;
  }

  function weatherIconHtml(vm) {
    const kind = weatherKind(vm.icon, vm.condition);
    if (!kind) return '';
    return '<svg class="wx-icon" viewBox="0 0 48 48" aria-hidden="true" data-kind="' + kind + '">' + WI[kind]() + '</svg>';
  }

  /* ---------- Renderers ---------- */
  function renderWeather(vm) {
    if (!vm || typeof vm.html === 'string' || (vm.temp == null && !vm.condition && !(vm.forecast && vm.forecast.length) && !(vm.tiles && vm.tiles.length))) {
      setMeta('weather', '');
      setBody('weather', emptyHtml());
      return;
    }
    setMeta('weather', vm.title && vm.title !== 'Weather' ? vm.title : '');
    let html = '<div class="weather-temp">' + weatherIconHtml(vm);
    if (vm.temp != null) {
      html += '<div class="deg">' + esc(Math.round(vm.temp)) + '<span>' + esc(vm.unit || '°') + '</span></div>';
    }
    html += '<div class="cond"><div class="now">' + esc(vm.condition || '—') + '</div>';
    if (vm.sun && (vm.sun.rise || vm.sun.set)) {
      html +=
        '<div class="loc">' +
        esc((vm.sun.rise || '') + (vm.sun.rise && vm.sun.set ? ' · ' : '') + (vm.sun.set || '')) +
        '</div>';
    }
    html += '</div></div>';
    if (vm.forecast && vm.forecast.length) {
      html += '<div class="forecast-row">';
      vm.forecast.slice(0, 4).forEach(function (d) {
        const hi = d.high != null ? Math.round(d.high) + '°' : '—';
        html += '<div class="day">' + esc(d.label || '') + '<strong>' + esc(hi) + '</strong></div>';
      });
      html += '</div>';
    } else if (vm.tiles && vm.tiles.length) {
      html += '<ul class="list">';
      vm.tiles.slice(0, 4).forEach(function (t) {
        html +=
          '<li><span class="t">' +
          esc(t.label) +
          '</span><span class="body">' +
          esc(t.value) +
          '</span></li>';
      });
      html += '</ul>';
    }
    setBody('weather', html);
  }

  /* Every list panel opens the same way: how many, big, and beside it what
     that number is -- plus, where there is one, the line that matters most
     (the agenda's next appointment, the mail that wants an answer). A panel
     with data and nothing in it says 0; only a panel that has heard nothing
     yet waits for Core. */
  function heroHtml(value, label, aside) {
    return (
      '<div class="hero-metric hero-row"><div class="value">' + esc(value) + '</div>' +
      '<div class="hero-text"><div class="label">' + esc(label) + '</div>' +
      (aside ? '<div class="aside">' + aside + '</div>' : '') +
      '</div></div>'
    );
  }

  /* One line per item on the desk; the enlarged window shows the rest of it.
     Rows that do not fit fall off the end rather than scroll out of sight. */
  function rowHtml(cls, t, body, sub) {
    return (
      '<li class="fit-item' + (cls ? ' ' + cls : '') + '"><span class="t">' + esc(t) + '</span>' +
      '<span class="body">' + esc(body) + (sub ? '<span class="sub">' + esc(sub) + '</span>' : '') +
      '</span></li>'
    );
  }

  const FIT_PANELS = ['agenda', 'notes', 'mail', 'work', 'system'];

  /** Hide the rows that would overflow the panel, last first. */
  function fitPanel(id) {
    const body = document.querySelector('[data-body="' + id + '"]');
    if (!body) return;
    const rows = Array.prototype.slice.call(body.querySelectorAll('.fit-item'));
    rows.forEach(function (r) { r.classList.remove('fit-hidden'); });
    const panel = body.closest('.panel');
    /* Enlarged, or at the centre of the stage: the panel has the room for the
       rows it was given back, and scrolls for the rest. */
    if (!panel || panel.classList.contains('is-focused')) return;
    if (panel.classList.contains('is-centre')) return;
    if (getComputedStyle(body).overflowY === 'visible') return;   /* narrow layout: panels grow */
    for (let i = rows.length - 1; i >= 0 && body.scrollHeight > body.clientHeight + 1; i--) {
      rows[i].classList.add('fit-hidden');
    }
  }

  function fitAll() {
    FIT_PANELS.forEach(fitPanel);
  }

  function setList(id, html) {
    setBody(id, html);
    fitPanel(id);
  }

  /* The next timed item still to come, when the tiles have not said. */
  function nextFromItems(items) {
    const now = new Date();
    const mins = now.getHours() * 60 + now.getMinutes();
    for (const it of items) {
      const m = String(it.time || '').match(/^(\d{1,2}):(\d{2})/);
      if (m && parseInt(m[1], 10) * 60 + parseInt(m[2], 10) >= mins) return it.time + ' ' + it.title;
    }
    return null;
  }

  function renderAgenda(vm) {
    const now = new Date();
    setMeta(
      'agenda',
      now.toLocaleDateString(uiLocale(), { weekday: 'short', day: 'numeric', month: 'short' })
    );
    if (!vm || typeof vm.html === 'string') {
      setBody('agenda', emptyHtml());
      return;
    }
    const items = vm.items || [];
    const count = vm.count != null ? vm.count : items.length;
    const next = vm.nextUp || nextFromItems(items);
    let html = heroHtml(
      count,
      count === 1 ? 'Item today' : 'Items today',
      next ? '<span class="k">Next up</span> ' + esc(next) : ''
    );
    html += '<ul class="list compact">';
    items.forEach(function (it) {
      html += rowHtml(it.mark ? 'mark' : '', it.time, it.title, it.sub);
    });
    html += '</ul>';
    setList('agenda', html);
  }

  function renderNotes(vm) {
    setMeta('notes', '');
    if (!vm || typeof vm.html === 'string') {
      setBody('notes', emptyHtml());
      return;
    }
    /* What the nightly pass over the notes taught him: one fact per row, its
       subject above what it says. The facts themselves, not how many. */
    const items = vm.items || [];
    let html = '<ul class="list facts-list">';
    items.forEach(function (it) {
      html += rowHtml('', it.tag, it.text, it.sub);
    });
    html += '</ul>';
    setList('notes', html);
  }

  /* The figure is what he says about new mail (0 for "nothing new"); beside
     it how many want something from you, and under it which ones. Windows
     from before the pack sent a figure fall back to the unread count. */
  function renderMail(vm) {
    setMeta('mail', 'inbox');
    if (!vm || typeof vm.html === 'string') {
      setBody('mail', emptyHtml());
      return;
    }
    const items = vm.items || [];
    let value, label, aside = '';
    if (vm.figure) {
      value = vm.figure.value;
      label = 'New';
      if (vm.figure.label) aside = esc(vm.figure.label);
    } else {
      value = vm.unread != null ? vm.unread : items.length;
      label = vm.unread != null ? 'Unread' : 'Recent';
    }
    let html = heroHtml(value, label, aside);
    html += '<ul class="list compact mail-list">';
    items.forEach(function (it) {
      html += rowHtml(it.mark ? 'mark' : '', it.from, it.subject, it.hint);
    });
    html += '</ul>';
    setList('mail', html);
  }

  function renderWork(vm) {
    setMeta('work', '');
    if (!vm || typeof vm.html === 'string') {
      setBody('work', emptyHtml());
      return;
    }
    const items = vm.items || [];
    const count = vm.openCount != null ? vm.openCount : items.length;
    let html = heroHtml(count, count === 1 ? 'Open pull request' : 'Open pull requests');
    html += '<ul class="list compact">';
    items.forEach(function (it) {
      html += rowHtml(it.mark ? 'mark' : '', it.id, it.title, it.state);
    });
    html += '</ul>';
    setList('work', html);
  }

  /* "14m", "2h 5m", "3d" -- how long a runner has had its job. */
  function ageOf(iso) {
    const t = Date.parse(iso || '');
    if (Number.isNaN(t)) return '';
    const m = Math.max(0, Math.floor((Date.now() - t) / 60000));
    if (m < 60) return m + 'm';
    const h = Math.floor(m / 60);
    if (h < 24) return h + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : '');
    return Math.floor(h / 24) + 'd';
  }

  /* One row per session that has something to show: what it works on, whether
     the far side calls it busy, what its last screen was judged to mean, and
     for how long. An empty slot is not shown at all: JARVIS opens a session
     when he hands a job on and closes it when the job is over, so how many
     places are free is his to manage and says nothing to the owner. */
  function runnerRows(board) {
    if (!board || !Array.isArray(board.runners) || !board.runners.length) return { html: '', shown: false };
    if (!board.reachable) {
      return { html: rowHtml('mark', 'RUN', 'Runners unreachable', 'the delegate did not answer'), shown: true };
    }
    let html = '';
    board.runners.forEach(function (r) {
      const job = r.job || null;
      const note = r.note || null;
      if (!job && r.busy === false) return;
      /* A job goes by its call sign, like the sessions round the orb. The slot
         number is only the runner tools' address, so a job without a call
         sign is a session like any other. */
      const t = (job && job.name) || 'RUN';
      if (!job) {
        html += rowHtml('', t, 'Busy', 'not started by JARVIS');
        return;
      }
      const bits = [];
      let cls = 'runner';
      if (r.busy === false) { bits.push('stopped'); cls += ' runner-stopped'; }
      else if (note && note.state === 'asking') { bits.push('asks: ' + (note.text || 'a question')); cls += ' mark runner-asking'; }
      else if (note && note.state === 'stalled') { bits.push('not moving: ' + (note.text || 'no change')); cls += ' mark runner-stalled'; }
      else if (note && note.state === 'done') { bits.push('done'); cls += ' runner-done'; }
      else bits.push('working');
      bits.push(ageOf(job.since));
      if (job.learning) bits.push('learning');
      bits.push('#' + job.id);
      html += rowHtml(cls, t, job.topic || 'a job', bits.filter(Boolean).join(' · '));
    });
    return { html: html, shown: true };
  }

  function showNoMetrics() {
    const root = document.getElementById('metrics');
    if (root) root.setAttribute('data-empty', '1');
    ['spark-cpu-val', 'spark-mem-val', 'spark-disk-val'].forEach(function (id) {
      const el = document.getElementById(id);
      if (el) el.textContent = 'no data';
    });
    const bar = document.getElementById('disk-bar');
    if (bar) bar.style.width = '0%';
  }

  function renderSystem(vm) {
    const board = vm && vm.runners;
    const busy = board && board.runners ? board.runners.filter(function (r) { return r.busy === true || r.job; }).length : 0;
    setMeta('system', busy ? busy + ' running' : '');
    if (!vm || typeof vm.html === 'string' || (vm.cpu == null && vm.mem == null && vm.disk == null && vm.uptime == null && !board)) {
      setBody('system', emptyHtml());
      if (!vm || (vm.cpu == null && vm.mem == null && vm.disk == null)) showNoMetrics();
      return;
    }
    /* CPU, memory and disk are in the footer already; this panel is what the
       runners are doing, uptime, and the health of what the brain depends on.
       The runners come first: they are the part that changes and the part that
       can be waiting for an answer. */
    const run = runnerRows(board);
    let html = '<ul class="list">' + run.html;
    if (vm.uptime != null) html += '<li class="fit-item"><span class="t">UP</span><span class="body">' + esc(vm.uptime) + '</span></li>';
    if (vm.health && vm.health.length) {
      /* The delegate's row is the runners' row in short; with the board on
         screen it says nothing the rows above do not. */
      vm.health.filter(function (h) { return !(run.shown && h.server === 'delegate' && h.state === 'ok'); }).slice(0, 5).forEach(function (h) {
        html +=
          '<li class="fit-item"><span class="t">' +
          esc(String(h.server || '').toUpperCase()) +
          '</span><span class="body">' +
          esc(h.state || '') +
          (h.detail ? ' · ' + esc(h.detail) : '') +
          '</span></li>';
      });
    }
    html += '</ul>';
    setList('system', html);

    pushSpark('cpu', vm.cpu);
    pushSpark('mem', vm.mem != null ? Math.min(100, vm.mem * 10) : null);
    const cpuEl = document.getElementById('spark-cpu-val');
    const memEl = document.getElementById('spark-mem-val');
    const diskEl = document.getElementById('spark-disk-val');
    const diskBar = document.getElementById('disk-bar');
    const hasNumbers = vm.cpu != null || vm.mem != null || vm.disk != null;
    const metrics = document.getElementById('metrics');
    if (metrics) metrics.setAttribute('data-empty', hasNumbers ? '0' : '1');
    if (cpuEl) cpuEl.textContent = vm.cpu != null ? vm.cpu + '%' : 'no data';
    if (memEl) memEl.textContent = vm.mem != null ? vm.mem + 'G' : 'no data';
    if (diskEl) diskEl.textContent = vm.disk != null ? vm.disk + '%' : 'no data';
    if (diskBar) diskBar.style.width = vm.disk != null ? Math.max(0, Math.min(100, vm.disk)) + '%' : '0%';
    drawSpark('spark-cpu', sparkHist.cpu);
    drawSpark('spark-net', sparkHist.mem);
  }

  function renderPackCard(vm) {
    if (!vm || !vm.topic) return;
    const card = document.querySelector('.pack-card[data-topic="' + cssEscape(vm.topic) + '"]');
    if (!card) return;
    const body = card.querySelector('.pack-body');
    const title = card.querySelector('.pack-title');
    if (title && vm.title) title.textContent = vm.title;
    if (!body) return;
    let html = '';
    if (vm.tiles && vm.tiles.length) {
      vm.tiles.slice(0, 3).forEach(function (t) {
        html +=
          '<div class="pack-row"><span>' + esc(t.label) + '</span><b>' + esc(t.value) + '</b></div>';
      });
    } else if (vm.payload && vm.payload.type === 'text') {
      html = '<div class="pack-text">' + esc(vm.payload.body || '') + '</div>';
    } else if (vm.payload && vm.payload.type === 'panel' && vm.payload.rows) {
      vm.payload.rows.slice(0, 3).forEach(function (r) {
        html +=
          '<div class="pack-row"><span>' + esc(r.label) + '</span><b>' + esc(r.value) + '</b></div>';
      });
    } else {
      html = '<div class="empty-label">' + EMPTY_LABEL + '</div>';
    }
    body.innerHTML = html;
  }

  const RENDERERS = {
    weather: renderWeather,
    agenda: renderAgenda,
    notes: renderNotes,
    mail: renderMail,
    work: renderWork,
    system: renderSystem,
  };

  function cssEscape(s) {
    if (window.CSS && CSS.escape) return CSS.escape(s);
    return String(s).replace(/"/g, '\\"');
  }

  function pushSpark(key, v) {
    if (v == null || Number.isNaN(Number(v))) return;
    const arr = sparkHist[key];
    arr.push(Number(v));
    while (arr.length > SPARK_N) arr.shift();
  }

  function drawSpark(canvasId, values) {
    const c = document.getElementById(canvasId);
    if (!c || !values.length) return;
    const ctx = c.getContext('2d');
    const w = c.width;
    const h = c.height;
    ctx.clearRect(0, 0, w, h);
    const max = Math.max(1, Math.max.apply(null, values));
    ctx.beginPath();
    values.forEach(function (v, i) {
      const x = (i / Math.max(1, values.length - 1)) * (w - 2) + 1;
      const y = h - 2 - (v / max) * (h - 4);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = 'hsla(' + ((window.JarvisV2 && JarvisV2.hue && JarvisV2.hue()) || 200) + ',100%,70%,0.75)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  /* ---------- Pack strip ---------- */
  function renderPackStrip(slots) {
    packSlots = (slots || []).filter(function (s) {
      return s && s.topic && FIXED.indexOf(s.topic) < 0;
    });
    const strip = document.getElementById('pack-strip');
    const overflow = document.getElementById('pack-overflow');
    if (!strip) return;
    if (!packSlots.length) {
      strip.hidden = true;
      strip.innerHTML = '';
      if (overflow) {
        overflow.hidden = true;
        overflow.innerHTML = '';
      }
      return;
    }
    strip.hidden = false;
    const visible = packSlots.slice(0, 3);
    const rest = packSlots.length - visible.length;
    let html = '';
    visible.forEach(function (s) {
      html +=
        '<button type="button" class="pack-card" data-topic="' +
        esc(s.topic) +
        '" data-panel="' +
        esc(s.topic) +
        '">';
      html += '<div class="pack-title">' + esc(s.label || s.topic) + '</div>';
      html += '<div class="pack-body"><div class="empty-label">' + EMPTY_LABEL + '</div></div>';
      html += '</button>';
    });
    if (rest > 0) html += '<button type="button" class="pack-more" id="pack-more">+' + rest + '</button>';
    strip.innerHTML = html;
    strip.querySelectorAll('.pack-card').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (window.JarvisV2 && JarvisV2.focusPanel) JarvisV2.focusPanel(btn.dataset.topic, { user: true });
      });
    });
    const more = document.getElementById('pack-more');
    if (more && overflow) {
      more.addEventListener('click', function () {
        overflow.hidden = false;
        overflow.innerHTML = packSlots
          .slice(3)
          .map(function (s) {
            return (
              '<button type="button" class="pack-overflow-item" data-topic="' +
              esc(s.topic) +
              '">' +
              esc(s.label || s.topic) +
              '</button>'
            );
          })
          .join('');
        overflow.querySelectorAll('button').forEach(function (b) {
          b.addEventListener('click', function () {
            overflow.hidden = true;
            if (window.JarvisV2 && JarvisV2.focusPanel) JarvisV2.focusPanel(b.dataset.topic, { user: true });
          });
        });
      });
    }
  }

  /* ---------- Free display cards (no desk topic) ---------- */
  function renderDisplayPayload(p) {
    if (!p || !p.type) return '<div class="empty-label">Empty display</div>';
    if (p.type === 'weather') {
      const t = p.now && p.now.temperature != null ? Math.round(p.now.temperature) + '°' : '—';
      const c = (p.now && (p.now.summary || p.now.condition)) || '';
      return (
        '<h3>' +
        esc(p.title || 'Weather') +
        '</h3><div class="free-weather"><b>' +
        esc(t) +
        '</b> ' +
        esc(c) +
        '</div>'
      );
    }
    if (p.type === 'panel') {
      let html = '<h3>' + esc(p.title || '') + '</h3><ul class="list">';
      (p.rows || []).forEach(function (r) {
        html +=
          '<li><span class="t">' +
          esc(r.label) +
          '</span><span class="body">' +
          esc(r.value) +
          (r.hint ? '<span class="sub">' + esc(r.hint) + '</span>' : '') +
          '</span></li>';
      });
      return html + '</ul>';
    }
    if (p.type === 'chart') {
      let html = '<h3>' + esc(p.title || 'Chart') + '</h3><div class="free-chart">';
      (p.points || []).slice(0, 8).forEach(function (pt) {
        html +=
          '<div class="pack-row"><span>' +
          esc(pt.label) +
          '</span><b>' +
          esc(pt.value) +
          esc(p.unit || '') +
          '</b></div>';
      });
      return html + '</div>';
    }
    /* A camera with a stream is the moving picture; the still is what shows
       if the stream cannot be had (see wireMedia). */
    if (p.type === 'image') {
      const src = allowedImageUrl(p.stream || p.url);
      const still = allowedImageUrl(p.url);
      const title = '<h3>' + esc(p.caption || p.alt || 'Image') +
        (src && p.stream ? '<span class="live-tag">Live</span>' : '') + '</h3>';
      if (!src) return title + '<div class="free-media"><div class="empty-label">Image unavailable</div></div>';
      return (
        title + '<div class="free-media"><img class="free-img" src="' +
        esc(src) +
        '" data-still="' + esc(still) +
        '" alt="' + esc(p.alt || '') + '"></div>'
      );
    }
    if (p.type === 'text') {
      return '<h3>' + esc(p.title || '') + '</h3><div class="free-text">' + esc(p.body || '') + '</div>';
    }
    return '<h3>Display</h3><pre class="free-text">' + esc(JSON.stringify(p).slice(0, 400)) + '</pre>';
  }

  /* A stream that fails (camera gone, brain restarted, link expired) drops
     back to the still it came with, and says it is no longer live. */
  function wireMedia(card) {
    card.querySelectorAll('img[data-still]').forEach(function (img) {
      img.addEventListener('error', function () {
        const still = img.dataset.still;
        if (!still || img.getAttribute('src') === still) return;
        img.src = still;
        const tag = card.querySelector('.live-tag');
        if (tag) tag.remove();
      });
    });
  }

  /* Letting go of a stream is closing its image: blank the source first, so
     the connection ends now rather than whenever the element is collected. */
  function releaseMedia(card) {
    card.querySelectorAll('img').forEach(function (img) {
      img.removeAttribute('src');
    });
  }

  function uiLocale() {
    return window.JarvisI18n ? JarvisI18n.locale() : 'en-GB';
  }

  /* A card has the floor as much as the carousel does — a camera feed is the
     clearest case — so the orb withdraws to the corner for either, by the same
     path and for the same reason. */
  function cardsHaveFloor() {
    if (window.JarvisStage) JarvisStage.setBusy(!!Object.keys(freeCards).length);
  }

  function showFreeCard(id, payload, meta) {
    const layer = document.getElementById('free-card-layer');
    if (!layer) return;
    layer.hidden = false;
    layer.classList.remove('free-leaving');
    let card = freeCards[id];
    if (!card) {
      card = document.createElement('article');
      card.className = 'free-card free-in';
      card.dataset.displayId = id;
      freeCards[id] = card;
      layer.appendChild(card);
      card.addEventListener('animationend', function () { card.classList.remove('free-in'); }, { once: true });
    }
    releaseMedia(card);
    card.classList.toggle('media', !!(payload && payload.type === 'image'));
    card.innerHTML = renderDisplayPayload(payload);
    wireMedia(card);
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'free-card-close';
    close.setAttribute('aria-label', 'Close');
    close.textContent = '×';
    close.addEventListener('click', function () {
      dismissFreeCard(id, 'closed');
    });
    card.prepend(close);
    cardsHaveFloor();

    const dismiss = (meta && meta.dismiss) || { mode: 'next-turn' };
    if (card._timer) clearTimeout(card._timer);
    /* next-turn = keep until the *following* turn starts (not this turn's done). */
    card._untilNext = dismiss.mode === 'next-turn' || dismiss.mode === 'next_turn';
    if (dismiss.mode === 'timeout') {
      card._timer = setTimeout(function () {
        dismissFreeCard(id, 'timeout');
      }, Math.max(2000, dismiss.ms || 30000));
    }
  }

  function dismissFreeCard(id, reason) {
    const card = freeCards[id];
    if (!card) return;
    /* 'cleared' came from the brain itself; everything else it is told about. */
    if (reason !== 'cleared' && link && typeof link.displayClosed === 'function') {
      link.displayClosed(id, reason);
    }
    if (card._timer) clearTimeout(card._timer);
    delete freeCards[id];
    cardsHaveFloor();
    releaseMedia(card);
    const layer = document.getElementById('free-card-layer');
    const last = !Object.keys(freeCards).length;
    card.classList.remove('free-in');
    card.classList.add('free-out');
    if (last && layer) layer.classList.add('free-leaving');
    setTimeout(function () {
      card.remove();
      if (layer && !Object.keys(freeCards).length) {
        layer.hidden = true;
        layer.classList.remove('free-leaving');
      }
    }, 320);
  }

  function clearNextTurnFreeCards() {
    Object.keys(freeCards).forEach(function (id) {
      if (freeCards[id]._untilNext) dismissFreeCard(id, 'next-turn');
    });
  }

  /* ---------- Chrome ---------- */
  function markStale(id, at) {
    const el = document.querySelector('.panel[data-panel="' + id + '"]');
    if (!el) return;
    el.classList.add('is-stale');
    let note = el.querySelector('.stale-note');
    if (!note) {
      note = document.createElement('div');
      note.className = 'stale-note';
      const title = el.querySelector('.panel-title');
      if (title) title.appendChild(note);
      else el.appendChild(note);
    }
    const d = new Date(at || Date.now());
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    note.textContent = 'last updated ' + hh + ':' + mm;
  }

  function clearStale(id) {
    const el = document.querySelector('.panel[data-panel="' + id + '"]');
    if (!el) return;
    el.classList.remove('is-stale');
    const note = el.querySelector('.stale-note');
    if (note) note.remove();
  }

  function setConnection(state) {
    connState = state || 'offline';
    document.documentElement.setAttribute('data-conn', connState);
    const pill = document.getElementById('pill-brain');
    const text = document.getElementById('pill-brain-text');
    if (pill && text) {
      pill.dataset.state = connState;
      if (connState === 'online') text.textContent = 'BRAIN ONLINE';
      else if (connState === 'connecting') text.textContent = 'BRAIN CONNECTING';
      else text.textContent = 'BRAIN OFFLINE';
    }
    if (connState !== 'online') {
      if (connState === 'offline') sawDisconnect = true;
      const desk = document.getElementById('pill-desk-text');
      if (desk) desk.textContent = 'DESK IDLE';
      FIXED.forEach(function (id) {
        const hit = loadCacheMeta(id);
        if (hit) markStale(id, hit.at);
      });
    }
    const banner = document.getElementById('offline-banner');
    if (banner) {
      const show = connState !== 'online' && (sawDisconnect || liveOff);
      banner.hidden = !show;
      if (show) banner.textContent = liveOff ? 'Brain offline' : 'Brain offline, reconnecting…';
    }
    if (window.JarvisV2 && JarvisV2.paintStateCopy) JarvisV2.paintStateCopy();
  }

  let chipTimer = null;
  function setTranscript(text, final) {
    const chip = document.getElementById('voice-chip');
    const txt = document.getElementById('voice-chip-text');
    if (!chip || !txt) return;
    clearTimeout(chipTimer);
    if (!text) {
      chip.hidden = true;
      return;
    }
    const shown = final ? text : text + '…';
    txt.textContent = shown;
    chip.hidden = false;
    if (final) {
      chipTimer = setTimeout(function () {
        if (txt.textContent === shown) chip.hidden = true;
      }, 3500);
    }
  }

  function normalizeUsage(u) {
    if (!u) return null;
    function win(w) {
      if (!w) return null;
      return {
        utilization: w.utilization != null ? w.utilization : w.utilization,
        resetsAt: w.resetsAt || w.resetsAt || null,
      };
    }
    return {
      status: u.status === 'rejected' ? 'rejected' : u.status === 'warning' ? 'warning' : u.status || 'ok',
      binding: u.binding || null,
      session: win(u.session),
      week: win(u.week),
      at: u.at || null,
    };
  }

  function onPanelData(id, vm) {
    if (vm && vm.partial && RENDERERS[id]) {
      const had = loadCache(id);
      if (had && had.items) vm = Object.assign({}, vm, { items: had.items, figure: vm.figure || had.figure || null });
    }
    if (RENDERERS[id]) {
      RENDERERS[id](vm);
      cachePanel(id, vm);
      if (connState === 'online') clearStale(id);
      else {
        const hit = loadCacheMeta(id);
        if (hit) markStale(id, hit.at);
      }
    } else if (id) {
      renderPackCard(Object.assign({ topic: id }, vm || {}));
      cachePanel('pack:' + id, vm);
    }
  }

  function onDisplay(panelId, payload, meta) {
    /* A desk display has been drawn already, through panelData and with the
       tiles beside it; drawing it again here without them lost the figures. */
    if (panelId && FIXED.indexOf(panelId) >= 0) return;
    if (panelId && FIXED.indexOf(panelId) < 0 && panelId !== 'display') {
      /* Pack topic display — update mini-card */
      renderPackCard({
        topic: panelId,
        title: (payload && payload.title) || panelId,
        payload: payload,
      });
      return;
    }
    const id = (meta && meta.id) || 'free-' + Date.now();
    showFreeCard(id, payload, meta);
  }

  function armStaleFocusGuard() {
    clearTimeout(staleFocusTimer);
    /* Long stale guard only — Core owns unfocus; do not fight it with a short idle timer. */
    staleFocusTimer = setTimeout(function () {
      if (window.JarvisV2 && JarvisV2.unfocusPanel) JarvisV2.unfocusPanel();
    }, 20000);
  }

  function clearStaleFocusGuard() {
    clearTimeout(staleFocusTimer);
    staleFocusTimer = null;
  }

  function hydrateFromCache() {
    FIXED.forEach(function (id) {
      const hit = loadCacheMeta(id);
      if (hit && RENDERERS[id]) {
        RENDERERS[id](hit.data);
        if (connState !== 'online') markStale(id, hit.at);
      } else if (RENDERERS[id]) {
        RENDERERS[id](null);
        clearStale(id);
      }
    });
    if (!usageOverride) {
      const u = loadCache('usage');
      if (u && window.JarvisV2 && JarvisV2.applyUsage) JarvisV2.applyUsage(normalizeUsage(u));
    }
  }

  /* #mic-error is the line on the desk. If that node is missing, a toast with
     the same class stands in for it. Either one hides itself. */
  function showMicNotice(text) {
    let el = document.getElementById('mic-error');
    if (!el) {
      el = document.createElement('div');
      el.id = 'mic-error';
      el.className = 'mic-error';
      el.hidden = true;
      (document.body || document.documentElement).appendChild(el);
    }
    el.textContent = text;
    el.hidden = false;
    clearTimeout(micNoticeTimer);
    micNoticeTimer = setTimeout(function () { el.hidden = true; }, MIC_NOTICE_MS);
  }

  function wire(l) {
    link = l;

    l.onConnection(function (c) {
      const state = c && c.state;
      setConnection(state === 'online' ? 'online' : state === 'connecting' ? 'connecting' : 'offline', c && c.detail);
      if (state === 'online') {
        const desk = document.getElementById('pill-desk-text');
        if (desk) desk.textContent = 'DESK LIVE';
      }
    });

    l.onVoiceState(function (s) {
      const map = { idle: 'idle', listening: 'listening', thinking: 'thinking', speaking: 'speaking', error: 'idle' };
      if (window.JarvisV2 && JarvisV2.applyVoicePreset) JarvisV2.applyVoicePreset(map[s] || 'idle');
      /* Do not clear next-turn free cards on idle — that fights same-turn display + Core unfocus. */
    });

    l.onAudioLevel(function (n) {
      if (window.JarvisV2 && typeof JarvisV2.setLiveAudioLevel === 'function') {
        JarvisV2.setLiveAudioLevel(n);
      }
    });

    /* Both for the figure (?orb=figure): the ears swell with the microphone,
       and a call puts it to sleep. data-call is there for any orb to read. */
    if (typeof l.onMicLevel === 'function') {
      l.onMicLevel(function (n) {
        if (window.JarvisV2 && typeof JarvisV2.setMicLevel === 'function') JarvisV2.setMicLevel(n);
      });
    }
    if (typeof l.onCall === 'function') {
      l.onCall(function (m) {
        document.documentElement.setAttribute('data-call', m && m.on ? 'on' : 'off');
      });
    }

    /* Asked to show itself, JARVIS turns into the figure; asked for the swarm,
       it goes back. The same as picking it from the footer's menu, so the
       figure goes back to the swarm after a minute here too; a screen that
       cannot show the figure (the wall tablet) stays as it is. */
    if (typeof l.onLook === 'function') {
      l.onLook(function (m) {
        const look = m && m.look === 'figure' ? 'figure' : m && m.look === 'swarm' ? 'swarm' : null;
        if (look && window.JarvisAgents && typeof JarvisAgents.setLook === 'function') JarvisAgents.setLook(look);
      });
    }

    l.onUsage(function (u) {
      if (usageOverride) return;
      const norm = normalizeUsage(u);
      if (window.JarvisV2 && JarvisV2.applyUsage) JarvisV2.applyUsage(norm);
      cachePanel('usage', norm);
    });

    l.onSystem(function (payload) {
      onPanelData('system', payload && payload.view ? payload.view : payload);
    });

    l.onPanelData(function (id, vm) {
      onPanelData(id, vm);
    });

    l.onDisplay(function (panelId, payload, meta) {
      onDisplay(panelId, payload, meta);
    });

    l.onDesk(function (slots) {
      renderPackStrip(slots);
      if (window.JarvisV2 && JarvisV2.noteDeskSlots) JarvisV2.noteDeskSlots(slots);
      const desk = document.getElementById('pill-desk-text');
      if (desk) desk.textContent = 'DESK LIVE';
    });

    l.onFocus(function (panelId, section) {
      if (!window.JarvisV2) return;
      if (panelId) {
        JarvisV2.focusPanel(panelId, { section: section });
        armStaleFocusGuard();
      } else {
        clearStaleFocusGuard();
        JarvisV2.unfocusPanel();
      }
    });

    /* The model JARVIS answers on, picked in the header. Hidden until the brain
       says what may be picked: an older brain never does, and a picker that
       changes nothing is worse than none. The list is the desk's own menu
       (menu.js), one line per model with what it is for, never the system's
       white drop-down. */
    (function () {
      const pill = document.getElementById('pill-model');
      const value = document.getElementById('model-val');
      if (!pill || !value) return;
      const t = function (text) { return window.JarvisI18n ? JarvisI18n.t(text) : text; };
      const FOR = { opus: 'strongest · slowest', sonnet: 'balanced', haiku: 'fastest · cheapest' };
      let options = [];
      let current = '';
      const labelOf = function (option) { return typeof option.label === 'string' ? option.label : option.id; };
      const forOf = function (id) {
        const family = /^claude-(opus|sonnet|haiku)-/.exec(id);
        return family ? t(FOR[family[1]]) : '';
      };
      function show() {
        const picked = options.find(function (o) { return o.id === current; });
        value.textContent = picked ? labelOf(picked) : current;
      }
      l.onModel(function (m) {
        options = m.options.filter(function (o) { return o && typeof o.id === 'string'; });
        current = m.model;
        show();
        pill.hidden = false;
      });
      pill.addEventListener('click', function () {
        if (!window.JarvisMenu) return;
        if (JarvisMenu.closedBy(pill)) return;
        JarvisMenu.show({
          anchor: pill,
          role: 'listbox',
          title: t('Model'),
          meta: t('what JARVIS answers on'),
          items: options.map(function (o, i) {
            return {
              label: labelOf(o),
              sub: forOf(o.id),
              key: i < 9 ? String(i + 1) : '',
              checked: o.id === current,
              run: function () {
                if (o.id === current) return;
                /* Shown at once; the brain's answer, to every screen, settles it. */
                current = o.id;
                show();
                l.setModel(o.id);
              },
            };
          }),
        });
      });
    })();

    /* The screen has a language of its own, switched by asking JARVIS. */
    l.onUiLang(function (lang) {
      if (window.JarvisI18n) JarvisI18n.set(lang);
    });
    /* Dates inside panels were drawn in the old language; draw them again. */
    window.addEventListener('jarvis:ui-lang', hydrateFromCache);

    l.on('ready', function () { greetOnArrival(l); });

    l.on('transcript', function (m) {
      setTranscript(m && m.text, !!(m && m.final));
    });
    l.on('utterance', function (m) {
      setTranscript(m && m.text, true);
    });
    /* The footer line that used to carry these is gone; the command field is
       where the eye already is when a typed command could not be sent. */
    l.on('log', function (msg) {
      const input = document.getElementById('ask');
      if (!input || !msg) return;
      input.placeholder = String(msg);
      clearTimeout(askHintTimer);
      askHintTimer = setTimeout(function () { input.placeholder = ASK_PLACEHOLDER; }, 4000);
    });
    /* The state line under the orb keeps the reason; the toast is the same
       words, for a glance that is not on the orb. */
    l.on('micNotice', function (msg) {
      showMicNotice(msg || 'Microphone unavailable');
      if (window.JarvisV2 && JarvisV2.setStateNotice) JarvisV2.setStateNotice(msg || 'Microphone unavailable');
    });
    l.on('voiceCue', function (info) {
      if (!window.JarvisV2 || !JarvisV2.setStateNotice) return;
      if (info && info.kind === 'cancel') JarvisV2.setStateNotice('Cancelled', 'CANCELLED');
      if (info && info.kind === 'barge') JarvisV2.setStateNotice('Interrupted — listening');
    });
    l.on('displayClear', function (m) {
      if (m && m.id) dismissFreeCard(m.id, 'cleared');
      else Object.keys(freeCards).forEach(function (id) {
        dismissFreeCard(id, 'cleared');
      });
    });
    /* next-turn free cards: clear when a new turn begins, not on this turn's done. */
    l.on('utterance', function () {
      clearNextTurnFreeCards();
    });
    l.on('activity', function () {
      /* First activity of a new turn also ages out previous next-turn cards. */
      clearNextTurnFreeCards();
    });
  }

  const ASK_PLACEHOLDER = 'Type a command…';
  let askHintTimer = null;

  /* ?say=<text> runs one turn as if it had been typed, so a wall tablet can be
     asked something by loading a URL. The parameter leaves the address at once
     (other parameters stay), so a reload never repeats it; sessionStorage
     guards against a second send within the same load. */
  const SAY_MAX = 300;
  const SAY_WAIT_MS = 20000;
  const SAY_REPEAT_MS = 30000; /* the same text again this soon is a double load */

  function takeSayParam() {
    let params;
    try { params = new URLSearchParams(location.search); } catch (e) { return null; }
    if (!params.has('say')) return null;
    const text = (params.get('say') || '').trim().slice(0, SAY_MAX);
    params.delete('say');
    try {
      const q = params.toString();
      history.replaceState(history.state, '', location.pathname + (q ? '?' + q : '') + location.hash);
    } catch (e) {}
    return text || null;
  }

  function wireSayParam(l) {
    const text = takeSayParam();
    if (!text) return;
    const key = 'jarvisSay:' + text;
    try {
      const last = Number(sessionStorage.getItem(key)) || 0;
      if (Date.now() - last < SAY_REPEAT_MS) return;
      sessionStorage.setItem(key, String(Date.now()));
    } catch (e) {}
    let done = false;
    const fire = function () {
      if (done) return;
      done = true;
      clearTimeout(timer);
      l.off('ready', fire);
      l.stopListen();
      l.sendUtterance(text);
    };
    const timer = setTimeout(function () {
      if (done) return;
      done = true;
      l.off('ready', fire);
      console.warn('[live-bridge] ?say= dropped: brain not ready within ' + (SAY_WAIT_MS / 1000) + ' s');
    }, SAY_WAIT_MS);
    l.on('ready', fire);
  }

  const OFFLINE_ASK = 'Jarvis is offline, command not sent';

  /* Enter sends the field as an utterance, the same turn a spoken one starts.
     Escape leaves the field so Space talks again. The submit listener is
     attached even when there is no brain: a form with no action reloads the
     page and drops ?mode= and ?live=, and a typed command has to say so. */
  function wireAsk(l) {
    const form = document.getElementById('ask-form');
    const input = document.getElementById('ask');
    if (!form || !input) return;
    if (form.dataset.askWired !== '1') {
      form.dataset.askWired = '1';
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        const text = input.value;
        if (!text.trim()) return;
        /* link is the live connection, which may arrive after this listener. */
        if (!link || !link.connected) {
          input.placeholder = OFFLINE_ASK;
          clearTimeout(askHintTimer);
          askHintTimer = setTimeout(function () { input.placeholder = ASK_PLACEHOLDER; }, 4000);
          return;
        }
        input.value = '';
        link.stopListen();
        link.sendUtterance(text);
      });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') input.blur();
      });
      input.addEventListener('blur', closeCompose);
    }
    /* The page opens ready to type. Not on a touch screen: there focus pops
       the keyboard over the desk, and the compose button is the way in. The
       boot animation keeps the footer out of reach for a moment, so it is
       asked again once the brain is there, if nothing else took the focus.
       Offline there is nothing to wait for, and stealing focus would hide
       the message the failed send just wrote. */
    if (!l || form.dataset.askLive === '1') return;
    form.dataset.askLive = '1';
    const touch = window.matchMedia && matchMedia('(pointer: coarse)').matches;
    function focusAsk() {
      if (touch) return;
      const active = document.activeElement;
      if (active && active !== document.body && active !== input) return;
      try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); }
    }
    focusAsk();
    setTimeout(focusAsk, 1500);
    l.on('ready', focusAsk);
  }

  /* ---------- Greeting on arrival ----------
     Open the page with ?greet=1 and JARVIS says hello by himself: the `say`
     path, straight to the voice, no model asked. Picked at random so unlocking
     twice in a row does not sound like a recording. The window stays open
     across a screen lock, so coming back after a minute away is an arrival
     too; a reconnect after a dropped socket is not. */
  const GREETINGS = [
    'All systems online. Ready for your command.',
    'All systems nominal. Ready when you are, sir.',
    'Everything is running. Standing by, sir.',
    'Systems check complete. At your service.',
    'Online and listening. What can I do for you?',
    'All green across the board. Ready when you are.',
    'Back with you, sir. Everything is in order.',
    'Systems are up. Awaiting your instructions.',
    'Welcome back, sir. All systems steady.',
    'Powered up and standing by, sir.',
  ];
  const WANTS_GREETING = new URLSearchParams(location.search).has('greet');
  const AWAY_MS = 60000;
  let greeted = false;
  let awaySince = 0;

  function greetOnArrival(l) {
    if (!WANTS_GREETING || greeted || !l) return;
    greeted = true;
    setTimeout(function () {
      if (l.mode !== 'idle') return;
      l.say(GREETINGS[Math.floor(Math.random() * GREETINGS.length)], 'en');
    }, 600);
  }

  function markAway() { if (!awaySince) awaySince = Date.now(); }
  function markBack() {
    if (!WANTS_GREETING) return;
    const away = awaySince ? Date.now() - awaySince : 0;
    awaySince = 0;
    if (away < AWAY_MS) return;
    greeted = false;
    greetOnArrival(link);
  }
  document.addEventListener('visibilitychange', function () { document.hidden ? markAway() : markBack(); });
  window.addEventListener('blur', markAway);
  window.addEventListener('focus', markBack);

  /* ---------- Compose ----------
     A phone has no space bar and the field sits under the panels, so this
     button is the way into it: tap, and the field comes up with the keyboard.
     The phone breakpoint is the only thing that shows the button. The tap is
     also the gesture a phone demands before any audio may play, so the audio
     context is resumed here. */
  const PHONE = '(max-width: 720px), (max-height: 520px) and (pointer: coarse)';
  let composing = false;
  let vvFrame = null;
  let vvSeen = '';

  function onPhone() {
    return window.matchMedia ? matchMedia(PHONE).matches : false;
  }

  /* Where the phone is actually looking. The window is fixed, so it hangs off
     the layout viewport, which the keyboard does not shrink; the visual
     viewport is both shrunk by the keyboard and scrolled away to reveal the
     focused field. Those two numbers go to the CSS, which puts the window over
     what is on screen. Read per frame while it is open: the scroll and the
     resize arrive separately and mid-animation, and one without the other
     leaves the field halfway up the screen. */
  function trackViewport() {
    const vv = window.visualViewport;
    const top = vv ? Math.round(vv.offsetTop) : 0;
    const height = Math.round(vv ? vv.height : window.innerHeight);
    const seen = top + ':' + height;
    if (seen !== vvSeen) {
      vvSeen = seen;
      const style = document.documentElement.style;
      style.setProperty('--vv-top', top + 'px');
      style.setProperty('--vv-h', height + 'px');
      document.body.classList.toggle('kb-up', window.innerHeight - height - top > 40);
    }
    vvFrame = composing ? requestAnimationFrame(trackViewport) : null;
  }

  function closeCompose() {
    if (!composing) return;
    composing = false;
    document.body.classList.remove('composing');
    document.body.classList.remove('kb-up');
    document.documentElement.style.removeProperty('--vv-top');
    document.documentElement.style.removeProperty('--vv-h');
    if (vvFrame !== null) cancelAnimationFrame(vvFrame);
    vvFrame = null;
    vvSeen = '';
  }

  /* One field, in the footer on a desk and in the window on a phone. Moving it
     rather than keeping a second one means the wiring above holds for both. */
  function placeField() {
    const form = document.getElementById('ask-form');
    const sheet = document.getElementById('compose-sheet');
    const footer = document.querySelector('.footer');
    if (!form || !sheet || !footer) return;
    const home = onPhone() ? sheet : footer;
    if (form.parentElement !== home) {
      if (home === footer) footer.insertBefore(form, footer.querySelector('.footer-spacer'));
      else home.appendChild(form);
    }
    if (!onPhone()) closeCompose();
  }

  function wireCompose(l) {
    const btn = document.getElementById('btn-talk');
    const input = document.getElementById('ask');
    const veil = document.getElementById('compose-veil');
    if (!btn || !input) return;
    placeField();
    if (window.matchMedia) {
      const mq = matchMedia(PHONE);
      if (mq.addEventListener) mq.addEventListener('change', placeField);
      else if (mq.addListener) mq.addListener(placeField);
    }
    btn.addEventListener('click', function () {
      /* An answer in progress is left alone: sending the field cancels it. */
      l.resumeAudio();
      composing = true;
      document.body.classList.add('composing');
      trackViewport();
      /* The window is already over what is on screen, so the page must not be
         scrolled to reveal the field: that is what moved the desk away. */
      try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); }
    });
    /* tapping the room behind the window puts it away */
    if (veil) veil.addEventListener('click', function () { input.blur(); });
  }

  function init() {
    hydrateFromCache();
    /* Before either early return: the form's native submit reloads the page. */
    wireAsk(null);

    if (liveOff) {
      setConnection('offline', 'live=0 · offline');
      return null;
    }

    if (!window.CoreLink || typeof CoreLink.create !== 'function') {
      console.error('[live-bridge] CoreLink missing');
      setConnection('offline', 'CoreLink missing');
      return null;
    }

    const l = CoreLink.create({
      bindKeys: true,
      bindVoiceTestKeys: false,
    });
    wire(l);
    wireAsk(l);
    wireCompose(l);
    if (window.JarvisTranscript) JarvisTranscript.wire(l);
    if (window.JarvisAgents) JarvisAgents.wire(l);
    if (window.JarvisMeters) JarvisMeters.wire(l);
    window.JarvisCoreLink = l;
    wireSayParam(l);
    l.connect();
    return l;
  }

  window.LiveBridge = {
    init: init,
    renderPackStrip: renderPackStrip,
    showFreeCard: showFreeCard,
    dismissFreeCard: dismissFreeCard,
    FIXED: FIXED,
    RENDERERS: RENDERERS,
    fitAll: fitAll,
    fitPanel: fitPanel,
  };

  let fitTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(fitTimer);
    fitTimer = setTimeout(fitAll, 120);
  });

  function start() {
    if (window.__liveBridgeStarted) return;
    window.__liveBridgeStarted = true;
    init();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
