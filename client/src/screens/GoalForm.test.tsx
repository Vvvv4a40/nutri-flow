import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createQueryClient } from "../api/queryClient";
import type { components } from "../api/schema";
import { UiRoot } from "../ui/UiRoot";
import { DiaryScreen } from "./DiaryScreen";
import { GoalForm } from "./GoalForm";

type Nutrition = components["schemas"]["NutritionResponse"];

const date = "2026-11-10";
const noGoal = { calories: 0, proteinGrams: 0, fatGrams: 0, carbohydratesGrams: 0 };
const activeGoal = { calories: 2200, proteinGrams: 165, fatGrams: 70, carbohydratesGrams: 230 };

beforeEach(() => {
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

function openGoalForm(goal: Nutrition | null) {
  const onSaved = vi.fn(() => Promise.resolve());
  const onClose = vi.fn();
  render(
    <UiRoot>
      <GoalForm date={date} goal={goal} onSaved={onSaved} onClose={onClose} />
    </UiRoot>,
  );
  return { onSaved, onClose };
}

async function clearGoalDialog() {
  fireEvent.click(await screen.findByRole("button", { name: "Отключить цель" }));
  return screen.findByRole("dialog", { name: "Отключить цель?" });
}

describe("GoalForm", () => {
  test.each([null, noGoal])("starts a new goal without offering to turn one off (%j)", goal => {
    openGoalForm(goal);

    expect(screen.queryByRole("button", { name: "Отключить цель" })).toBeNull();
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Калории в день" }).value).toBe("2000");
  });

  test("explains the date and leaves the goal and draft alone when cancelled", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);
    const { onSaved, onClose } = openGoalForm(activeGoal);
    const calories = screen.getByRole<HTMLInputElement>("textbox", { name: "Калории в день" });
    fireEvent.change(calories, { target: { value: "2100" } });

    const dialog = await clearGoalDialog();
    expect(dialog.textContent).toContain("10 ноября 2026");
    expect(dialog.textContent).toContain("до следующей сохранённой цели");
    expect(dialog.textContent).toContain("Записи");
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Оставить цель" }));

    expect(screen.queryByRole("dialog", { name: "Отключить цель?" })).toBeNull();
    expect(calories.value).toBe("2100");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  test("does not close the editor or report success after a failed write", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 503 })));
    vi.stubGlobal("fetch", fetchMock);
    const { onSaved, onClose } = openGoalForm(activeGoal);
    fireEvent.click(within(await clearGoalDialog()).getByRole("button", { name: "Отключить" }));

    expect(await screen.findByRole("dialog", { name: "Не удалось выполнить действие" })).not.toBeNull();
    expect(screen.getByTestId("goal-form")).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId("announcement").textContent).not.toContain("Цель отключена");
  });

  test("from the diary, turning off an inherited goal writes just the selected day", async () => {
    const earlierDate = "2026-11-09";
    const nextDate = "2026-11-11";
    const scheduledDate = "2026-11-12";
    const scheduledGoal = { ...activeGoal, calories: 2400 };
    const goals = new Map<string, Nutrition>([
      [earlierDate, activeGoal],
      [scheduledDate, scheduledGoal],
    ]);
    const consumed = { calories: 150, proteinGrams: 7, fatGrams: 5, carbohydratesGrams: 19 };
    const entries = [{ id: 1, revision: 0, name: "Овсянка", weightInGrams: 100, nutrition: consumed, quality: "Exact" }];
    const changes: { method: string; url: string; goal: unknown }[] = [];
    const fetchMock = vi.fn<typeof fetch>((input, init) => {
      if (typeof input !== "string") throw new Error("Expected an API path.");
      const url = new URL(input, "https://nutriflow.test");
      const day = url.pathname.split("/").at(-1) ?? "";
      const method = init?.method ?? "GET";
      if (method === "PUT" && url.pathname.startsWith("/api/daily-goals/") && typeof init?.body === "string") {
        const goal = JSON.parse(init.body) as Nutrition;
        changes.push({ method, url: input, goal });
        goals.set(day, goal);
      } else if (method !== "GET" || !url.pathname.startsWith("/api/daily-progress/") || url.searchParams.get("carryGoalOver") !== "true") {
        throw new Error(`Unexpected request: ${method} ${input}`);
      }

      // same date-based carry-over contract as the diary API
      const latest = [...goals.keys()].filter(saved => saved <= day).sort().at(-1);
      const goal = latest === undefined ? null : goals.get(latest);
      return Promise.resolve(Response.json({ date: day, goal, consumed, remaining: null, exceeded: null, entries }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();
    const renderDay = (day: string) => (
      <QueryClientProvider client={client}>
        <UiRoot>
          <DiaryScreen date={day} onDateChange={vi.fn()} onAddFood={vi.fn()} />
        </UiRoot>
      </QueryClientProvider>
    );
    const { rerender } = render(renderDay(date));

    fireEvent.click(await screen.findByRole("button", { name: "Цель 2\u00a0200\u00a0ккал. Изменить цель" }));
    fireEvent.click(within(await clearGoalDialog()).getByRole("button", { name: "Отключить" }));

    expect(await screen.findByRole("button", { name: /Задать цель/ })).not.toBeNull();
    await waitFor(() => {
      expect(screen.queryByTestId("goal-form")).toBeNull();
    });
    expect(screen.getByText("Съедено 150 килокалорий")).not.toBeNull();
    expect(screen.getByTestId("diary-entry").textContent).toContain("Овсянка");
    expect(screen.getByTestId("announcement").textContent).toBe("Цель отключена.");
    expect(changes).toEqual([{ method: "PUT", url: `/api/daily-goals/${date}`, goal: noGoal }]);

    rerender(renderDay(earlierDate));
    expect(await screen.findByRole("button", { name: "Цель 2\u00a0200\u00a0ккал. Изменить цель" })).not.toBeNull();
    rerender(renderDay(nextDate));
    expect(await screen.findByRole("button", { name: /Задать цель/ })).not.toBeNull();
    rerender(renderDay(scheduledDate));
    expect(await screen.findByRole("button", { name: "Цель 2\u00a0400\u00a0ккал. Изменить цель" })).not.toBeNull();
    expect(changes).toHaveLength(1);
  });
});
