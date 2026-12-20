// calendar days travel as «yyyy-mm-dd» strings, the way the api names a date; they are read and shown in local time
export const firstDate = "0001-01-01";
export const lastDate = "9999-12-31";
const dayAndMonth = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long" });

export function calendarDay(iso: string, reference: string): string {
  const date = parseIsoDate(iso);
  if (date === null) throw new Error(`Not a date: ${iso}`);
  const label = dayAndMonth.format(date);
  return iso.slice(0, 4) === reference.slice(0, 4) ? label : `${label} ${iso.slice(0, 4)}`;
}

export function toIsoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${String(date.getFullYear()).padStart(4, "0")}-${month}-${day}`;
}

export function today(): string {
  return toIsoDate(new Date());
}

// null for anything that is not a real calendar day, like an empty picker or «2026-02-30»
export function parseIsoDate(text: string | null | undefined): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text ?? "");
  if (match === null) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (year === 0) return null;
  // The Date constructor treats years below 100 as 1900–1999.
  const date = new Date(2000, 0, 1);
  date.setFullYear(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
}

export function addDays(iso: string, days: number): string {
  const date = parseIsoDate(iso);
  if (date === null) throw new Error(`Not a date: ${iso}`);
  date.setDate(date.getDate() + days);
  if (date.getFullYear() < 1) return firstDate;
  if (date.getFullYear() > 9999) return lastDate;
  return toIsoDate(date);
}
