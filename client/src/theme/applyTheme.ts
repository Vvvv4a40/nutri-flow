import { cssVariables } from "./palette";
import type { ThemePalette } from "./palette";

export function applyTheme(
  theme: ThemePalette,
  root: HTMLElement = document.documentElement,
  meta: Element | null = document.querySelector("meta[name=theme-color]"),
): void {
  for (const [name, value] of Object.entries(cssVariables(theme))) root.style.setProperty(name, value);
  root.dataset.theme = theme.id;
  if (theme.navBackground === theme.background) root.dataset.flatNav = "";
  else delete root.dataset.flatNav;
  root.style.colorScheme = theme.isDark ? "dark" : "light";
  meta?.setAttribute("content", theme.background);
}
