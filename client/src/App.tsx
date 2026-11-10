import { lazy, Suspense, useState } from "react";
import { AppShell, type ShellTab } from "./components/AppShell";
import { ActionButton } from "./components/Buttons";
import { Card, EmptyState } from "./components/Containers";
import { FormPage } from "./components/FormPage";
import { BodyText, Overline } from "./components/Text";
import { today } from "./lib/dates";
import { DiaryScreen } from "./screens/DiaryScreen";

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
  const [tab, setTab] = useState<ShellTab>("diary");
  // the day the diary shows; the sections that record food will write into it
  const [date, setDate] = useState(today);
  const [showcase, setShowcase] = useState(() => Showcase !== null && new URLSearchParams(location.search).has("showcase"));

  return (
    <AppShell title={titles[tab]} selected={tab} onSelect={setTab}>
      {tab === "diary" ? (
        <DiaryScreen
          date={date}
          onDateChange={setDate}
          onAddFood={() => {
            setTab("input");
          }}
        />
      ) : (
        <EmptyState
          icon={tab === "input" ? "plus" : tab}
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
