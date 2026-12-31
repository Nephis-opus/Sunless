/* Based on ascii-animals (MIT License, Copyright (c) 2026 drewdi). Expanded color varieties for Singularity. */
import { SHARED_TUNING, type Animal, type Creature, type Flock } from "./flock";
import { INK_DARK, INK_GLASS, INK_SHIMMER, ink, type RGB } from "./ink";
import { getPondStats, recordPelletEaten, type PondStats } from "./living";
import { angleDiff, clamp, hash3, lerp, rand, smoothstep, TAU } from "./math";
import type { Pen } from "./renderer";

const NODES = 14;

export type KoiPersonality = "greedy" | "lazy" | "shy" | "bold";

export interface Koi extends Creature {
  nodes: Float32Array;
  phase: number;
  variety: number;
  personality: KoiPersonality;
  fleeAngle: number | null;
  startlePower: number;
}

const PERSONALITIES: readonly KoiPersonality[] = ["greedy", "lazy", "shy", "bold"];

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
  living: false,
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

function halfWidth(s: number, fat = 1) {
  let w: number;
  if (s < 0.12) w = 0.1 * Math.pow(Math.sin(((s / 0.12) * Math.PI) / 2), 0.6);
  else if (s < 0.35) w = 0.1 + 0.016 * Math.sin(((s - 0.12) / 0.23) * (Math.PI / 2));
  else if (s < 0.82) w = 0.116 - 0.088 * smoothstep(0.35, 0.82, s);
  else w = 0.028 + ((s - 0.82) / 0.18) * 0.1;
  if (fat > 1.01 && s > 0.06 && s < 0.78) {
    const u = (s - 0.06) / 0.72;
    const belly = Math.pow(Math.sin(u * Math.PI), 0.75);
    w *= 1 + (fat - 1) * belly;
  }
  return w;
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

interface LilyPad {
  rx: number; // normalized 0..1 position
  ry: number;
  r: number;  // radius px
  phase: number;
  notch: number;
}

interface RainDrop {
  x: number;
  y: number;
  age: number;
  life: number;
  maxR: number;
}

interface Petal {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  glyph: string;
  phase: number;
}

interface DeadKoi {
  x: number;
  y: number;
  vx: number;
  vy: number;
  heading: number;
  span: number;
  depth: number;
  id: number;
  variety: number;
  fat: number;
  age: number;
  life: number;
  phase: number;
}

const DEAD_LIFE = 9;
const BELLY: RGB = [234, 228, 214];
const BELLY_LIGHT: RGB = [196, 190, 178];

interface LivingRuntime {
  stats: PondStats;
  statsAt: number;
  cursorX: number;
  cursorY: number;
  cursorInside: boolean;
  cursorIdle: number;
  pads: LilyPad[];
  drops: RainDrop[];
  petals: Petal[];
  dead: DeadKoi[];
  weatherTimer: number;
  weatherOverride: "calm" | "rain" | "petals" | null;
}

const livingMap = new WeakMap<Flock<Koi>, LivingRuntime>();

function getLiving(flock: Flock<Koi>): LivingRuntime {
  let rt = livingMap.get(flock);
  if (!rt) {
    rt = {
      stats: getPondStats(),
      statsAt: flock.time,
      cursorX: 0,
      cursorY: 0,
      cursorInside: false,
      cursorIdle: 0,
      pads: [
        { rx: 0.12, ry: 0.22, r: 52, phase: rand(0, TAU), notch: 0.65 },
        { rx: 0.86, ry: 0.21, r: 62, phase: rand(0, TAU), notch: 2.4 },
        { rx: 0.15, ry: 0.80, r: 46, phase: rand(0, TAU), notch: 4.15 },
        { rx: 0.84, ry: 0.79, r: 56, phase: rand(0, TAU), notch: 5.3 },
      ],
      drops: [],
      petals: [],
      dead: [],
      weatherTimer: 0,
      weatherOverride: null,
    };
    livingMap.set(flock, rt);
  }
  return rt;
}

function toDeadKoi(f: Koi, fat: number): DeadKoi {
  return {
    x: f.x,
    y: f.y,
    vx: f.vx * 0.12,
    vy: f.vy * 0.12 - 4,
    heading: f.heading,
    span: f.span,
    depth: Math.max(0.75, f.depth),
    id: f.id,
    variety: f.variety,
    fat: Math.max(1.45, fat),
    age: 0,
    life: DEAD_LIFE,
    phase: rand(0, TAU),
  };
}

/** Rolls one (or all, when the pond empties) bloated koi belly-up to drift & fade out. */
export function triggerKoiDeath(flock: Flock<Koi>, allLost = false): void {
  if (!isLiving(flock)) return;
  const rt = getLiving(flock);
  const stats = getPondStats();
  rt.stats = stats;
  rt.statsAt = flock.time;
  const fat = Math.max(1.65, stats.fatMult);

  if (allLost || stats.allLost) {
    while (flock.creatures.length > 0) {
      const f = flock.creatures.pop()!;
      f.gone = true;
      rt.dead.push(toDeadKoi(f, fat));
      flock.events.push({ x: f.x, y: f.y, radius: 3, amount: 0.85 });
    }
    syncLivingStats(flock);
    return;
  }

  if (flock.creatures.length === 0) return;
  // Prefer greedy fish first.
  let idx = flock.creatures.findIndex((c) => c.personality === "greedy");
  if (idx < 0) idx = Math.floor(Math.random() * flock.creatures.length);
  const [victim] = flock.creatures.splice(idx, 1);
  victim.gone = true;
  rt.dead.push(toDeadKoi(victim, fat));
  flock.events.push({ x: victim.x, y: victim.y, radius: 4, amount: 1.0 });
  if (rt.dead.length > 16) rt.dead.splice(0, rt.dead.length - 16);
  syncLivingStats(flock);
}

export function setKoiWeatherOverride(flock: Flock<Koi>, weather: "calm" | "rain" | "petals" | null): void {
  const rt = getLiving(flock);
  rt.weatherOverride = weather;
}

function isLiving(flock: Flock<Koi>): boolean {
  return Boolean((flock.tuning as typeof DEFAULTS).living);
}

export function setKoiCursor(flock: Flock<Koi>, x: number, y: number, inside: boolean): void {
  if (!isLiving(flock)) return;
  const rt = getLiving(flock);
  if (inside) {
    const moved = Math.hypot(x - rt.cursorX, y - rt.cursorY);
    if (moved > 8) rt.cursorIdle = 0;
    rt.cursorX = x;
    rt.cursorY = y;
  }
  rt.cursorInside = inside;
}

function scatterKoiFrom(
  flock: Flock<Koi>,
  x: number,
  y: number,
  radius: number,
  power: number,
  minStartle: number,
  maxStartle: number,
): void {
  const overfeed = isLiving(flock) ? getLiving(flock).stats.overfeed : 0;
  const heaviness = lerp(1, 0.35, overfeed);
  const strengthScale = power / 140;
  for (const f of flock.creatures) {
    const dx = f.x - x;
    const dy = f.y - y;
    const d = Math.hypot(dx, dy);
    if (d > radius) continue;
    const strength = 1 - d / radius;
    const shyMult = f.personality === "shy" ? 1.5 : f.personality === "bold" ? 0.6 : 1;
    const scare = clamp(strength * strengthScale * shyMult * heaviness, 0, 1.35);
    if (scare < 0.08) continue;
    // Pick a smooth escape heading without snapping f.heading or f.vx/vy in place
    // (snapping heading whips the entire articulated spine in a single frame).
    const away =
      d < 6
        ? f.heading + (Math.random() < 0.5 ? -1 : 1) * Math.PI * 0.6
        : Math.atan2(dy, dx);
    f.fleeAngle = away;
    f.startlePower = Math.max(f.startlePower, scare);
    const dur = rand(minStartle, maxStartle) * lerp(0.55, 1.15, clamp(scare, 0, 1));
    f.startledUntil = Math.max(f.startledUntil, flock.time + dur);
  }
}

export function rippleKoiPond(flock: Flock<Koi>, x: number, y: number): void {
  flock.events.push({ x, y, radius: 5, amount: 1.15 });
  scatterKoiFrom(flock, x, y, 210, 140, 0.55, 1.05);
}

export function splashKoiPond(flock: Flock<Koi>, x: number, y: number): void {
  flock.events.push({ x, y, radius: 10, amount: 1.6 });
  scatterKoiFrom(flock, x, y, 260, 210, 0.75, 1.45);
}

export function tossFoodArc(flock: Flock<Koi>, x: number, y: number, amount = 14): void {
  if (isLiving(flock) && getLiving(flock).stats.allLost) {
    flock.events.push({ x, y, radius: 2, amount: 0.7 });
    return;
  }
  const food = pantry(flock);
  for (let i = 0; i < amount; i++) {
    const a = rand(0, TAU);
    const r = 95 * Math.sqrt(Math.random());
    const p: Pellet = {
      x: x + Math.cos(a) * r,
      y: y + Math.sin(a) * r,
      vx: Math.cos(a) * rand(8, 22),
      vy: Math.sin(a) * rand(8, 22),
      born: flock.time,
    };
    food.push(p);
    flock.events.push({ x: p.x, y: p.y, radius: 1, amount: 0.65 });
  }
  if (food.length > 72) food.splice(0, food.length - 72);
}

export function syncLivingStats(flock: Flock<Koi>): void {
  if (!isLiving(flock)) return;
  const rt = getLiving(flock);
  const stats = getPondStats();
  rt.stats = stats;
  rt.statsAt = flock.time;
  const k = flock.tuning as typeof DEFAULTS;
  k.density = DEFAULTS.density * stats.densityMult;
  k.size = DEFAULTS.size * stats.sizeMult;
  k.speed = DEFAULTS.speed * stats.speedMult;
}

const PAD_DEEP_DARK: RGB = [26, 98, 52];
const PAD_DEEP_LIGHT: RGB = [82, 148, 92];
const PAD_DARK: RGB = [46, 152, 76];
const PAD_LIGHT: RGB = [108, 174, 114];
const PAD_RIM_DARK: RGB = [108, 214, 124];
const PAD_RIM_LIGHT: RGB = [56, 118, 68];
const LOTUS_DARK: RGB = [248, 138, 182];
const LOTUS_LIGHT: RGB = [228, 86, 138];
const LOTUS_CORE: RGB = [252, 224, 118];
const RAIN_DARK: RGB = [148, 222, 255];
const RAIN_LIGHT: RGB = [64, 128, 196];
const RAIN_CORE_DARK: RGB = [235, 248, 255];
const PETAL_DARK: RGB = [255, 168, 206];
const PETAL_LIGHT: RGB = [224, 98, 146];

function fadeTowardGray(rgb: RGB, amount: number): RGB {
  if (amount <= 0.01) return rgb;
  const lum = rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114;
  return [
    rgb[0] + (lum - rgb[0]) * amount,
    rgb[1] + (lum - rgb[1]) * amount,
    rgb[2] + (lum - rgb[2]) * amount,
  ];
}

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
    personality: PERSONALITIES[Math.floor(hash3(c.id, 29, 7) * PERSONALITIES.length) % PERSONALITIES.length],
    fleeAngle: null,
    startlePower: 0,
  }),

  enter(f) {
    f.fleeAngle = null;
    f.startlePower = 0;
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

    const livingOn = isLiving(flock);
    const rt = livingMap.get(flock) ?? (livingOn ? getLiving(flock) : null);
    if (!rt) return;
    if (livingOn) {
      if (rt.cursorInside) rt.cursorIdle = Math.min(rt.cursorIdle + dt, 60);
      if (t - rt.statsAt > 0.6) syncLivingStats(flock);
    }

    const w = rt.weatherOverride ?? (livingOn ? rt.stats.effectiveWeather : "calm");
    rt.weatherTimer += dt;
    if (w === "rain" && rt.weatherTimer > 0.14 && rt.drops.length < 30) {
      rt.weatherTimer = 0;
      const dx = rand(0, flock.width);
      const dy = rand(0, flock.height);
      rt.drops.push({ x: dx, y: dy, age: 0, life: rand(1.15, 1.85), maxR: rand(26, 48) });
      if (Math.random() < 0.55) flock.events.push({ x: dx, y: dy, radius: 2, amount: 0.48 });
    } else if (w === "petals" && rt.weatherTimer > 0.3 && rt.petals.length < 28) {
      rt.weatherTimer = 0;
      rt.petals.push({
        x: rand(-20, flock.width * 0.9),
        y: rand(-10, flock.height * 0.75),
        vx: rand(10, 22),
        vy: rand(4, 11),
        age: 0,
        life: rand(9, 15),
        glyph: Math.random() < 0.35 ? "*" : Math.random() < 0.5 ? "·" : "✿",
        phase: rand(0, TAU),
      });
    }

    for (let i = rt.drops.length - 1; i >= 0; i--) {
      rt.drops[i].age += dt;
      if (rt.drops[i].age >= rt.drops[i].life) rt.drops.splice(i, 1);
    }
    for (let i = rt.petals.length - 1; i >= 0; i--) {
      const p = rt.petals[i];
      p.age += dt;
      p.x += (p.vx + Math.sin(t * 0.9 + p.phase) * 7) * dt;
      p.y += (p.vy + Math.cos(t * 0.7 + p.phase) * 3) * dt;
      if (p.age >= p.life || p.x > flock.width + 24 || p.y > flock.height + 24) rt.petals.splice(i, 1);
    }
    for (let i = rt.dead.length - 1; i >= 0; i--) {
      const d = rt.dead[i];
      d.age += dt;
      d.vx *= Math.exp(-dt * 0.55);
      d.vy *= Math.exp(-dt * 0.55);
      d.x += (d.vx + Math.sin(d.age * 0.9 + d.phase) * 5) * dt;
      d.y += (d.vy + Math.cos(d.age * 0.7 + d.phase) * 2.5 - 3) * dt;
      d.heading += Math.sin(d.age * 1.15 + d.phase) * 0.16 * dt;
      if (d.age >= d.life) rt.dead.splice(i, 1);
    }
  },

  tap(x, y, flock) {
    if (isLiving(flock) && getLiving(flock).stats.allLost) {
      flock.events.push({ x, y, radius: 2, amount: 0.75 });
      return;
    }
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
    const livingOn = isLiving(flock);
    const rt = livingOn ? getLiving(flock) : null;
    const foodReach = livingOn && f.personality === "greedy" ? k.foodRange * 1.45 : k.foodRange;
    const meal = nearestFood(f, flock, foodReach);
    const hunger = meal ? 0.25 + 0.75 * pull : 0;
    const startled = livingOn && t < f.startledUntil;
    if (!startled) {
      f.fleeAngle = null;
      f.startlePower = Math.max(0, f.startlePower - dt * 2.5);
    }

    let want = startled && f.fleeAngle !== null
      ? f.fleeAngle
      : meal
        ? Math.atan2(meal.y - f.y, meal.x - f.x)
        : flock.heading + f.bias * k.spread + k.meander * 0.6 * Math.sin(t * 0.35 + f.id * 1.7);

    // Living mode: curious koi gently gather around a still cursor
    if (livingOn && rt && !meal && !startled && rt.cursorInside && rt.cursorIdle > 1.0) {
      const cd = Math.hypot(rt.cursorX - f.x, rt.cursorY - f.y);
      const curiosRange = f.personality === "bold" ? 280 : f.personality === "shy" ? 0 : 185;
      if (cd > 36 && cd < curiosRange) {
        const toCursor = Math.atan2(rt.cursorY - f.y, rt.cursorX - f.x);
        const w = (1 - cd / curiosRange) * (f.personality === "bold" ? 0.85 : 0.45);
        want = want + angleDiff(want, toCursor) * w;
      }
    }

    const acc = flock.begin();
    flock.separate(f, k.separation, 0.5);
    if (acc.x || acc.y) {
      const cruise = flock.cruise(f);
      want = Math.atan2(Math.sin(want) * cruise + acc.y * 0.3, Math.cos(want) * cruise + acc.x * 0.3);
    }
    const overfeed = livingOn && rt ? rt.stats.overfeed : 0;
    const turnSlow = lerp(1, 0.38, overfeed);
    const baseTurn = lerp(0.9 * k.grip, 2.6, hunger);
    const turnRate = startled ? Math.max(baseTurn * 1.6, lerp(3.4, 5.2, clamp(f.startlePower, 0, 1))) : baseTurn;
    const turn = turnRate * turnSlow * dt;
    f.heading += clamp(angleDiff(f.heading, want), -turn, turn);
    const pMult = !livingOn
      ? 1
      : f.personality === "greedy" && meal
        ? 1.25
        : f.personality === "lazy"
          ? 0.78
          : f.personality === "bold"
            ? 1.08
            : 1;
    const surgeDrag = lerp(1, 0.62, overfeed);
    const cruiseBase = 0.85 + 0.25 * Math.sin(t * 0.5 + f.id);
    const boost = startled
      ? lerp(1, 2.05, clamp(f.startlePower, 0, 1)) * surgeDrag
      : 1.8 * surgeDrag;
    const targetSpeed = flock.cruise(f) * pMult * lerp(cruiseBase, boost, startled ? 1 : hunger);
    const prevSpeed = Math.hypot(f.vx, f.vy);
    const speed = prevSpeed > 0.01
      ? lerp(prevSpeed, targetSpeed, 1 - Math.exp(-dt * (startled ? 6.5 : 3.5)))
      : targetSpeed;
    f.vx = Math.cos(f.heading) * speed;
    f.vy = Math.sin(f.heading) * speed;
    f.x += f.vx * dt;
    f.y += f.vy * dt;
    const beatMult = livingOn && rt ? rt.stats.tailBeatMult : 1;
    f.phase += dt * (2 + speed / 25) * k.tailBeat * beatMult;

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
      flock.events.push({ x: meal.x, y: meal.y, radius: 1, amount: livingOn ? 0.9 : 0.7 });
      if (livingOn && rt) {
        rt.stats = recordPelletEaten(f.personality === "greedy" ? 1.2 : 1);
      }
    }
    if (flock.passed(f, f.span * 1.3)) flock.reenter(f);
  },

  drawAll(flock, pen) {
    drawFood(flock, pen);
    const livingOn = isLiving(flock);
    const rt = livingMap.get(flock);
    const desat = livingOn && rt ? rt.stats.desat : livingOn ? getLiving(flock).stats.desat : 0;
    const fat = livingOn && rt ? rt.stats.fatMult : livingOn ? getLiving(flock).stats.fatMult : 1;
    for (const f of flock.creatures) drawKoi(f, pen, flock, desat, fat);
    if (rt && rt.dead.length > 0) for (const d of rt.dead) drawDeadKoi(d, pen);
    if (livingOn) drawLilyPads(flock, pen);
    if (livingOn || (rt && (rt.weatherOverride || rt.drops.length > 0 || rt.petals.length > 0))) {
      drawWeather(flock, pen);
    }
  },
};

