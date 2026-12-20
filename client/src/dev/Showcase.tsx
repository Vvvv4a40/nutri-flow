import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { capabilitiesQuery, dailyProgressQuery } from "../api/queries";
import { appIconKinds } from "../components/AppIcon";
import { ActionButton, Chip, GhostButton, IconButton, Pressable, Segmented } from "../components/Buttons";
import { Badge, Card, EmptyState, Expander, IconTile, Notice, ProgressBar, QualityBadge, Row, RowList } from "../components/Containers";
import { Field, PickerField, SwitchRow, TextArea } from "../components/Fields";
import { MacroLine, MealNutrientRing, NutritionBlock, ThemeSwatch, type Nutrition } from "../components/Nutrition";
import { BodyText, Caption, Headline, Overline, SectionHeader, Title } from "../components/Text";
import * as nutritionText from "../lib/nutritionText";
import { applyTheme } from "../theme/applyTheme";
import * as palette from "../theme/palette";
import { DiarySummary } from "../screens/DiarySummary";
import { describeError } from "../ui/describeError";
import { useUi } from "../ui/uiContext";

const presets = ["Баланс", "Больше белка", "Меньше углеводов"];
const modes = [{ text: "В дневник" }, { text: "Создать блюдо" }];
const products = [
  { value: "1", text: "Гречка" },
  { value: "2", text: "Куриная грудка" },
  { value: "3", text: "Творог 5 %" },
];
const dish: Nutrition = { calories: 612.5, proteinGrams: 41.2, fatGrams: 18.6, carbohydratesGrams: 70.4 };
// the days of the approved mock-ups S, T and U, and a day without a goal
const dayGoal: Nutrition = { calories: 2200, proteinGrams: 140, fatGrams: 73, carbohydratesGrams: 245 };
const wheels: { caption: string; consumed: Nutrition; goal: Nutrition | null }[] = [
  { caption: "Норма: 1 354 из 2 200", consumed: { calories: 1354, proteinGrams: 92, fatGrams: 48, carbohydratesGrams: 139 }, goal: dayGoal },
  { caption: "Перебор: калории, жиры и углеводы", consumed: { calories: 2510, proteinGrams: 118, fatGrams: 96, carbohydratesGrams: 290 }, goal: dayGoal },
  { caption: "План выполнен: ±3 % калорий", consumed: { calories: 2200, proteinGrams: 140, fatGrams: 73, carbohydratesGrams: 245 }, goal: dayGoal },
  { caption: "Без цели", consumed: { calories: 640, proteinGrams: 30, fatGrams: 20, carbohydratesGrams: 80 }, goal: null },
];
const noop = () => {};
const today = () => new Date().toLocaleDateString("sv-SE");

