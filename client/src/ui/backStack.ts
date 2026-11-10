type Layer = {
  readonly onBack: () => Promise<void> | void;
  readonly closesWhileBusy: boolean;
  readonly canLeave: (() => Promise<boolean>) | null;
};

export type BackLayer = { remove: () => Promise<void> };

export type HistoryPort = {
  push: () => void;
  back: () => void;
};

// a browser step back finishes later with popstate; a push before that would cancel it and shift every entry
const stepTimeoutMs = 1000;

// layers the system back closes - forms, dialogs, sections other than the diary - each own one browser history entry.
// back from the phone, the browser or a back control in the app all become popstate, and the top layer closes there
export class BackStack {
  private readonly layers: Layer[] = [];
  private ignoredSteps = 0;
  private stepPending = false;
  private step: { promise: Promise<void>; done: () => void; finished: boolean } | null = null;
  // steps back run one at a time: two history.back() calls in a row may reach the page as one popstate, and the count
  // of ignored steps would then swallow a real back later
  private steps: Promise<void> = Promise.resolve();

  constructor(
    private readonly history: HistoryPort,
    private readonly isBusy: () => boolean,
  ) {}

  get depth(): number {
    return this.layers.length;
  }

  // closesWhileBusy: a dialog shown by a running action can be dismissed, a form under a running action cannot.
  // canLeave: a layer with unsaved work asks first; false keeps it open.
  // bottom: the section layer of the shell lies under every form and dialog even when react runs the effects of a form
  // inside the shell before the effect of the shell itself
  async push(
    onBack: () => Promise<void> | void,
    options: { closesWhileBusy?: boolean; canLeave?: () => Promise<boolean>; bottom?: boolean } = {},
  ): Promise<BackLayer> {
    const layer: Layer = { onBack, closesWhileBusy: options.closesWhileBusy ?? false, canLeave: options.canLeave ?? null };
    if (options.bottom === true) this.layers.unshift(layer);
    else this.layers.push(layer);
    await this.steps;
    await this.waitForStep();
    this.history.push();
    return { remove: () => this.remove(layer) };
  }

  // a back control inside the app: the browser takes the step and popstate closes the layer
  back(): void {
    if (this.layers.length === 0 || this.stepPending) return;
    this.stepPending = true;
    void this.queueStep();
  }

  async onPopState(): Promise<void> {
    this.stepPending = false;
    if (this.step !== null) {
      this.step.finished = true;
      this.step.done();
    }

    if (this.ignoredSteps > 0) {
      this.ignoredSteps--;
      return;
    }

    const top = this.layers.at(-1);
    if (top === undefined) return;

    if (this.isBusy() && !top.closesWhileBusy) {
      // the running action keeps its screen, so the entry the browser removed comes back
      this.history.push();
      return;
    }

    if (top.canLeave !== null && !(await top.canLeave())) {
      // the question was a dialog layer of its own; its entry has to be gone before this one comes back
      await this.waitForStep();
      this.history.push();
      return;
    }

    this.layers.splice(this.layers.indexOf(top), 1);
    await top.onBack();
  }

  // a layer the app closed itself (a saved form, a chosen dialog button) gives back its entry without its back action
  private async remove(layer: Layer): Promise<void> {
    const index = this.layers.indexOf(layer);
    if (index < 0) return;
    this.layers.splice(index, 1);
    this.ignoredSteps++;
    return this.queueStep();
  }

  private queueStep(): Promise<void> {
    this.steps = this.steps
      .then(() => this.waitForStep())
      .then(() => {
        this.stepBack();
      });
    return this.steps;
  }

  private stepBack(): void {
    let done = () => {};
    const promise = new Promise<void>(resolve => {
      done = resolve;
    });
    this.step = { promise, done, finished: false };
    this.history.back();
  }

  // the timeout keeps the app usable if a browser never reports the step
  private async waitForStep(): Promise<void> {
    const step = this.step;
    if (step === null || step.finished) return;
    await Promise.race([step.promise, new Promise(resolve => setTimeout(resolve, stepTimeoutMs))]);
  }
}

export function browserHistory(history: History = globalThis.history): HistoryPort {
  return {
    push: () => {
      history.pushState({ nutriflow: true }, "");
    },
    back: () => {
      history.back();
    },
  };
}
