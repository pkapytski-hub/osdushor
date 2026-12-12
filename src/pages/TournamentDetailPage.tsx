import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { ArrowLeft, Calendar, ChevronDown, Trophy } from "lucide-react";
import { Seo } from "@/components/Seo";
import { Breadcrumbs } from "@/components/site/PageHero";
import { EmptyState, LoadingBlock } from "@/components/site/primitives";
import { CrossTable, type CrossTableMatch, type CrossTableRow } from "@/components/CrossTable";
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

/** «1 участник», «2 участника», «5 участников». */
function peopleLabel(count: number): string {
  const rest = count % 100;
  const tail = rest >= 11 && rest <= 14 ? 0 : count % 10;
  const word = tail === 1 ? "участник" : tail >= 2 && tail <= 4 ? "участника" : "участников";
  return `${count} ${word}`;
}

/** «1 встреча», «2 встречи», «5 встреч» — для сетки, где в блоке считают встречи. */
function matchesLabel(count: number): string {
  const rest = count % 100;
  const tail = rest >= 11 && rest <= 14 ? 0 : count % 10;
  const word = tail === 1 ? "встреча" : tail >= 2 && tail <= 4 ? "встречи" : "встреч";
  return `${count} ${word}`;
}

/**
 * Шахматка группы разряда: серверная выдача хранит линии по фамилиям, поэтому
 * имя и служит ключом строки. Номер в шапке — занятое место в группе.
 */
function eventCrossRows(group: EventGroup): CrossTableRow[] {
  return group.standings.map((row, index) => ({
    athlete_id: row.name,
    full_name: row.name,
    href: row.athlete_id ? `/sportsmeny/${row.athlete_id}` : null,
    birth_year: row.birth_year,
    seed: row.place || index + 1,
    rating_before: 0,
    played: row.played,
    wins: row.wins,
    losses: row.losses,
    points: row.points,
    sets_for: row.sets_for,
    sets_against: row.sets_against,
    place: row.place ?? null,
  }));
}

/** Строки таблицы группы этапа: у них есть id спортсмена, значит фамилия ведёт в карточку. */
function stageRows(standings: CrossTableRow[]): CrossTableRow[] {
  return standings.map((row) => ({
    ...row,
    href: row.athlete_id ? `/sportsmeny/${row.athlete_id}` : null,
  }));
}

