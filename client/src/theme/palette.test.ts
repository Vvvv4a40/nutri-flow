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
  test("eight themes with the default and fallback", () => {
    expect(all.map((theme) => theme.id)).toEqual(["indigo", "orange", "sand", "terracotta", "mandarin", "taiga", "dark", "light"]);
    expect(defaultId).toBe("terracotta");
    expect(find(null).id).toBe("terracotta");
    expect(find("unknown").id).toBe("terracotta");
    expect(find("taiga").id).toBe("taiga");
    expect(find(undefined)).toBe(find(defaultId));
    expect(find("TAIGA")).toBe(find(defaultId));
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

  test("dark themes are the three with a dark background", () => {
    expect(all.filter((theme) => theme.isDark).map((theme) => theme.id)).toEqual(["indigo", "taiga", "dark"]);
  });

  test.each(all)("diary tile text keeps WCAG contrast: $id", (theme) => {
    const tile = blend(theme.surfaceRaised, theme.surface, 0.55);
    assertContrast(theme.textPrimary, tile, 4.5, theme.id);
    assertContrast(theme.muted, tile, 4.5, theme.id);
    assertContrast(theme.highlight, tile, 4.5, theme.id);
    assertContrast(theme.accent, tile, 4.5, theme.id);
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
      ["indigo", "Индиго и янтарь", "#3D348B", "#F7B801"],
      ["orange", "Оранж и бирюза", "#F4A261", "#2A9D8F"],
      ["sand", "Песок и графит", "#E9C46A", "#264653"],
      ["terracotta", "Терракота и лён", "#EDE2D1", "#A2461F"],
      ["mandarin", "Мандарин и слива", "#FB8B24", "#5F0F40"],
      ["taiga", "Тайга", "#17352A", "#F2A33A"],
      ["dark", "Тёмная", "#0F0F10", "#F3F3F3"],
      ["light", "Светлая", "#FFFFFF", "#111113"],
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
