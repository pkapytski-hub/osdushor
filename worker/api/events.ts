// Панель: соревнования конструктора (разряды, состав, жеребьёвка, встречи,
// итоги). Маршруты начинаются с /api/admin/events.

import { ApiProblem, bool, fail, int, json, ok, readJson, readJsonOrEmpty, str } from "../lib/http";
import { audit, type SessionUser } from "../lib/auth";
import {
  addEntrants,
  addNamedEntrants,
  addEvent,
  autoSchedule,
  countPlayedMatches,
  createEventTournament,
  drawBracket,
  drawDouble,
  drawCrossMatches,
  drawFinalGroups,
  drawGroups,
  finishEvent,
  listEntrants,
  listEventTournaments,
  loadBoard,
  loadEvent,
  loadPlaces,
  loadTournamentEvents,
  patchEntrant,
  patchMatch,
  removeEntrant,
  removeEvent,
  resetScore,
  revertEventRatings,
  saveScore,
  saveSets,
  seedEntrants,
  updateEvent,
  updateTournament,
  type NewEntrantRow,
} from "../lib/events-db";
import { schemeOptions, parseGames } from "../lib/events";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{1,2}:\d{2}$/;
const BEST_OF = [3, 5, 7];
const DISCIPLINES = new Set(["singles", "doubles", "mixed_doubles"]);
const GENDERS = new Set(["m", "f", "mixed"]);

type DrawMode = "snake" | "random" | "uniform" | "blocks";

/** Режим посева из запроса. Старые «rating» и «sequential» тоже понимаем. */
function drawMode(value: string): DrawMode {
  if (value === "random") return "random";
  if (value === "uniform" || value === "sequential") return "uniform";
  if (value === "blocks") return "blocks";
  return "snake";
}

function requireDate(value: unknown, field: string): string {
  const text = str(value, 10);
  if (!DATE.test(text)) throw new ApiProblem(400, "validation_failed", "Проверьте даты.", { [field]: "Дата в формате ГГГГ-ММ-ДД." });
  return text;
}

function hours(value: unknown, field: string, fallback: string): string {
  const text = str(value, 5) || fallback;
  if (!TIME.test(text)) throw new ApiProblem(400, "validation_failed", "Проверьте время.", { [field]: "Время в формате ЧЧ:ММ." });
  return text;
}

async function tournamentRow(env: Env, id: string): Promise<Record<string, unknown>> {
  const row = await env.DB.prepare("SELECT * FROM tournaments WHERE id = ?")
    .bind(id)
    .first<Record<string, unknown>>();
  if (!row) throw new ApiProblem(404, "not_found", "Соревнование не найдено.");
  return row;
}

async function eventOrThrow(env: Env, id: string) {
  const event = await loadEvent(env, id);
  if (!event) throw new ApiProblem(404, "not_found", "Разряд не найден.");
  return event;
}

/**
 * Турнир целиком: поля, разряды и их счётчики. Тот же вид нужен конструктору,
 * когда турнир собран здесь: он показывает разряды и уводит в этот раздел.
 */
export async function tournamentDetail(env: Env, id: string) {
  const row = await tournamentRow(env, id);
  const events = await loadTournamentEvents(env, id);
  const counts = await env.DB.prepare(
    `SELECT e.id,
            (SELECT COUNT(*) FROM event_entrants en WHERE en.event_id = e.id) AS entrants,
            (SELECT COUNT(*) FROM event_stage_matches m
               JOIN event_stages s ON s.id = m.stage_id WHERE s.event_id = e.id) AS matches,
            (SELECT COUNT(*) FROM event_stage_matches m
               JOIN event_stages s ON s.id = m.stage_id
              WHERE s.event_id = e.id AND m.sets_a IS NOT NULL) AS played
       FROM tournament_events e WHERE e.tournament_id = ?`,
  )
    .bind(id)
    .all<{ id: string; entrants: number; matches: number; played: number }>();
  const byEvent = new Map((counts.results ?? []).map((row) => [row.id, row]));
  return {
    tournament: row,
    events: events.map((event) => ({
      ...event,
      entrants: Number(byEvent.get(event.id)?.entrants ?? 0),
      matches: Number(byEvent.get(event.id)?.matches ?? 0),
      played: Number(byEvent.get(event.id)?.played ?? 0),
    })),
  };
}

