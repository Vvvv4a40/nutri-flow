import { Emitter } from "../ui/emitter";

export type InstallOutcome = "accepted" | "dismissed" | "unavailable";

// the event chrome and edge give before they offer the installation; the browser infobar is replaced by our own button
type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

// the installation offered in the settings (platform.mjs of the blazor client). the event often comes before the app
// has started, so main registers the listeners first and the settings read what was kept
export class InstallPrompt extends Emitter {
  private event: InstallEvent | null = null;

  get canInstall(): boolean {
    return this.event !== null;
  }

  watch(target: EventTarget): void {
    target.addEventListener("beforeinstallprompt", event => {
      event.preventDefault();
      this.event = event as InstallEvent;
      this.emit();
    });
    target.addEventListener("appinstalled", () => {
      this.event = null;
      this.emit();
    });
  }

  // one event shows the browser dialog only once
  async install(): Promise<InstallOutcome> {
    const event = this.event;
    if (event === null) return "unavailable";
    this.event = null;
    this.emit();
    await event.prompt();
    return (await event.userChoice).outcome;
  }
}

export type BrowserInfo = {
  navigator?: { userAgent?: string; maxTouchPoints?: number; standalone?: boolean };
  matchMedia?: (query: string) => { matches: boolean };
};

export function isAppleMobile({ userAgent = "", maxTouchPoints = 0 }: NonNullable<BrowserInfo["navigator"]> = {}): boolean {
  // ipados reports a desktop safari user agent, the touch screen gives it away
  return /\b(iPhone|iPad|iPod)\b/.test(userAgent) || (/\bMacintosh\b/.test(userAgent) && maxTouchPoints > 1);
}

export function isStandalone(environment: BrowserInfo = globalThis): boolean {
  return environment.matchMedia?.("(display-mode: standalone)").matches === true || environment.navigator?.standalone === true;
}

// safari on iphone has no install button for a page, only the share sheet: the settings explain the way
export function needsInstallHint(environment: BrowserInfo = globalThis): boolean {
  return isAppleMobile(environment.navigator) && !isStandalone(environment);
}
