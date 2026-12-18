/* The figure: a faceless bust of about a hundred thousand grains, as an orb.
   ?orb=figure puts it in the swarm's place on the desk; the swarm stays the
   default, and the wall tablet always keeps the swarm (its GPU carries 250
   points, not 107,600). Chosen in docs/mockups/2026-12-18-particle-agent.

   app.js says what it shows, every frame: the voice state (listening is the
   ears, rings that swell with the microphone), the desk's hue, the playback
   level as a mouth, a call as sleep and a lost brain as a glitch. With the
   figure there is no orbit: agents.js keeps the sessions in its panel.

   Its states are patterns of light on one fixed form, drawn by the vertex
   shader in one gl.POINTS call; the CPU only holds each grain on a spring to
   its place, which is what assembles the figure on arrival.

   Adapted from "Particle Agent" by movin,
   https://21st.dev/@movin/components/particle-agent, published under the MIT
   licence. The original is a React component; its engine is kept as it was,
   with the types stripped and the wrapper rewritten as `mount()` below. Added
   here: `uTint` for the desk's hue, and the haze -- a grain is unseen on the
   ellipse its canvas holds and the arrival starts just outside it, so the
   dust comes into the light instead of out of a lit rectangle, as the swarm's
   does.

   MIT License

   Copyright (c) movin

   Permission is hereby granted, free of charge, to any person obtaining a copy
   of this software and associated documentation files (the "Software"), to deal
   in the Software without restriction, including without limitation the rights
   to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
   copies of the Software, and to permit persons to whom the Software is
   furnished to do so, subject to the following conditions:

   The above copyright notice and this permission notice shall be included in all
   copies or substantial portions of the Software.

   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
   IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
   FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
   AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
   LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
   OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
   SOFTWARE. */