function eventPayload(body: Record<string, unknown>) {
  const title = str(body.title, 120);
  const discipline = str(body.discipline, 20) || "singles";
  const gender = str(body.gender, 10) || "mixed";
  const bestOf = int(body.best_of, 5);
  const from = body.birth_year_from == null || body.birth_year_from === "" ? null : int(body.birth_year_from);
  const to = body.birth_year_to == null || body.birth_year_to === "" ? null : int(body.birth_year_to);
  const fields: Record<string, string> = {};
  if (title.length < 2) fields.title = "Название разряда — не короче двух символов.";
  if (!DISCIPLINES.has(discipline)) fields.discipline = "Неизвестная дисциплина.";
  if (!GENDERS.has(gender)) fields.gender = "Неизвестный пол.";
  if (!BEST_OF.includes(bestOf)) fields.best_of = "Встреча: до 3, 5 или 7 партий.";
  if (from != null && to != null && from > to) fields.birth_year_from = "Год «с» больше года «по».";
  if (Object.keys(fields).length > 0) {
    throw new ApiProblem(400, "validation_failed", "Проверьте разряд.", fields);
  }
  return { title, discipline, gender, birth_year_from: from, birth_year_to: to, best_of: bestOf };
}

async function createTournament(env: Env, user: SessionUser, request: Request): Promise<Response> {
  const body = await readJson(request);
  const title = str(body.title, 200);
  const fields: Record<string, string> = {};
  if (title.length < 2) fields.title = "Укажите название соревнования.";
  const heldOn = requireDateSafe(body.held_on, fields);
  const events = Array.isArray(body.events) ? body.events : [];
  if (events.length === 0) fields.events = "Добавьте хотя бы один разряд.";
  if (Object.keys(fields).length > 0) {
    throw new ApiProblem(400, "validation_failed", "Проверьте данные соревнования.", fields);
  }
  const parsedEvents = events.map((item) => eventPayload((item ?? {}) as Record<string, unknown>));
  const id = await createEventTournament(env, {
    title,
    heldOn,
    venue: str(body.venue, 200),
    organizer: str(body.organizer, 200),
    days: Math.min(14, Math.max(1, int(body.days, 1))),
    timeStart: hours(body.time_start, "time_start", "10:00"),
    timeEnd: hours(body.time_end, "time_end", "18:00"),
    restMinutes: Math.min(120, Math.max(0, int(body.rest_minutes, 10))),
    tables: Math.min(64, Math.max(1, int(body.tables, 8))),
    minutes: Math.min(120, Math.max(5, int(body.minutes, 15))),
    events: parsedEvents,
  });
  await audit(env, user, "create", "event_tournament", id, title);
  return ok({ item: await tournamentDetail(env, id) });
}

function requireDateSafe(value: unknown, fields: Record<string, string>): string {
  const text = str(value, 10);
  if (!DATE.test(text)) {
    fields.held_on = "Дата в формате ГГГГ-ММ-ДД.";
    return "";
  }
  return text;
}

async function listRoute(env: Env): Promise<Response> {
  return ok({ items: await listEventTournaments(env) });
}

async function detailRoute(env: Env, id: string): Promise<Response> {
  return ok({ item: await tournamentDetail(env, id) });
}

async function patchTournamentRoute(
  env: Env,
  user: SessionUser,
  id: string,
  request: Request,
): Promise<Response> {
  const body = await readJson(request);
  await tournamentRow(env, id);
  const fields: Record<string, unknown> = {};
  for (const key of ["title", "venue", "organizer"]) {
    if (key in body) fields[key] = str(body[key], 200);
  }
  if ("held_on" in body) fields.held_on = requireDate(body.held_on, "held_on");
  if ("days" in body) fields.days = Math.min(14, Math.max(1, int(body.days, 1)));
  if ("time_start" in body) fields.time_start = hours(body.time_start, "time_start", "10:00");
  if ("time_end" in body) fields.time_end = hours(body.time_end, "time_end", "18:00");
  if ("rest_minutes" in body) fields.rest_minutes = Math.min(120, Math.max(0, int(body.rest_minutes, 10)));
  if ("schedule_tables" in body) fields.schedule_tables = Math.min(64, Math.max(1, int(body.schedule_tables, 8)));
  if ("schedule_minutes" in body) fields.schedule_minutes = Math.min(120, Math.max(5, int(body.schedule_minutes, 15)));
  if ("is_published" in body) fields.is_published = bool(body.is_published) ? 1 : 0;
  if ("event_status" in body) {
    const status = str(body.event_status, 20);
    if (!["draft", "announced", "running", "finished"].includes(status)) {
      throw new ApiProblem(400, "validation_failed", "Неизвестный статус соревнования.");
    }
    fields.event_status = status;
    // Флаги турнира держим парой: по is_finished публичная страница решает,
    // продолжать ли обновляться раз в 30 секунд, хотя итоги уже подведены.
    fields.is_finished = status === "finished" ? 1 : 0;
  }
  await updateTournament(env, id, fields);
  await audit(env, user, "update", "event_tournament", id);
  return ok({ item: await tournamentDetail(env, id) });
}

