/* Based on ascii-animals (MIT License, Copyright (c) 2026 drewdi). */
import { Flock, type Animal, type Creature, type Tuning } from "./flock";
import { koi, rippleKoiPond, setKoiCursor, setKoiWeatherOverride, splashKoiPond, syncLivingStats, tossFoodArc, triggerKoiDeath, type Koi } from "./koi";
import { AsciiRenderer, type Theme } from "./renderer";

const STEP = 1 / 60;
const MAX_STEPS = 4;

/** Drives the ASCII animal simulation loop, resize/intersection observers, and pointer interaction on a canvas. */
export class KoiEngine<C extends Creature = Creature> {
  tuning: Tuning;
  private flock: Flock<C>;
  private renderer: AsciiRenderer;
  private raf = 0;
  private last = 0;
  private acc = 0;
  private visible = true;
  private resizeObserver: ResizeObserver;
  private intersectionObserver: IntersectionObserver;
  private disposed = false;

  constructor(
    private canvas: HTMLCanvasElement,
    { animal = koi as unknown as Animal<C>, count, theme = "dark", tuning }: { animal?: Animal<C>; count?: number; theme?: Theme; tuning?: Partial<Tuning> } = {},
  ) {
    this.tuning = { ...animal.defaults, ...tuning } as Tuning;
    this.flock = new Flock(animal, this.tuning, count);
    this.renderer = new AsciiRenderer(canvas, this.tuning);
    this.renderer.setFontFamily(getComputedStyle(canvas).fontFamily);
    this.renderer.setAnimal(animal, this.tuning);
    this.renderer.setTheme(theme);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.intersectionObserver = new IntersectionObserver(([entry]) => {
      this.visible = entry.isIntersecting;
      this.schedule();
    });
    this.intersectionObserver.observe(canvas);

    window.addEventListener("pointerdown", this.onPointerDown, { passive: true });
    if (animal.key === "koi") {
      window.addEventListener("pointermove", this.onPointerMove, { passive: true });
      canvas.addEventListener("pointerleave", this.onPointerLeave, { passive: true });
      canvas.addEventListener("dblclick", this.onDoubleClick);
      canvas.addEventListener("contextmenu", this.onContextMenu);
      if (this.tuning.living) syncLivingStats(this.flock as unknown as Flock<Koi>);
    }

    this.resize();
    document.fonts?.load(`600 16px ${getComputedStyle(canvas).fontFamily}`);
    this.schedule();
  }

  destroy() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.intersectionObserver.disconnect();
    window.removeEventListener("pointerdown", this.onPointerDown);
    window.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerleave", this.onPointerLeave);
    this.canvas.removeEventListener("dblclick", this.onDoubleClick);
    this.canvas.removeEventListener("contextmenu", this.onContextMenu);
  }

  setTheme(theme: Theme) {
    this.renderer.setTheme(theme);
  }

  setLiving(enabled: boolean) {
    if (this.flock.animal.key !== "koi") return;
    this.tuning.living = enabled;
    if (enabled) {
      syncLivingStats(this.flock as unknown as Flock<Koi>);
    } else {
      this.tuning.density = koi.defaults.density;
      this.tuning.size = koi.defaults.size;
      this.tuning.speed = koi.defaults.speed;
      setKoiCursor(this.flock as unknown as Flock<Koi>, 0, 0, false);
    }
  }

  syncLiving() {
    if (this.flock.animal.key !== "koi" || !this.tuning.living) return;
    syncLivingStats(this.flock as unknown as Flock<Koi>);
  }

  setWeatherOverride(weather: "calm" | "rain" | "petals" | null) {
    if (this.flock.animal.key !== "koi") return;
    setKoiWeatherOverride(this.flock as unknown as Flock<Koi>, weather);
  }

  feedNow() {
    if (this.flock.animal.key !== "koi") return;
    const f = this.flock as unknown as Flock<Koi>;
    if (f.width < 10 || f.height < 10) return;
    tossFoodArc(f, f.width * 0.5, f.height * 0.42, 16);
  }

  triggerDeath(allLost = false) {
    if (this.flock.animal.key !== "koi" || !this.tuning.living) return;
    triggerKoiDeath(this.flock as unknown as Flock<Koi>, allLost);
  }

  private resize() {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.resize(rect.width, rect.height, dpr);
    this.flock.resize(rect.width, rect.height);
  }

  private schedule() {
    cancelAnimationFrame(this.raf);
    if (this.disposed || !this.visible) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  private frame = (now: number) => {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.acc += dt;
    let steps = 0;
    while (this.acc >= STEP && steps < MAX_STEPS) {
      this.flock.step(STEP);
      this.acc -= STEP;
      steps++;
    }
    if (steps === MAX_STEPS) this.acc = 0;
    this.renderer.render(this.flock, dt);
    this.raf = requestAnimationFrame(this.frame);
  };

  private onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || e.target !== this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (this.tuning.living && this.flock.animal.key === "koi") {
      rippleKoiPond(this.flock as unknown as Flock<Koi>, x, y);
      return;
    }
    this.flock.startle(x, y);
  };

  private onPointerMove = (e: PointerEvent) => {
    if (!this.tuning.living || this.flock.animal.key !== "koi") return;
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const inside = x >= 0 && y >= 0 && x <= rect.width && y <= rect.height;
    setKoiCursor(this.flock as unknown as Flock<Koi>, x, y, inside);
  };

  private onPointerLeave = () => {
    if (!this.tuning.living || this.flock.animal.key !== "koi") return;
    setKoiCursor(this.flock as unknown as Flock<Koi>, 0, 0, false);
  };

  private onDoubleClick = (e: MouseEvent) => {
    if (!this.tuning.living || this.flock.animal.key !== "koi") return;
    const rect = this.canvas.getBoundingClientRect();
    splashKoiPond(this.flock as unknown as Flock<Koi>, e.clientX - rect.left, e.clientY - rect.top);
  };

  private onContextMenu = (e: MouseEvent) => {
    if (!this.tuning.living || this.flock.animal.key !== "koi") return;
    e.preventDefault();
    const rect = this.canvas.getBoundingClientRect();
    tossFoodArc(this.flock as unknown as Flock<Koi>, e.clientX - rect.left, e.clientY - rect.top, 14);
  };
}
