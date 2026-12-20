/// <reference types="node" />
// @vitest-environment node

import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { all, blend, contrast, cssVariables, defaultId, find, luminance } from "./palette";

function assertContrast(foreground: string, background: string, minimum: number, theme: string): void {
  const ratio = contrast(foreground, background);
  expect(ratio, `${theme}: ${foreground} on ${background} is ${ratio.toFixed(2)}:1, needs ${minimum}:1`).toBeGreaterThanOrEqual(minimum);
}

describe("palette", () => {
  test("two themes with the default and fallback", () => {
    expect(all.map((theme) => theme.id)).toEqual(["dark", "light"]);
    expect(defaultId).toBe("dark");
    expect(find(null).id).toBe("dark");
    expect(find("unknown").id).toBe("dark");
    // an account that kept one of the removed colour themes falls back to the default
    expect(find("terracotta").id).toBe("dark");
    expect(find("light").id).toBe("light");
    expect(find(undefined)).toBe(find(defaultId));
    expect(find("LIGHT")).toBe(find(defaultId));
  });

  test.each(all)("text keeps WCAG contrast on its surfaces: $id", (theme) => {
    for (const surface of [theme.background, theme.surface]) {
      assertContrast(theme.textPrimary, surface, 4.5, theme.id);
      assertContrast(theme.muted, surface, 4.5, theme.id);
      assertContrast(theme.highlight, surface, 4.5, theme.id);
      assertContrast(theme.accent, surface, 4.5, theme.id);
      assertContrast(theme.success, surface, 4.5, theme.id);
      assertContrast(theme.warning, surface, 4.5, theme.id);
      assertContrast(theme.danger, surface, 4.5, theme.id);
    }
    assertContrast(theme.textPrimary, theme.surfaceRaised, 4.5, theme.id);
    assertContrast(theme.onAccent, theme.accentFill, 4.5, theme.id);
    assertContrast(theme.dateForeground, theme.dateBackground, 4.5, theme.id);
    assertContrast(theme.fieldStroke, theme.surfaceRaised, 3, theme.id);
  });

  test("only the dark theme has a dark background", () => {
    expect(all.filter((theme) => theme.isDark).map((theme) => theme.id)).toEqual(["dark"]);
  });

  test.each(all)("nutrient colours stand out on the surfaces as graphics: $id", (theme) => {
    for (const surface of [theme.background, theme.surface]) {
      assertContrast(theme.protein, surface, 3, theme.id);
      assertContrast(theme.fat, surface, 3, theme.id);
      assertContrast(theme.carbs, surface, 3, theme.id);
    }
    assertContrast(theme.navForeground, theme.navBackground, 4.5, theme.id);
    assertContrast(theme.subtle, theme.background, 4.5, theme.id);
    assertContrast(theme.fabForeground, theme.fabBackground, 4.5, theme.id);
  });

  test.each(all)("diary tile text keeps WCAG contrast: $id", (theme) => {
    const tile = blend(theme.surfaceRaised, theme.surface, 0.55);
    assertContrast(theme.textPrimary, tile, 4.5, theme.id);
    assertContrast(theme.muted, tile, 4.5, theme.id);
    assertContrast(theme.highlight, tile, 4.5, theme.id);
    assertContrast(theme.accent, tile, 4.5, theme.id);
  });

  test.each(all)("the wheel of the diary reads on its plate: $id", (theme) => {
    for (const plate of [theme.wheelPlate, theme.wheelPlateLit]) {
      for (const graphic of [theme.wheelLine, theme.gold, theme.danger, theme.protein, theme.fat, theme.carbs]) {
        assertContrast(graphic, plate, 3, theme.id);
      }
    }
    for (const disk of [theme.wheelDisk, theme.wheelDiskLit]) {
      assertContrast(theme.textPrimary, disk, 4.5, theme.id);
      assertContrast(theme.muted, disk, 4.5, theme.id);
      assertContrast(theme.danger, disk, 4.5, theme.id);
      // the number of the plan done is large text in a gradient of the three golds
      assertContrast(theme.gold, disk, 3, theme.id);
      assertContrast(theme.goldBright, disk, 3, theme.id);
      assertContrast(theme.goldDeep, disk, 3, theme.id);
    }
    for (const nutrient of [theme.protein, theme.fat, theme.carbs]) {
      const zone = theme.isDark ? blend(nutrient, theme.wheelPlate, 0.22) : blend(nutrient, theme.wheelPlateLit, 0.07);
      const bar = blend(theme.wheelLine, theme.surface, theme.isDark ? 0.16 : 0.08);
      assertContrast(nutrient, zone, 3, theme.id);
      assertContrast(nutrient, bar, 3, theme.id);
    }
    // the eaten amounts under the wheel turn gold when the plan is done
    for (const surface of [theme.background, theme.surface]) assertContrast(theme.gold, surface, 4.5, theme.id);
  });

  test("CSS defaults are the default theme", () => {
    const css = readFileSync(new URL("./nutriflow-ui.css", import.meta.url), "utf8");
    const root = /:root\s*\{([^}]*)\}/.exec(css)?.[1];
    expect(root).toBeDefined();
    if (root === undefined) throw new Error("missing :root block");
    const defaults = new Map([...root.matchAll(/(--[a-z-]+):\s*(#[0-9A-Fa-f]{6});/g)]
      .map((match) => [match[1], match[2]]));

    for (const [name, value] of Object.entries(cssVariables(find(defaultId)))) {
      expect(defaults.has(name), `${name} is missing in nutriflow-ui.css`).toBe(true);
      expect(defaults.get(name)?.toLowerCase()).toBe(value.toLowerCase());
    }
  });

  test("themes retain their names and swatch colours", () => {
    expect(all.map(({ id, name, swatchBase, swatchAccent }) => [id, name, swatchBase, swatchAccent])).toEqual([
      ["dark", "Тёмная", "#000000", "#F5F5F7"],
      ["light", "Светлая", "#F2F2F5", "#0B0B0F"],
    ]);
  });

  test("contrast helpers keep the source calculation and midpoint rounding", () => {
    expect(luminance("#000000")).toBe(0);
    expect(luminance("#FFFFFF")).toBe(1);
    expect(contrast("#000000", "#FFFFFF")).toBe(21);
    expect(contrast("#FFFFFF", "#000000")).toBe(21);
    expect(contrast("#123456", "#123456")).toBe(1);
    expect(blend("#000000", "#010305", 0.5)).toBe("#000202");
  });
});