async function addEventRoute(
  env: Env,
  user: SessionUser,
  tournamentId: string,
  request: Request,
): Promise<Response> {
  const tournament = await tournamentRow(env, tournamentId);
  const payload = eventPayload(await readJson(request));
  const id = await addEvent(env, tournamentId, {
    ...payload,
    timeStart: String(tournament.time_start ?? "10:00"),
    tables: Number(tournament.schedule_tables ?? 8),
    minutes: Number(tournament.schedule_minutes ?? 15),
    restMinutes: Number(tournament.rest_minutes ?? 10),
  });
  await audit(env, user, "create", "event", id, payload.title);
  return ok({ id });
}

async function deleteEventRoute(env: Env, user: SessionUser, id: string): Promise<Response> {
  const row = await eventOrThrow(env, id);
  await removeEvent(env, id);
  await audit(env, user, "delete", "event", id, str(row.title, 120));
  return ok({ deleted: true });
}

async function patchEventRoute(
  env: Env,
  user: SessionUser,
  eventId: string,
  request: Request,
): Promise<Response> {
  const body = await readJson(request);
  const fields: Record<string, unknown> = {};
  if ("title" in body) fields.title = str(body.title, 120);
  if ("best_of" in body) {
    const bestOf = int(body.best_of, 5);
    if (!BEST_OF.includes(bestOf)) throw new ApiProblem(400, "validation_failed", "Встреча: до 3, 5 или 7 партий.");
    fields.best_of = bestOf;
  }
  if ("birth_year_from" in body) fields.birth_year_from = body.birth_year_from == null || body.birth_year_from === "" ? null : int(body.birth_year_from);
  if ("birth_year_to" in body) fields.birth_year_to = body.birth_year_to == null || body.birth_year_to === "" ? null : int(body.birth_year_to);
  if ("max_entries" in body) fields.max_entries = body.max_entries == null || body.max_entries === "" ? null : Math.max(2, int(body.max_entries, 128));
  if ("time_start" in body) fields.time_start = hours(body.time_start, "time_start", "10:00");
  if ("schedule_tables" in body) fields.schedule_tables = Math.min(64, Math.max(1, int(body.schedule_tables, 8)));
  if ("schedule_minutes" in body) fields.schedule_minutes = Math.min(120, Math.max(5, int(body.schedule_minutes, 15)));
  if ("rest_minutes" in body) fields.rest_minutes = Math.min(120, Math.max(0, int(body.rest_minutes, 10)));
  if ("gender" in body) {
    const gender = str(body.gender, 10);
    if (!GENDERS.has(gender)) throw new ApiProblem(400, "validation_failed", "Неизвестный пол.");
    fields.gender = gender;
  }
  if ("discipline" in body) {
    const discipline = str(body.discipline, 20);
    if (!DISCIPLINES.has(discipline)) throw new ApiProblem(400, "validation_failed", "Неизвестная дисциплина.");
    fields.discipline = discipline;
  }
  await updateEvent(env, eventId, fields);
  await audit(env, user, "update", "event", eventId);
  return ok({ item: await eventOrThrow(env, eventId) });
}

async function eventDetailRoute(env: Env, id: string): Promise<Response> {
  const event = await eventOrThrow(env, id);
  const entrants = await listEntrants(env, id);
  const board = await loadBoard(env, event);
  const places = await loadPlaces(env, id);
  const tournament = await tournamentRow(env, event.tournament_id);
  return ok({ item: { event, tournament, entrants, board, places } });
}

