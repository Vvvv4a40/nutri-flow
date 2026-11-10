import { useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { refreshDiary } from "./api/diary";
import type { ConfirmResult } from "./api/meals";
import { dailyProgressQuery } from "./api/queries";
import { AppShell, type ShellTab } from "./components/AppShell";
import { ActionButton, GhostButton } from "./components/Buttons";
import { Card, EmptyState, Notice } from "./components/Containers";
import { FormPage } from "./components/FormPage";
import { BodyText, Overline } from "./components/Text";
import { CaptureState } from "./lib/captureState";
import * as captureText from "./lib/captureText";
import { today } from "./lib/dates";
import { CaptureScreen } from "./screens/CaptureScreen";
import { ConfirmSessionButton } from "./screens/ConfirmSessionButton";
import { DiaryScreen } from "./screens/DiaryScreen";
import { useEmitter, useRunner } from "./ui/uiContext";

// the showcase is a development tool: in a production build the condition is false and the module is not bundled
const Showcase = import.meta.env.DEV ? lazy(() => import("./dev/Showcase")) : null;

const titles: Record<ShellTab, string> = {
  diary: "Дневник",
  products: "Продукты",
  input: "Добавить еду",
  dishes: "Блюда",
  settings: "Настройки",
};

// the screens move over from the blazor client section by section; until then each section says so
export function App() {
  const runner = useRunner();
  const client = useQueryClient();
  const [tab, setTab] = useState<ShellTab>("diary");
  // the day the diary shows; a new description goes into it
  const [date, setDate] = useState(today);
  const [showcase, setShowcase] = useState(() => Showcase !== null && new URLSearchParams(location.search).has("showcase"));
  // the food input outlives its screen: leaving the section keeps the typed text and the calculation
  const [capture] = useState(() => new CaptureState());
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
    // every section starts at its top, as on the phone
    scrollTo(0, 0);
  };

  // the diary with the new entry is already on screen, so only a problem with the saved input needs a dialog
  const onConfirmed = async (result: ConfirmResult) => {
    const day = result.session.mealDate;
    await refreshDiary(client);
    // the day is read before the diary opens, so it shows the new entry at once instead of the day before it.
    // one attempt even offline, where a query would wait for the network: a failed read is the diary's own error
    // with «Повторить», not a failure of the written entry
    await client.query({ ...dailyProgressQuery(day), networkMode: "always", retry: false }).catch(() => undefined);
    setDate(day);
    select("diary");
    const message = "Запись добавлена в дневник";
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
          date={date}
          onOpenProducts={() => {
            select("products");
          }}
          onOpenDishes={() => {
            select("dishes");
          }}
        />
      ) : (
        <EmptyState
          icon={tab}
          title="Экран ещё переносится"
          message="Этот раздел появится в новой версии NutriFlow в ближайших шагах."
          testId="screen-pending"
        />
      )}
      {tab === "settings" && Showcase !== null && (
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
