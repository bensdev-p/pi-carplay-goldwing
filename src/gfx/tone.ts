/**
 * The OEL tone system: every scene and sprite reduces brightness to one of
 * FOUR levels: 0 black, 1 dark, 2 mid, 3 bright (the classic aqua panel's
 * colors). Values in between are made with row-structured hatching, the way
 * the old displays did it:
 *
 *   25 % → dotted rows        ". . . ."  on every other row
 *   50 % → horizontal lines   alternate solid rows
 *   75 % → lines + dots       solid rows alternating with ":#:#" rows
 *
 * Pure function, no DOM: shared by the runtime and the sprite generator.
 */
export type ToneLevel = 0 | 1 | 2 | 3;

/** Exact colors of the classic aqua OEL panel. */
export const OEL_TONES = ['#000000', '#079eaf', '#05c7dc', '#00ffff'] as const;

/** Map a continuous tone (0..1) at pixel (x, y) to a 4-level index. */
export function toneLevel(t: number, x: number, y: number): ToneLevel {
  const v = Math.max(0, Math.min(1, t)) * 3;
  const lo = Math.floor(v);
  if (lo >= 3) return 3;
  const f = v - lo;
  let hi: boolean;
  if (f < 0.16) hi = false;
  else if (f < 0.38) hi = (y & 1) === 0 && (x & 1) === 0; // dotted rows
  else if (f < 0.62) hi = (y & 1) === 0; // line hatch
  else if (f < 0.84) hi = (y & 1) === 0 || (x & 1) === 0; // lines + dots
  else hi = true;
  return (hi ? lo + 1 : lo) as ToneLevel;
}

/** Fraction of lit pixels a level contributes, for density checks. */
export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