async function entriesRoute(
  env: Env,
  user: SessionUser,
  eventId: string,
  request: Request,
): Promise<Response> {
  const event = await eventOrThrow(env, eventId);
  const body = await readJson(request);
  const athleteIds = Array.isArray(body.athlete_ids)
    ? body.athlete_ids.map((value) => str(value, 80)).filter(Boolean)
    : [];
  const pairs: Array<[string, string]> = Array.isArray(body.pairs)
    ? body.pairs
        .map((value) => (Array.isArray(value) ? [str(value[0], 80), str(value[1], 80)] : null))
        .filter((value): value is [string, string] => Boolean(value))
    : [];
  if (event.discipline === "singles" && pairs.length > 0) {
    throw new ApiProblem(400, "validation_failed", "В одиночном разряде пары не добавляются.");
  }
  if (event.discipline !== "singles" && athleteIds.length > 0) {
    throw new ApiProblem(400, "validation_failed", "В парном разряде добавляются пары, а не отдельные спортсмены.");
  }
  const newAthletes: NewEntrantRow[] = Array.isArray(body.new_athletes)
    ? body.new_athletes
        .map((value) => (value && typeof value === "object" ? (value as Record<string, unknown>) : null))
        .filter((value): value is Record<string, unknown> => Boolean(value))
        .map((value) => ({
          full_name: str(value.full_name, 160).trim(),
          gender: str(value.gender, 8).trim(),
          birth_year:
            value.birth_year == null || String(value.birth_year).trim() === ""
              ? null
              : int(value.birth_year, 0),
        }))
    : [];
  if (event.discipline !== "singles" && newAthletes.length > 0) {
    throw new ApiProblem(400, "validation_failed", "Новых спортсменов заводят только в одиночном разряде.");
  }
  // Рейтинг школы — только клубный: внешний справочник не используем.
  const result = await addEntrants(env, event, athleteIds, pairs, "club");
  const named = await addNamedEntrants(env, event, newAthletes);
  const added = result.added + named.added;
  await audit(env, user, "update", "event_entries", eventId, `добавлено: ${added}`);
  return ok({
    added,
    skipped: [...result.skipped, ...named.skipped],
    items: await listEntrants(env, eventId),
  });
}

async function seedRoute(
  env: Env,
  user: SessionUser,
  eventId: string,
): Promise<Response> {
  // Посев — только по клубному рейтингу школы.
  await seedEntrants(env, eventId, "club");
  await audit(env, user, "update", "event_seed", eventId, "club");
  return ok({ items: await listEntrants(env, eventId) });
}

async function drawPreviewRoute(env: Env, eventId: string, request: Request): Promise<Response> {
  const body = await readJson(request);
  const event = await eventOrThrow(env, eventId);
  const groupCount = Math.min(32, Math.max(1, int(body.groups, 4)));
  const mode = drawMode(str(body.mode, 20));
  try {
    const result = await drawGroups(env, event, groupCount, mode, false);
    return ok({ groups: result.groups });
  } catch (error) {
    throw new ApiProblem(400, "draw_failed", error instanceof Error ? error.message : "Не удалось построить жеребьёвку.");
  }
}

/**
 * Замена этапов стирает встречи вместе со счётом. Без force отказываем:
 * случайный клик по системе не должен забрать результаты дня.
 */
async function assertStagesReplaceable(env: Env, eventId: string, force: boolean): Promise<void> {
  if (force) return;
  const played = await countPlayedMatches(env, eventId);
  if (played === 0) return;
  throw new ApiProblem(
    409,
    "played_matches",
    `Сыгранных встреч в разряде: ${played}. Замена этапов сотрёт их счёт — подтвердите замену.`,
    // Число отдаём полем: по нему клиент соберёт повторный вопрос.
    { played: String(played) },
  );
}

async function drawApplyRoute(
  env: Env,
  user: SessionUser,
  eventId: string,
  request: Request,
): Promise<Response> {
  const body = await readJson(request);
  const event = await eventOrThrow(env, eventId);
  await assertStagesReplaceable(env, eventId, body.force === true);
  const groupCount = Math.min(32, Math.max(1, int(body.groups, 4)));
  const mode = drawMode(str(body.mode, 20));
  try {
    await drawGroups(env, event, groupCount, mode, true, body.cross === true);
  } catch (error) {
    throw new ApiProblem(400, "draw_failed", error instanceof Error ? error.message : "Не удалось сохранить жеребьёвку.");
  }
  await audit(env, user, "update", "event_draw", eventId, `групп: ${groupCount}`);
  return ok({ item: await loadBoard(env, event) });
}

