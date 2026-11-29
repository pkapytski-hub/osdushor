import { cn, formatRating } from "@/lib/utils";

/** Строка таблицы: подходит и сохранённый вид турнира, и черновик конструктора. */
export interface CrossTableRow {
  athlete_id: string;
  full_name: string;
  seed?: number | null;
  rating_before: number;
  played: number;
  wins: number;
  losses: number;
  points?: number;
  sets_for: number;
  sets_against: number;
  place?: number | null;
}

/** Встреча для таблицы: счёт по партиям и техническое поражение, если оно есть. */
export interface CrossTableMatch {
  player_a: string;
  player_b: string;
  score_a: number | null;
  score_b: number | null;
  tech_loss_a?: boolean;
  tech_loss_b?: boolean;
  winner_id?: string | null;
}

export interface CrossTableProps {
  title?: string;
  standings: CrossTableRow[];
  matches: CrossTableMatch[];
  className?: string;
  /** Рейтинг спортсмена отдельной колонкой сразу после фамилии. */
  showRating?: boolean;
  /**
   * Рейтинг «было → стало»: вместо одной колонки «Рейтинг» после фамилии —
   * три: было, стало и изменение. Ключ — id спортсмена.
   */
  ratings?: Map<string, { rating_before: number; rating_after: number | null }>;
  /**
   * Колонка «Соотн» с соотношением выигранных и проигранных партий. Значение
   * стоит только у участников, у которых одинаковое количество очков набрали
   * трое и более: при равных очках двух человек место решает личная встреча.
   */
  showSetsRatio?: boolean;
  /** «paper» — тёплые карточки страницы турнира; по умолчанию прежняя «шахматка». */
  look?: "sheet" | "paper";
}

/** Очки в круговой системе: победа — 2, поражение — 1, техническое поражение — 0. */
const WIN_POINTS = 2;
const LOSS_POINTS = 1;
const TECH_LOSS_POINTS = 0;

const RED = "text-red-600";
const BLUE = "text-blue-700";

/** Цвет кружка игрока: один и тот же в шапке колонки и в строке. */
const DOT_COLORS = [
  "bg-[#4c7a52]",
  "bg-[#2f6d9e]",
  "bg-[#c29a34]",
  "bg-[#6d4a6d]",
  "bg-[#a9563f]",
  "bg-[#3f7a76]",
];

export function dotColor(index: number): string {
  return DOT_COLORS[index % DOT_COLORS.length];
}

export function initial(name: string): string {
  return name.trim().charAt(0).toUpperCase() || "?";
}

/**
 * Классическая турнирная таблица настольного тенниса («шахматка» / cross-table).
 * Строки и столбцы — участники по номерам посева (1..N), по диагонали — тёмное поле.
 * В ячейке сверху очки за встречу (2 — победа, 1 — поражение, 0 — техническое
 * поражение), снизу счёт по сетам. Справа — сумма очков и место в группе.
 */
