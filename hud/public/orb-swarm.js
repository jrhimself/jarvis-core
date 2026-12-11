/* The swarm orb: a shell of 900 points, drawn from the voice state. It is the
   orb; ?orb=rings brings back the ring orb beside it.

   The cloud is not data. It is a pure function of one seed, so this file stays
   small, the frozen test frames match everywhere, and the shape can be read
   rather than inspected. Every point also carries its own phase, speed, wobble
   axis and outward vector, which is what makes a thousand of them breathe like
   one body instead of a grid.

   Colour stays the desk's: the state hue arrives eased in `env.hue`, every
   point sits on it, and activity moves a point up a ramp of that same hue
   towards white. So the swarm turns violet while listening and amber while
   thinking along with the rest of the screen.

   Where the cloud sits is the caller's to say: `env.centre` and `env.radius`
   put it anywhere on a canvas of any shape, and the canvas rectangle is read
   for nothing but their defaults. That matters most on boot. A swarm that
   gathers out of the edges of its canvas shows the canvas, so the arrival is
   laid out round the cloud instead: out of a haze (`env.origin` 'round'), or
   up from a projector's lens beneath it ('base', the lens at `env.base`). */

/* A wall tablet gets a sparser shell: the same golden-angle sphere, so the
   shape reads the same, at a point count its GPU can carry. */
const SWARM_N = window.JARVIS_TABLET ? 250 : 900;
/* The design's world radius. Point sizes below are in the same units, so what
   reaches the screen is the ratio size / SWARM_R. */
const SWARM_R = 0.12;
/* Activation is quantised into steps on purpose: the banding is the look. */
const SWARM_K = 8;
/* Camera distance and tilt in shell radii — far enough that the far side is
   only a little smaller than the near side, which keeps it reading as a swarm
   instead of a funnel. */
const SWARM_CAMERA = 3.4;
const SWARM_TILT = -0.16;
/* Radians a second at rest. Slow enough to be weather rather than motion, fast
   enough that a glance a minute apart does not find the same face. */
const SWARM_IDLE_SPIN = 0.17;
/* A thought breaking into speech throws the shell outwards for this long. */
const SWARM_BURST_S = 1.4;

/* The boot arrival. `FROM` is the radius of the ring the points come in from,
   in shell radii as the screen shows them: the haze below ends at 1.38 of
   them, so a point sets off unseen and flies into the light rather than
   appearing in it.
   `STAGGER` is the share of the boot the cascade spans -- the arrival is not one
   move but a near face landing while the far side is still travelling.
   `SWIRL` is how far round the centre a point is carried on its way in, in
   radians: enough that the paths curve, not enough that the swarm seems to
   spin up. */
const SWARM_BOOT_FROM = 1.5;
const SWARM_BOOT_STAGGER = 0.72;
const SWARM_BOOT_SWIRL = 0.9;

/* The haze an arriving point comes out of, in cloud radii from the centre:
   unseen at `OUT` and beyond, at full light by `IN`. `OUT` stays inside the
   1.1 where the atmosphere ends, so the arrival is never wider than the glow
   it happens in and no canvas that holds the glow can cut it. */
const SWARM_HAZE_OUT = 1.08;
const SWARM_HAZE_IN = 0.8;

/* The other arrival, up from a lens under the cloud. `DROP` is how far below
   the centre the lens sits when the caller does not say, in cloud radii.
   `FLIGHT` is the share of the boot one point's way up takes. It is short on
   purpose: with few points in the air at once they are a beam, and the cloud
   is finished below a rising line and absent above it. Given the whole boot
   to rise in, they are a bag being inflated.
   `FADE` is the share of its way up over which a point comes to full light, so
   that nothing pops at the lens. */
const SWARM_BASE_DROP = 1.16;
const SWARM_BASE_FLIGHT = 0.18;
const SWARM_BASE_FADE = 0.12;

/* Three brightnesses of resting point. Saturation and lightness are the
   design's; the hue comes from the voice state at draw time. */
const SWARM_TIERS = [
  { sat: 88, light: 10, alpha: 0.55, size: 0.0018 },
  { sat: 83, light: 47, alpha: 0.85, size: 0.0024 },
  { sat: 100, light: 79, alpha: 1.0, size: 0.0034 },
];

