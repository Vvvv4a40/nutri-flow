import { Emitter } from "./emitter";

export type DialogButtonRole = "default" | "primary" | "destructive";

// key: the answer for a choice named by the user, so a name cannot pass for another button
export type DialogButton = { text: string; role: DialogButtonRole; key?: string; current?: boolean };

export type DialogRequest = {
  // stays the same while the request waits or is shown, so a dialog queued behind it does not open it again
  readonly id: number;
  readonly title: string;
  readonly message: string | null;
  readonly buttons: readonly DialogButton[];
  readonly cancel: string;
  // an action sheet slides up from the bottom; an alert sits in the middle
  readonly sheet: boolean;
  readonly complete: (answer: string | null) => void;
};

// alerts, confirmations and action sheets in place of the system dialogs of the android app; DialogHost shows them
// one at a time
export class DialogService extends Emitter {
  private readonly queue: DialogRequest[] = [];
  private nextId = 0;

  get current(): DialogRequest | null {
    return this.queue[0] ?? null;
  }

  // destructive: the accept button takes the danger colour, as «Удалить» does in the action sheet before it
  async confirm(title: string, message: string, accept: string, cancel: string, destructive = false): Promise<boolean> {
    const answer = await this.show(title, message, [{ text: accept, role: destructive ? "destructive" : "primary" }], cancel, false);
    return answer === accept;
  }

  async alert(title: string, message: string, cancel: string): Promise<void> {
    await this.show(title, message, [], cancel, false);
  }

  // the answer is the text of the chosen button, or null for cancel
  choose(title: string, cancel: string, destruction: string | null, ...buttons: string[]): Promise<string | null> {
    const choices: DialogButton[] = buttons.map(text => ({ text, role: "default" }));
    if (destruction !== null) choices.push({ text: destruction, role: "destructive" });
    return this.show(title, null, choices, cancel, true);
  }

  // the answer is the key of the button when it has one
  chooseFrom(title: string, cancel: string, choices: readonly DialogButton[]): Promise<string | null> {
    return this.show(title, null, choices, cancel, true);
  }

  resolve(request: DialogRequest, answer: string | null): void {
    if (this.current !== request) return;
    this.queue.shift();
    request.complete(answer);
    this.emit();
  }

  private show(
    title: string,
    message: string | null,
    buttons: readonly DialogButton[],
    cancel: string,
    sheet: boolean,
  ): Promise<string | null> {
    return new Promise(resolve => {
      this.queue.push({ id: ++this.nextId, title, message, buttons, cancel, sheet, complete: resolve });
      this.emit();
    });
  }
}
