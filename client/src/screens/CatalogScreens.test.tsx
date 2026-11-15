import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Product } from "../api/catalog";
import type { MealSession } from "../api/meals";
import { createQueryClient } from "../api/queryClient";
import { CaptureState } from "../lib/captureState";
import { UiRoot } from "../ui/UiRoot";
import { ChooseProductForm } from "./ChooseProductForm";
import { ProductCard } from "./ProductParts";
import { ProductsScreen } from "./ProductsScreen";

beforeEach(() => {
  // jsdom has no modal dialogs; showModal only has to mark the dialog as open
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.open = false;
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const product = (id: number, name: string, extra: Partial<Product> = {}): Product => ({
  id,
  name,
  calories: 121,
  proteinGrams: 17,
  fatGrams: 5,
  carbohydratesGrams: 1.8,
  sourceKind: "ManualInput",
  dataQuality: "Exact",
  sourceName: "Manual input",
  sourceReference: null,
  barcode: null,
  isPersonalVersion: false,
  addedByOtherUser: false,
  isHidden: false,
  ...extra,
});

type Request = { method: string; path: string; search: string; body: unknown; ifMatch: string | null };

function stubServer(answers: Record<string, (request: Request) => Response>) {
  const requests: Request[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost");
      const method = init?.method ?? "GET";
      const request = {
        method,
        path: url.pathname,
        search: url.search,
        body: typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : null,
        ifMatch: new Headers(init?.headers).get("If-Match"),
      };
      requests.push(request);
      const answer = answers[`${method} ${url.pathname}`];
      return Promise.resolve(answer === undefined ? new Response(null, { status: 204 }) : answer(request));
    }),
  );
  return requests;
}

function withUi(children: React.ReactNode) {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <UiRoot>{children}</UiRoot>
    </QueryClientProvider>,
  );
}

async function answerDialog(testId: "dialog" | "action-sheet", text: string) {
  const dialog = await screen.findByTestId(testId);
  await act(async () => {
    fireEvent.click(within(dialog).getByText(text));
    await Promise.resolve();
  });
}

const problem = (status: number, code: string, detail: string) =>
  Response.json({ status, code, detail }, { status, headers: { "Content-Type": "application/problem+json" } });

describe("ProductCard", () => {
  test("a report names one of three reasons and thanks the user", async () => {
    const requests = stubServer({});
    withUi(<ProductCard product={product(4, "Творог 5%", { addedByOtherUser: true })} reportable />);

    fireEvent.click(screen.getByTestId("product-report"));
    const sheet = await screen.findByTestId("action-sheet");
    expect([...sheet.querySelectorAll(".nf-dialog__button")].map(button => button.textContent)).toEqual([
      "Неверные КБЖУ",
      "Не продукт",
      "Дубль",
      "Отмена",
    ]);
    await answerDialog("action-sheet", "Не продукт");

    expect((await screen.findByTestId("dialog")).textContent).toContain("Спасибо, мы проверим этот продукт.");
    expect(requests).toMatchObject([{ method: "POST", path: "/api/products/4/reports", body: { reason: "NotFood" } }]);

    // the same button says the report is sent and does nothing more
    await answerDialog("dialog", "Готово");
    const button = screen.getByTestId("product-report");
    expect([button.textContent, button.getAttribute("aria-disabled")]).toEqual(["Жалоба отправлена", "true"]);
    fireEvent.click(button);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByTestId("action-sheet")).toBeNull();
    expect(requests).toHaveLength(1);
  });

  test("the daily limit of reports is said in the words of the server", async () => {
    stubServer({ "POST /api/products/4/reports": () => problem(429, "report_limit", "На сегодня жалоб достаточно. Попробуйте завтра.") });
    withUi(<ProductCard product={product(4, "Творог 5%")} reportable />);

    fireEvent.click(screen.getByTestId("product-report"));
    await answerDialog("action-sheet", "Дубль");

    expect((await screen.findByTestId("dialog")).textContent).toContain("На сегодня жалоб достаточно. Попробуйте завтра.");
  });

  test("an own version is not reported, a hidden product says why others do not see it, a label photo stays private", () => {
    stubServer({});
    withUi(
      <>
        <ProductCard product={product(1, "Творог", { isPersonalVersion: true })} reportable testId="personal" />
        <ProductCard product={product(2, "Кефир", { isHidden: true, sourceKind: "LabelPhoto", sourceReference: "label-photo" })} testId="hidden" />
      </>,
    );

    expect(within(screen.getByTestId("personal")).queryByTestId("product-report")).toBeNull();
    expect(within(screen.getByTestId("personal")).getByTestId("product-personal")).not.toBeNull();
    expect(within(screen.getByTestId("hidden")).getByTestId("product-hidden").textContent).toContain("Другие пользователи не видят этот продукт");
    fireEvent.click(screen.getByTestId("hidden-source"));
    expect(screen.getByTestId("hidden").textContent).not.toContain("label-photo");
  });
});

const session = (curd: Product): MealSession => ({
  id: "s1",
  status: "ReadyForConfirmation",
  mealDate: "2026-11-15",
  messages: ["творог 200 г"],
  previewToken: "token-1",
  canConfirm: true,
  clarificationQuestions: [],
  issues: [],
  purpose: "Diary",
  dishes: [
    {
      name: "Творог 5%",
      finalWeightInGrams: 200,
      finalWeightQuality: "Exact",
      totalNutrition: null,
      totalNutritionQuality: null,
      nutritionPer100Grams: null,
      nutritionPer100GramsQuality: null,
      ingredients: [
        {
          productName: "творог 5%",
          weightInGrams: 200,
          weightQuality: "Exact",
          removedWeightInGrams: 0,
          removedWeightQuality: "Exact",
          includedWeightInGrams: 200,
          resolvedProduct: curd,
          nutrition: null,
          alternativeCount: 1,
        },
      ],
      portions: [],
    },
  ],
});

