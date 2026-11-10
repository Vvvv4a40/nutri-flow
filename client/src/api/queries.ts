import { queryOptions } from "@tanstack/react-query";
import { apiRequest } from "./http";

// the key names the data: a new date is a new key, and the request for the date left behind is cancelled through
// the signal, so a late answer never replaces the day on screen
export const dailyProgressQuery = (date: string) =>
  queryOptions({
    queryKey: ["daily-progress", date],
    queryFn: ({ signal }) =>
      apiRequest("get", "/api/daily-progress/{date}", { path: { date }, query: { carryGoalOver: true }, signal }),
  });

export const capabilitiesQuery = queryOptions({
  queryKey: ["capabilities"],
  queryFn: ({ signal }) => apiRequest("get", "/api/capabilities", { signal }),
});
