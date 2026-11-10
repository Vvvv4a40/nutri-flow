import { QueryObserver } from "@tanstack/react-query";
import { afterEach, describe, expect, test, vi } from "vitest";
import { refreshDiary } from "./diary";
import { dailyProgressQuery } from "./queries";
import { createQueryClient } from "./queryClient";

function day(goalCalories: number) {
  const zero = { calories: 0, proteinGrams: 0, fatGrams: 0, carbohydratesGrams: 0 };
  return Response.json({
    date: "2026-11-11",
    goal: { ...zero, calories: goalCalories },
    consumed: zero,
    remaining: null,
    exceeded: null,
    entries: [],
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("refreshDiary", () => {
  test("a day still loading for the first time is read again, so a late answer cannot hide a saved change", async () => {
    const answers: ((response: Response) => void)[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
        const signal = init?.signal ?? new AbortController().signal;
        return new Promise<Response>((resolve, reject) => {
          signal.addEventListener("abort", () => {
            reject(new DOMException("The operation was aborted.", "AbortError"));
          });
          answers.push(resolve);
        });
      }),
    );
    const client = createQueryClient();
    const observer = new QueryObserver(client, dailyProgressQuery("2026-11-11"));
    const unsubscribe = observer.subscribe(() => undefined);

    // the first read is on its way with the goal as it was before the user saved a new one
    await vi.waitFor(() => {
      expect(answers).toHaveLength(1);
    });
    const refreshed = refreshDiary(client);
    await vi.waitFor(() => {
      expect(answers).toHaveLength(2);
    });

    answers[0]?.(day(1000));
    answers[1]?.(day(2000));
    await refreshed;

    expect(client.getQueryData<{ goal: { calories: number } }>(["daily-progress", "2026-11-11"])?.goal.calories).toBe(2000);
    unsubscribe();
  });
});
