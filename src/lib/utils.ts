import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export const UNKNOWN = "Уточняется";

export function setting(
  settings: Record<string, string> | null | undefined,
  key: string,
  fallback = UNKNOWN,
): string {
  const value = settings?.[key]?.trim();
  return value || fallback;
}

/** Рейтинг школы — только целые числа: 616.91 → "617". */
export function formatRating(value: number | null | undefined): string {
  return String(Math.round(Number(value ?? 0)));
}

/**
 * Имена победителей турнира: у схемы «Группы 5–6» финала нет, поэтому
 * победителей столько, сколько групп.
 */
export function winnerNames(winners: string[] | null | undefined, winner?: string | null): string[] {
  return winners && winners.length > 0 ? winners : winner ? [winner] : [];
}

export function winnersLabel(
  winners: string[] | null | undefined,
  winner?: string | null,
  groupWord = "групп",
): string | null {
  const names = winnerNames(winners, winner);
  if (names.length === 0) return null;
  return names.length > 1 ? `Победители ${groupWord}: ${names.join(", ")}` : `Победитель: ${names[0]}`;
}

export function hasSetting(settings: Record<string, string> | null | undefined, key: string): boolean {
  return Boolean(settings?.[key]?.trim());
}

/**
 * Короткое имя для узких экранов: «Буйницкая В.», для имени из трёх частей —
 * «Иванов И. П.». Первое слово считается фамилией: так имена и хранятся.
 */
export function shortName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  if (parts.length < 2) return fullName;
  const [surname, ...rest] = parts;
  return `${surname} ${rest.map((part) => `${part.charAt(0).toUpperCase()}.`).join(" ")}`;
}
