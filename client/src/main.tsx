import { QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { createQueryClient } from "./api/queryClient";
import { AccountSession } from "./lib/accountSession";
import { createAppHost, startUpdates } from "./platform/host";
import { Root, readStartRoute } from "./Root";
import { UiRoot } from "./ui/UiRoot";
import "./theme/fonts.css";
import "./theme/nutriflow-ui.css";
import "./theme/app.css";

const container = document.getElementById("app");
if (container === null) throw new Error("The page has no #app element.");

// an email token or invitation leaves the address bar and history at once; the screen keeps it in memory
const startRoute = readStartRoute(location.pathname, location.search, location.hash);
if (location.pathname !== "/") history.replaceState(null, "", "/");
const host = createAppHost();
const session = new AccountSession();
void session.start();

// no StrictMode: its doubled effects in development would add and remove browser history entries of the back layers
createRoot(container).render(
  <QueryClientProvider client={createQueryClient()}>
    <UiRoot>
      <Root host={host} session={session} startRoute={startRoute} />
    </UiRoot>
  </QueryClientProvider>,
);

startUpdates(host);
