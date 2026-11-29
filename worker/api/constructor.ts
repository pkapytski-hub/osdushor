// Панель управления: конструктор соревнований. Турнир собирается по выбранной
// схеме из настоящего списка спортсменов, жеребьёвка и встречи сохраняются
// в те же таблицы, что читает страница после перезагрузки.

import { ApiProblem, bool, fail, int, json, ok, readJson, str, uuid } from "../lib/http";
import { audit, type SessionUser } from "../lib/auth";
import {
  GROUP_SIZE_OPTIONS,
  hasFinalGroups,
  hasGroupSize,
  legacyFormatForScheme,
  schemeById,
  type SchemeId,
} from "../lib/schemes";
import {
  applyScore,
  computePlaces,
  createDraft,
  draftDrawSettings,
  draftFinished,
  participantName,
  scoreError,
  syncDraft,
  type CompetitionDraft,
  type DraftParticipant,
} from "../lib/stages";
import { applyRatings, revertRatings, type RatingPlace } from "../lib/rating";
import { tournamentDetail } from "./events";
import type { MatchInput, ParticipantInput } from "../lib/tournament";
import {
  listConstructorTournaments,
  loadCompetition,
  saveCompetition,
  setStageMatchCalled,
} from "../lib/stages-db";

const BEST_OF_OPTIONS = [3, 5, 7];
const MAX_PARTICIPANTS = 128;

/** Спортсмены школы для выбора в конструкторе: сначала действующие, архивные — в конце. */
async function listAthletes(env: Env): Promise<Response> {
  const { results } = await env.DB.prepare(
    `SELECT id, full_name, rating, birth_year, gender, is_archived
     FROM athletes WHERE is_active = 1
     ORDER BY is_archived, rating DESC, full_name`,
  ).all<Record<string, unknown>>();
  return ok({
    items: (results ?? []).map((row) => ({
      id: String(row.id),
      full_name: String(row.full_name),
      rating: Number(row.rating ?? 0),
      birth_year: row.birth_year == null ? null : Number(row.birth_year),
      gender: String(row.gender ?? ""),
      is_archived: Number(row.is_archived ?? 0) === 1,
    })),
  });
}

interface TournamentPayload {
  title: string;
  heldOn: string;
  schemeId: SchemeId;
  /** Размер группы: 5 или 6 у схем с группами, иначе 0. */
  groupSize: number;
  /** Сколько выходит из группы — у схемы с финальными группами, иначе 0. */
  advance: number;
  /** Сколько будет финальных групп — там же, иначе 0. */
  finals: number;
  bestOf: number;
  athleteIds: string[];
  errors: Record<string, string>;
}

function tournamentPayload(body: Record<string, unknown>): TournamentPayload {
  const title = str(body.title, 200).trim();
  const heldOn = str(body.held_on, 10);
  const schemeId = str(body.scheme_id, 40);
  const bestOf = int(body.best_of, 5);
  const requestedGroupSize = int(body.group_size, 0);
  const raw = Array.isArray(body.athlete_ids) ? body.athlete_ids : [];
  const athleteIds = [...new Set(raw.map((value) => str(value, 80)).filter(Boolean))].slice(
    0,
    MAX_PARTICIPANTS,
  );
  const errors: Record<string, string> = {};
  if (title.length < 2) errors.title = "Укажите название турнира.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(heldOn)) errors.held_on = "Укажите дату в формате ГГГГ-ММ-ДД.";
  const scheme = schemeById(schemeId);
  if (!scheme) errors.scheme_id = "Выберите схему проведения.";
  if (!BEST_OF_OPTIONS.includes(bestOf)) errors.best_of = "Встреча: до 3, 5 или 7 партий.";
  if (athleteIds.length < 2) errors.athlete_ids = "Выберите хотя бы двух участников.";
  // Размер группы есть только у схем с групповым этапом: у остальных он не нужен.
  const plannedGroupSize = hasGroupSize(scheme)
    ? scheme?.stages.find((stage) => stage.kind === "groups" && stage.groupSize > 0)?.groupSize ?? 6
    : 0;
  const groupSize = plannedGroupSize === 0 ? 0 : requestedGroupSize || plannedGroupSize;
  if (plannedGroupSize > 0 && !GROUP_SIZE_OPTIONS.includes(groupSize)) {
    errors.group_size = "В группе 5 или 6 человек.";
  }
  // «Группы + финальные группы»: сколько выходит из группы и сколько финалов.
  const finalGroups = hasFinalGroups(scheme);
  const advance = finalGroups ? int(body.advance, 2) : 0;
  const finals = finalGroups ? int(body.finals, 2) : 0;
  if (finalGroups) {
    if (advance < 1 || advance > groupSize - 1) {
      errors.advance = `Из группы выходят от 1 до ${groupSize - 1}.`;
    }
    if (finals < 1 || finals > 4) errors.finals = "Финальных групп — от 1 до 4.";
  }
  return {
    title,
    heldOn,
    schemeId: schemeId as SchemeId,
    groupSize,
    advance,
    finals,
    bestOf,
    athleteIds,
    errors,
  };
}