async function bracketRoute(
  env: Env,
  user: SessionUser,
  eventId: string,
  request: Request,
): Promise<Response> {
  const body = await readJson(request);
  const event = await eventOrThrow(env, eventId);
  const advance = Math.min(8, Math.max(1, int(body.advance, 2)));
  try {
    const result = await drawBracket(env, event, advance);
    await audit(env, user, "update", "event_bracket", eventId, `участников: ${result.qualifiers}`);
    return ok({ ...result, item: await loadBoard(env, event) });
  } catch (error) {
    throw new ApiProblem(400, "bracket_failed", error instanceof Error ? error.message : "Не удалось построить сетку.");
  }
}

async function doubleRoute(
  env: Env,
  user: SessionUser,
  eventId: string,
  request: Request,
): Promise<Response> {
  const body = await readJsonOrEmpty(request);
  const event = await eventOrThrow(env, eventId);
  await assertStagesReplaceable(env, eventId, body.force === true);
  try {
    const result = await drawDouble(env, event);
    await audit(env, user, "update", "event_double", eventId, `участников: ${result.qualifiers}`);
    return ok({ ...result, item: await loadBoard(env, event) });
  } catch (error) {
    throw new ApiProblem(
      400,
      "double_failed",
      error instanceof Error ? error.message : "Не удалось построить двойную сетку.",
    );
  }
}

async function finalGroupsRoute(
  env: Env,
  user: SessionUser,
  eventId: string,
  request: Request,
): Promise<Response> {
  const body = await readJson(request);
  const event = await eventOrThrow(env, eventId);
  const advance = Math.min(8, Math.max(1, int(body.advance, 2)));
  const finals = Math.min(8, Math.max(1, int(body.finals, 2)));
  try {
    const result = await drawFinalGroups(env, event, advance, finals);
    await audit(
      env,
      user,
      "update",
      "event_final_groups",
      eventId,
      `вышли: ${result.qualifiers}`,
    );
    return ok({ ...result, item: await loadBoard(env, event) });
  } catch (error) {
    throw new ApiProblem(
      400,
      "final_groups_failed",
      error instanceof Error ? error.message : "Не удалось построить финальные группы.",
    );
  }
}

async function crossRoute(
  env: Env,
  user: SessionUser,
  eventId: string,
): Promise<Response> {
  const event = await eventOrThrow(env, eventId);
  try {
    const result = await drawCrossMatches(env, event);
    await audit(
      env,
      user,
      "update",
      "event_cross_matches",
      eventId,
      `участников: ${result.qualifiers}`,
    );
    return ok({ ...result, item: await loadBoard(env, event) });
  } catch (error) {
    throw new ApiProblem(
      400,
      "cross_matches_failed",
      error instanceof Error ? error.message : "Не удалось построить стыковые матчи.",
    );
  }
}

async function optionsRoute(env: Env, eventId: string): Promise<Response> {
  const event = await eventOrThrow(env, eventId);
  const tournament = await tournamentRow(env, event.tournament_id);
  const entrants = await listEntrants(env, eventId);
  const options = schemeOptions({
    entrants: Math.max(2, entrants.filter((entrant) => entrant.status !== "withdrawn").length),
    tables: event.schedule_tables,
    start: event.time_start,
    end: String(tournament.time_end ?? "18:00"),
    minutes: event.schedule_minutes,
    bestOf: event.best_of,
  });
  return ok({ items: options });
}

async function scheduleRoute(
  env: Env,
  user: SessionUser,
  eventId: string,
  request: Request,
): Promise<Response> {
  const event = await eventOrThrow(env, eventId);
  const body = await readJsonOrEmpty(request);
  const start = hours(body.start ?? event.time_start, "start", "10:00");
  const tables = Math.min(64, Math.max(1, int(body.tables ?? event.schedule_tables, 8)));
  const minutes = Math.min(120, Math.max(5, int(body.minutes ?? event.schedule_minutes, 15)));
  const rest = Math.min(120, Math.max(0, int(body.rest ?? event.rest_minutes, 10)));
  // Раскладывается только этот разряд: у каждого свои начало, столы и отдых.
  const plan = await autoSchedule(env, eventId, { start, tables, minutes, restMinutes: rest });
  await updateEvent(env, eventId, {
    time_start: start,
    schedule_tables: tables,
    schedule_minutes: minutes,
    rest_minutes: rest,
    status: "running",
  });
  await updateTournament(env, event.tournament_id, { event_status: "running" });
  await audit(env, user, "update", "event_schedule", eventId, `встреч: ${plan.scheduled}`);
  return ok(plan);
}

