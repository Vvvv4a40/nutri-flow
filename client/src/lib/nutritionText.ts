import type { components } from "../api/schema";

type Nutrition = components["schemas"]["NutritionResponse"];

const amountFormat = new Intl.NumberFormat("ru-RU", {
  useGrouping: false,
  maximumFractionDigits: 2,
});
const macroFormat = new Intl.NumberFormat("ru-RU", {
  useGrouping: false,
  maximumFractionDigits: 0,
});
const calorieFormat = new Intl.NumberFormat("ru-RU", {
  useGrouping: true,
  maximumFractionDigits: 0,
});

// binary floating point turns 2000.1 - 1000.6 into 999.4999999999999, where .net decimal gives 999.5; nine decimals
// are far beyond anything shown, so rounding to them brings back the digits the user would see on exact arithmetic
export function tidy(value: number): number {
  return Number(value.toFixed(9));
}

function format(value: number, formatter: Intl.NumberFormat): string {
  // icu versions can use a narrow space; .net uses a no-break space and hides rounded negative zero
  const text = formatter.format(tidy(value)).replaceAll("\u202f", "\u00a0");
  return text === "-0" ? "0" : text;
}

export function amount(value: number): string {
  return format(value, amountFormat);
}

export function macroAmount(value: number): string {
  return format(value, macroFormat);
}

export function kilocalories(value: number): string {
  return format(value, calorieFormat);
}

export function nutrition(value: Nutrition): string;
export function nutrition(calories: number, protein: number, fat: number, carbs: number): string;
export function nutrition(value: Nutrition | number, protein = 0, fat = 0, carbs = 0): string {
  if (typeof value !== "number") {
    return nutrition(value.calories, value.proteinGrams, value.fatGrams, value.carbohydratesGrams);
  }
  return `${amount(value)} ккал · Б ${macroAmount(protein)} · Ж ${macroAmount(fat)} · У ${macroAmount(carbs)} г`;
}

export function spokenNutrition(value: Nutrition): string;
export function spokenNutrition(calories: number, protein: number, fat: number, carbs: number): string;
export function spokenNutrition(value: Nutrition | number, protein = 0, fat = 0, carbs = 0): string {
  if (typeof value !== "number") {
    return spokenNutrition(value.calories, value.proteinGrams, value.fatGrams, value.carbohydratesGrams);
  }
  return `${amount(value)} килокалорий, ${spokenMacros(protein, fat, carbs)}`;
}

export function spokenMacros(protein: number, fat: number, carbs: number): string {
  return `белки ${macroAmount(protein)}, жиры ${macroAmount(fat)}, углеводы ${macroAmount(carbs)} граммов`;
}

export function quality(value: string | null | undefined): string {
  switch (value) {
    case "Exact": return "точные данные";
    case "Verified": return "проверенные данные";
    case "Estimated": return "оценочные данные";
    default: return "качество не установлено";
  }
}

export function source(value: string): string {
  switch (value) {
    case "ManualInput": return "ручной ввод";
    case "LabelPhoto": return "фото этикетки";
    case "ExternalService": return "внешний каталог";
    case "SavedDish": return "сохранённое блюдо";
    case "WebPage": return "веб-страница";
    case "NutriFlowCatalog": return "каталог NutriFlow";
    default: return value;
  }
}

type Sourced = { sourceKind: string; sourceName: string; dataQuality: string };

// the server names its own sources in english («Manual input through NutriFlow API»); the screen names them by kind,
// in the words of the blazor client. a name the server took from outside says more than the kind and is shown as is
export function sourceName(product: Sourced): string | null {
  switch (product.sourceKind) {
    case "ManualInput": return "Ручной ввод пользователя";
    case "LabelPhoto": return product.dataQuality === "Estimated" ? "Этикетка, не сверена" : "Этикетка, проверена пользователем";
    case "SavedDish": return "Сохранённое блюдо";
    case "NutriFlowCatalog": return "Каталог NutriFlow";
    default: return outsideSourceName(product);
  }
}

// open food facts, the estimate of the recognition service, a web page; null for the sources of this app
export function outsideSourceName(product: Sourced): string | null {
  const own = ["ManualInput", "LabelPhoto", "SavedDish", "NutriFlowCatalog"];
  const name = product.sourceName.trim();
  return own.includes(product.sourceKind) || name === "" ? null : name;
}

export function parseNumber(text: string | null | undefined, name: string, positive = false): number {
  const number = tryParseNumber(text, positive);
  if (number === null) {
    throw new Error(`${name}: введите ${positive ? "положительное" : "неотрицательное"} число.`);
  }
  return number;
}

export function tryParseNumber(text: string | null | undefined, positive = false): number | null {
  const value = (text ?? "").trim().replaceAll(",", ".");
  // number() also accepts exponents and hex, which the decimal field parser rejects
  if (!/^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$/.test(value)) return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number > Number("79228162514264337593543950335") || number < 0 || (positive && number <= 0)) {
    return null;
  }
  return number === 0 ? 0 : number;
}

export function requireName(text: string | null | undefined, label: string): string {
  const value = (text ?? "").trim();
  if (value.length === 0) throw new Error(`Заполните поле «${label}».`);
  return value;
}