async function createTournament(env: Env, user: SessionUser, request: Request): Promise<Response> {
  const payload = tournamentPayload(await readJson(request));
  if (Object.keys(payload.errors).length > 0) {
    throw new ApiProblem(400, "validation_failed", "Проверьте данные турнира.", payload.errors);
  }
  const scheme = schemeById(payload.schemeId);
  if (!scheme) throw new ApiProblem(400, "validation_failed", "Проверьте данные турнира.");

  const placeholders = payload.athleteIds.map(() => "?").join(", ");
  const { results } = await env.DB.prepare(
    `SELECT id, full_name, rating, gender FROM athletes WHERE id IN (${placeholders})`,
  )
    .bind(...payload.athleteIds)
    .all<{ id: string; full_name: string; rating: number; gender: string | null }>();
  const athletes = results ?? [];
  if (athletes.length !== payload.athleteIds.length) {
    throw new ApiProblem(400, "invalid_participants", "Некоторые спортсмены не найдены.");
  }

  // Жеребьёвка идёт по силе: список спортсменов отдаётся движку от сильнейшего.
  const participants: DraftParticipant[] = athletes
    .map((row) => ({
      athlete_id: String(row.id),
      full_name: String(row.full_name),
      rating: Number(row.rating ?? 0),
      gender: String(row.gender ?? ""),
    }))
    .sort((a, b) => b.rating - a.rating || a.full_name.localeCompare(b.full_name, "ru"));

  // Схема «юноши и девушки» собирает две отдельные сетки: нужны оба пола,
  // иначе одна из сеток осталась бы пустой.
  if (scheme.splitByGender) {
    const boys = participants.filter((participant) => participant.gender === "m").length;
    const girls = participants.filter((participant) => participant.gender === "f").length;
    if (boys + girls !== participants.length) {
      throw new ApiProblem(
        400,
        "invalid_participants",
        "Для схемы «юноши и девушки» у всех участников должен быть указан пол.",
      );
    }
    if (boys < 2 || girls < 2) {
      throw new ApiProblem(
        400,
        "invalid_participants",
        "Для схемы «юноши и девушки» нужно хотя бы по два участника каждого пола.",
      );
    }
  }

  const groupSize = payload.groupSize || 6;
  const tournamentId = uuid();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO tournaments (id, title, held_on, format, scheme_id, group_size, playoff_size,
         best_of, coefficient, notes, is_published)
       VALUES (?, ?, ?, ?, ?, ?, 8, ?, 0.5, NULL, 0)`,
    ).bind(
      tournamentId,
      payload.title,
      payload.heldOn,
      legacyFormatForScheme(payload.schemeId),
      payload.schemeId,
      groupSize,
      payload.bestOf,
    ),
    ...participants.map((participant, index) =>
      env.DB.prepare(
        `INSERT INTO tournament_participants (tournament_id, athlete_id, seed, rating_before)
         VALUES (?, ?, ?, ?)`,
      ).bind(tournamentId, participant.athlete_id, index + 1, participant.rating),
    ),
  ]);

  const draft = createDraft(payload.schemeId, participants, payload.bestOf, payload.groupSize, {
    advance: payload.advance,
    finals: payload.finals,
  });
  await saveCompetition(env, tournamentId, draft);
  await audit(env, user, "create", "tournament_constructor", tournamentId, payload.title);

  const item = await loadCompetition(env, tournamentId);
  return ok({ item });
}

/**
 * Счёт встречи сохраняется в базу сразу: после него движок пересобирает
 * следующие этапы, и они тоже записываются. Пустой счёт (null / null) снимает
 * результат и откатывает зависимые этапы.
 */
async function updateMatch(
  env: Env,
  user: SessionUser,
  id: string,
  matchId: string,
  request: Request,
): Promise<Response> {
  const record = await loadCompetition(env, id);
  if (!record) return fail(404, "not_found", "Турнир не найден.");
  if (record.tournament.is_finished) {
    return fail(409, "tournament_finished", "Итоги турнира уже подведены. Сначала отмените итоги.");
  }
  const match = record.draft.stages
    .flatMap((stage) => stage.matches)
    .find((item) => item.id === matchId);
  if (!match) return fail(404, "not_found", "Встреча не найдена.");

  const body = await readJson(request);
  const empty = body.score_a === null && body.score_b === null;
  let scoreA: number | null = null;
  let scoreB: number | null = null;
  if (!empty) {
    scoreA = int(body.score_a, -1);
    scoreB = int(body.score_b, -1);
    const error = scoreError(record.draft, scoreA, scoreB);
    if (error) {
      return fail(400, "invalid_score", error, {
        score_a: "Проверьте счёт.",
        score_b: "Проверьте счёт.",
      });
    }
  }

  const draft = applyScore(record.draft, matchId, scoreA, scoreB);
  await saveCompetition(env, id, draft);
  await audit(
    env,
    user,
    "update",
    "tournament_stage_match",
    matchId,
    `${scoreA ?? "—"}:${scoreB ?? "—"}`,
  );
  const item = await loadCompetition(env, id);
  return ok({ item });
}

/**
 * Встречи конструктора в виде, который понимает planFinalize: этапы групп —
 * групповой этап, сетки — плей-офф. Порядок встреч для рейтинга не важен:
 * изменения считаются от рейтинга на начало турнира.
 */
function ratingMatches(draft: CompetitionDraft): MatchInput[] {
  return draft.stages.flatMap((stage) =>
    stage.matches.map((match) => ({
      id: match.id,
      stage: stage.kind === "groups" ? ("group" as const) : ("playoff" as const),
      group_no: match.group_no,
      round: match.round,
      slot: match.slot,
      player_a: match.player_a,
      player_b: match.player_b,
      score_a: match.score_a,
      score_b: match.score_b,
    })),
  );
}

/**
 * Итоги конструктора: места берёт движок по последнему этапу, рейтинг —
 * тот же planFinalize, что и в старом редакторе. После записи турнир
 * завершён, и счёт менять нельзя, пока итоги не отменят.
 */
async function finalizeTournament(env: Env, user: SessionUser, id: string): Promise<Response> {
  const record = await loadCompetition(env, id);
  if (!record) return fail(404, "not_found", "Турнир не найден.");
  const { tournament, draft } = record;
  if (tournament.is_finished) return fail(409, "already_finished", "Итоги уже подведены.");
  const matches = draft.stages.flatMap((stage) => stage.matches);
  if (matches.length === 0) return fail(400, "no_matches", "Сначала проведите жеребьёвку.");
  const unfinished = matches.filter((match) => match.score_a === null || match.score_b === null);
  if (unfinished.length > 0) {
    return fail(400, "unfinished_matches", `Осталось заполнить встреч: ${unfinished.length}.`);
  }
  if (!draftFinished(draft)) {
    return fail(400, "not_finished", "Соревнование ещё не доиграно: собраны не все этапы схемы.");
  }

  // Рейтинг на начало турнира — текущий рейтинг спортсмена, как в старом
  // редакторе: между заведением турнира и итогами могли пройти другие турниры.
  const { results } = await env.DB.prepare(
    `SELECT p.athlete_id, a.full_name, a.birth_year, p.league, p.group_no, p.seed, a.rating
       FROM tournament_participants p JOIN athletes a ON a.id = p.athlete_id
      WHERE p.tournament_id = ?`,
  )
    .bind(id)
    .all<Record<string, unknown>>();
  const participants: ParticipantInput[] = (results ?? []).map((row) => ({
    athlete_id: String(row.athlete_id),
    full_name: String(row.full_name ?? ""),
    birth_year: row.birth_year == null ? null : Number(row.birth_year),
    league: row.league == null ? null : Number(row.league),
    group_no: row.group_no == null ? null : Number(row.group_no),
    seed: Number(row.seed ?? 0),
    rating_before: Number(row.rating ?? 0),
  }));
  if (participants.length < 2) {
    return fail(400, "not_enough_participants", "В турнире нет участников.");
  }

  const places = new Map<string, RatingPlace>(
    computePlaces(draft).map((row) => [
      row.athlete_id,
      { place: row.place, wins: row.wins, losses: row.losses },
    ]),
  );
  await applyRatings(env, {
    tournamentId: id,
    heldOn: tournament.held_on,
    participants,
    matches: ratingMatches(draft),
    coefficient: tournament.coefficient,
    places,
  });
  await env.DB.prepare(
    "UPDATE tournaments SET is_finished = 1, updated_at = datetime('now') WHERE id = ?",
  )
    .bind(id)
    .run();
  await audit(env, user, "update", "tournament_finalize", id);
  const item = await loadCompetition(env, id);
  return ok({ item });
}

/** Отмена итогов: рейтинги возвращаются к значениям до турнира, счёт снова свободен. */
async function reopenTournament(env: Env, user: SessionUser, id: string): Promise<Response> {
  const record = await loadCompetition(env, id);
  if (!record) return fail(404, "not_found", "Турнир не найден.");
  if (!record.tournament.is_finished) return fail(400, "not_finished", "Итоги ещё не подведены.");
  await revertRatings(env, id);
  await env.DB.prepare(
    "UPDATE tournaments SET is_finished = 0, updated_at = datetime('now') WHERE id = ?",
  )
    .bind(id)
    .run();
  await audit(env, user, "update", "tournament_reopen", id);
  const item = await loadCompetition(env, id);
  return ok({ item });
}

/** Вызов встречи на стол: время ставит судья, отметку видят все организаторы. */
async function setMatchCall(
  env: Env,
  user: SessionUser,
  id: string,
  matchId: string,
  request: Request,
): Promise<Response> {
  const record = await loadCompetition(env, id);
  if (!record) return fail(404, "not_found", "Турнир не найден.");
  if (record.tournament.is_finished) {
    return fail(409, "tournament_finished", "Итоги турнира уже подведены. Сначала отмените итоги.");
  }
  const match = record.draft.stages
    .flatMap((stage) => stage.matches)
    .find((item) => item.id === matchId);
  if (!match) return fail(404, "not_found", "Встреча не найдена.");

  const called = bool((await readJson(request)).called);
  await setStageMatchCalled(env, id, matchId, called);
  await audit(
    env,
    user,
    "update",
    "tournament_stage_match",
    matchId,
    called ? "вызов на стол" : "вызов снят",
  );
  const item = await loadCompetition(env, id);
  return ok({ item });
}

/**
 * Публикация турнира: флаг is_published открывает страницу /turniry/<id>.
 * Снять турнир с публикации можно в любой момент — этапы и счёт остаются в базе.
 */
async function setPublished(
  env: Env,
  user: SessionUser,
  id: string,
  published: boolean,
): Promise<Response> {
  await env.DB.prepare(
    "UPDATE tournaments SET is_published = ?, updated_at = datetime('now') WHERE id = ?",
  )
    .bind(published ? 1 : 0, id)
    .run();
  await audit(
    env,
    user,
    "update",
    "tournament_publish",
    id,
    published ? "опубликован" : "снят с публикации",
  );
  const item = await loadCompetition(env, id);
  return ok({ item });
}

/**
 * Изменение сведений турнира после заведения. Название и дату можно править
 * всегда. Длину встречи и размер группы — только пока не сыграно ни одной
 * встречи: они задают пары и счёт, поэтому требуют новой жеребьёвки.
 */
async function updateTournament(
  env: Env,
  user: SessionUser,
  id: string,
  body: Record<string, unknown>,
): Promise<Response> {
  const record = await loadCompetition(env, id);
  if (!record) return fail(404, "not_found", "Турнир не найден.");

  const scheme = schemeById(record.draft.scheme_id);
  const title = body.title === undefined ? record.tournament.title : str(body.title, 200).trim();
  const heldOn = body.held_on === undefined ? record.tournament.held_on : str(body.held_on, 10);
  const bestOf = body.best_of === undefined ? record.draft.best_of : int(body.best_of, 5);
  const plannedGroupSize = hasGroupSize(scheme)
    ? scheme?.stages.find((stage) => stage.kind === "groups" && stage.groupSize > 0)?.groupSize ?? 6
    : 0;
  const groupSize =
    body.group_size === undefined
      ? record.tournament.group_size
      : plannedGroupSize === 0
        ? 0
        : int(body.group_size, plannedGroupSize);

  // Сколько выходит из группы и сколько финальных групп: меняются до первого счёта.
  const finalGroups = hasFinalGroups(scheme);
  const current = draftDrawSettings(record.draft);
  const currentAdvance = finalGroups ? current.advance || 2 : 0;
  const currentFinals = finalGroups ? current.finals || 2 : 0;
  const advance =
    body.advance === undefined || !finalGroups ? currentAdvance : int(body.advance, currentAdvance);
  const finals =
    body.finals === undefined || !finalGroups ? currentFinals : int(body.finals, currentFinals);

  const errors: Record<string, string> = {};
  if (title.length < 2) errors.title = "Укажите название турнира.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(heldOn)) errors.held_on = "Укажите дату в формате ГГГГ-ММ-ДД.";
  if (!BEST_OF_OPTIONS.includes(bestOf)) errors.best_of = "Встреча: до 3, 5 или 7 партий.";
  if (plannedGroupSize > 0 && groupSize !== 0 && !GROUP_SIZE_OPTIONS.includes(groupSize)) {
    errors.group_size = "В группе 5 или 6 человек.";
  }
  if (finalGroups && advance !== currentAdvance) {
    if (advance < 1 || advance > groupSize - 1) {
      errors.advance = `Из группы выходят от 1 до ${groupSize - 1}.`;
    }
  }
  if (finalGroups && finals !== currentFinals && (finals < 1 || finals > 4)) {
    errors.finals = "Финальных групп — от 1 до 4.";
  }
  if (Object.keys(errors).length > 0) {
    throw new ApiProblem(400, "validation_failed", "Проверьте данные турнира.", errors);
  }

  const matches = record.draft.stages.flatMap((stage) => stage.matches);
  const hasScores = matches.some((match) => match.score_a !== null && match.score_b !== null);
  const changesFormat =
    bestOf !== record.draft.best_of ||
    groupSize !== record.tournament.group_size ||
    advance !== currentAdvance ||
    finals !== currentFinals;
  if (changesFormat && hasScores) {
    return fail(
      409,
      "scores_present",
      "Турнир уже идёт: длину встречи и размер группы можно менять только до первого результата.",
    );
  }

  await env.DB.prepare(
    `UPDATE tournaments SET title = ?, held_on = ?, best_of = ?, group_size = ?, updated_at = datetime('now')
      WHERE id = ?`,
  )
    .bind(title, heldOn, bestOf, groupSize, id)
    .run();

  if (changesFormat) {
    const participants = await loadDraftParticipants(env, id);
    const draft = createDraft(record.draft.scheme_id, participants, bestOf, groupSize, {
      advance,
      finals,
    });
    await saveCompetition(env, id, draft);
  }

  await audit(env, user, "update", "tournament_constructor", id, title);
  const item = await loadCompetition(env, id);
  return ok({ item });
}

/** Участники турнира так, как их видит движок жеребьёвки: от сильнейшего. */
async function loadDraftParticipants(env: Env, id: string): Promise<DraftParticipant[]> {
  const { results } = await env.DB.prepare(
    `SELECT a.id, a.full_name, a.rating, a.gender
       FROM tournament_participants p JOIN athletes a ON a.id = p.athlete_id
      WHERE p.tournament_id = ?`,
  )
    .bind(id)
    .all<{ id: string; full_name: string; rating: number; gender: string | null }>();
  return (results ?? [])
    .map((row) => ({
      athlete_id: String(row.id),
      full_name: String(row.full_name),
      rating: Number(row.rating ?? 0),
      gender: String(row.gender ?? ""),
    }))
    .sort((a, b) => b.rating - a.rating || a.full_name.localeCompare(b.full_name, "ru"));
}

/** Сыгранная встреча, которую пересборка жеребьёвки либо сохранит, либо потеряет. */
export interface RedrawMatch {
  stage_no: number;
  stage_title: string;
  group_no: number | null;
  player_a: string;
  player_b: string;
  score_a: number;
  score_b: number;
}

/** Почему результат не переносится: пара разошлась по разным группам или встречалась дважды. */
export type RedrawLossReason = "pair_split" | "repeat";

/** Итог пересборки: что сохранится и что пропадёт. */
export interface RedrawPlan {
  kept: RedrawMatch[];
  lost: (RedrawMatch & { reason: RedrawLossReason })[];
}

/** Ключ переноса счёта: номер этапа и пара игроков без порядка сторон. */
function pairKey(stageNo: number, a: string, b: string): string {
  return `${stageNo}|${[a, b].sort().join("|")}`;
}

/**
 * Сравнивает прежнюю жеребьёвку с новой и честно перечисляет, каким результатам
 * найдётся та же пара на том же этапе, а какие исчезнут вместе со встречей.
 */
function redrawPlan(previous: CompetitionDraft, next: CompetitionDraft): RedrawPlan {
  const saved = new Map<string, { match: RedrawMatch; repeats: number }>();
  for (const stage of previous.stages) {
    for (const match of stage.matches) {
      if (match.score_a === null || match.score_b === null) continue;
      const key = pairKey(stage.no, match.player_a, match.player_b);
      const row: RedrawMatch = {
        stage_no: stage.no,
        stage_title: stage.title,
        group_no: match.group_no,
        player_a: participantName(previous, match.player_a),
        player_b: participantName(previous, match.player_b),
        score_a: match.score_a,
        score_b: match.score_b,
      };
      const known = saved.get(key);
      saved.set(key, { match: known?.match ?? row, repeats: (known?.repeats ?? 0) + 1 });
    }
  }
  const targets = new Map<string, number>();
  for (const stage of next.stages) {
    for (const match of stage.matches) {
      const key = pairKey(stage.no, match.player_a, match.player_b);
      targets.set(key, (targets.get(key) ?? 0) + 1);
    }
  }
  const kept: RedrawMatch[] = [];
  const lost: RedrawPlan["lost"] = [];
  for (const [key, entry] of saved) {
    if (entry.repeats > 1) lost.push({ ...entry.match, reason: "repeat" });
    else if (targets.get(key) !== 1) lost.push({ ...entry.match, reason: "pair_split" });
    else kept.push(entry.match);
  }
  return { kept, lost };
}

/**
 * Переносит счёт уже сыгранных встреч на новую жеребьёвку. Ключ — этап и пара
 * игроков: группы после добавления участника пересобираются, но сами пары,
 * которые снова сведутся в том же этапе, остаются. Повторы пары не переносятся.
 */
function carryScores(previous: CompetitionDraft, next: CompetitionDraft): CompetitionDraft {
  const scores = new Map<string, { a: number; b: number } | null>();
  for (const stage of previous.stages) {
    for (const match of stage.matches) {
      if (match.score_a === null || match.score_b === null) continue;
      const key = pairKey(stage.no, match.player_a, match.player_b);
      const value = { a: match.score_a, b: match.score_b };
      // Пара встречалась дважды — однозначно перенести нечего.
      scores.set(key, scores.has(key) ? null : value);
    }
  }
  const targets = new Map<string, number>();
  for (const stage of next.stages) {
    for (const match of stage.matches) {
      const key = pairKey(stage.no, match.player_a, match.player_b);
      targets.set(key, (targets.get(key) ?? 0) + 1);
    }
  }
  const stages = next.stages.map((stage) => ({
    ...stage,
    matches: stage.matches.map((match) => {
      const key = pairKey(stage.no, match.player_a, match.player_b);
      const saved = targets.get(key) === 1 ? scores.get(key) : null;
      return saved ? { ...match, score_a: saved.a, score_b: saved.b } : match;
    }),
  }));
  return syncDraft({ ...next, stages });
}

interface NewAthletePayload {
  full_name: string;
  birth_year: number | null;
  gender: string;
  rating: number;
}

function newAthletePayload(body: Record<string, unknown>): NewAthletePayload {
  const fullName = str(body.full_name, 160).trim();
  const birthYearRaw = body.birth_year;
  const birthYear =
    birthYearRaw === null || birthYearRaw === undefined || String(birthYearRaw).trim() === ""
      ? null
      : int(birthYearRaw, 0);
  const gender = str(body.gender, 8).trim();
  const rating = Number(body.rating ?? 0);
  const errors: Record<string, string> = {};
  if (fullName.length < 2) errors.full_name = "Укажите фамилию и имя.";
  if (birthYear !== null && (birthYear < 1990 || birthYear > new Date().getFullYear())) {
    errors.birth_year = "Проверьте год рождения.";
  }
  if (!["", "m", "f"].includes(gender)) errors.gender = "Выберите пол.";
  if (!Number.isFinite(rating) || rating < 0 || rating > 3000) errors.rating = "Проверьте рейтинг.";
  if (Object.keys(errors).length > 0) {
    throw new ApiProblem(400, "validation_failed", "Проверьте данные спортсмена.", errors);
  }
  return { full_name: fullName, birth_year: birthYear, gender, rating };
}

/**
 * Добавляет спортсмена в идущий турнир. Нового можно завести сразу здесь:
 * тогда он появляется и в списке школы, и в составе турнира. Жеребьёвка
 * пересобирается, поэтому при сыгранных встречах сервер сначала возвращает
 * план (что сохранится, а что пропадёт) и меняет турнир только по `confirm`.
 */
async function addParticipant(
  env: Env,
  user: SessionUser,
  id: string,
  request: Request,
): Promise<Response> {
  const record = await loadCompetition(env, id);
  if (!record) return fail(404, "not_found", "Турнир не найден.");
  if (record.tournament.is_finished) {
    return fail(409, "tournament_finished", "Итоги турнира уже подведены. Сначала отмените итоги.");
  }
  // Турнир собран в «Соревнованиях» или в прежнем редакторе: своя жеребьёвка
  // конструктора создала бы вторую, и состав разошёлся бы с тем разделом.
  if (record.draft.stages.length === 0) {
    return fail(409, "not_constructor", "Турнир собран в другом разделе: его состав меняют там.");
  }
  if (record.draft.stages.length > 1) {
    return fail(
      409,
      "stage_started",
      "Турнир уже вышел в следующий этап: добавить участника можно только до плей-офф.",
    );
  }

  const body = await readJson(request);
  // Без явного согласия турнир не пересобирается: сначала показываем,
  // какие сыгранные встречи переживут новую жеребьёвку, а какие пропадут.
  const confirmed = bool(body.confirm);
  let athleteId = str(body.athlete_id, 80);
  let created: { id: string; full_name: string } | null = null;
  // Нового спортсмена заводим в базу только после согласия на пересборку.
  let pending: (NewAthletePayload & { id: string }) | null = null;

  if (!athleteId) {
    if (!body.new_athlete || typeof body.new_athlete !== "object") {
      return fail(400, "invalid_participant", "Выберите спортсмена или заполните данные нового.");
    }
    pending = { ...newAthletePayload(body.new_athlete as Record<string, unknown>), id: uuid() };
    athleteId = pending.id;
  }

  const athlete = pending
    ? { id: pending.id, full_name: pending.full_name, rating: pending.rating, gender: pending.gender }
    : await env.DB.prepare(
        "SELECT id, full_name, rating, gender FROM athletes WHERE id = ? AND is_active = 1",
      )
        .bind(athleteId)
        .first<{ id: string; full_name: string; rating: number; gender: string | null }>();
  if (!athlete) return fail(404, "athlete_not_found", "Спортсмен не найден.");

  // В турнире с отдельными сетками по полу без пола спортсмена некуда поставить.
  if (
    schemeById(record.draft.scheme_id)?.splitByGender &&
    !["m", "f"].includes(String(athlete.gender ?? ""))
  ) {
    return fail(400, "gender_required", "Укажите пол спортсмена: турнир делит участников на юношей и девушек.");
  }

  const already = record.draft.stages.some((stage) =>
    stage.entries.some((entry) => entry.athlete_id === athleteId),
  );
  if (already) return fail(409, "already_participant", "Спортсмен уже участвует в турнире.");

  const count = await env.DB.prepare(
    "SELECT COUNT(*) AS count FROM tournament_participants WHERE tournament_id = ?",
  )
    .bind(id)
    .first<{ count: number }>();
  if (Number(count?.count ?? 0) >= MAX_PARTICIPANTS) {
    return fail(400, "too_many_participants", `В турнире не больше ${MAX_PARTICIPANTS} участников.`);
  }

  // Новая жеребьёвка считается до записи в базу — по ней и проверяем,
  // что случится со счётом уже сыгранных встреч.
  const current = await loadDraftParticipants(env, id);
  const prospect = [
    ...current,
    {
      athlete_id: String(athlete.id),
      full_name: String(athlete.full_name),
      rating: Number(athlete.rating ?? 0),
      gender: String(athlete.gender ?? ""),
    },
  ].sort((a, b) => b.rating - a.rating || a.full_name.localeCompare(b.full_name, "ru"));
  const proposed = createDraft(
    record.draft.scheme_id,
    prospect,
    record.draft.best_of,
    record.tournament.group_size,
    draftDrawSettings(record.draft),
  );
  const plan = redrawPlan(record.draft, proposed);
  if (!confirmed && plan.kept.length + plan.lost.length > 0) {
    return json(
      {
        ok: false,
        error: "redraw_required",
        message:
          "Добавление участника пересобирает жеребьёвку: часть сыгранных встреч не перенесётся. Проверьте список потерь и подтвердите пересборку.",
        details: { athlete: String(athlete.full_name), kept: plan.kept, lost: plan.lost },
      },
      { status: 409 },
    );
  }

  if (pending) {
    // Новичок заводится в рейтинг с нулём и не в архиве: первый турнир
    // сразу ставит его в список рейтинга, в конец таблицы.
    await env.DB.prepare(
      `INSERT INTO athletes (id, full_name, birth_year, gender, rating, is_active, is_archived)
       VALUES (?, ?, ?, ?, ?, 1, 0)`,
    )
      .bind(pending.id, pending.full_name, pending.birth_year, pending.gender, pending.rating)
      .run();
    created = { id: pending.id, full_name: pending.full_name };
  }

  await env.DB.prepare(
    `INSERT INTO tournament_participants (tournament_id, athlete_id, seed, rating_before)
     VALUES (?, ?, ?, ?)`,
  )
    .bind(id, athleteId, Number(count?.count ?? 0) + 1, Number(athlete.rating ?? 0))
    .run();

  const draft = carryScores(record.draft, proposed);
  await saveCompetition(env, id, draft);
  await audit(
    env,
    user,
    created ? "create" : "update",
    "tournament_participant",
    id,
    created ? `новый спортсмен: ${created.full_name}` : String(athlete.full_name),
  );

  const item = await loadCompetition(env, id);
  return ok({ item, athlete: created });
}

async function listTournaments(env: Env): Promise<Response> {
  return ok({ items: await listConstructorTournaments(env) });
}

async function getTournament(env: Env, id: string): Promise<Response> {
  // loadCompetition пересобирает черновик через syncDraft: недостающие встречи
  // сетки достраиваются, а счёт берётся только из сохранённых встреч.
  const record = await loadCompetition(env, id);
  if (!record) return fail(404, "not_found", "Турнир не найден.");
  // Турнир без этапов конструктора собран в другом разделе: разряды лежат
  // в tournament_events, встречи прежнего редактора — в tournament_matches.
  // Такой турнир показываем только на просмотр и отдаём разряды: иначе
  // конструктор собрал бы для него вторую жеребьёвку.
  if (record.draft.stages.length === 0) {
    const { events } = await tournamentDetail(env, id);
    return ok({ item: record, events });
  }
  return ok({ item: record });
}

export async function handleConstructorAdmin(
  request: Request,
  env: Env,
  user: SessionUser,
  rest: string[],
): Promise<Response> {
  const method = request.method;
  const [resource, id, action, matchId] = rest;

  if (resource === "athletes" && method === "GET") return listAthletes(env);
  if (resource !== "tournaments") return fail(404, "not_found", "Раздел конструктора не найден.");

  if (!id) {
    if (method === "GET") return listTournaments(env);
    if (method === "POST") return createTournament(env, user, request);
    return fail(405, "method_not_allowed", "Метод не поддерживается.");
  }
  if (!action) {
    if (method === "GET") return getTournament(env, id);
    if (method === "PATCH" || method === "PUT") {
      const body = await readJson(request);
      // Публикация — отдельный флаг: остальные поля меняют сведения турнира.
      if (Object.keys(body).length === 1 && body.is_published !== undefined) {
        return setPublished(env, user, id, bool(body.is_published));
      }
      return updateTournament(env, user, id, body);
    }
    return fail(405, "method_not_allowed", "Метод не поддерживается.");
  }
  if (action === "participants" && method === "POST") return addParticipant(env, user, id, request);
  if (action === "finalize" && method === "POST") return finalizeTournament(env, user, id);
  if (action === "reopen" && method === "POST") return reopenTournament(env, user, id);
  if (action === "matches" && matchId && rest[4] === "call" && (method === "PATCH" || method === "PUT")) {
    return setMatchCall(env, user, id, matchId, request);
  }
  if (action === "matches" && matchId && (method === "PATCH" || method === "PUT")) {
    return updateMatch(env, user, id, matchId, request);
  }
  return fail(404, "not_found", "Действие конструктора не найдено.");
}
