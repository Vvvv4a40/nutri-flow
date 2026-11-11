import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createQueryClient } from "../api/queryClient";
import { CaptureState } from "../lib/captureState";
import { UiRoot } from "../ui/UiRoot";
import { BarcodeForm } from "./BarcodeForm";

const product = (name: string, barcode: string) => ({
  id: 1,
  name,
  calories: 539,
  proteinGrams: 6.3,
  fatGrams: 30.9,
  carbohydratesGrams: 57.5,
  sourceKind: "ExternalService",
  dataQuality: "Unknown",
  sourceName: "Open Food Facts",
  sourceReference: null,
  barcode,
});

const notFound = () =>
  Response.json({ title: "Product not found.", status: 404, code: "product_not_found" }, { status: 404, headers: { "Content-Type": "application/problem+json" } });

// lookups answered by the test when it decides; every other request gets an empty catalog
function stubLookups() {
  const pending = new Map<string, (response: Response) => void>();
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const barcode = /\/api\/products\/barcode\/(\d+)/.exec(url)?.[1];
      if (barcode === undefined) return Promise.resolve(Response.json([]));
      return new Promise<Response>(resolve => pending.set(barcode, resolve));
    }),
  );
  return pending;
}

function renderForm() {
  const client = createQueryClient();
  render(
    <QueryClientProvider client={client}>
      <UiRoot>
        <BarcodeForm capture={new CaptureState()} date="2026-11-11" onStarted={vi.fn()} onProductAdded={vi.fn()} onClose={vi.fn()} />
      </UiRoot>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("BarcodeForm", () => {
  test("the answer for digits changed while it was on its way is not shown under the new ones", async () => {
    const lookups = stubLookups();
    renderForm();
    const field = screen.getByTestId("barcode-input");

    fireEvent.change(field, { target: { value: "4600000000000" } });
    fireEvent.click(screen.getByTestId("barcode-find"));
    await waitFor(() => {
      expect(lookups.has("4600000000000")).toBe(true);
    });
    fireEvent.change(field, { target: { value: "3017620422003" } });
    await act(async () => {
      lookups.get("4600000000000")?.(notFound());
      await Promise.resolve();
    });

    expect(screen.queryByTestId("barcode-missing")).toBeNull();
    expect(screen.getByTestId<HTMLInputElement>("barcode-input").value).toBe("3017620422003");
  });

  test("a found product replaces the digits with its card", async () => {
    const lookups = stubLookups();
    renderForm();

    fireEvent.change(screen.getByTestId("barcode-input"), { target: { value: "3017620422003" } });
    fireEvent.click(screen.getByTestId("barcode-find"));
    await waitFor(() => {
      expect(lookups.has("3017620422003")).toBe(true);
    });
    await act(async () => {
      lookups.get("3017620422003")?.(Response.json(product("Нутелла", "3017620422003")));
      await Promise.resolve();
    });

    expect(await screen.findByTestId("barcode-product-name")).toHaveProperty("textContent", "Нутелла");
    expect(screen.getByTestId("barcode-portion")).toBeTruthy();
  });
});
