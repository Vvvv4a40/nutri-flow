import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { ThemeState } from "../lib/themeState";
import { AppUpdates, type UpdateEnvironment } from "../platform/appUpdates";
import { InstallPrompt } from "../platform/installPrompt";
import * as palette from "../theme/palette";
import { UiRoot } from "../ui/UiRoot";
import { SettingsScreen, installHint, versionText } from "./SettingsScreen";
import { UpdateBanner } from "./UpdateBanner";
import { CaptureState, type CaptureStore, type InputDraft, type MealApi } from "../lib/captureState";

beforeEach(() => {
  // jsdom has no modal dialogs; showModal only has to mark the dialog as open
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.open = false;
  };
});

function themes() {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  } as unknown as Storage;
  return { state: new ThemeState(() => storage, vi.fn()), values };
}

function installEvent(outcome: "accepted" | "dismissed") {
  return Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
    prompt: vi.fn(() => Promise.resolve()),
    userChoice: Promise.resolve({ outcome }),
  });
}

function renderSettings(install = new InstallPrompt(), theme = themes().state) {
  render(
    <UiRoot>
      <SettingsScreen themes={theme} install={install} version="1.2.3">
        <p data-testid="extra">extra</p>
      </SettingsScreen>
    </UiRoot>,
  );
}

describe("SettingsScreen", () => {
  test("shows the eight themes with the current one marked and the version at the end", () => {
    renderSettings();

    expect(screen.getAllByTestId(/^settings-theme-/)).toHaveLength(palette.all.length);
    expect(screen.getByTestId(`settings-theme-${palette.defaultId}`).getAttribute("aria-label")).toMatch(/, выбрана$/);
    expect(screen.getByTestId("settings-version").textContent).toBe(versionText("1.2.3"));
    expect(screen.getByTestId("settings-version").textContent).toBe("Версия 1.2.3 · веб");
    expect(screen.getByTestId("extra")).not.toBeNull();
  });

  test("choosing a theme applies and saves it, and the choice is marked", async () => {
    const { state, values } = themes();
    renderSettings(new InstallPrompt(), state);

    fireEvent.click(screen.getByTestId("settings-theme-indigo"));

    await waitFor(() => {
      expect(state.current.id).toBe("indigo");
    });
    expect(values.get("nutriflow.theme")).toBe("indigo");
    expect(screen.getByTestId("settings-theme-indigo").getAttribute("aria-label")).toMatch(/, выбрана$/);
    expect(screen.getByTestId(`settings-theme-${palette.defaultId}`).getAttribute("aria-label")).not.toMatch(/выбрана/);
  });

  test("a browser that offers no installation shows no installation block", () => {
    renderSettings();

    expect(screen.queryByTestId("settings-install")).toBeNull();
    expect(screen.queryByTestId("settings-install-hint")).toBeNull();
  });

  test("an offered installation shows the button, and an accepted one says what to do next", async () => {
    const window = new EventTarget();
    const install = new InstallPrompt();
    install.watch(window);
    renderSettings(install);

    act(() => {
      window.dispatchEvent(installEvent("accepted"));
    });
    fireEvent.click(await screen.findByTestId("settings-install"));

    expect(await screen.findByText("NutriFlow установлен")).not.toBeNull();
    expect(screen.queryByTestId("settings-install")).toBeNull();
  });

  test("a dismissed installation says nothing and leaves no button until the browser offers again", async () => {
    const window = new EventTarget();
    const install = new InstallPrompt();
    install.watch(window);
    renderSettings(install);
    act(() => {
      window.dispatchEvent(installEvent("dismissed"));
    });

    fireEvent.click(await screen.findByTestId("settings-install"));

    await waitFor(() => {
      expect(screen.queryByTestId("settings-install")).toBeNull();
    });
    expect(screen.queryByText("NutriFlow установлен")).toBeNull();
  });

  test("safari on an iphone gets the way through the share sheet", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)");
    renderSettings();

    expect(screen.getByTestId("settings-install-hint").textContent).toBe(installHint);
  });
});

// the calculation and the draft live in memory, so the banner can be tried without a server
class MemoryStore implements CaptureStore {
  draft: string | null = null;
  broken = false;
  readSessionId = () => null;
  writeSessionId = () => undefined;
  readDraft = (): InputDraft | null => (this.draft === null ? null : (JSON.parse(this.draft) as InputDraft));
  writeDraft = (draft: InputDraft | null) => {
    if (this.broken) throw new DOMException("full", "QuotaExceededError");
    this.draft = draft === null ? null : JSON.stringify(draft);
  };
}

function updatesWith(applied: () => void, available: boolean) {
  const environment = {
    navigator: { serviceWorker: undefined },
    document: { visibilityState: "hidden", addEventListener: () => undefined },
    location: { reload: applied },
    setTimeout: () => undefined,
  } as unknown as UpdateEnvironment;
  const updates = new AppUpdates(environment);
  updates.updateAvailable = available;
  return updates;
}

async function renderBanner(updates: AppUpdates, store = new MemoryStore()) {
  const capture = new CaptureState({} as MealApi, store, () => "2026-11-11");
  await capture.load();
  render(
    <UiRoot>
      <UpdateBanner updates={updates} capture={capture} />
    </UiRoot>,
  );
  return { capture, store };
}

describe("UpdateBanner", () => {
  test("the live region is there without a new version, and has no text", async () => {
    await renderBanner(updatesWith(vi.fn(), false));

    expect(screen.getByTestId("update-status").textContent).toBe("");
    expect(screen.queryByTestId("update-apply")).toBeNull();
  });

  test("a waiting version is announced with a button that writes the typed text first and then restarts", async () => {
    const reloaded = vi.fn();
    const { capture, store } = await renderBanner(updatesWith(reloaded, true));
    capture.setText("гречка 150 г");
    const saved = () => JSON.parse(store.draft ?? "null") as unknown;
    store.draft = null;
    expect(saved()).toBeNull();

    expect(screen.getByTestId("update-status").textContent).toContain("Доступна новая версия");
    fireEvent.click(screen.getByTestId("update-apply"));

    await waitFor(() => {
      expect(reloaded).toHaveBeenCalledTimes(1);
    });
    expect(saved()).toMatchObject({ text: "гречка 150 г" });
  });

  test("a saved input that is not read yet is left alone by the update", async () => {
    const reloaded = vi.fn();
    const store = new MemoryStore();
    store.draft = JSON.stringify({ text: "гречка", mealDate: "2026-11-11", purpose: "Diary", sessionId: null });
    const capture = new CaptureState({} as MealApi, store, () => "2026-11-11");
    render(
      <UiRoot>
        <UpdateBanner updates={updatesWith(reloaded, true)} capture={capture} />
      </UiRoot>,
    );

    fireEvent.click(screen.getByTestId("update-apply"));

    await waitFor(() => {
      expect(reloaded).toHaveBeenCalledTimes(1);
    });
    expect(store.draft).toContain("гречка");
  });

  test("text that cannot be saved keeps the old version running and says why", async () => {
    const reloaded = vi.fn();
    // the runner writes the cause of a failed action to the console
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { capture, store } = await renderBanner(updatesWith(reloaded, true));
    store.broken = true;
    capture.setText("гречка 150 г");

    fireEvent.click(screen.getByTestId("update-apply"));

    expect(await screen.findByText(/Не удалось сохранить набранный текст/)).not.toBeNull();
    expect(reloaded).not.toHaveBeenCalled();
  });
});
