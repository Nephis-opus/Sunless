/* Based on ascii-animals (MIT License, Copyright (c) 2026 drewdi). Expanded color varieties for Singularity. */
import { SHARED_TUNING, type Animal, type Creature, type Flock } from "./flock";
import { INK_DARK, INK_GLASS, INK_SHIMMER, ink, type RGB } from "./ink";
import { angleDiff, clamp, hash3, lerp, rand, smoothstep, TAU } from "./math";
import type { Pen } from "./renderer";

const NODES = 14;

export interface Koi extends Creature {
  nodes: Float32Array;
  phase: number;
  variety: number;
}

const DEFAULTS = {
  ...SHARED_TUNING,
  fog: 0.56,
  density: 2.35,
  speed: 1.45,
  spread: 0.08,
  sway: 0.05,
  farthest: 0.34,
  farBias: 1.15,
  grip: 2.4,
  separation: 620,
  trail: 3.2,
  trailFade: 0.45,
  shimmer: 0.38,
  sparkle: 0.09,
  grid: 0.35,
  meander: 0.44,
  foodRange: 220,
  tailBeat: 1,
};

const WHITE: RGB = [244, 240, 232];
const RED: RGB = [226, 68, 42];
const SCARLET: RGB = [238, 86, 48];
const BLACK: RGB = [34, 34, 42];
const GOLD: RGB = [242, 188, 62];
const YELLOW: RGB = [248, 214, 78];
const ORANGE: RGB = [240, 128, 44];
const SLATE_BLUE: RGB = [98, 138, 186];
const SILVER: RGB = [212, 222, 234];
const COPPER: RGB = [198, 108, 56];
const FIN: RGB = [236, 226, 214];
const GOLD_FIN: RGB = [242, 210, 146];
const BLUE_FIN: RGB = [188, 210, 232];

/** Rich set of traditional koi patterns & color morphs. */
const VARIETIES = [
  "kohaku",     // white + red blotches
  "sanke",      // white + red blotches + black sumi flecks
  "showa",      // black base + red & white bands
  "ogon",       // metallic yellow-gold
  "chagoi",     // warm tangerine-amber
  "asagi",      // indigo-blue dorsal reticulation + scarlet belly/fins
  "hariwake",   // white + bright golden-yellow patches
  "tancho",     // pure white + crimson head crown crest
  "kujaku",     // silver-white metallic + deep scarlet & slate dorsal scales
  "platinum",   // shimmering silver-pearl white
] as const;

function halfWidth(s: number) {
  if (s < 0.12) return 0.1 * Math.pow(Math.sin(((s / 0.12) * Math.PI) / 2), 0.6);
  if (s < 0.35) return 0.1 + 0.016 * Math.sin(((s - 0.12) / 0.23) * (Math.PI / 2));
  if (s < 0.82) return 0.116 - 0.088 * smoothstep(0.35, 0.82, s);
  return 0.028 + ((s - 0.82) / 0.18) * 0.1;
}

function blotch(s: number, a: number, seed: number) {
  return (
    Math.sin(s * 11 + seed) * Math.cos(a * 22 + seed * 1.3) +
    0.6 * Math.sin(s * 23 + a * 15 + seed * 2.1) +
    0.35 * Math.sin(s * 5 - seed * 0.7)
  );
}

interface Pellet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  born: number;
}

const PELLET_LIFE = 14;
const FOOD: RGB = [232, 178, 104];
const EYE: RGB = [14, 12, 16];
const GLINT: RGB = [255, 252, 246];
const pantries = new WeakMap<Flock<Koi>, Pellet[]>();
const pantry = (flock: Flock<Koi>) => {
  let food = pantries.get(flock);
  if (!food) pantries.set(flock, (food = []));
  return food;
};

let pull = 0;

