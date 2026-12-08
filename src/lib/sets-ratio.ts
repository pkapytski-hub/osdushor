/**
 * Соотношение партий («Соотн») решает только при равенстве очков у трёх и более
 * участников группы: при равенстве двух место определяет личная встреча.
 * Считается оно по встречам только между этими участниками, а не по всем играм
 * группы, и показывается числом до сотых.
 */

/** Сколько участников должно набрать одинаковые очки, чтобы включить «Соотн». */
export const SETS_RATIO_MIN_TIED = 3;

/** Очки в круговой системе: победа — 2, поражение — 1. */
const WIN_POINTS = 2;
const LOSS_POINTS = 1;

/** Строка таблицы группы: ключ спортсмена на разных экранах называется по-разному. */
export interface SetsRatioRow {
  athlete_id?: string | null;
  entrant_id?: string | null;
  name?: string | null;
  played: number;
  wins: number;
  losses: number;
  points?: number;
}

/** Сыгранная встреча группы в общем виде: стороны и партии каждой из них. */
export interface SetsRatioMatch {
  player_a: string | null;
  player_b: string | null;
  score_a: number | null;
  score_b: number | null;
}

export interface SetsRatioColumn {
  /** Есть ли в группе трое и более участников с равными очками. */
  show: boolean;
  /** Значение для строки («1.25») или null, если показывать нечего. */
  valueOf(row: SetsRatioRow): string | null;
}

function rowKey(row: SetsRatioRow): string {
  return row.athlete_id ?? row.entrant_id ?? row.name ?? "";
}

/** Очки участника: берём готовое число из выдачи, иначе считаем по встречам. */
export function standingPoints(row: SetsRatioRow): number {
  return typeof row.points === "number"
    ? row.points
    : row.wins * WIN_POINTS + row.losses * LOSS_POINTS;
}

/**
 * Колонка «Соотн» для таблицы группы. Партии берутся только из встреч между
 * участниками, набравшими одинаковые очки; у остальных значения нет.
 */
export function setsRatioColumn(
  rows: SetsRatioRow[],
  matches: SetsRatioMatch[] = [],
): SetsRatioColumn {
  const byPoints = new Map<number, string[]>();
  for (const row of rows) {
    if (!row.played) continue;
    const points = standingPoints(row);
    const ids = byPoints.get(points) ?? [];
    ids.push(rowKey(row));
    byPoints.set(points, ids);
  }

  // Партии в личных встречах: выигранные и проигранные у каждого участника.
  const tieSets = new Map<string, { for: number; against: number }>();
  for (const ids of byPoints.values()) {
    if (ids.length < SETS_RATIO_MIN_TIED) continue;
    const group = new Set(ids);
    for (const id of ids) tieSets.set(id, { for: 0, against: 0 });
    for (const match of matches) {
      if (!match.player_a || !match.player_b) continue;
      if (!group.has(match.player_a) || !group.has(match.player_b)) continue;
      if (match.score_a === null || match.score_b === null) continue;
      const a = tieSets.get(match.player_a);
      const b = tieSets.get(match.player_b);
      if (!a || !b) continue;
      a.for += match.score_a;
      a.against += match.score_b;
      b.for += match.score_b;
      b.against += match.score_a;
    }
  }

  return {
    show: tieSets.size > 0,
    valueOf(row) {
      if (!row.played) return null;
      const sets = tieSets.get(rowKey(row));
      if (!sets) return null;
      // Все партии в личных встречах выиграны: делить не на что.
      if (sets.against === 0) return sets.for > 0 ? "∞" : "—";
      return (sets.for / sets.against).toFixed(2);
    },
  };
}