const SWARM_POINTS = (() => {
  /* Park–Miller from seed 7. The sequence *is* the cloud: reorder these draws
     and it is a different cloud. */
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const GA = Math.PI * (3 - Math.sqrt(5)); /* golden angle: an even sphere */
  const pts = [];

  for (let i = 0; i < SWARM_N; i++) {
    const y = 1 - ((i + 0.5) / SWARM_N) * 2;
    const rr = Math.sqrt(Math.max(0, 1 - y * y));
    const th = GA * i;
    const dir = { x: Math.cos(th) * rr, y, z: Math.sin(th) * rr };
    const u = rnd();
    const axis = { x: 0, y: 0, z: 0 };
    const p = {
      dir,
      tier: u > 0.93 ? 2 : u > 0.6 ? 1 : 0,
      shell: SWARM_R * (0.82 + rnd() * 0.22),
      ph: rnd() * Math.PI * 2,
      sp: 0.25 + rnd() * 0.5,
      amp: 0.006 + rnd() * 0.01,
      axis,
      theta: Math.atan2(dir.z, dir.x),
      sc: { x: 0, y: 0, z: 0 },
    };
    axis.x = rnd() - 0.5;
    axis.y = rnd() - 0.5;
    axis.z = rnd() - 0.5;
    const al = Math.hypot(axis.x, axis.y, axis.z) || 1;
    axis.x /= al;
    axis.y /= al;
    axis.z /= al;
    pts.push(p);
  }

  /* A second pass, as the design has it: the vector each point flies along
     when the shell bursts. */
  for (const p of pts) {
    const sx = rnd() - 0.5;
    const sy = rnd() - 0.5;
    const sz = rnd() - 0.5;
    const k = 0.4 + rnd() * 0.8;
    p.sc = {
      x: (sx * 2 + p.dir.x) * k,
      y: (sy * 2 + p.dir.y) * k,
      z: (sz * 2 + p.dir.z) * k,
    };
  }

  /* A third pass: where a point comes in from on boot. Starts are spread over a
     ring round the cloud, facing the camera, and are not tied to where each
     point will land: the flights cross, so the swarm gathers rather than
     shrinking inwards from everywhere at once. A ring, because any other shape
     can be seen -- points that set off from the edges of a square draw the
     square. It is wider than the cloud's glow, but a point is unseen until it
     is inside the haze, so the arrival still does not reach over the desk's
     panels beside it. */
  for (const p of pts) {
    const phi = rnd() * Math.PI * 2;
    const ring = SWARM_BOOT_FROM * (1 + rnd() * 0.45);
    const z = (rnd() - 0.5) * 1.2;
    /* Undoes the perspective the start will be drawn with, so that depth moves
       a start towards the camera or away and never off the ring. */
    const flat = (SWARM_CAMERA - z) / SWARM_CAMERA;
    p.bs = {
      x: Math.cos(phi) * ring * flat,
      y: Math.sin(phi) * ring * flat,
      z,
      swirl: SWARM_BOOT_SWIRL * (0.6 + rnd() * 0.8),
    };
  }

  /* A fourth pass: where a point leaves the lens, for the arrival from below.
     A small disc seen nearly edge-on, as a lens on a platform is. It is a pass
     of its own, after the ring's, so that the ring arrival keeps the draws it
     was tuned with. */
  for (const p of pts) {
    const la = rnd() * Math.PI * 2;
    const lr = Math.sqrt(rnd()) * 0.05;
    p.bl = { x: Math.cos(la) * lr, y: Math.sin(la) * lr * 0.3 };
  }

  return pts;
})();

/* Integrated, not t × speed: a state change must speed the swarm up, never
   teleport it to a new angle. Same reason the rings do it (app.js). */
const swarmMotion = {
  last: null,
  drift: 0,
  spin: 0,
  /* Where a hand has left the cloud. The idle turn carries on from here rather
     than from zero, so letting go does not snap the swarm back. */
  yaw: 0,
  pitch: 0,
  lv: { listening: 0, thinking: 0, speaking: 0 },
  envSpeak: 0,
  burstAt: -Infinity,
  state: 'idle',
};

function swarmEase(v, to, up, down, dt) {
  return v + (to - v) * Math.min(1, dt * (to > v ? up : down));
}

/* One ramp of eight, rebuilt only when the eased hue has moved a whole degree:
   otherwise this would build thousands of colour objects a second. The glows
   are gradients around the origin, placed by the transform at draw time — a
   gradient is fixed in user space, so this is the only way to pay for them
   once rather than per point. */
const swarmRamp = { hue: null, steps: [], tiers: [], stepGlow: [], tierGlow: [] };

/* The soft disc behind the shell. Cached: hue, strength and radius change far
   less often than the frame rate, and a gradient is not free to build. */
