import type { AiUsageItem } from "../api/ai";

// texts of the recognition card in the settings: today's limits of the shared key and the user's own groq key

const kindNames: Readonly<Record<string, string>> = {
  Text: "Описания еды",
  Photo: "Фото этикеток",
  Voice: "Голосовые сообщения",
};

export const kindName = (kind: string) => kindNames[kind] ?? kind;

// what is left, not what is spent: the number the user plans the rest of the day with
export const remainingText = (item: AiUsageItem) => `${String(item.remaining)} из ${String(item.limit)}`;

export const remainingSpoken = (item: AiUsageItem) => `${kindName(item.kind)}: осталось ${remainingText(item)}`;

export const sharedLimitsNote = "Лимит обновится в полночь по Москве.";

export const personalKeyNote = "Распознавание идёт через ваш ключ Groq, дневного лимита нет.";

export const noKeyNote =
  "Со своим ключом Groq дневного лимита нет. Ключ хранится на сервере в зашифрованном виде, показать его снова нельзя.";

export const maskedKey = (last4: string) => `•••• ${last4}`;

export const maskedKeySpoken = (last4: string) => `Ваш ключ Groq, последние символы ${last4.split("").join(" ")}`;

export const keyHint = "Ключ выдают на console.groq.com в разделе API Keys. Перед сохранением мы проверим его в Groq.";

export const keyMissing = "Вставьте ключ Groq.";

export const keySaved = "Ключ проверен и сохранён.";

export const keyDeleted = "Ключ удалён. Распознавание вернулось к общему дневному лимиту.";

export const deleteTitle = "Удалить свой ключ?";

export const deleteMessage = "Распознавание вернётся к общему дневному лимиту. Ключ в Groq останется, удалить его можно в консоли Groq.";

export const usageFailed = "Не удалось узнать остаток лимита.";
