/* Jarvis FUI v2-next — live production HUD (anim + CoreLink).
   Visual design frozen (usage-pass2 look at rest). Boot + focus animation kept.

   Core WS focus contract (jarvis-core PR #11 — FINAL):
     {kind:'focus', panel:string, cue?: DisplayCue}
       panel = desk topic (weather|agenda|mail|work|notes|+packs). Cue-gated like
       v1 displays (focus applies when cue fires, not on arrival). Change-only.
       Also emitted in non-briefing turns. Core is source of truth.
     {kind:'unfocus'} — end of turn (done / error / client cancel).
     done.briefing?: boolean (typed).
     usage persisted server-side; sent on connect after ≥1 turn since that deploy.
   Interim client focus derivation: fallback ONLY if Core never sent focus on this
   connection (core-link.js). Never double-fires with Core focus.
   Stale focus guard: 20s (not a short idle timer — would fight Core unfocus).
   'system' is never Core-focused; client key S still focuses it.

   Single WebSocket owned by CoreLink (live-bridge.js). ?usage= still overrides gauges.
   ?t= / ?live=0 skip boot to resting. ?boot=replay / B. ?focus= after boot.
   Keys: Space or a tap on the orb talks (CoreLink) · 1-4 voice test only with ?dev=1|?live=0 ·
         B boot · W/A/N/M/P/S focus · Esc unfocus.
*/

/* Tablet mode: a lighter HUD for a low-end wall tablet. Opt-in only, by
   ?mode=tablet, or by a Fully Kiosk user agent as backup if the start URL
   dropped the query. Never persisted, and any leftover jarvisMode is cleared
   so a laptop on the same origin keeps the full desk. The flag is also set
   in the head of index.html, before orb-swarm.js and core-link.js read it. */
try { localStorage.removeItem('jarvisMode'); } catch (e) { /* storage may be unavailable */ }
const TABLET = (() => {
  try {
    if (new URLSearchParams(location.search).get('mode') === 'tablet') return true;
  } catch (e) { /* ignore a bad query and fall through */ }
  try { return /Fully/i.test(navigator.userAgent || ''); } catch (e) { return false; }
})();
if (TABLET) document.documentElement.classList.add('tablet');
else document.documentElement.classList.remove('tablet');
window.JARVIS_TABLET = TABLET;
/* Device pixels per CSS pixel for the canvases: the tablet's GPU fill rate is
   the bottleneck, so it draws at one. */
const DPR_CAP = TABLET ? 1 : 2;

/* The orb's hue follows the voice state like the desk's --hue does (styles.css),
   eased along the shorter way round the colour wheel. */
const STATE_HUE = { idle: 200, listening: 268, thinking: 38, speaking: 145 };
let HUE = 200;
const ACCENT = 22; /* orange/amber accents like the pin */

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}


/* Voice / demo state — drives energy, ring speed, sweep, bloom */
let voiceState = 'idle'; /* idle | listening | thinking | speaking */
let waveAmp = 0.55; /* waveform amplitude multiplier, eased each frame (advanceMotion) */
let presetWave = 0.55; /* the voice state's amplitude when there is no live level */
let liveAudioLevel = 0; /* 0..1 from CoreLink playback */
let liveAudioAt = -Infinity; /* when the last level arrived, performance.now() */
let audioEnv = 0; /* liveAudioLevel smoothed: quick to rise, slower to fall */
let audioPeak = 0.15; /* recent loudest level, falling slowly: the scale for audioEnv */
function setLiveAudioLevel(n) {
  liveAudioLevel = Math.max(0, Math.min(1, Number(n) || 0));
  liveAudioAt = performance.now();
}
/* The microphone's level while listening, raw RMS from CoreLink. Only the
   figure reads it: its ears swell with the voice they hear. */
let micLevel = 0;
let micAt = -Infinity;
function setMicLevel(n) {
  micLevel = Math.max(0, Math.min(1, Number(n) || 0));
  micAt = performance.now();
}

let ringSpeedMul = 1;
let sweepMul = 1;
let bloomMul = 1;

const VOICE_PRESETS = {
  idle:      { energyBase: 0.38, energyAmp: 0.18, breatheHz: 1.15, ring: 1.0,  sweep: 0.9,  bloom: 1.0,  wave: 0.0  },
  listening: { energyBase: 0.55, energyAmp: 0.22, breatheHz: 2.2,  ring: 1.55, sweep: 1.7,  bloom: 1.35, wave: 0.28 },
  thinking:  { energyBase: 0.68, energyAmp: 0.18, breatheHz: 3.1,  ring: 2.2,  sweep: 2.4,  bloom: 1.65, wave: 0.18 },
  speaking:  { energyBase: 0.78, energyAmp: 0.28, breatheHz: 2.6,  ring: 1.85, sweep: 1.9,  bloom: 2.15, wave: 1.65 },
};

const STATUS_COPY = {
  idle:      { label: 'STANDBY',  sub: 'Neural core · idle breathe' },
  listening: { label: 'LISTENING', sub: 'Mic open · hearing' },
  thinking:  { label: 'THINKING',  sub: 'Composer · synthesizing' },
  speaking:  { label: 'SPEAKING',  sub: 'TTS · through-orb waveform' },
};

/* A mic failure, a cancel, or the offline line. Cleared when the voice
   actually changes, and on a short timer so a cue does not stay up. */
let stateNotice = '';
let stateHeadline = '';
let stateNoticeTimer = 0;

function offlineLine() {
  const conn = document.documentElement.getAttribute('data-conn');
  if (!conn || conn === 'online') return '';
  if (document.documentElement.getAttribute('data-live') === '0') return 'Brain offline';
  return 'Brain offline, reconnecting…';
}

function paintStateCopy() {
  const copy = STATUS_COPY[voiceState] || STATUS_COPY.idle;
  const orbState = document.getElementById('orb-state');
  const orbSub = document.getElementById('orb-sub');
  const label = document.querySelector('.orb-label');
  let sub = copy.sub;
  let headline = copy.label;
  if (stateNotice && (voiceState === 'idle' || voiceState === 'listening')) {
    sub = stateNotice;
    if (stateHeadline) headline = stateHeadline;
  } else if (voiceState === 'idle') {
    const offline = offlineLine();
    if (offline) sub = offline;
  }
  if (orbState) orbState.textContent = headline;
  if (orbSub) orbSub.textContent = sub;
  if (label) label.classList.toggle('is-cue', !!stateNotice);
}

function setStateNotice(text, headline) {
  stateNotice = text || '';
  stateHeadline = headline || '';
  clearTimeout(stateNoticeTimer);
  paintStateCopy();
  if (!stateNotice) return;
  stateNoticeTimer = setTimeout(() => {
    stateNotice = '';
    stateHeadline = '';
    paintStateCopy();
  }, 2400);
}

function applyVoicePreset(state) {
  if (TABLET) markActivity();
  if (state !== 'idle') {
    stateNotice = '';
    stateHeadline = '';
    clearTimeout(stateNoticeTimer);
  }
  voiceState = state;
  const p = VOICE_PRESETS[state] || VOICE_PRESETS.idle;
  ringSpeedMul = p.ring;
  sweepMul = p.sweep;
  bloomMul = p.bloom;
  presetWave = p.wave;
  document.documentElement.setAttribute('data-voice', state);
  paintStateCopy();
}


function idleEnergy(t) {
  const p = VOICE_PRESETS[voiceState] || VOICE_PRESETS.idle;
  const breathe = Math.sin(t * p.breatheHz) * 0.5 + 0.5;
  return p.energyBase + breathe * p.energyAmp;
}

/* Outer containment hairline radius, as a multiple of orb R.
   Shared by the containment stroke and the radar sweep reach. */
const OUTER_CONTAINMENT = 1.08;

/* Sparse ring language — thinner/fewer than option C, cyan-only */
const RING_LAYERS = [
  { r: 0.34, style: 'solid', w: 0.7, speed: 0, alpha: 0.28 },
  { r: 0.42, style: 'segs', segs: 4, gap: 0.42, w: 1.35, speed: 0.14, alpha: 0.48 },
  { r: 0.52, style: 'dash', dash: [2.5, 6], w: 0.7, speed: -0.16, alpha: 0.28 },
  { r: 0.62, style: 'segs', segs: 5, gap: 0.30, w: 1.5, speed: 0.08, alpha: 0.45 },
  { r: 0.72, style: 'ticks', tickN: 64, tickLen: 0.028, w: 0.7, speed: -0.05, alpha: 0.36 },
  { r: 0.84, style: 'segs', segs: 6, gap: 0.22, w: 1.15, speed: 0.07, alpha: 0.38 },
  { r: 0.96, style: 'dash', dash: [4, 5], w: 0.75, speed: -0.04, alpha: 0.22 },
  { r: 1.06, style: 'ticks', tickN: 72, tickLen: 0.018, w: 0.55, speed: 0.03, alpha: 0.20 },
];

/* Orb build gates for boot choreography. Resting state leaves all at full. */
const orbBoot = {
  core: 1,       /* 0..1 soft-core / plasma opacity */
  rings: RING_LAYERS.length, /* how many rings are revealed */
  ringDraw: 1,   /* 0..1 arc progress on the newest ring */
  sweep: true,   /* radar sweep armed */
  contain: true, /* outer containment hairline */
};

/* How long the swarm takes to arrive on boot. It reads as one move, so it is
   one number rather than the ring orb's staged build. */
const SWARM_BOOT_MS = 2400;

/* Deterministic plasma particles (seeded RNG — freeze frames stay stable) */
const PARTICLES = (() => {
  const rnd = seeded(0x4a525649); /* JARV */
  const list = [];
  for (let i = 0; i < (TABLET ? 48 : 160); i++) {
    const a = rnd() * Math.PI * 2;
    const rr = Math.pow(rnd(), 0.55); /* denser toward rim for plasma disk */
    list.push({
      a,
      r: 0.08 + rr * 0.88,
      size: 0.6 + rnd() * 2.2,
      phase: rnd() * Math.PI * 2,
      speed: 0.15 + rnd() * 0.55,
      bright: 0.35 + rnd() * 0.65,
      orbit: (rnd() - 0.5) * 0.12,
    });
  }
  return list;
})();

function drawArcSeg(ctx, cx, cy, r, a0, a1) {
  ctx.beginPath();
  ctx.arc(cx, cy, r, a0, a1);
  ctx.stroke();
}

/* ---------- Soft filled energy disk (deep navy → cyan rim) ---------- */
function drawSoftCore(ctx, cx, cy, R, hue, energy, t) {
  const pulse = 0.92 + 0.08 * Math.sin(t * (1.8 + (voiceState === 'speaking' ? 2.4 : voiceState === 'thinking' ? 1.6 : 0)));
  const coreR = R * (0.30 + energy * 0.018) * pulse; /* large filled disk, not a pin-point */
  const bm = bloomMul;

  /* Outer atmospheric bloom */
  let g = ctx.createRadialGradient(cx, cy, coreR * 0.55, cx, cy, coreR * (2.4 + bm * 0.35));
  g.addColorStop(0, `hsla(${hue},100%,55%,${(0.22 + energy * 0.18) * bm})`);
  g.addColorStop(0.35, `hsla(${hue},95%,48%,${(0.10 + energy * 0.08) * bm})`);
  g.addColorStop(0.7, `hsla(${hue},90%,40%,${0.03 * bm})`);
  g.addColorStop(1, `hsla(${hue},80%,35%,0)`);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, coreR * 2.6, 0, 7);
  ctx.fill();

  /* Filled disk body — deep navy center → luminous cyan rim */
  g = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR);
  g.addColorStop(0.0, `hsla(${HUE + 15}, 72%, 7%, 0.97)`);          /* deep navy heart */
  g.addColorStop(0.18, `hsla(${HUE + 12}, 78%, 11%, 0.94)`);
  g.addColorStop(0.40, `hsla(${hue}, 88%, 18%, 0.90)`);
  g.addColorStop(0.62, `hsla(${hue}, 95%, 36%, ${0.58 + energy * 0.18})`);
  g.addColorStop(0.82, `hsla(${hue}, 100%, 58%, ${0.78 + energy * 0.15})`);
  g.addColorStop(0.94, `hsla(${hue}, 100%, 72%, ${0.85 + energy * 0.12})`);
  g.addColorStop(1.0, `hsla(${hue}, 100%, 85%, ${0.55 + energy * 0.22})`);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, coreR, 0, 7);
  ctx.fill();

  /* Soft rim highlight ring */
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  g = ctx.createRadialGradient(cx, cy, coreR * 0.78, cx, cy, coreR * 1.08);
  g.addColorStop(0, `hsla(${hue},100%,70%,0)`);
  g.addColorStop(0.55, `hsla(${hue},100%,75%,${0.18 + energy * 0.2})`);
  g.addColorStop(0.85, `hsla(${hue},100%,85%,${0.45 + energy * 0.25})`);
  g.addColorStop(1, `hsla(${hue},100%,90%,0)`);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, coreR * 1.1, 0, 7);
  ctx.fill();

  /* Inner specular crescent (sphere volume cue) */
  g = ctx.createRadialGradient(
    cx - coreR * 0.28, cy - coreR * 0.32, 0,
    cx - coreR * 0.1, cy - coreR * 0.1, coreR * 0.7
  );
  g.addColorStop(0, `hsla(${hue},100%,88%,${0.14 + energy * 0.08})`);
  g.addColorStop(0.5, `hsla(${hue},90%,60%,0.04)`);
  g.addColorStop(1, `hsla(${hue},80%,40%,0)`);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, coreR * 0.92, 0, 7);
  ctx.fill();
  ctx.restore();

  return coreR;
}

