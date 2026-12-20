import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { App } from "./App";
import type { Product } from "./api/catalog";
import type { ConfirmResult, MealSession } from "./api/meals";
import { createQueryClient } from "./api/queryClient";
import { today } from "./lib/dates";
import { ThemeState } from "./lib/themeState";
import { AppUpdates } from "./platform/appUpdates";
import { InstallPrompt } from "./platform/installPrompt";
import { ActionRunner } from "./ui/actionRunner";
import { BackStack } from "./ui/backStack";
import { DialogService } from "./ui/dialogs";
import { UiRoot } from "./ui/UiRoot";

const product: Product = {
  id: 1,
  name: "Яблоко",
  calories: 52,
  proteinGrams: 0.3,
  fatGrams: 0.2,
  carbohydratesGrams: 14,
  sourceKind: "ManualInput",
  dataQuality: "Exact",
  sourceName: "Manual input",
  sourceReference: null,
  barcode: null,
  isPersonalVersion: false,
  addedByOtherUser: false,
  isHidden: false,
};

function renderApp() {
  const date = today();
  const { calories, proteinGrams, fatGrams, carbohydratesGrams } = product;
  const nutrition = { calories, proteinGrams, fatGrams, carbohydratesGrams };
  const preview: MealSession = {
    id: "session-1",
    status: "ReadyForConfirmation",
    mealDate: date,
    messages: [],
    previewToken: "preview-1",
    canConfirm: true,
    clarificationQuestions: [],
    issues: [],
    purpose: "Diary",
    dishes: [{
      name: product.name,
      finalWeightInGrams: 100,
      finalWeightQuality: "Exact",
      totalNutrition: nutrition,
      totalNutritionQuality: "Exact",
      nutritionPer100Grams: nutrition,
      nutritionPer100GramsQuality: "Exact",
      ingredients: [{
        productName: product.name,
        weightInGrams: 100,
        weightQuality: "Exact",
        removedWeightInGrams: 0,
        removedWeightQuality: "Exact",
        includedWeightInGrams: 100,
        resolvedProduct: product,
        nutrition,
        alternativeCount: 0,
      }],
      portions: [],
    }],
  };
  const confirmed: ConfirmResult = {
    outcome: "Confirmed",
    message: null,
    session: { ...preview, status: "Confirmed", canConfirm: false },
    entries: [],
  };
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, document.baseURI);
    switch (url.pathname) {
      case `/api/daily-progress/${date}`:
        return Promise.resolve(Response.json({
          date, goal: null, consumed: { calories: 0, proteinGrams: 0, fatGrams: 0, carbohydratesGrams: 0 },
          remaining: null, exceeded: null, entries: [],
        }));
      case "/api/products/mine":
        return Promise.resolve(Response.json({ recent: [product], added: [] }));
      case "/api/capabilities":
        return Promise.resolve(Response.json({ supportsFreeText: false }));
      case "/api/meal-sessions/manual-meal":
        return Promise.resolve(Response.json(preview));
      case "/api/meal-sessions/session-1/confirm":
        return Promise.resolve(Response.json(confirmed));
      case "/api/account/settings/pending-meal-session":
        return Promise.resolve(new Response(null, { status: 204 }));
      default:
        return Promise.reject(new Error(`Unexpected API request: ${url.pathname}`));
    }
  });

  const dialogs = new DialogService();
  const runner = new ActionRunner(dialogs);
  // a form closed by its owner takes a history step without leaving the selected section
  const back: BackStack = new BackStack({ push: vi.fn(), back: () => { void back.onPopState(); } }, () => runner.isBusy);
  render(
    <QueryClientProvider client={createQueryClient()}>
      <UiRoot services={{ dialogs, runner, back }}>
        <App
          account={{ id: "test", email: "test@example.com", isAdmin: false }}
          pendingMealSessionId={null}
          host={{ themes: new ThemeState(), install: new InstallPrompt(), updates: new AppUpdates() }}
          onSignOut={vi.fn<() => Promise<void>>().mockResolvedValue(undefined)}
          onDeleted={vi.fn()}
        />
      </UiRoot>
    </QueryClientProvider>,
  );
  return back;
}

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("App section navigation", () => {
  test("moves focus from the bottom navigation to the new heading, including after browser Back", async () => {
    const back = renderApp();
    await screen.findByTestId("diary-empty");
    expect(document.activeElement).toBe(document.body);

    const products = screen.getByRole("button", { name: "Продукты" });
    products.focus();
    fireEvent.click(products);
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Продукты" }));
    expect(products.getAttribute("aria-current")).toBe("page");

    // activating the selected section should not move focus
    products.focus();
    fireEvent.click(products);
    expect(document.activeElement).toBe(products);

    await act(async () => {
      await back.onPopState();
    });
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Дневник" }));
    expect(screen.getByRole("button", { name: "Дневник" }).getAttribute("aria-current")).toBe("page");
  });

  test("does not lose focus when a section's button is removed", async () => {
    renderApp();
    const add = await screen.findByRole("button", { name: "Записать еду" });
    add.focus();
    fireEvent.click(add);

    const heading = await screen.findByRole("heading", { level: 1, name: "Запись еды" });
    expect(add.isConnected).toBe(false);
    expect(document.activeElement).toBe(heading);
  });

  test("keeps focus on a new meal review, then focuses the diary before announcing a save", async () => {
    const back = renderApp();
    fireEvent.click(screen.getByRole("button", { name: "Продукты" }));
    const row = await screen.findByTestId("product-row");
    row.focus();
    fireEvent.click(row);
    const formTitle = await screen.findByRole("heading", { level: 1, name: "Порция продукта" });
    await waitFor(() => {
      expect(document.activeElement).toBe(formTitle);
    });
    await act(async () => {
      await back.onPopState();
    });
    expect(document.activeElement).toBe(row);

    fireEvent.click(row);
    fireEvent.change(await screen.findByLabelText("Вес порции, г"), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "Посмотреть расчёт" }));

    const review = await screen.findByRole("region", { name: "Что записываем" });
    await waitFor(() => {
      expect(document.activeElement).toBe(review);
    });

    fireEvent.click(screen.getByRole("button", { name: "Записать в дневник" }));
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Дневник" }));
      expect(screen.getByTestId("announcement").textContent).toBe("Запись добавлена в дневник");
    });
  });
});
