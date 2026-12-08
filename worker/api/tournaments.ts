import { ApiProblem, bool, fail, int, ok, readJson, str, uuid } from "../lib/http";
import { audit, type SessionUser } from "../lib/auth";
import { buildSchedule, isLocalDateTime, parseClock } from "../lib/schedule";
import {
  allGroupMatchesPlayed,
  bracketRoundLabel,
  computePlaces,
  drawGroups,
  GROUP_MAX_SIZE,
  GROUP_MIN_SIZE,
  groupMatches,
  LEAGUE_FIRST_MIN_RATING,
  leagueForRating,
  leagueStartTime,
  leagueTitle,
  nextPlayoffRound,
  planBracket,
  planFinalize,
  playoffRoundLabel,
  qualifiers,
  seededPairs,
  setsToWin,
  standings,
  type MatchInput,
  type ParticipantInput,
} from "../lib/tournament";
import { applyRatings, revertRatings, type RatingPlace } from "../lib/rating";
import { winnerPlaces } from "../lib/events-db";
import { assignGroupPlaces, parseRatingScope, placeWithinList } from "../lib/rating-groups";
import {
  bracketRounds,
  computePlaces as computeStagePlaces,
  draftFinished,
  groupWinnersFromPlaces,
  participantName,
  stageGroupTitle,
  stageMatchTotals,
  stageTables,
  type CompetitionDraft,
  type StageMatch,
} from "../lib/stages";
import { loadCompetition } from "../lib/stages-db";
import { schemeById } from "../lib/schemes";

export const TOURNAMENT_FORMATS = ["round_robin", "groups_playoff", "olympic"] as const;
export type TournamentFormat = (typeof TOURNAMENT_FORMATS)[number];

/** Длина встречи выбирается в настройках турнира, а не зависит от числа участников. */
export const BEST_OF_OPTIONS: number[] = [3, 5, 7];

interface TournamentRow extends Record<string, unknown> {
  id: string;
  title: string;
  held_on: string;
  format: TournamentFormat;
  group_size: number;
  playoff_size: number;
  best_of: number;
  coefficient: number;
  notes: string | null;
  is_published: number;
  is_finished: number;
  /** Показывать ли на странице турнира дату, время и стол каждой встречи. */
  show_schedule: number;
  /** Параметры авторасстановки: начало, число столов, длина встречи. */
  schedule_start: string;
  schedule_tables: number;
  schedule_minutes: number;
}

interface ParticipantRow extends ParticipantInput {
  rating_after: number | null;
  place: number | null;
  wins: number;
  losses: number;
}

interface FullTournament {
  tournament: TournamentRow;
  participants: ParticipantRow[];
  matches: (MatchInput & { scheduled_at?: string | null; table_no?: number | null })[];
}

function mapTournament(row: Record<string, unknown>): TournamentRow {
  return {
    ...row,
    id: String(row.id),
    title: String(row.title),
    held_on: String(row.held_on),
    format: (row.format === "groups_playoff" || row.format === "olympic"
      ? row.format
      : "round_robin") as TournamentFormat,
    group_size: Number(row.group_size ?? 6),
    playoff_size: Number(row.playoff_size ?? 8),
    best_of: BEST_OF_OPTIONS.includes(Number(row.best_of)) ? Number(row.best_of) : 5,
    coefficient: Number(row.coefficient ?? 0.5),
    notes: row.notes == null ? null : String(row.notes),
    is_published: Number(row.is_published ?? 0),
    is_finished: Number(row.is_finished ?? 0),
    show_schedule: Number(row.show_schedule ?? 0),
    schedule_start: String(row.schedule_start ?? "10:30"),
    schedule_tables: Number(row.schedule_tables ?? 8),
    schedule_minutes: Number(row.schedule_minutes ?? 15),
  };
}

function mapMatch(row: Record<string, unknown>): MatchInput & {
  player_a_name: string;
  player_b_name: string;
  winner_id: string | null;
  delta_a: number | null;
  delta_b: number | null;
  scheduled_at: string | null;
  table_no: number | null;
  called_at: string | null;
} {
  return {
    id: String(row.id),
    stage: row.stage === "playoff" ? "playoff" : "group",
    group_no: row.group_no == null ? null : Number(row.group_no),
    round: Number(row.round ?? 1),
    slot: Number(row.slot ?? 0),
    place_from: row.place_from == null ? null : Number(row.place_from),
    place_to: row.place_to == null ? null : Number(row.place_to),
    player_a: String(row.player_a),
    player_b: String(row.player_b),
    score_a: row.score_a == null ? null : Number(row.score_a),
    score_b: row.score_b == null ? null : Number(row.score_b),
    tech_loss_a: Number(row.tech_loss_a ?? 0) === 1,
    tech_loss_b: Number(row.tech_loss_b ?? 0) === 1,
    player_a_name: String(row.player_a_name ?? ""),
    player_b_name: String(row.player_b_name ?? ""),
    winner_id: row.winner_id == null ? null : String(row.winner_id),
    delta_a: row.delta_a == null ? null : Number(row.delta_a),
    delta_b: row.delta_b == null ? null : Number(row.delta_b),
    scheduled_at: row.scheduled_at == null ? null : String(row.scheduled_at),
    table_no: row.table_no == null ? null : Number(row.table_no),
    called_at: row.called_at == null ? null : String(row.called_at),
  };
}

async function loadTournament(env: Env, id: string): Promise<FullTournament | null> {
  const row = await env.DB.prepare("SELECT * FROM tournaments WHERE id = ?").bind(id).first<Record<string, unknown>>();
  if (!row) return null;
  const [participants, matches] = await Promise.all([
    env.DB.prepare(
      `SELECT p.athlete_id, a.full_name, a.birth_year, p.league, p.group_no, p.seed, p.rating_before,
              p.rating_after, p.place, p.wins, p.losses
       FROM tournament_participants p JOIN athletes a ON a.id = p.athlete_id
       WHERE p.tournament_id = ? ORDER BY p.league, p.seed, a.full_name`,
    )
      .bind(id)
      .all<Record<string, unknown>>(),
    env.DB.prepare(
      `SELECT m.*, a.full_name AS player_a_name, b.full_name AS player_b_name
       FROM tournament_matches m
       JOIN athletes a ON a.id = m.player_a
       JOIN athletes b ON b.id = m.player_b
       WHERE m.tournament_id = ?
       ORDER BY CASE m.stage WHEN 'group' THEN 0 ELSE 1 END, m.group_no, m.place_from, m.round, m.slot`,
    )
      .bind(id)
      .all<Record<string, unknown>>(),
  ]);
  return {
    tournament: mapTournament(row),
    participants: (participants.results ?? []).map((participant): ParticipantRow => ({
      athlete_id: String(participant.athlete_id),
      full_name: String(participant.full_name),
      birth_year: participant.birth_year == null ? null : Number(participant.birth_year),
      league: participant.league == null ? null : Number(participant.league),
      group_no: participant.group_no == null ? null : Number(participant.group_no),
      seed: Number(participant.seed ?? 0),
      rating_before: Number(participant.rating_before ?? 0),
      rating_after: participant.rating_after == null ? null : Number(participant.rating_after),
      place: participant.place == null ? null : Number(participant.place),
      wins: Number(participant.wins ?? 0),
      losses: Number(participant.losses ?? 0),
    })),
    matches: (matches.results ?? []).map(mapMatch),
  };
}