function drawLilyPads(flock: Flock<Koi>, pen: Pen) {
  const rt = getLiving(flock);
  const t = flock.time;
  const out = pen.ink;
  const isLight = pen.theme === "light";
  const deep = isLight ? PAD_DEEP_LIGHT : PAD_DEEP_DARK;
  const mid = isLight ? PAD_LIGHT : PAD_DARK;
  const rim = isLight ? PAD_RIM_LIGHT : PAD_RIM_DARK;
  const lotus = isLight ? LOTUS_LIGHT : LOTUS_DARK;

  for (let pi = 0; pi < rt.pads.length; pi++) {
    const pad = rt.pads[pi];
    const cx = pad.rx * flock.width + Math.sin(t * 0.32 + pad.phase) * 5;
    const cy = pad.ry * flock.height + Math.cos(t * 0.26 + pad.phase) * 4;
    const pose = {
      x: cx,
      y: cy,
      heading: pad.notch + Math.sin(t * 0.18 + pad.phase) * 0.08,
      span: pad.r * 2.15,
      depth: 1,
      id: 900 + pi,
    };
    const hasLotus = pi === 1 || pi === 2;

    // Render using the same subsampled pen.shape() engine as the koi for smooth organic curves.
    // Explicit fog keeps the soft resting surface tone even at depth=1 (drawn above swimming koi).
    pen.shape(pose, 0.56, (u, v) => {
      const r = Math.hypot(u, v);
      if (r > 0.5) return false;
      const ang = Math.atan2(v, u);
      const edge = 0.44 + 0.012 * Math.sin(ang * 5 + pad.phase);
      // Soft rounded V-notch cutout
      const notchHalf = 0.26 * Math.max(0.2, Math.min(1, r / 0.18));
      if (r > 0.04 && Math.abs(ang) < notchHalf) return false;
      if (r > edge) return false;

      out.au = 0.5 + u;
      out.av = 0.5 + v;

      if (hasLotus && r < 0.19) {
        const petalR = 0.1 + 0.08 * Math.abs(Math.cos(ang * 3 + pad.phase * 0.5));
        if (r < 0.055) return ink(out, ...LOTUS_CORE, INK_SHIMMER);
        if (r < petalR) return ink(out, ...lotus, INK_SHIMMER);
      }

      const normR = r / edge;
      // Subtle radial veins
      const vein = normR > 0.15 && normR < 0.9 && Math.abs(Math.sin(ang * 6.5)) < 0.055;
      if (normR > 0.84) return ink(out, ...rim, INK_SHIMMER);
      if (vein) {
        return ink(out, lerp(mid[0], rim[0], 0.55), lerp(mid[1], rim[1], 0.55), lerp(mid[2], rim[2], 0.55));
      }
      const mix = smoothstep(0.05, 0.82, normR);
      return ink(out, lerp(deep[0], mid[0], mix), lerp(deep[1], mid[1], mix), lerp(deep[2], mid[2], mix));
    }, { fog: isLight ? 0.08 : 0.16 });
  }
}