/* Tablet: the nebula washes are one soft blob each, so they are drawn from a
   sprite rendered once per hue instead of five new gradients a frame. */
const nebulaSprite = { hue: null, canvas: null };
function getNebulaSprite(hue) {
  const h = Math.round(hue);
  if (nebulaSprite.hue === h && nebulaSprite.canvas) return nebulaSprite.canvas;
  const c = nebulaSprite.canvas || document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  x.clearRect(0, 0, 64, 64);
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, `hsla(${h},100%,70%,1)`);
  g.addColorStop(1, `hsla(${h},100%,50%,0)`);
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
  nebulaSprite.hue = h;
  nebulaSprite.canvas = c;
  return c;
}

/* ---------- Plasma / particle texture inside the disk ---------- */
function drawPlasma(ctx, cx, cy, coreR, hue, energy, t) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, coreR * 0.96, 0, 7);
  ctx.clip();
  ctx.globalCompositeOperation = 'lighter';

  /* Soft swirling nebula washes */
  for (let i = 0; i < 5; i++) {
    const ang = t * (0.18 + i * 0.05) + i * 1.3;
    const rr = coreR * (0.25 + (i % 3) * 0.18);
    const px = cx + Math.cos(ang) * rr * 0.55;
    const py = cy + Math.sin(ang * 0.9) * rr * 0.4;
    const rad = coreR * (0.35 + (i % 2) * 0.15);
    const a = (0.04 + energy * 0.05) * (0.7 + 0.3 * Math.sin(t * 1.2 + i));
    if (TABLET) {
      const prevA = ctx.globalAlpha;
      ctx.globalAlpha = prevA * a;
      ctx.drawImage(getNebulaSprite(hue), px - rad, py - rad, rad * 2, rad * 2);
      ctx.globalAlpha = prevA;
      continue;
    }
    const g = ctx.createRadialGradient(px, py, 0, px, py, rad);
    g.addColorStop(0, `hsla(${hue + i * 3},100%,70%,${a})`);
    g.addColorStop(1, `hsla(${hue},100%,50%,0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, rad, 0, 7);
    ctx.fill();
  }

  /* Speckled plasma particles */
  for (let i = 0; i < PARTICLES.length; i++) {
    const p = PARTICLES[i];
    const a = p.a + t * p.orbit + Math.sin(t * p.speed + p.phase) * 0.08;
    const breathe = 0.92 + 0.08 * Math.sin(t * (1.4 + p.speed) + p.phase);
    const rr = coreR * p.r * breathe;
    const x = cx + Math.cos(a) * rr;
    const y = cy + Math.sin(a) * rr * 0.92; /* slight vertical squash = sphere cue */
    const tw = 0.45 + 0.55 * Math.sin(t * (2.0 + p.speed) + p.phase);
    const alpha = (0.08 + energy * 0.12) * p.bright * tw;
    const sz = p.size * (0.7 + energy * 0.35);
    ctx.fillStyle = `hsla(${hue},100%,${70 + tw * 25}%,${alpha})`;
    ctx.beginPath();
    ctx.arc(x, y, sz, 0, 7);
    ctx.fill();
  }

  ctx.restore();
}

/* ---------- Thin sparse radar rings ---------- */
function drawRings(ctx, cx, cy, R, hue, energy, t) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const breathe = 1 + Math.sin(t * 0.55) * 0.01;
  const RR = R * breathe;

  /* faint hairline guides */
  for (let i = 0; i < 3; i++) {
    const rr = RR * (0.38 + i * 0.22);
    ctx.strokeStyle = `hsla(${hue},80%,60%,${0.04 + energy * 0.025})`;
    ctx.lineWidth = 0.45;
    ctx.beginPath();
    ctx.arc(cx, cy, rr, 0, 7);
    ctx.stroke();
  }

  RING_LAYERS.forEach((ring, ri) => {
    if (ri >= orbBoot.rings) return;
    const radius = RR * ring.r;
    const rot = (ring.speed || 0) * motion.ring + ri * 0.15;
    const pulse = 0.8 + 0.2 * Math.sin(t * 1.25 + ri * 0.7);
    const alpha = ring.alpha * pulse * (0.55 + energy * 0.65);
    ctx.lineCap = 'butt';
    ctx.strokeStyle = `hsla(${hue},100%,${66 + pulse * 16}%,${alpha})`;
    ctx.lineWidth = ring.w;
    const drawFrac =
      ri === orbBoot.rings - 1 ? Math.max(0.001, Math.min(1, orbBoot.ringDraw)) : 1;

    if (ring.style === 'solid') {
      ctx.beginPath();
      ctx.arc(cx, cy, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * drawFrac);
      ctx.stroke();
    } else if (ring.style === 'segs') {
      const n = ring.segs;
      const arcSpan = (Math.PI * 2) / n;
      const drawSpan = arcSpan * (1 - ring.gap);
      const nShow = Math.max(1, Math.ceil(n * drawFrac));
      for (let s = 0; s < nShow; s++) {
        const jitter = (s % 3 === 0) ? 0.12 : (s % 2 === 0 ? -0.08 : 0.04);
        const span = Math.max(0.08, drawSpan * (1 + jitter));
        const a0 = rot + s * arcSpan;
        drawArcSeg(ctx, cx, cy, radius, a0, a0 + span);
      }
    } else if (ring.style === 'dash') {
      ctx.setLineDash(ring.dash);
      ctx.lineDashOffset = -motion.ring * Math.abs(ring.speed) * 36 * Math.sign(ring.speed || 1);
      ctx.beginPath();
      ctx.arc(cx, cy, radius, rot, rot + Math.PI * 2 * drawFrac);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (ring.style === 'ticks') {
      const tickNCap = Math.max(1, Math.ceil((ring.tickN || 64) * drawFrac));
      const n = tickNCap;
      const len = RR * ring.tickLen;
      for (let i = 0; i < n; i++) {
        const a = rot + (i / n) * Math.PI * 2;
        const major = i % 8 === 0;
        const L = major ? len * 1.6 : len;
        const cos = Math.cos(a), sin = Math.sin(a);
        ctx.strokeStyle = `hsla(${hue},100%,${major ? 80 : 65}%,${alpha * (major ? 1.2 : 0.8)})`;
        ctx.lineWidth = major ? 1.05 : 0.55;
        ctx.beginPath();
        ctx.moveTo(cx + cos * (radius - L * 0.1), cy + sin * (radius - L * 0.1));
        ctx.lineTo(cx + cos * (radius + L), cy + sin * (radius + L));
        ctx.stroke();
      }
    }
  });

  ctx.restore();
}

/* ---------- Subtle crosshairs / radial ticks ---------- */
function drawCrosshairs(ctx, cx, cy, R, hue, energy, t) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const a = 0.10 + energy * 0.08;

  /* main axes — broken at core */
  ctx.strokeStyle = `hsla(${hue},100%,75%,${a})`;
  ctx.lineWidth = 0.85;
  const gap = R * 0.34;
  const outer = R * 1.02;
  ctx.beginPath();
  ctx.moveTo(cx - outer, cy); ctx.lineTo(cx - gap, cy);
  ctx.moveTo(cx + gap, cy); ctx.lineTo(cx + outer, cy);
  ctx.moveTo(cx, cy - outer); ctx.lineTo(cx, cy - gap);
  ctx.moveTo(cx, cy + gap); ctx.lineTo(cx, cy + outer);
  ctx.stroke();

  /* diagonal hairlines */
  ctx.strokeStyle = `hsla(${hue},100%,70%,${a * 0.55})`;
  ctx.lineWidth = 0.55;
  const dGap = R * 0.38;
  const dOut = R * 0.88;
  for (let i = 0; i < 4; i++) {
    const ang = Math.PI / 4 + i * (Math.PI / 2);
    const c = Math.cos(ang), s = Math.sin(ang);
    ctx.beginPath();
    ctx.moveTo(cx + c * dGap, cy + s * dGap);
    ctx.lineTo(cx + c * dOut, cy + s * dOut);
    ctx.stroke();
  }

  /* rotating micro ticks near core rim */
  const n = 20;
  const rot = motion.ring * 0.08;
  for (let i = 0; i < n; i++) {
    const ang = rot + (i / n) * Math.PI * 2;
    const r0 = R * 0.32;
    const r1 = R * (0.34 + (i % 5 === 0 ? 0.035 : 0.018));
    ctx.strokeStyle = `hsla(${hue},100%,80%,${0.14 + energy * 0.1})`;
    ctx.lineWidth = i % 5 === 0 ? 1.1 : 0.55;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
    ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
    ctx.stroke();
  }

  ctx.restore();
}

/* Radar sweep — ALWAYS visible in every voice state.
   Constant full-length bright cyan leading line + soft cyan conic trail.
   No energy gating, no speaking skip, no alpha pulsing to zero. */
function drawSweep(ctx, cx, cy, R, hue, energy, t) {
  if (!orbBoot.sweep) return;
  const ang = motion.sweep * 0.45;
  const wedge = 0.48;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';

  /* Soft cyan trailing wedge — cyan only, constant alpha floor */
  const g = ctx.createConicGradient(ang - wedge, cx, cy);
  const a = 0.22; /* fixed cyan floor — never grey, never zero */
  g.addColorStop(0, `hsla(${hue},100%,70%,0)`);
  g.addColorStop(0.001, `hsla(${hue},100%,80%,${a * 0.25})`);
  g.addColorStop((wedge * 0.55) / (Math.PI * 2), `hsla(${hue},100%,82%,${a * 0.65})`);
  g.addColorStop(wedge / (Math.PI * 2), `hsla(${hue},100%,88%,${a})`);
  g.addColorStop((wedge + 0.018) / (Math.PI * 2), `hsla(${hue},100%,75%,0)`);
  g.addColorStop(1, `hsla(${hue},100%,70%,0)`);
  ctx.fillStyle = g;
  const sweepR = R * OUTER_CONTAINMENT; /* match outer containment hairline */
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, sweepR, ang - wedge, ang);
  ctx.closePath();
  ctx.fill();

  /* Always-on hairline leading sweep — ~1 CSS px, no tip dot */
  const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
  ctx.strokeStyle = `hsla(${hue},100%,94%,0.95)`;
  ctx.lineWidth = Math.max(1, dpr); /* device-space: 1 CSS px */
  ctx.lineCap = 'butt';
  ctx.shadowColor = `hsla(${hue},100%,80%,0.45)`;
  ctx.shadowBlur = TABLET ? 0 : 2.5;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(ang) * sweepR, cy + Math.sin(ang) * sweepR);
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.restore();
}


let waveformCanvas = null;
function waveformLayer(w, h) {
  if (!waveformCanvas) waveformCanvas = document.createElement('canvas');
  if (waveformCanvas.width !== w || waveformCanvas.height !== h) {
    waveformCanvas.width = w;
    waveformCanvas.height = h;
  }
  const o = waveformCanvas.getContext('2d');
  o.setTransform(1, 0, 0, 1, 0, 0);
  o.clearRect(0, 0, w, h);
  return waveformCanvas;
}

function drawThroughWaveform(ctx, cx, cy, R, coreR, hue, energy, t) {
  const amp = waveAmp;
  if (amp < 0.08) return;

  const canvasW = ctx.canvas.width;
  const canvasH = ctx.canvas.height;
  const maxHalf = canvasW * 0.46;
  const halfW = Math.min(R * 1.28, maxHalf);
  const baseAmp = coreR * (0.20 + amp * 0.36);
  const steps = Math.max(180, Math.floor(halfW * 2.6));
  const padY = baseAmp * 2.8 + 24;

  /* One layer for the life of the page. A new canvas every frame is a full-size
     allocation, and the ring orb is already the heavier of the two. */
  const off = waveformLayer(canvasW, canvasH);
  const o = off.getContext('2d');
  o.globalCompositeOperation = 'lighter';

  function sampleY(u, layer) {
    const xNorm = u * 2 - 1;
    const env = Math.exp(-xNorm * xNorm * 0.85) * (0.65 + 0.35 * (1 - Math.abs(xNorm) * 0.25));
    const insideBoost = Math.abs(xNorm) < (coreR / halfW) ? 1.35 : 1.0;
    return (
      /* Phase speeds are fixed: with the amplitude in them, a wave whose
         amplitude follows the voice would jump sideways on every syllable. */
      Math.sin(u * Math.PI * (7 + layer * 3) + t * (6.2 + layer)) * baseAmp * env * insideBoost +
      Math.sin(u * Math.PI * (17 + layer * 5) + t * 10.3) * baseAmp * 0.32 * env +
      Math.sin(u * Math.PI * 31 + t * 9.5 + layer) * baseAmp * 0.12 * env * amp
    );
  }

  function strokeLayer(getY, alpha, lineW) {
    o.beginPath();
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const x = cx - halfW + u * halfW * 2;
      const y = cy + getY(u);
      if (i === 0) o.moveTo(x, y);
      else o.lineTo(x, y);
    }
    o.strokeStyle = `hsla(${hue},100%,88%,${alpha})`;
    o.lineWidth = lineW;
    o.lineJoin = 'round';
    o.lineCap = 'round';
    o.stroke();
  }

  /* soft body — thin enough not to read as a grey bar */
  strokeLayer((u) => sampleY(u, 0) * 0.9, 0.22 + amp * 0.18, 2.4 + amp * 1.2);
  /* bright primary */
  strokeLayer((u) => sampleY(u, 0), 0.70 + amp * 0.25, 1.5 + amp * 0.7);
  /* secondary harmonic */
  if (amp > 0.4) {
    strokeLayer((u) => sampleY(u, 1) * 0.55, 0.28 + amp * 0.15, 0.85);
  }

  /* hot center band (subtle, cyan only) */
  if (voiceState === 'speaking') {
    const band = o.createRadialGradient(cx, cy, 0, cx, cy, coreR * 0.9);
    band.addColorStop(0, `hsla(${hue},100%,90%,${0.06 + energy * 0.05})`);
    band.addColorStop(0.55, `hsla(${hue},100%,80%,${0.03 + energy * 0.02})`);
    band.addColorStop(1, `hsla(${hue},100%,80%,0)`);
    o.fillStyle = band;
    o.beginPath();
    o.ellipse(cx, cy, coreR * 0.9, coreR * 0.22, 0, 0, 7);
    o.fill();
  }

  /* Horizontal alpha mask — smooth fade over outer 25% each side */
  o.globalCompositeOperation = 'destination-in';
  const fade = o.createLinearGradient(cx - halfW, 0, cx + halfW, 0);
  fade.addColorStop(0.0, 'rgba(0,0,0,0)');
  fade.addColorStop(0.12, 'rgba(0,0,0,0.35)');
  fade.addColorStop(0.22, 'rgba(0,0,0,0.75)');
  fade.addColorStop(0.30, 'rgba(0,0,0,1)');
  fade.addColorStop(0.70, 'rgba(0,0,0,1)');
  fade.addColorStop(0.78, 'rgba(0,0,0,0.75)');
  fade.addColorStop(0.88, 'rgba(0,0,0,0.35)');
  fade.addColorStop(1.0, 'rgba(0,0,0,0)');
  o.fillStyle = fade;
  o.fillRect(cx - halfW - 2, cy - padY, halfW * 2 + 4, padY * 2);

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.drawImage(off, 0, 0);
  ctx.restore();
}



/* The voice line under the state word. It is always there: a hairline while nobody speaks, a wave
   while somebody does, so the line says whether there is a voice and nothing has to appear or make
   room for it. Thinking is silent and leaves it flat.

   The box is measured on resize: reading it every frame, after the stage has written style, lays
   the page out again. In the corner the line is not shown and has no box, so it is neither
   measured nor drawn there; the dock says so in an attribute, which costs no layout to read. */
const waveBox = { w: 0, h: 0, dpr: 0 };
const voiceLine = { level: 0, last: null, dock: null, still: '' };
function measureWave(canvas) {
  waveBox.w = 0;
  if (!canvas) return;
  waveBox.dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
  waveBox.w = canvas.clientWidth;
  waveBox.h = canvas.clientHeight;
}
function drawStatusWave(canvas, t) {
  if (!canvas) return;
  if (!voiceLine.dock) voiceLine.dock = canvas.closest('.orb-dock');
  if (voiceLine.dock && voiceLine.dock.getAttribute('data-mini') === '1') return;
  const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
  if (!waveBox.w || waveBox.dpr !== dpr) measureWave(canvas);
  const w = waveBox.w;
  const h = waveBox.h;
  if (!w || !h) return;

  /* Speaking follows the amplitude the orb already has, which is the playback level when there is
     one; 1.65 is that amplitude at full voice. Listening has no level to follow, so it sways. */
  const want =
    voiceState === 'speaking' ? Math.min(1, waveAmp / 1.65)
    : voiceState === 'listening' ? 0.42 + (animate ? 0.2 * Math.sin(t * 2.3) : 0)
    : 0;
  const dt = voiceLine.last === null ? 0 : Math.min(0.1, Math.max(0, t - voiceLine.last));
  voiceLine.last = t;
  voiceLine.level = animate ? voiceLine.level + (want - voiceLine.level) * (1 - Math.exp(-dt * 14)) : want;
  const a = voiceLine.level < 0.004 ? 0 : voiceLine.level;

  /* At rest the line is the same in every frame, and rest is most of a wall display's day: it is
     drawn once for a colour and a size, and left alone until one of them or the voice changes. */
  const tw = Math.round(w * dpr), th = Math.round(h * dpr);
  const still = a === 0 ? Math.round(HUE) + ' ' + tw + ' ' + th : '';
  if (still && still === voiceLine.still) return;
  voiceLine.still = still;

  const ctx = canvas.getContext('2d');
  if (canvas.width !== tw || canvas.height !== th) {
    canvas.width = tw;
    canvas.height = th;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  /* Brightest in the middle and gone at both ends, so the line has no length to read: only whether
     it is still. One stroke and no shadow, so it costs a tablet less than the glow it replaces. */
  const ink = `hsla(${Math.round(HUE)},100%,76%,`;
  const fade = ctx.createLinearGradient(0, 0, w, 0);
  fade.addColorStop(0, ink + '0)');
  fade.addColorStop(0.5, ink + (0.34 + 0.6 * Math.min(1, a * 1.6)).toFixed(2) + ')');
  fade.addColorStop(1, ink + '0)');
  ctx.strokeStyle = fade;
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  /* On a pixel row rather than between two, so the hairline at rest is one sharp line. */
  const mid = Math.floor(h / 2) + 0.5;
  for (let x = 0; x <= w; x += 2) {
    const u = x / w;
    const taper = Math.pow(Math.sin(Math.PI * u), 1.4);
    const y = mid + a * taper * (mid - 2) * (0.62 * Math.sin(u * 21 - t * 9) + 0.38 * Math.sin(u * 37 + t * 13.5));
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

function drawOrb(ctx, W, H, t) {
  const cx = W / 2;
  const cy = H / 2;
  const R = Math.min(W, H) / 2 * 0.90;
  const energy = idleEnergy(t);

  /* The figure draws on a layer of its own (figureFrame); the canvas under it
     stays, empty, for the tap that talks. Without WebGL it is the swarm. */
  if (orbStyle === 'figure' && !figure.failed) {
    ctx.clearRect(0, 0, W, H);
    return;
  }

  if (orbStyle !== 'rings') {
    /* Where the cloud stands on its canvas, and where it arrives from, is the
       centre column's to say: under a projector the canvas is taller below the
       cloud than above it, and the points rise out of the lens. */
    const placed = window.JarvisAgents && JarvisAgents.swarm ? JarvisAgents.swarm(W, H) : null;
    drawSwarmOrb(ctx, W, H, t, Object.assign({
      hue: HUE,
      amp: waveAmp,
      energy,
      boot: orbBoot.core,
      state: voiceState,
      frozen: !animate,
    }, placed));
    return;
  }

  ctx.clearRect(0, 0, W, H);

  /* outer soft atmosphere (blooms with core during boot) */
  if (orbBoot.core > 0.01) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = Math.max(0, Math.min(1, orbBoot.core));
    let g = ctx.createRadialGradient(cx, cy, R * 0.2, cx, cy, R * 1.15);
    g.addColorStop(0, `hsla(${HUE},90%,50%,${0.04 + energy * 0.04})`);
    g.addColorStop(1, `hsla(${HUE},80%,40%,0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 1.15, 0, 7);
    ctx.fill();
    ctx.restore();
  }

  drawSweep(ctx, cx, cy, R, HUE, energy, t);
  drawRings(ctx, cx, cy, R, HUE, energy, t);
  if (orbBoot.rings > 0 && !TABLET) drawCrosshairs(ctx, cx, cy, R, HUE, energy, t);

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, orbBoot.core));
  const coreR = drawSoftCore(ctx, cx, cy, R, HUE, energy, t);
  drawPlasma(ctx, cx, cy, coreR, HUE, energy, t);
  ctx.restore();

  /* Through-orb waveform sits on the core (no center text label) */
  if (orbBoot.core > 0.2) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, orbBoot.core));
    drawThroughWaveform(ctx, cx, cy, R, coreR, HUE, energy, t);
    ctx.restore();
  }

  /* outer containment hairline */
  if (orbBoot.contain) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = `hsla(${HUE},70%,55%,0.18)`;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.arc(cx, cy, R * OUTER_CONTAINMENT, 0, 7);
    ctx.stroke();
    ctx.restore();
  }
}


