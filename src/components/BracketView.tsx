import type { TournamentMatch, TournamentPlayoffRound } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Высота одной «дорожки» сетки: карточка занимает три дорожки. */
const ROW_HEIGHT = 26;

/** Цвет кружка игрока в тёплом варианте сетки: один и тот же для одного имени. */
const CARD_COLORS = [
  "bg-[#4c7a52]",
  "bg-[#2f6d9e]",
  "bg-[#c29a34]",
  "bg-[#6d4a6d]",
  "bg-[#a9563f]",
  "bg-[#3f7a76]",
];

function nameColor(name: string): string {
  let sum = 0;
  for (let index = 0; index < name.length; index += 1) sum += name.charCodeAt(index);
  return CARD_COLORS[sum % CARD_COLORS.length];
}

function nameInitial(name: string): string {
  return name.trim().charAt(0).toUpperCase() || "?";
}

function groupBlocks(rounds: TournamentPlayoffRound[]): TournamentPlayoffRound[][] {
  const blocks: TournamentPlayoffRound[][] = [];
  const indexByPlace = new Map<string, number>();
  for (const round of rounds) {
    const key = String(round.place_from ?? 0);
    const found = indexByPlace.get(key);
    if (found === undefined) {
      indexByPlace.set(key, blocks.length);
      blocks.push([round]);
      continue;
    }
    blocks[found].push(round);
  }
  return blocks;
}

/** Сколько карточек рисует круг: пустые места схемы тоже считаются. */
function roundCards(round: TournamentPlayoffRound, stale: boolean): number {
  return stale ? round.matches.length : Math.max(round.planned ?? round.matches.length, round.matches.length);
}

/**
 * Числа блока для шапки: сколько карточек нарисовано и сколько из них сыграно.
 * Шапка блока и счётчики над сеткой берут числа отсюда, чтобы не разойтись.
 */
function blockCounts(block: TournamentPlayoffRound[]): { cards: number; played: number } {
  const stale = block.some((round) => round.extra);
  let cards = 0;
  let played = 0;
  for (const round of block) {
    cards += roundCards(round, stale);
    played += round.matches.filter((match) => match.score_a !== null && match.score_b !== null).length;
  }
  // Встречи заводятся по мере определения участников, поэтому полное число
  // берём из диапазона мест блока: за N мест играют N − 1 встречу.
  const from = block[0]?.place_from ?? null;
  const to = block.every((round) => round.place_to !== null)
    ? Math.max(...block.map((round) => Number(round.place_to)))
    : null;
  const planned = !stale && from !== null && to !== null ? Math.max(cards, to - from) : cards;
  return { cards: planned, played };
}

/**
 * Сколько встреч показывают сетки и сколько из них сыграно. Считаем теми же
 * блоками и кругами, что и карточки, чтобы счётчик над сеткой не расходился.
 */
export function bracketTotals(roundsList: TournamentPlayoffRound[][]): { total: number; played: number } {
  let total = 0;
  let played = 0;
  for (const rounds of roundsList) {
    for (const block of groupBlocks(rounds)) {
      const counts = blockCounts(block);
      total += counts.cards;
      played += counts.played;
    }
  }
  return { total, played };
}

function blockTitle(block: TournamentPlayoffRound[]): string {
  const from = block[0]?.place_from ?? null;
  if (from === null) return "Плей-офф";
  const to = Math.max(...block.map((round) => round.place_to ?? round.place_from ?? 0));
  if (from === 1) return `Основная сетка · места 1–${to}`;
  return `За места ${from}–${to}`;
}

/**
 * Встреча, после которой место окончательно. Место подписывают только там —
 * как в книге, где «1 место» и «2 место» стоят у финала, а не в первом круге.
 */