function drawWeather(flock: Flock<Koi>, pen: Pen) {
  const rt = getLiving(flock);
  const rainColor = pen.theme === "light" ? RAIN_LIGHT : RAIN_DARK;
  const rainCore = pen.theme === "light" ? RAIN_LIGHT : RAIN_CORE_DARK;
  const petalColor = pen.theme === "light" ? PETAL_LIGHT : PETAL_DARK;

  for (const d of rt.drops) {
    const p = d.age / d.life;
    const r = d.maxR * p;
    const fog = clamp(0.06 + p * 0.78, 0, 0.92);
    if (p < 0.16) {
      // Crisp incoming raindrop splash point
      pen.dot(d.x, d.y - (1 - p / 0.16) * 26, "|", rainColor, 0.95, clamp(0.18 + p * 1.4, 0, 0.8));
      pen.dot(d.x, d.y, "◉", rainCore, 0.98, 0.04);
      pen.shed(d.x, d.y, 0.12);
    } else {
      const outerCount = 12;
      for (let i = 0; i < outerCount; i++) {
        const a = (i / outerCount) * TAU;
        const g = p < 0.45 ? "O" : p < 0.72 ? "o" : ".";
        pen.dot(d.x + Math.cos(a) * r, d.y + Math.sin(a) * r, g, rainColor, 0.94, fog);
      }
      if (p > 0.28 && p < 0.82) {
        const r2 = r * 0.54;
        const fog2 = clamp(0.18 + p * 0.72, 0, 0.92);
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * TAU + 0.2;
          pen.dot(d.x + Math.cos(a) * r2, d.y + Math.sin(a) * r2, ".", rainCore, 0.94, fog2);
        }
      }
    }
  }

  for (const pt of rt.petals) {
    const p = pt.age / pt.life;
    const fade = p < 0.1 ? 1 - p / 0.1 : p > 0.82 ? (p - 0.82) / 0.18 : 0;
    pen.dot(pt.x, pt.y, pt.glyph, petalColor, 0.96, clamp(0.06 + fade * 0.84, 0, 0.95));
  }
}