/** Пары группы в виде, который понимает шахматка: счёт — по партиям. */
function eventCrossMatches(group: EventGroup): CrossTableMatch[] {
  return group.matches.map((match) => ({
    player_a: match.a_name,
    player_b: match.b_name,
    score_a: match.sets_a,
    score_b: match.sets_b,
    winner_id: match.winner === "a" ? match.a_name : match.winner === "b" ? match.b_name : null,
  }));
}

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
      .sort((a, b) => (a.place_from ?? 0) - (b.place_from ?? 0) || a.round - b.round)
      .map((meta) =>
        make(
          meta.round,
          meta.place_from,
          meta.place_to,
          meta.label,
          meta.matches,
          group.matches.filter((match) => {
            const hit =
              (match.place_from ?? null) === (meta.place_from ?? null) && match.round === meta.round;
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

/**
 * Короткое имя для телефона: «Буйницкая В.», для имени из трёх частей —
 * «Иванов И. П.». Первое слово считается фамилией: так имена и хранятся.
 * Только у шестиколоночных таблиц разряда: полное имя вытесняет последний
 * столбец на экране 320 px.
 */
function shortName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  if (parts.length < 2) return fullName;
  const [surname, ...rest] = parts;
  return `${surname} ${rest.map((part) => `${part.charAt(0).toUpperCase()}.`).join(" ")}`;
}

/** Фамилия в таблице итогов: ссылка на карточку, если id спортсмена известен. */
function AthleteLink({ id, children }: { id?: string | null; children: ReactNode }) {
  if (!id) return <>{children}</>;
  return (
    <Link to={`/sportsmeny/${id}`} className="transition-colors hover:text-clay-700">
      {children}
    </Link>
  );
}

/** Места разряда по имени участника: подпись «N место» ставится там, где решена. */
function placesByName(event: PublicEventView): Map<string, number> {
  return new Map(event.places.map((place) => [place.name, place.place]));
}

/** Разряды соревнования нового конструктора: состав, группы, сетки, места. */
function EventsSection({ events }: { events: PublicEventView[] }) {
  // Быстрый переход «Итоги» ведёт к первой таблице мест: это она отвечает на
  // самый частый вопрос после турнира.
  const firstPlacesIndex = events.findIndex((event) => event.places.length > 0);
  return (
    <div className="space-y-12">
      {events.length > 1 && (
        <nav aria-label="Разряды соревнования" className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] uppercase tracking-[0.12em] text-ink-400">Разряды:</span>
          {events.map((event) => (
            <a
              key={event.id}
              href={`#razryad-${event.id}`}
              className="inline-flex items-center rounded-full border border-paper-line bg-white px-3 py-1.5 text-[12.5px] font-medium text-ink-700 hover:border-clay-300 hover:text-ink-900"
            >
              {event.title}
            </a>
          ))}
        </nav>
      )}
      {events.map((event, index) => {
        const live = eventLiveState(event);
        const placeMap = placesByName(event);
        // Год рождения по фамилии: сетка хранит только имена, год берём из состава.
        const birthYears = new Map(event.entrants.map((entrant) => [entrant.name, entrant.birth_year]));
        return (
          <section
            key={event.id}
            id={`razryad-${event.id}`}
            className="scroll-mt-36 space-y-5"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-paper-line pb-2">
              <h2 className="font-serif text-2xl font-semibold normal-case text-ink-900">{event.title}</h2>
              <span className="text-[11px] uppercase tracking-[0.12em] text-ink-400">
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
              <div
                id={index === firstPlacesIndex ? "itogi" : undefined}
                className="scroll-mt-36 overflow-x-auto rounded-xl border border-paper-line bg-white"
              >
                <table className="table-paper w-full text-[12px] sm:min-w-[520px] sm:text-sm">
                  <thead className="bg-paper-soft text-[10px] uppercase tracking-[0.12em] text-ink-700">
                    <tr>
                      <th className="whitespace-nowrap px-0.5 py-2.5 text-center font-medium sm:w-20 sm:px-4">Место</th>
                      <th className="whitespace-nowrap px-0.5 py-2.5 text-center font-medium sm:px-4">
                        <span className="sm:hidden">До</span>
                        <span className="hidden sm:inline">Рейтинг До</span>
                      </th>
                      <th className="px-1 py-2.5 font-medium sm:px-4">Фамилия и имя</th>
                      <th className="w-12 whitespace-nowrap px-1 py-2.5 text-center font-medium sm:w-28 sm:px-4">
                        <span className="sm:hidden">Год</span>
                        <span className="hidden sm:inline">Год рождения</span>
                      </th>
                      <th className="whitespace-nowrap px-0.5 py-2.5 text-center font-medium sm:px-4">+/−</th>
                      <th className="whitespace-nowrap px-0.5 py-2.5 text-center font-medium sm:px-4">
                        <span className="sm:hidden">После</span>
                        <span className="hidden sm:inline">Рейтинг После</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-paper-line">
                    {event.places.map((row) => {
                      // У группового разряда место считается внутри группы:
                      // рядом с цифрой стоит номер группы, где оно взято.
                      const groupNo = row.note.startsWith("Группа ")
                        ? row.note.slice("Группа ".length)
                        : "";
                      return (
                      <tr key={`${row.note}-${row.place}-${row.name}`} className={row.place === 1 ? "bg-clay-50" : undefined}>
                        <td className="px-0.5 py-2 text-center font-display text-base text-navy-900 sm:px-4">
                          {row.place}
                          {groupNo && (
                            <span
                              className="ml-1 align-[0.1em] text-[9.5px] font-sans font-medium uppercase tracking-[0.08em] text-ink-400"
                              title={row.note}
                            >
                              {groupNo}
                            </span>
                          )}
                        </td>
                        <td className="px-0.5 py-2 text-center tabular-nums text-ink-900 sm:px-4">
                          {row.rating === null ? "—" : formatRating(row.rating)}
                        </td>
                        <td
                          className={cn(
                            "px-1 py-2 text-navy-900 sm:px-4",
                            row.place === 1 ? "font-semibold" : "font-medium",
                          )}
                        >
                          <AthleteLink id={row.athlete_id}>
                            <span className="whitespace-nowrap sm:hidden">{shortName(row.name)}</span>
                            <span className="hidden sm:inline">{row.name}</span>
                          </AthleteLink>
                        </td>
                        <td className="px-1 py-2 text-center font-medium tabular-nums text-ink-900 sm:px-4">
                          {row.birth_year ?? "—"}
                        </td>
                        <td
                          className={cn(
                            "px-0.5 py-2 text-center font-medium tabular-nums sm:px-4",
                            row.delta === null
                              ? "text-graphite-500"
                              : row.delta > 0
                                ? "text-emerald-700"
                                : row.delta < 0
                                  ? "text-accent-700"
                                  : "text-graphite-500",
                          )}
                        >
                          {row.delta === null ? "—" : `${row.delta > 0 ? "+" : ""}${formatRating(row.delta)}`}
                        </td>
                        <td className="px-0.5 py-2 text-center tabular-nums text-navy-900 sm:px-4">
                          {row.rating_after === null ? "—" : formatRating(row.rating_after)}
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {event.places.length === 0 && event.entrants.length > 0 && (
              <div className="space-y-3">
                <h3 className="font-serif text-lg font-semibold normal-case text-ink-900">Участники</h3>
                <div className="grid gap-x-8 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
                  {event.entrants.map((entrant) => (
                    <div key={`${entrant.seed}-${entrant.name}`} className="flex items-baseline justify-between gap-3 border-b border-paper-line py-1.5 text-sm">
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
                  <h3 className="font-serif text-xl font-semibold normal-case text-ink-900">{stage.title}</h3>
                  <span className="text-[11px] uppercase tracking-[0.12em] text-ink-400">
                    {stage.kind === "groups"
                      ? "Групповой этап"
                      : stage.format === "double"
                        ? "Верхняя и нижняя сетки"
                        : "Сетка"}
                  </span>
                </div>
                {stage.groups.map((group) => {
                  const rounds = stage.kind === "bracket" ? eventBracketRounds(group, event.best_of) : [];
                  const groupPlayed = group.matches.filter((match) => match.sets_a !== null).length;
                  return (
                    <div
                      key={group.no}
                      className="overflow-hidden rounded-xl border border-paper-line bg-white shadow-[0_1px_2px_rgba(45,41,33,0.05)]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
                        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                          <h4 className="font-serif text-base font-semibold normal-case text-ink-900">{group.title}</h4>
                          <span className="text-[12.5px] text-ink-400">
                            {stage.kind === "bracket"
                              ? matchesLabel(group.matches.length)
                              : peopleLabel(group.standings.length)}
                          </span>
                        </div>
                        {group.matches.length > 0 && (
                          <span className="rounded-full bg-olive-100 px-2.5 py-1 text-[11.5px] font-semibold text-olive-700">
                            {groupPlayed}/{group.matches.length} сыграно
                          </span>
                        )}
                      </div>
                      <div className="space-y-3 px-4 pb-3">
                    {group.standings.length > 0 && group.matches.length > 0 && (
                      <CrossTable
                        standings={eventCrossRows(group)}
                        matches={eventCrossMatches(group)}
                        look="paper"
                        showBirthYear
                        showSetsRatio
                        title={`${group.title}: встречи по парам`}
                        className="-mx-4 px-4 pb-3 sm:mx-0 sm:px-3"
                      />
                    )}
                    {/* Без встреч объединять не с чем — показываем только таблицу очков. */}
                    {group.standings.length > 0 && group.matches.length === 0 && (
                      <div className="overflow-x-auto">
                        <table className="table-paper w-full text-[12px] sm:min-w-[520px] sm:text-sm">
                          <thead className="bg-paper-soft text-[10px] uppercase tracking-[0.12em] text-ink-700">
                            <tr>
                              <th className="w-8 px-1 py-2 font-medium sm:px-3">#</th>
                              <th className="px-1 py-2 font-medium sm:px-3">Участник</th>
                              <th className="w-12 px-1 py-2 text-center font-medium sm:w-9 sm:px-3" title="Год рождения">Год</th>
                              <th className="hidden w-7 px-0.5 py-2 text-center font-medium sm:table-cell sm:px-3">И</th>
                              <th className="hidden w-7 px-0.5 py-2 text-center font-medium sm:table-cell sm:px-3">В</th>
                              <th className="hidden w-7 px-0.5 py-2 text-center font-medium sm:table-cell sm:px-3">П</th>
                              <th className="w-8 px-0.5 py-2 text-center font-medium sm:w-10 sm:px-3">Очки</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-paper-line">
                            {group.standings.map((row) => (
                              <tr key={row.name + row.place}>
                                <td className="px-1 py-2 text-ink-600 sm:px-3">{row.place}</td>
                                <td className="px-1 py-2 sm:px-3">
                                  <span className="block whitespace-nowrap font-semibold text-ink-900">
                                    {row.name}
                                  </span>
                                </td>
                                <td className="px-0.5 py-2 text-center font-medium text-ink-900 tabular-nums sm:px-3">
                                  {row.birth_year ?? "—"}
                                </td>
                                <td className="hidden px-0.5 py-2 text-center sm:table-cell sm:px-3">{row.played}</td>
                                <td className="hidden px-0.5 py-2 text-center sm:table-cell sm:px-3">{row.wins}</td>
                                <td className="hidden px-0.5 py-2 text-center sm:table-cell sm:px-3">{row.losses}</td>
                                <td className="px-0.5 py-2 text-center font-semibold tabular-nums sm:px-3">{row.points}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                    {stage.kind === "bracket" && (
                      <BracketView
                        rounds={rounds}
                        places={placeMap}
                        birthYears={birthYears}
                        look="paper"
                        layout={stage.format === "double" ? "columns" : "tree"}
                        title={stage.format === "double" ? group.title : undefined}
                      />
                    )}
                    {group.matches.length > 0 && stage.kind === "groups" && (
                      <div className="divide-y divide-paper-line rounded-xl border border-paper-line bg-white">
                        {group.matches.map((match, index) => (
                          <div
                            key={`${match.a_name}-${match.b_name}-${index}`}
                            className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 px-2 py-2 text-sm sm:gap-3 sm:px-3"
                          >
                            <span className={cn("text-right leading-tight break-words", match.winner === "a" && "font-semibold text-navy-900")}>
                              {match.a_name}
                            </span>
                            <span className="min-w-10 text-center font-display tabular-nums sm:min-w-14">{eventScore(match)}</span>
                            <span className={cn("leading-tight break-words", match.winner === "b" && "font-semibold text-navy-900")}>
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
    <div className="divide-y divide-paper-line rounded-xl border border-paper-line bg-white">
      {matches.map((match) => {
        const winnerA = match.winner_id === match.player_a;
        const winnerB = match.winner_id === match.player_b;
        return (
          <div
            key={match.id}
            className="grid grid-cols-[2rem_minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 px-2.5 py-2.5 text-sm sm:gap-3 sm:px-4"
          >
            <span className="text-[11px] tabular-nums text-graphite-400">{match.number ?? ""}</span>
            <span className={cn("text-right leading-tight break-words sm:truncate", winnerA ? "font-semibold text-navy-900" : "text-graphite-600")}>
              {match.player_a_name}
            </span>
            <span className={cn("min-w-14 text-center font-display text-base", winnerA || winnerB ? "text-navy-900" : "text-graphite-400")}>
              {scoreText(match)}
            </span>
            <span className={cn("leading-tight break-words sm:truncate", winnerB ? "font-semibold text-navy-900" : "text-graphite-600")}>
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
          <div key={round} className="rounded-xl border border-paper-line bg-white">
            <div className="border-b border-paper-line bg-paper-soft px-3.5 py-1.5 text-xs font-semibold uppercase tracking-wider text-graphite-700">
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
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl border border-paper-line bg-white px-4 py-2.5 text-xs uppercase tracking-[0.12em] text-graphite-600 transition-colors hover:border-clay-300 hover:text-ink-900 [&::-webkit-details-marker]:hidden">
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
    <div className="space-y-3 rounded-xl border border-paper-line bg-white px-4 py-3">
      {called.length > 0 && (
        <div className="space-y-3">
          <p className="text-[11px] uppercase tracking-[0.12em] text-ink-400">Сейчас на столах</p>
          <div className="flex flex-wrap gap-2">
            {called.map((match, index) => (
              <span
                key={`${match.a_name}-${match.b_name}-${index}`}
                className="inline-flex items-center gap-2 rounded-lg border border-clay-300 bg-clay-50 px-2.5 py-1 text-sm"
              >
                <span className="font-display text-[11px] uppercase tracking-[0.1em] text-clay-700">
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
          <p className="text-[11px] uppercase tracking-[0.12em] text-ink-400">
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
    <div id="poisk" className="scroll-mt-36 rounded-xl border border-paper-line bg-white">
      <div className="space-y-2 border-b border-paper-line bg-paper-soft px-4 py-3">
        <label
          htmlFor="participant-search"
          className="block text-[11px] uppercase tracking-[0.12em] text-ink-400"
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
          className="w-full rounded-xl border border-navy-200 bg-white px-3 py-2 text-sm text-navy-900 outline-none focus:border-accent-600"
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
            <article key={card.key} id={card.key} className="scroll-mt-36 border border-paper-line">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2 border-b border-paper-line bg-paper-soft/60 px-3 py-2">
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
                <p className="border-b border-paper-line bg-clay-50 px-3 py-2 text-xs text-graphite-700">
                  Скопировать не получилось. Вот ссылка:{" "}
                  <a href={`#${card.key}`} className="break-all underline underline-offset-2">
                    {`${window.location.origin}${location.pathname}#${card.key}`}
                  </a>
                </p>
              )}
              <div className="divide-y divide-paper-line">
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

  // Подсветка полосы переходов: активен блок, который последним дошёл до полосы.
  // Порядок блоков на странице: поиск, разряды, итоги — берём блок с самой нижней
  // границей из тех, что уже прошли полосу.
  const [activeJump, setActiveJump] = useState<string | null>(null);
  useEffect(() => {
    if (!tournament.data) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const edge = 150; // низ липкой полосы (77 + 52) и небольшой запас под отступ якоря
      let current: string | null = null;
      let currentTop = -Infinity;
      for (const key of ["razryady", "itogi", "poisk"]) {
        const el = document.getElementById(key);
        if (!el) continue;
        const top = el.getBoundingClientRect().top;
        if (top <= edge && top > currentTop) {
          current = key;
          currentTop = top;
        }
      }
      setActiveJump((prev) => (prev === current ? prev : current));
    };
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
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

  // Заголовок вида «Демо · Группы и плей-офф»: часть после разделителя —
  // схема турнира — набрана курсивом, как на макете страницы.
  const titleParts = t.title.split(" · ");
  const titleHead = titleParts.length > 1 ? titleParts.slice(0, -1).join(" · ") : t.title;
  const titleTail = titleParts.length > 1 ? titleParts[titleParts.length - 1] : "";
  const participantsCount = eventItems.length > 0 ? eventEntrants : item.participants.length;
  const finished = t.is_finished || eventPlacesDone;
  // Общий счёт встреч для полоски прогресса: разряды, этапы или прежние блоки.
  const eventTotals = eventItems.reduce(
    (acc, event) => {
      const live = eventLiveState(event);
      return { total: acc.total + live.total, played: acc.played + live.played };
    },
    { total: 0, played: 0 },
  );
  const stageSum = stageTotals.reduce(
    (acc, counts) => ({ total: acc.total + counts.total, played: acc.played + counts.played }),
    { total: 0, played: 0 },
  );
  const legacyPlayoff = bracketTotals([item.playoff]);
  const legacyGroups = item.groups.reduce(
    (acc, group) => ({
      total: acc.total + group.matches.length,
      played:
        acc.played +
        group.matches.filter((match) => match.score_a !== null && match.score_b !== null).length,
    }),
    { total: 0, played: 0 },
  );
  const totals =
    eventItems.length > 0
      ? eventTotals
      : stages.length > 0
        ? stageSum
        : { total: legacyPlayoff.total + legacyGroups.total, played: legacyPlayoff.played + legacyGroups.played };
  const progress = totals.total > 0 ? Math.round((totals.played / totals.total) * 100) : 0;

  // Полоса быстрых переходов: показываем только те пункты, чей блок есть на странице.
  const hasEvents = eventItems.length > 0;
  const legacyItogi = rated && places.length > 0 && !hasGroupTables;
  const legacyFinished = stages.length === 0 && t.is_finished && item.participants.length > 0;
  const showItogi = hasEvents
    ? eventItems.some((event) => event.places.length > 0)
    : stages.length === 0 && (Boolean(legacyItogi) || Boolean(legacyFinished));

  const jumpLinkClass = (key: string) =>
    cn(
      "inline-flex items-center rounded-full border px-3 py-1.5 text-[12.5px] font-medium",
      activeJump === key
        ? "border-clay-500/45 bg-clay-50 text-clay-700"
        : "border-paper-line bg-white text-ink-700 hover:border-clay-300 hover:text-ink-900",
    );

  return (
    <>
      <Seo
        title={tournamentTitle(t)}
        description={tournamentDescription(t)}
        path={`/turniry/${t.id}`}
        type="article"
      />

      <div className="border-b border-paper-line bg-paper">
        <div className="container-site py-4">
          <Breadcrumbs light={false} items={[{ label: "Турниры", to: "/turniry" }, { label: t.title }]} />
        </div>
      </div>

      <header className="bg-paper">
        <div className="container-site pb-8 pt-6">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.08em]",
                finished
                  ? "border-olive-700/20 bg-olive-100 text-olive-700"
                  : "border-clay-500/30 bg-clay-50 text-clay-700",
              )}
            >
              <span
                className={cn("h-1.5 w-1.5 rounded-full", finished ? "bg-olive-700" : "bg-clay-500")}
                aria-hidden="true"
              />
              {finished ? "Завершён" : "Идёт"}
            </span>
            <span className="rounded-full border border-paper-line bg-white px-2.5 py-1 text-[11.5px] text-ink-600">
              {participantsCount} участников
            </span>
            {eventItems.length > 0 && (
              <span className="rounded-full border border-paper-line bg-white px-2.5 py-1 text-[11.5px] text-ink-600">
                {eventItems.length} {eventItems.length === 1 ? "разряд" : "разряда"}
              </span>
            )}
          </div>
          <h1 className="mt-3 max-w-4xl text-balance font-serif text-[clamp(1.7rem,3.8vw,2.5rem)] font-semibold normal-case leading-[1.15] text-ink-900">
            {titleHead}
            {titleTail && (
              <>
                {" · "}
                <i className="italic text-clay-600">{titleTail}</i>
              </>
            )}
          </h1>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-paper-line bg-white px-2.5 py-1.5 text-[12px] text-ink-700">
              <Calendar size={13} aria-hidden="true" />
              {formatDate(t.held_on)}
            </span>
            <span className="rounded-lg bg-lilac-100 px-2.5 py-1.5 text-[12px] font-medium text-lilac-700">
              {eventItems.length > 0 ? "По разрядам" : (t.scheme_title ?? formatLabel(t.format))}
            </span>
            <span className="text-[12px] text-ink-400">Коэффициент {t.coefficient}</span>
            {!finished && <span className="text-[12px] text-ink-400">Итоги ещё не подведены</span>}
          </div>
          {groupWinners.length > 0 && (
            <p className="mt-3 text-sm text-ink-600">
              {winnersLabel(groupWinners, places[0]?.full_name, splitGender ? "сеток" : undefined)}
            </p>
          )}
          {totals.total > 0 && (
            <div className="mt-5 max-w-xl">
              <div className="flex items-baseline justify-between gap-3 text-[12px] text-ink-600">
                <span>
                  {totals.played} из {totals.total} встреч сыграно
                </span>
                <span className="tabular-nums text-ink-400">{progress}%</span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-paper-line">
                <div className="h-full rounded-full bg-clay-500" style={{ width: `${progress}%` }} />
              </div>
            </div>
          )}
        </div>
      </header>

      <section className="section bg-paper">
        <div className="container-site space-y-10">
          {(hasEvents || stages.length > 0) && (
          <nav
            aria-label="Переходы по странице"
            className="sticky top-[76px] z-40 -mx-5 flex flex-wrap items-center gap-2 border-y border-paper-line bg-paper/95 px-5 py-2 backdrop-blur-md sm:-mx-8 sm:px-8"
          >
            <span className="hidden text-[11px] uppercase tracking-[0.12em] text-ink-400 sm:inline">Перейти:</span>
            <a
              href="#razryady"
              className={jumpLinkClass("razryady")}
              aria-current={activeJump === "razryady" ? "location" : undefined}
            >
              Разряды
            </a>
            {showItogi && (
              <a
                href="#itogi"
                className={jumpLinkClass("itogi")}
                aria-current={activeJump === "itogi" ? "location" : undefined}
              >
                Итоги
              </a>
            )}
            {hasEvents && (
              <a
                href="#poisk"
                className={jumpLinkClass("poisk")}
                aria-current={activeJump === "poisk" ? "location" : undefined}
              >
                Поиск
              </a>
            )}
          </nav>
          )}

          {t.notes && <p className="max-w-3xl border-l-2 border-accent-600 pl-4 text-sm leading-relaxed text-graphite-600">{t.notes}</p>}

          {eventItems.length > 0 && <ParticipantSearch events={eventItems} />}

          {eventItems.length > 0 && !t.is_finished && (
            <p className="flex items-center gap-2 text-xs text-graphite-500">
              <span className="h-2 w-2 rounded-full bg-accent-600" aria-hidden="true" />
              Страница обновляется сама раз в 30 секунд · проверено в{" "}
              {checkedAt.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}
            </p>
          )}

          {eventItems.length > 0 && (
            <div id="razryady" className="scroll-mt-36">
              <EventsSection events={eventItems} />
            </div>
          )}

          {stages.map((stage, index) => (
            <div
              key={stage.no}
              id={!hasEvents && index === 0 ? "razryady" : undefined}
              className="scroll-mt-36 space-y-5"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h2 className="font-serif text-2xl font-semibold normal-case text-ink-900">
                  {stages.length > 1 ? `Этап ${stage.no}. ${stage.title}` : stage.title}
                </h2>
                <span className="text-[11.5px] text-ink-400">
                  {stageTotals[index].played} из {stageTotals[index].total} встреч
                </span>
              </div>
              {stage.groups.map((group) => {
                // Счёт в шапке карточки — те же карточки и встречи, что нарисованы внутри.
                const groupCounts =
                  stage.kind === "bracket"
                    ? bracketTotals([group.rounds])
                    : {
                        total: group.matches.length,
                        played: group.matches.filter(
                          (match) => match.score_a !== null && match.score_b !== null,
                        ).length,
                      };
                return (
                <div
                  key={group.group_no}
                  className="overflow-hidden rounded-xl border border-paper-line bg-white shadow-[0_1px_2px_rgba(45,41,33,0.05)]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <h3 className="font-serif text-lg font-semibold normal-case text-ink-900">
                        {stage.kind === "groups" && stage.groups.length === 1 ? "Таблица" : group.title}
                      </h3>
                      <span className="text-[12.5px] text-ink-400">
                        {group.player_count} участников · до {group.best_of} партий
                        {stage.kind === "groups" ? " · очки 2/1/0" : ""}
                      </span>
                    </div>
                    {groupCounts.total > 0 && (
                      <span className="rounded-full bg-olive-100 px-2.5 py-1 text-[11.5px] font-semibold text-olive-700">
                        {groupCounts.played}/{groupCounts.total} сыграно
                      </span>
                    )}
                  </div>
                  {group.standings.length > 0 && (
                    <CrossTable
                      standings={stageRows(group.standings)}
                      matches={group.matches}
                      ratings={rated ? ratingByAthlete : undefined}
                      look="paper"
                      className="px-4 pb-3 sm:px-3"
                    />
                  )}
                  <div className="space-y-3 px-4 py-3">
                  {group.rounds.length > 0 && <BracketView rounds={group.rounds} places={placeByAthlete} look="paper" />}
                  {stage.kind === "bracket" && group.rounds.length === 0 && (
                    <p className="rounded-lg border border-dashed border-paper-line bg-paper-soft px-3 py-3 text-sm text-ink-400">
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
                </div>
                );
              })}
            </div>
          ))}

          {rated && places.length > 0 && !hasGroupTables && (
            <div id={!hasEvents ? "itogi" : undefined} className="scroll-mt-36 space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h2 className="font-serif text-2xl font-semibold normal-case text-ink-900">Итоговые места и рейтинг</h2>
                <span className="text-[11px] uppercase tracking-[0.12em] text-ink-400">
                  {t.scheme_title ?? formatLabel(t.format)}
                </span>
              </div>
              <div className="overflow-x-auto rounded-xl border border-paper-line bg-white">
                <table className="table-paper w-full text-[12px] sm:min-w-[520px] sm:text-sm">
                  <thead className="bg-paper-soft text-[10px] uppercase tracking-[0.12em] text-ink-700">
                    <tr>
                      <th scope="col" className="w-12 px-1.5 py-2.5 font-medium sm:w-16 sm:px-4">Место</th>
                      <th scope="col" className="px-1.5 py-2.5 font-medium sm:px-4">Спортсмен</th>
                      {splitGender && <th scope="col" className="hidden px-4 py-2.5 font-medium sm:table-cell">Сетка</th>}
                      <th scope="col" className="w-12 px-1 text-right font-medium sm:w-auto sm:px-4">Было</th>
                      <th scope="col" className="w-12 px-1 text-right font-medium sm:w-auto sm:px-4">Стало</th>
                      <th scope="col" className="w-12 px-1 text-right font-medium sm:w-auto sm:px-4">+ / −</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-paper-line">
                    {places.map((row) => {
                      const rating = ratingByAthlete.get(row.athlete_id);
                      const before = rating?.rating_before ?? null;
                      const after = rating?.rating_after ?? null;
                      const delta = before !== null && after !== null ? after - before : null;
                      return (
                        <tr key={row.athlete_id} className={row.place === 1 ? "bg-clay-50" : undefined}>
                          <td className="px-1.5 py-2 font-display text-base text-navy-900 sm:px-4">{row.place}</td>
                          <td className="px-1.5 py-2 font-medium text-navy-900 sm:px-4">
                            <AthleteLink id={row.athlete_id}>
                              <span className="whitespace-nowrap sm:hidden">{shortName(row.full_name)}</span>
                              <span className="hidden sm:inline">{row.full_name}</span>
                            </AthleteLink>
                          </td>
                          {splitGender && (
                            <td className="hidden px-4 py-2 text-graphite-600 sm:table-cell">{row.note}</td>
                          )}
                          <td className="px-1 py-2 text-right text-graphite-800 sm:px-4">
                            {before === null ? "—" : formatRating(before)}
                          </td>
                          <td className="px-1 py-2 text-right font-display text-navy-900 sm:px-4">
                            {after === null ? "—" : formatRating(after)}
                          </td>
                          <td
                            className={cn(
                              "px-1 py-2 text-right font-medium sm:px-4",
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
                <h2 className="font-serif text-2xl font-semibold normal-case text-ink-900">Сетка</h2>
                <span className="text-[11.5px] text-ink-400">
                  {t.format === "olympic" ? "Все места" : "Плей-офф"}
                </span>
              </div>
              <BracketView rounds={item.playoff} places={placeByAthlete} look="paper" />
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
            <div className="flex flex-col gap-2 rounded-xl border border-clay-300/60 bg-clay-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3">
                <Trophy size={20} className="text-clay-600" aria-hidden="true" />
                <div>
                  <p className="text-[10px] uppercase tracking-[0.14em] text-clay-700">Победитель турнира</p>
                  <p className="font-serif text-lg font-semibold leading-tight text-ink-900">{item.champion.full_name}</p>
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

          {item.groups.map((group, index) => {
            const groupPlayed = group.matches.filter(
              (match) => match.score_a !== null && match.score_b !== null,
            ).length;
            return (
            <div
              key={group.group_no}
              className="overflow-hidden rounded-xl border border-paper-line bg-white shadow-[0_1px_2px_rgba(45,41,33,0.05)]"
            >
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <h2 className="font-serif text-lg font-semibold normal-case text-ink-900">
                    {item.groups.length > 1 ? `Группа ${index + 1}` : "Таблица"}
                  </h2>
                  <span className="text-[12.5px] text-ink-400">
                    {group.standings.length} участников · до {group.best_of} партий · очки 2/1/0
                  </span>
                </div>
                {group.matches.length > 0 && (
                  <span className="rounded-full bg-olive-100 px-2.5 py-1 text-[11.5px] font-semibold text-olive-700">
                    {groupPlayed}/{group.matches.length} сыграно
                  </span>
                )}
              </div>
              <CrossTable
                standings={stageRows(group.standings)}
                matches={group.matches}
                ratings={rated ? ratingByAthlete : undefined}
                look="paper"
                className="px-4 pb-3 sm:px-3"
              />
              <div className="px-4 py-3">
                <ResultsToggle title="Результаты встреч списком">
                  <GroupMatchesList matches={group.matches} />
                </ResultsToggle>
              </div>
            </div>
            );
          })}

          {stages.length === 0 && t.format === "olympic" && !t.is_finished && placeByAthlete.size > 0 && (
            <div className="space-y-3">
              <h2 className="font-serif text-2xl font-semibold normal-case text-ink-900">Занятые места</h2>
              <div className="grid gap-x-8 sm:grid-cols-2 lg:grid-cols-3">
                {item.participants
                  .filter((participant) => placeByAthlete.has(participant.athlete_id))
                  .sort((a, b) => Number(a.place) - Number(b.place))
                  .map((participant) => (
                    <div
                      key={participant.athlete_id}
                      className="flex items-baseline justify-between gap-3 border-b border-paper-line py-1.5 text-sm"
                    >
                      <span className="truncate text-navy-900">{participant.full_name}</span>
                      <span className="font-display text-navy-900">{participant.place} место</span>
                    </div>
                  ))}
              </div>
            </div>
          )}

          {stages.length === 0 && t.is_finished && item.participants.length > 0 && (
            <div
              id={!hasEvents && !legacyItogi ? "itogi" : undefined}
              className="scroll-mt-36 space-y-3"
            >
              <h2 className="font-serif text-2xl font-semibold normal-case text-ink-900">Итоговые места и рейтинг</h2>
              <div className="overflow-x-auto rounded-xl border border-paper-line bg-white">
                <table className="table-paper w-full text-[11.5px] sm:min-w-[520px] sm:text-sm">
                  <thead className="bg-paper-soft text-[10px] uppercase tracking-[0.12em] text-ink-700">
                    <tr>
                      <th scope="col" className="w-12 px-1.5 py-2.5 sm:w-16 sm:px-4 font-medium">Место</th>
                      <th scope="col" className="px-0.5 py-2.5 sm:px-4 font-medium">Спортсмен</th>
                      <th scope="col" className="px-0.5 py-2.5 sm:px-4 font-medium">Лига</th>
                      <th scope="col" className="px-0.5 py-2.5 sm:px-4 text-right font-medium">Было</th>
                      <th scope="col" className="px-0.5 py-2.5 sm:px-4 text-right font-medium">Стало</th>
                      <th scope="col" className="px-0.5 py-2.5 text-right font-medium sm:px-4">
                        <span className="whitespace-nowrap">
                          <span className="sm:hidden">+/−</span>
                          <span className="hidden sm:inline">+ / −</span>
                        </span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-paper-line">
                    {item.participants.map((participant) => {
                      const delta =
                        participant.rating_after !== null && participant.rating_after !== undefined
                          ? participant.rating_after - participant.rating_before
                          : 0;
                      return (
                        <tr key={participant.athlete_id} className="hover:bg-paper-soft/40">
                          <td className="px-0.5 py-2.5 sm:px-4 font-display text-navy-900">{participant.place ?? "—"}</td>
                          <td className="px-0.5 py-2.5 sm:px-4 font-medium text-navy-900">
                            <AthleteLink id={participant.athlete_id}>
                              <span className="whitespace-nowrap sm:hidden">{shortName(participant.full_name)}</span>
                              <span className="hidden sm:inline">{participant.full_name}</span>
                            </AthleteLink>
                          </td>
                          <td className="whitespace-nowrap px-0.5 py-2.5 text-graphite-800 sm:px-4">
                            {participant.league ? `${participant.league} лига` : "—"}
                          </td>
                          <td className="px-0.5 py-2.5 sm:px-4 text-right text-graphite-800">{formatRating(participant.rating_before)}</td>
                          <td className="px-0.5 py-2.5 sm:px-4 text-right font-display text-navy-900">
                            {participant.rating_after === null || participant.rating_after === undefined
                              ? "—"
                              : formatRating(participant.rating_after)}
                          </td>
                          <td className={cn("px-0.5 py-2.5 sm:px-4 text-right font-medium", delta > 0 ? "text-emerald-700" : delta < 0 ? "text-accent-700" : "text-graphite-500")}>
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
              <h2 className="font-serif text-2xl font-semibold normal-case text-ink-900">Участники</h2>
              <p className="text-sm text-graphite-600">Состав опубликован, жеребьёвка ещё не проведена.</p>
              <div className="overflow-x-auto rounded-xl border border-paper-line bg-white">
                <table className="table-paper text-sm">
                  <tbody className="divide-y divide-paper-line">
                    {item.participants.map((participant) => (
                      <tr key={participant.athlete_id}>
                        <td className="px-4 py-2.5 font-medium text-navy-900">{participant.full_name}</td>
                        <td className="px-4 py-2.5 text-graphite-800">{participant.birth_year ?? "—"}</td>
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

          <Link to="/turniry" className="inline-flex items-center gap-2 font-display text-sm uppercase tracking-[0.12em] text-ink-900 hover:text-clay-600">
            <ArrowLeft size={15} aria-hidden="true" /> Все турниры
          </Link>
        </div>
      </section>
    </>
  );
}
