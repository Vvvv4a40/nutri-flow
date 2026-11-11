import { describe, expect, test, vi } from "vitest";
import { InstallPrompt, isAppleMobile, isStandalone, needsInstallHint } from "./installPrompt";

function installEvent(outcome: "accepted" | "dismissed" = "accepted") {
  const event = new Event("beforeinstallprompt", { cancelable: true });
  return Object.assign(event, { prompt: vi.fn(() => Promise.resolve()), userChoice: Promise.resolve({ outcome }) });
}

describe("InstallPrompt", () => {
  test("the prompt is kept instead of the browser infobar and reported", () => {
    const window = new EventTarget();
    const prompt = new InstallPrompt();
    const changes = vi.fn();
    prompt.subscribe(changes);
    prompt.watch(window);
    expect(prompt.canInstall).toBe(false);

    const event = installEvent();
    window.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(prompt.canInstall).toBe(true);
    expect(changes).toHaveBeenCalledTimes(1);
  });

  test("installing shows the browser dialog once and returns its outcome", async () => {
    const window = new EventTarget();
    const prompt = new InstallPrompt();
    prompt.watch(window);
    const event = installEvent("dismissed");
    window.dispatchEvent(event);

    expect(await prompt.install()).toBe("dismissed");
    expect(await prompt.install()).toBe("unavailable");
    expect(event.prompt).toHaveBeenCalledTimes(1);
    expect(prompt.canInstall).toBe(false);
  });

  test("an installed app hides the install button", () => {
    const window = new EventTarget();
    const prompt = new InstallPrompt();
    prompt.watch(window);
    window.dispatchEvent(installEvent());

    window.dispatchEvent(new Event("appinstalled"));

    expect(prompt.canInstall).toBe(false);
  });
});

describe("the hint for safari", () => {
  const iphone = { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)" };

  test("iphone, ipad and ipados are apple mobile, a computer is not", () => {
    expect(isAppleMobile(iphone)).toBe(true);
    expect(isAppleMobile({ userAgent: "Mozilla/5.0 (iPad; CPU OS 26_0 like Mac OS X)" })).toBe(true);
    expect(isAppleMobile({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 5 })).toBe(true);
    expect(isAppleMobile({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" })).toBe(false);
    expect(isAppleMobile({ userAgent: "Mozilla/5.0 (Linux; Android 15) Chrome/146.0" })).toBe(false);
    expect(isAppleMobile()).toBe(false);
  });

  test("the installed app is recognised by the display mode or by the safari flag", () => {
    expect(isStandalone({ matchMedia: () => ({ matches: true }) })).toBe(true);
    expect(isStandalone({ navigator: { standalone: true }, matchMedia: () => ({ matches: false }) })).toBe(true);
    expect(isStandalone({ navigator: {}, matchMedia: () => ({ matches: false }) })).toBe(false);
    expect(isStandalone({})).toBe(false);
  });

  test("only a browser tab on an iphone gets the hint", () => {
    expect(needsInstallHint({ navigator: iphone, matchMedia: () => ({ matches: false }) })).toBe(true);
    expect(needsInstallHint({ navigator: { ...iphone, standalone: true } })).toBe(false);
    expect(needsInstallHint({ navigator: { userAgent: "Mozilla/5.0 Chrome/146.0" } })).toBe(false);
  });
});
