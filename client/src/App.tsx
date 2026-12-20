import { useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Account } from "./api/account";
import * as accountApi from "./api/account";
import { refreshSavedDishes } from "./api/catalog";
import { refreshDiary } from "./api/diary";
import type { ConfirmResult } from "./api/meals";
import { dailyProgressQuery } from "./api/queries";
import { AppShell, type ShellTab } from "./components/AppShell";
import { ActionButton, GhostButton } from "./components/Buttons";
import { Card, Notice } from "./components/Containers";
import { FormPage } from "./components/FormPage";
import { BodyText, Overline } from "./components/Text";
import { CaptureState, accountStore, serverMeals } from "./lib/captureState";
import * as captureText from "./lib/captureText";
import { today } from "./lib/dates";
import { VoiceCapture } from "./lib/voiceCapture";
import type { AppHost } from "./platform/host";
import { CaptureScreen } from "./screens/CaptureScreen";
import { ConfirmSessionButton } from "./screens/ConfirmSessionButton";
import { DiaryScreen } from "./screens/DiaryScreen";
import { DishesScreen } from "./screens/DishesScreen";
import { ProductsScreen } from "./screens/ProductsScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import { UpdateBanner } from "./screens/UpdateBanner";
import { useEmitter, useRunner } from "./ui/uiContext";
import { version } from "../package.json";

// the showcase is a development tool: in a production build the condition is false and the module is not bundled
const Showcase = import.meta.env.DEV ? lazy(() => import("./dev/Showcase")) : null;

const titles: Record<ShellTab, string> = {
  diary: "Дневник",
  products: "Продукты",
  input: "Добавить еду",
  dishes: "Блюда",
  settings: "Настройки",
};

const tabKey = "nutriflow.tab";

// after an expired sign-in the same person comes back to the section they were in
function savedTab(): ShellTab {
  try {
    const tab = sessionStorage.getItem(tabKey);
    return tab !== null && tab in titles ? (tab as ShellTab) : "diary";
  } catch {
    return "diary";
  }
}

