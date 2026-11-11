import { applyTheme } from "../theme/applyTheme";
import * as palette from "../theme/palette";
import { Emitter } from "../ui/emitter";

const themeKey = "nutriflow.theme";

// the chosen theme (ThemeManager of the blazor client). until the accounts exist it lives in this browser;
// the account settings take it over with the sign-in
export class ThemeState extends Emitter {
  current: palette.ThemePalette;

  constructor(
    private readonly storage: () => Storage = () => localStorage,
    private readonly apply: (theme: palette.ThemePalette) => void = applyTheme,
  ) {
    super();
    this.current = palette.find(this.read());
  }

  // paints the saved theme; main calls it before the first render, so the page never flashes the default one
  start(): void {
    this.apply(this.current);
  }

  select(id: string): void {
    const theme = palette.find(id);
    if (theme === this.current) return;
    this.current = theme;
    this.apply(theme);
    try {
      this.storage().setItem(themeKey, theme.id);
    } catch {
      // the theme stays for this visit; the next one starts with the saved or the default theme
    }

    this.emit();
  }

  private read(): string | null {
    try {
      return this.storage().getItem(themeKey);
    } catch {
      return null;
    }
  }
}
