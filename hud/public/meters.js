/* The two meters in the header: what the voice has used, and what Claude cost.

   Both figures are worked out by the brain (voice_credits, claude_cost) and
   only drawn here, so the screen and what JARVIS says cannot disagree. Each
   pill opens its detail on hover and closes it when the pointer leaves; a
   click pins it, Esc or a click elsewhere closes it. The detail is the desk's
   own menu glass (.jm), the same piece the model picker opens.

   Decided in docs/mockups/2026-12-18-usage-meters: both meters show what is
   used, not what is left -- the voice in percent of this period's allowance,
   amber when this period's pace runs out before the reset; the
   Claude pill shows the real bill of the organisation's API keys this month,
   and the detail lists every key with the subscription apart, outside the
   total -- the subscription is what JARVIS' own calls would have cost at API
   prices, and it is never billed per token. The wall tablet shows neither. */
(function () {
  'use strict';

  const TEXT = {
    en: {
      voice: 'Voice', claude: 'Claude', left: 'credits left', leftWord: 'left', unknown: 'usage unknown', today: 'today',
      usedFig: 'credits used', usedPill: (pct) => pct + '% used',
      used: 'used', of: 'of', since: 'since', pace: 'pace', perDay: 'a day', thisPeriod: 'this period',
      reaches: 'reaches', afterReset: 'after the reset', daysWithout: 'days without a voice', outSince: 'used up',
      resets: 'resets', inDays: 'in', days: 'days', lastKnown: 'last known', at: 'at',
      noteLow: (when, n) => 'At this pace the voice runs out around ' + when + ', ' + n + ' days before the reset. After that JARVIS speaks with the browser voice.',
      noteOut: (until) => until ? 'Used up. Until the reset on ' + until + ' JARVIS speaks with the browser voice.' : 'Used up. JARVIS speaks with the browser voice until it is topped up.',
      noteUnknown: 'The voice’s service does not answer. JARVIS asks again with the next answer.',
      noteDollars: 'This service has no monthly allowance, so there is no reset to reach.',
      updated: 'Updated',
      perApi: 'per API', bill: 'API bill', value: 'value', through: 'through', byKey: 'Per API',
      subscription: 'subscription', subNote: 'Subscription: what JARVIS’ own calls would have cost at API prices. Paid by the subscription, so not in the total.',
      noKey: 'No admin key on the brain: only the subscription is shown.', billError: 'Anthropic did not answer; these are the last figures read.',
      where: 'Where it went', plan: 'Plan', window5: '5 hours', week: 'week', until: 'until',
      planWarm: (name, pct) => 'The ' + name + ' window is at ' + pct + ' %. JARVIS keeps its answers short until it resets.',
      planOut: 'A window of the plan is used up. JARVIS answers with the house’s own line until it opens again.',
      footBill: 'Bill from Anthropic’s cost API, a few hours behind. A new API key shows up by itself.',
      footValue: 'Worked out per call by the SDK, at API prices.',
      groups: { conversations: 'conversations', runners: 'runners', nightly: 'nightly work', other: 'other' },
      notYet: 'not in yet',
    },
    nl: {
      voice: 'Stem', claude: 'Claude', left: 'credits over', leftWord: 'over', unknown: 'verbruik onbekend', today: 'vandaag',
      usedFig: 'credits gebruikt', usedPill: (pct) => pct + '% gebruikt',
      used: 'gebruikt', of: 'van', since: 'sinds', pace: 'tempo', perDay: 'per dag', thisPeriod: 'deze periode',
      reaches: 'reikt tot', afterReset: 'na de reset', daysWithout: 'dagen zonder stem', outSince: 'op',
      resets: 'vernieuwt', inDays: 'over', days: 'dagen', lastKnown: 'laatst bekend', at: 'om',
      noteLow: (when, n) => 'In dit tempo is de stem rond ' + when + ' op, ' + n + ' dagen voor de reset. Daarna praat JARVIS met de browserstem.',
      noteOut: (until) => until ? 'Op. Tot de reset op ' + until + ' praat JARVIS met de browserstem.' : 'Op. JARVIS praat met de browserstem tot er aangevuld is.',
      noteUnknown: 'De dienst van de stem geeft geen antwoord. JARVIS vraagt het bij het volgende antwoord opnieuw.',
      noteDollars: 'Deze dienst heeft geen maandtegoed, dus er is geen reset om te halen.',
      updated: 'Bijgewerkt',
      perApi: 'per API', bill: 'API-rekening', value: 'waarde', through: 't/m', byKey: 'Per API',
      subscription: 'abonnement', subNote: 'Abonnement: wat JARVIS’ eigen aanroepen tegen API-prijzen gekost zouden hebben. Betaald via het abonnement, dus niet in het totaal.',
      noKey: 'Geen admin-sleutel op het brein: alleen het abonnement staat hier.', billError: 'Anthropic gaf geen antwoord; dit zijn de laatst gelezen cijfers.',
      where: 'Waar het heen ging', plan: 'Plan', window5: '5 uur', week: 'week', until: 'tot',
      planWarm: (name, pct) => 'Het ' + name + '-venster staat op ' + pct + ' %. JARVIS houdt zijn antwoorden kort tot de reset.',
      planOut: 'Een venster van het plan is op. JARVIS antwoordt met de eigen zin van het huis tot het weer open is.',
      footBill: 'Rekening uit Anthropics cost-API, loopt een paar uur achter. Een nieuwe API-key verschijnt vanzelf.',
      footValue: 'Per aanroep berekend door de SDK, tegen API-prijzen.',
      groups: { conversations: 'gesprekken', runners: 'runners', nightly: 'nachtwerk', other: 'overig' },
      notYet: 'nog niet bekend',
    },
  };
  const DAY = 86400000;

  let voice = null;
  let cost = null;
  let plan = null;
  let open = null; /* { kind: 'voice'|'claude', pinned, box } */
  let leaveTimer = 0;

  function lang() { return window.JarvisI18n && JarvisI18n.lang === 'nl' ? 'nl' : 'en'; }
  function t() { return TEXT[lang()]; }
  function loc() { return window.JarvisI18n ? JarvisI18n.locale() : 'en-GB'; }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function whole(n) { return Math.round(n).toLocaleString(loc()); }
  function usd(n) { return '$' + n.toLocaleString(loc(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function day(iso) { return new Date(iso).toLocaleDateString(loc(), { day: 'numeric', month: 'short' }).replace('.', ''); }
  function longDay(iso) { return new Date(iso).toLocaleDateString(loc(), { day: 'numeric', month: 'long' }); }
  function clock(iso) { return new Date(iso).toLocaleTimeString(loc(), { hour: '2-digit', minute: '2-digit' }); }
  function monthName(month) { return new Date(month + '-15T12:00:00Z').toLocaleDateString(loc(), { month: 'long' }); }
  function monthShort(month) { return new Date(month + '-15T12:00:00Z').toLocaleDateString(loc(), { month: 'short' }).replace('.', ''); }
  function daysFrom(a, b) { return Math.max(1, Math.round((Date.parse(b) - Date.parse(a)) / DAY)); }
  function tablet() { return document.documentElement.classList.contains('tablet'); }

  /* ---------------- the voice ---------------- */

  /* What is used is the allowance less what is left; the service reports both. */
  function usedOf(left, limit) { return Math.max(0, limit - left); }
  function usedPercent(c) {
    return c.left !== null && c.limit ? Math.min(100, Math.round((usedOf(c.left, c.limit) / c.limit) * 100)) : null;
  }

  function voicePill() {
    const pill = document.getElementById('pill-voice');
    if (!pill) return;
    if (!voice || tablet()) { pill.hidden = true; return; }
    pill.hidden = false;
    pill.dataset.lvl = voice.level;
    const pct = usedPercent(voice);
    const value = document.getElementById('voice-val');
    if (voice.level === 'unknown') value.textContent = '—';
    else if (voice.level === 'out') value.textContent = lang() === 'nl' ? 'op' : 'out';
    else if (pct !== null) value.textContent = pct + '%';
    else value.textContent = voice.unit === 'dollars' ? usd(voice.left) : whole(voice.left);
    pill.setAttribute('aria-label', t().voice + ': ' + (voice.level === 'unknown' ? t().unknown : pct !== null ? t().usedPill(pct) : value.textContent));
    /* The ticks fill as the allowance is used, like the plan's windows. */
    const lit = voice.level === 'out' ? 8 : pct === null ? 0 : Math.round((pct / 100) * 8);
    document.getElementById('voice-ticks').innerHTML = Array.from({ length: 8 }, (_, i) => '<i' + (i < lit ? ' class="on"' : '') + '></i>').join('');
  }

  function voiceDetail() {
    const s = t();
    const c = voice;
    let html = '<div class="jm-h"><b>' + esc(s.voice) + '</b><span>' + (c.unit === 'dollars' ? 'Fish Audio' : 'ElevenLabs') + '</span></div><div class="md">';
    if (c.left === null) {
      html += '<div class="md-fig"><b>—</b><em>' + esc(s.unknown) + '</em></div>';
      const last = c.lastKnown;
      if (last) {
        const figure = c.unit === 'dollars' ? usd(last.left) + ' ' + s.leftWord
          : last.limit ? whole(usedOf(last.left, last.limit)) + ' ' + s.of + ' ' + whole(last.limit) + ' ' + s.used
          : whole(last.left) + ' ' + s.leftWord;
        html += '<div class="md-rows"><div><span>' + esc(s.lastKnown) + '</span><b>' + esc(figure) +
          '<small>' + esc(s.at + ' ' + clock(last.at)) + '</small></b></div></div>';
      }
      return html + '<div class="md-note">' + esc(s.noteUnknown) + '</div></div>';
    }
    if (c.unit === 'dollars') {
      html += '<div class="md-fig"><b>' + esc(usd(c.left)) + '</b><em>' + esc(s.leftWord) + '</em></div>';
      const note = c.level === 'out' ? s.noteOut(null) : s.noteDollars;
      return html + '<div class="md-note">' + esc(note) + '</div><div class="md-foot">' + esc(s.updated + ' ' + clock(c.at)) + '</div></div>';
    }
    const pct = usedPercent(c);
    html += c.limit
      ? '<div class="md-fig"><b>' + esc(whole(usedOf(c.left, c.limit))) + '</b><em>' + esc(s.usedFig + (c.periodStart ? ' ' + s.since + ' ' + day(c.periodStart) : '')) + '</em>' +
        '<span class="pct">' + pct + '<small>%</small></span></div>'
      : '<div class="md-fig"><b>' + esc(whole(c.left)) + '</b><em>' + esc(s.left) + '</em></div>';
    if (c.periodStart && c.resetsAt) {
      const n = daysFrom(c.periodStart, c.resetsAt);
      const elapsed = Math.min(n, Math.max(0, Math.floor((Date.parse(c.at) - Date.parse(c.periodStart)) / DAY)));
      const lasts = c.level === 'out' ? 0 : c.runsOutAt ? Math.max(0, Math.ceil((Date.parse(c.runsOutAt) - Date.parse(c.at)) / DAY)) : n;
      /* Lit is what is used, as on the pill: the days gone. Unlit is what the
         rest reaches at this pace; hatched, the days it does not. */
      let ticks = '';
      for (let i = 0; i < n; i++) {
        const cls = i < elapsed ? 'on' : i < elapsed + lasts ? '' : 'dry';
        ticks += cls ? '<i class="' + cls + '"></i>' : '<i></i>';
      }
      html += '<div class="md-bar"><div class="md-ticks" style="--n:' + n + '">' + ticks + '</div>' +
        '<div class="md-mark" style="left:' + ((elapsed / n) * 100).toFixed(2) + '%"><span>' + esc(s.today) + '</span></div></div>' +
        '<div class="md-axis"><span>' + esc(day(c.periodStart)) + '</span><span>' + esc(day(c.resetsAt)) + '</span></div>';
    }
    let rows = '';
    if (c.limit !== null) {
      rows += '<div><span>' + esc(s.leftWord) + '</span><b>' + esc(whole(c.left) + ' ' + s.of + ' ' + whole(c.limit)) + '</b></div>';
    }
    if (c.perDay !== null) {
      rows += '<div><span>' + esc(s.pace) + '</span><b>≈ ' + esc(whole(c.perDay) + ' ' + s.perDay) + '<small>' + esc(s.thisPeriod) + '</small></b></div>';
    }
    if (c.resetsAt) {
      if (c.level === 'out') rows += '<div class="warn"><span>' + esc(s.reaches) + '</span><b>' + esc(s.outSince) + '</b></div>';
      else if (c.runsOutAt) {
        rows += '<div class="' + (c.level === 'low' ? 'warn' : '') + '"><span>' + esc(s.reaches) + '</span><b>± ' + esc(day(c.runsOutAt)) +
          '<small>' + esc(daysFrom(c.runsOutAt, c.resetsAt) + ' ' + s.daysWithout) + '</small></b></div>';
      } else rows += '<div><span>' + esc(s.reaches) + '</span><b>' + esc(s.afterReset) + '</b></div>';
      rows += '<div><span>' + esc(s.resets) + '</span><b>' + esc(day(c.resetsAt)) + '<small>' + esc(s.inDays + ' ' + daysFrom(c.at, c.resetsAt) + ' ' + s.days) + '</small></b></div>';
    }
    html += '<div class="md-rows">' + rows + '</div>';
    let note = '';
    if (c.level === 'out') note = s.noteOut(c.resetsAt ? longDay(c.resetsAt) : null);
    else if (c.level === 'low' && c.runsOutAt && c.resetsAt) note = s.noteLow(longDay(c.runsOutAt), daysFrom(c.runsOutAt, c.resetsAt));
    if (note) html += '<div class="md-note">' + esc(note) + '</div>';
    return html + '<div class="md-foot">' + esc(s.updated + ' ' + clock(c.at)) + '</div></div>';
  }

  /* ---------------- Claude ---------------- */

  function planLevel() {
    if (!plan) return 'ok';
    if (plan.status === 'rejected') return 'out';
    return plan.status === 'warning' ? 'low' : 'ok';
  }

  function claudePill() {
    const pill = document.getElementById('pill-claude');
    if (!pill) return;
    if (!cost || tablet()) { pill.hidden = true; return; }
    pill.hidden = false;
    pill.dataset.lvl = planLevel();
    const s = t();
    const billed = cost.bill !== null;
    document.getElementById('claude-val').textContent = usd(billed ? cost.bill.total : cost.subscription.total);
    document.getElementById('claude-suf').textContent = billed ? monthShort(cost.month) : s.value;
  }

  function bars(values, todayIndex) {
    const known = values.filter((v) => typeof v === 'number');
    const max = Math.max(0.01, ...known);
    return values.map((v, i) => {
      if (i > todayIndex) return '<i class="later"></i>';
      if (typeof v !== 'number') return '<i class="lag" title="' + esc(t().notYet) + '"></i>';
      return '<i' + (i === todayIndex ? ' class="today"' : '') + ' style="height:' + Math.max(4, Math.round((v / max) * 100)) + '%"></i>';
    }).join('');
  }

  function split(label, frac, amount, cls) {
    return '<div class="md-split' + (cls ? ' ' + cls : '') + '"><span>' + esc(label) + '</span><span class="t"><i style="width:' +
      Math.round(Math.max(0, Math.min(1, frac)) * 100) + '%"></i></span><b>' + esc(usd(amount)) + '</b></div>';
  }

  function win(label, w) {
    if (!w || typeof w.utilization !== 'number') return '';
    const pct = Math.round(w.utilization);
    const color = pct >= 100 ? 'var(--red)' : pct >= 80 ? 'var(--meter-amber)' : 'var(--cyan)';
    const reset = w.resetsAt ? t().until + ' ' + new Date(w.resetsAt).toLocaleString(loc(), { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : '';
    return '<div class="md-split win" style="--c:' + color + '"><span>' + esc(label) + '<small>' + esc(reset) + '</small></span><span class="t"><i style="width:' +
      Math.min(100, pct) + '%"></i></span><b>' + pct + ' %</b></div>';
  }

  function claudeDetail() {
    const s = t();
    const c = cost;
    const todayIndex = new Date().getDate() - 1;
    const billed = c.bill !== null;
    let html = '<div class="jm-h"><b>' + esc(s.claude) + '</b><span>' + esc(s.perApi + ' · ' + monthName(c.month)) + '</span></div><div class="md">';
    if (billed) {
      html += '<div class="md-fig"><b>' + esc(usd(c.bill.total)) + '</b><em>' + esc(s.bill + ', ' + monthName(c.month)) + '</em>' +
        (c.bill.through ? '<span class="pct"><small>' + esc(s.through + ' ' + day(c.bill.through) + ' ' + clock(c.bill.through)) + '</small></span>' : '') + '</div>';
      html += '<div class="md-days" style="--n:' + c.days + '">' + bars(c.bill.perDay, todayIndex) + '</div>';
    } else {
      html += '<div class="md-fig"><b>' + esc(usd(c.subscription.total)) + '</b><em>' + esc(s.subscription + ', ' + monthName(c.month)) + '</em>' +
        '<span class="pct"><small>' + esc(s.today) + '</small>' + esc(usd(c.subscription.today)) + '</span></div>';
      html += '<div class="md-days" style="--n:' + c.days + '">' + bars(c.subscription.perDay, todayIndex) + '</div>';
    }
    html += '<div class="md-axis"><span>1 ' + esc(monthShort(c.month)) + '</span><span>' + c.days + ' ' + esc(monthShort(c.month)) + '</span></div>';

    if (billed) {
      const top = Math.max(0.01, ...c.bill.keys.map((k) => k.dollars));
      html += '<div class="md-sec">' + esc(s.byKey) + '</div><div class="md-rows">' +
        c.bill.keys.map((k) => split(k.name, k.dollars / top, k.dollars)).join('') +
        split(s.subscription, 1, c.subscription.total, 'sub') + '</div>' +
        '<div class="md-subnote">' + esc(s.subNote) + '</div>';
      if (c.bill.error) html += '<div class="md-note">' + esc(s.billError) + '</div>';
    } else {
      const top = Math.max(0.01, ...c.subscription.kinds.map((k) => k.dollars));
      html += '<div class="md-sec">' + esc(s.where) + '</div><div class="md-rows">' +
        c.subscription.kinds.map((k) => split(s.groups[k.name] || k.name, k.dollars / top, k.dollars)).join('') + '</div>' +
        '<div class="md-note">' + esc(s.noKey) + '</div>';
    }

    if (plan && (plan.session || plan.week)) {
      html += '<div class="md-sec">' + esc(s.plan) + '</div><div class="md-rows">' + win(s.window5, plan.session) + win(s.week, plan.week) + '</div>';
      const level = planLevel();
      const bound = plan.binding === 'session' ? plan.session : plan.week;
      if (level === 'low' && bound && typeof bound.utilization === 'number') {
        html += '<div class="md-note">' + esc(s.planWarm(plan.binding === 'session' ? s.window5 : s.week, Math.round(bound.utilization))) + '</div>';
      }
      if (level === 'out') html += '<div class="md-note">' + esc(s.planOut) + '</div>';
    }
    return html + '<div class="md-foot">' + esc(billed ? s.footBill : s.footValue) + '</div></div>';
  }

  /* ---------------- the detail: open on hover, pinned by a click ---------------- */

  function render(kind) { return kind === 'voice' ? voiceDetail() : claudeDetail(); }
  function pillOf(kind) { return document.getElementById(kind === 'voice' ? 'pill-voice' : 'pill-claude'); }

  function place(box, pill) {
    const r = pill.getBoundingClientRect();
    const w = box.offsetWidth;
    const x = Math.max(8, Math.min(r.right - w + 8, window.innerWidth - w - 8));
    box.style.left = Math.round(x) + 'px';
    box.style.top = Math.round(r.bottom + 10) + 'px';
  }

  function show(kind, pinned) {
    const pill = pillOf(kind);
    if (!pill || pill.hidden) return;
    if ((kind === 'voice' && !voice) || (kind === 'claude' && !cost)) return;
    if (open && open.kind !== kind) close();
    if (!open) {
      const box = document.createElement('div');
      box.className = 'jm meter-detail';
      box.setAttribute('role', 'dialog');
      box.addEventListener('mouseenter', () => clearTimeout(leaveTimer));
      box.addEventListener('mouseleave', () => { if (open && !open.pinned) leaveSoon(); });
      document.body.appendChild(box);
      open = { kind, pinned: false, box };
    }
    open.pinned = open.pinned || pinned;
    open.box.dataset.lvl = pill.dataset.lvl || 'ok';
    open.box.setAttribute('aria-label', kind === 'voice' ? t().voice : t().claude);
    open.box.innerHTML = render(kind);
    pill.setAttribute('aria-expanded', 'true');
    place(open.box, pill);
  }

  function close() {
    clearTimeout(leaveTimer);
    if (!open) return;
    const pill = pillOf(open.kind);
    if (pill) pill.setAttribute('aria-expanded', 'false');
    open.box.remove();
    open = null;
  }

  function leaveSoon() {
    clearTimeout(leaveTimer);
    /* Long enough to cross the gap between the pill and its detail. */
    leaveTimer = setTimeout(() => { if (open && !open.pinned) close(); }, 220);
  }

  function refresh(kind) {
    if (kind === 'voice') voicePill(); else claudePill();
    if (open && open.kind === kind) show(kind, false);
  }

  function bind(kind) {
    const pill = pillOf(kind);
    if (!pill) return;
    pill.addEventListener('mouseenter', () => { clearTimeout(leaveTimer); if (!open || !open.pinned) show(kind, false); });
    pill.addEventListener('mouseleave', () => { if (open && !open.pinned) leaveSoon(); });
    pill.addEventListener('focus', () => { if (!open || !open.pinned) show(kind, false); });
    pill.addEventListener('blur', () => { if (open && !open.pinned) leaveSoon(); });
    pill.addEventListener('click', (e) => {
      e.stopPropagation();
      if (open && open.kind === kind && open.pinned) { close(); return; }
      show(kind, true);
    });
  }

  document.addEventListener('pointerdown', (e) => {
    if (!open) return;
    if (open.box.contains(e.target) || pillOf(open.kind).contains(e.target)) return;
    close();
  }, true);
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) close(); });
  window.addEventListener('resize', close);
  window.addEventListener('jarvis:ui-lang', () => { voicePill(); claudePill(); if (open) show(open.kind, false); });

  function start() { bind('voice'); bind('claude'); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

  window.JarvisMeters = {
    /** Listens to a CoreLink for the two meters and the plan's windows. */
    wire(link) {
      if (typeof link.onVoiceCredits === 'function') {
        link.onVoiceCredits((m) => { voice = (m && m.credits) || null; refresh('voice'); });
      }
      if (typeof link.onClaudeCost === 'function') {
        link.onClaudeCost((m) => { cost = (m && m.cost) || null; refresh('claude'); });
      }
      link.onUsage((u) => { plan = u || null; refresh('claude'); });
    },
  };
})();
