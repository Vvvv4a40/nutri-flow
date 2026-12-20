import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createQueryClient } from "../api/queryClient";
import { UiRoot } from "../ui/UiRoot";
import { AiSettings } from "./AiSettings";

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.open = false;
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const sharedUsage = {
  usesPersonalKey: false,
  resetsAtUtc: "2026-11-15T21:00:00Z",
  items: [
    { kind: "Text", used: 3, limit: 30, remaining: 27 },
    { kind: "Photo", used: 10, limit: 10, remaining: 0 },
    { kind: "Voice", used: 0, limit: 10, remaining: 10 },
  ],
};

const noKey = { isAvailable: true, hasKey: false, last4: null, updatedAtUtc: null };
const savedKey = { isAvailable: true, hasKey: true, last4: "Wx9z", updatedAtUtc: "2026-11-15T12:00:00Z" };

type Route = (init: RequestInit | undefined) => Response | Promise<Response>;

// answers by address and method, so the order of the reads does not matter
function routes(table: Record<string, Route | Route[]>) {
  const calls: { key: string; body: unknown }[] = [];
  const fetchMock = vi.fn<typeof fetch>((input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const key = `${init?.method ?? "GET"} ${url}`;
    calls.push({ key, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
    const route = table[key];
    const next = Array.isArray(route) ? (route.length > 1 ? route.shift() : route[0]) : route;
    return Promise.resolve(next === undefined ? new Response(null, { status: 404 }) : next(init));
  });
  vi.stubGlobal("fetch", fetchMock);
  return calls;
}

const json = (body: unknown) => () => Response.json(body);

function problem(status: number, code: string, detail: string | null = null): Route {
  return () =>
    new Response(JSON.stringify({ status, code, detail }), { status, headers: { "Content-Type": "application/problem+json" } });
}

function renderCard() {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <UiRoot>
        <AiSettings />
      </UiRoot>
    </QueryClientProvider>,
  );
}

describe("AiSettings", () => {
  test("shows what is left of today's shared limits and when they reset", async () => {
    routes({ "GET /api/account/ai-usage": json(sharedUsage), "GET /api/account/groq-key": json(noKey) });
    renderCard();

    const text = await screen.findByTestId("settings-ai-text");
    expect(text.textContent).toContain("Описания еды");
    expect(text.textContent).toContain("Описания еды: осталось 27 из 30");
    expect(screen.getByTestId("settings-ai-photo").textContent).toContain("Фото этикеток: осталось 0 из 10");
    expect(screen.getByTestId("settings-ai-voice").textContent).toContain("Голосовые сообщения: осталось 10 из 10");
    expect(screen.getByTestId("settings-ai-reset").textContent).toBe("Лимит обновится в полночь по Москве.");
    expect((await screen.findByTestId("settings-groq-key-edit")).textContent).toBe("Указать свой ключ");
    expect(screen.queryByTestId("settings-groq-key-delete")).toBeNull();
  });

  test("with an own key there are no limits and only the last four characters show", async () => {
    routes({
      "GET /api/account/ai-usage": json({ ...sharedUsage, usesPersonalKey: true }),
      "GET /api/account/groq-key": json(savedKey),
    });
    renderCard();

    expect((await screen.findByTestId("settings-ai-personal")).textContent).toBe(
      "Распознавание идёт через ваш ключ Groq, дневного лимита нет.",
    );
    const masked = await screen.findByTestId("settings-groq-key-masked");
    expect(masked.textContent).toContain("•••• Wx9z");
    expect(masked.textContent).toContain("последние символы W x 9 z");
    expect(screen.getByTestId("settings-groq-key-edit").textContent).toBe("Заменить ключ");
    expect(screen.queryByTestId("settings-ai-text")).toBeNull();
  });

  test("a failed read of the limits offers to try again", async () => {
    routes({
      "GET /api/account/ai-usage": [problem(403, "forbidden"), json(sharedUsage)],
      "GET /api/account/groq-key": json(noKey),
    });
    renderCard();

    expect((await screen.findByTestId("settings-ai-error")).textContent).toBe("Не удалось узнать остаток лимита.");
    fireEvent.click(screen.getByTestId("settings-ai-retry"));
    expect((await screen.findByTestId("settings-ai-text")).textContent).toContain("27 из 30");
  });

  test("without groq on the server there is no key to give", async () => {
    routes({
      "GET /api/account/ai-usage": json(sharedUsage),
      "GET /api/account/groq-key": json({ ...noKey, isAvailable: false }),
    });
    renderCard();

    await screen.findByTestId("settings-ai-text");
    await waitFor(() => {
      expect(screen.queryByTestId("settings-groq-key")).toBeNull();
    });
  });

  test("a key is checked by the server, a refused one stays an error of the field, a good one is saved", async () => {
    const calls = routes({
      "GET /api/account/ai-usage": json(sharedUsage),
      "GET /api/account/groq-key": [json(noKey), json(savedKey)],
      "PUT /api/account/groq-key": [
        problem(422, "groq_key_rejected", "Groq не принял этот ключ. Проверьте, что он скопирован целиком и не удалён в консоли Groq."),
        json(savedKey),
      ],
    });
    renderCard();

    fireEvent.click(await screen.findByTestId("settings-groq-key-edit"));
    const input = await screen.findByTestId("groq-key-input");
    expect(input.getAttribute("type")).toBe("password");
    fireEvent.click(screen.getByTestId("groq-key-save"));
    expect(await screen.findByText("Вставьте ключ Groq.")).not.toBeNull();
    expect(calls.some(call => call.key.startsWith("PUT"))).toBe(false);

    fireEvent.change(input, { target: { value: "  gsk_wrong0123456789abcdefghij  " } });
    fireEvent.click(screen.getByTestId("groq-key-save"));
    expect(await screen.findByText(/^Groq не принял этот ключ\./)).not.toBeNull();
    expect(screen.getByTestId("groq-key-form")).not.toBeNull();

    fireEvent.change(input, { target: { value: "gsk_good0123456789abcdefghijWx9z" } });
    fireEvent.click(screen.getByTestId("groq-key-save"));
    await waitFor(() => {
      expect(screen.queryByTestId("groq-key-form")).toBeNull();
    });
    expect((await screen.findByTestId("settings-groq-key-masked")).textContent).toContain("•••• Wx9z");
    const puts = calls.filter(call => call.key === "PUT /api/account/groq-key");
    expect(puts.map(call => call.body)).toEqual([{ key: "gsk_wrong0123456789abcdefghij" }, { key: "gsk_good0123456789abcdefghijWx9z" }]);
  });

  test("deleting asks first and returns to the shared limits", async () => {
    const calls = routes({
      "GET /api/account/ai-usage": [json({ ...sharedUsage, usesPersonalKey: true }), json(sharedUsage)],
      "GET /api/account/groq-key": [json(savedKey), json(noKey)],
      "DELETE /api/account/groq-key": () => new Response(null, { status: 204 }),
    });
    renderCard();

    fireEvent.click(await screen.findByTestId("settings-groq-key-delete"));
    expect(await screen.findByText("Удалить свой ключ?")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Удалить" }));

    expect((await screen.findByTestId("settings-ai-text")).textContent).toContain("27 из 30");
    expect((await screen.findByTestId("settings-groq-key-edit")).textContent).toBe("Указать свой ключ");
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByTestId("settings-groq-key-edit"));
    });
    expect(calls.filter(call => call.key === "DELETE /api/account/groq-key")).toHaveLength(1);
  });

  test("a removed key does not wait for the limits to be read again, and without groq the focus goes to the part", async () => {
    routes({
      // offline the read pauses and never settles: the action must not wait for it
      "GET /api/account/ai-usage": [json({ ...sharedUsage, usesPersonalKey: true }), () => new Promise<Response>(() => undefined)],
      "GET /api/account/groq-key": json({ ...savedKey, isAvailable: false }),
      "DELETE /api/account/groq-key": () => new Response(null, { status: 204 }),
    });
    renderCard();

    expect(screen.queryByTestId("settings-groq-key-edit")).toBeNull();
    fireEvent.click(await screen.findByTestId("settings-groq-key-delete"));
    fireEvent.click(await screen.findByRole("button", { name: "Удалить" }));

    await waitFor(() => {
      expect(screen.queryByTestId("settings-groq-key")).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Лимиты и ключ Groq");
    });
    expect(screen.getByText("Ключ удалён. Распознавание вернулось к общему дневному лимиту.")).not.toBeNull();
  });
});
