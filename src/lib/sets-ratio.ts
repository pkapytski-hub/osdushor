/**
 * Соотношение партий («Соотн») решает только при равенстве очков у трёх и более
 * участников группы: при равенстве двух место определяет личная встреча.
 */

/** Сколько участников должно набрать одинаковые очки, чтобы включить «Соотн». */
export const SETS_RATIO_MIN_TIED = 3;

/** Очки в круговой системе: победа — 2, поражение — 1. */
const WIN_POINTS = 2;
const LOSS_POINTS = 1;

/** Строка таблицы группы: подходит и публичная страница, и админка, и шахматка. */
export interface SetsRatioRow {
  played: number;
  wins: number;
  losses: number;
  points?: number;
  sets_for: number;
  sets_against: number;
}

export interface SetsRatioColumn {
  /** Есть ли в группе трое и более участников с равными очками. */
  show: boolean;
  /** Значение для строки («11:6») или null, если показывать нечего. */
  valueOf(row: SetsRatioRow): string | null;
}

/** Очки участника: берём готовое число из выдачи, иначе считаем по встречам. */
export function standingPoints(row: SetsRatioRow): number {
  return typeof row.points === "number"
    ? row.points
    : row.wins * WIN_POINTS + row.losses * LOSS_POINTS;
}

/**
 * Колонка «Соотн» для таблицы группы: включается, когда одинаковые очки набрали
 * трое и более. Участники без сыгранных встреч — не равные очки, а пустая
 * строка: их в подсчёт не берём.
 */
export function setsRatioColumn(rows: SetsRatioRow[]): SetsRatioColumn {
  const pointsCount = new Map<number, number>();
  for (const row of rows) {
    if (!row.played) continue;
    const points = standingPoints(row);
    pointsCount.set(points, (pointsCount.get(points) ?? 0) + 1);
  }

  const tied = (points: number) => (pointsCount.get(points) ?? 0) >= SETS_RATIO_MIN_TIED;

  return {
    show: [...pointsCount.values()].some((count) => count >= SETS_RATIO_MIN_TIED),
    valueOf(row) {
      if (!row.played || !tied(standingPoints(row))) return null;
      return `${row.sets_for}:${row.sets_against}`;
    },
  };
}