/* ---------- Waveform (pin-style oscilloscope) ---------- */
/* ---------- Plan usage gauges (session / week) ----------
   Shape matches jarvis-core HUD: message { kind:'usage', usage: PlanUsage }
   PlanUsage = { status, binding, session, week, at }
   PlanWindow = { utilization: 0..100 | null, resetsAt: ISO | null }
   WS URL: (wss|ws):// + location.host + '/ws'  (same as v1) */
const WS_PATH = '/ws';

const usageView = {
  status: null, /* 'ok' | 'warning' | 'rejected' | null */
  binding: null,
  session: { target: null, display: null, resetsAt: null },
  week: { target: null, display: null, resetsAt: null },
  fromDev: false,
};

let coreWs = null;
let coreWsRetry = 0;
let coreWsTimer = null;

function usageTone(pct) {
  if (usageView.status === 'rejected') return 'err';
  if (usageView.status === 'warning') return 'warn';
  if (pct != null && pct >= 80) return 'warn';
  return 'ok';
}

function usageHue(tone) {
  if (tone === 'err') return 0;
  if (tone === 'warn') return ACCENT;
  return HUE; /* cyan/neutral below 80% */
}

function formatReset(winKey, iso) {
  if (!iso) return 'Resets —';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Resets —';
  if (winKey === 'session') {
    return (
      'Resets ' +
      d.toLocaleTimeString(uiLocale(), { hour: '2-digit', minute: '2-digit' })
    );
  }
  return (
    'Resets ' +
    d.toLocaleString(uiLocale(), {
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    })
  );
}

function gaugeTitle(winKey) {
  const w = usageView[winKey];
  const pct = w.target;
  const pctStr = pct == null ? '—' : Math.round(pct) + '%';
  return pctStr + '\n' + formatReset(winKey, w.resetsAt);
}

function syncGaugeDom() {
  ['session', 'week'].forEach((key) => {
    const el = document.getElementById(
      key === 'session' ? 'gauge-session' : 'gauge-week'
    );
    if (!el) return;
    const pct = usageView[key].target;
    const tone = usageTone(pct);
    el.dataset.tone = tone;
    el.title = gaugeTitle(key);
    const shown = pct == null ? '—' : String(Math.round(pct)) + '%';
    el.setAttribute(
      'aria-label',
      (key === 'session' ? 'Session' : 'Weekly') +
        ' plan usage ' +
        shown +
        '. ' +
        formatReset(key, usageView[key].resetsAt)
    );
  });
}

function applyUsage(u) {
  if (TABLET) markActivity();
  if (!u) {
    usageView.status = null;
    usageView.binding = null;
    usageView.session = { target: null, display: usageView.session.display, resetsAt: null };
    usageView.week = { target: null, display: usageView.week.display, resetsAt: null };
    syncGaugeDom();
    return;
  }
  usageView.status = u.status || null;
  usageView.binding = u.binding || null;
  const take = (prev, win) => {
    const util =
      win && win.utilization != null && !Number.isNaN(Number(win.utilization))
        ? Number(win.utilization)
        : null;
    /* Core sends 0..100 (see PlanWindow in shared types + v1 Math.round). */
    return {
      target: util,
      display: prev.display,
      resetsAt: win && win.resetsAt ? win.resetsAt : null,
    };
  };
  usageView.session = take(usageView.session, u.session);
  usageView.week = take(usageView.week, u.week);
  if (!animate) {
    usageView.session.display = usageView.session.target;
    usageView.week.display = usageView.week.target;
  }
  syncGaugeDom();
}

function easeUsageDisplays() {
  ['session', 'week'].forEach((key) => {
    const w = usageView[key];
    if (w.target == null) {
      w.display = null;
      return;
    }
    if (w.display == null) {
      w.display = w.target;
      return;
    }
    const d = w.target - w.display;
    if (Math.abs(d) < 0.15) w.display = w.target;
    else w.display += d * 0.14;
  });
}

/* The two roles a gauge's figure can have, in pixels. Read once: the scale is set on <html> before
   the first paint (data-type, tablet mode) and does not change after it, and a computed style read
   per gauge per frame is a style pass the paint loop does not otherwise make. */
let gaugeType = null;
function gaugeTypePx() {
  if (gaugeType) return gaugeType;
  const cs = getComputedStyle(document.documentElement);
  const rem = parseFloat(cs.fontSize) || 16;
  const px = (name, fallback) => {
    const v = cs.getPropertyValue(name).trim();
    const n = parseFloat(v);
    if (!Number.isFinite(n)) return fallback;
    return v.endsWith('rem') ? n * rem : n;
  };
  gaugeType = { label: px('--t-label', 10), meta: px('--t-meta', 11) };
  return gaugeType;
}

