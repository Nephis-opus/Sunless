/* Based on ascii-animals (MIT License, Copyright (c) 2026 drewdi). */
import type { RGB } from "./ink";
import { angleDiff, clamp, rand } from "./math";
import type { Pen } from "./renderer";

export interface Creature {
  id: number;
  roll: number;
  depth: number;
  span: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  heading: number;
  bias: number;
  startledUntil: number;
  gone: boolean;
}

export const SHARED_TUNING = {
  density: 1,
  corner: false,
  direction: 49,
  speed: 1,
  sway: 0.04,
  spread: 0.06,
  size: 1,
  farthest: 0.45,
  farBias: 1.6,
  grip: 2,
  separation: 300,
  hueShift: 0,
  shimmer: 0.3,
  sparkle: 0.12,
  fog: 0.75,
  trail: 1,
  trailFade: 1.3,
  grid: 1.05,
  detail: 1.3,
};

export type SharedTuning = typeof SHARED_TUNING;
export type Tuning = SharedTuning & Record<string, number | boolean>;

export interface Animal<C extends Creature = Creature> {
  key: string;
  label: string;
  swatch: RGB;
  defaults: Tuning;
  area: number;
  max?: number;
  scale: number;
  speed: number;
  trail: { light: RGB; dark: RGB };
  create(c: Creature, flock: Flock<C>): C;
  enter?(c: C, flock: Flock<C>): void;
  prepare?(flock: Flock<C>, dt: number): void;
  update(c: C, flock: Flock<C>, dt: number): void;
  tap?(x: number, y: number, flock: Flock<C>): void;
  startle?(c: C, dx: number, dy: number, strength: number, flock: Flock<C>): void;
  draw?(c: C, pen: Pen, flock: Flock<C>): void;
  drawAll?(flock: Flock<C>, pen: Pen): void;
}

export interface WorldEvent {
  x: number;
  y: number;
  radius: number;
  amount: number;
}

const STARTLE_RADIUS = 240;
const REFERENCE_SIZE = 160;

export class Flock<C extends Creature = Creature> {
  width = 0;
  height = 0;
  time = 0;
  creatures: C[] = [];
  events: WorldEvent[] = [];
  base = 120;
  readonly acc = { x: 0, y: 0 };
  private nextId = 1;

  constructor(readonly animal: Animal<C>, readonly tuning: Tuning, private count?: number) {}

  resize(width: number, height: number) {
    const first = this.width === 0;
    this.width = width;
    this.height = height;
    this.base = clamp(Math.min(width, height) * 0.2, 80, 190) * this.animal.scale;
    if (first) this.populate(true);
  }

  get course() {
    const k = this.tuning;
    return k.corner ? Math.atan2(-this.height, this.width) : (-k.direction * Math.PI) / 180;
  }

  get heading() {
    const t = this.time;
    return this.course + this.tuning.sway * (Math.sin(t * 0.13) + 0.5 * Math.sin(t * 0.31 + 1.7));
  }

  get target() {
    const { width: W, height: H, animal } = this;
    if (this.count == null && this.tuning.density <= 0) return 0;
    const shrink = (this.base / animal.scale / REFERENCE_SIZE) ** 2;
    return this.count ?? clamp(Math.round(((W * H) / (animal.area * shrink)) * this.tuning.density), 1, animal.max ?? 200);
  }

  depthOf(roll: number) {
    const k = this.tuning;
    return k.farthest + (1 - k.farthest) * Math.pow(roll, k.farBias);
  }

  cruise(c: Creature) {
    return this.animal.speed * (0.55 + 0.45 * c.depth) * this.tuning.speed;
  }

  startle(x: number, y: number) {
    if (this.animal.tap) {
      this.animal.tap(x, y, this);
      return;
    }
    this.events.push({ x, y, radius: 6, amount: 1.4 });
    for (const c of this.creatures) {
      const dx = c.x - x;
      const dy = c.y - y;
      const d = Math.hypot(dx, dy) || 1;
      if (d > STARTLE_RADIUS) continue;
      const strength = 1 - d / STARTLE_RADIUS;
      if (this.animal.startle) {
        this.animal.startle(c, dx / d, dy / d, strength, this);
      } else {
        const k = strength * 420 * c.depth;
        c.vx += (dx / d) * k;
        c.vy += (dy / d) * k;
        c.startledUntil = this.time + rand(0.6, 1.2);
      }
    }
  }

