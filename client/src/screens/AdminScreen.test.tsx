import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { AdminProduct, CatalogReview, Invite } from "../api/admin";
import { createQueryClient } from "../api/queryClient";
import { UiRoot } from "../ui/UiRoot";
import { AdminScreen } from "./AdminScreen";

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

const product = (id: number, name: string, status: string, reports = 0): AdminProduct => ({
  id,
  name,
  barcode: null,
  calories: 121,
  proteinGrams: 17,
  fatGrams: 5,
  carbohydratesGrams: 1.8,
  sourceKind: "ManualInput",
  dataQuality: "Unknown",
  sourceName: "Manual input",
  status,
  wrongNutritionReports: reports,
  notFoodReports: 0,
  duplicateReports: 0,
  lastReportAtUtc: null,
  userCount: 2,
  createdAtUtc: "2026-11-14T10:00:00Z",
});

type Request = { method: string; path: string; search: string; body: unknown };

// the server of the test answers by method and path; every request is recorded
function stubServer(answers: Record<string, () => Response>) {
  const requests: Request[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost");
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : null;
      requests.push({ method, path: url.pathname, search: url.search, body });
      const answer = answers[`${method} ${url.pathname}`];
      return Promise.resolve(answer === undefined ? new Response(null, { status: 204 }) : answer());
    }),
  );
  return requests;
}

function renderAdmin() {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <UiRoot>
        <AdminScreen onClose={vi.fn()} />
      </UiRoot>
    </QueryClientProvider>,
  );
}

async function answerSheet(text: string) {
  const dialog = await screen.findByTestId("dialog");
  await act(async () => {
    fireEvent.click(within(dialog).getByText(text));
    await Promise.resolve();
  });
}

