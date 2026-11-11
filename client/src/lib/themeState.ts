import { applyTheme } from "../theme/applyTheme";
import * as palette from "../theme/palette";
import { Emitter } from "../ui/emitter";

const themeKey = "nutriflow.theme";

// the chosen theme (ThemeManager of the blazor client). the account keeps it for all its devices; this browser keeps
// a copy, so the next start paints it before the server answers
export class ThemeState extends Emitter {
  current: palette.ThemePalette;
  // set while someone is signed in: a choice of the user goes to the account
  private onSelect: ((id: string) => void) | null = null;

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
    if (!this.show(id)) return;
    this.onSelect?.(this.current.id);
  }

  sendChoicesTo(handler: ((id: string) => void) | null): void {
    this.onSelect = handler;
  }

  // the theme the account already has: shown and remembered here, not sent back
  adopt(id: string): void {
    this.show(id);
  }

  private show(id: string): boolean {
    const theme = palette.find(id);
    if (theme === this.current) return false;
    this.current = theme;
    this.apply(theme);
    try {
      this.storage().setItem(themeKey, theme.id);
    } catch {
      // the theme stays for this visit; the next one starts with the saved or the default theme
    }

    this.emit();
    return true;
  }

  private read(): string | null {
    try {
      return this.storage().getItem(themeKey);
    } catch {
      return null;
    }
  }
}
