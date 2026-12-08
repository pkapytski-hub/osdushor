import { cn, formatRating } from "@/lib/utils";
import { setsRatioColumn, standingPoints } from "@/lib/sets-ratio";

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

/** Фамилия для узкой карточки на телефоне: полное имя не помещается. */
function surname(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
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

  // Колонка «Соотн»: только при равенстве очков у трёх и более участников.
  const ratio = setsRatioColumn(ordered, matches);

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

  // Страница турнира: без тонких рамок по сетке, зато с кружками игроков
  // и подсветкой выигранного счёта. Шахматка шириной около 500 px на телефоне
  // не помещается, поэтому ниже md те же данные идут карточками — без прокрутки вбок.
  if (look === "paper") {
    const phoneRows = (
      <ul className="space-y-2" aria-label={title ?? "Круговая таблица"}>
        {ordered.map((row, rowIndex) => {
          const points = standingPoints(row);
          const ratioValue = ratio.show ? ratio.valueOf(row) : null;

          return (
            <li
              key={row.athlete_id}
              className="rounded-lg border border-paper-line px-2.5 py-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-start gap-2">
                  <span
                    className={cn(
                      "mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full text-[10.5px] font-semibold text-white",
                      dotColor(rowIndex),
                    )}
                    aria-hidden="true"
                  >
                    {initial(row.full_name)}
                  </span>
                  <span className="min-w-0 break-words text-[13px] font-semibold leading-tight text-ink-900">
                    {row.full_name}
                  </span>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-[13.5px] font-semibold leading-none text-ink-900 tabular-nums">
                    {row.played > 0 ? points : "—"}
                    <span className="ml-1 text-[10.5px] font-medium text-ink-400">очк.</span>
                  </div>
                  <div className="mt-1 text-[10.5px] leading-none text-ink-400">
                    место <span className="font-semibold text-clay-700">{row.place || "—"}</span>
                  </div>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-baseline gap-x-2.5 gap-y-1 text-[11.5px]">
                {ordered.map((col) => {
                  if (col.athlete_id === row.athlete_id) return null;
                  const cell = cellInfo(row.athlete_id, col.athlete_id);
                  return (
                    <span
                      key={col.athlete_id}
                      className="inline-flex items-baseline gap-1 whitespace-nowrap"
                      title={cell?.techLoss ? `${col.full_name} — техническое поражение` : col.full_name}
                    >
                      <span className="text-ink-400">{surname(col.full_name)}</span>
                      {cell ? (
                        <span
                          className={cn(
                            "rounded px-1 py-0.5 font-semibold tabular-nums",
                            cell.techLoss
                              ? "bg-paper-soft text-ink-400"
                              : cell.won
                                ? "bg-clay-100 text-clay-700"
                                : "text-ink-400",
                          )}
                        >
                          {cell.myScore}:{cell.theirScore}
                        </span>
                      ) : (
                        <span className="text-ink-400">·</span>
                      )}
                    </span>
                  );
                })}
                {ratio.show && (
                  <span
                    className="ml-auto inline-flex items-baseline gap-1 whitespace-nowrap text-[11px] text-ink-400"
                    title="Отношение выигранных партий к проигранным только во встречах между участниками с равными очками. Показывается, когда таких трое и более."
                  >
                    Соотн{" "}
                    <span className="font-semibold text-ink-900 tabular-nums">{ratioValue ?? "—"}</span>
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    );

    const matrix = (
        <table
          className="w-full table-auto border-collapse text-center"
          aria-label={title ?? "Круговая таблица"}
        >
          <thead>
            <tr className="border-b border-paper-line">
              <th scope="col" className="w-8 px-1 py-2 text-[11px] font-medium text-ink-400">
                #
              </th>
              <th scope="col" className="min-w-[88px] px-2 py-2 text-left text-[11px] font-medium text-ink-400">
                Игроки
              </th>
              {showRating && (
                <th scope="col" className="w-16 px-1 py-2 text-[11px] font-medium text-ink-400">
                  Рейтинг
                </th>
              )}
              {ratings && (
                <>
                  <th scope="col" className="w-14 px-1 py-2 text-[11px] font-medium text-ink-400">Было</th>
                  <th scope="col" className="w-14 px-1 py-2 text-[11px] font-medium text-ink-400">Стало</th>
                  <th scope="col" className="w-12 px-1 py-2 text-[11px] font-medium text-ink-400">+/−</th>
                </>
              )}
              {ordered.map((player, index) => (
                <th key={player.athlete_id} scope="col" className="w-12 px-1 py-2">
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
              <th
                scope="col"
                className="hidden w-8 px-1 py-2 text-[11px] font-medium text-ink-400 sm:table-cell"
                title="Игры"
              >
                И
              </th>
              <th scope="col" className="w-8 px-1 py-2 text-[11px] font-medium text-ink-400" title="Победы">
                В
              </th>
              <th scope="col" className="w-8 px-1 py-2 text-[11px] font-medium text-ink-400" title="Поражения">
                П
              </th>
              <th scope="col" className="w-14 px-1 py-2 text-[11px] font-medium text-ink-400">
                Очки
              </th>
              {showSetsRatio && ratio.show && (
                <th
                  scope="col"
                  className="w-14 px-1 py-2 text-[11px] font-medium text-ink-400"
                  title="Отношение выигранных партий к проигранным только во встречах между участниками с равными очками. Показывается, когда таких трое и более."
                >
                  Соотн
                </th>
              )}
              <th scope="col" className="w-14 px-1 py-2 text-[11px] font-medium text-ink-400">
                Место
              </th>
            </tr>
          </thead>
          <tbody>
            {ordered.map((row, rowIndex) => {
              const points = standingPoints(row);
              const rating = ratings?.get(row.athlete_id);
              const before = rating?.rating_before ?? row.rating_before;
              const after = rating?.rating_after ?? null;
              const delta = after === null ? null : after - before;

              return (
                <tr key={row.athlete_id} className="border-b border-paper-line last:border-b-0">
                  <td className="px-1 py-2 text-[11px] text-ink-400 tabular-nums">
                    {row.seed || rowIndex + 1}
                  </td>
                  <td className="px-2 py-2 text-left">
                    <div className="flex items-center gap-2.5">
                      <span
                        className={cn(
                          "grid h-8 w-8 shrink-0 place-items-center rounded-full text-[12px] font-semibold text-white",
                          dotColor(rowIndex),
                        )}
                        aria-hidden="true"
                      >
                        {initial(row.full_name)}
                      </span>
                      <div className="min-w-0">
                        <div className="break-words text-[13.5px] font-semibold leading-tight text-ink-900">
                          {row.full_name}
                        </div>
                      </div>
                    </div>
                  </td>
                  {showRating && (
                    <td className="px-1 py-2 text-[12px] text-ink-600 tabular-nums">
                      {formatRating(row.rating_before)}
                    </td>
                  )}
                  {ratings && (
                    <>
                      <td className="px-1 py-2 text-[12px] text-ink-600 tabular-nums">
                        {formatRating(before)}
                      </td>
                      <td className="px-1 py-2 text-[12px] font-semibold text-ink-900 tabular-nums">
                        {after === null ? "—" : formatRating(after)}
                      </td>
                      <td
                        className={cn(
                          "px-1 py-2 text-[12px] font-semibold tabular-nums",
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
                        <td key={col.athlete_id} className="px-1 py-1.5" aria-label="—">
                          <span className="mx-auto block h-7 rounded-md bg-paper-soft" aria-hidden="true" />
                        </td>
                      );
                    }

                    const cell = cellInfo(row.athlete_id, col.athlete_id);
                    if (!cell) {
                      return (
                        <td key={col.athlete_id} className="px-1 py-1.5 text-[11px] text-ink-400">
                          ·
                        </td>
                      );
                    }

                    return (
                      <td
                        key={col.athlete_id}
                        className="px-1 py-1.5 align-middle select-none"
                        title={cell.techLoss ? "Техническое поражение" : undefined}
                      >
                        <span
                          className={cn(
                            "inline-flex min-w-[40px] justify-center rounded-md px-1.5 py-1 text-[12px] font-semibold leading-none tabular-nums",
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

                  <td className="hidden px-1 py-2 text-[12px] text-ink-600 tabular-nums sm:table-cell">
                    {row.played > 0 ? row.played : "—"}
                  </td>
                  <td className="px-1 py-2 text-[12px] text-ink-600 tabular-nums">
                    {row.played > 0 ? row.wins : "—"}
                  </td>
                  <td className="px-1 py-2 text-[12px] text-ink-600 tabular-nums">
                    {row.played > 0 ? row.losses : "—"}
                  </td>
                  <td className="px-1 py-2 text-[14px] font-semibold text-ink-900 tabular-nums">
                    {row.played > 0 ? points : "—"}
                  </td>
                  {showSetsRatio && ratio.show && (
                    <td className="px-1 py-2 text-[12px] whitespace-nowrap text-ink-600">
                      {ratio.valueOf(row)}
                    </td>
                  )}
                  <td className="px-1 py-2 text-[14px] font-semibold text-clay-700">
                    {row.place || "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
    );

    // Отступы и вынос на всю ширину карточки задаёт страница через className.
    return (
      <div className={cn("overflow-x-auto", className)}>
        <div className="md:hidden">{phoneRows}</div>
        <div className="hidden md:block">{matrix}</div>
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
            {showSetsRatio && ratio.show && (
              <th scope="col" className="w-16 border border-graphite-500 px-1 py-1.5 font-display text-[12px] font-bold text-graphite-900" title="Отношение выигранных партий к проигранным только во встречах между участниками с равными очками. Показывается, когда таких трое и более.">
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
            const points = standingPoints(row);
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
                {showSetsRatio && ratio.show && (
                  <td className="border border-graphite-500 px-1 py-1 font-display text-[12px] text-graphite-700 whitespace-nowrap">
                    {ratio.valueOf(row)}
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
