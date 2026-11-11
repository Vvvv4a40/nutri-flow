import { afterEach, describe, expect, test, vi } from "vitest";
import { ApiException, NetworkError } from "./errors";
import { version } from "../../package.json";
import { apiRequest, buildUrl, clientHeader, onUnauthorized, readRetryAfter } from "./http";

function mockFetch(response: Response | Error | DOMException) {
  const fetchMock = vi.fn<typeof fetch>(() =>
    response instanceof Response ? Promise.resolve(response) : Promise.reject(response),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function problem(status: number, body: object, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/problem+json", ...headers },
  });
}

function sentRequest(fetchMock: ReturnType<typeof mockFetch>) {
  const [url, init] = fetchMock.mock.calls[0] ?? [];
  return { url, init: init ?? {}, headers: new Headers(init?.headers) };
}

afterEach(() => {
  vi.unstubAllGlobals();
  onUnauthorized(null);
});

describe("accounts", () => {
  test("every request names the client, so the server can refuse a form posted from another site", async () => {
    const fetchMock = mockFetch(new Response(null, { status: 204 }));

    await apiRequest("post", "/api/auth/logout", {});

    expect(sentRequest(fetchMock).headers.get(clientHeader)).toBe(version);
    expect(sentRequest(fetchMock).init.credentials).toBe("same-origin");
  });

  test("a lost sign-in is reported once, a wrong password is not", async () => {
    const handler = vi.fn();
    onUnauthorized(handler);

    mockFetch(problem(401, { status: 401, code: "invalid_credentials" }));
    await expect(apiRequest("post", "/api/auth/login", { body: { email: "a@b.c", password: "x" } })).rejects.toBeInstanceOf(ApiException);
    expect(handler).not.toHaveBeenCalled();

    mockFetch(problem(401, { status: 401, code: "unauthorized" }));
    await expect(apiRequest("get", "/api/auth/me", {})).rejects.toMatchObject({ status: 401, code: "unauthorized" });
    expect(handler).toHaveBeenCalledOnce();
  });
});

