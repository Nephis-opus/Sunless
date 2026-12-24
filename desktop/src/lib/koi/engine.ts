/* Based on ascii-animals (MIT License, Copyright (c) 2026 drewdi). */
import { Flock, type Animal, type Creature, type Tuning } from "./flock";
import { koi } from "./koi";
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
  }

  setTheme(theme: Theme) {
    this.renderer.setTheme(theme);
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
    if (e.target !== this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    this.flock.startle(e.clientX - rect.left, e.clientY - rect.top);
  };
}
