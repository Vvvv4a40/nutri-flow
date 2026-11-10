import { act, render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { ActionRunner } from "./actionRunner";
import { BackStack } from "./backStack";
import { DialogService } from "./dialogs";
import { UiRoot } from "./UiRoot";

function setup() {
  // jsdom has no modal dialogs; showModal only has to mark the dialog as open
  const showModal = vi.fn(function (this: HTMLDialogElement) {
    this.open = true;
  });
  HTMLDialogElement.prototype.showModal = showModal;
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.open = false;
  });
  const history = { push: vi.fn(), back: vi.fn() };
  const dialogs = new DialogService();
  const runner = new ActionRunner(dialogs);
  const back = new BackStack(history, () => runner.isBusy);
  render(
    <UiRoot services={{ dialogs, runner, back }}>
      <p>Дневник</p>
    </UiRoot>,
  );
  return { dialogs, history, showModal };
}

describe("DialogHost", () => {
  test("a dialog queued behind the shown one does not open it again", async () => {
    const { dialogs, history, showModal } = setup();

    await act(async () => {
      void dialogs.alert("Первое", "Текст", "Понятно");
      await Promise.resolve();
    });
    const shown = screen.getByTestId("dialog");
    await act(async () => {
      void dialogs.alert("Второе", "Текст", "Понятно");
      await Promise.resolve();
    });

    expect(screen.getByTestId("dialog")).toBe(shown);
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(history.push).toHaveBeenCalledTimes(1);
    expect(history.back).not.toHaveBeenCalled();
  });
});
