import { describe, expect, test } from "vitest";
import { applyTheme } from "./applyTheme";
import { all, cssVariables, find } from "./palette";

describe("applyTheme", () => {
  test.each(all)("applies every CSS variable and browser attribute: $id", (theme) => {
    const root = document.createElement("div");
    const meta = document.createElement("meta");
    applyTheme(theme, root, meta);

    for (const [name, value] of Object.entries(cssVariables(theme))) {
      expect(root.style.getPropertyValue(name)).toBe(value);
    }
    expect(root.dataset.theme).toBe(theme.id);
    expect(root.hasAttribute("data-flat-nav")).toBe(theme.navBackground === theme.background);
    if (theme.navBackground === theme.background) expect(root.dataset.flatNav).toBe("");
    expect(root.style.colorScheme).toBe(theme.isDark ? "dark" : "light");
    expect(meta.getAttribute("content")).toBe(theme.background);
  });

  test("switching from flat navigation removes its attribute and updates the scheme", () => {
    const root = document.createElement("div");
    const meta = document.createElement("meta");
    applyTheme(find("dark"), root, meta);
    expect(root.dataset.flatNav).toBe("");
    expect(root.style.colorScheme).toBe("dark");

    // both themes have a flat navigation now, so a tinted one is made up to keep the other branch covered
    const theme = { ...find("light"), id: "tinted", navBackground: "#A2461F" };
    applyTheme(theme, root, meta);
    expect(root.hasAttribute("data-flat-nav")).toBe(false);
    expect(root.dataset.theme).toBe(theme.id);
    expect(root.style.colorScheme).toBe("light");
    expect(meta.getAttribute("content")).toBe(theme.background);
    for (const [name, value] of Object.entries(cssVariables(theme))) {
      expect(root.style.getPropertyValue(name)).toBe(value);
    }
  });

  test("uses the document root and theme-color meta by default", () => {
    const root = document.documentElement;
    const originalAttributes = [...root.attributes].map(({ name, value }) => [name, value] as const);
    const existingMeta = document.querySelector("meta[name=theme-color]");
    const originalContent = existingMeta?.getAttribute("content");
    const meta = existingMeta ?? document.createElement("meta");
    meta.setAttribute("name", "theme-color");
    if (existingMeta === null) document.head.append(meta);
    try {
      const theme = find("dark");
      applyTheme(theme);
      expect(root.dataset.theme).toBe("dark");
      expect(root.style.getPropertyValue("--background")).toBe(theme.background);
      expect(root.style.colorScheme).toBe("dark");
      expect(meta.getAttribute("content")).toBe(theme.background);
    } finally {
      for (const attribute of [...root.attributes]) root.removeAttribute(attribute.name);
      for (const [name, value] of originalAttributes) root.setAttribute(name, value);
      if (existingMeta === null) meta.remove();
      else if (originalContent === null || originalContent === undefined) meta.removeAttribute("content");
      else meta.setAttribute("content", originalContent);
    }
  });

  test("can apply a theme without a meta element", () => {
    const root = document.createElement("div");
    applyTheme(find("light"), root, null);
    expect(root.dataset.theme).toBe("light");
    expect(root.dataset.flatNav).toBe("");
    expect(root.style.colorScheme).toBe("light");
  });
});
