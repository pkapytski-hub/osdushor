import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { ArrowLeft, ChevronDown, Trophy } from "lucide-react";
import { Seo } from "@/components/Seo";
import { Breadcrumbs } from "@/components/site/PageHero";
import { EmptyState, LoadingBlock } from "@/components/site/primitives";
import { CrossTable } from "@/components/CrossTable";
import { BracketView, bracketTotals } from "@/components/BracketView";
import { api } from "@/lib/api";
import { useAsync } from "@/hooks/useAsync";
import { formatDate } from "@/lib/format";
import { cn, formatRating, winnersLabel } from "@/lib/utils";
import { TOURNAMENT_NOT_FOUND_TITLE, tournamentDescription, tournamentTitle } from "../../worker/lib/seo";
import { groupWinnersFromPlaces } from "../../worker/lib/stages";
import { walkoverLabel } from "../../worker/lib/events";
import { setsToWin } from "../../worker/lib/tournament";
import type { ConstructorStage, PublicEventView, TournamentMatch, TournamentPlayoffRound } from "@/lib/types";

function eventScore(match: PublicEventView["stages"][number]["groups"][number]["matches"][number]): string {
  const walkover = walkoverLabel(match.walkover_side);
  if (walkover) return walkover;
  if (match.sets_a === null || match.sets_b === null) return "—";
  return `${match.sets_a}:${match.sets_b}`;
}

type EventGroup = PublicEventView["stages"][number]["groups"][number];
type EventMatch = EventGroup["matches"][number];

/** Встреча публичной выдачи в виде, который понимает схема сетки. */
function bracketMatch(match: EventMatch, index: number): TournamentMatch {
  const winner = match.winner === "a" ? match.a_name : match.winner === "b" ? match.b_name : null;
  return {
    id: `${match.round}:${match.place_from ?? 0}:${index}`,
    stage: "playoff",
    group_no: null,
    round: match.round,
    slot: 0,
    place_from: match.place_from,
    place_to: match.place_to,
    number: match.number,
    // У разрядов конструктора участники приходят именами, без id: для подписи
    // мест и строк сетки этого хватает.
    player_a: match.a_name,
    player_b: match.b_name,
    player_a_name: match.a_name,
    player_b_name: match.b_name,
    score_a: match.sets_a,
    score_b: match.sets_b,
    tech_loss_a: match.walkover_side === "a",
    tech_loss_b: match.walkover_side === "b",
    winner_id: winner,
    delta_a: null,
    delta_b: null,
    scheduled_at: match.scheduled_at,
    table_no: match.table_no,
    called_at: match.called_at,
  };
}

/**
 * Круги сетки разряда. Схему считает сервер и отдаёт в rounds: все блоки мест
 * и круги, даже где пары ещё не известны. У разрядов без схемы собираем по
 * номеру круга, чтобы сетка не пропала.
 */
function eventBracketRounds(group: EventGroup, bestOf: number): TournamentPlayoffRound[] {
  const sets = setsToWin(bestOf);
  const make = (
    round: number,
    placeFrom: number | null,
    placeTo: number | null,
    label: string,
    planned: number,
    matches: EventMatch[],
    extra = false,
  ): TournamentPlayoffRound => ({
    round,
    place_from: placeFrom,
    place_to: placeTo,
    label,
    planned,
    extra,
    best_of: bestOf,
    sets_to_win: sets,
    matches: matches.map(bracketMatch),
  });
  const scheme = group.rounds ?? [];
  if (scheme.length > 0) {
    const used = new Set<EventMatch>();
    const rounds = [...scheme]
      .sort((a, b) => a.place_from - b.place_from || a.round - b.round)
      .map((meta) =>
        make(
          meta.round,
          meta.place_from,
          meta.place_to,
          meta.label,
          meta.matches,
          group.matches.filter((match) => {
            const hit = (match.place_from ?? 1) === meta.place_from && match.round === meta.round;
            if (hit) used.add(match);
            return hit;
          }),
        ),
      );
    // Жеребьёвку переделывали: у встречи остался круг, которого в схеме уже нет.
    // Такие встречи показываем отдельным кругом в своём блоке мест — иначе они
    // пропадают из сетки, хотя счёт у них есть.
    const extra = new Map<string, EventMatch[]>();
    for (const match of group.matches) {
      if (used.has(match)) continue;
      const key = `${match.place_from ?? ""}:${match.round}`;
      const list = extra.get(key) ?? [];
      list.push(match);
      extra.set(key, list);
    }
    const extraRounds = [...extra.values()].map((matches) => {
      const first = matches[0];
      const ordered = [...matches].sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
      return make(
        first.round,
        first.place_from ?? null,
        first.place_to ?? null,
        first.round_title ?? `${first.round}-й круг`,
        ordered.length,
        ordered,
        true,
      );
    });
    return [...rounds, ...extraRounds].sort(
      (a, b) =>
        (a.place_from ?? Number.MAX_SAFE_INTEGER) - (b.place_from ?? Number.MAX_SAFE_INTEGER) ||
        a.round - b.round,
    );
  }
  const byRound = new Map<number, EventMatch[]>();
  for (const match of group.matches) {
    const list = byRound.get(match.round) ?? [];
    list.push(match);
    byRound.set(match.round, list);
  }
  return [...byRound.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([round, matches]) =>
      make(round, null, null, matches[0]?.round_title ?? `${round}-й круг`, matches.length, matches),
    );
}

