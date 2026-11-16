import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createQueryClient } from "../api/queryClient";
import { ActionRunner } from "../ui/actionRunner";
import { BackStack } from "../ui/backStack";
import { DialogService } from "../ui/dialogs";
import { UiRoot } from "../ui/UiRoot";
import { ProductForm } from "./ProductForm";

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.open = false;
  };
});

afterEach(cleanup);

function setup() {
  const dialogs = new DialogService();
  const runner = new ActionRunner(dialogs);
  const services = { dialogs, runner, back: new BackStack({ push: vi.fn(), back: vi.fn() }, () => runner.isBusy) };
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={createQueryClient()}>
      <UiRoot services={services}>
        <ProductForm onSaved={vi.fn()} onClose={onClose} />
      </UiRoot>
    </QueryClientProvider>,
  );
  return { services, onClose };
}

describe("ProductForm leaving", () => {
  test("an untouched form closes without a question", async () => {
    const { services, onClose } = setup();

    await act(async () => {
      await services.back.onPopState();
    });

    expect(onClose).toHaveBeenCalledOnce();
  });

  test("typed values are asked about before they are thrown away", () => {
    const { services, onClose } = setup();
    fireEvent.change(screen.getByTestId("product-name"), { target: { value: "Творог" } });

    act(() => {
      void services.back.onPopState();
    });

    expect(screen.getByText("Выйти без сохранения продукта?")).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });
});
