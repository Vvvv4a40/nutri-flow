import { afterEach, describe, expect, test, vi } from "vitest";
import { cubicBezier, parseCubicBezier, parseDuration, readMotion } from "./motion";

afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute("style");
});

function setTokens(tokens: Record<string, string>) {
  for (const [name, value] of Object.entries(tokens)) document.documentElement.style.setProperty(name, value);
}

const tokens = {
  "--ease-out": "cubic-bezier(0.16, 1, 0.3, 1)",
  "--motion-fast": "160ms",
  "--motion-base": "320ms",
  "--motion-slow": "700ms",
  "--motion-draw": "1300ms",
};

describe("motion", () => {
  test("durations read in milliseconds and seconds", () => {
    expect(parseDuration("320ms")).toBe(320);
    expect(parseDuration(" 0.7s ")).toBe(700);
    expect(parseDuration("1.3s")).toBe(1300);
    expect(parseDuration("")).toBe(0);
    expect(parseDuration("fast")).toBe(0);
    expect(parseDuration("-200ms")).toBe(0);
  });

  test("a linear curve keeps time as progress", () => {
    const linear = cubicBezier(0, 0, 1, 1);
    for (const time of [0, 0.1, 0.25, 0.5, 0.9, 1]) expect(linear(time)).toBeCloseTo(time, 6);
  });

  test("the ease-out curve starts fast, ends at one and never goes back", () => {
    const ease = parseCubicBezier("cubic-bezier(0.16, 1, 0.3, 1)");
    expect(ease).not.toBeNull();
    if (ease === null) return;
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    expect(ease(0.25)).toBeGreaterThan(0.6);
    let previous = 0;
    for (let step = 1; step <= 100; step++) {
      const value = ease(step / 100);
      expect(value).toBeGreaterThanOrEqual(previous - 1e-9);
      previous = value;
    }
  });

  test("the css ease value matches a known point", () => {
    // css «ease» is cubic-bezier(0.25, 0.1, 0.25, 1); at half the time it is at 80.24 %
    const ease = parseCubicBezier("cubic-bezier(0.25, 0.1, 0.25, 1)");
    expect(ease?.(0.5)).toBeCloseTo(0.8024, 3);
  });

  test("anything but a valid cubic-bezier is refused", () => {
    expect(parseCubicBezier("ease-out")).toBeNull();
    expect(parseCubicBezier("cubic-bezier(1, 2, 3)")).toBeNull();
    expect(parseCubicBezier("cubic-bezier(1.5, 0, 0.3, 1)")).toBeNull();
  });

  test("tokens are read from the root, and without them there is no motion", () => {
    expect(readMotion()).toBeNull();
    setTokens(tokens);
    expect(readMotion()).toMatchObject({ fast: 160, base: 320, slow: 700, draw: 1300 });
  });

  test("reduced motion shows everything as it ends", () => {
    setTokens(tokens);
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)" }));
    expect(readMotion()).toBeNull();
  });
});
