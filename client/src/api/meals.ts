import { ApiException } from "./errors";
import { apiRequest } from "./http";
import type { components } from "./schema";

export type MealSession = components["schemas"]["MealSessionResponse"];
export type ConfirmResult = components["schemas"]["ConfirmMealSessionResponse"];
export type Purpose = components["schemas"]["MealSessionPurpose"];

// requests of the food input. a description and a clarification carry an Idempotency-Key, so a retry after a dropped
// connection returns the calculation made the first time. a line is changed against the preview token the user saw

export async function findSession(id: string): Promise<MealSession | null> {
  try {
    return await apiRequest("get", "/api/meal-sessions/{id}", { path: { id } });
  } catch (error) {
    if (error instanceof ApiException && error.status === 404) return null;
    throw error;
  }
}

export function createSession(message: string, mealDate: string, purpose: Purpose, key: string): Promise<MealSession> {
  return apiRequest("post", "/api/meal-sessions", {
    idempotencyKey: key,
    body: { messages: [message], mealDate, purpose },
  });
}

export function addMessage(id: string, message: string, key: string): Promise<MealSession> {
  return apiRequest("post", "/api/meal-sessions/{id}/messages", { path: { id }, idempotencyKey: key, body: { message } });
}

export function setDishWeight(session: MealSession, index: number, weightInGrams: number): Promise<MealSession> {
  return apiRequest("put", "/api/meal-sessions/{id}/dishes/{index}/weight", {
    path: { id: session.id, index },
    ifMatch: session.previewToken,
    body: { weightInGrams },
  });
}

export function removeDish(session: MealSession, index: number): Promise<MealSession> {
  return apiRequest("delete", "/api/meal-sessions/{id}/dishes/{index}", {
    path: { id: session.id, index },
    ifMatch: session.previewToken,
  });
}

// another catalog product of the same name for an ingredient of the line; the server keeps the choice for later meals
export function chooseProduct(session: MealSession, index: number, productId: number): Promise<MealSession> {
  return apiRequest("put", "/api/meal-sessions/{id}/dishes/{index}/product", {
    path: { id: session.id, index },
    ifMatch: session.previewToken,
    body: { productId },
  });
}

export function estimateMissing(id: string): Promise<MealSession> {
  return apiRequest("post", "/api/meal-sessions/{id}/estimate-missing", { path: { id } });
}

// confirming twice writes once: the server answers a repeat with AlreadyConfirmed, so no key is needed. a changed
// or unfinished calculation comes back as 409 with the calculation as it is now instead of a problem
export async function confirmSession(session: MealSession): Promise<ConfirmResult> {
  try {
    return await apiRequest("post", "/api/meal-sessions/{id}/confirm", {
      path: { id: session.id },
      body: { previewToken: session.previewToken },
    });
  } catch (error) {
    if (error instanceof ApiException && error.status === 409 && isConfirmResult(error.body)) return error.body;
    throw error;
  }
}

function isConfirmResult(body: unknown): body is ConfirmResult {
  return typeof body === "object" && body !== null && "outcome" in body && "session" in body;
}
