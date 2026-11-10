import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { ApiException } from "./errors";
import { dailyProgressQuery } from "./queries";
import { createQueryClient, shouldRetry } from "./queryClient";

type Pending = { url: string; signal: AbortSignal; resolve: (response: Response) => void };

// answers are released by the test in any order, the way a slow network delivers them
function controlledFetch() {
  const pending: Pending[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const signal = init?.signal ?? new AbortController().signal;
      return new Promise<Response>((resolve, reject) => {
        signal.addEventListener("abort", () => {
          reject(new DOMException("The operation was aborted.", "AbortError"));
        });
        pending.push({ url: typeof input === "string" ? input : input instanceof URL ? input.href : input.url, signal, resolve });
      });
    }),
  );
  return pending;
}

function day(date: string, calories: number) {
  return Response.json({
    date,
    goal: null,
    consumed: { calories, proteinGrams: 0, fatGrams: 0, carbohydratesGrams: 0 },
    remaining: null,
    exceeded: null,
    entries: [],
  });
}

function Diary({ date }: { date: string }) {
  const progress = useQuery(dailyProgressQuery(date));
  if (progress.isPending) return <p>Загружаю…</p>;
  if (progress.isError) return <p>Ошибка</p>;
  return (
    <p data-testid="day">
      {progress.data.date}: {progress.data.consumed.calories}
    </p>
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("dailyProgressQuery", () => {
  test("cancels the request of the date left behind and shows the current date", async () => {
    const pending = controlledFetch();
    const client = createQueryClient();
    const view = render(
      <QueryClientProvider client={client}>
        <Diary date="2026-11-09" />
      </QueryClientProvider>,
    );
    await waitFor(() => {
      expect(pending).toHaveLength(1);
    });

    view.rerender(
      <QueryClientProvider client={client}>
        <Diary date="2026-11-10" />
      </QueryClientProvider>,
    );
    await waitFor(() => {
      expect(pending).toHaveLength(2);
    });

    const [previous, current] = pending as [Pending, Pending];
    expect(previous.url).toBe("/api/daily-progress/2026-11-09?carryGoalOver=true");
    expect(current.url).toBe("/api/daily-progress/2026-11-10?carryGoalOver=true");
    expect(previous.signal.aborted).toBe(true);
    expect(current.signal.aborted).toBe(false);

    current.resolve(day("2026-11-10", 1240));
    // a late answer for the old date must not replace the day on screen
    previous.resolve(day("2026-11-09", 900));

    expect(await screen.findByTestId("day")).toHaveProperty("textContent", "2026-11-10: 1240");
    expect(client.getQueryData(dailyProgressQuery("2026-11-09").queryKey)).toBeUndefined();
  });

  test("going back to a loaded date shows it without waiting", async () => {
    const pending = controlledFetch();
    const client = createQueryClient();
    const view = render(
      <QueryClientProvider client={client}>
        <Diary date="2026-11-09" />
      </QueryClientProvider>,
    );
    await waitFor(() => {
      expect(pending).toHaveLength(1);
    });
    pending[0]?.resolve(day("2026-11-09", 900));
    await screen.findByText("2026-11-09: 900");

    view.rerender(
      <QueryClientProvider client={client}>
        <Diary date="2026-11-10" />
      </QueryClientProvider>,
    );
    await waitFor(() => {
      expect(pending).toHaveLength(2);
    });
    view.rerender(
      <QueryClientProvider client={client}>
        <Diary date="2026-11-09" />
      </QueryClientProvider>,
    );

    expect(screen.getByTestId("day").textContent).toBe("2026-11-09: 900");
    expect(pending[1]?.signal.aborted).toBe(true);
  });
});

describe("shouldRetry", () => {
  test("repeats reads after a dropped connection or a server failure, not after a refusal", () => {
    expect(shouldRetry(0, new TypeError("Failed to fetch"))).toBe(true);
    expect(shouldRetry(1, new ApiException(503, "service_unavailable", null, null, {}, null))).toBe(true);
    expect(shouldRetry(2, new ApiException(503, "service_unavailable", null, null, {}, null))).toBe(false);
    expect(shouldRetry(0, new ApiException(404, "not_found", null, null, {}, null))).toBe(false);
  });
});
