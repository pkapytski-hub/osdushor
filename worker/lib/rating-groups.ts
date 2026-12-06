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
    // Год рождения задаёт возрастную категорию: в «2012 и моложе» играют
    // и те, кто родился позже.
    return `${key} и моложе`;
  }
  return "Общий зачёт";
}

/**
 * Места внутри отфильтрованного списка: выбрали пол или год — нумерация
 * начинается с единицы. Одинаковый рейтинг — одинаковое место, следующее
 * пропускается, как и в зачёте.
 */
export function placeWithinList(rows: Array<{ id: string; rating: number }>): Map<string, number> {
  const sorted = [...rows].sort(
    (left, right) => right.rating - left.rating || left.id.localeCompare(right.id),
  );
  const places = new Map<string, number>();
  let place = 0;
  let previous: number | null = null;
  sorted.forEach((row, index) => {
    if (previous === null || row.rating !== previous) {
      place = index + 1;
      previous = row.rating;
    }
    places.set(row.id, place);
  });
  return places;
}

/** Места внутри одной группы: одинаковый рейтинг — одинаковое место. */
function placesOfGroup(list: GroupAthlete[]): Array<{ row: GroupAthlete; place: number }> {
  const sorted = [...list].sort(
    (left, right) => right.rating - left.rating || left.full_name.localeCompare(right.full_name, "ru"),
  );
  let place = 0;
  let previous: number | null = null;
  return sorted.map((row, index) => {
    if (previous === null || row.rating !== previous) {
      place = index + 1;
      previous = row.rating;
    }
    return { row, place };
  });
}

/**
 * Зачёт по году рождения. Если в фильтре выбран год, он и задаёт возрастную
 * категорию: «2012 и моложе» — это все, кто родился в 2012 или позже, поэтому
 * младшие входят в неё, а места идут подряд: 1, 2, 3.
 * Без выбранного года каждый год считается отдельно: «2012 год».
 */
function assignYearPlaces(rows: GroupAthlete[], year: number | null): Map<string, RatingGroupInfo> {
  const result = new Map<string, RatingGroupInfo>();
  // Без года рождения возрастную категорию не определить — отдельная группа.
  const undated = rows.filter((row) => row.birth_year == null);
  for (const { row, place } of placesOfGroup(undated)) {
    result.set(row.id, { key: "x", label: groupLabel("x", "year"), place, total: undated.length });
  }
  if (year !== null) {
    const category = rows.filter(
      (row): row is GroupAthlete & { birth_year: number } =>
        row.birth_year != null && row.birth_year >= year,
    );
    const placed = placesOfGroup(category);
    for (const { row, place } of placed) {
      result.set(row.id, { key: String(year), label: `${year} и моложе`, place, total: placed.length });
    }
    return result;
  }
  const groups = new Map<number, GroupAthlete[]>();
  for (const row of rows) {
    if (row.birth_year == null) continue;
    const list = groups.get(row.birth_year);
    if (list) list.push(row);
    else groups.set(row.birth_year, [row]);
  }
  for (const [key, list] of groups) {
    const label = `${key} год`;
    for (const { row, place } of placesOfGroup(list)) {
      result.set(row.id, { key: String(key), label, place, total: list.length });
    }
  }
  return result;
}

/**
 * Раскладывает места по группам. Одинаковый рейтинг — одинаковое место,
 * следующее место пропускается: так же считается место по полу в панели.
 */
export function assignGroupPlaces(
  rows: GroupAthlete[],
  scope: RatingScope,
  year: number | null = null,
): Map<string, RatingGroupInfo> {
  const result = new Map<string, RatingGroupInfo>();
  if (scope === "overall") return result;
  if (scope === "year") return assignYearPlaces(rows, year);

  const groups = new Map<string, GroupAthlete[]>();
  for (const row of rows) {
    const key = groupKey(row, scope);
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }

  for (const [key, list] of groups) {
    for (const { row, place } of placesOfGroup(list)) {
      result.set(row.id, { key, label: groupLabel(key, scope), place, total: list.length });
    }
  }
  return result;
}