async function scoreRoute(
  env: Env,
  user: SessionUser,
  matchId: string,
  request: Request,
): Promise<Response> {
  const body = await readJson(request);
  // Панель присылает итог встречи по партиям (3:0, 3:1, 3:2), очки в партиях — по желанию.
  const hasSets = body.sets_a !== undefined && body.sets_b !== undefined;
  // walkover — сторона, которая не явилась: ей 0 очков, партии — 3:0.
  const walkoverSide = body.walkover === "a" || body.walkover === "b" ? body.walkover : null;
  try {
    if (hasSets) {
      await saveSets(env, matchId, int(body.sets_a, 0), int(body.sets_b, 0), user, walkoverSide);
    } else {
      const games = Array.isArray(body.games)
        ? body.games.map((game) => {
            const value = (game ?? {}) as Record<string, unknown>;
            return { a: int(value.a, 0), b: int(value.b, 0) };
          })
        : typeof body.score === "string"
          ? parseGames(body.score)
          : [];
      await saveScore(env, matchId, games, user);
    }
  } catch (error) {
    throw new ApiProblem(400, "score_rejected", error instanceof Error ? error.message : "Счёт не принят.");
  }
  return ok({ saved: true });
}

async function finishRoute(
  env: Env,
  user: SessionUser,
  eventId: string,
): Promise<Response> {
  const event = await eventOrThrow(env, eventId);
  try {
    const result = await finishEvent(env, event, user);
    return ok(result);
  } catch (error) {
    throw new ApiProblem(400, "finish_failed", error instanceof Error ? error.message : "Итоги не подведены.");
  }
}

