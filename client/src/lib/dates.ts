// calendar days travel as «yyyy-mm-dd» strings, the way the api names a date; they are read and shown in local time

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
  const date = new Date(year, month - 1, day);
  date.setFullYear(year);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
}

export function addDays(iso: string, days: number): string {
  const date = parseIsoDate(iso);
  if (date === null) throw new Error(`Not a date: ${iso}`);
  date.setDate(date.getDate() + days);
  return toIsoDate(date);
}