function nearestFood(f: Koi, flock: Flock<Koi>, range: number) {
  let best: Pellet | null = null;
  let bestD = range;
  for (const p of pantry(flock)) {
    const d = Math.hypot(p.x - f.x, p.y - f.y);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  pull = best ? 1 - bestD / range : 0;
  return best;
}

export const koi: Animal<Koi> = {
  key: "koi",
  label: "Koi",
  swatch: [244, 196, 44],
  defaults: DEFAULTS,
  area: 68000,
  scale: 1.1,
  speed: 48,
  trail: { light: [90, 140, 190], dark: [96, 152, 206] },

  create: (c) => ({
    ...c,
    nodes: new Float32Array(NODES * 2),
    phase: rand(0, TAU),
    variety: (c.id - 1 + Math.floor(hash3(c.id, 13, 5) * 3)) % VARIETIES.length,
  }),

  enter(f) {
    const seg = f.span / (NODES - 1);
    for (let k = 0; k < NODES; k++) {
      f.nodes[k * 2] = f.x - Math.cos(f.heading) * seg * k;
      f.nodes[k * 2 + 1] = f.y - Math.sin(f.heading) * seg * k;
    }
  },

  prepare(flock, dt) {
    const food = pantry(flock);
    for (const p of food) {
      p.vx *= Math.exp(-dt * 0.8);
      p.vy *= Math.exp(-dt * 0.8);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    const t = flock.time;
    for (let i = food.length - 1; i >= 0; i--) if (t - food[i].born > PELLET_LIFE) food.splice(i, 1);
  },

  tap(x, y, flock) {
    const food = pantry(flock);
    const n = 7 + Math.floor(Math.random() * 5);
    for (let i = 0; i < n; i++) {
      const a = rand(0, TAU);
      const r = 70 * Math.sqrt(Math.random());
      const p = { x: x + Math.cos(a) * r, y: y + Math.sin(a) * r, vx: Math.cos(a) * rand(4, 14), vy: Math.sin(a) * rand(4, 14), born: flock.time };
      food.push(p);
      flock.events.push({ x: p.x, y: p.y, radius: 1, amount: 0.5 });
    }
    if (food.length > 60) food.splice(0, food.length - 60);
  },

  update(f, flock, dt) {
    const k = flock.tuning as typeof DEFAULTS;
    const t = flock.time;
    const meal = nearestFood(f, flock, k.foodRange);
    const hunger = meal ? 0.25 + 0.75 * pull : 0;
    let want = meal ? Math.atan2(meal.y - f.y, meal.x - f.x) : flock.heading + f.bias * k.spread + k.meander * 0.6 * Math.sin(t * 0.35 + f.id * 1.7);
    const acc = flock.begin();
    flock.separate(f, k.separation, 0.5);
    if (acc.x || acc.y) {
      const cruise = flock.cruise(f);
      want = Math.atan2(Math.sin(want) * cruise + acc.y * 0.3, Math.cos(want) * cruise + acc.x * 0.3);
    }
    const turn = lerp(0.9 * k.grip, 2.6, hunger) * dt;
    f.heading += clamp(angleDiff(f.heading, want), -turn, turn);
    const speed = flock.cruise(f) * lerp(0.85 + 0.25 * Math.sin(t * 0.5 + f.id), 1.8, hunger);
    f.vx = Math.cos(f.heading) * speed;
    f.vy = Math.sin(f.heading) * speed;
    f.x += f.vx * dt;
    f.y += f.vy * dt;
    f.phase += dt * (2 + speed / 25) * k.tailBeat;

    const n = f.nodes;
    const seg = f.span / (NODES - 1);
    n[0] = f.x;
    n[1] = f.y;
    let prev = f.heading + Math.PI;
    for (let i = 1; i < NODES; i++) {
      let a = Math.atan2(n[i * 2 + 1] - n[i * 2 - 1], n[i * 2] - n[i * 2 - 2]);
      a = prev + clamp(angleDiff(prev, a), -0.22, 0.22);
      n[i * 2] = n[i * 2 - 2] + Math.cos(a) * seg;
      n[i * 2 + 1] = n[i * 2 - 1] + Math.sin(a) * seg;
      prev = a;
    }
    if (meal && Math.hypot(meal.x - f.x, meal.y - f.y) < f.span * 0.1 + 6) {
      const food = pantry(flock);
      food.splice(food.indexOf(meal), 1);
      flock.events.push({ x: meal.x, y: meal.y, radius: 1, amount: 0.7 });
    }
    if (flock.passed(f, f.span * 1.3)) flock.reenter(f);
  },

  drawAll(flock, pen) {
    drawFood(flock, pen);
    for (const f of flock.creatures) drawKoi(f, pen, flock);
  },
};

function drawFood(flock: Flock<Koi>, pen: Pen) {
  const t = flock.time;
  for (const p of pantry(flock)) {
    const age = (t - p.born) / PELLET_LIFE;
    pen.dot(p.x, p.y, age < 0.7 ? "o" : ".", FOOD, 1, Math.min(0.9, Math.max(0, age - 0.5) * 1.6));
  }
}

function drawKoi(f: Koi, pen: Pen, flock: Flock<Koi>) {
  const k = flock.tuning as typeof DEFAULTS;
  const L = f.span;
  const n = f.nodes;
  const out = pen.ink;
  const variety = VARIETIES[f.variety % VARIETIES.length];
  const seed = f.id * 1.37;
  const white: RGB = pen.theme === "light" ? [212, 206, 196] : WHITE;
  const silver: RGB = pen.theme === "light" ? [178, 188, 200] : SILVER;
  const fin: RGB = pen.theme === "light"
    ? [194, 184, 170]
    : variety === "ogon" || variety === "hariwake"
      ? GOLD_FIN
      : variety === "asagi"
        ? BLUE_FIN
        : FIN;

  const spine = new Float32Array(NODES * 2);
  const arc = new Float32Array(NODES);
  for (let i = 0; i < NODES; i++) {
    const s = i / (NODES - 1);
    const a = Math.max(0, i - 1);
    const b = Math.min(NODES - 1, i + 1);
    let tx = n[a * 2] - n[b * 2];
    let ty = n[a * 2 + 1] - n[b * 2 + 1];
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl;
    ty /= tl;
    const off = L * 0.06 * Math.pow(s, 1.6) * Math.sin(f.phase - s * 4.5) * Math.min(1.5, k.tailBeat);
    spine[i * 2] = n[i * 2] - ty * off;
    spine[i * 2 + 1] = n[i * 2 + 1] + tx * off;
    if (i > 0) arc[i] = arc[i - 1] + Math.hypot(spine[i * 2] - spine[i * 2 - 2], spine[i * 2 + 1] - spine[i * 2 - 1]);
  }
  const total = arc[NODES - 1] || 1;
  const mid = (NODES / 2) | 0;
  const pose = { x: spine[mid * 2], y: spine[mid * 2 + 1], heading: f.heading, span: L, depth: f.depth, id: f.id };
  const finBeat = 0.8 + 0.2 * Math.sin(f.phase * 0.7);

  pen.shape(pose, 0.72, (_u, _v, px, py) => {
    let best = Infinity;
    let s = 0;
    let a = 0;
    let past = 0;
    for (let i = 0; i < NODES - 1; i++) {
      const ax = spine[i * 2];
      const ay = spine[i * 2 + 1];
      const sx = spine[i * 2 + 2] - ax;
      const sy = spine[i * 2 + 3] - ay;
      const len2 = sx * sx + sy * sy || 1;
      const raw = ((px - ax) * sx + (py - ay) * sy) / len2;
      const q = clamp(raw, 0, 1);
      const sl = Math.sqrt(len2);
      if (i === NODES - 2 && raw > 1) {
        const across = Math.abs(sx * (py - ay) - sy * (px - ax)) / sl;
        if (across * across < best) {
          best = across * across;
          s = 1;
          past = ((raw - 1) * sl) / L;
          a = (across / L) * (sx * (py - ay) - sy * (px - ax) >= 0 ? 1 : -1);
        }
        continue;
      }
      const d2 = (px - ax - sx * q) ** 2 + (py - ay - sy * q) ** 2;
      if (d2 < best) {
        best = d2;
        s = (arc[i] + q * sl) / total;
        a = (Math.sqrt(d2) / L) * (sx * (py - ay) - sy * (px - ax) >= 0 ? 1 : -1);
        past = 0;
      }
    }
    const aa = Math.abs(a);
    const w = halfWidth(s);
    out.au = s;
    out.av = a;

    if (past > 0) return false;

    const pect = s > 0.17 && s < 0.34 && aa < w + 0.1 * finBeat * Math.sin(((s - 0.17) / 0.17) * Math.PI);
    const pelvic = s > 0.48 && s < 0.6 && aa < w + 0.05 * Math.sin(((s - 0.48) / 0.12) * Math.PI);
    if (aa > w) return (pect || pelvic) && ink(out, ...fin, INK_GLASS, "-=");
    if (s > 0.82) {
      if (s > 0.93 && aa < ((s - 0.93) / 0.07) * 0.06) return false;
      return ink(out, ...fin, INK_GLASS, s > 0.9 ? "/\\" : "=");
    }

    const patch = blotch(s, a, seed) > 0.25;
    const across = aa / w;
    switch (variety) {
      case "kohaku":
        return patch && s < 0.8 ? ink(out, ...RED) : ink(out, ...white);
      case "sanke":
        if (hash3(Math.round(s * 30), Math.round(a * 60), f.id) > 0.9 && s > 0.15) return ink(out, ...BLACK, INK_DARK);
        return patch && s < 0.8 ? ink(out, ...RED) : ink(out, ...white);
      case "showa":
        if (blotch(s, a, seed + 4) > 0.55) return ink(out, ...white);
        return patch ? ink(out, ...RED) : ink(out, ...BLACK, INK_DARK, "%#");
      case "ogon":
        return ink(out, ...GOLD, INK_SHIMMER);
      case "asagi":
        if (across > 0.65 || s < 0.12) return ink(out, ...SCARLET);
        return ink(out, ...SLATE_BLUE, INK_SHIMMER);
      case "hariwake":
        return patch && s < 0.82 ? ink(out, ...YELLOW, INK_SHIMMER) : ink(out, ...white);
      case "tancho":
        if (s > 0.05 && s < 0.2 && across < 0.62) return ink(out, ...RED);
        return ink(out, ...white);
      case "kujaku":
        if (hash3(Math.round(s * 28), Math.round(a * 54), f.id + 11) > 0.84 && s > 0.2) return ink(out, ...COPPER, INK_DARK);
        return patch && s < 0.82 ? ink(out, ...SCARLET, INK_SHIMMER) : ink(out, ...silver, INK_SHIMMER);
      case "platinum":
        return ink(out, ...silver, INK_SHIMMER);
      default:
        return ink(out, ORANGE[0] * (1 - 0.15 * across), ORANGE[1] * (1 - 0.15 * across), ORANGE[2], INK_SHIMMER);
    }
  });

  const across = halfWidth(0.09) * 0.55 * L;
  if (2 * across >= pen.cw) {
    const along = 0.09 * total;
    let i = 0;
    while (i < NODES - 2 && arc[i + 1] < along) i++;
    const sl = arc[i + 1] - arc[i] || 1;
    const q = (along - arc[i]) / sl;
    const dx = (spine[i * 2 + 2] - spine[i * 2]) / sl;
    const dy = (spine[i * 2 + 3] - spine[i * 2 + 1]) / sl;
    const hx = spine[i * 2] + dx * q * sl;
    const hy = spine[i * 2 + 1] + dy * q * sl;
    for (const side of [-1, 1]) pen.spot(hx - dy * across * side, hy + dx * across * side, "●", GLINT, EYE, f.depth);
  }

  pen.shed(spine[(NODES - 2) * 2], spine[(NODES - 2) * 2 + 1], 0.02 * f.depth);
}
