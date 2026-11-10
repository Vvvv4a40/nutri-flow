import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, test, vi } from "vitest";
import { ActionRunner } from "../ui/actionRunner";
import { BackStack } from "../ui/backStack";
import { DialogService } from "../ui/dialogs";
import { UiRoot } from "../ui/UiRoot";
import { FormPage } from "./FormPage";

async function setup(canLeave?: () => Promise<boolean>) {
  const history = { push: vi.fn(), back: vi.fn() };
  const dialogs = new DialogService();
  const runner = new ActionRunner(dialogs);
  const services = { dialogs, runner, back: new BackStack(history, () => runner.isBusy) };
  const onClose = vi.fn();

  function Owner() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => {
          setOpen(true);
        }}>
          Открыть форму
        </button>
        {open && (
          <FormPage
            title="Продукт"
            canLeave={canLeave}
            onClose={() => {
              onClose();
              setOpen(false);
            }}
          >
            <button type="button" onClick={() => {
              setOpen(false);
            }}>
              Сохранить
            </button>
          </FormPage>
        )}
      </>
    );
  }

  render(
    <UiRoot services={services}>
      <Owner />
    </UiRoot>,
  );
  const opener = screen.getByRole("button", { name: "Открыть форму" });
  opener.focus();
  await act(async () => {
    fireEvent.click(opener);
    await Promise.resolve();
  });
  return { history, services, onClose, opener };
}

describe("FormPage", () => {
  test("the heading takes focus, outside content becomes inert and one history entry is pushed", async () => {
    const { history, opener } = await setup();

    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Продукт" }));
    expect(opener.inert).toBe(true);
    expect(history.push).toHaveBeenCalledTimes(1);
    expect(history.back).not.toHaveBeenCalled();
  });

  test.each(["Escape", "back button"])("%s takes one history step and popstate closes the form", async control => {
    const { history, services, onClose, opener } = await setup();

    await act(async () => {
      if (control === "Escape") {
        fireEvent.keyDown(screen.getByRole("heading", { level: 1 }), { key: "Escape" });
      } else {
        const backButton = screen.getByTestId("form-back");
        expect(backButton.getAttribute("aria-label")).toBe("Назад");
        fireEvent.click(backButton);
      }
      await Promise.resolve();
    });

    expect(history.back).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "Продукт" })).not.toBeNull();

    await act(async () => {
      await services.back.onPopState();
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog", { name: "Продукт" })).toBeNull();
    expect(opener.inert).toBe(false);
    expect(document.activeElement).toBe(opener);
    expect(history.back).toHaveBeenCalledTimes(1);
    expect(history.push).toHaveBeenCalledTimes(1);
  });

  test("system popstate calls onClose and restores the opener after the owner removes the form", async () => {
    const { history, services, onClose, opener } = await setup();

    await act(async () => {
      await services.back.onPopState();
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog", { name: "Продукт" })).toBeNull();
    expect(opener.inert).toBe(false);
    expect(document.activeElement).toBe(opener);
    expect(history.back).not.toHaveBeenCalled();
  });

  test("a form removed by its owner gives its history entry back once", async () => {
    const { history, services, onClose, opener } = await setup();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
      await Promise.resolve();
    });

    expect(screen.queryByRole("dialog", { name: "Продукт" })).toBeNull();
    expect(history.back).toHaveBeenCalledTimes(1);
    expect(opener.inert).toBe(false);
    expect(document.activeElement).toBe(opener);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      await services.back.onPopState();
    });

    expect(onClose).not.toHaveBeenCalled();
    expect(history.back).toHaveBeenCalledTimes(1);
    expect(history.push).toHaveBeenCalledTimes(1);
  });

  test("canLeave returning false keeps the form open and restores its history entry", async () => {
    const canLeave = vi.fn().mockResolvedValue(false);
    const { history, services, onClose, opener } = await setup(canLeave);
    const form = screen.getByRole("dialog", { name: "Продукт" });

    await act(async () => {
      await services.back.onPopState();
    });

    expect(canLeave).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Продукт" })).toBe(form);
    expect(opener.inert).toBe(true);
    expect(history.push).toHaveBeenCalledTimes(2);
    expect(history.back).not.toHaveBeenCalled();
  });
});
