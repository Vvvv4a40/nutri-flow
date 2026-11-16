import { queryOptions } from "@tanstack/react-query";
import type { components } from "./schema";
import { apiRequest } from "./http";

export type AiUsage = components["schemas"]["AiUsageResponse"];
export type AiUsageItem = components["schemas"]["AiUsageItemResponse"];
export type GroqKey = components["schemas"]["GroqKeyResponse"];

// spent attempts change with every description, photo and voice message: the settings read them anew each time
export const aiUsageQuery = queryOptions({
  queryKey: ["ai-usage"],
  queryFn: ({ signal }) => apiRequest("get", "/api/account/ai-usage", { signal }),
  staleTime: 0,
});

export const groqKeyQuery = queryOptions({
  queryKey: ["groq-key"],
  queryFn: ({ signal }) => apiRequest("get", "/api/account/groq-key", { signal }),
});

// the server checks the key with groq before it keeps it; the key itself never comes back
export async function saveGroqKey(key: string): Promise<GroqKey> {
  return await apiRequest("put", "/api/account/groq-key", { body: { key } });
}

export async function deleteGroqKey(): Promise<void> {
  await apiRequest("delete", "/api/account/groq-key", {});
}