const swarmAtmo = { key: '', g: null };
function swarmAtmosphere(ctx, cx, cy, r, hue, core) {
  const key = Math.round(cx) + ':' + Math.round(cy) + ':' + Math.round(r) + ':' + hue.toFixed(0) + ':' + core.toFixed(3);
  if (swarmAtmo.key === key && swarmAtmo.g) return swarmAtmo.g;
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  g.addColorStop(0, `hsla(${hue},95%,60%,${core.toFixed(3)})`);
  g.addColorStop(0.55, `hsla(${hue},90%,50%,${(core * 0.35).toFixed(3)})`);
  g.addColorStop(1, `hsla(${hue},85%,45%,0)`);
  swarmAtmo.key = key;
  swarmAtmo.g = g;
  return g;
}

function swarmGlow(ctx, hue, sat, light) {
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  g.addColorStop(0, `hsla(${hue},${sat}%,${light}%,0.5)`);
  g.addColorStop(0.35, `hsla(${hue},${sat}%,${light}%,0.14)`);
  g.addColorStop(1, `hsla(${hue},${sat}%,${light}%,0)`);
  return g;
}

function swarmColours(ctx, hue) {
  if (swarmRamp.hue === hue) return swarmRamp;
  swarmRamp.hue = hue;
  swarmRamp.tiers = SWARM_TIERS.map(
    (tr) => `hsla(${hue},${tr.sat}%,${tr.light}%,${tr.alpha})`,
  );
  swarmRamp.tierGlow = SWARM_TIERS.map((tr) =>
    swarmGlow(ctx, hue, tr.sat, tr.light),
  );
  swarmRamp.steps = [];
  swarmRamp.stepGlow = [];
  for (let k = 0; k < SWARM_K; k++) {
    const f = (k + 1) / SWARM_K;
    const sat = Math.round(100 - f * 14);
    const light = Math.round(44 + f * 52);
    swarmRamp.steps.push(`hsla(${hue},${sat}%,${light}%,${(0.6 + f * 0.4).toFixed(3)})`);
    swarmRamp.stepGlow.push(swarmGlow(ctx, hue, sat, light));
  }
  return swarmRamp;
}

/* Rodrigues: rotate a unit vector about a unit axis. The per-point wobble is a
   rotation rather than an offset, so a point never leaves its shell. */
function swarmRotate(out, v, axis, a) {
  const c = Math.cos(a);
  const s = Math.sin(a);
  const d = axis.x * v.x + axis.y * v.y + axis.z * v.z;
  out.x = v.x * c + (axis.y * v.z - axis.z * v.y) * s + axis.x * d * (1 - c);
  out.y = v.y * c + (axis.z * v.x - axis.x * v.z) * s + axis.y * d * (1 - c);
  out.z = v.z * c + (axis.x * v.y - axis.y * v.x) * s + axis.z * d * (1 - c);
}

const swarmTmp = { x: 0, y: 0, z: 0 };

