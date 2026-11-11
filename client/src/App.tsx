import { useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { refreshSavedDishes } from "./api/catalog";
import { refreshDiary } from "./api/diary";
import type { ConfirmResult } from "./api/meals";
import { dailyProgressQuery } from "./api/queries";
import { AppShell, type ShellTab } from "./components/AppShell";
import { ActionButton, GhostButton } from "./components/Buttons";
import { Card, Notice } from "./components/Containers";
import { FormPage } from "./components/FormPage";
import { BodyText, Overline } from "./components/Text";
import { CaptureState } from "./lib/captureState";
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

export function App({ host }: { host: AppHost }) {
  const runner = useRunner();
  const client = useQueryClient();
  const [tab, setTab] = useState<ShellTab>("diary");
  // the day the diary shows; a new description goes into it
  const [date, setDate] = useState(today);
  // the input opens for a calculation made in the catalog or the dishes: its sum or status is read first
  const [focusReview, setFocusReview] = useState(false);
  const [showcase, setShowcase] = useState(() => Showcase !== null && new URLSearchParams(location.search).has("showcase"));
  // the food input outlives its screen: leaving the section keeps the typed text and the calculation
  const [capture] = useState(() => new CaptureState());
  // a recording being recognised reaches the text even after the user left the input
  const [voice] = useState(() => new VoiceCapture(capture));
  useEmitter(capture);
  const title = useRef<HTMLHeadingElement>(null);
  // the screen that had the focus is gone; the title takes it, then the announcement is read
  const pendingAnnouncement = useRef<string | null>(null);

  // the saved input is read at start, so other sections can point to text waiting for a decision
  useEffect(() => {
    void capture.load();
  }, [capture]);

  useEffect(() => {
    const announcement = pendingAnnouncement.current;
    if (announcement === null) return;
    pendingAnnouncement.current = null;
    title.current?.focus();
    runner.announce(announcement);
  });

  const select = (next: ShellTab) => {
    setTab(next);
    setFocusReview(false);
    // every section starts at its top, as on the phone
    scrollTo(0, 0);
  };

  const openStarted = () => {
    select("input");
    setFocusReview(true);
  };

  // the diary with the new entry or the dishes with the new dish are already on screen,
  // so only a problem with the saved input needs a dialog
  const onConfirmed = async (result: ConfirmResult) => {
    const dish = result.savedDish ?? null;
    if (dish !== null) {
      await refreshSavedDishes(client);
      select("dishes");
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
    select("diary");
    await announceSaved("Запись добавлена в дневник");
  };

  const announceSaved = async (message: string) => {
    if (capture.draftProblem !== null) {
      await runner.alert("Сохранено", `${message}. ${capture.draftProblem}`, "Готово");
      // the confirmation button that had the focus is gone with the input screen
      title.current?.focus();
      return;
    }

    pendingAnnouncement.current = message;
  };

  return (
    <AppShell
      title={tab === "input" ? captureText.title(capture.session, capture.purpose) : titles[tab]}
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
        <SettingsScreen themes={host.themes} install={host.install} version={version}>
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