describe("ChooseProductForm", () => {
  test("lists the products of the name with the current one marked and takes another against the token on screen", async () => {
    const current = product(1, "Творог 5%");
    const other = product(2, "Творог 5%", { calories: 145, addedByOtherUser: true, dataQuality: "Unknown" });
    const requests = stubServer({
      "GET /api/products": () => Response.json([current, other]),
      "PUT /api/meal-sessions/s1/dishes/0/product": () => Response.json({ ...session(other), previewToken: "token-2" }),
    });
    const capture = new CaptureState();
    capture.session = session(current);
    const onClose = vi.fn();
    withUi(<ChooseProductForm capture={capture} dishIndex={0} choice={{ productName: "творог 5%", current }} onClose={onClose} />);

    const rows = await screen.findAllByTestId("choose-product-row");
    expect(rows.map(row => row.getAttribute("aria-label")?.split(". ").slice(0, 2).join(". "))).toEqual([
      "Творог 5%. Сейчас в расчёте",
      "Творог 5%. Добавил другой пользователь",
    ]);
    expect(requests[0]?.search).toBe("?name=%D1%82%D0%B2%D0%BE%D1%80%D0%BE%D0%B3+5%25");

    fireEvent.click(rows[1] as HTMLElement);
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledOnce();
    });
    expect(requests[1]).toMatchObject({ method: "PUT", body: { productId: 2 }, ifMatch: '"token-1"' });
    expect(capture.session.previewToken).toBe("token-2");
  });
});

describe("ChooseProductForm on a changed calculation", () => {
  test("reads the calculation again, closes and lets the screen move the focus", async () => {
    const current = product(1, "Творог 5%");
    const other = product(2, "Творог 5%", { calories: 145 });
    stubServer({
      "GET /api/products": () => Response.json([current, other]),
      "PUT /api/meal-sessions/s1/dishes/0/product": () => problem(412, "meal_session_changed", "Расчёт уже изменился."),
      "GET /api/meal-sessions/s1": () => Response.json({ ...session(current), previewToken: "token-elsewhere" }),
    });
    const capture = new CaptureState();
    capture.session = session(current);
    const onChanged = vi.fn();
    const onClose = vi.fn();
    withUi(
      <ChooseProductForm capture={capture} dishIndex={0} choice={{ productName: "творог 5%", current }} onChanged={onChanged} onClose={onClose} />,
    );

    fireEvent.click((await screen.findAllByTestId("choose-product-row"))[1] as HTMLElement);

    expect((await screen.findByTestId("dialog")).textContent).toContain("Расчёт уже изменился.");
    expect(onChanged).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    expect(capture.session.previewToken).toBe("token-elsewhere");
  });
});

describe("ChooseProductForm without others", () => {
  test("says there is nothing to choose when only the current product is left", async () => {
    const current = product(1, "Творог 5%");
    stubServer({ "GET /api/products": () => Response.json([current]) });
    const capture = new CaptureState();
    capture.session = session(current);
    withUi(<ChooseProductForm capture={capture} dishIndex={0} choice={{ productName: "творог 5%", current }} onClose={vi.fn()} />);

    expect((await screen.findByTestId("choose-product-empty")).textContent).toContain("Других вариантов нет");
    expect(screen.queryByTestId("choose-product-row")).toBeNull();
  });
});

describe("ProductsScreen", () => {
  test("without a query the own products come in two parts and a product in both shows among the recent ones", async () => {
    stubServer({
      "GET /api/products/mine": () =>
        Response.json({
          recent: [product(1, "Гречка варёная")],
          added: [product(1, "Гречка варёная"), product(2, "Творог 5%", { isPersonalVersion: true })],
        }),
      "GET /api/products": () => Response.json([product(3, "Творог 9%", { addedByOtherUser: true, dataQuality: "Unknown" })]),
    });
    withUi(<ProductsScreen capture={new CaptureState()} date="2026-11-15" onStarted={vi.fn()} />);

    const recent = await screen.findByTestId("product-recent");
    expect(within(recent).getAllByTestId("product-row").map(row => row.querySelector(".nf-row__title")?.textContent)).toEqual(["Гречка варёная"]);
    const mine = screen.getByTestId("product-mine");
    expect(within(mine).getByTestId("product-labels").textContent).toBe("ваша версия");
    expect(screen.getByTestId("product-mine-count").textContent).toBe("1 продукт");

    fireEvent.change(screen.getByTestId("product-search"), { target: { value: "творог" } });
    const results = await screen.findByTestId("product-results");
    expect(within(results).getByTestId("product-labels").textContent).toBe("от пользователяне проверено");
    expect(screen.queryByTestId("product-recent")).toBeNull();
  });

  test("a user without own products is told where they come from", async () => {
    stubServer({ "GET /api/products/mine": () => Response.json({ recent: [], added: [] }) });
    withUi(<ProductsScreen capture={new CaptureState()} date="2026-11-15" onStarted={vi.fn()} />);

    expect((await screen.findByTestId("product-catalog-empty")).textContent).toContain("Пока нет своих продуктов");
  });
});