export function CrossTable({
  title,
  standings,
  matches,
  className,
  showRating = false,
  ratings,
  showSetsRatio = false,
  look = "sheet",
}: CrossTableProps) {
  // Порядок строк и столбцов строго по посевному номеру (№1..N), как в протоколе
  const ordered = [...standings].sort((a, b) => (a.seed || 999) - (b.seed || 999));

  // Сколько участников набрали одинаковое количество очков: соотношение партий
  // показываем только там, где таких участников трое и больше.
  // Участники без сыгранных встреч — не равные очки, а пустая строка: их не считаем.
  const pointsCount = new Map<number, number>();
  for (const row of ordered) {
    if (!row.played) continue;
    const points = typeof row.points === "number" ? row.points : row.wins * WIN_POINTS + row.losses * LOSS_POINTS;
    pointsCount.set(points, (pointsCount.get(points) ?? 0) + 1);
  }

  const matchMap = new Map<string, CrossTableMatch>();
  for (const m of matches) {
    matchMap.set(`${m.player_a}|${m.player_b}`, m);
  }

  function cellInfo(playerId: string, opponentId: string) {
    const match = matchMap.get(`${playerId}|${opponentId}`) ?? matchMap.get(`${opponentId}|${playerId}`);
    if (!match) return null;

    const isA = match.player_a === playerId;
    const myScore = isA ? match.score_a : match.score_b;
    const theirScore = isA ? match.score_b : match.score_a;
    if (myScore === null || theirScore === null) return null;

    const techLoss = isA ? Boolean(match.tech_loss_a) : Boolean(match.tech_loss_b);
    const won = match.winner_id ? match.winner_id === playerId : myScore > theirScore;
    const points = techLoss ? TECH_LOSS_POINTS : won ? WIN_POINTS : LOSS_POINTS;

    return { points, myScore, theirScore, won, techLoss };
  }

  // Страница турнира: без тонких рамок по сетке, зато с кружками игроков,
  // записью встреч под фамилией и подсветкой выигранного счёта.
  if (look === "paper") {
    return (
      <div className={cn("overflow-x-auto px-2 pb-3 sm:px-3", className)}>
        <table
          className="w-full table-fixed border-collapse text-center sm:table-auto"
          aria-label={title ?? "Круговая таблица"}
        >
          <thead>
            <tr className="border-b border-paper-line">
              <th scope="col" className="hidden w-8 px-1 py-2 text-[11px] font-medium text-ink-400 sm:table-cell">
                #
              </th>
              <th scope="col" className="w-[42%] px-1 py-2 text-left text-[11px] font-medium text-ink-400 sm:w-auto sm:min-w-[88px] sm:px-2">
                Игроки
              </th>
              {showRating && (
                <th scope="col" className="hidden w-16 px-1 py-2 text-[11px] font-medium text-ink-400 sm:table-cell">
                  Рейтинг
                </th>
              )}
              {ratings && (
                <>
                  <th scope="col" className="hidden w-14 px-1 py-2 text-[11px] font-medium text-ink-400 sm:table-cell">Было</th>
                  <th scope="col" className="hidden w-14 px-1 py-2 text-[11px] font-medium text-ink-400 sm:table-cell">Стало</th>
                  <th scope="col" className="hidden w-12 px-1 py-2 text-[11px] font-medium text-ink-400 sm:table-cell">+/−</th>
                </>
              )}
              {ordered.map((player, index) => (
                <th key={player.athlete_id} scope="col" className="w-[11%] px-0.5 py-2 sm:w-12 sm:px-1">
                  <span
                    className={cn(
                      "mx-auto grid h-6 w-6 place-items-center rounded-full text-[11px] font-semibold text-white",
                      dotColor(index),
                    )}
                  >
                    {player.seed || index + 1}
                  </span>
                </th>
              ))}
              <th scope="col" className="w-[12%] px-0 py-2 text-[11px] font-medium text-ink-400 sm:w-14 sm:px-1">
                Очки
              </th>
              {showSetsRatio && (
                <th
                  scope="col"
                  className="hidden w-14 px-1 py-2 text-[11px] font-medium text-ink-400 sm:table-cell"
                  title="Соотношение партий: только при равенстве очков у трёх и более участников"
                >
                  Соотн
                </th>
              )}
              <th scope="col" className="w-[12%] px-0 py-2 text-[11px] font-medium text-ink-400 sm:w-14 sm:px-1">
                Место
              </th>
            </tr>
          </thead>
          <tbody>
            {ordered.map((row, rowIndex) => {
              const points = typeof row.points === "number" ? row.points : row.wins * WIN_POINTS + row.losses * LOSS_POINTS;
              const rating = ratings?.get(row.athlete_id);
              const before = rating?.rating_before ?? row.rating_before;
              const after = rating?.rating_after ?? null;
              const delta = after === null ? null : after - before;
              const setsDiff = row.sets_for - row.sets_against;

              return (
                <tr key={row.athlete_id} className="border-b border-paper-line last:border-b-0">
                  <td className="hidden px-1 py-2 text-[11px] text-ink-400 tabular-nums sm:table-cell">
                    {row.seed || rowIndex + 1}
                  </td>
                  <td className="px-1 py-2 text-left sm:px-2">
                    <div className="flex items-center gap-1.5 sm:gap-2.5">
                      <span
                        className={cn(
                          "grid h-6 w-6 shrink-0 place-items-center rounded-full text-[10px] font-semibold text-white sm:h-8 sm:w-8 sm:text-[12px]",
                          dotColor(rowIndex),
                        )}
                        aria-hidden="true"
                      >
                        {initial(row.full_name)}
                      </span>
                      <div className="min-w-0">
                        <div className="break-words text-[12px] font-semibold leading-tight text-ink-900 sm:truncate sm:text-[13.5px]">
                          {row.full_name}
                        </div>
                        <div className="mt-0.5 text-[10.5px] leading-tight text-ink-400 tabular-nums sm:text-[11px]">
                          {row.wins}-{row.losses} · {setsDiff > 0 ? "+" : ""}
                          {setsDiff}
                        </div>
                      </div>
                    </div>
                  </td>
                  {showRating && (
                    <td className="hidden px-1 py-2 text-[12px] text-ink-600 tabular-nums sm:table-cell">
                      {formatRating(row.rating_before)}
                    </td>
                  )}
                  {ratings && (
                    <>
                      <td className="hidden px-1 py-2 text-[12px] text-ink-600 tabular-nums sm:table-cell">
                        {formatRating(before)}
                      </td>
                      <td className="hidden px-1 py-2 text-[12px] font-semibold text-ink-900 tabular-nums sm:table-cell">
                        {after === null ? "—" : formatRating(after)}
                      </td>
                      <td
                        className={cn(
                          "hidden px-1 py-2 text-[12px] font-semibold tabular-nums sm:table-cell",
                          delta === null
                            ? "text-ink-400"
                            : delta > 0
                              ? "text-olive-700"
                              : delta < 0
                                ? "text-clay-700"
                                : "text-ink-600",
                        )}
                      >
                        {delta === null ? "—" : `${delta > 0 ? "+" : ""}${formatRating(delta)}`}
                      </td>
                    </>
                  )}

                  {ordered.map((col) => {
                    if (col.athlete_id === row.athlete_id) {
                      return (
                        <td key={col.athlete_id} className="px-0.5 py-1.5 sm:px-1" aria-label="—">
                          <span className="mx-auto block h-7 rounded-md bg-paper-soft" aria-hidden="true" />
                        </td>
                      );
                    }

                    const cell = cellInfo(row.athlete_id, col.athlete_id);
                    if (!cell) {
                      return (
                        <td key={col.athlete_id} className="px-0.5 py-1.5 text-[11px] text-ink-400 sm:px-1">
                          ·
                        </td>
                      );
                    }

                    return (
                      <td
                        key={col.athlete_id}
                        className="px-0.5 py-1.5 align-middle select-none sm:px-1"
                        title={cell.techLoss ? "Техническое поражение" : undefined}
                      >
                        <span
                          className={cn(
                            "inline-flex justify-center rounded-md py-1 text-[10.5px] font-semibold leading-none tabular-nums sm:min-w-[40px] sm:px-1.5 sm:text-[12px]",
                            cell.techLoss
                              ? "bg-paper-soft text-ink-400"
                              : cell.won
                                ? "bg-clay-100 text-clay-700"
                                : "text-ink-400",
                          )}
                        >
                          {cell.myScore}:{cell.theirScore}
                        </span>
                      </td>
                    );
                  })}

                  <td className="px-0.5 py-2 text-[13px] font-semibold text-ink-900 tabular-nums sm:px-1 sm:text-[14px]">
                    {row.played > 0 ? points : "—"}
                  </td>
                  {showSetsRatio && (
                    <td className="hidden px-1 py-2 text-[12px] whitespace-nowrap text-ink-600 sm:table-cell">
                      {row.played > 0 && (pointsCount.get(points) ?? 0) >= 3
                        ? `${row.sets_for}:${row.sets_against}`
                        : ""}
                    </td>
                  )}
                  <td className="px-0.5 py-2 text-[13px] font-semibold text-clay-700 sm:px-1 sm:text-[14px]">
                    {row.place || "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className={cn("overflow-x-auto", className)}>
      <table
        className="w-full min-w-[640px] border-collapse border border-graphite-500 bg-white text-center"
        aria-label={title ?? "Круговая таблица"}
      >
        <thead>
          <tr className="bg-graphite-100">
            <th scope="col" className="w-8 border border-graphite-500 px-1 py-1.5 font-display text-[12px] font-bold text-graphite-900">
              №
            </th>
            <th scope="col" className="w-48 border border-graphite-500 px-2 py-1.5 text-left font-display text-[12px] font-bold text-graphite-900">
              участник
            </th>
            {showRating && (
              <th scope="col" className="w-16 border border-graphite-500 px-1 py-1.5 text-center font-display text-[12px] font-bold text-graphite-900">
                Рейтинг
              </th>
            )}
            {ratings && (
              <>
                <th scope="col" className="w-14 border border-graphite-500 px-1 py-1.5 text-center font-display text-[12px] font-bold text-graphite-900">
                  Было
                </th>
                <th scope="col" className="w-14 border border-graphite-500 px-1 py-1.5 text-center font-display text-[12px] font-bold text-graphite-900">
                  Стало
                </th>
                <th scope="col" className="w-12 border border-graphite-500 px-1 py-1.5 text-center font-display text-[12px] font-bold text-graphite-900">
                  +/−
                </th>
              </>
            )}
            {ordered.map((player, index) => (
              <th
                key={player.athlete_id}
                scope="col"
                className="w-12 border border-graphite-500 px-1 py-1.5 font-display text-[12px] font-bold text-graphite-900"
              >
                {player.seed || index + 1}
              </th>
            ))}
            <th scope="col" className="w-14 border border-graphite-500 px-1 py-1.5 font-display text-[12px] font-bold text-graphite-900">
              Очки
            </th>
            {showSetsRatio && (
              <th scope="col" className="w-16 border border-graphite-500 px-1 py-1.5 font-display text-[12px] font-bold text-graphite-900" title="Соотношение партий: только при равенстве очков у трёх и более участников">
                Соотн
              </th>
            )}
            <th scope="col" className="w-14 border border-graphite-500 px-1 py-1.5 font-display text-[12px] font-bold text-graphite-900">
              Место
            </th>
          </tr>
        </thead>
        <tbody>
          {ordered.map((row, rowIndex) => {
            const points = typeof row.points === "number" ? row.points : row.wins * WIN_POINTS + row.losses * LOSS_POINTS;
            const rating = ratings?.get(row.athlete_id);
            const before = rating?.rating_before ?? row.rating_before;
            const after = rating?.rating_after ?? null;
            const delta = after === null ? null : after - before;

            return (
              <tr key={row.athlete_id}>
                <td className="border border-graphite-500 px-1 py-1 font-display text-[13px] font-bold text-graphite-900">
                  {row.seed || rowIndex + 1}
                </td>
                <td className="border border-graphite-500 px-2 py-1 text-left text-[13px] font-medium text-graphite-900 whitespace-nowrap">
                  {row.full_name}
                </td>
                {showRating && (
                  <td className="border border-graphite-500 px-1 py-1 text-center font-display text-[12px] text-graphite-600 whitespace-nowrap tabular-nums">
                    {formatRating(row.rating_before)}
                  </td>
                )}
                {ratings && (
                  <>
                    <td className="border border-graphite-500 px-1 py-1 text-center font-display text-[12px] text-graphite-600 whitespace-nowrap tabular-nums">
                      {formatRating(before)}
                    </td>
                    <td className="border border-graphite-500 px-1 py-1 text-center font-display text-[12px] text-graphite-900 whitespace-nowrap tabular-nums">
                      {after === null ? "—" : formatRating(after)}
                    </td>
                    <td
                      className={cn(
                        "border border-graphite-500 px-1 py-1 text-center font-display text-[12px] font-bold whitespace-nowrap tabular-nums",
                        delta === null
                          ? "text-graphite-500"
                          : delta > 0
                            ? "text-emerald-700"
                            : delta < 0
                              ? "text-accent-700"
                              : "text-graphite-600",
                      )}
                    >
                      {delta === null ? "—" : `${delta > 0 ? "+" : ""}${formatRating(delta)}`}
                    </td>
                  </>
                )}

                {ordered.map((col) => {
                  if (col.athlete_id === row.athlete_id) {
                    return (
                      <td
                        key={col.athlete_id}
                        className="border border-graphite-500 bg-graphite-600"
                        aria-label="—"
                      />
                    );
                  }

                  const cell = cellInfo(row.athlete_id, col.athlete_id);
                  if (!cell) {
                    return (
                      <td
                        key={col.athlete_id}
                        className="border border-graphite-500 px-1 py-1 text-[11px] text-graphite-300"
                      >
                        ·
                      </td>
                    );
                  }

                  return (
                    <td
                      key={col.athlete_id}
                      className="border border-graphite-500 px-1 py-0.5 align-middle leading-tight select-none"
                      title={cell.techLoss ? "Техническое поражение" : undefined}
                    >
                      <div
                        className={cn(
                          "font-display text-[13px] font-bold leading-none",
                          cell.techLoss ? "text-graphite-500" : cell.won ? RED : BLUE,
                        )}
                      >
                        {cell.points}
                      </div>
                      <div
                        className={cn(
                          "mt-0.5 font-display text-[11px] font-semibold leading-none",
                          cell.won ? RED : BLUE,
                        )}
                      >
                        {cell.myScore}-{cell.theirScore}
                      </div>
                    </td>
                  );
                })}

                <td className="border border-graphite-500 px-1 py-1 font-display text-[14px] font-bold text-graphite-900">
                  {row.played > 0 ? points : "—"}
                </td>
                {showSetsRatio && (
                  <td className="border border-graphite-500 px-1 py-1 font-display text-[12px] text-graphite-700 whitespace-nowrap">
                    {row.played > 0 && (pointsCount.get(points) ?? 0) >= 3
                      ? `${row.sets_for}:${row.sets_against}`
                      : ""}
                  </td>
                )}
                <td className="border border-graphite-500 px-1 py-1 font-display text-[14px] font-bold text-red-600">
                  {row.place || "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
