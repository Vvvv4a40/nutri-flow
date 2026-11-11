import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { apiRequest } from "./http";
import type { MealSession } from "./meals";
import type { components } from "./schema";

export type Product = components["schemas"]["ProductResponse"];
export type SavedDish = components["schemas"]["SavedDishResponse"];
export type SavedDishDetail = components["schemas"]["SavedDishDetailResponse"];
export type DataQuality = components["schemas"]["DataQuality"];

// what the user types for a new product; the server keeps its own source and quality from the estimate switch
export type NewProduct = {
  name: string;
  calories: number;
  proteinGrams: number;
  fatGrams: number;
  carbohydratesGrams: number;
  isEstimated: boolean;
  barcode: string | null;
};

export type ManualIngredient = {
  product: Product;
  weightInGrams: number;
  removedWeightInGrams: number;
  quality: DataQuality;
};

// the catalog and saved dishes. a manual calculation names a product or a dish only by its id: the server takes the
// nutrition from its own catalog, never from the client. each one carries an Idempotency-Key, so a retry after a
// dropped connection returns the calculation made the first time

export const searchProducts = (query: string, signal?: AbortSignal): Promise<Product[]> =>
  apiRequest("get", "/api/products", { query: query === "" ? {} : { q: query }, ...(signal ? { signal } : {}) });

// the answer carries the query it belongs to, so a screen shows which query its results answer
export const productSearchQuery = (query: string) =>
  queryOptions({
    queryKey: ["products", query],
    queryFn: async ({ signal }) => ({ query, products: await searchProducts(query, signal) }),
  });

export const savedDishesQuery = queryOptions({
  queryKey: ["saved-dishes"],
  queryFn: ({ signal }) => apiRequest("get", "/api/saved-dishes", { signal }),
});

export function findSavedDish(id: string): Promise<SavedDishDetail> {
  return apiRequest("get", "/api/saved-dishes/{id}", { path: { id } });
}

export async function addProduct(product: NewProduct): Promise<Product> {
  return apiRequest("post", "/api/products/manual", { body: product });
}

export function createManualMeal(product: Product, weightInGrams: number, mealDate: string, weightQuality: DataQuality, key: string): Promise<MealSession> {
  return apiRequest("post", "/api/meal-sessions/manual-meal", {
    idempotencyKey: key,
    body: { productId: productId(product), weightInGrams, mealDate, weightQuality },
  });
}

export function createSavedDishMeal(dish: SavedDish, weightInGrams: number, mealDate: string, weightQuality: DataQuality, key: string): Promise<MealSession> {
  return apiRequest("post", "/api/meal-sessions/saved-dish-meal", {
    idempotencyKey: key,
    body: { savedDishId: dish.id, weightInGrams, mealDate, weightQuality },
  });
}

export function createManualDish(
  name: string,
  ingredients: readonly ManualIngredient[],
  finalWeightInGrams: number,
  mealDate: string,
  finalWeightQuality: DataQuality,
  key: string,
): Promise<MealSession> {
  return apiRequest("post", "/api/meal-sessions/manual-dish", {
    idempotencyKey: key,
    body: {
      name,
      ingredients: ingredients.map(ingredient => ({
        productId: productId(ingredient.product),
        weightInGrams: ingredient.weightInGrams,
        weightQuality: ingredient.quality,
        removedWeightInGrams: ingredient.removedWeightInGrams,
        removedWeightQuality: ingredient.quality,
      })),
      finalWeightInGrams,
      mealDate,
      finalWeightQuality,
    },
  });
}

// every catalog answer carries the id; only a saved dish used as an ingredient of a preview has none
export function productId(product: Product): number {
  if (product.id === null || product.id === undefined) throw new Error("Этот продукт нельзя выбрать. Найдите его в каталоге заново.");
  return Number(product.id);
}

// a new product changes every search; the calculation on screen is refreshed by its owner
export function refreshProducts(client: QueryClient): Promise<void> {
  return client.invalidateQueries({ queryKey: ["products"] });
}

export function refreshSavedDishes(client: QueryClient): Promise<void> {
  return client.invalidateQueries({ queryKey: ["saved-dishes"] });
}
