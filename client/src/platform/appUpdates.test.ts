import { describe, expect, test, vi } from "vitest";
import { AppUpdates, type UpdateEnvironment } from "./appUpdates";

type Listener = () => void;
type Worker = { postMessage: (message: unknown) => void };

// the service worker api of a page: tests move the registration through its states
function workerPage({ controlled = true, waiting = null as Worker | null } = {}) {
  const containerListeners = new Map<string, Listener[]>();
  const documentListeners: Listener[] = [];
  const registrationListeners = new Map<string, Listener>();
  const register = vi.fn<(url: string, options: { updateViaCache: "none" }) => Promise<unknown>>();
  const page = {
    reloads: 0,
    updates: 0,
    timers: [] as Listener[],
    visibility: "visible",
    register,
    registration: {
      waiting,
      installing: null as { addEventListener: (type: "statechange", listener: Listener) => void } | null,
      addEventListener: (type: string, listener: Listener) => registrationListeners.set(type, listener),
      update: (): Promise<unknown> => {
        page.updates++;
        return Promise.resolve();
      },
    },
    controllerChange: () => {
      containerListeners.get("controllerchange")?.forEach(listener => {
        listener();
      });
    },
    returnToApp: () => {
      documentListeners.forEach(listener => {
        listener();
      });
    },
    install(worker: Worker) {
      const stateListeners: Listener[] = [];
      page.registration.installing = { addEventListener: (_, listener) => stateListeners.push(listener) };
      registrationListeners.get("updatefound")?.();
      page.registration.installing = null;
      page.registration.waiting = worker;
      stateListeners.forEach(listener => {
        listener();
      });
    },
    environment: {
      navigator: {
        serviceWorker: {
          controller: controlled ? {} : null,
          register,
          addEventListener: (type: string, listener: Listener) => containerListeners.set(type, [...(containerListeners.get(type) ?? []), listener]),
        },
      },
      document: {
        get visibilityState() {
          return page.visibility;
        },
        addEventListener: (_: string, listener: Listener) => documentListeners.push(listener),
      },
      location: {
        reload: () => {
          page.reloads++;
        },
      },
      setTimeout: (callback: Listener) => page.timers.push(callback),
    } as unknown as UpdateEnvironment & { navigator: { serviceWorker: unknown } },
  };
  register.mockImplementation(() => Promise.resolve(page.registration));
  return page;
}

function waitingWorker() {
  const messages: unknown[] = [];
  return { messages, postMessage: (message: unknown) => messages.push(message) };
}

describe("AppUpdates", () => {
  test("registers the worker without the http cache for the script", async () => {
    const page = workerPage();
    await new AppUpdates(page.environment).start();

    expect(page.register).toHaveBeenCalledWith("/service-worker.js", { updateViaCache: "none" });
  });

  test("a new version installed while the app runs is reported once", async () => {
    const page = workerPage();
    const updates = new AppUpdates(page.environment);
    const changes = vi.fn();
    updates.subscribe(changes);
    await updates.start();
    expect(updates.updateAvailable).toBe(false);

    page.install(waitingWorker());
    page.install(waitingWorker());

    expect(updates.updateAvailable).toBe(true);
    expect(changes).toHaveBeenCalledTimes(1);
  });

  test("a worker left waiting by the previous visit shows up at once", async () => {
    const updates = new AppUpdates(workerPage({ waiting: waitingWorker() }).environment);
    await updates.start();

    expect(updates.updateAvailable).toBe(true);
  });

  test("the first worker of a page without a controller is not an update", async () => {
    const page = workerPage({ controlled: false });
    const updates = new AppUpdates(page.environment);
    await updates.start();

    page.install(waitingWorker());

    expect(updates.updateAvailable).toBe(false);
  });

  test("the waiting worker takes over only on request and the page then reloads once", async () => {
    const worker = waitingWorker();
    const page = workerPage({ waiting: worker });
    const updates = new AppUpdates(page.environment);
    await updates.start();
    expect(worker.messages).toEqual([]);

    void updates.apply();
    expect(worker.messages).toEqual([{ type: "SKIP_WAITING" }]);
    expect(page.reloads).toBe(0);

    page.controllerChange();
    page.timers[0]?.();
    expect(page.reloads).toBe(1);
  });

  test("the page reloads even when the worker never takes over", async () => {
    const page = workerPage({ waiting: waitingWorker() });
    const updates = new AppUpdates(page.environment);
    await updates.start();

    void updates.apply();
    page.timers[0]?.();

    expect(page.reloads).toBe(1);
  });

  test("a version taken over by another window asks this page to restart, and the restart reloads at once", async () => {
    const page = workerPage();
    const updates = new AppUpdates(page.environment);
    await updates.start();
    expect(updates.updateAvailable).toBe(false);

    page.controllerChange();

    expect(updates.updateAvailable).toBe(true);
    void updates.apply();
    expect(page.reloads).toBe(1);
  });

  test("without a waiting worker applying just reloads", async () => {
    const page = workerPage();
    const updates = new AppUpdates(page.environment);
    await updates.start();

    void updates.apply();

    expect(page.reloads).toBe(1);
  });

  test("applying never resolves, so the input stays blocked until the new version loads", async () => {
    const page = workerPage({ waiting: waitingWorker() });
    const updates = new AppUpdates(page.environment);
    await updates.start();
    const settled = vi.fn();

    void updates.apply().then(settled, settled);
    await new Promise(resolve => setTimeout(resolve, 5));

    expect(settled).not.toHaveBeenCalled();
  });

  test("the app looks for a new version at the start and on every return to it, and no network is not an error", async () => {
    const page = workerPage();
    await new AppUpdates(page.environment).start();
    expect(page.updates).toBe(1);

    page.returnToApp();
    expect(page.updates).toBe(2);

    page.visibility = "hidden";
    page.returnToApp();
    expect(page.updates).toBe(2);

    page.visibility = "visible";
    page.registration.update = () => Promise.reject(new TypeError("Failed to fetch"));
    page.returnToApp();
    await new Promise(resolve => setTimeout(resolve, 0));
  });

  test("a failed registration leaves the app running", async () => {
    const page = workerPage();
    page.register.mockRejectedValue(new DOMException("Denied", "SecurityError"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const updates = new AppUpdates(page.environment);

    await updates.start();

    expect(updates.updateAvailable).toBe(false);
    expect(warn).toHaveBeenCalled();
  });

  test("a browser without service workers does nothing", async () => {
    const environment = { navigator: {} } as unknown as UpdateEnvironment;
    const updates = new AppUpdates(environment);

    await updates.start();
    updates.checkForUpdate();

    expect(updates.updateAvailable).toBe(false);
  });
});