async function protocolRoute(env: Env, eventId: string): Promise<Response> {
  const event = await eventOrThrow(env, eventId);
  const entrants = await listEntrants(env, eventId);
  const places = await loadPlaces(env, eventId);
  const byId = new Map(entrants.map((entrant) => [entrant.id, entrant]));
  const lines = ["Место;Участник;Город;Организация;Посев;Рейтинг"];
  for (const place of places) {
    const entrant = byId.get(place.entrant_id);
    if (!entrant) continue;
    lines.push(
      [
        place.place,
        entrant.display_name,
        entrant.city ?? "",
        entrant.organization ?? "",
        entrant.seed,
        entrant.rating_at_draw,
      ]
        .map((value) => String(value).replaceAll(";", ","))
        .join(";"),
    );
  }
  return new Response(`\uFEFF${lines.join("\n")}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="protokol-${event.ordinal}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}

async function entriesPatchRoute(
  env: Env,
  user: SessionUser,
  entrantId: string,
  request: Request,
): Promise<Response> {
  if (request.method === "DELETE") {
    try {
      await removeEntrant(env, entrantId);
    } catch (error) {
      throw new ApiProblem(
        400,
        "entrant_in_use",
        error instanceof Error ? error.message : "Участника нельзя убрать.",
      );
    }
    await audit(env, user, "delete", "event_entrant", entrantId);
    return ok({ deleted: true });
  }
  const body = await readJson(request);
  const status = str(body.status, 20);
  if (status && !["pending", "confirmed", "withdrawn", "disqualified"].includes(status)) {
    throw new ApiProblem(400, "validation_failed", "Неизвестный статус участника.");
  }
  await patchEntrant(env, entrantId, {
    status: status || undefined,
    seed: "seed" in body ? Math.max(0, int(body.seed, 0)) : undefined,
    note: "note" in body ? str(body.note, 300) : undefined,
  });
  return ok({ saved: true });
}

/**
 * Удаление турнира. Итоги не мешают: начисленный за встречи рейтинг
 * возвращается к значениям до турнира, затем разряды, состав, этапы, встречи
 * и места уходят каскадом от tournaments.
 */
async function deleteTournamentRoute(env: Env, user: SessionUser, id: string): Promise<Response> {
  const row = await tournamentRow(env, id);
  await revertEventRatings(env, id);
  await env.DB.prepare("DELETE FROM tournaments WHERE id = ?").bind(id).run();
  await audit(env, user, "delete", "event_tournament", id, str(row.title, 120));
  return ok({ deleted: true });
}

export async function handleEventsAdmin(
  request: Request,
  env: Env,
  user: SessionUser,
  rest: string[],
): Promise<Response> {
  const method = request.method;
  const [resource, id, action, extra] = rest;
  const isRead = method === "GET" || method === "HEAD";

  if (resource === "tournaments") {
    if (!id) {
      if (isRead) return listRoute(env);
      if (method === "POST") return createTournament(env, user, request);
      return fail(405, "method_not_allowed", "Метод не поддерживается.");
    }
    if (!action) {
      if (isRead) return detailRoute(env, id);
      if (method === "DELETE") return deleteTournamentRoute(env, user, id);
      if (method === "PATCH" || method === "PUT") return patchTournamentRoute(env, user, id, request);
      return fail(405, "method_not_allowed", "Метод не поддерживается.");
    }
    if (action === "events" && method === "POST") return addEventRoute(env, user, id, request);
    return fail(404, "not_found", "Действие соревнования не найдено.");
  }

  if (resource === "events" && id) {
    if (!action) {
      if (isRead) return eventDetailRoute(env, id);
      if (method === "DELETE") return deleteEventRoute(env, user, id);
      if (method === "PATCH" || method === "PUT") return patchEventRoute(env, user, id, request);
      return fail(405, "method_not_allowed", "Метод не поддерживается.");
    }
    if (action === "entries" && isRead) return ok({ items: await listEntrants(env, id) });
    if (action === "entries" && method === "POST") return entriesRoute(env, user, id, request);
    if (action === "seed" && method === "POST") return seedRoute(env, user, id);
    if (action === "draw" && extra === "preview" && method === "POST") return drawPreviewRoute(env, id, request);
    if (action === "draw" && extra === "apply" && method === "POST") return drawApplyRoute(env, user, id, request);
    if (action === "bracket" && method === "POST") return bracketRoute(env, user, id, request);
    if (action === "final-groups" && method === "POST")
      return finalGroupsRoute(env, user, id, request);
    if (action === "cross-matches" && method === "POST") return crossRoute(env, user, id);
    if (action === "double" && method === "POST") return doubleRoute(env, user, id, request);
    if (action === "options" && isRead) return optionsRoute(env, id);
    if (action === "schedule" && method === "POST") return scheduleRoute(env, user, id, request);
    if (action === "finish" && method === "POST") return finishRoute(env, user, id);
    if (action === "protocol" && isRead) return protocolRoute(env, id);
    return fail(404, "not_found", "Действие разряда не найдено.");
  }

  if (resource === "entrants" && id) {
    if (method === "PATCH" || method === "PUT" || method === "DELETE") {
      return entriesPatchRoute(env, user, id, request);
    }
    return fail(405, "method_not_allowed", "Метод не поддерживается.");
  }

  if (resource === "matches" && id) {
    if (action === "score" && (method === "PUT" || method === "POST")) return scoreRoute(env, user, id, request);
    if (action === "score" && method === "DELETE") {
      try {
        await resetScore(env, id);
      } catch (error) {
        throw new ApiProblem(
          400,
          "score_rejected",
          error instanceof Error ? error.message : "Счёт не сброшен.",
        );
      }
      return ok({ reset: true });
    }
    if (!action && (method === "PATCH" || method === "PUT")) {
      const body = await readJson(request);
      await patchMatch(env, id, {
        table_no: "table_no" in body ? (body.table_no == null ? null : int(body.table_no, 1)) : undefined,
        scheduled_at: "scheduled_at" in body ? (body.scheduled_at == null ? null : str(body.scheduled_at, 30)) : undefined,
        called: "called" in body ? bool(body.called) : undefined,
      });
      return ok({ saved: true });
    }
    return fail(404, "not_found", "Действие встречи не найдено.");
  }

  return fail(404, "not_found", "Раздел соревнований не найден.");
}

/** Публичная выдача разрядов для страницы турнира. */
export async function publicEvents(env: Env, tournamentId: string, onlyFinished: boolean): Promise<Response> {
  const { publicEventViews } = await import("../lib/events-db");
  return json({ ok: true, items: await publicEventViews(env, tournamentId, onlyFinished) });
}
