import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { ActionRunner } from "../ui/actionRunner";
import { BackStack } from "../ui/backStack";
import { DialogService } from "../ui/dialogs";
import { UiRoot } from "../ui/UiRoot";
import { AppShell, type ShellTab } from "./AppShell";

function shell(selected: ShellTab, onSelect: (tab: ShellTab) => void) {
  const history = { push: vi.fn(), back: vi.fn() };
  const dialogs = new DialogService();
  const runner = new ActionRunner(dialogs);
  const services = { dialogs, runner, back: new BackStack(history, () => runner.isBusy) };
  render(
    <UiRoot services={services}>
      <AppShell title="Заголовок" userName="Анна" selected={selected} onSelect={onSelect} />
    </UiRoot>,
  );
}

describe("AppShell avatar", () => {
  test("opens the settings from any other section", () => {
    const onSelect = vi.fn();
    shell("diary", onSelect);
    fireEvent.click(screen.getByRole("button", { name: "Аккаунт: Анна" }));
    expect(onSelect).toHaveBeenCalledWith("settings");
  });

  test("is only a mark of the account on the settings themselves", () => {
    shell("settings", vi.fn());
    expect(screen.queryByRole("button", { name: "Аккаунт: Анна" })).toBeNull();
    expect(screen.getByRole("img", { name: "Аккаунт: Анна" })).not.toBeNull();
  });
});