describe("apiRequest", () => {
  test("fills the path and the query and reads json", async () => {
    const fetchMock = mockFetch(Response.json({ date: "2026-11-10" }));

    const result = await apiRequest("get", "/api/daily-progress/{date}", {
      path: { date: "2026-11-10" },
      query: { carryGoalOver: true },
    });

    expect(result).toEqual({ date: "2026-11-10" });
    const { url, init, headers } = sentRequest(fetchMock);
    expect(url).toBe("/api/daily-progress/2026-11-10?carryGoalOver=true");
    expect(init.method).toBe("GET");
    expect(headers.get("Accept")).toBe("application/json");
    expect(init.body).toBeNull();
  });

  test("sends json with the idempotency key", async () => {
    const fetchMock = mockFetch(Response.json({}, { status: 201 }));

    await apiRequest("post", "/api/meal-sessions/manual-meal", {
      body: { productId: 7, weightInGrams: 150, mealDate: "2026-11-10", weightQuality: "Exact" },
      idempotencyKey: "0b8f9a3e-9a3c-4d55-9d4b-5f7d3c2a1b00",
    });

    const { init, headers } = sentRequest(fetchMock);
    expect(init.method).toBe("POST");
    expect(headers.get("Content-Type")).toBe("application/json");
    expect(headers.get("Idempotency-Key")).toBe("0b8f9a3e-9a3c-4d55-9d4b-5f7d3c2a1b00");
    expect(JSON.parse(init.body as string)).toEqual({ productId: 7, weightInGrams: 150, mealDate: "2026-11-10", weightQuality: "Exact" });
  });

  test("quotes the preview token in If-Match and accepts an empty answer", async () => {
    const fetchMock = mockFetch(new Response(null, { status: 204 }));

    const result = await apiRequest("delete", "/api/meal-sessions/{id}/dishes/{index}", {
      path: { id: "4f1c2b4e-6d0a-4e8b-9a77-0c7b2f9d1e11", index: 1 },
      ifMatch: "abc123",
    });

    expect(result).toBeUndefined();
    const { url, headers } = sentRequest(fetchMock);
    expect(url).toBe("/api/meal-sessions/4f1c2b4e-6d0a-4e8b-9a77-0c7b2f9d1e11/dishes/1");
    expect(headers.get("If-Match")).toBe('"abc123"');
  });

  test("sends form data without its own content type", async () => {
    const fetchMock = mockFetch(Response.json({ text: "гречка" }));
    const form = new FormData();
    form.append("audio", new Blob(["x"]), "voice.webm");

    await apiRequest("post", "/api/audio/transcribe", { body: form });

    const { init, headers } = sentRequest(fetchMock);
    expect(init.body).toBe(form);
    expect(headers.has("Content-Type")).toBe(false);
  });

  test("turns a problem into ApiException with its code", async () => {
    mockFetch(
      problem(412, {
        status: 412,
        title: "The calculation has changed.",
        detail: "Расчёт изменился. Проверьте его ещё раз.",
        code: "meal_session_changed",
      }),
    );

    const error = await apiRequest("get", "/api/capabilities", {}).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiException);
    expect(error).toMatchObject({
      status: 412,
      code: "meal_session_changed",
      title: "The calculation has changed.",
      detail: "Расчёт изменился. Проверьте его ещё раз.",
      retryAfterSeconds: null,
    });
  });

  test("reads validation errors and Retry-After", async () => {
    mockFetch(
      problem(
        503,
        { status: 503, code: "ai_rate_limited", errors: { grams: ["Введите вес больше нуля."] } },
        { "Retry-After": "9" },
      ),
    );

    const error = await apiRequest("get", "/api/capabilities", {}).catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      code: "ai_rate_limited",
      retryAfterSeconds: 9,
      errors: { grams: ["Введите вес больше нуля."] },
    });
  });

  test("gives an answer without a problem body a code by its status", async () => {
    mockFetch(new Response("<html>Bad Gateway</html>", { status: 502, headers: { "Content-Type": "text/html" } }));
    const gateway = await apiRequest("get", "/api/capabilities", {}).catch((caught: unknown) => caught);
    expect(gateway).toMatchObject({ status: 502, code: "server_unavailable", detail: null });

    mockFetch(new Response("", { status: 404 }));
    const missing = await apiRequest("get", "/api/capabilities", {}).catch((caught: unknown) => caught);
    expect(missing).toMatchObject({ status: 404, code: "unexpected_response" });
  });

  test("keeps the calculation a 409 of confirm returns instead of a problem", async () => {
    const current = { session: { id: "s1" }, entry: null };
    mockFetch(Response.json(current, { status: 409 }));

    const error = await apiRequest("post", "/api/meal-sessions/{id}/confirm", {
      path: { id: "s1" },
      body: { previewToken: "old" },
    }).catch((caught: unknown) => caught);

    expect(error).toMatchObject({ status: 409, code: "conflict", body: current });
  });

  test("reports a failed connection as NetworkError", async () => {
    mockFetch(new TypeError("Failed to fetch"));

    await expect(apiRequest("get", "/api/capabilities", {})).rejects.toBeInstanceOf(NetworkError);
  });

  test("passes a cancellation through unchanged", async () => {
    mockFetch(new DOMException("The operation was aborted.", "AbortError"));

    await expect(apiRequest("get", "/api/capabilities", {})).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("buildUrl", () => {
  test("encodes path values and skips empty query values", () => {
    expect(buildUrl("/api/products/barcode/{barcode}", { barcode: "46 07/1" }, { q: undefined, limit: null })).toBe(
      "/api/products/barcode/46%2007%2F1",
    );
    expect(buildUrl("/api/products", undefined, { q: "творог 5%", limit: 20 })).toBe(
      "/api/products?q=%D1%82%D0%B2%D0%BE%D1%80%D0%BE%D0%B3+5%25&limit=20",
    );
  });

  test("refuses a missing path value", () => {
    expect(() => buildUrl("/api/meal-entries/{id}", {}, undefined)).toThrow(/id/);
  });
});

describe("readRetryAfter", () => {
  test("reads seconds and dates", () => {
    expect(readRetryAfter(null)).toBeNull();
    expect(readRetryAfter("0")).toBe(1);
    expect(readRetryAfter("25")).toBe(25);
    const now = Date.parse("2026-11-10T12:00:00Z");
    expect(readRetryAfter("Tue, 10 Nov 2026 12:00:30 GMT", now)).toBe(30);
    expect(readRetryAfter("soon")).toBeNull();
  });
});
