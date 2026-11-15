import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { apiRequest } from "./http";
import type { MealSession } from "./meals";
import type { components } from "./schema";

export type Product = components["schemas"]["ProductResponse"];
export type SavedDish = components["schemas"]["SavedDishResponse"];
export type SavedDishDetail = components["schemas"]["SavedDishDetailResponse"];
export type MyProducts = components["schemas"]["MyProductsResponse"];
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

// the user's own products in two parts: «Недавние» were in a written meal, «Мои» were added and not used lately.
// a product in both shows once, among the recent ones
export type ProductSections = { recent: Product[]; added: Product[] };

export function productSections(mine: MyProducts): ProductSections {
  const recent = new Set(mine.recent.map(product => product.id));
  return { recent: mine.recent, added: mine.added.filter(product => !recent.has(product.id)) };
}

// products: everything found in one list, for suggestions; sections: the own products, only without a query
export type ProductSearchAnswer = { query: string; products: Product[]; sections: ProductSections | null };

// without a query the catalog answers with the user's own products; a query searches the whole shared catalog
export async function searchProducts(query: string, signal?: AbortSignal): Promise<ProductSearchAnswer> {
  if (query === "") {
    const sections = productSections(await myProducts(signal));
    return { query, products: [...sections.recent, ...sections.added], sections };
  }
  const products = await apiRequest("get", "/api/products", { query: { q: query }, ...(signal ? { signal } : {}) });
  return { query, products, sections: null };
}

export const myProducts = (signal?: AbortSignal): Promise<MyProducts> =>
  apiRequest("get", "/api/products/mine", signal ? { signal } : {});

// the answer carries the query it belongs to, so a screen shows which query its results answer
export const productSearchQuery = (query: string) =>
  queryOptions({
    queryKey: ["products", query],
    queryFn: ({ signal }) => searchProducts(query, signal),
  });

// every product the user may mean by this exact name, in the order the calculation chooses: the first one is taken
export const namesakesQuery = (name: string) =>
  queryOptions({
    queryKey: ["products", "namesakes", name],
    queryFn: ({ signal }) => apiRequest("get", "/api/products", { query: { name }, signal }),
    staleTime: 0,
  });

export type ReportReason = "WrongNutrition" | "NotFood" | "Duplicate";

// a repeated report of the same product is accepted again without counting twice
export async function reportProduct(product: Product, reason: ReportReason): Promise<void> {
  await apiRequest("post", "/api/products/{id}/reports", { path: { id: productId(product) }, body: { reason } });
}

export const savedDishesQuery = queryOptions({
  queryKey: ["saved-dishes"],
  queryFn: ({ signal }) => apiRequest("get", "/api/saved-dishes", { signal }),
});

export function findSavedDish(id: string): Promise<SavedDishDetail> {
  return apiRequest("get", "/api/saved-dishes/{id}", { path: { id } });
}

export async function addProduct(product: NewProduct): Promise<Product> {
  return apiRequest("post", "/api/products", { body: product });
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
  return product.id;
}

// a new product changes every search; the calculation on screen is refreshed by its owner
export function refreshProducts(client: QueryClient): Promise<void> {
  return client.invalidateQueries({ queryKey: ["products"] });
}

export function refreshSavedDishes(client: QueryClient): Promise<void> {
  return client.invalidateQueries({ queryKey: ["saved-dishes"] });
}