function drawSwarmOrb(ctx, W, H, t, env) {
  const hue = Math.round(env.hue ?? 200);
  const state = env.state || 'idle';
  const m = swarmMotion;
  const lv = m.lv;

  if (state !== m.state) {
    if (m.state === 'thinking' && state === 'speaking') m.burstAt = t;
    m.state = state;
  }

  /* The syllable envelope is the real playback level: app.js already measures
     RMS against its recent peak, so loud reads as 1 whatever the voice. */
  const syl = Math.min(1, Math.max(0, (env.amp || 0) / 2.2));

  let drift;
  let spin;
  let envSpeak;
  let burst;

  if (env.frozen) {
    /* A frozen frame must be a function of t alone: one state, held, no event. */
    lv.listening = state === 'listening' ? 1 : 0;
    lv.thinking = state === 'thinking' ? 1 : 0;
    lv.speaking = state === 'speaking' ? 1 : 0;
    envSpeak = syl * lv.speaking;
    burst = 0;
    drift = t * (1 + lv.listening * 2.5 + lv.thinking * 3 + envSpeak * 2);
    spin = t * (SWARM_IDLE_SPIN + lv.thinking * 0.7);
  } else {
    const dt = m.last === null ? 0 : Math.min(0.05, Math.max(0, t - m.last));
    m.last = t;
    lv.listening = swarmEase(lv.listening, state === 'listening' ? 1 : 0, 3, 2.5, dt);
    lv.thinking = swarmEase(lv.thinking, state === 'thinking' ? 1 : 0, 3, 2.5, dt);
    lv.speaking = swarmEase(lv.speaking, state === 'speaking' ? 1 : 0, 3, 2.5, dt);
    m.envSpeak = swarmEase(m.envSpeak, syl * lv.speaking, 18, 6, dt);
    envSpeak = m.envSpeak;
    const bx = (t - m.burstAt) / SWARM_BURST_S;
    burst = bx >= 0 && bx < 1 ? Math.pow(Math.sin(Math.PI * Math.pow(bx, 0.6)), 2) : 0;
    m.drift +=
      dt * (1 + lv.listening * 2.5 + lv.thinking * 3 + envSpeak * 2 + burst * 6);
    m.spin += dt * (SWARM_IDLE_SPIN + lv.thinking * 0.7 + burst * 2.4);
    drift = m.drift;
    spin = m.spin;
  }

  const T = lv.thinking;
  /* An incoming voice arrives smoother than our own. */
  const envListen =
    (0.55 + 0.25 * Math.sin(t * 2.1) + 0.2 * Math.sin(t * 5.3 + 1)) * lv.listening;
  const spread = burst * 1.6 + Math.max(0, envSpeak - 0.55) * 1.4;

  /* A caller with a wide canvas, or one that is taller below the cloud than
     above it, says where the cloud is. Without that it fills a square one. */
  const cx = env.centre ? env.centre.x : W / 2;
  const cy = env.centre ? env.centre.y : H / 2;
  const Rpx = env.radius ?? (Math.min(W, H) / 2) * 0.9;
  const reveal = Math.max(0, Math.min(1, env.boot ?? 1));
  /* A burst throws points to nearly twice the shell radius, which runs off a
     square canvas and reads as the cloud being cut to a box. The camera pulls
     back instead, by exactly as much as the cloud has grown. */
  const pull = 1 + spread * 0.45;
  const unit = (Rpx * 0.78) / pull;
  const colours = swarmColours(ctx, hue);
  /* The lens in the points' own units, at the depth of the cloud's centre, so
     that it projects to exactly the pixel the caller drew it on. */
  const fromBase = env.origin === 'base';
  const lensX = ((env.base ? env.base.x : cx) - cx) / unit;
  const lensY = (cy - (env.base ? env.base.y : cy + Rpx * SWARM_BASE_DROP)) / unit;

  ctx.clearRect(0, 0, W, H);
  if (reveal <= 0.01) return;

  /* The whole cloud rolls while thinking, as the design's orb does. */
  const roll = Math.sin(t * 0.8) * 0.12 * T;
  const cs = Math.cos(spin + m.yaw);
  const ss = Math.sin(spin + m.yaw);
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  /* The tilt is where the cloud is being looked at from, so a drag up or down
     belongs here rather than in a rotation of its own. */
  const tilt = SWARM_TILT + m.pitch;
  const ct = Math.cos(tilt);
  const st = Math.sin(tilt);

  ctx.save();
  /* Additive, so the draw order does not matter and no depth sort is needed —
     overlapping points simply add up, which is what makes the near face glow. */
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = reveal;

  /* Atmosphere behind the swarm, so the shell sits in light rather than on black.
     The gradient is rebuilt only when its inputs change: a new one every frame
     is a steady allocation on a tablet that is already fill-rate bound. */
  const core = 0.05 + (env.energy ?? 0.4) * 0.06 + envSpeak * 0.05;
  const g = swarmAtmosphere(ctx, cx, cy, Rpx * 1.1, hue, core);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, Rpx * 1.1, 0, 7);
  ctx.fill();

  for (let i = 0; i < SWARM_N; i++) {
    const p = SWARM_POINTS[i];
    const dir = p.dir;

    /* Three waves over the shell, one per state, each with its own geometry:
       speech runs in bands up the body, listening ripples out of the equator,
       thought flickers in sparse patches that drift. */
    const wS =
      envSpeak * (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(dir.y * 7 - t * 9 + p.ph * 0.6)));
    const wL =
      envListen *
      (0.25 + 0.75 * Math.pow(0.5 + 0.5 * Math.sin(Math.abs(dir.y) * 9 + t * 4.5), 2));
    const wT =
      T *
      Math.pow(0.5 + 0.5 * Math.sin(p.theta * 3 + dir.y * 5 - t * 3.2), 4) *
      (0.6 + 0.4 * Math.sin(t * 7 + p.ph));

    /* On boot a point flies in from its own place on the ring, the near face
       first. Eased, so it crosses the distance and then settles rather than
       stopping dead on arrival. From the lens the cascade runs the other way,
       lowest first, so the cloud is drawn from the bottom up. */
    let travelled = 1;
    if (reveal < 1) {
      let k;
      if (fromBase) {
        const leaves = ((SWARM_N - 1 - i) / SWARM_N) * (1 - SWARM_BASE_FLIGHT);
        k = (reveal - leaves) / SWARM_BASE_FLIGHT;
      } else {
        const order = 1 - (i / SWARM_N) * SWARM_BOOT_STAGGER;
        k = (reveal - (1 - order)) / order;
      }
      k = Math.max(0, Math.min(1, k));
      if (k <= 0) continue;
      /* Up from the lens a point keeps its speed for longer, as light would,
         which also leaves enough of them low in the beam for it to be seen. */
      travelled = 1 - Math.pow(1 - k, fromBase ? 1.5 : 2.2);
    }
    /* A point on its way does not breathe or wobble: while it travels the
       flight is the only movement, and the shell starts living as it lands. */
    swarmRotate(
      swarmTmp,
      dir,
      p.axis,
      Math.sin(drift * p.sp * 0.4 + p.ph) * (0.12 + T * 0.1) * travelled,
    );
    const r =
      (p.shell + Math.sin(drift * p.sp + p.ph) * p.amp * travelled) *
      (1 + wS * 0.14 - wL * 0.08 - T * 0.04 + wT * 0.05);

    const out = spread * 0.05;
    let x = (swarmTmp.x * r + p.sc.x * out) / SWARM_R;
    let y = (swarmTmp.y * r + p.sc.y * out) / SWARM_R;
    let z = (swarmTmp.z * r + p.sc.z * out) / SWARM_R;

    /* Spin about y, then the thinking roll about z, then the fixed tilt. */
    const rx = x * cs + z * ss;
    z = z * cs - x * ss;
    x = rx * cr - y * sr;
    y = rx * sr + y * cr;
    const ry = y * ct - z * st;
    z = y * st + z * ct;
    y = ry;

    /* How far from the centre a point from the lens will land, in cloud radii.
       The fade below wants it, and after the flight it can no longer be had. */
    let dest = 0;

    /* The flight is laid out as the camera sees it, after the turn rather than
       before it: the ring is then a ring on the screen and the lens stays where
       it was drawn, however far a hand has turned the cloud. */
    if (travelled < 1) {
      const back = 1 - travelled;
      if (fromBase) {
        dest = (Math.hypot(x, y) * unit * SWARM_CAMERA) / (SWARM_CAMERA - z) / Rpx;
        /* Straight from the lens to its place. Every point's line starts at
           the one spot, so together they are the projector's cone. */
        x += (lensX + p.bl.x - x) * back;
        y += (lensY + p.bl.y - y) * back;
        z -= z * back;
      } else {
        /* `pull` gives the ring back what the camera's pull-back took, so it
           stays outside the haze whatever the cloud is doing. */
        x += (p.bs.x * pull - x) * back;
        y += (p.bs.y * pull - y) * back;
        z += (p.bs.z - z) * back;
        /* Carried round the centre by as much as is left of the journey: the
           path curves in and has straightened out by the time it lands. */
        const a = p.bs.swirl * back;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const qx = x * ca - y * sa;
        y = x * sa + y * ca;
        x = qx;
      }
    }

    const persp = SWARM_CAMERA / (SWARM_CAMERA - z);
    const sx = cx + x * unit * persp;
    const sy = cy - y * unit * persp;

    let w = Math.max(wS, envSpeak > T ? spread * 0.5 : 0);
    if (wL > w) w = wL;
    const wTb = Math.max(wT, burst * 0.7);
    if (wTb > w) w = wTb;
    const k = Math.floor(w * SWARM_K * 1.1) - 1;
    const active = k >= 0;

    /* Depth reads as brightness, which additive compositing gives for free. An
       active point keeps most of its light, so a wave shows through the body. */
    const dz = Math.max(0, Math.min(1, (z + 1) / 2));
    /* Sized before it is lit, because the haze has to know how far a point's
       light reaches. A point fresh out of the lens is a speck of light, and
       grows into a point of the cloud on its way up. `beam` is how much of
       that way is still ahead of it. */
    const beam = fromBase && travelled < 1 ? 1 - travelled : 0;
    const grow = 1 - beam * 0.55;
    const rad = Math.max(
      0.4,
      (SWARM_TIERS[p.tier].size / SWARM_R) * unit * persp * (1 + w * 0.5) * grow,
    );
    const haloed = p.tier === 2 || w > 0.55;

    /* Whatever the camera does, a settled point near the edge of the frame fades
       out rather than meeting the canvas border, so the cloud never has a
       corner. An arriving one must not have one either, and it comes from
       further out, so it is lit by where it is: unseen until all of it, halo
       included, is inside the haze. The cloud in flight is then round, and
       nothing is left for the canvas to clip. The light hands over to the
       settled fade as the point lands, or the last step of the flight would be
       a jump in brightness.
       From the lens a point is lit by how far it has risen instead, and by the
       fade of the place it is rising to: its line runs from the lens to that
       place, so a place inside the frame keeps the whole flight inside it. */
    const edge = Math.hypot(sx - cx, sy - cy) / Rpx;
    let fade = 1;
    if (travelled >= 1) {
      if (edge > 1.06) continue;
      if (edge > 0.88) fade = 1 - (edge - 0.88) / 0.18;
    } else if (fromBase) {
      if (dest > 1.06) continue;
      const u = Math.min(1, travelled / SWARM_BASE_FADE);
      fade = u * u * (3 - 2 * u);
      if (dest > 0.88) fade *= 1 - (dest - 0.88) / 0.18;
    } else {
      const reach = (haloed ? rad * 3.4 : rad) / Rpx;
      const u = Math.max(
        0,
        Math.min(1, (SWARM_HAZE_OUT - reach - edge) / (SWARM_HAZE_OUT - SWARM_HAZE_IN)),
      );
      const lit = u * u * (3 - 2 * u);
      const rest = edge > 0.88 ? Math.max(0, 1 - (edge - 0.88) / 0.18) : 1;
      fade = lit + (rest - lit) * Math.pow(travelled, 6);
      if (fade <= 0) continue;
    }
    const alpha = fade * (active ? 0.6 + 0.4 * dz : 0.3 + 0.7 * dz);
    const step = active ? Math.min(SWARM_K - 1, k) : -1;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = active ? colours.steps[step] : colours.tiers[p.tier];

    ctx.beginPath();
    ctx.arc(sx, sy, rad, 0, 7);
    ctx.fill();

    /* One soft halo on the brightest points and on anything riding a wave:
       cheaper than a blur, and it is what makes the shell glow rather than
       speckle. */
    if (haloed) {
      const k2 = rad * 3.4;
      ctx.globalAlpha = alpha * (0.3 + w * 0.3);
      ctx.fillStyle = active ? colours.stepGlow[step] : colours.tierGlow[p.tier];
      ctx.save();
      ctx.translate(sx, sy);
      ctx.scale(k2, k2);
      ctx.beginPath();
      ctx.arc(0, 0, 1, 0, 7);
      ctx.fill();
      ctx.restore();
    }

    /* What a projector sends up is light, not points, and most of the cloud is
       the dark tier: in their own colours the beam would not show. So a point
       in it carries light as well, from the top of the ramp at the lens down
       to the bottom as it rises. Laid over the point rather than swapped in
       for it, because then it can dim out, and the point reaches its place as
       exactly the resting point it is going to be, with no step on the way. */
    if (beam > 0) {
      const kb = Math.max(0, Math.min(SWARM_K - 1, Math.floor(beam * SWARM_K * 1.1) - 1));
      const light = fade * Math.min(1, beam * 4);
      ctx.globalAlpha = light;
      ctx.fillStyle = colours.steps[kb];
      ctx.beginPath();
      ctx.arc(sx, sy, rad, 0, 7);
      ctx.fill();
      const k2 = rad * 3.4;
      ctx.globalAlpha = light * beam * 0.6;
      ctx.fillStyle = colours.stepGlow[kb];
      ctx.save();
      ctx.translate(sx, sy);
      ctx.scale(k2, k2);
      ctx.beginPath();
      ctx.arc(0, 0, 1, 0, 7);
      ctx.fill();
      ctx.restore();
    }
  }

  ctx.restore();
}

/* A hand on the cloud turns it. Yaw accumulates without limit -- all the way
   round is the point -- while the tilt stops short of the poles, where a shell
   of points seen end-on stops reading as a sphere at all. */
window.JarvisSwarm = {
  drag: function (dx, dy) {
    const m = swarmMotion;
    m.yaw += dx * 0.007;
    m.pitch = Math.max(-1.35, Math.min(1.35, m.pitch + dy * 0.007));
  },
};
