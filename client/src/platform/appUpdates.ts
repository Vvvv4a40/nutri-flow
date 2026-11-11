import { Emitter } from "../ui/emitter";

// a worker that never takes over (a newer one replaced it) must not leave the page waiting
const takeoverTimeoutInMilliseconds = 5000;

type WorkerLike = { postMessage: (message: unknown) => void };
type RegistrationLike = {
  waiting: WorkerLike | null;
  installing: { addEventListener: (type: "statechange", listener: () => void) => void } | null;
  addEventListener: (type: "updatefound", listener: () => void) => void;
  update: () => Promise<unknown>;
};
type ContainerLike = {
  controller: unknown;
  register: (url: string, options: { updateViaCache: "none" }) => Promise<RegistrationLike>;
  addEventListener: (type: "controllerchange", listener: () => void) => void;
};

// the part of the page the updates need, so tests can give their own
export type UpdateEnvironment = {
  navigator: { serviceWorker?: ContainerLike | undefined };
  document: { visibilityState: string; addEventListener: (type: "visibilitychange", listener: () => void) => void };
  location: { reload: () => void };
  setTimeout: (callback: () => void, milliseconds: number) => unknown;
};

// the offline worker of the running app (platform.mjs of the blazor client). a new version installs in the background
// and waits; only the user applies it, so it never replaces the page in the middle of work
export class AppUpdates extends Emitter {
  private registration: RegistrationLike | null = null;
  // another window of the app took the new version over: this page still runs the old files under the new worker,
  // whose cache no longer has them, so the page asks to restart
  private takenOver = false;

  updateAvailable = false;

  constructor(private readonly environment: UpdateEnvironment = globalThis) {
    super();
  }

  async start(): Promise<void> {
    const { navigator, document } = this.environment;
    const container = navigator.serviceWorker;
    if (container === undefined) return;
    let registration: RegistrationLike;
    try {
      registration = await container.register("/service-worker.js", { updateViaCache: "none" });
    } catch (error) {
      console.warn("service worker registration failed", error);
      return;
    }

    this.registration = registration;
    const report = () => {
      // a page without a controller has just seen the first worker fill the cache: no older version runs
      const available = this.takenOver || (registration.waiting !== null && Boolean(container.controller));
      if (available !== this.updateAvailable) {
        this.updateAvailable = available;
        this.emit();
      }
    };
    container.addEventListener("controllerchange", () => {
      this.takenOver = true;
      report();
    });
    registration.addEventListener("updatefound", () => {
      registration.installing?.addEventListener("statechange", report);
    });
    report();
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") this.checkForUpdate();
    });
    this.checkForUpdate();
  }

  // rejects without a network; the next return to the app tries again
  checkForUpdate(): void {
    this.registration?.update().catch(() => undefined);
  }

  // never resolves when it works: the page reloads into the new version, and the runner keeps the input blocked until then
  apply(): Promise<never> {
    const { navigator, location, setTimeout } = this.environment;
    const waiting = this.registration?.waiting ?? null;
    let reloading = false;
    const reload = () => {
      if (!reloading) {
        reloading = true;
        location.reload();
      }
    };
    if (waiting === null || navigator.serviceWorker === undefined) {
      reload();
    } else {
      navigator.serviceWorker.addEventListener("controllerchange", reload);
      setTimeout(reload, takeoverTimeoutInMilliseconds);
      waiting.postMessage({ type: "SKIP_WAITING" });
    }

    return new Promise<never>(() => undefined);
  }
}
