import type { QueryClient } from "@tanstack/react-query";
import type { components } from "./schema";
import { apiRequest } from "./http";

type Nutrition = components["schemas"]["NutritionResponse"];
type MealEntry = components["schemas"]["MealEntryResponse"];

// changes of the diary. none of them carries an Idempotency-Key: the goal replaces the one of its date, so a repeat
// leaves the same state, and an entry is changed against the revision the user saw, so a repeat of a change that
// already landed is refused by the revision instead of applied twice

export async function setDailyGoal(date: string, goal: Nutrition): Promise<void> {
  await apiRequest("put", "/api/daily-goals/{date}", {
    path: { date },
    body: {
      calories: goal.calories,
      proteinGrams: goal.proteinGrams,
      fatGrams: goal.fatGrams,
      carbohydratesGrams: goal.carbohydratesGrams,
    },
  });
}

export async function updateEntryWeight(entry: MealEntry, weightInGrams: number, estimated: boolean): Promise<void> {
  await apiRequest("put", "/api/meal-entries/{id}", {
    path: { id: Number(entry.id) },
    ifMatch: Number(entry.revision),
    body: { weightInGrams, weightQuality: estimated ? "Estimated" : "Exact" },
  });
}

export async function deleteEntry(entry: MealEntry): Promise<void> {
  await apiRequest("delete", "/api/meal-entries/{id}", {
    path: { id: Number(entry.id) },
    ifMatch: Number(entry.revision),
  });
}

// a goal set for one day changes the days after it, so every loaded day is marked stale, not only the one on screen;
// resolves when the day on screen has the new data. a day that is still loading for the first time has no data yet,
// and invalidation would join the read already on its way, which may have started before the change: it is cancelled first
export async function refreshDiary(client: QueryClient): Promise<void> {
  await client.cancelQueries({ queryKey: ["daily-progress"] });
  await client.invalidateQueries({ queryKey: ["daily-progress"] });
}
