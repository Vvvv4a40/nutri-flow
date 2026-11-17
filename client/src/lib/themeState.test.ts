import { describe, expect, test, vi } from "vitest";
import * as palette from "../theme/palette";
import { ThemeState } from "./themeState";

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    storage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    } as unknown as Storage,
  };
}

describe("ThemeState", () => {
  test("starts with the default theme when nothing is saved", () => {
    const apply = vi.fn();
    const themes = new ThemeState(() => memoryStorage().storage, apply);

    themes.start();

    expect(themes.current.id).toBe(palette.defaultId);
    expect(apply).toHaveBeenCalledWith(themes.current);
  });

  test("starts with the saved theme, an unknown saved name falls back to the default", () => {
    expect(new ThemeState(() => memoryStorage({ "nutriflow.theme": "light" }).storage, vi.fn()).current.id).toBe("light");
    expect(new ThemeState(() => memoryStorage({ "nutriflow.theme": "gone" }).storage, vi.fn()).current.id).toBe(palette.defaultId);
  });

  test("a chosen theme is applied, saved and reported once", () => {
    const { storage, values } = memoryStorage();
    const apply = vi.fn();
    const themes = new ThemeState(() => storage, apply);
    const changes = vi.fn();
    themes.subscribe(changes);

    themes.select("light");
    themes.select("light");

    expect(themes.current.id).toBe("light");
    expect(values.get("nutriflow.theme")).toBe("light");
    expect(apply).toHaveBeenCalledTimes(1);
    expect(changes).toHaveBeenCalledTimes(1);
  });

  test("blocked storage does not stop the theme from changing for this visit", () => {
    const blocked = (): Storage => {
      throw new DOMException("Denied", "SecurityError");
    };
    const themes = new ThemeState(blocked, vi.fn());

    themes.select("light");

    expect(themes.current.id).toBe("light");
  });

  test("a choice of the user goes to the account, a theme from the account does not go back", () => {
    const { storage, values } = memoryStorage();
    const themes = new ThemeState(() => storage, vi.fn());
    const send = vi.fn();
    themes.sendChoicesTo(send);

    themes.adopt("light");
    themes.select("dark");
    themes.sendChoicesTo(null);
    themes.select("light");

    expect(send.mock.calls).toEqual([["dark"]]);
    expect(values.get("nutriflow.theme")).toBe("light");
  });
});