  step(dt: number) {
    this.time += dt;
    this.populate(false);
    for (const c of this.creatures) {
      c.depth = this.depthOf(c.roll);
      c.span = this.base * c.depth * this.tuning.size;
    }
    this.animal.prepare?.(this, dt);
    for (const c of this.creatures) this.animal.update(c, this, dt);
  }

  private populate(scatter: boolean) {
    const target = this.target;
    while (this.creatures.length > target) {
      const [c] = this.creatures.splice(Math.floor(Math.random() * this.creatures.length), 1);
      c.gone = true;
    }
    while (this.creatures.length < target) {
      const c = this.spawn();
      if (scatter || Math.random() < 0.5) {
        c.x = rand(0, this.width);
        c.y = rand(0, this.height);
        this.animal.enter?.(c, this);
      }
      this.insert(c);
    }
  }

  insert(c: C) {
    const at = this.creatures.findIndex((o) => o.roll > c.roll);
    this.creatures.splice(at < 0 ? this.creatures.length : at, 0, c);
  }

  private spawn(): C {
    const base: Creature = {
      id: this.nextId++,
      roll: Math.random(),
      depth: 1,
      span: 0,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      heading: 0,
      bias: 0,
      startledUntil: 0,
      gone: false,
    };
    base.depth = this.depthOf(base.roll);
    base.span = this.base * base.depth * this.tuning.size;
    const c = this.animal.create(base, this);
    this.reenter(c);
    return c;
  }

  reenter(c: C) {
    const { width: W, height: H, course } = this;
    const m = c.span * 0.6;
    const cos = Math.cos(course);
    const sin = Math.sin(course);
    const sideways = H * Math.abs(cos);
    const vertical = W * Math.abs(sin);
    if (Math.random() * (sideways + vertical) < sideways) {
      c.x = cos >= 0 ? -m : W + m;
      c.y = rand(0, H);
    } else {
      c.x = rand(0, W);
      c.y = sin <= 0 ? H + m : -m;
    }
    const cruise = this.cruise(c);
    c.heading = course;
    c.vx = cos * cruise;
    c.vy = sin * cruise;
    c.bias = rand(-1, 1);
    this.animal.enter?.(c, this);
  }

  passed(c: Creature, margin = c.span) {
    const { width: W, height: H, course } = this;
    const cos = Math.cos(course);
    const sin = Math.sin(course);
    const out =
      (cos > 0.05 && c.x > W + margin) || (cos < -0.05 && c.x < -margin) ||
      (sin < -0.05 && c.y < -margin) || (sin > 0.05 && c.y > H + margin);
    const lost = c.x < -3 * margin || c.x > W + 3 * margin || c.y < -3 * margin || c.y > H + 3 * margin;
    return out || lost;
  }

  begin() {
    this.acc.x = 0;
    this.acc.y = 0;
    return this.acc;
  }

  steer(c: Creature, dir: number, speed: number, grip: number) {
    this.acc.x += (Math.cos(dir) * speed - c.vx) * grip;
    this.acc.y += (Math.sin(dir) * speed - c.vy) * grip;
  }

  separate(c: Creature, strength = this.tuning.separation, range = 0.42) {
    if (strength <= 0) return;
    for (const o of this.creatures) {
      if (o === c || Math.abs(o.depth - c.depth) > 0.18) continue;
      const ox = c.x - o.x;
      const oy = c.y - o.y;
      const d = Math.hypot(ox, oy);
      const r = (c.span + o.span) * range;
      if (d < r && d > 1e-3) {
        const w = (1 - d / r) * strength;
        this.acc.x += (ox / d) * w;
        this.acc.y += (oy / d) * w;
      }
    }
  }

  move(c: Creature, dt: number, max: number) {
    c.vx += this.acc.x * dt;
    c.vy += this.acc.y * dt;
    let speed = Math.hypot(c.vx, c.vy);
    const cap = max + (this.time < c.startledUntil ? 300 : 0);
    if (speed > cap) {
      c.vx *= cap / speed;
      c.vy *= cap / speed;
      speed = cap;
    }
    c.x += c.vx * dt;
    c.y += c.vy * dt;
    return speed;
  }

  face(c: Creature, dt: number, rate = 7, angle = Math.atan2(c.vy, c.vx)) {
    const turn = rate * dt;
    c.heading += clamp(angleDiff(c.heading, angle), -turn, turn);
  }
}