function lastMatchByAthlete(rounds: TournamentPlayoffRound[]): Map<string, string> {
  const ordered = rounds
    .flatMap((round) => round.matches)
    .map((match, index) => ({ match, index }))
    .sort((a, b) => (a.match.number ?? a.index) - (b.match.number ?? b.index) || a.index - b.index);
  const result = new Map<string, string>();
  for (const { match } of ordered) {
    if (match.score_a === null || match.score_b === null) continue;
    result.set(match.player_a, match.id);
    result.set(match.player_b, match.id);
  }
  return result;
}

/**
 * Счёт строки в сетке. Техническую победу пишем как в протоколе — «w» у победителя
 * и 0 у соперника, чтобы её не путали с обычным счётом 3:0.
 */
function scoreLabel(match: TournamentMatch, side: "a" | "b"): number | string | null {
  const own = side === "a" ? match.score_a : match.score_b;
  if (own === null) return null;
  const lostByTech = side === "a" ? match.tech_loss_a : match.tech_loss_b;
  const wonByTech = side === "a" ? match.tech_loss_b : match.tech_loss_a;
  if (lostByTech) return 0;
  if (wonByTech) return "w";
  return own;
}

/**
 * Стол и время встречи под именами: родители ищут ребёнка на сетке и сразу
 * видят, куда идти. Вызов на стол помечаем точкой, как на табло.
 */
function matchMeta(match: TournamentMatch): string {
  const parts: string[] = [];
  if (match.table_no) parts.push(`Стол ${match.table_no}`);
  const time = match.scheduled_at ? /T(\d{2}:\d{2})/.exec(match.scheduled_at)?.[1] : null;
  if (time) parts.push(time);
  if (match.called_at) parts.push("вызвана");
  return parts.join(" · ");
}

