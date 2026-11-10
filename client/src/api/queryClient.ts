import { QueryClient } from "@tanstack/react-query";
import { ApiException } from "./errors";

// reads only: a refused request (4xx) will not change on repeat, a dropped connection or a busy server may.
// changes are never repeated by the library: the user repeats them, with the same idempotency key
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiException && error.status < 500) return false;
  return failureCount < 2;
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: shouldRetry,
        // switching sections back and forth within half a minute shows the loaded data without a new request;
        // a change made here refreshes its data explicitly, a change on another device arrives on the next focus
        staleTime: 30_000,
      },
      mutations: {
        retry: false,
      },
    },
  });
}
