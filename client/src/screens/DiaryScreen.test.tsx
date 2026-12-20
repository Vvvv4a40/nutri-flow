import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createQueryClient } from "../api/queryClient";
import { UiRoot } from "../ui/UiRoot";
import { DiaryScreen } from "./DiaryScreen";

const nutrition = (calories: number) => ({ calories, proteinGrams: 10, fatGrams: 5, carbohydratesGrams: 20 });
const entry = (id: number, name: string, revision = 0) => ({
  id,
  name,
  weightInGrams: 100,
  nutrition: nutrition(150),
  quality: "Exact",
  revision,
});

function day(date: string, entries: ReturnType<typeof entry>[], goal: ReturnType<typeof nutrition> | null = nutrition(2000)) {
  return Response.json({
    date,
    goal,
    consumed: nutrition(entries.length * 150),
    remaining: null,
    exceeded: null,
    entries,
  });
}

function problem(status: number, code: string) {
  return Response.json({ title: "english", status, code }, { status, headers: { "Content-Type": "application/problem+json" } });
}

type Call = { method: string; url: string; headers: Headers };

// every request is answered by the handler of the test and recorded
function stubApi(handler: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const call = {
        method: init?.method ?? "GET",
        url: typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
        headers: new Headers(init?.headers),
      };
      calls.push(call);
      return Promise.resolve(handler(call));
    }),
  );
  return calls;
}

