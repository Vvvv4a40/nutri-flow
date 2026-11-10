import { describeError } from "./describeError";
import type { DialogButton, DialogService } from "./dialogs";
import { Emitter } from "./emitter";

// waits for the delay unless the signal aborts first; a fired timer that ignores the abort is dropped by the runner
export type ActivityDelay = (signal: AbortSignal) => Promise<void>;

const spinnerDelay: ActivityDelay = signal =>
  new Promise(resolve => {
    const timer = setTimeout(resolve, 250);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
    });
  });

// runs one user action at a time: a transparent layer blocks input instead of disabling controls, the spinner appears
// only for slow work and hides behind dialogs, and long network steps report progress on the button that started them
export class ActionRunner extends Emitter {
  private delay: AbortController | null = null;
  private dialogsOpen = 0;

  isBusy = false;
  showsActivity = false;
  progressKey: string | null = null;
  progressText: string | null = null;
  // the live region of UiRoot reads it; every call is a new message, even with the same text
  announcement: string | null = null;
  announcementNumber = 0;

  constructor(
    private readonly dialogs: DialogService,
    private readonly activityDelay: ActivityDelay = spinnerDelay,
    private readonly log: (error: unknown) => void = error => {
      console.error(error);
    },
  ) {
    super();
  }

  async run(action: () => Promise<void> | void): Promise<void> {
    if (this.isBusy) return;

    this.isBusy = true;
    this.emit();
    this.startDelay();
    let failure: { error: unknown } | null = null;
    try {
      await action();
    } catch (error) {
      // the dialog shows a next step only; the cause stays for the browser console
      this.log(error);
      failure = { error };
    } finally {
      this.stopActivity();
      this.progressKey = null;
      this.progressText = null;
      this.isBusy = false;
      this.emit();
    }

    if (failure !== null) await this.alert("Не удалось выполнить действие", describeError(failure.error), "Понятно");
  }

  // the button whose progressKey matches shows the text, and screen readers hear it through the live region of UiRoot
  showProgress(key: string, text: string): void {
    this.progressKey = key;
    this.progressText = text;
    this.emit();
  }

  // for a change screen readers would miss, like an error on the field that already has the focus
  announce(text: string): void {
    if (text.trim() === "") throw new Error("An announcement needs text.");
    this.announcement = text;
    this.announcementNumber++;
    this.emit();
  }

  confirm(title: string, message: string, accept: string, cancel: string, destructive = false): Promise<boolean> {
    return this.withDialog(() => this.dialogs.confirm(title, message, accept, cancel, destructive));
  }

  alert(title: string, message: string, cancel: string): Promise<void> {
    return this.withDialog(() => this.dialogs.alert(title, message, cancel));
  }

  choose(title: string, cancel: string, destruction: string | null, ...buttons: string[]): Promise<string | null> {
    return this.withDialog(() => this.dialogs.choose(title, cancel, destruction, ...buttons));
  }

  chooseFrom(title: string, cancel: string, choices: readonly DialogButton[]): Promise<string | null> {
    return this.withDialog(() => this.dialogs.chooseFrom(title, cancel, choices));
  }

  private async withDialog<T>(show: () => Promise<T>): Promise<T> {
    this.dialogsOpen++;
    this.stopActivity();
    try {
      return await show();
    } finally {
      this.dialogsOpen--;
      if (this.isBusy && this.dialogsOpen === 0) this.startDelay();
    }
  }

  private startDelay(): void {
    this.delay?.abort();
    const delay = new AbortController();
    this.delay = delay;
    void this.showActivity(delay.signal);
  }

  private async showActivity(signal: AbortSignal): Promise<void> {
    try {
      await this.activityDelay(signal);
    } catch {
      return;
    }

    // the delay can finish just before the action completes, so the late continuation must not resurrect the spinner
    if (signal.aborted || !this.isBusy || this.dialogsOpen > 0) return;
    this.showsActivity = true;
    this.emit();
  }

  private stopActivity(): void {
    this.delay?.abort();
    this.delay = null;
    if (this.showsActivity) {
      this.showsActivity = false;
      this.emit();
    }
  }
}
