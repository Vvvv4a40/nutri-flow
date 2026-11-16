import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createQueryClient } from "../api/queryClient";
import { ThemeState } from "../lib/themeState";
import { AppUpdates, type UpdateEnvironment } from "../platform/appUpdates";
import { InstallPrompt } from "../platform/installPrompt";
import * as palette from "../theme/palette";
import { UiRoot } from "../ui/UiRoot";
import { SettingsScreen, installHint, versionText } from "./SettingsScreen";
import { UpdateBanner } from "./UpdateBanner";
import { CaptureState, type CaptureStore, type InputDraft, type MealApi } from "../lib/captureState";

// the recognition card reads its limits and key on every rendering of the settings; a test adds its own answers
function stubFetch(answer: (url: string, init: RequestInit | undefined) => Response | undefined = () => undefined) {
  const fetchMock = vi.fn<typeof fetch>((input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const own = answer(url, init);
    if (own !== undefined) return Promise.resolve(own);
    if (url === "/api/account/ai-usage") return Promise.resolve(Response.json({ usesPersonalKey: false, resetsAtUtc: "2026-11-15T21:00:00Z", items: [] }));
    if (url === "/api/account/groq-key") return Promise.resolve(Response.json({ isAvailable: false, hasKey: false, last4: null, updatedAtUtc: null }));
    return Promise.resolve(new Response(null, { status: 404 }));
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  stubFetch();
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

const account = { id: "0b8f5a9e-7c41-4d2b-9e36-5f1a2c3d4e5f", email: "owner@example.test", isAdmin: false };

function renderSettings(
  install = new InstallPrompt(),
  theme = themes().state,
  onSignOut: () => Promise<void> = () => Promise.resolve(),
  onDeleted: () => void = () => {},
  signedIn = account,
) {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <UiRoot>
        <SettingsScreen themes={theme} install={install} version="1.2.3" account={signedIn} onSignOut={onSignOut} onDeleted={onDeleted}>
          <p data-testid="extra">extra</p>
        </SettingsScreen>
      </UiRoot>
    </QueryClientProvider>,
  );
}

function problem(status: number, code: string): Response {
  return new Response(JSON.stringify({ status, code }), { status, headers: { "Content-Type": "application/problem+json" } });
}

describe("SettingsScreen account", () => {
  test("offers line breaks after the at sign and dots instead of tearing the address", () => {
    renderSettings();

    // owner@example.test: breaks after "@" and after "."
    expect(screen.getByTestId("settings-email").querySelectorAll("wbr")).toHaveLength(2);
  });

  test("shows the address and signs out this device", async () => {
    const onSignOut = vi.fn(() => Promise.resolve());
    renderSettings(undefined, undefined, onSignOut);

    expect(screen.getByTestId("settings-email").textContent).toBe("owner@example.test");
    fireEvent.click(screen.getByTestId("settings-sign-out"));

    await waitFor(() => {
      expect(onSignOut).toHaveBeenCalledOnce();
    });
  });

  test("deleting asks for the password and keeps the account after a wrong one", async () => {
    const deletions = [problem(400, "password_incorrect"), new Response(null, { status: 204 })];
    const fetchMock = stubFetch(url => (url === "/api/account" ? deletions.shift() : undefined));
    const accountCalls = () => fetchMock.mock.calls.filter(([url]) => url === "/api/account");
    const onDeleted = vi.fn();
    renderSettings(undefined, undefined, undefined, onDeleted);

    fireEvent.click(screen.getByTestId("settings-delete-account"));
    expect((await screen.findByTestId("delete-account-question")).textContent).toMatch(/^Удалить аккаунт и дневник\? Это нельзя отменить\./);
    fireEvent.click(screen.getByTestId("delete-account-submit"));
    await waitFor(() => {
      expect(screen.getByText("Введите пароль.")).not.toBeNull();
    });
    expect(accountCalls()).toHaveLength(0);

    fireEvent.change(screen.getByTestId("delete-account-password"), { target: { value: "wrong password" } });
    fireEvent.click(screen.getByTestId("delete-account-submit"));
    await waitFor(() => {
      expect(screen.getByText("Неверный пароль.")).not.toBeNull();
    });
    expect(onDeleted).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId("delete-account-password"), { target: { value: "the right password" } });
    fireEvent.click(screen.getByTestId("delete-account-submit"));
    await waitFor(() => {
      expect(onDeleted).toHaveBeenCalledOnce();
    });
    const [, init] = accountCalls()[1] ?? [];
    expect(init?.method).toBe("DELETE");
    expect(JSON.parse(init?.body as string)).toEqual({ password: "the right password" });
  });
});

describe("SettingsScreen", () => {
  test("shows the eight themes with the current one marked and the version at the end", () => {
    renderSettings();

    expect(screen.getAllByTestId(/^settings-theme-/)).toHaveLength(palette.all.length);
    expect(screen.getByTestId(`settings-theme-${palette.defaultId}`).getAttribute("aria-label")).toMatch(/, выбрана$/);
    expect(screen.getByTestId("settings-version").textContent).toBe(versionText("1.2.3"));
    expect(screen.getByTestId("settings-version").textContent).toBe("Версия 1.2.3 · веб");
    expect(screen.getByTestId("extra")).not.toBeNull();
  });

  test("the administration is offered only to an administrator and opens over the settings", async () => {
    stubFetch(url => (url.startsWith("/api/admin/") ? Response.json({ reported: [], disagreements: [] }) : undefined));
    renderSettings();
    expect(screen.queryByTestId("settings-admin")).toBeNull();
    cleanup();

    renderSettings(undefined, undefined, undefined, undefined, { ...account, isAdmin: true });
    fireEvent.click(screen.getByTestId("settings-admin-open"));

    expect(await screen.findByTestId("admin-review-empty")).not.toBeNull();
    expect(screen.getByTestId("admin-form")).not.toBeNull();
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