(function () {
  'use strict';

  /* ───────────────────────────── Shapes ───────────────────────────── */

  /** Seeded, so every visit draws the same figure. */
  function mulberry(seed) {
    let a = seed;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const clamp01 = (x) => Math.min(1, Math.max(0, x));

  /** Smoothstep; works with the edges in either order. */
  function smooth(a, b, x) {
    const t = clamp01((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  }

  /** A max() that rounds the crease where two profiles meet. */
  function smoothMax(a, b, k) {
    const h = Math.max(k - Math.abs(a - b), 0) / k;
    return Math.max(a, b) + h * h * k * 0.25;
  }

  function normalize(v) {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  }

  function collect(count, each) {
    const pos = new Float32Array(count * 3);
    const nor = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const [p, n] = each(i);
      pos.set(p, i * 3);
      nor.set(n, i * 3);
    }
    return { pos, nor };
  }

  /* The bust: a stack of cross-sections, head an egg, body a neck that flares
     into shoulders, merged with a smooth max. One unit is one head height. */
  const BUST_TOP = 1;
  const BUST_BOTTOM = -1.1;
  const BUST_LIFT = 0.05;

  const NECK = 0.16;
  const SHOULDER = 1.0;
  const COLLAR = -0.1;

  function section(y) {
    const t = (y - 0.5) / 0.5;
    let hx = 0;
    let hz = 0;
    if (Math.abs(t) < 1) {
      const c = Math.sqrt(1 - t * t);
      hx = 0.37 * c * (1 + 0.3 * t);
      hz = 0.42 * c * (1 + 0.2 * t);
    }

    let bx = 0;
    let bz = 0;
    if (y < 0.3) {
      const slope = NECK + (COLLAR - y) * 1.9;
      bx = -smoothMax(-smoothMax(NECK, slope, 0.16), -SHOULDER, 0.3);
      bz = NECK + 0.14 * smooth(COLLAR, COLLAR - 0.5, y);
    }

    return {
      rx: smoothMax(hx, bx, 0.03),
      rz: smoothMax(hz, bz, 0.03),
      cz: -0.03 + 0.07 * smooth(-0.1, 0.25, y),
      n: 2 + 0.6 * smooth(COLLAR - 0.05, COLLAR - 0.55, y),
    };
  }

  function bustPoint(y, theta) {
    const { rx, rz, cz, n } = section(y);
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    const e = 2 / n;
    return [
      rx * Math.sign(c) * Math.abs(c) ** e,
      y,
      cz + rz * Math.sign(s) * Math.abs(s) ** e,
    ];
  }

  function buildBust(count) {
    const rand = mulberry(7);

    const STEPS = 600;
    const dy = (BUST_TOP - BUST_BOTTOM) / STEPS;
    const cdf = new Float32Array(STEPS);
    let total = 0;
    for (let i = 0; i < STEPS; i++) {
      const a = section(BUST_TOP - i * dy);
      const b = section(BUST_TOP - (i + 1) * dy);
      const girth = a.rx + a.rz + b.rx + b.rz;
      const slope = Math.hypot(dy, (b.rx + b.rz - a.rx - a.rz) / 2);
      total += girth * slope;
      cdf[i] = total;
    }

    const EPS = 0.004;

    return collect(count, () => {
      const pick = rand() * total;
      let lo = 0;
      let hi = STEPS - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cdf[mid] < pick) lo = mid + 1;
        else hi = mid;
      }
      const y = BUST_TOP - (lo + rand()) * dy;

      const { rx, rz } = section(y);
      const big = Math.max(rx, rz) || 1;
      let theta = 0;
      for (let tries = 0; tries < 12; tries++) {
        theta = rand() * Math.PI * 2;
        const speed = Math.hypot(rx * Math.sin(theta), rz * Math.cos(theta));
        if (rand() * big <= speed) break;
      }

      const p = bustPoint(y, theta);

      const a = bustPoint(y, theta + EPS);
      const b = bustPoint(y, theta - EPS);
      const c = bustPoint(y + EPS, theta);
      const d = bustPoint(y - EPS, theta);
      const tu = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
      const tv = [c[0] - d[0], c[1] - d[1], c[2] - d[2]];
      let n = normalize([
        tu[1] * tv[2] - tu[2] * tv[1],
        tu[2] * tv[0] - tu[0] * tv[2],
        tu[0] * tv[1] - tu[1] * tv[0],
      ]);
      const out = p[0] * n[0] + (Math.max(0, y - 0.5) + 0.05) * n[1] + (p[2] - section(y).cz) * n[2];
      if (out < 0) n = [-n[0], -n[1], -n[2]];

      p[1] += BUST_LIFT;
      return [p, n];
    });
  }

  /* The eyes: two almond slits of their own particles, dark until a state
     opens them. */
  const EYE = {
    x: 0.15,
    y: BUST_LIFT + 0.47,
    halfWidth: 0.066,
    halfHeight: 0.02,
  };

  function buildEyes(count) {
    const rand = mulberry(83);
    return collect(count, (i) => {
      const side = i % 2 === 0 ? 1 : -1;

      let u = 0;
      let v = 0;
      do {
        u = rand() * 2 - 1;
        v = rand() * 2 - 1;
      } while (Math.abs(v) > (1 - u * u) ** 0.7);

      const x = side * (EYE.x + u * EYE.halfWidth);
      const y = EYE.y + v * EYE.halfHeight + 0.012 * u;

      const { rx, rz, cz, n } = section(y - BUST_LIFT);
      const fx = Math.min(0.999, Math.abs(x) / rx);
      const depth = (1 - fx ** n) ** (1 / n);
      const z = cz + rz * depth + 0.006;

      return [[x, y, z], normalize([x / (rx * rx), 0, (rz * depth) / (rz * rz)])];
    });
  }

  /* ───────────────────────────── Engine ───────────────────────────── */

  const HUG_CUT = -0.72;
  const HUG_GAIN = 1;

  const VERT = `
attribute vec3 aPos;
attribute vec3 aNor;
attribute vec3 aSeed;
attribute float aKind;  // 0: the surface. 1: an eye. 2: a halo ring. 3: an arm. 4: a hand.
attribute vec3 aArm;    // limbs only. x: how far along (0 shoulder..1 hand, or along a line/ring), y: around or across, z: which arm (0 right, 1 left)

uniform vec2 uCenter;
uniform vec2 uScale;
uniform float uSize;
uniform float uTime;

uniform vec2 uBody;     // yaw, pitch of the whole figure
uniform vec2 uHead;     // extra yaw, pitch of the head, bending at the neck
uniform float uRoll;    // sideways tilt of the head, bending at the neck
uniform vec3 uPointer;  // xy: where it is, in shape units; z: presence 0..1
uniform vec2 uRipple;   // seconds since it started, strength

uniform float uListen;
uniform float uThink;
uniform float uGrid;
uniform float uRows;
uniform float uBars;
uniform float uVoice;
uniform float uEyes;
uniform float uHalo;
uniform float uHaloStyle;   // which ring: see the HALO block
uniform float uSpeak;
uniform float uGlitch;
uniform float uSleep;
uniform float uShed;
uniform float uLevel;   // how loud the microphone is right now, 0..1
uniform vec2 uMouth;    // x: how open, 0..1, or below 0 when nothing drives it; y: width, 1 = neutral
uniform vec3 uTint;     // added here: the body's colour, the desk's hue; white as published
uniform vec4 uView;     // added here: the canvas's centre and half size, in shape units from the figure's centre

uniform vec4 uArmA0;    // hand x, hand y, reach, bend
uniform vec4 uArmA1;
uniform vec4 uArmB0;    // line end x, line end y, line, ring
uniform vec4 uArmB1;
uniform vec4 uArmC0;    // dust, warm, occlude, -
uniform vec4 uArmC1;
uniform vec4 uRect0;    // the rectangle a ring goes round: left, top, right, bottom (y up)
uniform vec4 uRect1;
uniform vec4 uOcc;      // the rectangle the figure stands behind, same order
uniform vec2 uOccOn;    // x: how hidden the bust is inside it, y: the band limbs show in
uniform vec4 uHug;      // the rectangle the body pours itself round: left, top, right, bottom (y up)
uniform vec3 uHugOn;    // x: how far round the frame has grown, y: the scan line across it, z: the scan line's height
uniform vec3 uHugFlow;  // x: how much the frame is moving, 0 still..1 flowing; y: how far it has flowed; z: its corner radius
uniform float uPx;      // one CSS pixel, in shape units
uniform float uDpr;
uniform float uDensity; // light per grain; less when the figure is drawn small

varying float vAlpha;
varying vec3 vColor;

const float CAMERA = 5.0;
const float CHIN = ${BUST_LIFT.toFixed(3)};
const float HUG_CUT = ${HUG_CUT.toFixed(3)};
const float HUG_SINK = 0.3;
uniform float uHugGain;
const vec2 EYE = vec2(${EYE.x.toFixed(3)}, ${EYE.y.toFixed(3)});
const vec2 EYE_HALF = vec2(${EYE.halfWidth.toFixed(3)}, ${EYE.halfHeight.toFixed(3)});

float hash(float n) {
  return fract(sin(n * 12.9898) * 43758.5453);
}

vec2 roundRect(float s, vec4 r, float k) {
  vec2 c = vec2(r.x + r.z, r.y + r.w) * 0.5;
  vec2 h = max(vec2(r.z - r.x, r.y - r.w) * 0.5, vec2(0.0001));
  k = min(k, min(h.x, h.y));
  float sx = h.x - k;
  float sy = h.y - k;
  float arc = 1.5708 * k;
  float total = 4.0 * sx + 4.0 * sy + 4.0 * arc;
  float d = fract(s) * total;
  float e1 = sy;
  float e2 = e1 + arc;
  float e3 = e2 + 2.0 * sx;
  float e4 = e3 + arc;
  float e5 = e4 + 2.0 * sy;
  float e6 = e5 + arc;
  float e7 = e6 + 2.0 * sx;
  float e8 = e7 + arc;
  vec2 q = vec2(-h.x, -sy + d - e8);
  if (d < e1) q = vec2(-h.x, d);
  else if (d < e2) q = vec2(-sx, sy) + k * vec2(cos(3.1416 - (d - e1) / k), sin(3.1416 - (d - e1) / k));
  else if (d < e3) q = vec2(-sx + d - e2, h.y);
  else if (d < e4) q = vec2(sx, sy) + k * vec2(cos(1.5708 - (d - e3) / k), sin(1.5708 - (d - e3) / k));
  else if (d < e5) q = vec2(h.x, sy - (d - e4));
  else if (d < e6) q = vec2(sx, -sy) + k * vec2(cos(-(d - e5) / k), sin(-(d - e5) / k));
  else if (d < e7) q = vec2(sx - (d - e6), -h.y);
  else if (d < e8) q = vec2(-sx, -sy) + k * vec2(cos(-1.5708 - (d - e7) / k), sin(-1.5708 - (d - e7) / k));
  return c + q;
}

vec3 turn(vec3 v, vec2 by) {
  float cy = cos(by.x);
  float sy = sin(by.x);
  float cp = cos(by.y);
  float sp = sin(by.y);
  vec3 a = vec3(cy * v.x + sy * v.z, v.y, -sy * v.x + cy * v.z);
  return vec3(a.x, cp * a.y - sp * a.z, sp * a.y + cp * a.z);
}

void main() {
  vec3 n0 = normalize(aNor + 0.0001);

  float surface = 1.0 - step(0.5, aKind);
  float isEye = step(0.5, aKind) * (1.0 - step(1.5, aKind));
  float isRing = step(1.5, aKind) * (1.0 - step(2.5, aKind));
  float isTube = step(2.5, aKind) * (1.0 - step(3.5, aKind));
  float isHand = step(3.5, aKind);
  float isLimb = isTube + isHand;

  float hy = aPos.y - CHIN;
  float head = smoothstep(0.08, 0.26, hy);
  float front = smoothstep(0.0, 0.6, n0.z);
  float around = atan(aPos.x, aPos.z);

  float glow = 0.0;
  float lift = 0.0;

  // LISTENING
  glow += uListen * head * front * 0.16;

  // RIPPLE
  float reach = distance(aPos, vec3(0.0, CHIN + 0.5, 0.35));
  float ring = exp(-pow((reach - uRipple.x * 1.7) * 8.0, 2.0)) * exp(-uRipple.x * 2.2) * uRipple.y;
  glow += ring * 0.8;
  lift += ring * 0.05;

  // THINKING
  float band = floor(hy * 10.0);
  float speed = (hash(band) - 0.5) * 5.0;
  float streak = pow(0.5 + 0.5 * sin(around * 2.0 + uTime * speed + hash(band + 7.0) * 6.283), 5.0);
  float climb = pow(0.5 + 0.5 * sin(aPos.y * 7.0 - uTime * 4.5), 10.0);
  glow += uThink * mix(climb * 0.55, streak * 1.1, head);
  lift += uThink * head * streak * 0.035 * (0.5 + aSeed.z);

  // RESEARCH
  float lat = smoothstep(0.9, 1.0, abs(sin(hy * 22.0)));
  float lon = smoothstep(0.9, 1.0, abs(sin(around * 4.0 + uTime * 0.5)));
  glow += uGrid * max(lat, lon) * mix(0.35, 1.0, head) * 0.9;

  // REVIEW
  float row = floor(aPos.y * 14.0);
  float inked = step(fract(aPos.y * 14.0), 0.3) * step(0.12, hash(row + 3.0));
  float belowChin = CHIN - aPos.y;
  float pageHalf = max(
    0.4 * smoothstep(0.1, -0.05, belowChin),
    clamp(0.16 + (belowChin - 0.1) * 1.9, 0.2, 1.0)
  );
  float across = mix(aPos.x / (pageHalf * 1.8), around / 3.7, head) + 0.5;
  float text = inked * step(0.0, across) * step(across, 0.7 + 0.3 * hash(row));
  float page = mix(front, smoothstep(-0.45, 0.0, n0.z), head);
  float pass = min(fract(uTime * 0.28) / 0.6, 1.0);
  float beamY = 1.15 - pass * 2.4;
  float beam = exp(-pow((aPos.y - beamY) * 14.0, 2.0));
  float ink = mix(0.62, 0.34, head);
  glow += uRows * page * (text * smoothstep(beamY, beamY + 0.05, aPos.y) * ink + beam * 0.5);

  // ANALYSE
  float cell = aPos.x * 8.0 + 0.5;
  float level = -1.0 + (0.45 + 0.55 * (0.5 + 0.5 * sin(uTime * 1.6 + hash(floor(cell)) * 6.283))) * 2.0;
  float inColumn = step(0.18, fract(cell));
  float cap = exp(-pow((aPos.y - level) * 18.0, 2.0));
  glow += uBars * front * inColumn * (step(aPos.y, level) * 0.4 + cap * 0.9);

  // VOICE
  float heard = distance(vec3(abs(aPos.x), aPos.yz), vec3(0.34, CHIN + 0.5, 0.0));
  float spread = pow(0.5 + 0.5 * sin(heard * 26.0 - uTime * 6.0), 4.0) * exp(-heard * 0.9);
  float entry = exp(-heard * heard * 40.0);
  glow += uVoice * (spread * (1.1 + uLevel * 1.5) + entry * (0.4 + uLevel * 0.9));
  lift += uVoice * spread * uLevel * 0.08;

  // READING
  float blinkAt = fract(uTime * 0.23);
  float shut = smoothstep(0.0, 0.03, blinkAt) * (1.0 - smoothstep(0.03, 0.09, blinkAt));
  float open = uEyes * (1.0 - 0.93 * shut);
  float stop = floor(fract(uTime * 0.42) * 5.0) / 4.0;
  float gaze = (stop - 0.5) * 0.05 * uEyes;
  vec3 home = aPos;
  if (isEye > 0.5) {
    home.y = EYE.y + (home.y - EYE.y) * open;
    home.x += gaze;
  }
  float eyeSide = sign(aPos.x - gaze + 0.0001);
  vec2 fromEye = vec2(abs(aPos.x - gaze) - EYE.x, aPos.y - EYE.y);
  vec2 eyeSq = EYE_HALF * EYE_HALF;
  float halo = exp(-(fromEye.x * fromEye.x / (3.2 * eyeSq.x) + fromEye.y * fromEye.y / (10.0 * eyeSq.y)));
  float drawn = open * exp(-(fromEye.x * fromEye.x / (2.0 * eyeSq.x) + fromEye.y * fromEye.y / (4.4 * eyeSq.y))) * front * head * surface;
  float lineX = clamp(fromEye.x, -EYE_HALF.x * 0.8, EYE_HALF.x * 0.8);
  float outer = smoothstep(EYE.x - 1.7 * EYE_HALF.x, EYE.x - 0.9 * EYE_HALF.x, abs(aPos.x - gaze));
  float bridge = exp(-(aPos.x * aPos.x / (0.5 * EYE.x * EYE.x) + fromEye.y * fromEye.y / (14.0 * eyeSq.y)));
  home.x += eyeSide * (lineX - fromEye.x) * drawn * 0.55 * outer;
  home.y -= fromEye.y * drawn * 0.55 * outer;
  glow += drawn * 0.7 + open * (halo * 0.45 + bridge * 0.22) * front * head * surface;
  lift -= open * halo * outer * front * head * 0.03;
  vec2 inEye = vec2(abs(aPos.x) - EYE.x, aPos.y - EYE.y) / EYE_HALF;
  float core = exp(-(inEye.x * inEye.x * 1.1 + inEye.y * inEye.y * 2.6));

  // SPEAKING
  float spoken = step(0.0, uMouth.x);
  float babble = abs(sin(uTime * 7.0) * sin(uTime * 2.3 + 1.0)) * (0.6 + 0.4 * sin(uTime * 13.0));
  float mouthHalf = mix(0.21, 0.085 * mix(1.0, uMouth.y, 0.35), spoken);
  float mouthX = aPos.x / mouthHalf;
  float lips = max(0.0, 1.0 - abs(mouthX));
  float waveform = (0.01 + 0.075 * babble * abs(sin(aPos.x * 46.0 + uTime * 9.0))) * lips;
  float slit = (0.005 + 0.024 * max(uMouth.x, 0.0)) * max(0.0, 1.0 - mouthX * mouthX);
  float wave = mix(waveform, slit, spoken);
  float mouthY = abs(aPos.y - (CHIN + 0.3));
  glow += uSpeak * step(mouthY, wave) * front * surface * mix(1.3, 0.6, spoken);

  // ERROR
  float slice = floor(aPos.y * 16.0);
  float beat = floor(uTime * 7.0);
  float slip = (hash(slice + beat * 1.7) - 0.5) * step(0.72, hash(slice * 3.1 + beat));
  home.x += uGlitch * slip * 0.22 * surface;
  glow += uGlitch * abs(slip) * 0.9;

  // ASLEEP
  home *= 1.0 + uSleep * 0.012 * sin(uTime * 1.2);

  // STREAMING
  float leaving = uShed * step(aSeed.x, 0.32) * head * surface * smoothstep(0.1, 0.3, abs(aPos.x));
  float trip = fract(uTime * 0.25 + aSeed.y);
  home += leaving * 0.9 * vec3(
    sign(aPos.x) * trip * (0.5 + aSeed.z),
    trip * trip * 0.35 + (aSeed.z - 0.5) * trip * 0.3,
    (aSeed.x - 0.16) * trip
  );
  glow += leaving * (1.0 - trip) * 0.6;
  float fade = 1.0 - leaving * trip;

  // HALO
  float isDisc = step(0.5, uHaloStyle) * step(uHaloStyle, 1.5);
  float isComet = step(1.5, uHaloStyle) * step(uHaloStyle, 2.5);
  float isCrown = step(2.5, uHaloStyle);
  float ringTip = 0.22 - 0.02 * isDisc - 0.14 * isCrown;
  float ringSwing = uTime * (0.45 - 0.15 * isDisc - 0.2 * isComet - 0.15 * isCrown);
  vec3 ringAxis = vec3(sin(ringTip) * cos(ringSwing), cos(ringTip), sin(ringTip) * sin(ringSwing));
  vec3 ringU = normalize(cross(vec3(0.0, 1.0, 0.0), ringAxis));
  vec3 ringV = cross(ringAxis, ringU);
  vec3 ringC = vec3(0.0, CHIN + 1.17 + 0.04 * isDisc + 0.03 * isCrown + 0.015 * sin(uTime * 0.9), 0.0);
  float ringR = uHalo * (0.42 + 0.08 * isDisc - 0.15 * isCrown);
  float ringHalf = 0.016 + 0.08 * isDisc - 0.004 * isCrown;
  float cometSpeed = 0.32;

  vec3 fromRing = aPos - ringC;
  float off = dot(fromRing, ringAxis);
  vec3 inPlane = fromRing - off * ringAxis;
  float gap = max(abs(length(inPlane) - ringR) - ringHalf, 0.0);
  float shine = exp(-(gap * gap + off * off) / 0.03);
  float castTail = pow(fract(atan(dot(inPlane, ringV), dot(inPlane, ringU)) / 6.283 - uTime * cometSpeed), 2.5);
  glow += uHalo * surface * shine * mix(0.45, 1.3 * castTail, isComet);

  float trail = 0.0;
  if (isRing > 0.5) {
    float angle = aSeed.x * 6.283;
    float across = aSeed.y * 2.0 - 1.0;
    float run = fract(aSeed.x - uTime * cometSpeed);
    float tail = pow(run, 2.5);
    float width = ringHalf * mix(1.0, (0.25 + 1.5 * tail) * sqrt(smoothstep(1.0, 0.965, run)), isComet);
    float radius = ringR + uHalo * across * width;
    home = ringC
      + radius * (cos(angle) * ringU + sin(angle) * ringV)
      + ringAxis * (aSeed.z - 0.5) * 0.008;

    float body = 1.0 - across * across;
    float band = body * (0.7 + 0.2 * sin(angle - uTime * 1.1));
    float groove = smoothstep(-0.2, 0.3, sin(across * 11.0 + 1.0));
    float disc = (0.05 + 0.17 * groove) * (1.0 - 0.45 * aSeed.y) * smoothstep(1.0, 0.8, abs(across));
    float comet = body * (0.04 + 1.5 * tail);
    float crown = body * (0.8 + 0.15 * sin(uTime * 1.6));
    trail = uHalo * mix(mix(mix(band, disc, isDisc), comet, isComet), crown, isCrown);

    vec2 inHead = vec2(home.x / 0.48, (home.y - CHIN - 0.52) / 0.56);
    float hidden = smoothstep(0.02, -0.06, home.z) * smoothstep(1.0, 0.86, dot(inHead, inHead));
    trail *= (1.0 - hidden) * mix(0.55, 1.0, smoothstep(-0.3, 0.2, home.z));
  }

  // LIMBS
  float side = aArm.z;
  float sx = 1.0 - 2.0 * side;
  vec4 armA = mix(uArmA0, uArmA1, side);
  vec4 armB = mix(uArmB0, uArmB1, side);
  vec4 armC = mix(uArmC0, uArmC1, side);
  vec4 armR = mix(uRect0, uRect1, side);
  vec2 shoulder = turn(vec3(sx * 0.8, CHIN - 0.66, 0.0), uBody).xy;
  vec2 restHand = shoulder + vec2(sx * 0.12, -1.1);
  vec2 hand = mix(restHand, armA.xy, armA.z);
  vec2 limb = hand - shoulder;
  float reachLen = max(length(limb), 0.0001);
  vec2 outward = vec2(-limb.y, limb.x) / reachLen * sx;
  vec2 elbow = (shoulder + hand) * 0.5 + outward * mix(0.06, armA.w, armA.z) * reachLen;
  float along = aArm.x;
  vec2 spine = mix(mix(shoulder, elbow, along), mix(elbow, hand, along), along);
  vec2 heading = normalize(mix(elbow - shoulder, hand - elbow, along) + 0.00001);
  vec2 sideways = vec2(-heading.y, heading.x);
  float phi = aArm.y * 6.283;
  float girth = mix(0.075, 0.05, along);
  vec3 tubeP = vec3(spine + sideways * cos(phi) * girth, 0.05 + sin(phi) * girth);
  vec3 tubeN = vec3(sideways * cos(phi), sin(phi));

  vec3 knotDir = normalize(aSeed - 0.5 + 0.0001);
  vec3 knot = knotDir * 0.05 * pow(aArm.y, 0.33);
  vec2 handP = hand + knot.xy;
  float dusty = step(0.45, aSeed.x) * armC.x;
  float lineW = smoothstep(along * 0.5, along * 0.5 + 0.5, armB.z) * (1.0 - dusty);
  vec2 run = armB.xy - hand;
  vec2 runN = vec2(-run.y, run.x) / max(length(run), 0.0001);
  float glowGrain = step(aSeed.z, 0.25);
  vec2 lineP = hand + run * along + runN * (aArm.y - 0.5) * uPx * mix(2.2, 16.0, glowGrain);
  float ringW = smoothstep(along * 0.6, along * 0.6 + 0.4, armB.w);
  vec2 ringP = roundRect(along + 0.01 * sin(uTime * 0.6), armR, 10.0 * uPx)
    + (vec2(aArm.y, aSeed.z) - 0.5) * uPx * 4.0;
  float age = fract(uTime * 1.3 + aSeed.y * 5.0);
  vec2 puff = (vec2(aSeed.z, aArm.y) - 0.5) * 2.0;
  vec2 dustP = hand + (puff * 14.0 + vec2(-22.0, 12.0) * age) * age * uPx;
  vec2 extP = mix(mix(handP, lineP, lineW), ringP, ringW);
  extP = mix(extP, dustP, dusty);

  // Idle drift.
  vec3 drift = vec3(
    sin(uTime * (0.5 + aSeed.x) + aSeed.y * 6.283),
    cos(uTime * (0.4 + aSeed.y) + aSeed.z * 6.283),
    sin(uTime * (0.45 + aSeed.z) + aSeed.x * 6.283)
  );
  vec3 p = home + (drift * 0.007 + n0 * lift) * surface;

  // POSE
  float bend = smoothstep(-0.05, 0.3, hy);
  vec3 pivot = vec3(0.0, CHIN + 0.02, 0.0);
  p = turn(p - pivot, uHead * bend);
  vec3 n = turn(n0, uHead * bend);
  float cr = cos(uRoll * bend);
  float sr = sin(uRoll * bend);
  p = vec3(cr * p.x - sr * p.y, sr * p.x + cr * p.y, p.z) + pivot;
  n = vec3(cr * n.x - sr * n.y, sr * n.x + cr * n.y, n.z);
  p = turn(p, uBody);
  n = turn(n, uBody);

  vec3 limbP = mix(tubeP + vec3(drift.xy * 0.004, 0.0), vec3(extP, knot.z * (1.0 - max(lineW, ringW))), isHand) + aPos;
  p = mix(p, limbP, isLimb);
  n = mix(n, mix(tubeN, knotDir, isHand), isLimb);

  // HOLDING SOMETHING
  const float FILLET_X = 0.4;
  const float FILLET_Y = 0.26;
  const float BUST_HALF = 1.1;
  float filletU = clamp(1.0 - (p.y - HUG_CUT) / FILLET_Y, 0.0, 1.0);
  float flare = FILLET_X * (1.0 - sqrt(1.0 - filletU * filletU));
  p.x *= 1.0 + flare / BUST_HALF * surface * (1.0 - isLimb) * uHugOn.x;

  float persp = CAMERA / (CAMERA - p.z);
  vec2 screen = p.xy * persp;

  // THE HUG
  float hugPick = fract(aSeed.x * 17.3 + aSeed.y * 5.1);
  float hugGrain = surface * max(step(aPos.y, HUG_CUT - HUG_SINK), step(hugPick, 0.26));
  vec2 hugMid = vec2(uHug.x + uHug.z, uHug.y + uHug.w) * 0.5;
  vec2 hugHalf = max(vec2(uHug.z - uHug.x, uHug.y - uHug.w) * 0.5, vec2(0.0001));
  float hugK = min(uHugFlow.z, min(hugHalf.x, hugHalf.y));
  float hugPer = 4.0 * (hugHalf.x - hugK) + 4.0 * (hugHalf.y - hugK) + 6.2832 * hugK;
  float hugTop = ((hugHalf.y - hugK) + 1.5708 * hugK + (hugHalf.x - hugK)) / hugPer;
  float hugTurn = fract(aSeed.y * 3.7 + aSeed.z);
  float hugGo = clamp(uHugOn.x * 1.6 - hugTurn * 0.6, 0.0, 1.0);
  float hugSide = mix(-1.0, 1.0, step(0.0, aPos.x));
  float hugFrom = clamp(abs(aPos.x) / (hugPer * 0.5), 0.0, 1.0);
  float hugTo = fract(abs(aSeed.x - 0.5) * 2.0 + uHugFlow.y * 0.016);
  float hugFar = mix(hugFrom, hugTo, smoothstep(0.25, 1.0, hugGo));
  float hugW = hugGrain * smoothstep(0.0, 0.3, hugGo);
  float hugSoft = step(aSeed.z, 0.4);
  vec2 hugJit = vec2(sin(aSeed.y * 91.7), cos(aSeed.y * 57.3)) * fract(aSeed.z * 7.31);
  vec2 hugP = roundRect(hugTop + hugSide * hugFar * 0.5, uHug, uHugFlow.z);
  vec2 hugQ = (hugP - hugMid) / hugHalf;
  float hugUpright = step(abs(hugQ.y), abs(hugQ.x));
  vec2 hugIn = -mix(vec2(0.0, sign(hugQ.y)), vec2(sign(hugQ.x), 0.0), hugUpright);
  hugIn *= mix(1.0, 0.0, (1.0 - hugUpright) * step(0.0, hugQ.y));
  float hugDeep = fract(aSeed.z * 23.7);
  hugDeep *= hugDeep;
  hugP += (hugJit * mix(1.4, mix(3.5, 7.0, uHugFlow.x), hugSoft) + drift.xy * 1.2 * uHugFlow.x
    + hugIn * hugSoft * hugDeep * mix(16.0, 24.0, uHugFlow.x)) * uPx;
  float scanW = uHugOn.y * step(0.84, aSeed.z);
  float scanWake = step(aSeed.y, 0.45) * fract(aSeed.y * 13.7);
  vec2 scanP = vec2(mix(uHug.x, uHug.z, fract(aSeed.x * 3.0 + aSeed.y)), uHugOn.z)
    + vec2(0.0, (hugJit.y * 1.2 + scanWake * 30.0) * uPx);
  hugP = mix(hugP, scanP, scanW);
  screen = mix(screen, hugP, hugW);

  // POINTER
  vec2 away = screen - uPointer.xy;
  float near = exp(-dot(away, away) * 14.0) * uPointer.z * (1.0 - isLimb);
  screen += normalize(away + 0.0001) * near * 0.09;

  gl_Position = vec4(uCenter + screen * uScale, 0.0, 1.0);

  // LIGHTING
  vec3 toCamera = normalize(vec3(-p.xy, CAMERA - p.z));
  float facing = dot(n, toCamera);
  float rim = pow(1.0 - clamp(abs(facing), 0.0, 1.0), 2.4);
  float key = max(dot(n, normalize(vec3(-0.5, 0.8, 0.55))), 0.0);
  float bounce = max(dot(n, normalize(vec3(0.0, -0.85, 0.5))), 0.0);
  float light = 0.07 + 0.45 * key * key + 1.1 * rim + 0.7 * pow(bounce, 3.0);
  light *= 1.0 - 0.3 * max(max(uGrid, uRows), max(uBars, max(uThink, max(uVoice, uEyes))));
  light += glow + near * 0.45;
  light = mix(light, 0.8 * open * core, isEye);
  light *= mix(1.0, 0.3 + 0.14 * sin(uTime * 1.2), uSleep);
  light *= fade;
  light *= mix(0.1, 1.0, smoothstep(-0.2, 0.15, facing));
  float hemY = mix(aPos.y, mix(tubeP.y, hand.y, isHand), isLimb);
  float hem = smoothstep(-1.0, -0.3, hemY);
  hem = mix(hem, smoothstep(-0.92, -0.62, hemY), uRows);
  float heldDepth = (HUG_CUT - p.y) / HUG_SINK;
  float heldOval = length(vec2(p.x / (BUST_HALF + FILLET_X), max(heldDepth, 0.0)));
  float heldHem = mix(mix(0.6, 1.0, smoothstep(HUG_CUT, HUG_CUT + 0.3, hemY)),
    0.6 * (1.0 - smoothstep(0.15, 1.0, heldOval)), step(0.0, heldDepth));
  hem = mix(hem, max(hem * step(heldDepth, 0.0), heldHem), uHugOn.x * surface);
  float reaching = smoothstep(0.0, 0.25, armA.z);
  light *= mix(hem, mix(hem, 1.0, armA.z) * reaching, isLimb);
  light *= 0.85 + 0.15 * sin(uTime * 1.3 + aSeed.x * 40.0);
  light = mix(light, trail, isRing);
  light *= mix(uDensity, 1.0, isHand);
  float lineLight = mix(0.85, 0.16, glowGrain);
  float ringLight = 0.42 + 0.2 * sin(uTime * 2.2 + along * 18.0);
  float handLight = mix(light * 0.22, mix(lineLight, ringLight, ringW), max(lineW, ringW));
  handLight = mix(handLight, (1.0 - age) * 0.75, dusty);
  light = mix(light, handLight, isHand);

  float hugDense = clamp(hugPer / uPx / 2400.0, 0.3, 1.8) * uHugGain;
  float hugLight = (0.3 + 0.18 * uHugFlow.x * sin(hugFar * 16.0 - uHugFlow.y * 2.2)) * mix(1.0, 0.3 * (1.0 - hugDeep), hugSoft) * hugDense;
  hugLight *= mix(1.0, smoothstep(0.0, 0.05, hugTo) * smoothstep(1.0, 0.95, hugTo), uHugFlow.x);
  hugLight = mix(0.5, hugLight, smoothstep(0.5, 1.0, hugGo));
  hugLight = mix(hugLight, mix(0.5, 0.16 * (1.0 - scanWake), step(0.001, scanWake)), scanW);
  float hugUnder = (1.0 - hugUpright) * step(0.0, hugQ.y)
    * smoothstep(BUST_HALF + FILLET_X + 0.1, BUST_HALF - 0.1, abs(hugP.x)) * (1.0 - scanW);
  hugLight *= 1.0 - 0.85 * hugUnder;
  light = mix(light, hugLight, hugW);

  // BEHIND SOMETHING
  float inside = step(uOcc.x, screen.x) * step(screen.x, uOcc.z) * step(uOcc.w, screen.y) * step(screen.y, uOcc.y);
  vec4 core4 = uOcc + vec4(uOccOn.y, -uOccOn.y, -uOccOn.y, uOccOn.y);
  float deep = step(core4.x, screen.x) * step(screen.x, core4.z) * step(core4.w, screen.y) * step(screen.y, core4.y);
  light *= 1.0 - mix(inside * uOccOn.x * (1.0 - hugW), deep * armC.z, isLimb);

  // THE HAZE (added here). Unseen on the ellipse the canvas holds, at
  // full light by 0.84 of the way in: grains arriving, or leaving, fade
  // through it, and the canvas's own edge is never drawn. The figure itself
  // stays inside 0.84 at the sizes this page draws it. Limbs are left alone:
  // a reaching hand is aimed across the page on purpose.
  vec2 inView = (screen - uView.xy) / max(uView.zw, vec2(0.0001));
  light *= mix(smoothstep(1.0, 0.84, length(inView)), 1.0, isLimb);

  // TINT (added here). Dim grains sit on the tint and the brightest
  // climb toward white, the way the swarm's points do; at a white tint this
  // is the original exactly.
  vec3 body = mix(uTint, vec3(1.0), smoothstep(0.8, 1.6, light));
  vColor = mix(body, vec3(1.0, 0.72, 0.44), armC.y * isHand);

  float bodySize = max(1.0, uSize * (0.8 + 0.7 * light) * persp * (0.75 + 0.5 * aSeed.y) * (1.0 + isRing * (1.0 + 3.0 * isDisc)));
  float fxSize = uDpr * (1.0 + 0.8 * aSeed.y);
  gl_PointSize = mix(bodySize, max(bodySize, fxSize), isHand * max(max(lineW, ringW), dusty));
  gl_PointSize = mix(gl_PointSize, fxSize, hugW);
  vAlpha = clamp(light, 0.0, 1.0);
}
`;

  const FRAG = `
precision mediump float;
varying float vAlpha;
varying vec3 vColor;

void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.25, d) * vAlpha;
  gl_FragColor = vec4(vColor * a, a);
}
`;

  /** States that have a light pattern, and the uniform that carries its weight. */
  const PATTERNS = {
    listening: 'uListen',
    thinking: 'uThink',
    research: 'uGrid',
    review: 'uRows',
    analyse: 'uBars',
    voice: 'uVoice',
    reading: 'uEyes',
    halo: 'uHalo',
    speaking: 'uSpeak',
    error: 'uGlitch',
    asleep: 'uSleep',
    streaming: 'uShed',
  };

  /** How the head is held in a state: yaw, pitch, roll in radians, and how much pointer-following survives. */
  const POSE = {
    listening: { yaw: 0, pitch: 0.16, roll: 0, follow: 0.5 },
    thinking: { yaw: 0.34, pitch: -0.16, roll: 0, follow: 0.15 },
    voice: { yaw: 0, pitch: 0.05, roll: 0.12, follow: 0.2 },
    reading: { yaw: 0, pitch: 0.1, roll: 0, follow: 0.45 },
    halo: { yaw: 0, pitch: -0.06, roll: 0, follow: 0.6 },
    error: { yaw: 0, pitch: 0.04, roll: -0.1, follow: 0.3 },
    asleep: { yaw: 0, pitch: 0.34, roll: 0.1, follow: 0 },
    streaming: { yaw: 0.25, pitch: -0.04, roll: 0, follow: 0.3 },
  };
  const REST = { yaw: 0, pitch: 0, roll: 0, follow: 1 };

  function compile(gl, type, source) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.warn('orb-figure: shader', gl.getShaderInfoLog(shader));
      return null;
    }
    return shader;
  }

  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

  /** Returns null where WebGL is unavailable; the page stands without it. */
  function createFigure(canvas, { reduced, pointer, level, rig, mouth }) {
    const gl = canvas.getContext('webgl', { alpha: true, antialias: false, premultipliedAlpha: true });
    if (!gl) return null;

    const vert = compile(gl, gl.VERTEX_SHADER, VERT);
    const frag = compile(gl, gl.FRAGMENT_SHADER, FRAG);
    const program = gl.createProgram();
    if (!vert || !frag || !program) return null;
    gl.attachShader(program, vert);
    gl.attachShader(program, frag);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);

    const surface = window.innerWidth < 640 ? 30000 : 70000;
    const eyes = 2400;
    const rings = 18000;
    const tube = 3600;
    const handGrains = 5000;
    const limbs = 2 * (tube + handGrains);
    const count = surface + eyes + rings + limbs;
    const limbStart = surface + eyes + rings;

    const bust = buildBust(surface);
    const eyeShape = buildEyes(eyes);
    const target = { pos: new Float32Array(count * 3), nor: new Float32Array(count * 3) };
    target.pos.set(bust.pos);
    target.pos.set(eyeShape.pos, surface * 3);
    target.nor.set(bust.nor);
    target.nor.set(eyeShape.nor, surface * 3);
    for (let i = surface + eyes; i < limbStart; i++) {
      target.pos[i * 3 + 1] = BUST_LIFT + 0.86;
      target.nor[i * 3 + 1] = 1;
    }
    const kind = new Float32Array(count);
    kind.fill(1, surface, surface + eyes);
    kind.fill(2, surface + eyes, limbStart);

    const arm = new Float32Array(count * 3);
    for (let side = 0; side < 2; side++) {
      const base = limbStart + side * (tube + handGrains);
      for (let i = 0; i < tube + handGrains; i++) {
        const at = base + i;
        const isHand = i >= tube;
        kind[at] = isHand ? 4 : 3;
        arm[at * 3] = isHand ? (i - tube + Math.random()) / handGrains : Math.random();
        arm[at * 3 + 1] = Math.random();
        arm[at * 3 + 2] = side;
        const a = Math.random() * Math.PI * 2;
        target.nor[at * 3] = Math.cos(a);
        target.nor[at * 3 + 1] = Math.sin(a);
      }
    }

    const pos = new Float32Array(count * 3);
    const nor = new Float32Array(count * 3);
    const vel = new Float32Array(count * 3);
    const stiff = new Float32Array(count);
    const seed = new Float32Array(count * 3);

    for (let i = 0; i < count; i++) {
      stiff[i] = 14 + Math.random() * 26;
      for (let k = 0; k < 3; k++) seed[i * 3 + k] = Math.random();
    }

    nor.set(target.nor);
    if (reduced) {
      pos.set(target.pos);
    } else {
      // ARRIVAL: loose dust filling the space, assembled by the springs.
      for (let i = 0; i < count * 3; i++) pos[i] = (Math.random() - 0.5) * 6;
    }

    const attribute = (name, data, usage, size = 3) => {
      const buffer = gl.createBuffer();
      const location = gl.getAttribLocation(program, name);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, usage);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
      return buffer;
    };
    const posBuffer = attribute('aPos', pos, gl.DYNAMIC_DRAW);
    attribute('aNor', nor, gl.STATIC_DRAW);
    attribute('aSeed', seed, gl.STATIC_DRAW);
    attribute('aKind', kind, gl.STATIC_DRAW, 1);
    attribute('aArm', arm, gl.STATIC_DRAW);

    const uniform = (name) => gl.getUniformLocation(program, name);
    const uCenter = uniform('uCenter');
    const uScale = uniform('uScale');
    const uSize = uniform('uSize');
    const uTime = uniform('uTime');
    const uBody = uniform('uBody');
    const uHead = uniform('uHead');
    const uRoll = uniform('uRoll');
    const uPointer = uniform('uPointer');
    const uRipple = uniform('uRipple');
    const uLevel = uniform('uLevel');
    const uMouth = uniform('uMouth');
    const uTint = uniform('uTint');
    const uView = uniform('uView');
    const uHaloStyle = uniform('uHaloStyle');
    const uArm = ['uArmA0', 'uArmA1', 'uArmB0', 'uArmB1', 'uArmC0', 'uArmC1', 'uRect0', 'uRect1'].map(uniform);
    const uOcc = uniform('uOcc');
    const uOccOn = uniform('uOccOn');
    const uHug = uniform('uHug');
    const uHugOn = uniform('uHugOn');
    const uHugFlow = uniform('uHugFlow');
    let hugPhase = 0;
    const uHugGain = uniform('uHugGain');
    const uPx = uniform('uPx');
    const uDpr = uniform('uDpr');
    const uDensity = uniform('uDensity');
    const patternNames = Object.keys(PATTERNS);
    const patternUniforms = patternNames.map((name) => uniform(PATTERNS[name]));
    const weights = patternNames.map(() => 0);

    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);

    let state = 'idle';
    let frame = { width: 0, height: 0, cx: 0, cy: 0, unit: 100 };
    let dpr = 1;
    let time = 0;

    let headYaw = 0;
    let headPitch = 0;
    let headRoll = 0;
    let follow = 1;
    let lookX = 0;
    let lookY = 0;
    let pointerX = 0;
    let pointerY = 0;
    let presence = 0;
    let rippleAge = 100;
    let rippleStrength = 0;
    let loud = 0;
    // The tint, eased like the desk's --hue (0.6s).
    const tint = [1, 1, 1];
    const tintTo = [1, 1, 1];

    /*
     * Where the dust starts: just outside the haze, in a ring round the
     * canvas's own ellipse, so every grain sets off unseen and comes into the
     * light on its way in. It needs the canvas's size, so it happens on the
     * first frame given, before anything is drawn.
     */
    let scattered = reduced;
    const scatter = () => {
      const { width, height, cx, cy, unit } = frame;
      const ox = (width / 2 - cx) / unit;
      const oy = -(height / 2 - cy) / unit;
      const hx = width / 2 / unit;
      const hy = height / 2 / unit;
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        const k = 1.1 + Math.random() * 0.5;
        pos[i * 3] = ox + hx * k * Math.cos(a);
        pos[i * 3 + 1] = oy + hy * k * Math.sin(a);
        // Shallow in depth: a grain near the camera would be thrown wide and
        // large by the perspective, and land inside the light at once.
        pos[i * 3 + 2] = (Math.random() - 0.5) * 0.6;
        vel[i * 3] = vel[i * 3 + 1] = vel[i * 3 + 2] = 0;
      }
      scattered = true;
    };

    const step = (dt) => {
      const damp = Math.exp(-dt * 7);
      const tp = target.pos;
      for (let i = 0; i < count; i++) {
        const k = stiff[i] * dt;
        for (let j = i * 3, end = j + 3; j < end; j++) {
          const v = (vel[j] + (tp[j] - pos[j]) * k) * damp;
          vel[j] = v;
          pos[j] += v * dt;
        }
      }

      const ease = Math.min(1, dt * 2.6);
      patternNames.forEach((name, i) => {
        weights[i] += ((state === name ? 1 : 0) - weights[i]) * ease;
      });
      const pose = POSE[state] || REST;
      headYaw += (pose.yaw - headYaw) * ease;
      headPitch += (pose.pitch - headPitch) * ease;
      headRoll += (pose.roll - headRoll) * ease;
      follow += (pose.follow - follow) * ease;

      const tintEase = Math.min(1, dt * 5);
      for (let k = 0; k < 3; k++) tint[k] += (tintTo[k] - tint[k]) * tintEase;

      const heard = state === 'voice' ? clamp(level.current, 0, 1) : 0;
      loud += (heard - loud) * Math.min(1, dt * (heard > loud ? 20 : 6));

      const { x, y, on } = pointer.current;
      const rect = canvas.getBoundingClientRect();
      const ux = (x - rect.left - frame.cx) / frame.unit;
      const uy = -(y - rect.top - frame.cy) / frame.unit;
      presence += ((on ? 1 : 0) - presence) * Math.min(1, dt * 5);
      if (on) {
        const quick = Math.min(1, dt * 12);
        pointerX += (ux - pointerX) * quick;
        pointerY += (uy - pointerY) * quick;
      }
      const lazy = Math.min(1, dt * 3);
      lookX += ((on ? clamp(ux / 3.5, -1, 1) : 0) - lookX) * lazy;
      lookY += ((on ? clamp(-uy / 3, -1, 1) : 0) - lookY) * lazy;

      rippleAge += dt;
    };

    const place = () => {
      const r = rig && rig.current;
      if (r) {
        frame.cx = r.x;
        frame.cy = r.y;
        frame.unit = Math.max(1, r.u);
      }
      const { width, height, cx, cy, unit } = frame;
      gl.uniform2f(uCenter, (cx / width) * 2 - 1, 1 - (cy / height) * 2);
      gl.uniform2f(uScale, (unit * 2) / width, (unit * 2) / height);
      gl.uniform1f(uSize, Math.max(1, unit * 0.0052) * dpr);
      gl.uniform1f(uPx, 1 / unit);
      gl.uniform1f(uDpr, dpr);
      gl.uniform1f(uDensity, clamp((unit / 150) ** 0.9, 0.16, 1));
      gl.uniform4f(uView, (width / 2 - cx) / unit, -(height / 2 - cy) / unit, width / 2 / unit, height / 2 / unit);

      const ux = (px) => (px - cx) / unit;
      const uy = (py) => -(py - cy) / unit;
      if (!r) {
        for (const location of uArm) gl.uniform4f(location, 0, 0, 0, 0);
        gl.uniform2f(uOccOn, 0, 0);
        gl.uniform3f(uHugOn, 0, 0, 0);
        gl.uniform3f(uHugFlow, 0, 0, 14 / unit);
        return;
      }
      ['r', 'l'].forEach((p, i) => {
        const v = (k) => r[p + k] ?? 0;
        gl.uniform4f(uArm[i], ux(v('Hx')), uy(v('Hy')), v('Reach'), v('Bend'));
        gl.uniform4f(uArm[2 + i], ux(v('Ex')), uy(v('Ey')), v('Line'), v('Ring'));
        gl.uniform4f(uArm[4 + i], v('Dust'), v('Warm'), v('Occlude'), 0);
        gl.uniform4f(uArm[6 + i], ux(v('RectL')), uy(v('RectT')), ux(v('RectR')), uy(v('RectB')));
      });
      gl.uniform4f(uOcc, ux(r.occL), uy(r.occT), ux(r.occR), uy(r.occB));
      gl.uniform2f(uOccOn, r.occOn, r.occInset / unit);
      gl.uniform4f(uHug, ux(r.hugL), uy(r.hugT), ux(r.hugR), uy(r.hugB));
      gl.uniform3f(uHugOn, r.hug, r.hugScan, uy(r.hugScanY));
      gl.uniform3f(uHugFlow, r.hugFlow ?? 0, hugPhase, (r.hugRad ?? 14) / unit);
      gl.uniform1f(uHugGain, HUG_GAIN);
    };

    const draw = () => {
      if (!frame.width) return;
      gl.clear(gl.COLOR_BUFFER_BIT);
      place();
      gl.uniform1f(uTime, time);
      const r = rig && rig.current;
      gl.uniform2f(
        uHead,
        headYaw + lookX * 0.5 * follow + ((r && r.yaw) ?? 0),
        headPitch + lookY * 0.24 * follow + ((r && r.pitch) ?? 0),
      );
      gl.uniform2f(
        uBody,
        lookX * 0.12 * follow + Math.sin(time * 0.4) * 0.05,
        lookY * 0.05 * follow + Math.sin(time * 0.31) * 0.02,
      );
      gl.uniform1f(uRoll, headRoll + ((r && r.roll) ?? 0));
      gl.uniform1f(uLevel, loud);
      const lipsNow = mouth && mouth.current;
      gl.uniform2f(uMouth, lipsNow ? clamp(lipsNow.open, 0, 1) : -1, lipsNow ? lipsNow.wide : 1);
      gl.uniform3f(uTint, tint[0], tint[1], tint[2]);
      gl.uniform3f(uPointer, pointerX, pointerY, presence);
      gl.uniform2f(uRipple, rippleAge, rippleStrength);
      patternUniforms.forEach((location, i) => gl.uniform1f(location, weights[i]));
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, pos);
      gl.drawArrays(gl.POINTS, 0, count);
    };

    // The loop runs only while the canvas is on screen.
    let raf = 0;
    let last = 0;
    const tick = (now) => {
      const dt = Math.min(0.033, (now - last) / 1000);
      last = now;
      time += dt;
      hugPhase += dt * clamp((rig && rig.current && rig.current.hugFlow) ?? 0, 0, 1);
      step(dt);
      draw();
      raf = requestAnimationFrame(tick);
    };
    const start = () => {
      if (raf || reduced) return;
      last = performance.now();
      raf = requestAnimationFrame(tick);
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      raf = 0;
    };
    const watcher = new IntersectionObserver(([entry]) => (entry.isIntersecting ? start() : stop()));
    watcher.observe(canvas);

    return {
      count,
      setState(next) {
        state = next;
        if (!reduced) return;
        patternNames.forEach((name, i) => (weights[i] = next === name ? 1 : 0));
        const pose = POSE[next] || REST;
        headYaw = pose.yaw;
        headPitch = pose.pitch;
        headRoll = pose.roll;
        draw();
      },
      setTint(r, g, b) {
        tintTo[0] = r;
        tintTo[1] = g;
        tintTo[2] = b;
        if (reduced) {
          tint[0] = r;
          tint[1] = g;
          tint[2] = b;
          draw();
        }
      },
      setHaloStyle(index) {
        gl.uniform1f(uHaloStyle, index);
        if (reduced) draw();
      },
      ripple(strength) {
        if (reduced) return;
        rippleAge = 0;
        rippleStrength = strength;
      },
      refresh() {
        draw();
      },
      pulse() {
        if (reduced) return;
        const tn = target.nor;
        for (let i = 0; i < count; i++) {
          const kick = 0.5 + Math.random() * 1.1;
          for (let j = i * 3, end = j + 3; j < end; j++) vel[j] += tn[j] * kick;
        }
      },
      setFrame(width, height, cx, cy, unit) {
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.max(1, Math.round(width * dpr));
        const h = Math.max(1, Math.round(height * dpr));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
          gl.viewport(0, 0, w, h);
        }
        frame = { width, height, cx, cy, unit };
        if (!scattered) scatter();
        if (reduced) draw();
      },
      destroy() {
        stop();
        watcher.disconnect();
      },
    };
  }

  /* ───────────────────────────── Mount ─────────────────────────────
   *
   * What the React component did, for a plain element: a canvas over all of
   * it, a slot `fill` of its height in the middle that the figure is sized
   * to, the made-up voice when no level is given, and the head following the
   * pointer while idle.
   */

  const REDUCED_QUERY = '(prefers-reduced-motion: reduce)';
  /** How many shape units of height the slot holds; the bust is ~2.1. */
  const UNITS_PER_SLOT = 2.25;

  const STATES = [
    { id: 'idle', label: 'Idle', note: 'At rest. Looks at the cursor; particles part around it.' },
    { id: 'listening', label: 'Listening', note: 'Head dips forward and the face brightens, as if leaning in.' },
    { id: 'thinking', label: 'Thinking', note: 'Looks up and away. Bands of light circle the head; waves climb the body.' },
    { id: 'voice', label: 'Voice', note: 'Rings spread from both ears, pulsing with the voice.' },
    { id: 'research', label: 'Research', note: 'A turning grid of latitude and longitude.' },
    { id: 'review', label: 'Review', note: 'A beam sweeps down the face, leaving lines of text behind it.' },
    { id: 'analyse', label: 'Analyse', note: 'Columns rise and fall through the chest.' },
    { id: 'reading', label: 'Reading', note: 'Two eyes open, blink, and flick along a line of text.' },
    { id: 'speaking', label: 'Speaking', note: 'A voice line where a mouth would be, opening into a waveform as it talks.' },
    { id: 'streaming', label: 'Streaming', note: 'Particles keep leaving both sides of the head and fading out.' },
    { id: 'error', label: 'Error', note: 'Slices of the figure slip sideways and flare.' },
    { id: 'asleep', label: 'Asleep', note: 'Head dropped, light almost out, breathing slowly.' },
  ];

  function mount(root, options) {
    const opts = options || {};
    let state = opts.state || 'idle';
    const followCursor = opts.followCursor !== false;
    const fill = opts.fill || 0.8;
    let level = opts.level;
    const pointer = { current: { x: 0, y: 0, on: false } };
    const loudness = { current: 0 };
    const mouth = { current: null };
    // `still` draws settled frames, as reduced motion does: the desk's frozen
    // shots (?t=) want the figure standing, not halfway through its arrival.
    const reduced = window.matchMedia(REDUCED_QUERY).matches || !!opts.still;

    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
    const slot = document.createElement('div');
    slot.style.cssText = `position:absolute;left:0;right:0;top:${((1 - fill) / 2) * 100}%;height:${fill * 100}%;pointer-events:none`;
    if (getComputedStyle(root).position === 'static') root.style.position = 'relative';
    root.append(canvas, slot);

    const figure = createFigure(canvas, { reduced, pointer, level: loudness, mouth });
    if (!figure) return null;

    const measure = () => {
      const c = canvas.getBoundingClientRect();
      if (!c.width || !c.height) return;
      // `place` stands the figure at a point of the root, in its own CSS
      // pixels, one head height `u` tall; the root may be drawn scaled, so
      // it is carried over by the ratio of the two widths.
      const at = opts.place ? opts.place() : null;
      if (at) {
        const k = c.width / (root.offsetWidth || c.width);
        figure.setFrame(c.width, c.height, at.x * k, at.y * k, Math.max(1, at.u * k));
        return;
      }
      const s = slot.getBoundingClientRect();
      figure.setFrame(c.width, c.height, s.left - c.left + s.width / 2, s.top - c.top + s.height / 2, s.height / UNITS_PER_SLOT);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    observer.observe(slot);
    measure();

    // The made-up voice: syllables inside phrases, while no level is given.
    let voiceRaf = 0;
    const voiceLoop = () => {
      cancelAnimationFrame(voiceRaf);
      voiceRaf = 0;
      if (state !== 'voice') {
        loudness.current = 0;
        return;
      }
      if (level !== undefined) {
        loudness.current = level;
        return;
      }
      const t0 = performance.now();
      const tick = (now) => {
        const t = (now - t0) / 1000;
        const phrase = Math.max(0, Math.sin(t * 1.3)) ** 0.4;
        const syllable = 0.5 + 0.5 * Math.sin(t * 17 + Math.sin(t * 5.3) * 2);
        loudness.current = 0.12 + 0.55 * phrase * syllable;
        voiceRaf = requestAnimationFrame(tick);
      };
      voiceRaf = requestAnimationFrame(tick);
    };

    const resting = () => followCursor && state === 'idle';
    const onMove = (event) => {
      if (event.pointerType === 'touch') return;
      pointer.current = { x: event.clientX, y: event.clientY, on: resting() };
    };
    const onLeave = () => {
      pointer.current = { ...pointer.current, on: false };
    };
    // Where the pointer is read: the root, unless the caller names a larger
    // element (the root of an orb is usually a layer nothing can touch).
    const watched = opts.pointerTarget || root;
    watched.addEventListener('pointermove', onMove);
    watched.addEventListener('pointerleave', onLeave);

    const setState = (next) => {
      state = next;
      figure.setState(next);
      if (!resting()) pointer.current = { ...pointer.current, on: false };
      voiceLoop();
    };
    setState(state);

    return {
      count: figure.count,
      /** Measures again: for a caller whose `place` changed without a resize. */
      measure,
      setState,
      /** Loudness 0..1 for "voice"; undefined brings back the made-up voice. */
      setLevel(next) {
        level = next;
        if (state === 'voice') {
          if (level === undefined) voiceLoop();
          else loudness.current = level;
        }
      },
      /** `{ open, wide }` for "speaking" from real words, or null to babble. */
      setMouth(next) {
        mouth.current = next;
      },
      setTint: figure.setTint,
      ripple: figure.ripple,
      pulse: figure.pulse,
      destroy() {
        cancelAnimationFrame(voiceRaf);
        observer.disconnect();
        watched.removeEventListener('pointermove', onMove);
        watched.removeEventListener('pointerleave', onLeave);
        figure.destroy();
        canvas.remove();
        slot.remove();
      },
    };
  }

  window.JarvisFigure = { mount, STATES };
})();