function drawAccentRing(canvas, winKey) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
  const size = Math.min(canvas.clientWidth || 52, canvas.clientHeight || 52);
  const tw = Math.round(size * dpr);
  const th = Math.round(size * dpr);
  if (canvas.width !== tw || canvas.height !== th) {
    canvas.width = tw;
    canvas.height = th;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size, size);

  const cx = size / 2;
  const cy = size / 2;
  const r = size * 0.36;
  const w = usageView[winKey];
  const pct =
    w.display != null
      ? Math.max(0, Math.min(100, w.display))
      : w.target != null
        ? Math.max(0, Math.min(100, w.target))
        : null;
  const tone = usageTone(w.target);
  const hue = usageHue(tone);
  const frac = pct == null ? 0 : pct / 100;
  const end = -Math.PI / 2 + Math.PI * 2 * frac;

  ctx.strokeStyle = `hsla(${hue},40%,42%,0.22)`;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, 7);
  ctx.stroke();

  if (pct != null && frac > 0.001) {
    ctx.strokeStyle = `hsla(${hue},100%,${tone === 'ok' ? 62 : 55}%,0.92)`;
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.shadowColor = `hsla(${hue},100%,50%,0.5)`;
    ctx.shadowBlur = TABLET ? 0 : 6;
    ctx.beginPath();
    ctx.arc(cx, cy, r, -Math.PI / 2, end);
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  ctx.fillStyle =
    pct == null
      ? `hsla(${HUE},30%,55%,0.55)`
      : `hsla(${hue},90%,${tone === 'ok' ? 72 : 68}%,0.95)`;
  /* No percentage but a known reset: say when the window opens again. Some
     tokens get no utilization at all, only the reset from the rate-limit
     event, and a dash told nothing a clock can. */
  const reset = pct == null ? shortReset(winKey, w.resetsAt) : '';
  /* The figure in a gauge is text like any other: the meta size, or the label size for a reset,
     as this screen has them, and never more than the ring has room for. */
  const role = gaugeTypePx();
  ctx.font = `600 ${Math.min(reset ? role.label : role.meta, size * 0.3)}px ui-sans-serif, system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(pct != null ? String(Math.round(pct)) : reset || '—', cx, cy + 0.5);
}

/* The reset as it fits inside a gauge: a time for the session, a weekday for the week. */
function shortReset(winKey, iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime()) || d.getTime() <= Date.now()) return '';
  return winKey === 'session'
    ? d.toLocaleTimeString(uiLocale(), { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString(uiLocale(), { weekday: 'short' });
}

function showGaugeTip(winKey, anchor) {
  const tip = document.getElementById('gauge-tip');
  if (!tip || !anchor) return;
  const w = usageView[winKey];
  const pct = w.target;
  const tone = usageTone(pct);
  const pctStr = pct == null ? '—' : Math.round(pct) + '%';
  tip.dataset.tone = tone;
  tip.innerHTML =
    '<span class="tip-pct">' +
    pctStr +
    '</span>\n<span class="tip-reset">' +
    formatReset(winKey, w.resetsAt) +
    '</span>';
  /* position relative to orb-gauges: align with hovered gauge */
  const host = document.getElementById('orb-gauges');
  if (host) {
    const hb = host.getBoundingClientRect();
    const ab = anchor.getBoundingClientRect();
    tip.style.top = Math.max(0, ab.top - hb.top) + 'px';
    tip.style.left = 'calc(100% + 10px)';
  }
  tip.hidden = false;
}

function hideGaugeTip() {
  const tip = document.getElementById('gauge-tip');
  if (tip) tip.hidden = true;
}

function bindGaugeTips() {
  ['session', 'week'].forEach((key) => {
    const el = document.getElementById(
      key === 'session' ? 'gauge-session' : 'gauge-week'
    );
    if (!el) return;
    el.addEventListener('mouseenter', () => showGaugeTip(key, el));
    el.addEventListener('mouseleave', hideGaugeTip);
    el.addEventListener('focus', () => showGaugeTip(key, el));
    el.addEventListener('blur', hideGaugeTip);
  });
}

function onCoreMessage(m) {
  /* Deprecated dual-WS path — CoreLink (live-bridge.js) owns all kinds.
     Kept as a no-op so old callers do not throw. Focus/usage arrive via LiveBridge. */
  void m;
}

function scheduleCoreReconnect() {
  const delay = Math.min(30000, 1000 * Math.pow(2, coreWsRetry++));
  clearTimeout(coreWsTimer);
  coreWsTimer = setTimeout(connectCore, delay);
}

function connectCore() {
  /* Deprecated: CoreLink owns the only /ws connection (live-bridge.js). */
  console.warn('[v2-next] connectCore() is a no-op; use CoreLink via LiveBridge');
  return;
  if (usageView.fromDev) return;
  clearTimeout(coreWsTimer);
  const proto = location.protocol === 'https:' ? 'wss://' : 'ws://';
  let sock;
  try {
    sock = new WebSocket(proto + location.host + WS_PATH);
  } catch (e) {
    scheduleCoreReconnect();
    return;
  }
  coreWs = sock;
  sock.onopen = () => {
    coreWsRetry = 0;
  };
  sock.onmessage = (ev) => {
    let m;
    try {
      m = JSON.parse(ev.data);
    } catch (e) {
      return;
    }
    onCoreMessage(m);
  };
  sock.onerror = () => {};
  sock.onclose = () => {
    if (coreWs !== sock) return;
    coreWs = null;
    scheduleCoreReconnect();
  };
}

function parseUsageDevParam(raw) {
  if (raw == null || raw === '') return null;
  const v = String(raw).trim().toLowerCase();
  const now = Date.now();
  const sessionReset = new Date(now + 2.5 * 3600 * 1000).toISOString();
  const weekReset = new Date(now + 3 * 24 * 3600 * 1000);
  /* snap week tip to a Monday-ish display: keep real date, formatter adds weekday */
  const weekIso = weekReset.toISOString();
  if (v === 'rejected') {
    return {
      status: 'rejected',
      binding: 'session',
      session: { utilization: 100, resetsAt: sessionReset },
      week: { utilization: 100, resetsAt: weekIso },
      at: new Date().toISOString(),
    };
  }
  const parts = v.split(',').map((s) => s.trim());
  const s = Number(parts[0]);
  const w = Number(parts[1]);
  if (Number.isNaN(s) || Number.isNaN(w)) return null;
  const bound = Math.max(s, w);
  return {
    status: bound >= 80 ? 'warning' : 'ok',
    binding: s >= w ? 'session' : 'week',
    session: { utilization: s, resetsAt: sessionReset },
    week: { utilization: w, resetsAt: weekIso },
    at: new Date().toISOString(),
  };
}

/* ---------- Clock (NL date) ---------- */
function uiLocale() {
  return window.JarvisI18n ? JarvisI18n.locale() : 'en-GB';
}

function updateClock(now) {
  const elTime = document.getElementById('clock-time');
  const elDate = document.getElementById('clock-date');
  if (!elTime) return;
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  elTime.textContent = `${hh}:${mm}`;
  elDate.textContent = now
    .toLocaleDateString(uiLocale(), { weekday: 'long', day: 'numeric', month: 'long' })
    .replace(',', '')
    .toUpperCase();
}

/* ---------- Hero number tick flash ---------- */
let lastTick = 0;
function maybeFlashHero(t) {
  if (t - lastTick < 2.8) return;
  lastTick = t;
  document.querySelectorAll('.hero-metric .value').forEach((el, i) => {
    if ((Math.floor(t) + i) % 3 !== 0) return;
    el.classList.remove('tick-flash');
    void el.offsetWidth;
    el.classList.add('tick-flash');
  });
}

/* ---------- Tablet paint cadence ----------
   30 frames a second while anything is happening, and after ten quiet seconds
   an ambient 8: the sweep keeps turning and the orb keeps breathing, only less
   often. Anything that happens brings the full rate back on the next frame. */
const TABLET_ACTIVE_MS = 33;
const TABLET_IDLE_MS = 125;
const TABLET_IDLE_AFTER_MS = 10000;
var lastActivityAt = performance.now();
var wakePaint = null; /* set by the tablet loop: cut an idle wait short */
function markActivity() {
  const wasIdle = tabletIsIdle(performance.now());
  lastActivityAt = performance.now();
  if (wasIdle && wakePaint) wakePaint();
}
function tabletIsIdle(now) {
  if (voiceState !== 'idle') return false;
  if (now - liveAudioAt < 1000) return false;
  return now - lastActivityAt > TABLET_IDLE_AFTER_MS;
}
function watchTabletActivity() {
  ['pointerdown', 'pointermove', 'touchstart', 'keydown', 'wheel'].forEach((ev) =>
    window.addEventListener(ev, markActivity, { passive: true, capture: true }),
  );
  /* Panel content and connection pills are written by live-bridge.js; any change
     there is activity. The clock is excluded or it would never go idle, and
     style is excluded because the paint loop itself writes it. */
  if (typeof MutationObserver === 'function') {
    const quiet = (n) => {
      const el = n && n.nodeType === 1 ? n : n && n.parentElement;
      /* A waiting session's seconds are a clock too (agents.js). */
      return !!(el && el.closest && el.closest('#clock-time, #clock-date, .ag-clock'));
    };
    const observer = new MutationObserver((list) => {
      for (const m of list) {
        if (!quiet(m.target)) { markActivity(); return; }
      }
    });
    /* The clock and the paint loop write the rest of the document. Watching
       only the desk and the pills keeps the idle timer honest without a
       second observer on every text node in the page. */
    const stage = document.querySelector('.stage');
    const pills = document.querySelector('.status-pills');
    const opts = { subtree: true, childList: true, characterData: true };
    if (stage) observer.observe(stage, opts);
    if (pills) observer.observe(pills, opts);
  }
}

/* ---------- The figure (?orb=figure) ----------
   The figure is WebGL and the orb's canvas is 2D, so it draws on a layer of
   its own, laid over the canvas and well past it on every side: the figure
   fades out in a haze at the layer's edge, and that edge has to fall clear of
   the shoulders. It stands where the swarm stands, at the top square of the
   canvas, about as tall as the swarm is wide. The layer comes when the orb's
   boot begins and goes when a replayed boot empties the orb, so the figure
   assembles out of its dust at the moment the swarm would fly in. */
const FIGURE_MARGIN_X = 0.4; /* of the canvas's width, each side */
const FIGURE_MARGIN_Y = 0.3; /* of its height, above and below */
const FIGURE_UNIT = 0.42; /* one head height, as a share of the canvas's width */
const figure = {
  api: null, host: null, failed: false, state: '', levelLive: false,
  micEnv: 0, micPeak: 0.02, last: null,
  /* Where the canvas sits in the layer, in CSS pixels: kept by placeFigureHost. */
  ox: 0, oy: 0, cw: 0,
};

function placeFigureHost() {
  const host = figure.host;
  if (!host || !canvas) return;
  /* Both are children of .orb-core, so the canvas's offsets are in the
     layer's own coordinates, whichever layout positions .orb-core. */
  const cw = canvas.offsetWidth;
  const ch = canvas.offsetHeight;
  if (!cw || !ch) return;
  figure.ox = cw * FIGURE_MARGIN_X;
  figure.oy = ch * FIGURE_MARGIN_Y;
  figure.cw = cw;
  host.style.left = (canvas.offsetLeft - figure.ox) + 'px';
  host.style.top = (canvas.offsetTop - figure.oy) + 'px';
  host.style.width = (cw + 2 * figure.ox) + 'px';
  host.style.height = (ch + 2 * figure.oy) + 'px';
  if (figure.api) figure.api.measure();
}

function mountFigure() {
  if (!window.JarvisFigure || !canvas || !canvas.parentElement) return false;
  if (!figure.host) {
    figure.host = document.createElement('div');
    figure.host.className = 'orb-figure-host';
    figure.host.setAttribute('aria-hidden', 'true');
    canvas.parentElement.appendChild(figure.host);
    if (typeof ResizeObserver === 'function') new ResizeObserver(placeFigureHost).observe(canvas);
    window.addEventListener('resize', placeFigureHost);
  }
  placeFigureHost();
  figure.api = JarvisFigure.mount(figure.host, {
    still: !animate,
    pointerTarget: canvas.closest('.orb-wrap') || canvas,
    place: () => ({ x: figure.ox + figure.cw / 2, y: figure.oy + figure.cw / 2, u: figure.cw * FIGURE_UNIT }),
  });
  figure.state = '';
  figure.levelLive = false;
  return !!figure.api;
}

function figureFrame() {
  if (orbStyle !== 'figure' || figure.failed) {
    if (figure.api) { figure.api.destroy(); figure.api = null; }
    return;
  }
  if (orbBoot.core <= 0.01) {
    if (figure.api) { figure.api.destroy(); figure.api = null; }
    return;
  }
  if (!figure.api && !mountFigure()) {
    /* No WebGL, or the script did not load: the swarm, with its orbit. */
    figure.failed = true;
    document.documentElement.classList.remove('orb-figure');
    if (figure.host) figure.host.hidden = true;
    return;
  }
  const api = figure.api;
  const root = document.documentElement;
  /* A turn shows as itself. At rest, a lost brain glitches -- 'offline', when
     the offline banner shows, not the 'connecting' of a first attempt -- and
     a call puts the figure to sleep; a brain that is gone cannot say whether
     the call is still on, so the glitch comes first. */
  const state = voiceState === 'listening' ? 'voice'
    : voiceState !== 'idle' ? voiceState
    : root.getAttribute('data-conn') === 'offline' ? 'error'
    : root.getAttribute('data-call') === 'on' ? 'asleep'
    : 'idle';
  if (state !== figure.state) {
    figure.state = state;
    api.setState(state);
  }

  /* The desk's hue, as the swarm's points take it: the tint is the colour
     the dim grains sit on; the bright ones climb toward white by themselves. */
  const [r, g, b] = hslToRgb(HUE, 1, 0.7);
  api.setTint(r, g, b);

  /* The ears: the microphone measured against its own recent loudest, as
     the playback is. With no level for a moment, the figure's own made-up
     voice, which is what a listening state without a microphone looks like. */
  const now = performance.now();
  const dt = figure.last === null ? 0 : Math.min(0.1, (now - figure.last) / 1000);
  figure.last = now;
  const micLive = now - micAt < 400;
  figure.micPeak = Math.max(micLevel, 0.02, figure.micPeak * Math.exp(-dt * 0.35));
  const heard = micLive ? Math.min(1, micLevel / figure.micPeak) : 0;
  figure.micEnv += (heard - figure.micEnv) * (1 - Math.exp(-dt * (heard > figure.micEnv ? 28 : 9)));
  if (micLive) {
    api.setLevel(figure.micEnv);
    figure.levelLive = true;
  } else if (figure.levelLive) {
    api.setLevel(undefined);
    figure.levelLive = false;
  }

  /* The mouth: the playback's own envelope while it speaks. Without a live
     level (demo keys) the figure babbles to itself. */
  const speaking = voiceState === 'speaking' && now - liveAudioAt < 400;
  api.setMouth(speaking ? { open: Math.min(1, audioEnv * 1.2), wide: 1 } : null);
}

function hslToRgb(h, s, l) {
  const a = s * Math.min(l, 1 - l);
  const f = (n) => {
    const k = (n + h / 30) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4)];
}

/* ---------- Boot ---------- */
const params = new URLSearchParams(location.search);
const hasT = params.has('t');
const liveParam = params.get('live');
const freezeT = parseFloat(params.get('t') || '4.2');
const demoBriefing = params.get('demo') === 'briefing';
const initialVoice = (params.get('voice') || 'idle').toLowerCase();
const usageDevRaw = params.get('usage'); /* e.g. 34,62 or rejected */
/* The point cloud is the orb. ?orb=rings brings back the ring orb, which reads
   the same state and is kept for the comparison rather than as a setting.
   The particle figure (orb-figure.js) is the third look of the footer's orbit
   button, after the ring and the projector, and is remembered on the screen as
   they are (agents.js); ?orb=figure picks it for one visit. On the desk only:
   the wall tablet keeps the swarm, whatever the address says. */
const baseOrb = params.get('orb') === 'rings' ? 'rings' : 'swarm';
function rememberedLook() {
  try { return localStorage.getItem('jarvis.agents.orbit'); } catch (e) { return null; }
}
let orbStyle = !TABLET && (params.get('orb') === 'figure' || (!params.get('orb') && rememberedLook() === 'figure'))
  ? 'figure'
  : baseOrb;
/* Before agents.js runs: with the figure there is no orbit (agents.css). */
document.documentElement.classList.toggle('orb-figure', orbStyle === 'figure');

/* The orbit button, or JARVIS asked to show itself, changes the look while the
   page runs: the figure comes or goes on the next frame (figureFrame), and the
   swarm, coming back, arrives again from agents.js. */
function setOrb(style) {
  const next = style === 'figure' && !TABLET ? 'figure' : baseOrb;
  if (next === orbStyle) return;
  orbStyle = next;
  figure.failed = false;
  if (figure.host) figure.host.hidden = false;
  document.documentElement.classList.toggle('orb-figure', next === 'figure');
}
/* Default animated. ?t= freezes for shots. ?live=0 forces off. ?live=1 forces on. */
const animate =
  liveParam === '0' ? false : liveParam === '1' ? true : !hasT || demoBriefing;

const canvas = document.getElementById('orb');

function sizeOrb() {
  if (!canvas) return;
  const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
  /* The layout box, not the painted one: on the stage the orb is scaled by a
     transform, and a measured width would shrink the backing store with it.
     Called on resize, not per frame: a read here after the stage writes style
     would lay the page out on every tick. */
  const cw = canvas.offsetWidth;
  const ch = canvas.offsetHeight;
  if (!cw || !ch) return;
  const tw = Math.round(cw * dpr);
  const th = Math.round(ch * dpr);
  if (canvas.width !== tw || canvas.height !== th) {
    canvas.width = tw;
    canvas.height = th;
  }
}

/* Rotation is integrated rather than t × speed: with t × speed, a voice state
   that changes the speed moves every ring and the sweep to a new angle at once.
   The multipliers also ease towards their target, so the sweep speeds up
   instead of switching speed. */
const motion = { last: null, ringMul: 1, sweepMul: 0.9, ring: 0, sweep: 0 };

function advanceMotion(t) {
  const sweepTarget = Math.max(0.85, sweepMul || 1);
  if (!animate) {
    motion.ring = t * ringSpeedMul;
    motion.sweep = t * sweepTarget;
    waveAmp = presetWave;
    HUE = STATE_HUE[voiceState] ?? 200;
    return;
  }
  const dt = motion.last === null ? 0 : Math.min(0.1, Math.max(0, t - motion.last));
  motion.last = t;
  const k = 1 - Math.exp(-dt * 2.5);
  motion.ringMul += (ringSpeedMul - motion.ringMul) * k;
  motion.sweepMul += (sweepTarget - motion.sweepMul) * k;
  motion.ring += dt * motion.ringMul;
  motion.sweep += dt * motion.sweepMul;

  const hueTarget = STATE_HUE[voiceState] ?? 200;
  const dh = ((hueTarget - HUE + 540) % 360) - 180;
  HUE = (HUE + dh * (1 - Math.exp(-dt * 6)) + 360) % 360;

  /* The wave follows the voice: while Jarvis speaks, its amplitude is the
     playback level -- up on a syllable within a frame or two, down over a
     tenth of a second -- so it pulses with the words and drops in the pauses.
     Without a live level (demo keys, other states) it is the preset. */
  const live = voiceState === 'speaking' && performance.now() - liveAudioAt < 400;
  /* The level is raw RMS, and how loud a voice is mixed differs per voice and
     per line: measure it against the loudest of the last few seconds. */
  audioPeak = Math.max(liveAudioLevel, 0.02, audioPeak * Math.exp(-dt * 0.35));
  const level = Math.min(1, liveAudioLevel / audioPeak);
  const up = level > audioEnv;
  audioEnv += (level - audioEnv) * (1 - Math.exp(-dt * (up ? 28 : 9)));
  const waveTarget = live ? 0.12 + audioEnv * 1.9 : presetWave;
  waveAmp += (waveTarget - waveAmp) * (1 - Math.exp(-dt * (live ? 30 : 4)));
}

function paintFrame(t) {
  if (window.JarvisStage) JarvisStage.frame(t, animate);
  /* After the stage has said where the orb travels, and before the canvas is
     measured: the centre column lays the swarm out and gives the canvas its size. */
  if (window.JarvisAgents && JarvisAgents.frame) JarvisAgents.frame(t, animate);
  advanceMotion(t);
  figureFrame();
  const ctx = canvas.getContext('2d');
  drawOrb(ctx, canvas.width, canvas.height, t);
  drawStatusWave(document.getElementById('status-wave'), t);
  easeUsageDisplays();
  drawAccentRing(document.getElementById('ring-a'), 'session');
  drawAccentRing(document.getElementById('ring-b'), 'week');
  /* The flash forces a layout and a filter animation every few seconds. */
  if (!TABLET) maybeFlashHero(t);
}



/* ---------- Mock briefing demo (?demo=briefing) ---------- */
const MOCK_BRIEFING_LINES = [
  'Good morning. Here is your briefing.',
  'Weather: 14° · partly cloudy, no rain expected.',
  'Agenda: 4 items — stand-up, design review, 1:1, focus block.',
  'Mail: 12 unread · 2 flagged urgent (mock).',
  'Work: 4 open PRs — 1 ready for review, 1 draft.',
  'System: brain online · desk idle · all green.',
];

function showDemoBadge(on) {
  const el = document.getElementById('demo-badge');
  if (el) el.hidden = !on;
}

function showUserChip(text) {
  const chip = document.getElementById('voice-chip');
  const txt = document.getElementById('voice-chip-text');
  if (!chip || !txt) return;
  if (!text) {
    chip.hidden = true;
    return;
  }
  txt.textContent = text;
  chip.hidden = false;
}

function showTranscript(mode, lines) {
  const panel = document.getElementById('transcript-panel');
  const box = document.getElementById('transcript-lines');
  if (!panel || !box) return;
  if (!mode) {
    panel.hidden = true;
    box.innerHTML = '';
    return;
  }
  panel.hidden = false;
  box.innerHTML = '';
  (lines || []).forEach((text, i) => {
    const div = document.createElement('div');
    div.className = 'line' + (mode === 'thinking' ? ' thinking' : '');
    div.style.animationDelay = `${i * 0.12}s`;
    div.textContent = text;
    box.appendChild(div);
  });
}

function appendTranscriptLine(text) {
  const panel = document.getElementById('transcript-panel');
  const box = document.getElementById('transcript-lines');
  if (!panel || !box) return;
  panel.hidden = false;
  const div = document.createElement('div');
  div.className = 'line';
  div.textContent = text;
  box.appendChild(div);
  while (box.children.length > 5) box.removeChild(box.firstChild);
}

function runBriefingDemo() {
  showDemoBadge(true);
  applyVoicePreset('idle');
  showUserChip(null);
  showTranscript(null);

  const t0 = performance.now();
  const schedule = [
    { at: 2000, fn: () => {
      applyVoicePreset('listening');
      showUserChip('Geef me een briefing');
    }},
    { at: 5000, fn: () => {
      showUserChip(null);
      applyVoicePreset('thinking');
      showTranscript('thinking', ['Briefing samenstellen…']);
    }},
    { at: 12000, fn: () => {
      applyVoicePreset('speaking');
      showTranscript('speaking', []);
    }},
  ];

  /* speak lines staggered 12s → ~27s */
  MOCK_BRIEFING_LINES.forEach((line, i) => {
    schedule.push({
      at: 12500 + i * 2400,
      fn: () => appendTranscriptLine(line),
    });
  });

  schedule.push({
    at: 28000,
    fn: () => {
      applyVoicePreset('idle');
      showUserChip(null);
      showTranscript(null);
    },
  });
  schedule.push({
    at: 32000,
    fn: () => {
      /* stay idle; badge remains so viewer knows it was a demo */
      applyVoicePreset('idle');
    },
  });

  schedule.sort((a, b) => a.at - b.at);
  let i = 0;
  function tick(now) {
    const elapsed = now - t0;
    while (i < schedule.length && elapsed >= schedule[i].at) {
      try { schedule[i].fn(); } catch (e) { console.warn(e); }
      i++;
    }
    if (i < schedule.length) requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

/* =============================================================================
   FOCUS / BOOT / PANEL DATA (v2-next anim pass)
   -----------------------------------------------------------------------------
   Proposed WS contract (Core will add later; client ready now):
     { kind:'focus', panel:'weather'|'agenda'|'notes'|'mail'|'work'|'system' }
     { kind:'unfocus' }
   Explicit focus always wins over interim derivation once Core sends it.
   'system' is focusable from the client / keyboard; briefings will not emit it yet.

   Interim live trigger (mirrors v1 HUD behaviour until Core ships focus/unfocus):
     • {kind:'desk', slots:[{topic,label,briefing?}]}
         On connect. Topics weather/agenda/mail/work/notes (packs may add more;
         unknown topics ignored). Map → panel ids via DESK_TOPIC_TO_PANEL.
         A slot with briefing:true marks the connection as "in briefing".
     • {kind:'tiles', source, topic, topicLabel, tiles}
         Standing tool facts — update panel cache when topic maps, but do NOT
         focus on tiles alone outside a briefing.
     • {kind:'display', turnId, id, payload, dismiss, cue?}
         Speech-synced. During a briefing, derive topic from payload
         (title/body/alt text) via TOPIC_ANCHORS (v1 sticky-topic style) and
         focus that panel. Unknown topics ignored.
     • {kind:'done', briefing:true} (or done while inBriefing)
         End of a briefing turn → unfocus (v1 settleDesk equivalent).

   Auto-unfocus safety net: ~1.5 s after voice returns to idle.
   ============================================================================= */

const DESK_TOPIC_TO_PANEL = {
  weather: 'weather',
  agenda: 'agenda',
  mail: 'mail',
  work: 'work',
  notes: 'notes',
  /* aliases seen in packs / speech */
  calendar: 'agenda',
  email: 'mail',
  inbox: 'mail',
  github: 'work',
  prs: 'work',
  pr: 'work',
};

/* v1 TOPIC_ANCHORS — words that mean a subject has come up (sticky-topic style). */
const TOPIC_ANCHORS = {
  weather: ['weer', 'weersverwachting', 'verwachting', 'weather', 'forecast', 'graden', 'regen', 'zonnig', 'bewolkt', 'wind', 'temperatuur', 'buiten'],
  mail: ['mail', 'email', 'inbox', 'bericht', 'afzender', 'postvak'],
  agenda: ['agenda', 'afspraak', 'afspraken', 'kalender', 'calendar'],
  notes: ['notitie', 'notities', 'note', 'notes', 'idea', 'todo'],
  work: ['werk', 'pull', 'request', 'pipeline', 'build', 'repo', 'ticket', 'pr', 'github'],
};

const PANEL_ORDER = ['weather', 'agenda', 'notes', 'mail', 'work', 'system'];

const reducedMotion =
  typeof matchMedia === 'function' &&
  matchMedia('(prefers-reduced-motion: reduce)').matches;

const bootParams = {
  replay: params.get('boot') === 'replay',
  focus: (params.get('focus') || '').toLowerCase(),
  skip:
    hasT ||
    liveParam === '0' ||
    /* freeze / live=0 → finished resting state, no choreography */
    false,
};

let inBriefing = false;
let focusedPanelId = null;
let focusHandOff = null; /* promise chain for smooth handoff */
/* 'user' when the panel was opened by a click or a key. Core's unfocus and the
   stale guards then leave it alone: a turn ending is no reason to close what
   was opened by hand. Core focusing another panel still takes over. */
let focusSource = null;
let idleUnfocusTimer = null;
let bootDone = false;
let bootRunning = false;
/* Which panels this briefing is going to visit, in the order the desk listed
   them, so the footer can say how far through it is. Empty outside one. */
let briefingRoute = [];

/* localStorage is same-origin, and it is still a markup sink. Drop the tags and
   handlers a panel does not need; the live bridge draws the real panels. */
function sanitizeHtml(html) {
  let doc;
  try {
    doc = new DOMParser().parseFromString(String(html), 'text/html');
  } catch (e) {
    return '';
  }
  if (!doc.body) return '';
  const drop = { SCRIPT: 1, IFRAME: 1, OBJECT: 1, EMBED: 1, LINK: 1, META: 1, STYLE: 1, BASE: 1, FORM: 1 };
  const all = doc.body.querySelectorAll('*');
  for (let i = all.length - 1; i >= 0; i--) {
    const el = all[i];
    if (drop[el.tagName]) {
      el.remove();
      continue;
    }
    for (let a = el.attributes.length - 1; a >= 0; a--) {
      const name = el.attributes[a].name;
      const lower = name.toLowerCase();
      const value = el.attributes[a].value || '';
      if (lower.indexOf('on') === 0 || lower === 'srcdoc') el.removeAttribute(name);
      else if ((lower === 'href' || lower === 'src' || lower === 'xlink:href') && /^\s*(javascript|data):/i.test(value)) {
        el.removeAttribute(name);
      }
    }
  }
  return doc.body.innerHTML;
}

/* ---------- Per-panel data layer ---------- */
const Panels = {
  meta: {
    weather: { wsKind: 'desk|tiles|display', note: 'desk/tiles topic=weather; display during briefing' },
    agenda: { wsKind: 'desk|tiles|display', note: 'desk/tiles topic=agenda' },
    notes: { wsKind: 'desk|tiles|display', note: 'desk/tiles topic=notes' },
    mail: { wsKind: 'desk|tiles|display', note: 'desk/tiles topic=mail' },
    work: { wsKind: 'desk|tiles|display', note: 'desk/tiles topic=work' },
    system: { wsKind: 'metrics|health', note: 'metrics/health — no briefing focus yet' },
    usage: { wsKind: 'usage', note: 'wired live' },
  },
  /* Not the live bridge's key. That one holds view models; this one held a
     copy of the panel's HTML, and the bridge was rendering it as figures. */
  cacheKey(id) {
    return 'jarvis.v2.mock.' + id;
  },
  load(id) {
    try {
      const raw = localStorage.getItem(this.cacheKey(id));
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (e) {
      return null;
    }
  },
  save(id, data) {
    try {
      localStorage.setItem(
        this.cacheKey(id),
        JSON.stringify({ data, at: Date.now() })
      );
    } catch (e) {
      /* quota / private mode — ignore */
    }
  },
  el(id) {
    return document.querySelector('[data-panel="' + id + '"]');
  },
  /** Seed cache from current DOM mock when nothing stored yet. */
  seedFromDom(id) {
    const el = this.el(id);
    if (!el) return null;
    const data = { html: el.innerHTML, source: 'mock' };
    this.save(id, data);
    return data;
  },
  render(id, data) {
    if (id === 'usage') {
      applyUsage(data || null);
      return;
    }
    const el = this.el(id);
    if (!el || !data) return;
    if (typeof data.html === 'string' && data.html.length) {
      el.innerHTML = sanitizeHtml(data.html);
    }
    /* Future: structured data → DOM. WS kinds get plugged in per panel later. */
  },
  update(id, data) {
    this.render(id, data);
    if (id === 'usage') {
      this.save(id, data);
    } else if (data) {
      this.save(id, data);
    }
  },
  /** On boot: render last-known (cache) or keep built-in mock and seed cache. */
  hydrateAll() {
    PANEL_ORDER.forEach((id) => {
      const cached = this.load(id);
      if (cached && cached.data) {
        this.render(id, cached.data);
      } else {
        this.seedFromDom(id);
      }
    });
    const u = this.load('usage');
    if (u && u.data && !usageView.fromDev) {
      applyUsage(u.data);
    }
  },
};

function panelIdFromTopic(topic) {
  if (!topic) return null;
  const key = String(topic).toLowerCase().trim();
  return DESK_TOPIC_TO_PANEL[key] || null;
}

function saidWord(text, word) {
  if (!text || !word || word.length < 4) return false;
  const t = text.toLowerCase();
  const w = word.toLowerCase();
  const re = new RegExp(
    '(?:^|[^\\p{L}\\p{N}])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:$|[^\\p{L}\\p{N}])',
    'u'
  );
  return re.test(t);
}

/** Derive a desk topic from display payload text (v1 sticky-topic style). */
function topicFromDisplayPayload(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const bits = [];
  if (payload.title) bits.push(String(payload.title));
  if (payload.body) bits.push(String(payload.body));
  if (payload.alt) bits.push(String(payload.alt));
  if (payload.caption) bits.push(String(payload.caption));
  if (Array.isArray(payload.rows)) {
    payload.rows.forEach((r) => {
      if (r && r.label) bits.push(String(r.label));
      if (r && r.value) bits.push(String(r.value));
    });
  }
  const said = bits.join(' ');
  for (const [topic, anchors] of Object.entries(TOPIC_ANCHORS)) {
    for (const word of anchors) {
      if (saidWord(said, word)) return topic;
    }
  }
  return null;
}

/* Core's standing desk. The panels are rendered from it in live-bridge; what
   is wanted here is only which subjects this briefing is going to visit and in
   what order, so the line under the orb can count along them. */
function noteDeskSlots(slots) {
  const route = [];
  (Array.isArray(slots) ? slots : []).forEach((s) => {
    if (!s || !s.briefing) return;
    const id = s.panelId || panelIdFromTopic(s.topic);
    if (id && !route.includes(id)) route.push(id);
  });
  if (route.length) briefingRoute = route;
}

function handleDeskMessage(m) {
  const slots = Array.isArray(m.slots) ? m.slots : [];
  let briefing = false;
  slots.forEach((s) => {
    if (!s) return;
    if (s.briefing) briefing = true;
    const id = panelIdFromTopic(s.topic);
    if (!id) return; /* unknown pack topic — ignore gracefully */
    /* Standing desk snapshot: cache label only; keep mock HTML until live render lands. */
    const cached = Panels.load(id);
    const data = (cached && cached.data) || Panels.seedFromDom(id) || { html: '', source: 'desk' };
    data.desk = { topic: s.topic, label: s.label || s.topic, briefing: !!s.briefing };
    data.source = 'desk';
    Panels.save(id, data);
  });
  if (briefing) inBriefing = true;
  noteDeskSlots(slots);
}

function handleTilesMessage(m) {
  const id = panelIdFromTopic(m.topic);
  if (!id) return;
  const cached = Panels.load(id);
  const data = (cached && cached.data) || Panels.seedFromDom(id) || { html: '', source: 'tiles' };
  data.tiles = {
    source: m.source || '',
    topic: m.topic,
    topicLabel: m.topicLabel || m.topic,
    tiles: Array.isArray(m.tiles) ? m.tiles : [],
  };
  data.source = 'tiles';
  Panels.save(id, data);
  /* Standing context — do not focus on tiles alone outside a briefing. */
}

function handleDisplayMessage(m) {
  /* Without a turn it is the desk clock replacing a window in place: the
     briefing route is not walked for it, so it lights nothing. */
  if (!inBriefing || !m.turnId) return;
  const topic = topicFromDisplayPayload(m.payload);
  const id = panelIdFromTopic(topic);
  if (!id) return;
  focusPanel(id);
}

function handleDoneMessage(m) {
  if (m.briefing === true || inBriefing) {
    inBriefing = false;
    briefingRoute = [];
    unfocusPanel();
  }
}

/* Extend core message router with interim desk/tiles/display/done. */
const _onCoreMessageBase = onCoreMessage;
onCoreMessage = function onCoreMessageExtended(m) {
  if (!m || typeof m.kind !== 'string') return;
  if (m.kind === 'focus' && m.panel) {
    /* Explicit contract wins. */
    inBriefing = true;
    focusPanel(String(m.panel));
    return;
  }
  if (m.kind === 'unfocus') {
    inBriefing = false;
    briefingRoute = [];
    unfocusPanel();
    return;
  }
  if (m.kind === 'usage') {
    if (usageView.fromDev) return;
    Panels.update('usage', m.usage || null);
    return;
  }
  if (m.kind === 'desk') {
    handleDeskMessage(m);
    return;
  }
  if (m.kind === 'tiles') {
    handleTilesMessage(m);
    return;
  }
  if (m.kind === 'display') {
    handleDisplayMessage(m);
    return;
  }
  if (m.kind === 'done') {
    handleDoneMessage(m);
    return;
  }
  /* ready / lang / metrics / health — reserved; see Panels.meta */
};

/* ---------- Focus (FLIP) ---------- */
function isPhoneFocus() {
  return window.matchMedia('(max-width: 800px)').matches;
}

function setVeil(on) {
  const veil = document.getElementById('focus-veil');
  if (!veil) return;
  if (on) {
    veil.hidden = false;
    veil.setAttribute('data-on', '1');
    veil.setAttribute('aria-hidden', 'false');
  } else {
    veil.setAttribute('data-on', '0');
    veil.setAttribute('aria-hidden', 'true');
    setTimeout(() => {
      if (veil.getAttribute('data-on') !== '1') veil.hidden = true;
    }, 500);
  }
}

function dimOthers(exceptId, on) {
  PANEL_ORDER.forEach((id) => {
    const el = Panels.el(id);
    if (!el) return;
    if (on && id !== exceptId) el.classList.add('focus-dim');
    else el.classList.remove('focus-dim');
  });
  /* Pack mini-cards share focus-dim with fixed panels */
  document.querySelectorAll('.pack-card[data-panel]').forEach((el) => {
    const id = el.getAttribute('data-panel');
    if (on && id !== exceptId) el.classList.add('focus-dim');
    else el.classList.remove('focus-dim');
  });
  /* Columns share a z-index; lift the one holding the focused panel so its
     enlarged panel is not drawn under the other column. */
  document.querySelectorAll('.col').forEach((col) => col.classList.remove('has-focus'));
  const held = on && exceptId ? Panels.el(exceptId) : null;
  const col = held && held.closest('.col');
  if (col) col.classList.add('has-focus');
  document.documentElement.classList.toggle('is-focusing', !!on);
}

/* The stage holds the six fixed panels, and only where there is room to stand
   them up and no request to keep still. A pack card, a phone, a window that
   would rather not move: those keep the FLIP focus below. */
function onStage(id) {
  return !!(window.JarvisStage && JarvisStage.enabled() && JarvisStage.has(id));
}

/* How far through the briefing the panel being shown is. */
function briefingStep(id) {
  if (!inBriefing) return '';
  const i = briefingRoute.indexOf(id);
  if (i < 0) return 'BRIEFING';
  const pad = (n) => (n < 10 ? '0' + n : String(n));
  return 'BRIEFING · ' + pad(i + 1) + ' / ' + pad(briefingRoute.length);
}

/* The room turns for a briefing and for a hand on a panel; a single answer
   only lights the panel where it stands, because turning the whole desk for
   one line would be more movement than the line is worth. */
function _stageSelect(id, carousel) {
  const held = focusedPanelId && !onStage(focusedPanelId)
    ? _unfocusPanelNow()
    : Promise.resolve();
  return held.then(() => {
    focusedPanelId = id;
    JarvisStage.select(id, { carousel: carousel });
    JarvisStage.setSub(briefingStep(id));
  });
}

/* One panel along the carousel. From the core view the step is a way into the
   carousel as well, landing beside whatever was last spoken about. */
function stageStep(dir) {
  if (!window.JarvisStage || !JarvisStage.enabled()) return;
  if (JarvisStage.view() !== 'car') {
    const order = JarvisStage.order;
    const from = JarvisStage.active() || JarvisStage.centre();
    const i = Math.max(0, order.indexOf(from));
    focusPanel(order[(((i + dir) % order.length) + order.length) % order.length], { user: true });
    return;
  }
  focusSource = 'user';
  focusedPanelId = JarvisStage.browse(dir);
  JarvisStage.setSub(briefingStep(focusedPanelId));
}

function focusPanel(id, opts) {
  if (!id || typeof id !== 'string') return;
  const source = opts && opts.user ? 'user' : 'auto';
  /* Fixed panels + pack topics (Core focus.panel = desk topic). system = client-only. */
  const fixed = ['weather', 'agenda', 'notes', 'mail', 'work', 'system'];
  const el = document.querySelector('[data-panel="' + id + '"]');
  if (!fixed.includes(id) && !el) return;
  /* A panel named by a marker in the answer is a briefing reaching its next
     subject. Nothing else says so as plainly, and it says so at the moment the
     voice gets there rather than a turn earlier. */
  if (opts && opts.section) inBriefing = true;
  const carousel = !!(opts && opts.section) || source === 'user' || inBriefing;
  const run = () => {
    if (!(source === 'auto' && focusedPanelId === id)) focusSource = source;
    if (onStage(id)) return _stageSelect(id, carousel);
    return _focusPanelNow(id);
  };
  if (focusHandOff) {
    focusHandOff = focusHandOff.then(run);
  } else {
    focusHandOff = Promise.resolve().then(run);
  }
  return focusHandOff;
}

function _focusPanelNow(id) {
  return new Promise((resolve) => {
    if (focusedPanelId && focusedPanelId !== id) {
      _unfocusPanelNow(true).then(() => {
        _focusPanelApply(id, resolve);
      });
    } else if (focusedPanelId === id) {
      resolve();
    } else {
      _focusPanelApply(id, resolve);
    }
  });
}

const FOCUS_EASE = '560ms cubic-bezier(0.22, 0.61, 0.36, 1)';
const FOCUS_GROW = 'transform ' + FOCUS_EASE + ', width ' + FOCUS_EASE + ', height ' + FOCUS_EASE + ', margin-bottom ' + FOCUS_EASE;

/* Panels that open wide rather than only bigger. A pull request is a long
   title beside a short id; scaled up in its column it stayed a tall, narrow
   sheet with every title wrapped over three lines. Laid out this many times
   wider before it is scaled, the titles get a line each. */
const WIDE_FOCUS = { work: 2.4 };

/** Back to the desk size, and the rows that do not fit there off again. */
function settlePanelSize(el, id) {
  el.style.width = '';
  el.style.height = '';
  el.style.marginBottom = '';
  delete el.dataset.baseH;
  delete el.dataset.baseW;
  if (window.LiveBridge && LiveBridge.fitPanel) LiveBridge.fitPanel(id);
}

function _focusPanelApply(id, done) {
  const el = Panels.el(id);
  if (!el) {
    done();
    return;
  }
  focusedPanelId = id;
  setVeil(true);
  dimOthers(id, true);

  if (reducedMotion) {
    el.classList.add('is-focused');
    el.style.opacity = '1';
    done();
    return;
  }

  if (isPhoneFocus()) {
    el.classList.add('is-focused');
    try {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (e) {
      el.scrollIntoView();
    }
    done();
    return;
  }

  /* FLIP: measure slot → apply focused layout → invert → play */
  const first = el.getBoundingClientRect();
  el.classList.add('is-focused');
  /* Target: centre of viewport, ~1.7× scale, clamped to margins */
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const margin = 48;
  /* Enlarged is more than bigger: the rows that fell off the desk panel come
     back, with their details, and the panel grows to hold them. The negative
     margin keeps the column where it was while this one is lifted out. */
  /* A wide panel is measured at the width it will have, so the rows it gets
     back are the rows that fit on those longer lines; then it starts from its
     slot width again and grows into it. */
  const wideW = WIDE_FOCUS[id]
    ? Math.max(first.width, Math.min(first.width * WIDE_FOCUS[id], (vw - margin * 2) / 1.25))
    : first.width;
  if (wideW > first.width) el.style.width = wideW + 'px';
  if (window.LiveBridge && LiveBridge.fitPanel) LiveBridge.fitPanel(id);
  const body = el.querySelector('.panel-body');
  const baseH = el.offsetHeight;
  let extra = body ? Math.max(0, body.scrollHeight - body.clientHeight) : 0;
  extra = Math.min(extra, Math.max(0, (vh - margin * 2) / 1.25 - baseH));
  const fullH = first.height * (baseH + extra) / Math.max(1, baseH);
  const scale = Math.min(1.7, (vw - margin * 2) / wideW, (vh - margin * 2) / fullH);
  const targetW = wideW * scale;
  const targetH = fullH * scale;
  const targetLeft = (vw - targetW) / 2;
  const targetTop = (vh - targetH) / 2;
  const dx = targetLeft - first.left;
  const dy = targetTop - first.top;

  el.classList.add('focus-animating');
  el.style.transformOrigin = 'top left';
  el.style.transition = 'none';
  el.style.transform = 'translate(0px,0px) scale(1)';
  if (extra > 0) {
    el.dataset.baseH = String(baseH);
    el.style.height = baseH + 'px';
    el.style.marginBottom = '0px';
  }
  if (wideW > first.width) {
    el.dataset.baseW = String(first.width);
    el.style.width = first.width + 'px';
  }
  void el.offsetWidth;
  el.style.transition = FOCUS_GROW;
  el.style.transform = 'translate(' + dx + 'px,' + dy + 'px) scale(' + scale + ')';
  if (wideW > first.width) el.style.width = wideW + 'px';
  if (extra > 0) {
    el.style.height = baseH + extra + 'px';
    el.style.marginBottom = -extra + 'px';
  }

  const finish = () => {
    el.removeEventListener('transitionend', finish);
    done();
  };
  el.addEventListener('transitionend', finish);
  setTimeout(finish, 600);
}

function unfocusPanel(opts) {
  const user = !!(opts && opts.user);
  const run = () => {
    if (!user && focusSource === 'user') return undefined;
    focusSource = null;
    /* Leaving the desk ends the briefing; moving between panels within one does
       not, which is why this sits here and not in the private hand-off. */
    inBriefing = false;
    if (user && window.JarvisTranscript && JarvisTranscript.release) JarvisTranscript.release();
    return _unfocusPanelNow(false);
  };
  if (focusHandOff) {
    focusHandOff = focusHandOff.then(run);
  } else {
    focusHandOff = Promise.resolve().then(run);
  }
  return focusHandOff;
}

function _unfocusPanelNow(/* silent */) {
  return new Promise((resolve) => {
    const id = focusedPanelId;
    if (!id) {
      setVeil(false);
      dimOthers(null, false);
      resolve();
      return;
    }
    /* On the stage there is nothing to put back: the floor is given up by
       asking for the core view, and one eased number carries the room there
       from wherever it had got to. */
    if (onStage(id)) {
      focusedPanelId = null;
      JarvisStage.release();
      JarvisStage.setSub('');
      setVeil(false);
      dimOthers(null, false);
      resolve();
      return;
    }
    const el = Panels.el(id);
    focusedPanelId = null;

    if (!el) {
      setVeil(false);
      dimOthers(null, false);
      resolve();
      return;
    }

    if (reducedMotion || isPhoneFocus()) {
      el.classList.remove('is-focused', 'focus-animating');
      el.style.transform = '';
      el.style.transition = '';
      settlePanelSize(el, id);
      setVeil(false);
      dimOthers(null, false);
      resolve();
      return;
    }

    /* Animate back to identity transform (slot) */
    el.style.transition = FOCUS_GROW.replace(/560ms/g, '520ms');
    el.style.transform = 'translate(0px,0px) scale(1)';
    if (el.dataset.baseH) {
      el.style.height = el.dataset.baseH + 'px';
      el.style.marginBottom = '0px';
    }
    if (el.dataset.baseW) el.style.width = el.dataset.baseW + 'px';
    let finished = false;
    const finish = (e) => {
      if (e && e.propertyName && e.propertyName !== 'transform') return;
      if (finished) return;
      finished = true;
      el.removeEventListener('transitionend', finish);
      el.classList.remove('is-focused', 'focus-animating');
      el.style.transform = '';
      el.style.transition = '';
      el.style.transformOrigin = '';
      settlePanelSize(el, id);
      setVeil(false);
      dimOthers(null, false);
      resolve();
    };
    el.addEventListener('transitionend', finish);
    setTimeout(finish, 560);
  });
}

/* Voice idle → auto-unfocus safety net */
const _applyVoicePreset = applyVoicePreset;
applyVoicePreset = function applyVoicePresetWrapped(state) {
  _applyVoicePreset(state);
  clearTimeout(idleUnfocusTimer);
  if (state === 'idle' && focusedPanelId) {
    idleUnfocusTimer = setTimeout(() => {
      if (focusedPanelId) unfocusPanel();
    }, 20000); /* stale guard only — Core owns unfocus */
  }
};

/* ---------- Boot choreography ---------- */
function setOrbBootFull() {
  orbBoot.core = 1;
  orbBoot.rings = RING_LAYERS.length;
  orbBoot.ringDraw = 1;
  orbBoot.sweep = true;
  orbBoot.contain = true;
}

function setOrbBootEmpty() {
  orbBoot.core = 0;
  orbBoot.rings = 0;
  orbBoot.ringDraw = 0;
  orbBoot.sweep = false;
  orbBoot.contain = false;
}

function waitMs(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function easeOutCubic(x) {
  return 1 - Math.pow(1 - x, 3);
}

/* Barely eased: the swarm must be moving from the first frame, because a held
   black screen reads as a page that has not loaded, so only the landing is
   softened. */
function easeSwarmBoot(x) {
  return 1 - Math.pow(1 - x, 1.3);
}

function animateValue(from, to, dur, onUpdate, ease) {
  const curve = ease || easeOutCubic;
  return new Promise((resolve) => {
    if (dur <= 0 || reducedMotion) {
      onUpdate(to);
      resolve();
      return;
    }
    const t0 = performance.now();
    function tick(now) {
      const p = Math.min(1, (now - t0) / dur);
      onUpdate(from + (to - from) * curve(p));
      if (p < 1) requestAnimationFrame(tick);
      else resolve();
    }
    requestAnimationFrame(tick);
  });
}

function revealChrome(sel, cls) {
  const el = document.querySelector(sel);
  if (!el) return;
  el.classList.add(cls || 'fui-in');
  el.style.opacity = '';
  el.style.pointerEvents = '';
}

function enterPanel(id) {
  const el = Panels.el(id);
  if (!el) return waitMs(0);
  return new Promise((resolve) => {
    el.classList.remove('fui-enter');
    void el.offsetWidth;
    el.classList.add('fui-enter');
    el.style.opacity = '';
    el.style.pointerEvents = '';
    const done = () => {
      el.removeEventListener('animationend', done);
      el.classList.remove('fui-enter');
      resolve();
    };
    el.addEventListener('animationend', done);
    setTimeout(done, 450);
  });
}

async function runBootSequence() {
  if (bootRunning) return;
  bootRunning = true;
  bootDone = false;
  document.documentElement.classList.remove('boot-skip');
  document.documentElement.classList.add('boot-pending');
  document.documentElement.removeAttribute('data-ready');

  /* Reset chrome visibility for replay */
  document.querySelectorAll('.panel, .header, .footer, .orb-gauges, .orb-label').forEach((el) => {
    el.classList.remove('fui-in', 'fui-enter');
    el.style.opacity = '';
  });

  if (reducedMotion) {
    document.documentElement.classList.add('boot-reduced');
    setOrbBootFull();
    document.documentElement.classList.remove('boot-pending');
    document.documentElement.classList.add('boot-skip');
    document.querySelectorAll('.panel, .header, .footer, .orb-gauges, .orb-label').forEach((el) => {
      el.classList.add('fui-in');
    });
    await waitMs(200);
    document.documentElement.classList.remove('boot-pending', 'boot-reduced');
    document.documentElement.classList.add('boot-skip');
    bootDone = true;
    bootRunning = false;
    document.documentElement.setAttribute('data-ready', '1');
    return;
  }

  setOrbBootEmpty();

  /* Under a projector the platform lights first: there is nothing to project
     from before it does. */
  const lead = window.JarvisAgents && JarvisAgents.bootLead ? JarvisAgents.bootLead() : 0;
  if (lead > 0) await waitMs(lead);

  if (orbStyle !== 'rings') {
    /* The swarm has no rings to draw: its whole build is the cloud flying in
       from the frame's own corners, so it is given the time the ring pass would
       have taken too. At ring speed the shell simply was there. */
    await animateValue(
      0,
      1,
      SWARM_BOOT_MS,
      (v) => {
        orbBoot.core = v;
      },
      easeSwarmBoot,
    );
    orbBoot.rings = RING_LAYERS.length;
    orbBoot.ringDraw = 1;
    orbBoot.contain = true;
  } else {
    /* 1) Core blooms ~550ms */
    await animateValue(0, 1, 550, (v) => {
      orbBoot.core = v;
    });

    /* 2) Rings draw in one-by-one inside→out (~130ms each) */
    for (let i = 0; i < RING_LAYERS.length; i++) {
      orbBoot.rings = i + 1;
      orbBoot.ringDraw = 0;
      await animateValue(0, 1, 120, (v) => {
        orbBoot.ringDraw = v;
      });
    }
    orbBoot.contain = true;
    await waitMs(80);
  }

  /* 3) Sweep arms after rings */
  orbBoot.sweep = true;

  /* Gauges right after orb */
  document.documentElement.classList.remove('boot-pending');
  /* keep panels/header/footer and the line under the orb hidden until entered */
  document.querySelectorAll('.panel, .header, .footer, .orb-label').forEach((el) => {
    el.style.opacity = '0';
    el.style.pointerEvents = 'none';
  });
  revealChrome('.orb-gauges', 'fui-in');
  await waitMs(200);

  /* Header just before panels */
  revealChrome('.header', 'fui-in');
  await waitMs(160);

  /* Panels: L weather→agenda→notes, then R mail→work→system */
  for (let i = 0; i < PANEL_ORDER.length; i++) {
    enterPanel(PANEL_ORDER[i]); /* fire; stagger */
    await waitMs(170);
  }
  await waitMs(150);

  /* Last: everything below the orb, its state line and then the footer with
     the command field, so the desk is complete before it asks for input.
     Close behind the last panel: any longer and the footer reads as late. */
  revealChrome('.orb-label', 'fui-in');
  await waitMs(80);
  revealChrome('.footer', 'fui-in');
  await waitMs(380);

  document.querySelectorAll('.panel').forEach((el) => {
    el.style.opacity = '';
    el.style.pointerEvents = '';
  });
  document.documentElement.classList.add('boot-skip');
  setOrbBootFull();
  bootDone = true;
  bootRunning = false;
  document.documentElement.setAttribute('data-ready', '1');
}

function skipToRestingState() {
  setOrbBootFull();
  document.documentElement.classList.remove('boot-pending');
  document.documentElement.classList.add('boot-skip');
  document.querySelectorAll('.panel, .header, .footer, .orb-gauges, .orb-label').forEach((el) => {
    el.style.opacity = '';
    el.style.pointerEvents = '';
    el.classList.remove('fui-enter');
  });
  bootDone = true;
  document.documentElement.setAttribute('data-ready', '1');
}

async function afterBootHooks() {
  if (bootParams.focus && PANEL_ORDER.concat(['system']).includes(bootParams.focus)) {
    await waitMs(80);
    focusPanel(bootParams.focus);
  }
}


function boot() {
  updateClock(new Date());
  document.documentElement.setAttribute('data-live', animate ? '1' : '0');
  const voice = ['idle', 'listening', 'thinking', 'speaking'].includes(initialVoice)
    ? initialVoice : 'idle';
  applyVoicePreset(voice);
  bindGaugeTips();
  Panels.hydrateAll();
  const devUsage = parseUsageDevParam(usageDevRaw);
  if (devUsage) {
    usageView.fromDev = true;
    Panels.update('usage', devUsage);
  }
  /* Single WS owned by CoreLink via live-bridge.js — do not open a second socket.
     LiveBridge.init() auto-runs on DOMContentLoaded; call again if needed. */
  if (window.LiveBridge && typeof LiveBridge.init === 'function' && !window.__liveBridgeStarted) {
    window.__liveBridgeStarted = true;
    LiveBridge.init();
  }

  window.addEventListener('keydown', (e) => {
    if (e.target && /input|textarea|select/i.test(e.target.tagName)) return;
    const voiceMap = { '1': 'idle', '2': 'listening', '3': 'thinking', '4': 'speaking' };
    const allowVoiceTest = params.get('dev') === '1' || params.get('live') === '0';
    if (voiceMap[e.key] && allowVoiceTest) { applyVoicePreset(voiceMap[e.key]); return; }
    /* Boot replay is a development gesture. A wall tablet in production has a
       keyboard only by accident, and B must not restart the arrival. */
    const allowBootReplay = params.get('dev') === '1' || params.get('live') === '0' || params.get('boot') === 'replay';
    if ((e.key === 'b' || e.key === 'B') && allowBootReplay) { runBootSequence().then(afterBootHooks); return; }
    if (e.key === 'Escape') { unfocusPanel({ user: true }); return; }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (window.JarvisStage && JarvisStage.enabled() && JarvisStage.view() === 'car') {
        stageStep(e.key === 'ArrowRight' ? 1 : -1);
        return;
      }
    }
    const focusMap = {
      w: 'weather', W: 'weather',
      a: 'agenda', A: 'agenda',
      n: 'notes', N: 'notes',
      m: 'mail', M: 'mail',
      p: 'work', P: 'work',
      s: 'system', S: 'system',
    };
    if (focusMap[e.key]) { focusPanel(focusMap[e.key], { user: true }); return; }
  });

  /* A click on a panel gives it the floor; a click on nothing gives it back.
     Buttons inside a panel keep their own meaning. */
  document.addEventListener('click', (e) => {
    if (swallowClick) { swallowClick = false; e.preventDefault(); e.stopPropagation(); return; }
    const target = e.target instanceof Element ? e.target : null;
    if (!target || target.closest('button, a')) return;
    /* The orb is a thing in the room, not the background behind it: turning it
       by hand must not also be read as dismissing what is on screen. */
    if (target.closest('.orb-core')) return;
    const panel = target.closest('.panel[data-panel], .pack-card[data-panel]');
    const id = panel ? panel.getAttribute('data-panel') : null;
    if (focusedPanelId) {
      if (id === focusedPanelId) return;
      const held = Panels.el(focusedPanelId);
      if (held && held.contains(target)) return;
      /* On the stage a click on another panel turns the room to it; off it,
         the enlarged panel closes first, as it always did. */
      if (id && onStage(id)) { focusPanel(id, { user: true }); return; }
      unfocusPanel({ user: true });
      return;
    }
    if (target.closest('input, form')) return;
    if (id) focusPanel(id, { user: true });
  });

  /* The swarm can be turned by hand. It is the one thing on the desk that is
     an object rather than a readout, and a shell of points only reads as a
     sphere once you have moved it yourself. A short tap on that same surface
     talks, in every mode: it unlocks audio and toggles listen. Anything that
     moves or is held is still a turn, and does not talk. */
  const TAP_MAX_MS = 350;
  const TAP_MAX_MOVE_PX = 10;
  const TAP_DEBOUNCE_MS = 400;
  let lastOrbTap = 0;
  if (canvas && window.JarvisSwarm) {
    let dragging = null;
    canvas.addEventListener('pointerdown', (e) => {
      if (e.isPrimary === false || (e.button != null && e.button !== 0)) return;
      dragging = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        t0: performance.now(),
        moved: 0,
        dx: 0,
        dy: 0,
      };
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* already captured, or gone */ }
      canvas.classList.add('is-turning');
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!dragging || e.pointerId !== dragging.id) return;
      const dx = e.clientX - dragging.x;
      const dy = e.clientY - dragging.y;
      dragging.moved += Math.hypot(dx, dy);
      dragging.dx += dx;
      dragging.dy += dy;
      dragging.x = e.clientX;
      dragging.y = e.clientY;
      JarvisSwarm.drag(dx, dy);
    });
    const letGo = (e) => {
      if (!dragging || e.pointerId !== dragging.id) return;
      const g = dragging;
      dragging = null;
      canvas.classList.remove('is-turning');
      /* Capture can be taken back by the browser without a pointerup. That is
         not a tap, and it must not leave the shell in the turning state. */
      if (e.type === 'pointercancel' || e.type === 'lostpointercapture') return;
      g.moved += Math.hypot(e.clientX - g.x, e.clientY - g.y);
      const nowTap = performance.now();
      if (nowTap - g.t0 > TAP_MAX_MS || g.moved >= TAP_MAX_MOVE_PX) return;
      if (nowTap - lastOrbTap < TAP_DEBOUNCE_MS) return;
      lastOrbTap = nowTap;
      /* The pixels inside the tap slop already turned the shell. Put them back
         so a tap talks without leaving a nudge. */
      if (g.dx || g.dy) JarvisSwarm.drag(-g.dx, -g.dy);
      const link = window.JarvisCoreLink;
      if (!link || typeof link.toggleListen !== 'function') {
        setStateNotice('Brain offline');
        return;
      }
      if (typeof link.resumeAudio === 'function') link.resumeAudio();
      link.toggleListen();
    };
    canvas.addEventListener('pointerup', letGo);
    canvas.addEventListener('pointercancel', letGo);
    canvas.addEventListener('lostpointercapture', letGo);
  }

  /* A horizontal swipe on a panel walks the carousel. Text selection would
     take the gesture, which is why the panels do not select. */
  let panelSwipe = null;
  let swallowClick = false;
  document.addEventListener('pointerdown', (e) => {
    if (!window.JarvisStage || !JarvisStage.enabled()) return;
    if (e.isPrimary === false) return;
    const t = e.target instanceof Element ? e.target : null;
    if (!t || t.closest('button, a, input, textarea') || !t.closest('.panel[data-panel]')) return;
    panelSwipe = { id: e.pointerId, x: e.clientX, y: e.clientY, t0: performance.now() };
  }, { passive: true });
  document.addEventListener('pointerup', (e) => {
    if (!panelSwipe || e.pointerId !== panelSwipe.id) return;
    const g = panelSwipe;
    panelSwipe = null;
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    if (performance.now() - g.t0 > 700) return;
    if (Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
    swallowClick = true;
    stageStep(dx < 0 ? 1 : -1);
  }, { passive: true });
  document.addEventListener('pointercancel', () => { panelSwipe = null; }, { passive: true });

  const stepPrev = document.getElementById('stage-prev');
  const stepNext = document.getElementById('stage-next');
  const stepBack = document.getElementById('stage-back');
  if (stepPrev) stepPrev.addEventListener('click', () => stageStep(-1));
  if (stepNext) stepNext.addEventListener('click', () => stageStep(1));
  if (stepBack) stepBack.addEventListener('click', () => unfocusPanel({ user: true }));

  if (demoBriefing) runBriefingDemo();

  /* Start paint loop first so orb boot frames are visible */
  sizeOrb();
  measureWave(document.getElementById('status-wave'));
  if (animate && TABLET) {
    const t0 = performance.now();
    let last = -Infinity;
    let pending = 0; /* rAF id or timeout id, whichever is armed */
    let pendingIsTimer = false;
    const cancel = () => {
      if (!pending) return;
      if (pendingIsTimer) clearTimeout(pending); else cancelAnimationFrame(pending);
      pending = 0;
    };
    let lastFrameAt = performance.now();
    /* No test of document.hidden here: the browser already holds rAF back on a
       page that is really hidden, and an Android WebView (Fully Kiosk) can call
       a page on screen hidden, or never send the visibilitychange that would
       start the loop again. A loop that stops itself on that word stops the
       stage with it, and the briefing carousel never turns. */
    const schedule = () => {
      cancel();
      const now = performance.now();
      if (tabletIsIdle(now)) {
        /* Idle: do not wake the GPU on every vsync just to skip it. */
        pendingIsTimer = true;
        pending = setTimeout(() => {
          pendingIsTimer = false;
          pending = requestAnimationFrame(frame);
        }, Math.max(0, TABLET_IDLE_MS - (now - last)));
      } else {
        pendingIsTimer = false;
        pending = requestAnimationFrame(frame);
      }
    };
    function frame(now) {
      pending = 0;
      lastFrameAt = performance.now();
      const gap = tabletIsIdle(now) ? TABLET_IDLE_MS : TABLET_ACTIVE_MS;
      /* A little slack so a 60 Hz display lands on every second vsync. */
      if (now - last >= gap - 4) {
        last = now;
        paintFrame((now - t0) / 1000);
      }
      schedule();
    }
    wakePaint = schedule;
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) { markActivity(); schedule(); }
    });
    /* Watchdog: a frame that was asked for and never came (a WebView that
       dropped it) is asked for again rather than ending the loop. */
    setInterval(() => {
      if (performance.now() - lastFrameAt > 1500) schedule();
    }, 1000);
    watchTabletActivity();
    updateClock(new Date());
    setInterval(() => updateClock(new Date()), 1000);
    schedule();
  } else if (animate) {
    let t0 = performance.now();
    let clockMinute = -1;
    function frame(now) {
      const t = (now - t0) / 1000;
      paintFrame(t);
      const d = new Date();
      const minute = d.getHours() * 60 + d.getMinutes();
      if (minute !== clockMinute) {
        clockMinute = minute;
        updateClock(d);
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  const skipBoot = bootParams.skip || !animate;
  if (skipBoot) {
    skipToRestingState();
    if (!animate) paintFrame(freezeT);
    afterBootHooks();
  } else {
    setOrbBootEmpty();
    runBootSequence().then(afterBootHooks);
  }
  if (bootParams.replay && !skipBoot) {
    /* ?boot=replay already runs sequence above */
  }
}

let resizeTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    waveBox.w = 0;
    sizeOrb();
    const t = animate ? (performance.now() / 1000) % 1000 : freezeT;
    paintFrame(t);
  }, 80);
});

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}

window.JarvisV2 = {
  applyVoicePreset, paintFrame, freezeT, animate, applyUsage, usageView,
  Panels, focusPanel, unfocusPanel, runBootSequence, orbBoot,
  setLiveAudioLevel, setMicLevel, noteDeskSlots, setStateNotice, paintStateCopy,
  hue: () => HUE,
  setOrb,
  orb: () => orbStyle,
  tablet: TABLET,
  /* aliases used by live-bridge */
  applyVoicePreset,
  focusPanel,
  unfocusPanel,
  applyUsage,
};