/** Места разряда по имени участника: подпись «N место» ставится там, где решена. */
function placesByName(event: PublicEventView): Map<string, number> {
  return new Map(event.places.map((place) => [place.name, place.place]));
}

/** Разряды соревнования нового конструктора: состав, группы, сетки, места. */
function EventsSection({ events }: { events: PublicEventView[] }) {
  return (
    <div className="space-y-12">
      {events.map((event) => {
        const live = eventLiveState(event);
        const placeMap = placesByName(event);
        return (
          <section key={event.id} className="space-y-5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-navy-100 pb-2">
              <h2 className="text-2xl">{event.title}</h2>
              <span className="text-[11px] uppercase tracking-[0.12em] text-graphite-500">
                {event.entrants.length} участников · до {
                  event.best_of
                } партий
                {event.birth_year_from || event.birth_year_to
                  ? ` · ${event.birth_year_from ?? "…"}–${event.birth_year_to ?? "…"} г.р.`
                  : ""}
                {live.total > 0 ? ` · сыграно ${live.played} из ${live.total} встреч` : ""}
              </span>
            </div>

            <EventLive live={live} />

            {event.places.length > 0 && (
              <div className="overflow-x-auto border border-navy-100">
                <table className="table-excel text-sm">
                  <thead className="bg-mist text-[10px] uppercase tracking-[0.12em] text-graphite-500">
                    <tr>
                      <th className="w-20 px-4 py-2.5 font-medium">Место</th>
                      <th className="px-4 py-2.5 font-medium">Участник</th>
                      <th className="px-4 py-2.5 text-right font-medium">Встречи</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-navy-100">
                    {event.places.map((row) => (
                      <tr key={`${row.place}-${row.name}`} className={row.place === 1 ? "bg-accent-50" : undefined}>
                        <td className="px-4 py-2 font-display text-base text-navy-900">{row.place}</td>
                        <td className="px-4 py-2 font-medium text-navy-900">{row.name}</td>
                        <td className="px-4 py-2 text-right text-graphite-600">
                          {row.wins} побед / {row.losses} поражений
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {event.places.length === 0 && event.entrants.length > 0 && (
              <div className="space-y-3">
                <h3 className="text-lg">Участники</h3>
                <div className="grid gap-x-8 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
                  {event.entrants.map((entrant) => (
                    <div key={`${entrant.seed}-${entrant.name}`} className="flex items-baseline justify-between gap-3 border-b border-navy-100 py-1.5 text-sm">
                      <span className="truncate text-navy-900">
                        {entrant.seed ? <span className="mr-1.5 text-[11px] text-graphite-400">{entrant.seed}</span> : null}
                        {entrant.name}
                      </span>
                      {entrant.city && <span className="shrink-0 text-xs text-graphite-500">{entrant.city}</span>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {event.stages.map((stage) => (
              <div key={`${event.id}-${stage.ordinal}`} className="space-y-4">
                <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                  <h3 className="text-xl">{stage.title}</h3>
                  <span className="text-[11px] uppercase tracking-[0.12em] text-graphite-500">
                    {stage.kind === "groups" ? "Групповой этап" : "Сетка"}
                  </span>
                </div>
                {stage.groups.map((group) => {
                  const rounds = stage.kind === "bracket" ? eventBracketRounds(group, event.best_of) : [];
                  return (
                    <div key={group.no} className="space-y-3">
                    <h4 className="text-base">{group.title}</h4>
                    {group.standings.length > 0 && (
                      <div className="overflow-x-auto border border-navy-100">
                        <table className="table-excel min-w-[520px] text-sm">
                          <thead className="bg-mist text-[10px] uppercase tracking-[0.12em] text-graphite-500">
                            <tr>
                              <th className="w-12 px-3 py-2 font-medium">#</th>
                              <th className="px-3 py-2 font-medium">Участник</th>
                              <th className="px-3 py-2 text-center font-medium">И</th>
                              <th className="px-3 py-2 text-center font-medium">В</th>
                              <th className="px-3 py-2 text-center font-medium">П</th>
                              <th className="px-3 py-2 text-center font-medium">Очки</th>
                              <th className="px-3 py-2 text-center font-medium">Партии</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-navy-100">
                            {group.standings.map((row) => (
                              <tr key={row.name + row.place}>
                                <td className="px-3 py-2 text-graphite-500">{row.place}</td>
                                <td className="px-3 py-2 font-medium text-navy-900">{row.name}</td>
                                <td className="px-3 py-2 text-center">{row.played}</td>
                                <td className="px-3 py-2 text-center">{row.wins}</td>
                                <td className="px-3 py-2 text-center">{row.losses}</td>
                                <td className="px-3 py-2 text-center font-semibold">{row.points}</td>
                                <td className="px-3 py-2 text-center">
                                  {row.sets_for}:{row.sets_against}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                    {stage.kind === "bracket" && (
                      <BracketView rounds={rounds} places={placeMap} />
                    )}
                    {group.matches.length > 0 && stage.kind === "groups" && (
                      <div className="divide-y divide-navy-100 border border-navy-100 bg-white">
                        {group.matches.map((match, index) => (
                          <div key={`${match.a_name}-${match.b_name}-${index}`} className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-3 py-2 text-sm">
                            <span className={cn("truncate text-right", match.winner === "a" && "font-semibold text-navy-900")}>
                              {match.a_name}
                            </span>
                            <span className="min-w-14 text-center font-display tabular-nums">{eventScore(match)}</span>
                            <span className={cn("truncate", match.winner === "b" && "font-semibold text-navy-900")}>
                              {match.b_name}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    {group.matches.length > 0 && stage.kind === "bracket" && (
                      <ResultsToggle title="Результаты встреч списком">
                        <div className="space-y-4">
                          {rounds
                            .filter((round) => round.matches.length > 0)
                            .map((round) => (
                              <div key={`${round.place_from ?? 0}:${round.round}`} className="space-y-2">
                                <h4 className="font-display text-[12px] uppercase tracking-[0.16em] text-graphite-500">
                                  {round.label}
                                </h4>
                                <MatchesTable matches={round.matches} />
                              </div>
                            ))}
                        </div>
                      </ResultsToggle>
                    )}
                    </div>
                  );
                })}
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}

function scoreText(match: TournamentMatch): string {
  if (match.score_a === null || match.score_b === null) return "—";
  // Техническая победа — как в протоколе: «w» у победителя и 0 у соперника.
  if (match.tech_loss_a) return "0:w";
  if (match.tech_loss_b) return "w:0";
  return `${match.score_a}:${match.score_b}`;
}

function MatchesTable({ matches }: { matches: TournamentMatch[] }) {
  return (
    <div className="divide-y divide-navy-100 border border-navy-100 bg-white">
      {matches.map((match) => {
        const winnerA = match.winner_id === match.player_a;
        const winnerB = match.winner_id === match.player_b;
        return (
          <div key={match.id} className="grid grid-cols-[2rem_1fr_auto_1fr] items-center gap-3 px-4 py-2.5 text-sm">
            <span className="text-[11px] tabular-nums text-graphite-400">{match.number ?? ""}</span>
            <span className={cn("truncate text-right", winnerA ? "font-semibold text-navy-900" : "text-graphite-600")}>
              {match.player_a_name}
            </span>
            <span className={cn("min-w-14 text-center font-display text-base", winnerA || winnerB ? "text-navy-900" : "text-graphite-400")}>
              {scoreText(match)}
            </span>
            <span className={cn("truncate", winnerB ? "font-semibold text-navy-900" : "text-graphite-600")}>
              {match.player_b_name}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function GroupMatchesList({ matches }: { matches: TournamentMatch[] }) {
  const roundNumbers = [...new Set(matches.map((m) => m.round))].sort((a, b) => a - b);
  if (roundNumbers.length <= 1) {
    return <MatchesTable matches={matches} />;
  }
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {roundNumbers.map((round) => {
        const roundMatches = matches.filter((m) => m.round === round);
        return (
          <div key={round} className="border border-navy-100 bg-white">
            <div className="border-b border-navy-100 bg-mist px-3.5 py-1.5 text-xs font-semibold uppercase tracking-wider text-graphite-700">
              {round}-й круг
            </div>
            <MatchesTable matches={roundMatches} />
          </div>
        );
      })}
    </div>
  );
}

/** Текстовые результаты спрятаны под раскрывающийся блок: основной вид — сетка и таблица. */
function ResultsToggle({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 border border-navy-100 bg-white px-4 py-2.5 text-xs uppercase tracking-[0.12em] text-graphite-600 transition-colors hover:border-navy-200 hover:text-navy-900 [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown size={15} className="shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}

/** Время встречи из местной даты «ГГГГ-ММ-ДДTЧЧ:ММ:СС»: «10:15». */
function matchTime(value: string | null): string {
  const found = value ? /T(\d{2}:\d{2})/.exec(value) : null;
  return found ? found[1] : "";
}

/** Встречи разряда ещё без счёта: называем их «ждут» и сортируем по времени. */
function eventLiveState(event: PublicEventView) {
  const matches = event.stages.flatMap((stage) => stage.groups.flatMap((group) => group.matches));
  const pending = matches
    .filter((match) => match.sets_a === null && match.a_name && match.b_name)
    .map((match, index) => ({ match, index }))
    .sort((a, b) => {
      const left = a.match.scheduled_at ?? "";
      const right = b.match.scheduled_at ?? "";
      if (left === right) return a.index - b.index;
      if (!left) return 1;
      if (!right) return -1;
      return left < right ? -1 : 1;
    })
    .map((row) => row.match);
  const played = matches.filter((match) => match.sets_a !== null).length;
  // Сетка рисует и пустые места схемы, поэтому её план считаем карточками,
  // а не заведёнными встречами: иначе счётчик расходится с картинкой.
  const total = event.stages.reduce((sum, stage) => {
    if (stage.kind !== "bracket") {
      return sum + stage.groups.reduce((n, group) => n + group.matches.length, 0);
    }
    return sum + bracketTotals(stage.groups.map((group) => eventBracketRounds(group, event.best_of))).total;
  }, 0);
  return { total, played, pending };
}

/** Счёт этапа для шапки: те же карточки и встречи, что нарисованы ниже. */
function stageCounts(stage: ConstructorStage): { total: number; played: number } {
  if (stage.kind === "bracket") {
    return bracketTotals(stage.groups.map((group) => group.rounds));
  }
  const matches = stage.groups.flatMap((group) => group.matches);
  return {
    played: matches.filter((match) => match.score_a !== null && match.score_b !== null).length,
    total: matches.length,
  };
}

/**
 * Ход разряда: кто уже за столом и кто выходит дальше. Стоит прямо под
 * заголовком разряда, потому что данные те же: прогресс, вызовы и пары.
 */
function EventLive({ live }: { live: ReturnType<typeof eventLiveState> }) {
  if (live.pending.length === 0) return null;
  const called = live.pending.filter((match) => match.called_at);
  const next = live.pending.filter((match) => !match.called_at).slice(0, 4);

  return (
    <div className="space-y-3 border border-navy-100 bg-white px-4 py-3">
      {called.length > 0 && (
        <div className="space-y-3">
          <p className="text-[11px] uppercase tracking-[0.12em] text-graphite-500">Сейчас на столах</p>
          <div className="flex flex-wrap gap-2">
            {called.map((match, index) => (
              <span
                key={`${match.a_name}-${match.b_name}-${index}`}
                className="inline-flex items-center gap-2 border border-accent-600 bg-accent-50 px-2.5 py-1 text-sm"
              >
                <span className="font-display text-[11px] uppercase tracking-[0.1em] text-accent-700">
                  {match.table_no ? `Стол ${match.table_no}` : "Вызвана"}
                </span>
                <span className="text-navy-900">
                  {match.a_name} — {match.b_name}
                </span>
              </span>
            ))}
          </div>
        </div>
      )}
      {next.length > 0 && (
        <div className="space-y-1 text-sm">
          <p className="text-[11px] uppercase tracking-[0.12em] text-graphite-500">
            {called.length > 0 ? "Дальше" : "Ближайшие встречи"}
          </p>
          {next.map((match, index) => (
            <div key={`${match.a_name}-${match.b_name}-${index}`} className="flex flex-wrap items-baseline gap-x-3 text-graphite-700">
              <span className="w-28 shrink-0 text-xs tabular-nums text-graphite-500">
                {matchTime(match.scheduled_at) || match.round_title}
                {match.table_no ? ` · стол ${match.table_no}` : ""}
              </span>
              <span className="text-navy-900">
                {match.a_name} — {match.b_name}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Якорь карточки: «Ковалёв Пётр» → «uchastnik-kovalev-petr». */
function anchorKey(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^a-zа-я0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `uchastnik-${slug}`;
}

/** Для поиска: нижний регистр, ё как е, без лишних пробелов. */
function searchText(value: string): string {
  return value.toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ").trim();
}

function surnameOf(name: string): string {
  return name.split(/\s+/)[0] ?? name;
}

interface ParticipantLiveMatch {
  opponent: string;
  score: string;
  table: number | null;
  time: string;
  played: boolean;
  called: boolean;
}

interface ParticipantLive {
  key: string;
  name: string;
  events: Array<{ id: string; title: string; place: number | null; matches: ParticipantLiveMatch[] }>;
}

/** Собирает людей турнира в карточки: разряды, встречи, счёт, стол и время. */
function participantsLive(events: PublicEventView[]): ParticipantLive[] {
  const cards = new Map<string, { name: string; events: Map<string, ParticipantLive["events"][number]> }>();

  const cardOf = (name: string) => {
    const key = anchorKey(name);
    let card = cards.get(key);
    if (!card) {
      card = { name, events: new Map() };
      cards.set(key, card);
    }
    return card;
  };
  const bucketOf = (name: string, event: PublicEventView) => {
    const card = cardOf(name);
    let bucket = card.events.get(event.id);
    if (!bucket) {
      bucket = { id: event.id, title: event.title, place: null, matches: [] };
      card.events.set(event.id, bucket);
    }
    return bucket;
  };

  for (const event of events) {
    for (const entrant of event.entrants) cardOf(entrant.name);
    for (const place of event.places) bucketOf(place.name, event).place = place.place;
    for (const stage of event.stages) {
      for (const group of stage.groups) {
        for (const match of group.matches) {
          const sides = [
            [match.a_name, match.b_name],
            [match.b_name, match.a_name],
          ] as const;
          for (const [self, opponent] of sides) {
            if (!self) continue;
            bucketOf(self, event).matches.push({
              opponent,
              score: eventScore(match),
              table: match.table_no,
              time: matchTime(match.scheduled_at),
              played: match.sets_a !== null || Boolean(match.walkover_side),
              called: Boolean(match.called_at),
            });
          }
        }
      }
    }
  }

  return [...cards.values()]
    .map((card) => ({
      key: anchorKey(card.name),
      name: card.name,
      events: [...card.events.values()].map((bucket) => ({
        ...bucket,
        // Сначала то, что ещё предстоит: родитель ищет ближайшую встречу.
        matches: bucket.matches.sort(
          (a, b) => Number(a.played) - Number(b.played) || a.time.localeCompare(b.time),
        ),
      })),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
}

/** Поиск по фамилии и карточка участника со ссылкой-якорем для родительского чата. */
function ParticipantSearch({ events }: { events: PublicEventView[] }) {
  const cards = useMemo(() => participantsLive(events), [events]);
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState<string | null>(null);
  const location = useLocation();
  const hashHandled = useRef(false);

  // Пришли по ссылке из чата: открываем карточку сразу, без поиска.
  useEffect(() => {
    if (hashHandled.current) return;
    const hash = decodeURIComponent(window.location.hash.replace(/^#/, ""));
    const card = hash ? cards.find((item) => item.key === hash) : undefined;
    if (!card) return;
    hashHandled.current = true;
    setQuery(surnameOf(card.name));
    window.setTimeout(() => document.getElementById(card.key)?.scrollIntoView({ block: "start" }), 150);
  }, [cards]);

  const words = searchText(query).split(" ").filter(Boolean);
  const found = query.trim().length < 2 ? [] : cards.filter((card) => {
    const text = searchText(card.name);
    return words.every((word) => text.includes(word));
  });

  const copyLink = async (key: string) => {
    const url = `${window.location.origin}${location.pathname}#${key}`;
    let done = false;
    try {
      await navigator.clipboard.writeText(url);
      done = true;
    } catch {
      // Браузер может запретить буфер обмена: тогда копируем старым способом.
      const field = document.createElement("textarea");
      field.value = url;
      field.setAttribute("readonly", "");
      field.style.position = "fixed";
      field.style.opacity = "0";
      document.body.appendChild(field);
      field.select();
      done = document.execCommand("copy");
      field.remove();
    }
    if (!done) {
      setCopyFailed(key);
      return;
    }
    setCopyFailed(null);
    setCopied(key);
    window.setTimeout(() => setCopied((value) => (value === key ? null : value)), 2000);
  };

  return (
    <div className="border border-navy-100 bg-white">
      <div className="space-y-2 border-b border-navy-100 bg-mist px-4 py-3">
        <label
          htmlFor="participant-search"
          className="block text-[11px] uppercase tracking-[0.12em] text-graphite-500"
        >
          Найти участника
        </label>
        <input
          id="participant-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Фамилия, например Ковалёв"
          autoComplete="off"
          className="w-full border border-navy-200 bg-white px-3 py-2 text-sm text-navy-900 outline-none focus:border-accent-600"
        />
        <p className="text-xs text-graphite-500">
          {query.trim().length < 2
            ? "Введите хотя бы две буквы фамилии."
            : found.length === 0
              ? "Никого не нашли. Проверьте написание фамилии."
              : `Подходящих участников: ${found.length}.`}
        </p>
      </div>

      {found.length > 0 && (
        <div className="space-y-3 px-4 py-3">
          {found.map((card) => (
            <article key={card.key} id={card.key} className="scroll-mt-24 border border-navy-100">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2 border-b border-navy-100 bg-mist/60 px-3 py-2">
                <h3 className="text-lg text-navy-900">{card.name}</h3>
                <div className="flex items-center gap-3">
                  <a
                    href={`#${card.key}`}
                    className="text-xs text-graphite-500 underline decoration-navy-200 underline-offset-2 hover:text-navy-900"
                  >
                    ссылка на карточку
                  </a>
                  <button type="button" onClick={() => copyLink(card.key)} className="btn btn-outline btn-sm">
                    {copied === card.key ? "Скопировано" : "Скопировать"}
                  </button>
                </div>
              </div>
              {copyFailed === card.key && (
                <p className="border-b border-navy-100 bg-accent-50 px-3 py-2 text-xs text-graphite-700">
                  Скопировать не получилось. Вот ссылка:{" "}
                  <a href={`#${card.key}`} className="break-all underline underline-offset-2">
                    {`${window.location.origin}${location.pathname}#${card.key}`}
                  </a>
                </p>
              )}
              <div className="divide-y divide-navy-100">
                {card.events.map((event) => (
                  <div key={event.id} className="space-y-2 px-3 py-2.5">
                    <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                      <span className="font-medium text-navy-900">{event.title}</span>
                      {event.place !== null && (
                        <span className="text-graphite-500">{event.place} место</span>
                      )}
                    </p>
                    {event.matches.length === 0 ? (
                      <p className="text-xs text-graphite-500">Встречи ещё не назначены.</p>
                    ) : (
                      <ul className="space-y-1 text-sm">
                        {event.matches.map((match, index) => (
                          <li
                            key={`${match.opponent}-${index}`}
                            className={cn(
                              "flex flex-wrap items-baseline gap-x-3",
                              match.called ? "text-navy-900" : "text-graphite-700",
                            )}
                          >
                            <span className="w-12 shrink-0 text-xs tabular-nums text-graphite-500">
                              {match.time || "—"}
                            </span>
                            <span className="w-20 shrink-0 text-xs text-graphite-500">
                              {match.table ? `Стол ${match.table}` : match.called ? "Вызвана" : "стол —"}
                            </span>
                            <span className="min-w-0 flex-1 truncate">
                              {match.opponent || "соперник не определён"}
                            </span>
                            <span className="font-display tabular-nums text-navy-900">{match.score}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

function formatLabel(format: string): string {
  return format === "groups_playoff" ? "Группы + плей-офф" : format === "olympic" ? "Олимпийская система" : "Круговой турнир";
}

export default function TournamentDetailPage() {
  const { id = "" } = useParams();
  const tournament = useAsync((signal) => api.public.tournament(id, signal), [id]);
  const [checkedAt, setCheckedAt] = useState(() => new Date());
  const running = Boolean(tournament.data && !tournament.data.item.tournament.is_finished);
  const { reload } = tournament;

  // Пока итоги не подведены, страницу можно оставить открытой: раз в 30 секунд
  // подтягиваем счёт. Скрытую вкладку не трогаем, чтобы не тратить трафик.
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") reload();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [running, reload]);

  useEffect(() => {
    if (tournament.data) setCheckedAt(new Date());
  }, [tournament.data]);

  if (tournament.loading && !tournament.data) {
    return (
      <div className="container-site py-16">
        <LoadingBlock rows={4} />
      </div>
    );
  }
  if (tournament.error || !tournament.data) {
    return (
      <div className="container-site py-16">
        <Seo title={TOURNAMENT_NOT_FOUND_TITLE} description="Запрошенный турнир не найден." path={`/turniry/${id}`} noindex />
        <EmptyState
          title="Турнир не найден"
          text="Возможно, запись снята с публикации или адрес изменился."
          action={<Link to="/turniry" className="btn btn-outline btn-sm">Все турниры</Link>}
        />
      </div>
    );
  }

  const item = tournament.data.item;
  const t = item.tournament;
  // Турнир конструктора приходит этапами: группы с таблицами, финалы со сеткой
  // и итоговые места. У турниров прежних форматов блоков этапов нет.
  const stages = item.stages ?? [];
  const stageTotals = stages.map(stageCounts);
  const places = item.places ?? [];
  const eventItems = item.events ?? [];
  const eventEntrants = eventItems.reduce((sum, event) => sum + event.entrants.length, 0);
  // У турнира конструктора итоги лежат в разрядах, а не в старом флаге турнира.
  const eventPlacesDone = eventItems.length > 0 && eventItems.every((event) => event.places.length > 0);
  // У схемы «Группы 5–6» финала нет, а у сетки по полу две сетки: победитель
  // есть в каждой группе и в каждой сетке.
  const splitGender = t.scheme_id === "bracket_split_gender";
  const groupWinners =
    t.scheme_id === "groups" || splitGender ? groupWinnersFromPlaces(places) : [];
  // Место спортсмена появляется в сетке, как только он провёл последнюю встречу.
  const placeByAthlete = new Map(
    item.participants
      .filter((participant) => participant.place !== null)
      .map((participant) => [participant.athlete_id, Number(participant.place)]),
  );
  // Рейтинг участников турнира конструктора: «до» и «после» итогов.
  const ratingByAthlete = new Map(item.participants.map((participant) => [participant.athlete_id, participant]));
  // Рейтинг «было → стало» появляется только после подведения итогов.
  const rated = item.participants.some((participant) => participant.rating_after !== null);
  // Рейтинг показываем прямо в таблицах групп. Если групп нет (схема «сетка»
  // или финальные этапы), его показывает компактная таблица рядом с сеткой.
  const hasGroupTables =
    item.groups.some((group) => group.standings.length > 0) ||
    stages.some((stage) => stage.groups.some((group) => group.standings.length > 0));

  return (
    <>
      <Seo
        title={tournamentTitle(t)}
        description={tournamentDescription(t)}
        path={`/turniry/${t.id}`}
        type="article"
      />

      <div className="border-b border-navy-100 bg-mist">
        <div className="container-site py-4">
          <Breadcrumbs light={false} items={[{ label: "Турниры", to: "/turniry" }, { label: t.title }]} />
        </div>
      </div>

      <header className="border-b border-navy-100 bg-white">
        <div className="container-site py-7">
          <p className="text-[11px] uppercase tracking-[0.16em] text-graphite-500">{formatDate(t.held_on)}</p>
          <h1 className="mt-2 max-w-5xl text-balance text-[clamp(1.6rem,3.4vw,2.4rem)] leading-[1.12] text-navy-900">{t.title}</h1>
          <p className="mt-3 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-graphite-600">
            <span>{eventItems.length > 0 ? eventEntrants : item.participants.length} участников</span>
            <span className="text-graphite-300" aria-hidden="true">·</span>
            <span>
              {eventItems.length > 0
                ? `${eventItems.length} ${eventItems.length === 1 ? "разряд" : "разряда"}`
                : (t.scheme_title ?? formatLabel(t.format))}
            </span>
            <span className="text-graphite-300" aria-hidden="true">·</span>
            <span>Коэффициент {t.coefficient}</span>
            {!t.is_finished && !eventPlacesDone && (
              <>
                <span className="text-graphite-300" aria-hidden="true">·</span>
                <span className="text-graphite-500">Итоги ещё не подведены</span>
              </>
            )}
          </p>
          {groupWinners.length > 0 && (
            <p className="mt-2 text-sm text-graphite-600">
              {winnersLabel(groupWinners, places[0]?.full_name, splitGender ? "сеток" : undefined)}
            </p>
          )}
        </div>
      </header>

      <section className="section bg-white">
        <div className="container-site space-y-10">
          {t.notes && <p className="max-w-3xl border-l-2 border-accent-600 pl-4 text-sm leading-relaxed text-graphite-600">{t.notes}</p>}

          {eventItems.length > 0 && <ParticipantSearch events={eventItems} />}

          {eventItems.length > 0 && !t.is_finished && (
            <p className="flex items-center gap-2 text-xs text-graphite-500">
              <span className="h-2 w-2 rounded-full bg-accent-600" aria-hidden="true" />
              Страница обновляется сама раз в 30 секунд · проверено в{" "}
              {checkedAt.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}
            </p>
          )}

          {eventItems.length > 0 && <EventsSection events={eventItems} />}

          {stages.map((stage, index) => (
            <div key={stage.no} className="space-y-5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h2 className="text-2xl">
                  {stages.length > 1 ? `Этап ${stage.no}. ${stage.title}` : stage.title}
                </h2>
                <span className="text-[11px] uppercase tracking-[0.12em] text-graphite-500">
                  {stageTotals[index].played} из {stageTotals[index].total} встреч
                </span>
              </div>
              {stage.groups.map((group) => (
                <div key={group.group_no} className="space-y-3">
                  <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                    <h3 className="text-lg">
                      {stage.kind === "groups" && stage.groups.length === 1 ? "Таблица" : group.title}
                    </h3>
                    <span className="text-[11px] uppercase tracking-[0.12em] text-graphite-500">
                      {group.player_count} участников · до {group.best_of} партий
                      {stage.kind === "groups" ? " · очки 2/1/0" : ""}
                    </span>
                  </div>
                  {group.standings.length > 0 && (
                    <CrossTable
                      standings={group.standings}
                      matches={group.matches}
                      ratings={rated ? ratingByAthlete : undefined}
                    />
                  )}
                  {group.rounds.length > 0 && <BracketView rounds={group.rounds} places={placeByAthlete} />}
                  {stage.kind === "bracket" && group.rounds.length === 0 && (
                    <p className="border border-dashed border-navy-200 bg-mist px-3 py-3 text-sm text-graphite-500">
                      Пары появятся, когда определятся участники.
                    </p>
                  )}
                  {group.matches.length > 0 && (
                    <ResultsToggle title="Результаты встреч списком">
                      {stage.kind === "groups" ? (
                        <GroupMatchesList matches={group.matches} />
                      ) : (
                        <div className="space-y-5">
                          {group.rounds
                            .filter((round) => round.matches.length > 0)
                            .map((round) => (
                            <div key={`${round.place_from ?? 0}:${round.round}`} className="space-y-2">
                              <h4 className="font-display text-[12px] uppercase tracking-[0.16em] text-graphite-500">
                                {round.label}
                              </h4>
                              <MatchesTable matches={round.matches} />
                            </div>
                          ))}
                        </div>
                      )}
                    </ResultsToggle>
                  )}
                </div>
              ))}
            </div>
          ))}

          {rated && places.length > 0 && !hasGroupTables && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h2 className="text-2xl">Итоговые места и рейтинг</h2>
                <span className="text-[11px] uppercase tracking-[0.12em] text-graphite-500">
                  {t.scheme_title ?? formatLabel(t.format)}
                </span>
              </div>
              <div className="overflow-x-auto border border-navy-100">
                <table className="table-excel min-w-[520px] text-sm">
                  <thead className="bg-mist text-[10px] uppercase tracking-[0.12em] text-graphite-500">
                    <tr>
                      <th scope="col" className="w-16 px-4 py-2.5 font-medium">Место</th>
                      <th scope="col" className="px-4 py-2.5 font-medium">Спортсмен</th>
                      {splitGender && <th scope="col" className="px-4 py-2.5 font-medium">Сетка</th>}
                      <th scope="col" className="px-4 py-2.5 text-right font-medium">Было</th>
                      <th scope="col" className="px-4 py-2.5 text-right font-medium">Стало</th>
                      <th scope="col" className="px-4 py-2.5 text-right font-medium">+ / −</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-navy-100">
                    {places.map((row) => {
                      const rating = ratingByAthlete.get(row.athlete_id);
                      const before = rating?.rating_before ?? null;
                      const after = rating?.rating_after ?? null;
                      const delta = before !== null && after !== null ? after - before : null;
                      return (
                        <tr key={row.athlete_id} className={row.place === 1 ? "bg-accent-50" : undefined}>
                          <td className="px-4 py-2 font-display text-base text-navy-900">{row.place}</td>
                          <td className="px-4 py-2 font-medium text-navy-900">{row.full_name}</td>
                          {splitGender && <td className="px-4 py-2 text-graphite-600">{row.note}</td>}
                          <td className="px-4 py-2 text-right text-graphite-600">
                            {before === null ? "—" : formatRating(before)}
                          </td>
                          <td className="px-4 py-2 text-right font-display text-navy-900">
                            {after === null ? "—" : formatRating(after)}
                          </td>
                          <td
                            className={cn(
                              "px-4 py-2 text-right font-medium",
                              delta === null
                                ? "text-graphite-500"
                                : delta > 0
                                  ? "text-emerald-700"
                                  : delta < 0
                                    ? "text-accent-700"
                                    : "text-graphite-500",
                            )}
                          >
                            {delta === null ? "—" : `${delta > 0 ? "+" : ""}${formatRating(delta)}`}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {item.playoff.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h2 className="text-2xl">Сетка</h2>
                <span className="text-[11px] uppercase tracking-[0.12em] text-graphite-500">
                  {t.format === "olympic" ? "Все места" : "Плей-офф"}
                </span>
              </div>
              <BracketView rounds={item.playoff} places={placeByAthlete} />
              <ResultsToggle title="Результаты встреч списком">
                <div className="space-y-5">
                  {item.playoff
                    .filter((round) => round.matches.length > 0)
                    .map((round) => (
                    <div key={`${round.place_from ?? 0}:${round.round}`} className="space-y-2">
                      <h3 className="font-display text-[12px] uppercase tracking-[0.16em] text-graphite-500">{round.label}</h3>
                      <MatchesTable matches={round.matches} />
                    </div>
                  ))}
                </div>
              </ResultsToggle>
            </div>
          )}

          {item.champion && (
            <div className="flex flex-col gap-2 border border-accent-600/30 bg-accent-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3">
                <Trophy size={20} className="text-accent-600" aria-hidden="true" />
                <div>
                  <p className="text-[10px] uppercase tracking-[0.14em] text-accent-700">Победитель турнира</p>
                  <p className="font-display text-lg leading-tight text-navy-900">{item.champion.full_name}</p>
                </div>
              </div>
              <p className="text-sm text-graphite-600">
                Рейтинг: {formatRating(item.champion.rating_after ?? item.champion.rating_before)}
                {item.champion.rating_after !== null && item.champion.rating_after !== undefined && (
                  <span className={cn("ml-2", item.champion.rating_after >= item.champion.rating_before ? "text-emerald-700" : "text-accent-700")}>
                    {item.champion.rating_after >= item.champion.rating_before ? "+" : ""}
                    {formatRating(item.champion.rating_after - item.champion.rating_before)}
                  </span>
                )}
              </p>
            </div>
          )}

          {item.groups.map((group, index) => (
            <div key={group.group_no} className="space-y-4">
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <h2 className="text-2xl">{item.groups.length > 1 ? `Группа ${index + 1}` : "Таблица"}</h2>
                <span className="text-[11px] uppercase tracking-[0.12em] text-graphite-500">
                  {group.standings.length} участников · до {group.best_of} партий · очки 2/1/0
                </span>
              </div>
              <CrossTable
                standings={group.standings}
                matches={group.matches}
                ratings={rated ? ratingByAthlete : undefined}
              />
              <ResultsToggle title="Результаты встреч списком">
                <GroupMatchesList matches={group.matches} />
              </ResultsToggle>
            </div>
          ))}

          {stages.length === 0 && t.format === "olympic" && !t.is_finished && placeByAthlete.size > 0 && (
            <div className="space-y-3">
              <h2 className="text-2xl">Занятые места</h2>
              <div className="grid gap-x-8 sm:grid-cols-2 lg:grid-cols-3">
                {item.participants
                  .filter((participant) => placeByAthlete.has(participant.athlete_id))
                  .sort((a, b) => Number(a.place) - Number(b.place))
                  .map((participant) => (
                    <div
                      key={participant.athlete_id}
                      className="flex items-baseline justify-between gap-3 border-b border-navy-100 py-1.5 text-sm"
                    >
                      <span className="truncate text-navy-900">{participant.full_name}</span>
                      <span className="font-display text-navy-900">{participant.place} место</span>
                    </div>
                  ))}
              </div>
            </div>
          )}

          {stages.length === 0 && t.is_finished && item.participants.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-2xl">Итоговые места и рейтинг</h2>
              <div className="overflow-x-auto border border-navy-100">
                <table className="table-excel text-sm">
                  <thead className="bg-mist text-[10px] uppercase tracking-[0.12em] text-graphite-500">
                    <tr>
                      <th scope="col" className="w-14 px-4 py-2.5 font-medium">Место</th>
                      <th scope="col" className="px-4 py-2.5 font-medium">Спортсмен</th>
                      <th scope="col" className="px-4 py-2.5 font-medium">Лига</th>
                      <th scope="col" className="px-4 py-2.5 text-right font-medium">Было</th>
                      <th scope="col" className="px-4 py-2.5 text-right font-medium">Стало</th>
                      <th scope="col" className="px-4 py-2.5 text-right font-medium">+ / −</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-navy-100">
                    {item.participants.map((participant) => {
                      const delta =
                        participant.rating_after !== null && participant.rating_after !== undefined
                          ? participant.rating_after - participant.rating_before
                          : 0;
                      return (
                        <tr key={participant.athlete_id} className="hover:bg-mist/40">
                          <td className="px-4 py-2.5 font-display text-navy-900">{participant.place ?? "—"}</td>
                          <td className="px-4 py-2.5 font-medium text-navy-900">{participant.full_name}</td>
                          <td className="px-4 py-2.5 text-graphite-600">
                            {participant.league ? `${participant.league} лига` : "—"}
                          </td>
                          <td className="px-4 py-2.5 text-right text-graphite-600">{formatRating(participant.rating_before)}</td>
                          <td className="px-4 py-2.5 text-right font-display text-navy-900">
                            {participant.rating_after === null || participant.rating_after === undefined
                              ? "—"
                              : formatRating(participant.rating_after)}
                          </td>
                          <td className={cn("px-4 py-2.5 text-right font-medium", delta > 0 ? "text-emerald-700" : delta < 0 ? "text-accent-700" : "text-graphite-500")}>
                            {delta > 0 ? "+" : ""}
                            {formatRating(delta)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {stages.length === 0 && item.leagues.length === 0 && item.participants.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-2xl">Участники</h2>
              <p className="text-sm text-graphite-600">Состав опубликован, жеребьёвка ещё не проведена.</p>
              <div className="overflow-x-auto border border-navy-100">
                <table className="table-excel text-sm">
                  <tbody className="divide-y divide-navy-100">
                    {item.participants.map((participant) => (
                      <tr key={participant.athlete_id}>
                        <td className="px-4 py-2.5 font-medium text-navy-900">{participant.full_name}</td>
                        <td className="px-4 py-2.5 text-graphite-600">{participant.birth_year ?? "—"}</td>
                        <td className="px-4 py-2.5 text-right font-display text-navy-900">
                          {formatRating(participant.rating_before)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <Link to="/turniry" className="inline-flex items-center gap-2 font-display text-sm uppercase tracking-[0.12em] text-navy-900 hover:text-accent-600">
            <ArrowLeft size={15} aria-hidden="true" /> Все турниры
          </Link>
        </div>
      </section>
    </>
  );
}