async function tournamentView(env: Env, data: FullTournament) {
  const { tournament, participants, matches } = data;
  const leagueNumbers = [...new Set(participants.map((participant) => participant.league).filter((value): value is number => value != null))].sort(
    (a, b) => a - b,
  );
  const leagueByAthlete = new Map(participants.map((participant) => [participant.athlete_id, participant.league ?? 1]));

  const groupMatchesList = matches.filter((match) => match.stage === "group");
  const playoffMatches = matches.filter((match) => match.stage === "playoff");
  const bracketPlan = tournament.format === "olympic" ? planBracket(participants, matches) : null;
  // Место определяется сразу после последней встречи спортсмена, поэтому
  // показываем его ещё до подведения итогов турнира.
  const decidedPlaces = bracketPlan?.places ?? new Map<string, number>();

  // Группы общие для всех лиг: лига влияет только на время турнира.
  const groupNumbers = [...new Set(groupMatchesList.map((match) => match.group_no).filter((value): value is number => value != null))].sort(
    (a, b) => a - b,
  );
  // Длину встречи выбирают в настройках турнира: до 3, 5 или 7 партий —
  // одинаково для всех, независимо от размера группы.
  const groups = groupNumbers.map((groupNo) => {
    const playerCount = participants.filter((participant) => participant.group_no === groupNo).length;
    return {
      group_no: groupNo,
      standings: standings(participants, groupMatchesList, groupNo),
      matches: groupMatchesList.filter((match) => match.group_no === groupNo),
      player_count: playerCount,
      best_of: tournament.best_of,
      sets_to_win: setsToWin(tournament.best_of),
    };
  });

  // Олимпийская система доигрывает все места, поэтому встречи делятся на
  // блоки: основная сетка (1–2, 1–4 …) и утешительные (3–4, 5–8, 9–16 …).
  // Номера встреч идут по книге школы: 1, 2, 3 … в порядке игры.
  const numberById = new Map((bracketPlan?.matches ?? []).map((match) => [match.id ?? "", match.number]));
  const playoff =
    tournament.format === "olympic" && bracketPlan
      ? [...bracketPlan.rounds.values()]
          .sort((a, b) => a.order - b.order)
          .map((meta) => {
            // Круги берём из полного плана, а встречи — из базы: будущие круги
            // видны сразу, а не только после появления первой пары.
            const list = playoffMatches
              .filter((match) => (match.place_from ?? 1) === meta.place_from && match.round === meta.round)
              .sort(
                (a, b) =>
                  (numberById.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
                    (numberById.get(b.id) ?? Number.MAX_SAFE_INTEGER) || a.slot - b.slot,
              );
            return {
              round: meta.round,
              place_from: meta.place_from,
              place_to: meta.place_to,
              label: bracketRoundLabel(meta.place_from, meta.place_to, meta.matches),
              matches: list.map((match) => ({ ...match, number: numberById.get(match.id) ?? null })),
              planned: meta.matches,
              best_of: tournament.best_of,
              sets_to_win: setsToWin(tournament.best_of),
            };
          })
      : (() => {
          const maxRound = playoffMatches.length ? Math.max(...playoffMatches.map((match) => match.round)) : 0;
          return [...new Set(playoffMatches.map((match) => match.round))]
            .sort((a, b) => a - b)
            .map((round) => ({
              round,
              place_from: null,
              place_to: null,
              label: playoffRoundLabel(round, maxRound),
              matches: playoffMatches.filter((match) => match.round === round),
              best_of: tournament.best_of,
              sets_to_win: setsToWin(tournament.best_of),
            }));
        })();

  const groupDone = groupMatchesList.length > 0 && allGroupMatchesPlayed(groupMatchesList);
  const playoffsComplete = (() => {
    if (playoffMatches.length === 0) return false;
    const maxRound = Math.max(...playoffMatches.map((match) => match.round));
    const final = playoffMatches.filter((match) => match.round === maxRound);
    return final.length === 1 && final[0].score_a !== null && final[0].score_b !== null;
  })();
  // Сетка на вылет готова, когда заведены встречи за все места: пока какой-то
  // пары нет, значит, ещё не сыгран предыдущий круг.
  const bracketComplete = (() => {
    if (!bracketPlan || playoffMatches.length === 0) return false;
    return bracketPlan.matches.every((match) => match.id !== undefined) && bracketPlan.places.size === participants.length;
  })();
  const canPlayoff =
    tournament.format === "groups_playoff" && groupDone && playoffMatches.length === 0 && participants.length >= 2;
  const canFinalize =
    participants.length >= 2 &&
    matches.length > 0 &&
    matches.every((match) => match.score_a !== null && match.score_b !== null) &&
    (tournament.format === "round_robin" ||
      (tournament.format === "olympic" ? bracketComplete : playoffsComplete));
  const plan =
    canFinalize && tournament.is_finished === 0
      ? planFinalize(participants, matches, tournament.coefficient, tournament.format)
      : null;
  const champion = tournament.is_finished
    ? participants.find((participant) => participant.place === 1) ?? null
    : null;
  // Лиги остаются справочной информацией: сколько человек в каждой и во сколько она играет.
  const leagues = leagueNumbers.map((league) => {
    const inLeague = participants.filter((participant) => participant.league === league);
    const leagueMatches = matches.filter(
      (match) =>
        (leagueByAthlete.get(match.player_a) ?? 1) === league || (leagueByAthlete.get(match.player_b) ?? 1) === league,
    );
    return {
      league,
      title: leagueTitle(league),
      start_time: leagueStartTime(league),
      participants: inLeague.length,
      matches: leagueMatches.length,
      played: leagueMatches.filter((match) => match.score_a !== null && match.score_b !== null).length,
    };
  });
  return {
    tournament: { ...tournament, is_published: Boolean(tournament.is_published), is_finished: Boolean(tournament.is_finished) },
    participants: participants
      .map((participant) => ({
        ...participant,
        rating_after: participant.rating_after ?? null,
        place: participant.place ?? decidedPlaces.get(participant.athlete_id) ?? null,
        projected_rating:
          tournament.is_finished === 0 && plan
            ? plan.ratingAfter.get(participant.athlete_id) ?? participant.rating_before
            : null,
        projected_delta:
          tournament.is_finished === 0 && plan ? plan.totals.get(participant.athlete_id) ?? 0 : null,
      }))
      .sort(
        (a, b) =>
          (a.place ?? 999) - (b.place ?? 999) ||
          (a.league ?? 99) - (b.league ?? 99) ||
          b.rating_before - a.rating_before,
      ),
    leagues,
    groups,
    playoff,
    group_done: groupDone,
    can_playoff: canPlayoff,
    can_finalize: canFinalize && tournament.is_finished === 0,
    champion,
    match_count: matches.length,
    played_count: matches.filter((match) => match.score_a !== null && match.score_b !== null).length,
  };
}

function checkTournamentEditable(tournament: TournamentRow): void {
  if (tournament.is_finished) {
    throw new ApiProblem(409, "tournament_finished", "Итоги турнира уже подведены. Сначала отмените итоги.");
  }
}

/** Турнир существует и ещё не завершён: встречи можно менять. */
async function assertTournamentEditable(env: Env, id: string): Promise<void> {
  const row = await env.DB.prepare("SELECT * FROM tournaments WHERE id = ?")
    .bind(id)
    .first<Record<string, unknown>>();
  if (!row) throw new ApiProblem(404, "not_found", "Турнир не найден.");
  checkTournamentEditable(mapTournament(row));
}

/**
 * Приводит сетку олимпийской системы к текущим результатам: добавляет новые
 * пары и удаляет встречи, которые перестали ей соответствовать.
 */
async function materializeBracket(env: Env, id: string): Promise<void> {
  const data = await loadTournament(env, id);
  if (!data || data.tournament.format !== "olympic") return;
  const plan = planBracket(data.participants, data.matches);
  const stored = new Map(data.matches.map((match) => [match.id, match]));
  const statements = [
    ...plan.remove.map((matchId) =>
      env.DB.prepare("DELETE FROM tournament_matches WHERE id = ? AND tournament_id = ?").bind(matchId, id),
    ),
    ...plan.matches
      .filter(
        (match) =>
          match.id &&
          ((stored.get(match.id)?.place_from ?? null) !== match.place_from ||
            (stored.get(match.id)?.place_to ?? null) !== match.place_to),
      )
      .map((match) =>
        env.DB.prepare(
          "UPDATE tournament_matches SET place_from = ?, place_to = ? WHERE id = ? AND tournament_id = ?",
        ).bind(match.place_from, match.place_to, match.id, id),
      ),
    ...plan.matches
      .filter((match) => !match.id)
      .map((match) =>
        env.DB.prepare(
          `INSERT INTO tournament_matches (id, tournament_id, stage, group_no, place_from, place_to, round, slot, player_a, player_b)
           VALUES (?, ?, 'playoff', NULL, ?, ?, ?, ?, ?, ?)`,
        ).bind(uuid(), id, match.place_from, match.place_to, match.round, match.slot, match.player_a, match.player_b),
      ),
  ];
  if (statements.length > 0) await env.DB.batch(statements);
}

async function saveScores(
  env: Env,
  id: string,
  matchId: string,
  scoreA: number | null,
  scoreB: number | null,
  format: TournamentFormat,
  techLossA = false,
  techLossB = false,
): Promise<void> {
  const winner = scoreA !== null && scoreB !== null ? (scoreA > scoreB ? "a" : "b") : null;
  const match = await env.DB.prepare("SELECT * FROM tournament_matches WHERE id = ? AND tournament_id = ?")
    .bind(matchId, id)
    .first<Record<string, unknown>>();
  if (!match) throw new ApiProblem(404, "not_found", "Встреча не найдена.");
  const winnerId =
    winner === null ? null : winner === "a" ? String(match.player_a) : String(match.player_b);
  await env.DB.prepare(
    `UPDATE tournament_matches SET score_a = ?, score_b = ?, winner_id = ?, tech_loss_a = ?, tech_loss_b = ?
     WHERE id = ? AND tournament_id = ?`,
  )
    .bind(scoreA, scoreB, winnerId, techLossA ? 1 : 0, techLossB ? 1 : 0, matchId, id)
    .run();
  if (format === "olympic") {
    await materializeBracket(env, id);
  } else if (match.stage === "playoff" && winnerId) {
    await advancePlayoff(env, id, Number(match.round ?? 1));
  }
}

/** Плей-офф общий: следующий круг собирается из победителей текущего. */
async function advancePlayoff(env: Env, tournamentId: string, round: number): Promise<void> {
  const { results } = await env.DB.prepare(
    `SELECT m.*, a.full_name AS player_a_name, b.full_name AS player_b_name
     FROM tournament_matches m
     JOIN athletes a ON a.id = m.player_a
     JOIN athletes b ON b.id = m.player_b
     WHERE m.tournament_id = ? AND m.stage = 'playoff' AND m.round = ?
     ORDER BY m.slot`,
  )
    .bind(tournamentId, round)
    .all<Record<string, unknown>>();
  const current = (results ?? []).map(mapMatch);
  if (current.length === 0 || current.some((match) => match.score_a === null || match.score_b === null)) return;
  if (current.length === 1) return;
  const next = nextPlayoffRound(current, round);
  if (next.length === 0) return;
  const existing = await env.DB.prepare(
    "SELECT id FROM tournament_matches WHERE tournament_id = ? AND stage = 'playoff' AND round = ? LIMIT 1",
  )
    .bind(tournamentId, round + 1)
    .first();
  if (existing) return;
  await env.DB.batch(
    next.map((match) =>
      env.DB.prepare(
        `INSERT INTO tournament_matches (id, tournament_id, stage, group_no, round, slot, player_a, player_b)
         VALUES (?, ?, 'playoff', NULL, ?, ?, ?, ?)`,
      ).bind(uuid(), tournamentId, match.round, match.slot, match.player_a, match.player_b),
    ),
  );
}

async function refreshRatingSnapshot(env: Env, id: string): Promise<void> {
  await env.DB.prepare(
    `UPDATE tournament_participants
     SET rating_before = (SELECT rating FROM athletes WHERE athletes.id = tournament_participants.athlete_id)
     WHERE tournament_id = ?`,
  )
    .bind(id)
    .run();
}

export async function handleTournamentsAdmin(
  request: Request,
  env: Env,
  user: SessionUser,
  rest: string[],
): Promise<Response> {
  const method = request.method;
  const id = rest[0] ?? "";
  const action = rest[1] ?? "";

  if (!id) {
    if (method === "GET") return listAdminTournaments(env);
    if (method === "POST") return createTournament(env, user, request);
    return fail(405, "method_not_allowed", "Метод не поддерживается.");
  }

  if (!action) {
    if (method === "GET") {
      const data = await loadTournament(env, id);
      if (!data) return fail(404, "not_found", "Турнир не найден.");
      // Сетка могла быть заведена до появления розыгрыша всех мест: при
      // открытии турнира дополняем её недостающими встречами за места.
      await materializeBracket(env, id);
      const filled = (await loadTournament(env, id)) ?? data;
      return ok({ item: await tournamentView(env, filled) });
    }
    if (method === "PUT" || method === "PATCH") return updateTournament(env, user, id, request);
    if (method === "DELETE") return deleteTournament(env, user, id);
    return fail(405, "method_not_allowed", "Метод не поддерживается.");
  }

  if (action === "participants" && method === "PUT") return setParticipants(env, user, id, request);
  if (action === "draw" && method === "POST") return drawTournament(env, user, id);
  if (action === "playoff" && method === "POST") return drawPlayoff(env, user, id);
  if (action === "finalize" && method === "POST") return finalizeTournament(env, user, id);
  if (action === "reopen" && method === "POST") return reopenTournament(env, user, id);
  if (action === "schedule" && method === "POST") return generateSchedule(env, user, id, request);
  if (action === "matches" && rest[2] && rest[3] === "schedule" && (method === "PATCH" || method === "PUT")) {
    return updateMatchSchedule(env, user, id, rest[2], request);
  }
  if (action === "matches" && rest[2] && (method === "PATCH" || method === "PUT")) {
    return updateMatch(env, user, id, rest[2], request);
  }
  if (action === "matches" && rest[2] && rest[3] === "call" && method === "POST") {
    return callMatch(env, user, id, rest[2], request);
  }
  return fail(404, "not_found", "Действие турнира не найдено.");
}

interface PlaceRow {
  tournament_id: string;
  full_name: string;
  place: number;
  note: string | null;
}

/** Итоговые места списком на все турниры сразу: спискам нужны только победители групп. */
function placesByTournament(rows: PlaceRow[]): Map<string, PlaceRow[]> {
  const map = new Map<string, PlaceRow[]>();
  for (const row of rows) {
    const list = map.get(row.tournament_id);
    if (list) list.push(row);
    else map.set(row.tournament_id, [row]);
  }
  return map;
}

/**
 * Победители разрядов: где итоги подведены — первый из каждого разряда.
 * У группового разряда без плей-офф место считается внутри группы, поэтому
 * победителей столько, сколько групп: в списке показываем всех.
 * Места разрядов лежат в event_places, а не в tournament_places, поэтому
 * турниру с разрядами нужна отдельная выборка.
 */
async function loadEventWinners(
  env: Env,
  filter?: { where: string[]; params: unknown[] },
): Promise<Map<string, string[]>> {
  const where = filter && filter.where.length > 0 ? `AND ${filter.where.join(" AND ")}` : "";
  const { results } = await env.DB.prepare(
    `SELECT e.tournament_id, p.place, COALESCE(NULLIF(en.display_name, ''), a.full_name) AS full_name
       FROM event_places p
       JOIN tournament_events e ON e.id = p.event_id
       JOIN event_entrants en ON en.id = p.entrant_id
       LEFT JOIN athletes a ON a.id = en.athlete_id
       JOIN tournaments t ON t.id = e.tournament_id
      WHERE p.place = 1 ${where}
      ORDER BY e.tournament_id, e.ordinal, COALESCE(p.place_note, '')`
  )
    .bind(...(filter?.params ?? []))
    .all<{ tournament_id: string; place: number; full_name: string | null }>();
  const map = new Map<string, string[]>();
  // Выборка уже отдаёт только первые места, так что все места подряд списку
  // турниров читать не нужно. Индекса одной колонкой place нет — есть
  // idx_event_places(event_id, place); по нему место читается внутри разряда,
  // а фильтр по place по таблице всё равно перебирает строки.
  // Отбор оставляем и здесь: первых мест бывает несколько (по одному на
  // группу), а не одно.
  for (const row of winnerPlaces(results ?? [])) {
    const name = String(row.full_name ?? "").trim();
    if (!name) continue;
    const list = map.get(row.tournament_id);
    if (list) list.push(name);
    else map.set(row.tournament_id, [name]);
  }
  return map;
}

/**
 * Победитель один у сетки и круговой, а у схемы «Группы 5–6» — в каждой группе,
 * у сетки по полу — в каждой сетке (юноши и девушки). У турнира с разрядами
 * победитель — в каждом разряде, и эти имена приходят готовыми.
 */
function winnerList(row: Record<string, unknown>, places: PlaceRow[], eventWinners: string[] = []): string[] {
  if (eventWinners.length > 0) return eventWinners;
  const scheme = String(row.scheme_id ?? "");
  if (scheme === "groups" || scheme === "bracket_split_gender") {
    const names =
      scheme === "groups"
        ? groupWinnersFromPlaces(places)
        : places.filter((place) => Number(place.place) === 1).map((place) => place.full_name);
    if (names.length > 0) return names;
  }
  return row.winner ? [String(row.winner)] : [];
}

async function listAdminTournaments(env: Env): Promise<Response> {
  const { results } = await env.DB.prepare(
    // Список общий для обоих редакторов: турнир конструктора считается по этапам,
     // турнир прежнего формата — по tournament_matches, поэтому счётчики и победитель
     // складываются из обеих моделей. У турнира с разрядами участники и встречи
     // лежат в своих таблицах, поэтому счётчики считаются отдельно.
     `SELECT t.*,
       (SELECT COUNT(*) FROM tournament_participants p WHERE p.tournament_id = t.id) AS participants,
       (SELECT COUNT(*) FROM tournament_events e WHERE e.tournament_id = t.id) AS events,
       -- Участники считаются по людям: один спортсмен в двух разрядах —
       -- один участник. У команды берём её состав, у гостя без карточки — имя.
       (SELECT COUNT(*) FROM (
          SELECT en.athlete_id AS person
            FROM event_entrants en JOIN tournament_events e ON e.id = en.event_id
           WHERE e.tournament_id = t.id AND en.athlete_id IS NOT NULL
          UNION
          SELECT en.display_name
            FROM event_entrants en JOIN tournament_events e ON e.id = en.event_id
           WHERE e.tournament_id = t.id AND en.athlete_id IS NULL AND en.display_name <> ''
          UNION
          SELECT m.athlete_id
            FROM entrant_members m
            JOIN event_entrants en ON en.id = m.entrant_id
            JOIN tournament_events e ON e.id = en.event_id
           WHERE e.tournament_id = t.id
        )) AS entrants,
       (SELECT COUNT(*) FROM tournament_matches m WHERE m.tournament_id = t.id)
         + (SELECT COUNT(*) FROM tournament_stage_matches m
              JOIN tournament_stages s ON s.id = m.stage_id
             WHERE s.tournament_id = t.id) AS matches,
       (SELECT COUNT(*) FROM tournament_matches m
         WHERE m.tournament_id = t.id AND m.score_a IS NOT NULL AND m.score_b IS NOT NULL)
         + (SELECT COUNT(*) FROM tournament_stage_matches m
              JOIN tournament_stages s ON s.id = m.stage_id
             WHERE s.tournament_id = t.id AND m.score_a IS NOT NULL AND m.score_b IS NOT NULL) AS played,
       (SELECT COUNT(*) FROM tournament_places p WHERE p.tournament_id = t.id) AS places,
       COALESCE(
         (SELECT a.full_name FROM tournament_participants p JOIN athletes a ON a.id = p.athlete_id
           WHERE p.tournament_id = t.id AND p.place = 1 LIMIT 1),
         (SELECT a.full_name FROM tournament_places p JOIN athletes a ON a.id = p.athlete_id
           WHERE p.tournament_id = t.id AND p.place = 1 LIMIT 1)
       ) AS winner
     FROM tournaments t ORDER BY t.held_on DESC, t.created_at DESC`,
  ).all<Record<string, unknown>>();
  const places = await env.DB.prepare(
    `SELECT p.tournament_id, a.full_name, p.place, p.note
       FROM tournament_places p JOIN athletes a ON a.id = p.athlete_id
      ORDER BY p.tournament_id, p.place`,
  ).all<PlaceRow>();
  const tournamentPlaces = placesByTournament(places.results ?? []);
  const eventWinners = await loadEventWinners(env);
  return ok({
    items: (results ?? []).map((row) => ({
      ...mapTournament(row),
      ...row,
      winners: winnerList(row, tournamentPlaces.get(String(row.id)) ?? [], eventWinners.get(String(row.id)) ?? []),
      is_published: Boolean(row.is_published),
      is_finished: Boolean(row.is_finished),
    })),
  });
}

function tournamentSettings(body: Record<string, unknown>): {
  values: Record<string, unknown>;
  errors: Record<string, string>;
} {
  const title = str(body.title, 200);
  const heldOn = str(body.held_on, 10);
  const format = str(body.format, 30);
  const groupSize = int(body.group_size, 6);
  const playoffSize = int(body.playoff_size, 8);
  const bestOf = int(body.best_of, 5);
  const coefficient = Number(body.coefficient);
  const notes = str(body.notes, 4_000);
  const errors: Record<string, string> = {};
  if (title.length < 2) errors.title = "Укажите название турнира.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(heldOn)) errors.held_on = "Укажите дату в формате ГГГГ-ММ-ДД.";
  if (!TOURNAMENT_FORMATS.includes(format as TournamentFormat)) errors.format = "Выберите формат турнира.";
  if (groupSize < GROUP_MIN_SIZE || groupSize > GROUP_MAX_SIZE) {
    errors.group_size = `Размер группы: ${GROUP_MIN_SIZE} или ${GROUP_MAX_SIZE} человек.`;
  }
  if (![2, 4, 8, 16].includes(playoffSize)) errors.playoff_size = "Плей-офф: 2, 4, 8 или 16 участников.";
  if (!BEST_OF_OPTIONS.includes(bestOf)) errors.best_of = "Встреча: до 3, 5 или 7 партий.";
  if (!Number.isFinite(coefficient) || coefficient <= 0 || coefficient > 5) {
    errors.coefficient = "Коэффициент турнира: больше 0 и не больше 5.";
  }
  return {
    values: {
      title,
      held_on: heldOn,
      format,
      group_size: groupSize,
      playoff_size: playoffSize,
      best_of: bestOf,
      coefficient: Math.round(coefficient * 100) / 100,
      notes: notes || null,
    },
    errors,
  };
}

async function createTournament(env: Env, user: SessionUser, request: Request): Promise<Response> {
  const body = await readJson(request);
  const { values, errors } = tournamentSettings(body);
  if (Object.keys(errors).length > 0) throw new ApiProblem(400, "validation_failed", "Проверьте данные турнира.", errors);
  const id = uuid();
  await env.DB.prepare(
    `INSERT INTO tournaments (id, title, held_on, format, group_size, playoff_size, best_of, coefficient, notes, is_published, show_schedule)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      values.title,
      values.held_on,
      values.format,
      values.group_size,
      values.playoff_size,
      values.best_of,
      values.coefficient,
      values.notes,
      bool(body.is_published) ? 1 : 0,
      bool(body.show_schedule) ? 1 : 0,
    )
    .run();
  await audit(env, user, "create", "tournament", id, str(values.title, 120));
  const data = await loadTournament(env, id);
  return ok({ item: data ? await tournamentView(env, data) : null });
}

async function updateTournament(env: Env, user: SessionUser, id: string, request: Request): Promise<Response> {
  const existing = await env.DB.prepare("SELECT * FROM tournaments WHERE id = ?").bind(id).first<Record<string, unknown>>();
  if (!existing) return fail(404, "not_found", "Турнир не найден.");
  const tournament = mapTournament(existing);
  const body = await readJson(request);
  const { values, errors } = tournamentSettings({ ...existing, ...body });
  if (Object.keys(errors).length > 0) throw new ApiProblem(400, "validation_failed", "Проверьте данные турнира.", errors);
  if (tournament.is_finished && values.format !== tournament.format) {
    return fail(409, "tournament_finished", "Итоги подведены: формат менять нельзя.");
  }
  const structural =
    values.format !== tournament.format ||
    Number(values.group_size) !== tournament.group_size ||
    Number(values.playoff_size) !== tournament.playoff_size ||
    Number(values.best_of) !== tournament.best_of;
  await env.DB.prepare(
    `UPDATE tournaments SET title = ?, held_on = ?, format = ?, group_size = ?, playoff_size = ?, best_of = ?,
       coefficient = ?, notes = ?, is_published = ?, show_schedule = ?, updated_at = datetime('now') WHERE id = ?`,
  )
    .bind(
      values.title,
      values.held_on,
      values.format,
      values.group_size,
      values.playoff_size,
      values.best_of,
      values.coefficient,
      values.notes,
      bool(body.is_published) ? 1 : 0,
      bool(body.show_schedule) ? 1 : 0,
      id,
    )
    .run();
  if (structural && !tournament.is_finished) {
    await env.DB.prepare("DELETE FROM tournament_matches WHERE tournament_id = ?").bind(id).run();
    await env.DB.prepare("UPDATE tournament_participants SET group_no = NULL, league = NULL WHERE tournament_id = ?")
      .bind(id)
      .run();
  }
  await audit(env, user, "update", "tournament", id, str(values.title, 120));
  const data = await loadTournament(env, id);
  return ok({ item: data ? await tournamentView(env, data) : null });
}

async function deleteTournament(env: Env, user: SessionUser, id: string): Promise<Response> {
  const existing = await env.DB.prepare("SELECT * FROM tournaments WHERE id = ?").bind(id).first<Record<string, unknown>>();
  if (!existing) return fail(404, "not_found", "Турнир не найден.");
  if (Number(existing.is_finished)) {
    return fail(409, "tournament_finished", "Сначала отмените итоги турнира, чтобы вернуть рейтинги.");
  }
  await env.DB.prepare("DELETE FROM tournaments WHERE id = ?").bind(id).run();
  await audit(env, user, "delete", "tournament", id, str(existing.title, 120));
  return ok({ deleted: true });
}

async function setParticipants(env: Env, user: SessionUser, id: string, request: Request): Promise<Response> {
  const existing = await env.DB.prepare("SELECT * FROM tournaments WHERE id = ?").bind(id).first<Record<string, unknown>>();
  if (!existing) return fail(404, "not_found", "Турнир не найден.");
  const tournament = mapTournament(existing);
  checkTournamentEditable(tournament);
  const body = await readJson(request);
  const raw = Array.isArray(body.athlete_ids) ? body.athlete_ids : [];
  // 128 — заведомо больше списка школы (96 человек): состав не должен
  // обрезаться молча, если администратор выбрал всех.
  const ids = [...new Set(raw.map((value) => str(value, 80)).filter(Boolean))].slice(0, 128);
  if (ids.length < 2) return fail(400, "not_enough_participants", "Выберите хотя бы двух участников.");
  const placeholders = ids.map(() => "?").join(", ");
  const { results } = await env.DB.prepare(
    `SELECT id, rating FROM athletes WHERE id IN (${placeholders})`,
  )
    .bind(...ids)
    .all<{ id: string; rating: number }>();
  const ratingById = new Map((results ?? []).map((row) => [row.id, Number(row.rating)]));
  if (ratingById.size !== ids.length) return fail(400, "invalid_participants", "Некоторые спортсмены не найдены.");
  const ordered = [...ids].sort((a, b) => (ratingById.get(b) ?? 0) - (ratingById.get(a) ?? 0));
  const statements = [
    env.DB.prepare("DELETE FROM tournament_matches WHERE tournament_id = ?").bind(id),
    env.DB.prepare("DELETE FROM tournament_participants WHERE tournament_id = ?").bind(id),
    ...ordered.map((athleteId, index) =>
      env.DB.prepare(
        `INSERT INTO tournament_participants (tournament_id, athlete_id, seed, rating_before)
         VALUES (?, ?, ?, ?)`,
      ).bind(id, athleteId, index + 1, ratingById.get(athleteId) ?? 0),
    ),
    env.DB.prepare("UPDATE tournaments SET updated_at = datetime('now') WHERE id = ?").bind(id),
  ];
  await env.DB.batch(statements);
  await audit(env, user, "update", "tournament_participants", id, `${ordered.length} участников`);
  const data = await loadTournament(env, id);
  return ok({ item: data ? await tournamentView(env, data) : null });
}

/**
 * В рейтинге — все действующие спортсмены школы, включая новичков без очков:
 * нулевой рейтинг не повод прятать человека из списка, он просто стоит в конце.
 * Архивные (редко играющие) в список не попадают: они не показываются в
 * рейтинге и не сдвигают номера у тех, кто соревнуется регулярно.
 */
async function globalRanks(env: Env): Promise<Map<string, number>> {
  const { results } = await env.DB.prepare(
    "SELECT id FROM athletes WHERE is_active = 1 AND is_archived = 0 ORDER BY rating DESC, full_name",
  ).all<{ id: string }>();
  const ranks = new Map<string, number>();
  (results ?? []).forEach((row, index) => ranks.set(row.id, index + 1));
  return ranks;
}

async function drawTournament(env: Env, user: SessionUser, id: string): Promise<Response> {
  const data = await loadTournament(env, id);
  if (!data) return fail(404, "not_found", "Турнир не найден.");
  checkTournamentEditable(data.tournament);
  if (data.participants.length < 2) return fail(400, "not_enough_participants", "Сначала выберите участников.");
  await refreshRatingSnapshot(env, id);
  const refreshed = await loadTournament(env, id);
  if (!refreshed) return fail(404, "not_found", "Турнир не найден.");
  const withLeagues = refreshed.participants.map((participant) => ({
    ...participant,
    league: leagueForRating(participant.rating_before),
  }));
  // Олимпийская система: групп нет, все сразу попадают в сетку на вылет —
  // расставляем участников строго по рейтингу, сильнейшие получают первый
  // круг без соперника.
  const olympic = refreshed.tournament.format === "olympic";
  const drawn = olympic
    ? [...withLeagues]
        .sort((a, b) => b.rating_before - a.rating_before || a.full_name.localeCompare(b.full_name, "ru"))
        .map((participant, index) => ({ ...participant, group_no: null, seed: index + 1 }))
    : drawGroups(withLeagues, refreshed.tournament.group_size);
  const matches = olympic ? [] : groupMatches(drawn);
  const statements = [
    env.DB.prepare("DELETE FROM tournament_matches WHERE tournament_id = ?").bind(id),
    ...drawn.map((participant) =>
      env.DB.prepare(
        "UPDATE tournament_participants SET league = ?, group_no = ?, seed = ? WHERE tournament_id = ? AND athlete_id = ?",
      ).bind(participant.league, participant.group_no, participant.seed, id, participant.athlete_id),
    ),
    ...matches.map((match) =>
      env.DB.prepare(
        `INSERT INTO tournament_matches (id, tournament_id, stage, group_no, round, slot, player_a, player_b)
         VALUES (?, ?, 'group', ?, ?, ?, ?, ?)`,
      ).bind(uuid(), id, match.group_no, match.round, match.slot, match.player_a, match.player_b),
    ),
    env.DB.prepare("UPDATE tournaments SET updated_at = datetime('now') WHERE id = ?").bind(id),
  ];
  await env.DB.batch(statements);
  if (olympic) await materializeBracket(env, id);
  await audit(env, user, "update", "tournament_draw", id);
  const updated = await loadTournament(env, id);
  return ok({ item: updated ? await tournamentView(env, updated) : null });
}

async function drawPlayoff(env: Env, user: SessionUser, id: string): Promise<Response> {
  const data = await loadTournament(env, id);
  if (!data) return fail(404, "not_found", "Турнир не найден.");
  checkTournamentEditable(data.tournament);
  if (data.tournament.format !== "groups_playoff") {
    return fail(400, "wrong_format", "Плей-офф доступен только для формата «группы + плей-офф».");
  }
  if (data.matches.some((match) => match.stage === "playoff")) {
    return fail(409, "playoff_exists", "Сетка плей-офф уже сформирована.");
  }
  const groupMatchesList = data.matches.filter((match) => match.stage === "group");
  if (!allGroupMatchesPlayed(groupMatchesList)) {
    return fail(400, "groups_unfinished", "Сначала заполните все результаты групп.");
  }
  const seeds = qualifiers(data.participants, groupMatchesList, data.tournament.playoff_size);
  if (seeds.length < 2) {
    return fail(400, "not_enough_qualified", "Недостаточно участников для плей-офф.");
  }
  const pairs = seededPairs(seeds);
  const statements: ReturnType<typeof env.DB.prepare>[] = [];
  pairs.forEach(([first, second], index) => {
    statements.push(
      env.DB.prepare(
        `INSERT INTO tournament_matches (id, tournament_id, stage, group_no, round, slot, player_a, player_b)
         VALUES (?, ?, 'playoff', NULL, 1, ?, ?, ?)`,
      ).bind(uuid(), id, index + 1, first, second),
    );
  });
  const summary = `${pairs.length} пар`;
  await env.DB.batch(statements);
  await audit(env, user, "update", "tournament_playoff", id, summary);
  const updated = await loadTournament(env, id);
  return ok({ item: updated ? await tournamentView(env, updated) : null });
}

async function updateMatch(
  env: Env,
  user: SessionUser,
  id: string,
  matchId: string,
  request: Request,
): Promise<Response> {
  const existing = await env.DB.prepare("SELECT * FROM tournaments WHERE id = ?").bind(id).first<Record<string, unknown>>();
  if (!existing) return fail(404, "not_found", "Турнир не найден.");
  const tournament = mapTournament(existing);
  checkTournamentEditable(tournament);
  const target = await env.DB.prepare("SELECT stage, group_no FROM tournament_matches WHERE id = ? AND tournament_id = ?")
    .bind(matchId, id)
    .first<{ stage: string; group_no: number | null }>();
  if (!target) return fail(404, "not_found", "Встреча не найдена.");
  const bestOf = tournament.best_of;
  const winSets = setsToWin(bestOf);
  const body = await readJson(request);
  const empty = body.score_a === null && body.score_b === null;
  let scoreA: number | null = null;
  let scoreB: number | null = null;
  if (!empty) {
    scoreA = int(body.score_a, -1);
    scoreB = int(body.score_b, -1);
    // Встреча заканчивается, когда кто-то взял winSets партий.
    if (
      scoreA < 0 ||
      scoreB < 0 ||
      scoreA > winSets ||
      scoreB > winSets ||
      Math.max(scoreA, scoreB) !== winSets
    ) {
      return fail(
        400,
        "invalid_score",
        `Встреча идёт до ${bestOf} партий: победитель берёт ${winSets}, соперник — меньше.`,
        { score_a: `До ${winSets} партий.`, score_b: `До ${winSets} партий.` },
      );
    }
    if (scoreA === scoreB) {
      return fail(400, "invalid_score", "Счёт не может быть равным: нужен победитель.", {
        score_a: "Счёт не может быть равным.",
        score_b: "Счёт не может быть равным.",
      });
    }
  }
  await saveScores(env, id, matchId, scoreA, scoreB, tournament.format);
  const techLossA = scoreA !== null && scoreB !== null && body.tech_loss_a === true;
  const techLossB = scoreA !== null && scoreB !== null && body.tech_loss_b === true;
  if (techLossA && techLossB) {
    return fail(400, "invalid_score", "Техническое поражение может быть только у одной стороны.");
  }
  if ((techLossA && (scoreA as number) > (scoreB as number)) || (techLossB && (scoreB as number) > (scoreA as number))) {
    return fail(400, "invalid_score", "Техническое поражение ставится проигравшей стороне.");
  }
  await saveScores(env, id, matchId, scoreA, scoreB, tournament.format, techLossA, techLossB);
  await audit(env, user, "update", "tournament_match", matchId, `${scoreA ?? "—"}:${scoreB ?? "—"}`);
  const updated = await loadTournament(env, id);
  return ok({ item: updated ? await tournamentView(env, updated) : null });
}

/**
 * Расписание встречи: местные дата и время и номер стола. Оба поля
 * необязательные — пустое значение снимает их. Расписание можно готовить
 * и при выключенном флаге турнира: оно сохранится и не удаляется.
 */
async function updateMatchSchedule(
  env: Env,
  user: SessionUser,
  id: string,
  matchId: string,
  request: Request,
): Promise<Response> {
  await assertTournamentEditable(env, id);
  const target = await env.DB.prepare("SELECT id FROM tournament_matches WHERE id = ? AND tournament_id = ?")
    .bind(matchId, id)
    .first();
  if (!target) return fail(404, "not_found", "Встреча не найдена.");

  const body = await readJson(request);
  const rawSchedule = body.scheduled_at;
  let scheduledAt: string | null = null;
  if (rawSchedule !== null && rawSchedule !== undefined && String(rawSchedule).trim() !== "") {
    const value = str(rawSchedule, 20).trim();
    if (!isLocalDateTime(value)) {
      return fail(400, "invalid_schedule", "Дата и время: ГГГГ-ММ-ДДTЧЧ:ММ.", {
        scheduled_at: "Укажите дату и время.",
      });
    }
    scheduledAt = value;
  }

  const rawTable = body.table_no;
  let tableNo: number | null = null;
  if (rawTable !== null && rawTable !== undefined && String(rawTable).trim() !== "") {
    tableNo = int(rawTable, 0);
    if (tableNo < 1 || tableNo > 99) {
      return fail(400, "invalid_table", "Номер стола: от 1 до 99.", { table_no: "От 1 до 99." });
    }
  }

  await env.DB.prepare(
    "UPDATE tournament_matches SET scheduled_at = ?, table_no = ? WHERE id = ? AND tournament_id = ?",
  )
    .bind(scheduledAt, tableNo, matchId, id)
    .run();
  await audit(env, user, "update", "tournament_match", matchId, "расписание");
  const updated = await loadTournament(env, id);
  return ok({ item: updated ? await tournamentView(env, updated) : null });
}

/**
 * Автоматическая расстановка расписания: все встречи турнира раскладываются
 * по волнам — круг за кругом, не больше столов одновременно и без участника
 * на двух столах сразу. Параметры сохраняются в турнире, чтобы следующий
 * пересчёт начинался с тех же цифр.
 */
async function generateSchedule(
  env: Env,
  user: SessionUser,
  id: string,
  request: Request,
): Promise<Response> {
  const data = await loadTournament(env, id);
  if (!data) return fail(404, "not_found", "Турнир не найден.");
  checkTournamentEditable(data.tournament);
  if (data.matches.length === 0) {
    return fail(400, "no_matches", "Сначала проведите жеребьёвку: без встреч расписание не построить.");
  }

  const body = await readJson(request);
  // Уже расставленное расписание не перезаписываем без явного подтверждения:
  // в нём могут быть ручные правки отдельных встреч.
  const overwrite = bool(body.overwrite);
  const withTime = data.matches.filter((match) => match.scheduled_at).length;
  if (withTime > 0 && !overwrite) {
    return fail(
      409,
      "schedule_exists",
      `У ${withTime} встреч уже стоит время. Подтвердите перезапись: ручные правки будут потеряны.`,
      { overwrite: "Нужно подтверждение перезаписи." },
    );
  }
  const startRaw = str(body.start, 8).trim();
  const tables = int(body.tables, 8);
  const minutes = int(body.minutes, 15);
  const start = parseClock(startRaw);
  if (start === null) {
    return fail(400, "invalid_schedule", "Начало: время в формате ЧЧ:ММ.", { start: "Например, 10:30." });
  }
  if (tables < 1 || tables > 30) {
    return fail(400, "invalid_schedule", "Столов: от 1 до 30.", { tables: "От 1 до 30." });
  }
  if (minutes < 5 || minutes > 120) {
    return fail(400, "invalid_schedule", "Длина встречи: от 5 до 120 минут.", {
      minutes: "От 5 до 120 минут.",
    });
  }

  const schedule = buildSchedule(data.matches, {
    date: data.tournament.held_on,
    start: startRaw,
    tables,
    minutes,
  });
  const statements = [
    ...schedule.map((slot) =>
      env.DB.prepare(
        "UPDATE tournament_matches SET scheduled_at = ?, table_no = ? WHERE id = ? AND tournament_id = ?",
      ).bind(slot.scheduled_at, slot.table_no, slot.id, id),
    ),
    env.DB.prepare(
      `UPDATE tournaments SET schedule_start = ?, schedule_tables = ?, schedule_minutes = ?,
         updated_at = datetime('now') WHERE id = ?`,
    ).bind(startRaw, tables, minutes, id),
  ];
  await env.DB.batch(statements);
  await audit(env, user, "update", "tournament_schedule", id, `${schedule.length} встреч`);
  const updated = await loadTournament(env, id);
  return ok({ item: updated ? await tournamentView(env, updated) : null });
}

/**
 * Вызов встречи на стол: судья отмечает пару, которую приглашают играть.
 * Отметка нужна организаторам: видно, какие встречи уже вызваны, а какие
 * ждут очереди. Снять вызов можно в любой момент.
 */
async function callMatch(
  env: Env,
  user: SessionUser,
  id: string,
  matchId: string,
  request: Request,
): Promise<Response> {
  await assertTournamentEditable(env, id);
  const target = await env.DB.prepare("SELECT id FROM tournament_matches WHERE id = ? AND tournament_id = ?")
    .bind(matchId, id)
    .first();
  if (!target) return fail(404, "not_found", "Встреча не найдена.");
  const body = await readJson(request);
  const called = body.called !== false;
  await env.DB.prepare("UPDATE tournament_matches SET called_at = ? WHERE id = ? AND tournament_id = ?")
    .bind(called ? new Date().toISOString() : null, matchId, id)
    .run();
  await audit(env, user, "update", "tournament_match", matchId, called ? "вызов на стол" : "вызов снят");
  const updated = await loadTournament(env, id);
  return ok({ item: updated ? await tournamentView(env, updated) : null });
}

async function finalizeTournament(env: Env, user: SessionUser, id: string): Promise<Response> {
  const data = await loadTournament(env, id);
  if (!data) return fail(404, "not_found", "Турнир не найден.");
  const { tournament, participants, matches } = data;
  if (tournament.is_finished) return fail(409, "already_finished", "Итоги уже подведены.");
  if (participants.length < 2) return fail(400, "not_enough_participants", "В турнире нет участников.");
  if (matches.length === 0) return fail(400, "no_matches", "Сначала проведите жеребьёвку.");
  const unfinished = matches.filter((match) => match.score_a === null || match.score_b === null);
  if (unfinished.length > 0) {
    return fail(400, "unfinished_matches", `Осталось заполнить встреч: ${unfinished.length}.`);
  }
  if (tournament.format !== "round_robin") {
    const playoff = matches.filter((match) => match.stage === "playoff");
    if (playoff.length === 0) {
      return fail(
        400,
        "no_playoff",
        tournament.format === "olympic"
          ? "Сначала проведите жеребьёвку: без сетки встреч нет."
          : "Сначала сформируйте сетку плей-офф.",
      );
    }
    if (tournament.format === "olympic") {
      const plan = planBracket(participants, matches);
      if (plan.matches.some((match) => !match.id) || plan.places.size !== participants.length) {
        return fail(400, "no_final", "Сетка ещё не доиграна: остались несыгранные встречи за места.");
      }
    } else {
      const maxRound = Math.max(...playoff.map((match) => match.round));
      const final = playoff.filter((match) => match.round === maxRound);
      if (final.length !== 1 || final[0].score_a === null || final[0].score_b === null) {
        return fail(400, "no_final", "Финал ещё не сыгран.");
      }
    }
  }
  await refreshRatingSnapshot(env, id);
  const refreshed = await loadTournament(env, id);
  if (!refreshed) return fail(404, "not_found", "Турнир не найден.");
  const withCurrentRatings = refreshed.participants.map((participant) => ({
    ...participant,
    rating_before: participant.rating_before,
  }));
  const overall = standings(withCurrentRatings, refreshed.matches);
  const stats = new Map(overall.map((row) => [row.athlete_id, row]));
  // Зачёт общий: группы смешанные, поэтому места считаются по всему турниру.
  const places = computePlaces(withCurrentRatings, refreshed.matches, tournament.format);
  const placeMap = new Map<string, RatingPlace>();
  for (const participant of withCurrentRatings) {
    const row = stats.get(participant.athlete_id);
    placeMap.set(participant.athlete_id, {
      place: places.get(participant.athlete_id) ?? null,
      wins: row?.wins ?? 0,
      losses: row?.losses ?? 0,
    });
  }
  // Рейтинг, история и места пишет общий модуль — тот же, что у конструктора.
  const plan = await applyRatings(env, {
    tournamentId: id,
    heldOn: tournament.held_on,
    participants: withCurrentRatings,
    matches: refreshed.matches,
    coefficient: tournament.coefficient,
    places: placeMap,
  });
  // Дельты по встречам остаются только в прежнем редакторе.
  const statements = [...plan.matchDeltas].map(([matchId, delta]) =>
    env.DB.prepare("UPDATE tournament_matches SET delta_a = ?, delta_b = ? WHERE id = ? AND tournament_id = ?").bind(
      delta.a,
      delta.b,
      matchId,
      id,
    ),
  );
  statements.push(
    env.DB.prepare(
      "UPDATE tournaments SET is_finished = 1, is_published = 1, updated_at = datetime('now') WHERE id = ?",
    ).bind(id),
  );
  await env.DB.batch(statements);
  await audit(env, user, "update", "tournament_finalize", id);
  const updated = await loadTournament(env, id);
  return ok({ item: updated ? await tournamentView(env, updated) : null });
}

async function reopenTournament(env: Env, user: SessionUser, id: string): Promise<Response> {
  const data = await loadTournament(env, id);
  if (!data) return fail(404, "not_found", "Турнир не найден.");
  if (!data.tournament.is_finished) return fail(400, "not_finished", "Итоги ещё не подведены.");
  // Откат тот же, что у конструктора: точные рейтинги «до турнира», без
  // вычитания округлённой суммы из текущего значения.
  await revertRatings(env, id);
  await env.DB.prepare("UPDATE tournaments SET is_finished = 0, updated_at = datetime('now') WHERE id = ?")
    .bind(id)
    .run();
  await audit(env, user, "update", "tournament_reopen", id);
  const updated = await loadTournament(env, id);
  return ok({ item: updated ? await tournamentView(env, updated) : null });
}

/** Приводит имя к виду для поиска: нижний регистр, ё = е, один пробел. */
function normalizeName(value: unknown): string {
  return String(value ?? "")
    .toLocaleLowerCase("ru")
    .replace(/ё/g, "е")
    .replace(/\s+/g, " ")
    .trim();
}

export async function listRating(env: Env, url: URL): Promise<Response> {
  const query = str(url.searchParams.get("q") ?? "", 120);
  const year = str(url.searchParams.get("year") ?? "", 4);
  const gender = str(url.searchParams.get("gender") ?? "", 1);
  // Лига: 1 — от 200 баллов, 2 — ниже. Фильтр идёт на сервере, чтобы места
  // считались внутри выбранной лиги, а не по всему рейтингу школы.
  const leagueParam = str(url.searchParams.get("league") ?? "", 1);
  const league = leagueParam === "1" ? 1 : leagueParam === "2" ? 2 : null;
  // Зачёт: общий или места внутри пола / года рождения. На балл не влияет.
  const scope = parseRatingScope(str(url.searchParams.get("scope") ?? "", 12));
  const where = ["is_active = 1"];
  const params: unknown[] = [];
  if (!query) {
    // Архивных не показываем в общем списке; по поиску их найти можно — они
    // играют редко, но остаются в базе школы.
    where.push("is_archived = 0");
  }
  if (/^\d{4}$/.test(year)) {
    // Год рождения — это возрастная группа: выбранный год и все, кто моложе.
    where.push("birth_year >= ?");
    params.push(Number(year));
  }
  if (gender === "m" || gender === "f") {
    where.push("gender = ?");
    params.push(gender);
  }
  if (league === 1) {
    where.push("rating >= ?");
    params.push(LEAGUE_FIRST_MIN_RATING);
  } else if (league === 2) {
    where.push("rating < ?");
    params.push(LEAGUE_FIRST_MIN_RATING);
  }
  const { results } = await env.DB.prepare(
    `SELECT id, full_name, birth_year, gender, rating, is_archived FROM athletes
     WHERE ${where.join(" AND ")} ORDER BY rating DESC, full_name`,
  )
    .bind(...params)
    .all<Record<string, unknown>>();
  // Поиск по имени сравниваем в JS: LIKE в SQLite не знает регистра кириллицы,
  // поэтому «кот» не находил «Кот Вера». Заодно считаем ё и е одной буквой.
  const needle = normalizeName(query);
  const matched = needle
    ? (results ?? []).filter((row) => normalizeName(row.full_name).includes(needle))
    : (results ?? []);
  const visible = matched.slice(0, 500);
  const ages = await env.DB.prepare(
    `SELECT DISTINCT birth_year FROM athletes
      WHERE is_active = 1 AND is_archived = 0 AND birth_year IS NOT NULL
      ORDER BY birth_year DESC`,
  ).all<{ birth_year: number }>();
  // Место сквозное только в полном списке: при фильтре по лиге, полу или
  // году нумерация идёт внутри выбранной группы — иначе после «Мужской»
  // шли 1, 4, 7, 10 — номера общего рейтинга. При поиске место сквозное.
  // Лига — всегда от рейтинга: 200 и больше — первая, 199 и меньше — вторая.
  const ranks = await globalRanks(env);
  const narrowed =
    league !== null || gender === "m" || gender === "f" || /^\d{4}$/.test(year);
  const filteredPlaces =
    narrowed && !query
      ? placeWithinList(
          (results ?? []).map((row) => ({ id: String(row.id), rating: Number(row.rating ?? 0) })),
        )
      : null;
  // Групповые места считаются по всему рейтингу, а при выбранной лиге —
  // по её спортсменам: при поиске номер внутри группы не меняется.
  // Зачёт по году с выбранным годом считается по показанному списку: те же
  // фильтры пола и лиги, поэтому места в категории идут подряд, 1, 2, 3.
  const yearCategory = scope === "year" && /^\d{4}$/.test(year);
  const groupFilters = ["is_active = 1", "is_archived = 0"];
  const groupParams: unknown[] = [];
  if (yearCategory) {
    groupFilters.push("birth_year >= ?");
    groupParams.push(Number(year));
    if (gender === "m" || gender === "f") {
      groupFilters.push("gender = ?");
      groupParams.push(gender);
    }
    if (league === 1) {
      groupFilters.push("rating >= ?");
      groupParams.push(LEAGUE_FIRST_MIN_RATING);
    } else if (league === 2) {
      groupFilters.push("rating < ?");
      groupParams.push(LEAGUE_FIRST_MIN_RATING);
    }
  }
  const groupColumns = "SELECT id, full_name, gender, birth_year, rating FROM athletes";
  const groupStatement = yearCategory
    ? env.DB.prepare(`${groupColumns} WHERE ${groupFilters.join(" AND ")}`).bind(...groupParams)
    : league === null
      ? env.DB.prepare(`${groupColumns} WHERE is_active = 1 AND is_archived = 0`)
      : env.DB.prepare(
          `${groupColumns} WHERE is_active = 1 AND is_archived = 0 AND rating ${
            league === 1 ? ">=" : "<"
          } ?`,
        ).bind(LEAGUE_FIRST_MIN_RATING);
  const groupRows = await groupStatement.all<Record<string, unknown>>();
  const groupPlaces =
    scope === "overall"
      ? new Map()
      : assignGroupPlaces(
          (groupRows.results ?? []).map((row) => ({
            id: String(row.id),
            full_name: String(row.full_name),
            gender: row.gender == null ? "" : String(row.gender),
            birth_year: row.birth_year == null ? null : Number(row.birth_year),
            rating: Number(row.rating ?? 0),
          })) ?? [],
          scope,
          /^\d{4}$/.test(year) ? Number(year) : null,
        );
  return ok({
    items: visible.map((row) => {
      const rank = ranks.get(String(row.id));
      return {
        id: row.id,
        full_name: row.full_name,
        birth_year: row.birth_year,
        gender: row.gender,
        rating: Number(row.rating ?? 0),
        is_archived: Number(row.is_archived ?? 0),
        // У архивных места нет — они вне рейтинга и в лигах не участвуют.
        place: filteredPlaces?.get(String(row.id)) ?? rank ?? null,
        league: rank ? leagueForRating(Number(row.rating ?? 0)) : null,
        // Архивный спортсмен вне рейтинга, значит и вне групп.
        group: rank ? groupPlaces.get(String(row.id)) ?? null : null,
      };
    }),
    years: (ages.results ?? []).map((row) => row.birth_year),
  });
}

export async function listTournaments(env: Env, url: URL): Promise<Response> {
  const year = str(url.searchParams.get("year") ?? "", 4);
  const where = ["t.is_published = 1"];
  const params: unknown[] = [];
  if (/^\d{4}$/.test(year)) {
    where.push("substr(t.held_on, 1, 4) = ?");
    params.push(year);
  }
  const [tournaments, years, places, eventWinners] = await Promise.all([
    env.DB.prepare(
      `SELECT t.*,
       (SELECT COUNT(*) FROM tournament_participants p WHERE p.tournament_id = t.id) AS participants,
       (SELECT COUNT(*) FROM tournament_events e WHERE e.tournament_id = t.id) AS events,
       -- Разряд с итогами — тот, у которого записаны места.
       (SELECT COUNT(DISTINCT e.id) FROM tournament_events e
          JOIN event_places p ON p.event_id = e.id
         WHERE e.tournament_id = t.id) AS events_done,
       -- У турнира с разрядами участники лежат в заявках разрядов, а не в participants.
       (SELECT COUNT(*) FROM (
          SELECT en.athlete_id AS person
            FROM event_entrants en JOIN tournament_events e ON e.id = en.event_id
           WHERE e.tournament_id = t.id AND en.athlete_id IS NOT NULL
          UNION
          SELECT en.display_name
            FROM event_entrants en JOIN tournament_events e ON e.id = en.event_id
           WHERE e.tournament_id = t.id AND en.athlete_id IS NULL AND en.display_name <> ''
          UNION
          SELECT m.athlete_id
            FROM entrant_members m
            JOIN event_entrants en ON en.id = m.entrant_id
            JOIN tournament_events e ON e.id = en.event_id
           WHERE e.tournament_id = t.id
        )) AS entrants,
       (SELECT COUNT(*) FROM tournament_matches m WHERE m.tournament_id = t.id)
         + (SELECT COUNT(*) FROM tournament_stage_matches m
              JOIN tournament_stages s ON s.id = m.stage_id
             WHERE s.tournament_id = t.id) AS matches,
       COALESCE(
         (SELECT a.full_name FROM tournament_participants p JOIN athletes a ON a.id = p.athlete_id
          WHERE p.tournament_id = t.id AND p.place = 1 LIMIT 1),
         (SELECT a.full_name FROM tournament_places p JOIN athletes a ON a.id = p.athlete_id
          WHERE p.tournament_id = t.id AND p.place = 1 LIMIT 1)
       ) AS winner,
       (SELECT COUNT(*) FROM tournament_places p WHERE p.tournament_id = t.id) AS stage_places
     FROM tournaments t WHERE ${where.join(" AND ")}
     ORDER BY t.held_on DESC LIMIT 500`,
    )
      .bind(...params)
      .all<Record<string, unknown>>(),
    env.DB.prepare(
      "SELECT DISTINCT substr(held_on, 1, 4) AS year FROM tournaments WHERE is_published = 1 ORDER BY year DESC",
    ).all<{ year: string }>(),
    env.DB.prepare(
      `SELECT p.tournament_id, a.full_name, p.place, p.note
         FROM tournament_places p
         JOIN athletes a ON a.id = p.athlete_id
         JOIN tournaments t ON t.id = p.tournament_id
        WHERE ${where.join(" AND ")}
        ORDER BY p.tournament_id, p.place`,
    )
      .bind(...params)
      .all<PlaceRow>(),
    loadEventWinners(env, { where, params }),
  ]);
  const tournamentPlaces = placesByTournament(places.results ?? []);
  return ok({
    items: (tournaments.results ?? []).map((row) => {
      const schemeId = row.scheme_id == null ? "" : String(row.scheme_id);
      const participants = Number(row.participants ?? 0);
      const events = Number(row.events ?? 0);
      // У турнира конструктора итог — записанные места: панель пишет их, когда
      // схема доиграна, и отдельного флага «завершён» там нет.
      const finishedByPlaces =
        schemeId !== "" && Number(row.stage_places ?? 0) > 0 && Number(row.stage_places ?? 0) === participants;
      // У турнира с разрядами итоги подведены, когда места есть в каждом разряде.
      const finishedByEvents = events > 0 && Number(row.events_done ?? 0) === events;
      return {
        ...mapTournament(row),
        scheme_id: schemeId || null,
        scheme_title: schemeId ? schemeById(schemeId)?.short ?? null : null,
        participants: events > 0 ? Number(row.entrants ?? 0) : participants,
        matches: Number(row.matches ?? 0),
        events,
        winner: row.winner ? String(row.winner) : null,
        winners: winnerList(
          row,
          tournamentPlaces.get(String(row.id)) ?? [],
          eventWinners.get(String(row.id)) ?? [],
        ),
        is_published: true,
        is_finished: Boolean(row.is_finished) || finishedByPlaces || finishedByEvents,
      };
    }),
    years: (years.results ?? []).map((row) => row.year),
  });
}

/**
 * Встреча этапа в том же виде, в каком страница турнира показывает встречи
 * прежних форматов: имена, счёт по партиям и победитель уже посчитаны.
 */
function stageMatchView(draft: CompetitionDraft, kind: "groups" | "bracket", match: StageMatch) {
  const winnerId =
    match.score_a === null || match.score_b === null
      ? null
      : match.score_a > match.score_b
        ? match.player_a
        : match.player_b;
  return {
    id: match.id,
    stage: kind === "bracket" ? "playoff" : "group",
    group_no: match.group_no,
    round: match.round,
    slot: match.slot,
    place_from: match.place_from,
    place_to: match.place_to,
    number: null,
    player_a: match.player_a,
    player_b: match.player_b,
    player_a_name: participantName(draft, match.player_a),
    player_b_name: participantName(draft, match.player_b),
    score_a: match.score_a,
    score_b: match.score_b,
    tech_loss_a: false,
    tech_loss_b: false,
    winner_id: winnerId,
  };
}

/**
 * Публичный вид турнира конструктора: этапы по порядку, в каждом — группы
 * с таблицами и встречами или финалы со сеткой. Итоговые места считаются тем
 * же движком, что и в панели, и появляются, только когда схема доиграна.
 */
async function constructorTournamentView(env: Env, id: string, row: Record<string, unknown>) {
  const record = await loadCompetition(env, id);
  if (!record) return null;
  const { draft } = record;
  const bestOf = [3, 5, 7].includes(record.tournament.best_of) ? record.tournament.best_of : 5;
  const win = setsToWin(bestOf);
  const scheme = schemeById(draft.scheme_id);
  const finished = draftFinished(draft);
  const places = finished ? computeStagePlaces(draft) : [];
  const placeById = new Map(places.map((place) => [place.athlete_id, place]));
  // Рейтинг «было → стало» пишет подведение итогов: до него в записи только
  // rating_before, после — rating_after.
  const ratingById = new Map(record.ratings.map((rating) => [rating.athlete_id, rating]));

  const stages = draft.stages.map((stage) => {
    const tables = stage.kind === "groups" ? stageTables(stage) : [];
    const groupNumbers =
      stage.kind === "groups"
        ? tables.map((table) => table.no)
        : [...new Set(stage.entries.map((entry) => entry.group_no).filter((no): no is number => no != null))].sort(
            (a, b) => a - b,
          );
    const groups = groupNumbers.map((groupNo) => {
      const table = tables.find((item) => item.no === groupNo);
      const matches = stage.matches
        .filter((match) => match.group_no === groupNo)
        .map((match) => stageMatchView(draft, stage.kind, match));
      return {
        group_no: groupNo,
        title: table?.title ?? stageGroupTitle(stage, groupNo),
        standings: (table?.rows ?? []).map((standing) => ({ ...standing, rating_after: null })),
        matches,
        rounds:
          stage.kind === "bracket"
            ? bracketRounds(stage, groupNo).map((round) => ({
                round: round.round,
                place_from: round.place_from,
                place_to: round.place_to,
                label: round.label,
                matches: round.matches.map((match) => ({
                  ...stageMatchView(draft, "bracket", match),
                  number: match.number ?? null,
                })),
                planned: round.planned,
                best_of: bestOf,
                sets_to_win: win,
              }))
            : [],
        player_count: stage.entries.filter((entry) => entry.group_no === groupNo).length,
        best_of: bestOf,
        sets_to_win: win,
      };
    });
    const matchTotals = stageMatchTotals(stage);
    return {
      no: stage.no,
      kind: stage.kind,
      title: stage.title,
      // В сетке заведены только встречи с известными соперниками, а мест
      // разыгрывается больше: счётчик показывает всю схему, включая будущие.
      match_count: matchTotals.planned,
      played_count: matchTotals.played,
      groups,
    };
  });

  const participants = (draft.stages[0]?.entries ?? [])
    .map((entry) => {
      const place = placeById.get(entry.athlete_id);
      return {
        athlete_id: entry.athlete_id,
        full_name: entry.full_name,
        birth_year: null,
        league: null,
        group_no: entry.group_no,
        seed: entry.seed,
        rating_before: entry.rating,
        rating_after: ratingById.get(entry.athlete_id)?.rating_after ?? null,
        place: place?.place ?? null,
        wins: place?.wins ?? 0,
        losses: place?.losses ?? 0,
      };
    })
    .sort((a, b) => (a.place ?? 999) - (b.place ?? 999) || a.seed - b.seed);

  return {
    tournament: {
      ...mapTournament(row),
      is_published: true,
      is_finished: finished,
      scheme_id: draft.scheme_id,
      scheme_title: scheme?.title ?? null,
    },
    participants,
    // Лиги и старый плей-офф — понятия прежних форматов: у конструктора их нет.
    leagues: [],
    groups: [],
    playoff: [],
    group_done: false,
    can_playoff: false,
    can_finalize: false,
    champion: null,
    match_count: stages.reduce((sum, stage) => sum + stage.match_count, 0),
    played_count: stages.reduce((sum, stage) => sum + stage.played_count, 0),
    stages,
    places,
  };
}

export async function getTournament(env: Env, id: string): Promise<Response> {
  const row = await env.DB.prepare("SELECT * FROM tournaments WHERE id = ?")
    .bind(id)
    .first<Record<string, unknown>>();
  if (!row || Number(row.is_published ?? 0) !== 1) {
    return fail(404, "not_found", "Турнир не найден или ещё не опубликован.");
  }
  // Соревнование нового конструктора: разряды лежат в tournament_events,
  // а встречи — в event_stage_matches.
  const { publicEventViews } = await import("../lib/events-db");
  const events = await publicEventViews(env, id, false);
  if (events.length > 0) {
    const matches = events.reduce(
      (sum, event) => sum + event.stages.reduce((count, stage) => count + stage.groups.reduce((n, group) => n + group.matches.length, 0), 0),
      0,
    );
    const played = events.reduce(
      (sum, event) =>
        sum +
        event.stages.reduce(
          (count, stage) =>
            count + stage.groups.reduce((n, group) => n + group.matches.filter((m) => m.sets_a !== null).length, 0),
          0,
        ),
      0,
    );
    return ok({
      item: {
        tournament: {
          ...mapTournament(row),
          is_published: true,
          scheme_title: "Разряды",
        },
        participants: [],
        leagues: [],
        groups: [],
        playoff: [],
        group_done: false,
        can_playoff: false,
        can_finalize: false,
        champion: null,
        match_count: matches,
        played_count: played,
        stages: [],
        places: [],
        events,
      },
    });
  }
  // Турнир конструктора собирается из этапов: его встречи лежат в
  // tournament_stage_matches, а не в прежних tournament_matches.
  const schemeId = row.scheme_id == null ? "" : String(row.scheme_id);
  if (schemeId) {
    const staged = await constructorTournamentView(env, id, row);
    if (staged) return ok({ item: staged });
  }
  const data = await loadTournament(env, id);
  if (!data || !data.tournament.is_published) {
    return fail(404, "not_found", "Турнир не найден или ещё не опубликован.");
  }
  const view = await tournamentView(env, data);
  return ok({ item: view });
}