function drawFood(flock: Flock<Koi>, pen: Pen) {
  const t = flock.time;
  for (const p of pantry(flock)) {
    const age = (t - p.born) / PELLET_LIFE;
    pen.dot(p.x, p.y, age < 0.7 ? "o" : ".", FOOD, 1, Math.min(0.9, Math.max(0, age - 0.5) * 1.6));
  }
}

function drawDeadKoi(d: DeadKoi, pen: Pen) {
  const p = d.age / d.life;
  const fade = smoothstep(0.38, 1, p);
  const L = d.span;
  const out = pen.ink;
  const isLight = pen.theme === "light";
  const belly = fadeTowardGray(isLight ? BELLY_LIGHT : BELLY, 0.35 + fade * 0.6);
  const fin = fadeTowardGray(isLight ? [184, 178, 170] : FIN, 0.5 + fade * 0.45);
  const edge = fadeTowardGray(isLight ? [146, 140, 134] : [178, 168, 158], 0.5 + fade * 0.45);
  const eyeCol = fadeTowardGray(EYE, fade * 0.5);
  const pose = { x: d.x, y: d.y, heading: d.heading, span: L, depth: d.depth * (1 - fade * 0.85), id: d.id };
  const margin = 0.72 + Math.max(0, d.fat - 1) * 0.3;

  pen.shape(pose, margin, (u, v) => {
    const s = 0.5 - u;
    if (s < 0 || s > 1) return false;
    const aa = Math.abs(v);
    const w = halfWidth(s, d.fat);
    out.au = s;
    out.av = v;
    const pect = s > 0.17 && s < 0.34 && aa < w + 0.08 * Math.sin(((s - 0.17) / 0.17) * Math.PI);
    const pelvic = s > 0.48 && s < 0.6 && aa < w + 0.04 * Math.sin(((s - 0.48) / 0.12) * Math.PI);
    if (aa > w) return (pect || pelvic) && ink(out, ...fin, INK_GLASS, "-");
    if (s > 0.82) {
      if (s > 0.93 && aa < ((s - 0.93) / 0.07) * 0.06) return false;
      return ink(out, ...fin, INK_GLASS, s > 0.9 ? "/\\" : "=");
    }
    const across = aa / Math.max(w, 0.01);
    return ink(out, ...(across > 0.78 ? edge : belly));
  });

  if (p < 0.88) {
    const c = Math.cos(d.heading);
    const sn = Math.sin(d.heading);
    const fwd = 0.41 * L;
    const across = halfWidth(0.09, d.fat) * 0.55 * L;
    if (2 * across >= pen.cw) {
      for (const side of [-1, 1]) {
        pen.spot(d.x + c * fwd - sn * across * side, d.y + sn * fwd + c * across * side, "x", belly, eyeCol, d.depth * (1 - fade * 0.85));
      }
    }
  }
}

