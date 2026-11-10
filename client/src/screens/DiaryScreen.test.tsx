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
  render(
    <QueryClientProvider client={client}>
      <UiRoot>
        <DiaryScreen date={date} onDateChange={vi.fn()} onAddFood={onAddFood} />
      </UiRoot>
    </QueryClientProvider>,
  );
  return { client, onAddFood };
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