export function App({
  host,
  account,
  pendingMealSessionId,
  onSignOut,
  onDeleted,
}: {
  host: AppHost;
  account: Account;
  pendingMealSessionId: string | null;
  onSignOut: () => Promise<void>;
  onDeleted: () => void;
}) {
  const runner = useRunner();
  const client = useQueryClient();
  const [tab, setTab] = useState<ShellTab>(savedTab);
  // the day the diary shows; a new description goes into it
  const [date, setDate] = useState(today);
  // the input opens for a calculation made in the catalog or the dishes: its sum or status is read first
  const [focusReview, setFocusReview] = useState(false);
  const [showcase, setShowcase] = useState(() => Showcase !== null && new URLSearchParams(location.search).has("showcase"));
  // the food input outlives its screen: leaving the section keeps the typed text and the calculation
  const [store] = useState(() => accountStore(account.id, pendingMealSessionId, accountApi.setPendingMealSession));
  const [capture] = useState(() => new CaptureState(serverMeals, store));
  // the app of this account is gone with its sign-in; its queued writes must not reach the next account
  useEffect(() => () => {
    store.close();
  }, [store]);
  // a recording being recognised reaches the text even after the user left the input
  const [voice] = useState(() => new VoiceCapture(capture));
  useEmitter(capture);
  const title = useRef<HTMLHeadingElement>(null);
  // a section change moves focus from the old controls (or the bottom navigation) into the new view
  const pendingTitleFocus = useRef(false);
  const pendingAnnouncement = useRef<string | null>(null);

  // the saved input is read at start, so other sections can point to text waiting for a decision
  useEffect(() => {
    void capture.load();
  }, [capture]);

  useLayoutEffect(() => {
    const announcement = pendingAnnouncement.current;
    if (!pendingTitleFocus.current && announcement === null) return;
    pendingTitleFocus.current = false;
    pendingAnnouncement.current = null;
    title.current?.focus({ preventScroll: true });
    if (announcement !== null) runner.announce(announcement);
  });

  const select = (next: ShellTab, focus: "heading" | "review" | "after-save" = "heading") => {
    pendingTitleFocus.current = focus === "heading" && next !== tab;
    setTab(next);
    try {
      sessionStorage.setItem(tabKey, next);
    } catch {
      // only the return to this section after a new sign-in is lost
    }
    setFocusReview(focus === "review");
    // every section starts at its top, as on the phone
    scrollTo(0, 0);
  };

  const openStarted = () => {
    select("input", "review");
  };

  // the diary with the new entry or the dishes with the new dish are already on screen,
  // so only a problem with the saved input needs a dialog
  const onConfirmed = async (result: ConfirmResult) => {
    const dish = result.savedDish ?? null;
    if (dish !== null) {
      await refreshSavedDishes(client);
      select("dishes", "after-save");
      await announceSaved(`Блюдо «${dish.name}» сохранено`);
      return;
    }

    const day = result.session.mealDate;
    await refreshDiary(client);
    // the day is read before the diary opens, so it shows the new entry at once instead of the day before it.
    // one attempt even offline, where a query would wait for the network: a failed read is the diary's own error
    // with «Повторить», not a failure of the written entry
    await client.query({ ...dailyProgressQuery(day), networkMode: "always", retry: false }).catch(() => undefined);
    setDate(day);
    select("diary", "after-save");
    await announceSaved("Запись добавлена в дневник");
  };

  const announceSaved = async (message: string) => {
    if (capture.draftProblem !== null) {
      await runner.alert("Сохранено", `${message}. ${capture.draftProblem}`, "Готово");
      // the confirmation button that had the focus is gone with the input screen
      title.current?.focus({ preventScroll: true });
      return;
    }

    pendingAnnouncement.current = message;
  };

  return (
    <AppShell
      title={tab === "input" ? captureText.title(capture.session, capture.purpose) : titles[tab]}
      userName={account.email}
      selected={tab}
      onSelect={select}
      titleRef={title}
      actionBar={
        tab === "input" && capture.session !== null ? <ConfirmSessionButton capture={capture} onConfirmed={onConfirmed} /> : undefined
      }
      banner={<UpdateBanner updates={host.updates} capture={capture} />}
    >
      {tab !== "input" && capture.blocked && (
        <Notice
          testId="input-draft-attention"
          action={
            <GhostButton
              text="Проверить сохранённый ввод"
              onClick={() => {
                select("input");
              }}
            />
          }
        >
          {capture.draftProblem ?? "Есть неотправленный текст другой записи."}
        </Notice>
      )}
      {tab === "diary" ? (
        <DiaryScreen
          date={date}
          onDateChange={setDate}
          onAddFood={() => {
            select("input");
          }}
        />
      ) : tab === "input" ? (
        <CaptureScreen
          capture={capture}
          voice={voice}
          date={date}
          focusReview={focusReview}
          onOpenProducts={() => {
            select("products");
          }}
          onOpenDishes={() => {
            select("dishes");
          }}
        />
      ) : tab === "products" ? (
        <ProductsScreen capture={capture} date={date} onStarted={openStarted} />
      ) : tab === "dishes" ? (
        <DishesScreen
          capture={capture}
          date={date}
          onStarted={openStarted}
          onOpenInput={() => {
            select("input");
          }}
        />
      ) : (
        <SettingsScreen
          themes={host.themes}
          install={host.install}
          version={version}
          account={account}
          onSignOut={onSignOut}
          onDeleted={onDeleted}
        >
          {Showcase !== null && (
            <Card testId="developer-tools">
              <Overline caption>Для разработки</Overline>
              <BodyText muted>Компоненты во всех темах и проверка запроса к серверу.</BodyText>
              <ActionButton
                text="Витрина компонентов"
                secondary
                testId="dev-showcase"
                onClick={() => {
                  setShowcase(true);
                }}
              />
            </Card>
          )}
        </SettingsScreen>
      )}
      {showcase && Showcase !== null && (
        <FormPage
          title="Витрина компонентов"
          testId="dev-showcase-form"
          onClose={() => {
            setShowcase(false);
          }}
        >
          <Suspense fallback={null}>
            <Showcase />
          </Suspense>
        </FormPage>
      )}
    </AppShell>
  );
}