function renderDiary(date = "2026-11-10", onAddFood = vi.fn()) {
  // an own client per test, without the retry delay of the app: a failed read must show its error at once
  const client = createQueryClient();
  client.setDefaultOptions({ queries: { retry: false, staleTime: 0 } });
  const onDateChange = vi.fn();
  const view = (selected: string) => (
    <QueryClientProvider client={client}>
      <UiRoot>
        <DiaryScreen date={selected} onDateChange={onDateChange} onAddFood={onAddFood} />
      </UiRoot>
    </QueryClientProvider>
  );
  const { rerender } = render(view(date));
  const selectDate = (selected: string) => {
    rerender(view(selected));
  };
  return { client, onAddFood, onDateChange, selectDate };
}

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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("DiaryScreen", () => {
  test("shows the entries of the day with their summary", async () => {
    stubApi(() => day("2026-11-10", [entry(1, "Овсянка"), entry(2, "Кефир")]));
    renderDiary();

    expect(await screen.findAllByTestId("diary-entry")).toHaveLength(2);
    expect(screen.getByTestId("diary-entries-summary").textContent).toBe("2 записи · 300 ккал");
    expect(screen.getByTestId("diary-headline").textContent).toContain("1 700");
  });

  test("never shows another day's editable entries or goal while the selected day loads", async () => {
    let finishNextDay = () => {};
    const nextDay = new Promise<Response>(resolve => {
      finishNextDay = () => {
        resolve(day("2026-11-11", [entry(2, "Кефир")], nutrition(2400)));
      };
    });
    stubApi(call =>
      call.url.includes("2026-11-11") ? nextDay : day("2026-11-10", [entry(1, "Овсянка")]),
    );
    const { onDateChange, selectDate } = renderDiary();
    expect(await screen.findByText("Овсянка")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Следующий день" }));
    await waitFor(() => {
      expect(onDateChange).toHaveBeenCalledWith("2026-11-11");
    });
    selectDate("2026-11-11");

    expect(screen.getByTestId("diary-date")).toHaveProperty("value", "2026-11-11");
    expect(screen.queryByText("Овсянка")).toBeNull();
    expect(screen.queryByTestId("diary-goal")).toBeNull();
    expect(screen.queryByTestId("diary-empty-add")).toBeNull();
    expect(screen.getByTestId("diary-loading").getAttribute("role")).toBe("status");

    finishNextDay();
    expect(await screen.findByText("Кефир")).not.toBeNull();
    expect(screen.getByRole("button", { name: /Цель 2400 килокалорий/ })).not.toBeNull();
    expect(screen.queryByTestId("diary-loading")).toBeNull();
  });

  test("an open goal editor keeps the day for which it was opened", async () => {
    const calls = stubApi(call => {
      if (call.method === "PUT") return new Response(null, { status: 204 });
      return call.url.includes("2026-11-11") ? day("2026-11-11", [], nutrition(2400)) : day("2026-11-10", []);
    });
    const { selectDate } = renderDiary();
    fireEvent.click(await screen.findByTestId("diary-goal"));
    expect((await screen.findByTestId("goal-scope")).textContent).toContain("10 ноября");

    // a change of the parent date must not redirect a form that is already open
    selectDate("2026-11-11");
    expect(screen.getByTestId("goal-scope").textContent).toContain("10 ноября");
    fireEvent.click(screen.getByTestId("goal-save"));

    await waitFor(() => {
      expect(calls.filter(call => call.method === "PUT").map(call => call.url)).toEqual(["/api/daily-goals/2026-11-10"]);
      expect(screen.queryByTestId("goal-form")).toBeNull();
    });
  });

  test("an empty day offers the first step", async () => {
    stubApi(() => day("2026-11-10", [], null));
    const { onAddFood } = renderDiary();

    expect(await screen.findByTestId("diary-empty")).not.toBeNull();
    expect(screen.getByTestId("diary-goal").getAttribute("aria-label")).toBe("Сколько осталось? Задать цель");
    fireEvent.click(screen.getByTestId("diary-empty-add"));
    await waitFor(() => {
      expect(onAddFood).toHaveBeenCalledTimes(1);
    });
  });

  test("a failed load shows the error, and retry loads the day", async () => {
    let healthy = false;
    stubApi(() => (healthy ? day("2026-11-10", [entry(1, "Овсянка")]) : problem(503, "service_unavailable")));
    renderDiary();

    expect(await screen.findByTestId("diary-error")).not.toBeNull();

    healthy = true;
    fireEvent.click(screen.getByTestId("diary-retry"));

    expect(await screen.findByTestId("diary-entry")).not.toBeNull();
    expect(screen.queryByTestId("diary-error")).toBeNull();
  });

  test("deleting an entry sends its revision and reloads the day", async () => {
    let deleted = false;
    const calls = stubApi(call => {
      if (call.method === "DELETE") {
        deleted = true;
        return new Response(null, { status: 204 });
      }
      return day("2026-11-10", deleted ? [] : [entry(7, "Овсянка", 3)]);
    });
    renderDiary();

    fireEvent.click(await screen.findByTestId("diary-entry"));
    fireEvent.click(await screen.findByRole("button", { name: "Удалить" }));
    const confirmation = await screen.findByRole("dialog", { name: "Удалить запись?" });
    fireEvent.click(within(confirmation).getByRole("button", { name: "Удалить" }));

    expect(await screen.findByTestId("diary-empty")).not.toBeNull();
    const request = calls.find(call => call.method === "DELETE");
    expect(request?.url).toBe("/api/meal-entries/7");
    expect(request?.headers.get("If-Match")).toBe('"3"');
  });

  test("an entry changed elsewhere is refused in Russian and the day is reloaded", async () => {
    // the runner logs the cause of a failed action to the console, and this failure is the point of the test
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    let reads = 0;
    stubApi(call => {
      if (call.method === "DELETE") return problem(412, "precondition_failed");
      reads++;
      return day("2026-11-10", [entry(7, "Овсянка", reads > 1 ? 4 : 3)]);
    });
    renderDiary();

    fireEvent.click(await screen.findByTestId("diary-entry"));
    fireEvent.click(await screen.findByRole("button", { name: "Удалить" }));
    const confirmation = await screen.findByRole("dialog", { name: "Удалить запись?" });
    fireEvent.click(within(confirmation).getByRole("button", { name: "Удалить" }));

    expect(await screen.findByText("Запись изменили на другом устройстве. Дневник обновлён: проверьте запись и повторите.")).not.toBeNull();
    expect(reads).toBeGreaterThan(1);
  });
});