describe("AdminScreen", () => {
  test("shows reported products with their reasons and a disagreement with both sets of values", async () => {
    let review: CatalogReview = {
      reported: [product(1, "Творог 5%", "Hidden", 3)],
      disagreements: [
        {
          id: 7,
          product: product(2, "Кефир 1%", "Active"),
          submittedName: "кефир",
          submitted: { calories: 250, proteinGrams: 3, fatGrams: 20, carbohydratesGrams: 4 },
          createdAtUtc: "2026-11-15T10:00:00Z",
        },
      ],
    };
    const requests = stubServer({ "GET /api/admin/catalog/review": () => Response.json(review) });
    renderAdmin();

    const reported = await screen.findByTestId("admin-reported");
    expect(reported.textContent).toContain("скрыт");
    expect(within(reported).getByTestId("admin-reports").textContent).toBe("Неверные КБЖУ: 3");
    const disagreement = screen.getByTestId("admin-disagreement");
    expect(disagreement.textContent).toContain("121 ккал · Б 17 · Ж 5 · У 1,8 г на 100 г");
    expect(disagreement.textContent).toContain("250 ккал · Б 3 · Ж 20 · У 4 г на 100 г");

    review = { ...review, disagreements: [] };
    fireEvent.click(within(disagreement).getByTestId("admin-resolve"));
    await waitFor(() => {
      expect(screen.queryByTestId("admin-disagreement")).toBeNull();
    });
    expect(requests.some(request => request.method === "POST" && request.path === "/api/admin/disagreements/7/resolve")).toBe(true);
  });

  test("deleting a product asks first and keeps it on «Оставить»", async () => {
    const requests = stubServer({
      "GET /api/admin/catalog/review": () => Response.json({ reported: [product(1, "Творог 5%", "Hidden", 3)], disagreements: [] }),
    });
    renderAdmin();

    fireEvent.click(await screen.findByTestId("admin-delete"));
    expect((await screen.findByTestId("dialog")).textContent).toContain("Удалить «Творог 5%»?");
    await answerSheet("Оставить");
    expect(requests.filter(request => request.method === "PUT")).toEqual([]);

    fireEvent.click(screen.getByTestId("admin-delete"));
    await answerSheet("Удалить");
    await waitFor(() => {
      expect(requests.filter(request => request.method === "PUT")).toEqual([
        { method: "PUT", path: "/api/admin/products/1/status", search: "", body: { status: "Deleted" } },
      ]);
    });
    // the delete button is gone with its status, so the focus waits on the part instead of the page body
    await waitFor(() => {
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Жалобы");
    });
  });

  test("an empty review says nothing waits", async () => {
    stubServer({ "GET /api/admin/catalog/review": () => Response.json({ reported: [], disagreements: [] }) });
    renderAdmin();

    expect((await screen.findByTestId("admin-review-empty")).textContent).toContain("Всё проверено");
  });

  test("the search finds a product in any status and restores it", async () => {
    const requests = stubServer({
      "GET /api/admin/catalog/review": () => Response.json({ reported: [], disagreements: [] }),
      "GET /api/admin/products": () => Response.json([product(5, "Творог 9%", "Deleted")]),
    });
    renderAdmin();
    fireEvent.click(screen.getByTestId("admin-part-products"));

    const field = screen.getByTestId("admin-search");
    fireEvent.change(field, { target: { value: "творог" } });
    fireEvent.keyDown(field, { key: "Enter" });
    const found = await screen.findByTestId("admin-product");
    expect(found.textContent).toContain("удалён");
    expect(within(found).queryByTestId("admin-delete")).toBeNull();

    fireEvent.click(within(found).getByTestId("admin-restore"));
    await waitFor(() => {
      expect(requests.find(request => request.method === "PUT")?.body).toEqual({ status: "Active" });
    });
    expect(requests.find(request => request.path === "/api/admin/products")?.search).toBe("?q=%D1%82%D0%B2%D0%BE%D1%80%D0%BE%D0%B3");
  });

  test("an active invite can be copied as a code or a private link, and disabling it removes both actions", async () => {
    const invite: Invite = {
      id: 3,
      code: "K7QX-29PR-MNA7",
      maxUses: 2,
      usedCount: 0,
      expiresAtUtc: "2099-01-01T00:00:00Z",
      note: "Для Анны",
      isDisabled: false,
      createdAtUtc: "2026-11-15T12:00:00Z",
    };
    let invites: Invite[] = [];
    const requests = stubServer({
      "GET /api/admin/catalog/review": () => Response.json({ reported: [], disagreements: [] }),
      "GET /api/admin/invites": () => Response.json(invites),
      "POST /api/admin/invites": () => {
        invites = [invite];
        return Response.json(invite, { status: 201 });
      },
      "POST /api/admin/invites/3/disable": () => {
        invites = [{ ...invite, isDisabled: true }];
        return new Response(null, { status: 204 });
      },
    });
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderAdmin();
    fireEvent.click(screen.getByTestId("admin-part-invites"));
    expect((await screen.findByTestId("admin-invites-empty")).textContent).toBe("Приглашений пока нет.");

    fireEvent.change(screen.getByTestId("admin-invite-uses"), { target: { value: "0" } });
    fireEvent.click(screen.getByTestId("admin-invite-create"));
    expect(await screen.findByText("Введите число от 1 до 100.")).not.toBeNull();

    fireEvent.change(screen.getByTestId("admin-invite-uses"), { target: { value: "2" } });
    fireEvent.change(screen.getByTestId("admin-invite-note"), { target: { value: "Для Анны" } });
    fireEvent.click(screen.getByTestId("admin-invite-create"));
    expect((await screen.findByTestId("admin-invite-code")).textContent).toBe(invite.code);
    expect(within(screen.getByTestId("admin-invite")).getByText("Приглашение создано")).not.toBeNull();
    expect(requests.find(request => request.method === "POST")?.body).toEqual({ maxUses: 2, expiresInDays: 14, note: "Для Анны" });

    fireEvent.click(screen.getByTestId("admin-invite-copy"));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(invite.code);
    });

    fireEvent.click(screen.getByTestId("admin-invite-copy-link"));
    expect(await within(screen.getByTestId("admin-invite")).findByText("Ссылка скопирована. Отправьте её тому, кого приглашаете.")).not.toBeNull();
    expect(writeText).toHaveBeenCalledWith(`${location.origin}/register#invite=${invite.code}`);

    fireEvent.click(screen.getByTestId("admin-invite-disable"));
    await answerSheet("Отключить");
    await waitFor(() => {
      expect(requests.some(request => request.path === "/api/admin/invites/3/disable")).toBe(true);
      expect(screen.queryByTestId("admin-invite-copy")).toBeNull();
      expect(screen.queryByTestId("admin-invite-copy-link")).toBeNull();
      expect(screen.queryByText("Приглашение создано")).toBeNull();
    });
  });
});
