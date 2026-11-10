import { createContext, use, useSyncExternalStore } from "react";
import { ActionRunner } from "./actionRunner";
import { BackStack, browserHistory } from "./backStack";
import { DialogService } from "./dialogs";
import type { Emitter } from "./emitter";

// kept apart from the components, so a hot update of UiRoot in development does not create a second context
export type UiServices = { runner: ActionRunner; dialogs: DialogService; back: BackStack };

export const UiContext = createContext<UiServices | null>(null);

export function useUi(): UiServices {
  const services = use(UiContext);
  if (services === null) throw new Error("useUi needs UiRoot above it.");
  return services;
}

// re-renders the component on every change of the service, like Changed += StateHasChanged in the blazor client
export function useEmitter(emitter: Emitter): void {
  useSyncExternalStore(emitter.subscribe, emitter.getVersion);
}

export function useRunner(): ActionRunner {
  const { runner } = useUi();
  useEmitter(runner);
  return runner;
}

export function createUiServices(): UiServices {
  const dialogs = new DialogService();
  const runner = new ActionRunner(dialogs);
  const back = new BackStack(browserHistory(), () => runner.isBusy);
  return { runner, dialogs, back };
}
