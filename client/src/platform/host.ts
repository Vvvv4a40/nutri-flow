import { ThemeState } from "../lib/themeState";
import { AppUpdates } from "./appUpdates";
import { InstallPrompt } from "./installPrompt";

// what the app takes from the browser: the theme, the installation offer and the offline worker
export type AppHost = { themes: ThemeState; install: InstallPrompt; updates: AppUpdates };

export function createAppHost(): AppHost {
  const host = { themes: new ThemeState(), install: new InstallPrompt(), updates: new AppUpdates() };
  host.themes.start();
  host.install.watch(window);
  return host;
}

// the worker registers after the page has loaded, so installing its files does not compete with the first screen;
// a development server has no built worker
export function startUpdates(host: AppHost): void {
  if (!import.meta.env.PROD) return;
  const start = () => {
    void host.updates.start();
  };
  if (document.readyState === "complete") start();
  else window.addEventListener("load", start, { once: true });
}
