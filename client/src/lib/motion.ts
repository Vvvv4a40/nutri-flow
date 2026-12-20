// the motion tokens of nutriflow-ui.css for animations that script has to drive (a number counting along its line).
// css stays the only place where durations and curves are set: script reads them from :root

export type Easing = (progress: number) => number;

export interface Motion {
  readonly fast: number;
  readonly base: number;
  readonly slow: number;
  readonly draw: number;
  readonly easeOut: Easing;
}

// «320ms» or «0.7s» in milliseconds; anything else is no duration
export function parseDuration(text: string): number {
  const match = /^\s*(-?[0-9]*\.?[0-9]+)(ms|s)\s*$/.exec(text);
  if (match === null) return 0;
  const value = Number(match[1]) * (match[2] === "s" ? 1000 : 1);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function parseCubicBezier(text: string): Easing | null {
  const match = /^\s*cubic-bezier\(([^)]*)\)\s*$/.exec(text);
  if (match?.[1] === undefined) return null;
  const points = match[1].split(",").map(Number);
  if (points.length !== 4 || points.some(point => !Number.isFinite(point))) return null;
  const [x1 = 0, y1 = 0, x2 = 1, y2 = 1] = points;
  if (x1 < 0 || x1 > 1 || x2 < 0 || x2 > 1) return null;
  return cubicBezier(x1, y1, x2, y2);
}

// the timing function of css: x is time, y is progress; time is found by newton steps with bisection as the fallback
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): Easing {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t: number) => ((ay * t + by) * t + cy) * t;
  const slopeX = (t: number) => (3 * ax * t + 2 * bx) * t + cx;

  function solve(x: number): number {
    let t = x;
    for (let step = 0; step < 8; step++) {
      const error = sampleX(t) - x;
      if (Math.abs(error) < 1e-7) return t;
      const slope = slopeX(t);
      if (Math.abs(slope) < 1e-6) break;
      t -= error / slope;
    }
    let low = 0;
    let high = 1;
    t = x;
    while (high - low > 1e-7) {
      if (sampleX(t) < x) low = t;
      else high = t;
      t = (low + high) / 2;
    }
    return t;
  }

  return progress => (progress <= 0 ? 0 : progress >= 1 ? 1 : sampleY(solve(progress)));
}

// null when the user asked for reduced motion or the tokens are not there (tests): then everything is shown as it ends
export function readMotion(root: HTMLElement = document.documentElement): Motion | null {
  if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
  const style = getComputedStyle(root);
  const token = (name: string) => style.getPropertyValue(name);
  const easeOut = parseCubicBezier(token("--ease-out"));
  const motion = {
    fast: parseDuration(token("--motion-fast")),
    base: parseDuration(token("--motion-base")),
    slow: parseDuration(token("--motion-slow")),
    draw: parseDuration(token("--motion-draw")),
  };
  if (easeOut === null || motion.draw === 0 || motion.slow === 0) return null;
  return { ...motion, easeOut };
}
