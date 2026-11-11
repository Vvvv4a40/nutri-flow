import { describe, expect, test, vi } from "vitest";
import { ApiException, NetworkError } from "../api/errors";
import { AccountSession, needsReload, type AccountApi } from "./accountSession";
import { serialWrites } from "./serialWrites";
import { accountStore } from "./captureState";
import { readLink } from "./authText";

const account = { id: "user-1", email: "owner@example.test", isAdmin: false };

function api(overrides: Partial<AccountApi> = {}): AccountApi {
  return {
    me: () => Promise.resolve(account),
    login: () => Promise.resolve(account),
    logout: () => Promise.resolve(),
    getSettings: () => Promise.resolve({ theme: "dark", pendingMealSessionId: "session-1" }),
    ...overrides,
  };
}

const unauthorized = new ApiException(401, "unauthorized", null, null, {}, null);

describe("AccountSession", () => {
  test("a valid cookie opens the app with the settings of the account", async () => {
    const session = new AccountSession(api(), vi.fn());
    await session.start();

    expect(session.status).toBe("signed-in");
    expect(session.account).toEqual(account);
    expect(session.settings).toEqual({ theme: "dark", pendingMealSessionId: "session-1" });
  });

  test("no cookie leads to the sign-in, no server to a retry screen", async () => {
    const signedOut = new AccountSession(api({ me: () => Promise.reject(unauthorized) }));
    await signedOut.start();
    expect(signedOut.status).toBe("signed-out");

    const offline = new AccountSession(api({ me: () => Promise.reject(new NetworkError()) }));
    await offline.start();
    expect(offline.status).toBe("unavailable");
    expect(offline.startError).toBeInstanceOf(NetworkError);
  });

  test("failed settings do not keep anyone out", async () => {
    const session = new AccountSession(api({ getSettings: () => Promise.reject(new NetworkError()) }));
    await session.start();

    expect(session.status).toBe("signed-in");
    expect(session.settings).toEqual({ theme: null, pendingMealSessionId: null });
  });

  test("an expired sign-in says so, a sign-out and a deletion do not", async () => {
    const session = new AccountSession(api(), vi.fn());
    await session.start();

    session.expire();
    expect(session.status).toBe("signed-out");
    expect(session.expired).toBe(true);

    await session.signIn("owner@example.test", "a long password");
    expect(session.expired).toBe(false);
    await session.signOut();
    expect(session.account).toBeNull();
    expect(session.expired).toBe(false);
  });

  test("a sign-out the server did not confirm keeps the account, so a reload cannot bring it back", async () => {
    const session = new AccountSession(api({ logout: () => Promise.reject(new NetworkError()) }), vi.fn());
    await session.start();

    await expect(session.signOut()).rejects.toBeInstanceOf(NetworkError);

    expect(session.status).toBe("signed-in");
    expect(session.account).toEqual(account);
  });

  test("tells other tabs about another account and about leaving, not about the same one again", async () => {
    const broadcast = vi.fn();
    const session = new AccountSession(api(), broadcast);

    await session.start();
    await session.signIn("owner@example.test", "a long password");
    await session.signOut();

    expect(broadcast.mock.calls).toEqual([["user-1"], [null]]);
  });

  test("a failed read of the settings is told apart from an account without settings", async () => {
    const failed = new AccountSession(api({ getSettings: () => Promise.reject(new NetworkError()) }), vi.fn());
    await failed.start();
    const empty = new AccountSession(api({ getSettings: () => Promise.resolve({ theme: null, pendingMealSessionId: null }) }), vi.fn());
    await empty.start();

    expect(failed.settingsLoaded).toBe(false);
    expect(empty.settingsLoaded).toBe(true);
  });

  test("a refused password reaches the screen and changes nothing", async () => {
    const refused = new ApiException(401, "invalid_credentials", null, null, {}, null);
    const session = new AccountSession(api({ me: () => Promise.reject(unauthorized), login: () => Promise.reject(refused) }));
    await session.start();

    await expect(session.signIn("owner@example.test", "wrong")).rejects.toBe(refused);
    expect(session.status).toBe("signed-out");
  });
});

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
    keys: () => [...values.keys()],
  } as unknown as Storage;
}