function drawKoi(f: Koi, pen: Pen, flock: Flock<Koi>, desat = 0, fat = 1) {
  const k = flock.tuning as typeof DEFAULTS;
  const L = f.span;
  const n = f.nodes;
  const out = pen.ink;
  const variety = VARIETIES[f.variety % VARIETIES.length];
  const seed = f.id * 1.37;
  const mute = (c: RGB): RGB => (desat > 0.01 ? fadeTowardGray(c, desat) : c);
  const white: RGB = mute(pen.theme === "light" ? [212, 206, 196] : WHITE);
  const silver: RGB = mute(pen.theme === "light" ? [178, 188, 200] : SILVER);
  const red = mute(RED);
  const scarlet = mute(SCARLET);
  const gold = mute(GOLD);
  const yellow = mute(YELLOW);
  const orange = mute(ORANGE);
  const slateBlue = mute(SLATE_BLUE);
  const copper = mute(COPPER);
  const fin: RGB = mute(pen.theme === "light"
    ? [194, 184, 170]
    : variety === "ogon" || variety === "hariwake"
      ? GOLD_FIN
      : variety === "asagi"
        ? BLUE_FIN
        : FIN);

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

  const margin = 0.72 + Math.max(0, fat - 1) * 0.3;
  pen.shape(pose, margin, (_u, _v, px, py) => {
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
    const w = halfWidth(s, fat);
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
        return patch && s < 0.8 ? ink(out, ...red) : ink(out, ...white);
      case "sanke":
        if (hash3(Math.round(s * 30), Math.round(a * 60), f.id) > 0.9 && s > 0.15) return ink(out, ...BLACK, INK_DARK);
        return patch && s < 0.8 ? ink(out, ...red) : ink(out, ...white);
      case "showa":
        if (blotch(s, a, seed + 4) > 0.55) return ink(out, ...white);
        return patch ? ink(out, ...red) : ink(out, ...BLACK, INK_DARK, "%#");
      case "ogon":
        return ink(out, ...gold, INK_SHIMMER);
      case "asagi":
        if (across > 0.65 || s < 0.12) return ink(out, ...scarlet);
        return ink(out, ...slateBlue, INK_SHIMMER);
      case "hariwake":
        return patch && s < 0.82 ? ink(out, ...yellow, INK_SHIMMER) : ink(out, ...white);
      case "tancho":
        if (s > 0.05 && s < 0.2 && across < 0.62) return ink(out, ...red);
        return ink(out, ...white);
      case "kujaku":
        if (hash3(Math.round(s * 28), Math.round(a * 54), f.id + 11) > 0.84 && s > 0.2) return ink(out, ...copper, INK_DARK);
        return patch && s < 0.82 ? ink(out, ...scarlet, INK_SHIMMER) : ink(out, ...silver, INK_SHIMMER);
      case "platinum":
        return ink(out, ...silver, INK_SHIMMER);
      default:
        return ink(out, orange[0] * (1 - 0.15 * across), orange[1] * (1 - 0.15 * across), orange[2], INK_SHIMMER);
    }
  });

  const across = halfWidth(0.09, fat) * 0.55 * L;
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
