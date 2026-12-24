/* Based on ascii-animals (MIT License, Copyright (c) 2026 drewdi). */
export type RGB = [number, number, number];

export const INK_SCALE = 0;
export const INK_DARK = 1;
export const INK_SPOT = 2;
export const INK_SHIMMER = 3;
export const INK_GLASS = 4;
export const INK_GLOW = 5;
export const INK_BODY = 6;
export const INK_LIT = 7;

export interface Ink {
  r: number;
  g: number;
  b: number;
  kind: number;
  glyphs: string | null;
  au: number;
  av: number;
}

/** Fill in an Ink. Returns true, so a sampler can `return ink(...)` on a hit. */
export function ink(out: Ink, r: number, g: number, b: number, kind = INK_SCALE, glyphs: string | null = null): true {
  out.r = r;
  out.g = g;
  out.b = b;
  out.kind = kind;
  out.glyphs = glyphs;
  return true;
}