describe("accountStore", () => {
  test("keeps the typed text per account on this device", () => {
    const storage = memoryStorage();
    const first = accountStore("user-1", null, () => Promise.resolve(), () => storage);
    const second = accountStore("user-2", null, () => Promise.resolve(), () => storage);
    first.writeDraft({ text: "гречка 150 г", mealDate: "2026-11-11", purpose: "Diary", sessionId: null });

    expect(first.readDraft()?.text).toBe("гречка 150 г");
    expect(second.readDraft()).toBeNull();
    expect(storage.getItem("nutriflow.user-1.input-draft")).not.toBeNull();
  });

  test("the open calculation comes from the account and goes back to it in order", async () => {
    const saved: (string | null)[] = [];
    let release: () => void = () => {};
    const slow = new Promise<void>(resolve => {
      release = resolve;
    });
    const save = vi.fn((id: string | null) => {
      saved.push(id);
      return saved.length === 1 ? slow : Promise.resolve();
    });
    const store = accountStore("user-1", "session-1", save, memoryStorage);

    expect(store.readSessionId()).toBe("session-1");
    store.writeSessionId("session-1");
    store.writeSessionId("session-2");
    store.writeSessionId(null);
    expect(store.readSessionId()).toBeNull();
    await Promise.resolve();
    expect(saved).toEqual(["session-2"]);

    release();
    await vi.waitFor(() => {
      expect(saved).toEqual(["session-2", null]);
    });
  });

  test("after the sign-in ends nothing more goes to the server, not even a queued write", async () => {
    let release: () => void = () => {};
    const slow = new Promise<void>(resolve => {
      release = resolve;
    });
    const save = vi.fn<(id: string | null) => Promise<void>>().mockReturnValueOnce(slow).mockResolvedValue();
    const store = accountStore("user-1", null, save, memoryStorage);

    store.writeSessionId("session-1");
    await vi.waitFor(() => {
      expect(save).toHaveBeenCalledOnce();
    });
    store.writeSessionId(null);
    store.close();
    store.writeSessionId("session-2");
    release();
    await Promise.resolve();
    await Promise.resolve();

    expect(save.mock.calls).toEqual([["session-1"]]);
  });

  test("a failed save does not stop the next one", async () => {
    const save = vi.fn<(id: string | null) => Promise<void>>().mockRejectedValueOnce(new NetworkError()).mockResolvedValue();
    const store = accountStore("user-1", null, save, memoryStorage);

    store.writeSessionId("session-1");
    store.writeSessionId("session-2");

    await vi.waitFor(() => {
      expect(save).toHaveBeenLastCalledWith("session-2");
    });
  });
});

describe("readLink", () => {
  test("reads the account and the token of an email link", () => {
    expect(readLink("/confirm-email", "?user=abc&token=t_1-2")).toEqual({ kind: "confirm", userId: "abc", token: "t_1-2" });
    expect(readLink("/reset-password", "?user=abc&token=x")).toEqual({ kind: "reset", userId: "abc", token: "x" });
    expect(readLink("/reset-password", "")).toEqual({ kind: "reset", userId: "", token: "" });
    expect(readLink("/", "?user=abc&token=x")).toBeNull();
  });
});

describe("needsReload", () => {
  test("reloads a tab whose account changed in another tab", () => {
    const change = (accountId: string | null) => JSON.stringify({ accountId, at: 1 });

    expect(needsReload("user-1", change("user-2"))).toBe(true);
    expect(needsReload("user-1", change(null))).toBe(true);
    expect(needsReload(null, change("user-1"))).toBe(true);
    expect(needsReload("user-1", change("user-1"))).toBe(false);
    expect(needsReload("user-1", null)).toBe(false);
    expect(needsReload("user-1", "not json")).toBe(false);
  });
});

describe("serialWrites", () => {
  test("a later value is written after the earlier one even when the earlier one is slow", async () => {
    const written: string[] = [];
    let release: () => void = () => {};
    const slow = new Promise<void>(resolve => {
      release = resolve;
    });
    const save = serialWrites((value: string) => {
      if (value === "indigo") return slow.then(() => void written.push(value));
      written.push(value);
      return Promise.resolve();
    });

    save("indigo");
    save("taiga");
    await Promise.resolve();
    expect(written).toEqual([]);
    release();

    await vi.waitFor(() => {
      expect(written).toEqual(["indigo", "taiga"]);
    });
  });

  test("a failed write does not stop the next", async () => {
    const write = vi.fn<(value: string) => Promise<void>>().mockRejectedValueOnce(new NetworkError()).mockResolvedValue();
    const save = serialWrites(write);

    save("a");
    save("b");

    await vi.waitFor(() => {
      expect(write).toHaveBeenLastCalledWith("b");
    });
  });
});
