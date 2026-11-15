import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { apiRequest } from "./http";
import type { components } from "./schema";

export type AdminProduct = components["schemas"]["AdminProductResponse"];
export type AdminDisagreement = components["schemas"]["AdminDisagreementResponse"];
export type CatalogReview = components["schemas"]["AdminCatalogReviewResponse"];
export type Invite = components["schemas"]["InviteResponse"];
export type ProductStatus = "Active" | "Hidden" | "Deleted";

// the administration page: only an administrator gets answers, anyone else gets 403

export const catalogReviewQuery = queryOptions({
  queryKey: ["admin", "review"],
  queryFn: ({ signal }) => apiRequest("get", "/api/admin/catalog/review", { signal }),
  staleTime: 0,
});

export const adminProductsQuery = (query: string) =>
  queryOptions({
    queryKey: ["admin", "products", query],
    queryFn: ({ signal }) => apiRequest("get", "/api/admin/products", { query: { q: query }, signal }),
    enabled: query !== "",
    staleTime: 0,
  });

export const invitesQuery = queryOptions({
  queryKey: ["admin", "invites"],
  queryFn: ({ signal }) => apiRequest("get", "/api/admin/invites", { signal }),
  staleTime: 0,
});

export async function setProductStatus(id: number, status: ProductStatus): Promise<void> {
  await apiRequest("put", "/api/admin/products/{id}/status", { path: { id }, body: { status } });
}

export async function resolveDisagreement(id: number): Promise<void> {
  await apiRequest("post", "/api/admin/disagreements/{id}/resolve", { path: { id } });
}

export function createInvite(maxUses: number, expiresInDays: number, note: string | null): Promise<Invite> {
  return apiRequest("post", "/api/admin/invites", { body: { maxUses, expiresInDays, note } });
}

export async function disableInvite(id: number): Promise<void> {
  await apiRequest("post", "/api/admin/invites/{id}/disable", { path: { id } });
}

// a changed product changes the review and every search, its own and the users'
export function refreshCatalogAdmin(client: QueryClient): Promise<void> {
  return Promise.all([
    client.invalidateQueries({ queryKey: ["admin", "review"] }),
    client.invalidateQueries({ queryKey: ["admin", "products"] }),
    client.invalidateQueries({ queryKey: ["products"] }),
  ]).then(() => undefined);
}
