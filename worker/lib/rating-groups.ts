// Групповые зачёты рейтинга: места внутри пола или года рождения.
// Общий балл и общее место остаются прежними — здесь считаются только номера
// внутри выбранной группы, поэтому общий рейтинг не меняется.

export type RatingScope = "overall" | "gender" | "year";

export const RATING_SCOPES: RatingScope[] = ["overall", "gender", "year"];

export interface RatingGroupInfo {
  /** Ключ группы: пол («m», «f», «x») или год рождения («2011», «x»). */
  key: string;
  /** Подпись для интерфейса: «Юноши», «2011 год». */
  label: string;
  /** Место внутри группы. */
  place: number;
  /** Сколько человек в группе. */
  total: number;
}

export interface GroupAthlete {
  id: string;
  full_name: string;
  gender: string;
  birth_year: number | null;
  rating: number;
}

/** Неизвестное значение параметра — общий зачёт, чтобы адрес не ломал страницу. */
export function parseRatingScope(value: string): RatingScope {
  return value === "gender" || value === "year" ? value : "overall";
}

export function groupKey(row: GroupAthlete, scope: RatingScope): string {
  if (scope === "gender") return row.gender === "m" || row.gender === "f" ? row.gender : "x";
  if (scope === "year") return row.birth_year ? String(row.birth_year) : "x";
  return "";
}

export function groupLabel(key: string, scope: RatingScope): string {
  if (scope === "gender") {
    if (key === "m") return "Юноши";
    if (key === "f") return "Девушки";
    return "Пол не указан";
  }
  if (scope === "year") {
    if (key === "x") return "Год не указан";
    return `${key} год`;
  }
  return "Общий зачёт";
}

/**
 * Раскладывает места по группам. Одинаковый рейтинг — одинаковое место,
 * следующее место пропускается: так же считается место по полу в панели.
 */
export function assignGroupPlaces(
  rows: GroupAthlete[],
  scope: RatingScope,
): Map<string, RatingGroupInfo> {
  const result = new Map<string, RatingGroupInfo>();
  if (scope === "overall") return result;

  const groups = new Map<string, GroupAthlete[]>();
  for (const row of rows) {
    const key = groupKey(row, scope);
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }

  for (const [key, list] of groups) {
    const sorted = [...list].sort(
      (left, right) => right.rating - left.rating || left.full_name.localeCompare(right.full_name, "ru"),
    );
    let place = 0;
    let previous: number | null = null;
    sorted.forEach((row, index) => {
      if (previous === null || row.rating !== previous) {
        place = index + 1;
        previous = row.rating;
      }
      result.set(row.id, { key, label: groupLabel(key, scope), place, total: sorted.length });
    });
  }
  return result;
}
