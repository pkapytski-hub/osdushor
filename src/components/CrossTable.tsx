import { useState } from "react";
import { Link } from "react-router-dom";
import { cn, formatRating } from "@/lib/utils";
import { setsRatioColumn, standingPoints } from "@/lib/sets-ratio";
import { SetsRatioHint } from "@/components/ui/Hint";

/** Строка таблицы: подходит и сохранённый вид турнира, и черновик конструктора. */
export interface CrossTableRow {
  athlete_id: string;
  full_name: string;
  /** Ссылка на карточку спортсмена; нет — фамилия без ссылки. */
  href?: string | null;
  /** Год рождения: отдельной колонкой сразу после фамилии. */
  birth_year?: number | null;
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
  /** Колонка «Год рождения» сразу после фамилии. */
  showBirthYear?: boolean;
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

/** Красная ракетка для диагонали шахматки: участник не встречается сам с собой. */
function PaddleMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cn("mx-auto block", className)} aria-hidden="true">
      <path d="M14.6 15.2 19.4 20.2" stroke="#8a5a24" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M13.6 14.4 17.6 18.4" stroke="#514b42" strokeWidth="2.2" strokeLinecap="round" />
      <ellipse cx="9.6" cy="9.2" rx="6.7" ry="7" fill="#d63b3b" stroke="#9c2323" strokeWidth="0.8" />
      <path
        d="M5.4 7.2a5.9 5.9 0 0 1 3.2-2.6"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.6"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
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
  showBirthYear = false,
  ratings,
  showSetsRatio = false,
  look = "sheet",
}: CrossTableProps) {
  // Черта у закреплённой фамилии нужна только после прокрутки вбок.
  const [scrolled, setScrolled] = useState(false);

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

  // Страница турнира: без тонких рамок по сетке, с подсветкой выигранного
  // счёта. На телефоне таблица та же, что на ПК: если не помещается, её
  // можно прокрутить вбок. Номер и фамилия закреплены слева, чтобы при
  // прокрутке было видно, чья это строка.
  if (look === "paper") {
    const matrix = (
        <table
          className="w-full table-auto border-collapse text-center"
          aria-label={title ?? "Круговая таблица"}
        >
          <thead>
            <tr className="border-b border-paper-line">
              <th
                scope="col"
                className="sticky left-0 z-20 w-8 min-w-8 bg-white px-1 py-2 text-[11px] font-medium text-ink-600"
              >
                #
              </th>
              <th
                scope="col"
                className={cn(
                  "sticky left-8 z-20 w-[1%] min-w-[88px] bg-white px-2 py-2 text-left text-[11px] font-medium text-ink-600",
                  scrolled && "border-r border-paper-line",
                )}
              >
                Игроки
              </th>
              {showBirthYear && (
                <th
                  scope="col"
                  className="w-14 min-w-14 py-2 pl-2 pr-3 text-left text-[11px] font-medium text-ink-600"
                  title="Год рождения"
                >
                  Год
                </th>
              )}
              {showRating && (
                <th scope="col" className="w-16 px-1 py-2 text-[11px] font-medium text-ink-600">
                  Рейтинг
                </th>
              )}
              {ratings && (
                <>
                  <th scope="col" className="w-14 px-1 py-2 text-[11px] font-medium text-ink-600">Было</th>
                  <th scope="col" className="w-14 px-1 py-2 text-[11px] font-medium text-ink-600">Стало</th>
                  <th scope="col" className="w-12 px-1 py-2 text-[11px] font-medium text-ink-600">+/−</th>
                </>
              )}
              {ordered.map((player, index) => (
                <th
                  key={player.athlete_id}
                  scope="col"
                  className="w-12 px-1 py-2 text-[11px] font-medium text-ink-600 tabular-nums"
                >
                  {player.seed || index + 1}
                </th>
              ))}
              <th
                scope="col"
                className="hidden w-8 px-1 py-2 text-[11px] font-medium text-ink-600 sm:table-cell"
                title="Игры"
              >
                И
              </th>
              <th scope="col" className="w-8 px-1 py-2 text-[11px] font-medium text-ink-600" title="Победы">
                В
              </th>
              <th scope="col" className="w-8 px-1 py-2 text-[11px] font-medium text-ink-600" title="Поражения">
                П
              </th>
              <th scope="col" className="w-14 px-1 py-2 text-[11px] font-medium text-ink-600">
                Очки
              </th>
              {showSetsRatio && ratio.show && (
                <th
                  scope="col"
                  className="w-14 px-1 py-2 text-[11px] font-medium text-ink-600"
                >
                  <span className="inline-flex items-center gap-0.5">
                    Соотн
                    <SetsRatioHint />
                  </span>
                </th>
              )}
              <th scope="col" className="w-14 px-1 py-2 text-[11px] font-medium text-ink-600">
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
                  <td className="sticky left-0 z-10 w-8 min-w-8 bg-white px-1 py-2 text-[11px] text-ink-600 tabular-nums">
                    {row.seed || rowIndex + 1}
                  </td>
                  <td
                    className={cn(
                      "sticky left-8 z-10 w-[1%] min-w-[88px] bg-white px-1.5 py-2 text-left sm:px-2",
                      scrolled && "border-r border-paper-line",
                    )}
                  >
                    <div className="whitespace-nowrap text-[13.5px] font-semibold leading-tight text-ink-900">
                      {row.href ? (
                        <Link to={row.href} className="transition-colors hover:text-clay-700">
                          {row.full_name}
                        </Link>
                      ) : (
                        row.full_name
                      )}
                    </div>
                  </td>
                  {showBirthYear && (
                    <td className="w-14 min-w-14 whitespace-nowrap py-2 pl-2 pr-3 text-left text-[12px] font-medium text-ink-900 tabular-nums">
                      {row.birth_year ?? "—"}
                    </td>
                  )}
                  {showRating && (
                    <td className="px-1 py-2 text-[12px] text-ink-900 tabular-nums">
                      {formatRating(row.rating_before)}
                    </td>
                  )}
                  {ratings && (
                    <>
                      <td className="px-1 py-2 text-[12px] text-ink-900 tabular-nums">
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
                                : "text-ink-700",
                        )}
                      >
                        {delta === null ? "—" : `${delta > 0 ? "+" : ""}${formatRating(delta)}`}
                      </td>
                    </>
                  )}

                  {ordered.map((col) => {
                    if (col.athlete_id === row.athlete_id) {
                      return (
                        <td key={col.athlete_id} className="px-1 py-1.5" aria-label="играет сам с собой">
                          <span className="mx-auto flex h-7 items-center justify-center rounded-md bg-paper-soft text-ink-400">
                            <PaddleMark className="h-5 w-5" />
                          </span>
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
                              ? "bg-paper-soft text-ink-600"
                              : cell.won
                                ? "bg-clay-100 text-clay-700"
                                : "text-ink-700",
                          )}
                        >
                          {cell.myScore}:{cell.theirScore}
                        </span>
                      </td>
                    );
                  })}

                  <td className="hidden px-1 py-2 text-[12px] text-ink-900 tabular-nums sm:table-cell">
                    {row.played > 0 ? row.played : "—"}
                  </td>
                  <td className="px-1 py-2 text-[12px] text-ink-900 tabular-nums">
                    {row.played > 0 ? row.wins : "—"}
                  </td>
                  <td className="px-1 py-2 text-[12px] text-ink-900 tabular-nums">
                    {row.played > 0 ? row.losses : "—"}
                  </td>
                  <td className="px-1 py-2 text-[14px] font-semibold text-ink-900 tabular-nums">
                    {row.played > 0 ? points : "—"}
                  </td>
                  {showSetsRatio && ratio.show && (
                    <td className="px-1 py-2 text-[12px] whitespace-nowrap text-ink-900">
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
      <div
        className={cn("overflow-x-auto", className)}
        onScroll={(event) => {
          const next = event.currentTarget.scrollLeft > 0;
          if (next !== scrolled) setScrolled(next);
        }}
      >
        {matrix}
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
            {showBirthYear && (
              <th
                scope="col"
                className="w-16 border border-graphite-500 px-2 py-1.5 text-center font-display text-[12px] font-bold text-graphite-900"
                title="Год рождения"
              >
                Год
              </th>
            )}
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
              <th scope="col" className="w-16 border border-graphite-500 px-1 py-1.5 font-display text-[12px] font-bold text-graphite-900">
                <span className="inline-flex items-center gap-0.5">
                  Соотн
                  <SetsRatioHint />
                </span>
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
                {showBirthYear && (
                  <td className="border border-graphite-500 px-2 py-1 text-center font-display text-[12px] text-graphite-600 whitespace-nowrap tabular-nums">
                    {row.birth_year ?? "—"}
                  </td>
                )}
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
                        className="border border-graphite-500 bg-graphite-600 px-1 py-1 text-graphite-300"
                        aria-label="играет сам с собой"
                      >
                        <PaddleMark className="h-4 w-4" />
                      </td>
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