function MatchCard({
  match,
  places,
  lastMatch,
  birthYears,
  style,
  look = "sheet",
}: {
  match: TournamentMatch;
  places?: Map<string, number>;
  lastMatch?: Map<string, string>;
  /** Год рождения по фамилии: подписывается рядом с именем в карточке. */
  birthYears?: Map<string, number | null>;
  style?: React.CSSProperties;
  look?: "sheet" | "paper";
}) {
  const played = match.score_a !== null && match.score_b !== null;
  const placeFor = (id: string): number | null =>
    lastMatch?.get(id) === match.id ? places?.get(id) ?? null : null;
  const meta = matchMeta(match);
  const rows = [
    {
      name: match.player_a_name,
      score: scoreLabel(match, "a"),
      winner: match.winner_id !== null && match.winner_id === match.player_a,
      place: placeFor(match.player_a),
      birthYear: birthYears?.get(match.player_a_name) ?? null,
    },
    {
      name: match.player_b_name,
      score: scoreLabel(match, "b"),
      winner: match.winner_id !== null && match.winner_id === match.player_b,
      place: placeFor(match.player_b),
      birthYear: birthYears?.get(match.player_b_name) ?? null,
    },
  ];

  // Тёплый вариант: белая карточка с тенью, кружок игрока и счёт в плашке.
  if (look === "paper") {
    return (
      <div
        style={style}
        title={match.tech_loss_a || match.tech_loss_b ? "Техническая победа: соперник отдал встречу" : undefined}
        className={cn(
          "flex h-full flex-col justify-center gap-1 rounded-lg border bg-white px-2 py-1.5 shadow-[0_1px_3px_rgba(45,41,33,0.07)]",
          played ? "border-paper-line" : "border-dashed border-paper-line",
        )}
      >
        {rows.map((row, index) => (
          <div key={index} className="flex items-center gap-1.5 leading-tight">
            {row.name ? (
              <span
                className={cn(
                  "grid h-5 w-5 shrink-0 place-items-center rounded-full text-[9.5px] font-semibold text-white",
                  nameColor(row.name),
                )}
                aria-hidden="true"
              >
                {nameInitial(row.name)}
              </span>
            ) : (
              <span
                className="h-5 w-5 shrink-0 rounded-full border border-dashed border-paper-line"
                aria-hidden="true"
              />
            )}
            {/* На телефоне год и место уходят под фамилию: иначе они отнимают
                у неё место и она обрезается в «Шульга Т…». */}
            <span className="min-w-0 flex-1">
              <span
                className={cn(
                  "block truncate text-[11.5px]",
                  row.winner ? "font-semibold text-ink-900" : played ? "text-ink-600" : "text-ink-400",
                )}
              >
                {row.name || "—"}
              </span>
              {(row.birthYear !== null || row.place !== null) && (
                <span className="mt-0.5 block truncate text-[9px] leading-tight text-ink-400 sm:hidden">
                  {row.birthYear !== null && <span title="Год рождения">{row.birthYear}</span>}
                  {row.birthYear !== null && row.place !== null && " · "}
                  {row.place !== null && (
                    <span className="font-semibold text-clay-700" title={`Занятое место: ${row.place}`}>
                      {row.place} место
                    </span>
                  )}
                </span>
              )}
            </span>
            {row.birthYear !== null && (
              <span className="hidden shrink-0 text-[9.5px] tabular-nums text-ink-400 sm:inline" title="Год рождения">
                {row.birthYear}
              </span>
            )}
            {row.place !== null && (
              <span
                className="hidden shrink-0 rounded bg-clay-100 px-1 text-[9px] font-semibold leading-[1.6] text-clay-700 sm:inline"
                title={`Занятое место: ${row.place}`}
              >
                {row.place} место
              </span>
            )}
            <span
              className={cn(
                "w-6 shrink-0 rounded bg-paper-soft py-0.5 text-center text-[11px] tabular-nums",
                row.winner ? "font-semibold text-ink-900" : "text-ink-400",
              )}
            >
              {row.score ?? "—"}
            </span>
          </div>
        ))}
        {meta && (
          <div className="flex items-center gap-1.5 pl-6 text-[9.5px] leading-tight text-ink-400">
            {match.called_at && (
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-clay-500" aria-hidden="true" />
            )}
            <span className="truncate">{meta}</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      style={style}
      title={match.tech_loss_a || match.tech_loss_b ? "Техническая победа: соперник отдал встречу" : undefined}
      className={cn(
        "flex h-full flex-col justify-center gap-1 border bg-white px-3",
        played ? "border-navy-200" : "border-dashed border-navy-100",
      )}
    >
      {rows.map((row, index) => (
        <div
          key={index}
          className={cn(
            "flex items-center gap-2 text-[12px] leading-tight",
            row.winner ? "font-semibold text-navy-900" : played ? "text-graphite-500" : "text-graphite-700",
          )}
        >
          <span className={cn("h-2.5 w-0.5 shrink-0", row.winner ? "bg-accent-600" : "bg-transparent")} aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{row.name || "—"}</span>
          {row.birthYear !== null && (
            <span className="shrink-0 font-display text-[11px] tabular-nums text-graphite-500" title="Год рождения">
              {row.birthYear}
            </span>
          )}
          {row.place !== null && (
            <span
              className="shrink-0 border border-accent-600/40 bg-accent-50 px-1 font-display text-[9px] leading-[1.5] text-accent-700"
              title={`Занятое место: ${row.place}`}
            >
              {row.place} место
            </span>
          )}
          <span className={cn("w-5 shrink-0 text-right font-display tabular-nums", row.winner ? "text-navy-900" : "text-graphite-500")}>
            {row.score ?? ""}
          </span>
        </div>
      ))}
      {meta && (
        <div className="flex items-center gap-1.5 text-[10px] leading-tight text-graphite-500">
          {match.called_at && (
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent-600" aria-hidden="true" />
          )}
          <span className="truncate">{meta}</span>
        </div>
      )}
    </div>
  );
}

/** Пустая карточка будущей встречи: соперники ещё не определились. */
function plannedMatch(round: TournamentPlayoffRound, slot: number): TournamentMatch {
  return {
    id: `planned-${round.place_from ?? 0}-${round.round}-${slot}`,
    stage: "playoff",
    group_no: null,
    round: round.round,
    slot,
    place_from: round.place_from,
    place_to: round.place_to,
    player_a: "",
    player_b: "",
    player_a_name: "",
    player_b_name: "",
    score_a: null,
    score_b: null,
    tech_loss_a: false,
    tech_loss_b: false,
    winner_id: null,
    delta_a: null,
    delta_b: null,
  };
}

function BlockBracket({
  block,
  places,
  lastMatch,
  birthYears,
  look = "sheet",
  layout = "tree",
  title,
}: {
  block: TournamentPlayoffRound[];
  places?: Map<string, number>;
  lastMatch?: Map<string, string>;
  /** Год рождения по фамилии: подписывается рядом с именем в карточках. */
  birthYears?: Map<string, number | null>;
  look?: "sheet" | "paper";
  /** «tree» — сетка с линиями; «columns» — круги столбцами, как в двойной сетке. */
  layout?: "tree" | "columns";
  /** Своё название вместо «Основная сетка · места 1–N». */
  title?: string;
}) {
  // Есть встречи вне схемы: жеребьёвку переделывали, и пустые места схемы
  // могут быть их же следами. Тогда рисуем только заведённые встречи, и счёт
  // в шапке совпадает с числом карточек.
  const stale = block.some((round) => round.extra);
  const cardsOf = (round: TournamentPlayoffRound): number => roundCards(round, stale);
  const rowsCount = Math.max(block[0] ? cardsOf(block[0]) : 0, 1) * 4;
  const { cards: planned, played } = blockCounts(block);

  // Карточки круга: те же, что в сетке, включая ещё не заведённые пары.
  const roundCardList = (round: TournamentPlayoffRound): TournamentMatch[] => {
    const total = cardsOf(round);
    const bySlot = new Map(round.matches.map((match) => [match.slot ?? 0, match]));
    return Array.from(
      { length: total },
      (_, index) => bySlot.get(index + 1) ?? round.matches[index] ?? plannedMatch(round, index + 1),
    );
  };

  return (
    <div
      className={
        look === "paper"
          ? "overflow-hidden rounded-xl border border-paper-line bg-white/70"
          : "rounded-2xl border border-navy-100 bg-white"
      }
    >
      <div
        className={cn(
          "flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1",
          look === "paper"
            ? "border-b border-paper-line px-4 py-2.5"
            : "border-b border-navy-100 bg-mist px-3.5 py-2",
        )}
      >
        {look === "paper" ? (
          <h3 className="font-serif text-[15px] font-semibold text-ink-900">{title ?? blockTitle(block)}</h3>
        ) : (
          <h3 className="font-display text-[12px] uppercase tracking-[0.14em] text-navy-900">
            {title ?? blockTitle(block)}
          </h3>
        )}
        <span
          className={
            look === "paper"
              ? "text-[11.5px] text-ink-400"
              : "text-[11px] uppercase tracking-[0.08em] text-graphite-500"
          }
        >
          {played} из {planned} встреч
        </span>
      </div>
      {/* На телефоне сетка читается хуже, чем стопка кругов: карточки идут сверху
          вниз и не требуют прокрутки вбок. */}
      {look === "paper" && (
        <div className="space-y-4 p-3 sm:hidden">
          {block.map((round) => (
            <div key={`stack:${round.place_from ?? 0}:${round.round}`} className="space-y-2">
              <div className="w-fit rounded-md border border-paper-line bg-white px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-600">
                {round.label}
              </div>
              <div className="space-y-2">
                {roundCardList(round).map((shown) => (
                  <MatchCard
                    key={shown.id}
                    match={shown}
                    places={places}
                    lastMatch={lastMatch}
                    birthYears={birthYears}
                    look="paper"
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      {layout === "columns" ? (
        // Двойная сетка: круги идут столбцами, потому что в нижней сетке число
        // встреч не уполовинивается от круга к кругу и линии не сходятся.
        <div className="overflow-x-auto p-3">
          <div
            className="grid gap-3"
            style={{ gridTemplateColumns: `repeat(${block.length}, minmax(180px, 1fr))` }}
          >
            {block.map((round) => (
              <div key={`column:${round.place_from ?? 0}:${round.round}`} className="space-y-2">
                <div
                  className={
                    look === "paper"
                      ? "w-fit rounded-md border border-paper-line bg-white px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-600"
                      : "pb-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-graphite-500"
                  }
                >
                  {round.label}
                </div>
                <div className="space-y-2">
                  {roundCardList(round).map((shown) => (
                    <MatchCard
                      key={shown.id}
                      match={shown}
                      places={places}
                      lastMatch={lastMatch}
                      birthYears={birthYears}
                      look={look}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
      <div className={cn("overflow-x-auto p-3", look === "paper" && "hidden sm:block")}>
        <div
          className="grid"
          style={{
            gridTemplateColumns: `repeat(${block.length}, minmax(190px, 1fr))`,
            gridTemplateRows: `auto repeat(${rowsCount}, ${ROW_HEIGHT}px)`,
            columnGap: "0.75rem",
            rowGap: "4px",
          }}
        >
          {block.map((round, roundIndex) => (
            <div
              key={`${round.place_from ?? 0}:${round.round}`}
              style={{ gridColumn: roundIndex + 1, gridRow: 1 }}
              className={
                look === "paper"
                  ? "mb-1 w-fit rounded-md border border-paper-line bg-white px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-600"
                  : "pb-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-graphite-500"
              }
            >
              {round.label}
            </div>
          ))}
          {block.flatMap((round, roundIndex) => {
            return roundCardList(round).map((shown, matchIndex) => {
              // Каждая пара стоит напротив своей пары в предыдущем круге:
              // встреча круга r сдвигается на 2^(r+1) дорожек и занимает три.
              const start = 2 ** (roundIndex + 2) * matchIndex + 2 ** (roundIndex + 1) - 1;
              return (
                <MatchCard
                  key={shown.id}
                  match={shown}
                  places={places}
                  lastMatch={lastMatch}
                  birthYears={birthYears}
                  look={look}
                  style={{ gridColumn: roundIndex + 1, gridRow: `${start + 1} / span 3` }}
                />
              );
            });
          })}
        </div>
      </div>
      )}
    </div>
  );
}

export function BracketView({
  rounds,
  places,
  birthYears,
  className,
  look = "sheet",
  layout = "tree",
  title,
}: {
  rounds: TournamentPlayoffRound[];
  /** Занятые места по id спортсмена: подписываются во встрече, где место решилось. */
  places?: Map<string, number>;
  /** Год рождения по фамилии: подписывается рядом с именем в карточках сетки. */
  birthYears?: Map<string, number | null>;
  className?: string;
  /** «paper» — тёплые карточки страницы турнира; по умолчанию прежний вид. */
  look?: "sheet" | "paper";
  /** «columns» — круги столбцами: так показываются верхняя и нижняя сетки. */
  layout?: "tree" | "columns";
  /** Название блока: у двойной сетки это «Верхняя сетка» и подобные. */
  title?: string;
}) {
  const blocks = groupBlocks(rounds);
  if (blocks.length === 0) return null;
  const lastMatch = lastMatchByAthlete(rounds);
  return (
    <div className={cn("space-y-5", className)}>
      {blocks.map((block) => (
        <BlockBracket
          key={block[0].place_from ?? block[0].round}
          block={block}
          places={places}
          lastMatch={lastMatch}
          birthYears={birthYears}
          look={look}
          layout={layout}
          title={title}
        />
      ))}
    </div>
  );
}
