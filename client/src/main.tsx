import { QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { createQueryClient } from "./api/queryClient";
import { App } from "./App";
import { applyTheme } from "./theme/applyTheme";
import * as palette from "./theme/palette";
import { UiRoot } from "./ui/UiRoot";
import "./theme/nutriflow-ui.css";
import "./theme/app.css";

const container = document.getElementById("app");
if (container === null) throw new Error("The page has no #app element.");

applyTheme(palette.find(palette.defaultId));

// no StrictMode: its doubled effects in development would add and remove browser history entries of the back layers
createRoot(container).render(
  <QueryClientProvider client={createQueryClient()}>
    <UiRoot>
      <App />
    </UiRoot>
  </QueryClientProvider>,
);