// development-only showcase of the components in every theme, for screenshots, keyboard checks and a call through
// the vite proxy
export default function Showcase() {
  const { runner } = useUi();
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? palette.defaultId);
  const [preset, setPreset] = useState("Баланс");
  const [mode, setMode] = useState(0);
  const [name, setName] = useState("");
  const [weight, setWeight] = useState("");
  const [text, setText] = useState("");
  const [product, setProduct] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const [details, setDetails] = useState(false);
  const [askServer, setAskServer] = useState(false);
  const capabilities = useQuery({ ...capabilitiesQuery, enabled: askServer });
  const diary = useQuery({ ...dailyProgressQuery(today()), enabled: askServer });

  let weightText: string;
  try {
    weightText = `${nutritionText.amount(nutritionText.parseNumber(weight, "Вес", true))} г`;
  } catch (error) {
    weightText = error instanceof Error ? error.message : String(error);
  }

  return (
    <section className="showcase" data-testid="component-showcase" aria-label="Витрина компонентов">
      <Overline>Витрина компонентов · только в разработке</Overline>

      <div className="showcase__themes">
        {palette.all.map(item => (
          <Pressable
            key={item.id}
            className="showcase__theme"
            description={`Тема «${item.name}»`}
            testId={`showcase-theme-${item.id}`}
            onClick={() => {
              applyTheme(item);
              setTheme(item.id);
            }}
          >
            <ThemeSwatch theme={item} selected={item.id === theme} />
            <span className="nf-caption">{item.name}</span>
          </Pressable>
        ))}
      </div>

      <Card label="Сервер">
        <SectionHeader title="Запрос через прокси" detail="/api" />
        <BodyText muted>Vite пересылает запросы /api на сервер разработки, поэтому адрес у страницы и API один.</BodyText>
        <ActionButton
          text={askServer ? "Повторить запрос" : "Спросить сервер"}
          secondary
          testId="showcase-api"
          onClick={() => {
            if (askServer) {
              void capabilities.refetch();
              void diary.refetch();
            } else setAskServer(true);
          }}
        />
        {askServer && (
          <div data-testid="showcase-api-result">
            {capabilities.isPending || diary.isPending ? (
              <Caption>Жду ответ сервера…</Caption>
            ) : capabilities.isError || diary.isError ? (
              <Caption tone="danger">{describeError(capabilities.error ?? diary.error)}</Caption>
            ) : (
              <>
                <Caption>{`Распознавание: ${capabilities.data.aiProvider}`}</Caption>
                <Caption>{`Дневник за ${diary.data.date}: ${nutritionText.nutrition(diary.data.consumed)}`}</Caption>
              </>
            )}
          </div>
        )}
      </Card>

      <Card label="Диалоги">
        <div className="showcase__inline">
          <GhostButton
            text="Подтверждение"
            onClick={() => runner.confirm("Удалить запись?", "Запись исчезнет из дневника.", "Удалить", "Оставить", true)}
          />
          <GhostButton text="Лист действий" onClick={() => runner.choose("Гречка, 150 г", "Отмена", "Убрать из записи", "Изменить вес")} />
          <GhostButton
            text="Ошибка действия"
            onClick={() =>
              runner.run(() => {
                throw new Error("Укажите вес продукта.");
              })
            }
          />
        </div>
        <ActionButton
          text="Долгое действие"
          progressKey="showcase-wait"
          onClick={() =>
            runner.run(async () => {
              runner.showProgress("showcase-wait", "Разбираю описание…");
              await new Promise(resolve => setTimeout(resolve, 2000));
            })
          }
        />
      </Card>

      <Card label="Текст">
        <Title>Дневник</Title>
        <Headline>Заголовок карточки</Headline>
        <Overline>Надзаголовок секции</Overline>
        <BodyText>
          Основной текст: гречка 150 г, куриная грудка 120 г и длинное название продукта, которое переносится на следующую строку.
        </BodyText>
        <BodyText strong>Ваша порция</BodyText>
        <BodyText muted>Приглушённый текст</BodyText>
        <Caption>Подпись 13 px</Caption>
        <Caption tone="danger">Не удалось связаться с Groq. Проверьте интернет и повторите.</Caption>
      </Card>

      <Card label="Кнопки">
        <ActionButton text="Записать в дневник" onClick={noop} />
        <ActionButton text="Выбрать из галереи" secondary onClick={noop} />
        <ActionButton text="Недоступно" enabled={false} onClick={noop} />
        <div className="showcase__inline">
          <GhostButton text="Изменить" onClick={noop} />
          <GhostButton text="Удалить" danger onClick={noop} />
          <IconButton icon="previous" description="Предыдущий день" onClick={noop} />
          <IconButton icon="next" description="Следующий день" onClick={noop} />
          <IconButton icon="more" description="Ещё" onClick={noop} />
        </div>
        <div className="showcase__inline">
          {presets.map(item => (
            <Chip
              key={item}
              text={item}
              selected={item === preset}
              onClick={() => {
                setPreset(item);
              }}
            />
          ))}
        </div>
        <Segmented label="Что записываем" options={modes} selected={mode} onSelect={setMode} />
      </Card>

      <Card label="Поля">
        <Field label="Название" placeholder="Например, творог 5 %" value={name} onChange={setName} />
        <Field label="Вес, г" number hint="Можно с запятой: 12,5" value={weight} onChange={setWeight} />
        <Field label="Вес порции, г" number value="0" onChange={noop} error="Введите вес в граммах больше нуля, например 150." />
        <Field label="Ключ Groq" password plain value="gsk_example" onChange={noop} testId="showcase-key" />
        <Notice>Тестовая версия: данные с этого адреса не перенесутся в постоянную версию.</Notice>
        <TextArea placeholder="Опишите, что съели" value={text} onChange={setText} />
        <PickerField label="Продукт" options={products} placeholder="Выберите продукт" value={product} onChange={setProduct} />
        <SwitchRow text="Значения сверены с этикеткой" hint="Без отметки данные считаются оценкой" checked={checked} onChange={setChecked} />
        <Caption>{weightText}</Caption>
      </Card>

      <Card label="КБЖУ">
        <NutritionBlock caption="Всё блюдо" value={dish} />
        <NutritionBlock caption="Оценка" value={dish} estimated />
        <NutritionBlock caption="Пока пусто" />
        <div className="showcase__bars">
          <ProgressBar value={60} maximum={120} tone="protein" />
          <ProgressBar value={70} maximum={60} tone="fat" />
          <ProgressBar value={0} maximum={250} tone="carbs" />
        </div>
        <div className="showcase__inline">
          <QualityBadge quality="Estimated" />
          <QualityBadge quality="Unknown" />
          <Badge text="Записано" tone="success" />
          <Badge text="Сверх цели" tone="danger" />
        </div>
      </Card>

      <RowList>
        <Row
          title="Гречка с курицей"
          icon="dishes"
          trailing="612 ккал"
          trailingCaption="350 г"
          description={`Гречка с курицей, 350 граммов, ${nutritionText.spokenNutrition(dish)}`}
          subtitleContent={<MacroLine protein={dish.proteinGrams} fat={dish.fatGrams} carbs={dish.carbohydratesGrams} />}
          onClick={noop}
        />
        <Row title="Творог 5 %" subtitle="На 100 г · ручной ввод" icon="products" description="на 100 граммов, ручной ввод" onClick={noop} />
        <Row title="Без значка и с очень длинным названием продукта, которое не помещается в строку" description="без значка" onClick={noop} />
      </RowList>

      <Card label="Подробности">
        <Expander title="Источники и история" expanded={details} onExpandedChange={setDetails}>
          <Caption>Ручной ввод · точные данные</Caption>
          <Caption>Расчёт обновлён после уточнения веса.</Caption>
        </Expander>
      </Card>

      <EmptyState
        icon="dishes"
        title="Своих блюд пока нет"
        message="Соберите блюдо из продуктов или опишите его словами — оно появится здесь."
        action={<ActionButton text="Собрать блюдо" onClick={noop} />}
      />

      <section className="showcase__wheels" aria-label="Колесо дневника">
        <Overline>Колесо дневника</Overline>
        {wheels.map(wheel => (
          <figure key={wheel.caption} className="showcase__wheel">
            <DiarySummary consumed={wheel.consumed} goal={wheel.goal} onEditGoal={noop} />
            <figcaption className="nf-caption">{wheel.caption}</figcaption>
          </figure>
        ))}
      </section>

      <Card label="Строка дневника">
        <div className="nf-diary-row nf-pressable">
          <MealNutrientRing nutrition={dish} />
          <span className="nf-diary-row__text">
            <span className="nf-diary-row__name">Гречка с курицей</span>
            <span className="nf-diary-row__weight">350 г</span>
          </span>
          <span className="nf-diary-row__calories">612 ккал</span>
        </div>
      </Card>

      <Card label="Иконки">
        <div className="showcase__icons">
          {appIconKinds.map(icon => (
            <span key={icon} className="showcase__icon">
              <IconTile icon={icon} />
              <span className="nf-caption">{icon}</span>
            </span>
          ))}
        </div>
      </Card>
    </section>
  );
}
