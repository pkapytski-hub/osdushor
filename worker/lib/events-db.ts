// Хранение соревнований на таблицах event_*: турнир, разряды, участники,
// этапы, встречи и итоговые места. Расчёт — в worker/lib/events.ts.

import { uuid } from "./http";
import {
  bracketMatchPlan,
  bracketPlaces,
  bracketScheme,
  DOUBLE_SECTION_NO,
  doubleEliminationPlan,
  doubleSectionTitle,
  gameSets,
  groupMatchPlan,
  finalGroupTitle,
  groupStandings,
  groupTitle,
  matchWinner,
  planSchedule,
  previewGroups,
  scoreProblem,
  seedOrder,
  eligibilityProblem,
  blockGroups,
  snakeGroups,
  sequentialGroups,
  type BracketSchemeRound,
  type DrawEntrant,
  type DrawnEntrant,
  type ExistingBracketMatch,
  type ScheduleBusySlot,
  type ScheduleMatchInput,
} from "./events";
import { roundLabel } from "./events";
import { normalizePersonName } from "./names";
import { setsToWin, winnerDelta, loserDelta } from "./tournament";
import { crossGroupTitle, crossPlaceRanges, crossTiers, finalGroupTiers } from "./stages";

/** Подпись стыковой группы: она записана в параметрах этапа. */
function crossGroupTitleFrom(params: Record<string, unknown>, no: number): string {
  const titles = Array.isArray(params.group_titles) ? params.group_titles.map(String) : [];
  return titles[no - 1] ?? `Стыковые ${no}`;
}

export interface EventTournamentRow {
  id: string;
  title: string;
  held_on: string;
  venue: string;
  organizer: string;
  days: number;
  time_start: string;
  time_end: string;
  rest_minutes: number;
  schedule_tables: number;
  schedule_minutes: number;
  event_status: string;
  is_published: number;
  is_finished: number;
  event_count: number;
  entrant_count: number;
  match_count: number;
  played_count: number;
}

export interface EventRow {
  id: string;
  tournament_id: string;
  ordinal: number;
  title: string;
  discipline: string;
  gender: string;
  birth_year_from: number | null;
  birth_year_to: number | null;
  scheme_id: string | null;
  best_of: number;
  time_start: string;
  schedule_tables: number;
  schedule_minutes: number;
  rest_minutes: number;
  max_entries: number | null;
  status: string;
}

export interface EntrantRow {
  id: string;
  event_id: string;
  kind: "single" | "team";
  athlete_id: string | null;
  display_name: string;
  seed: number;
  rating_at_draw: number;
  rating_source: string;
  status: string;
  note: string;
  birth_year: number | null;
  gender: string | null;
  city: string | null;
  organization: string | null;
  club_rating: number;
  external_rating: number | null;
  members: Array<{ athlete_id: string; full_name: string }>;
}

export interface StageRow {
  id: string;
  event_id: string;
  ordinal: number;
  kind: "groups" | "bracket";
  title: string;
  params: Record<string, unknown>;
}

export interface MatchRow {
  id: string;
  stage_id: string;
  group_no: number | null;
  round: number;
  slot: number;
  place_from: number | null;
  place_to: number | null;
  entrant_a: string | null;
  entrant_b: string | null;
  sets_a: number | null;
  sets_b: number | null;
  games: Array<{ a: number; b: number }>;
  walkover_side: string | null;
  winner_id: string | null;
  status: string;
  table_no: number | null;
  scheduled_at: string | null;
  called_at: string | null;
  manual_schedule: number;
}

const BATCH = 80;

async function run(env: Env, statements: D1PreparedStatement[]): Promise<void> {
  for (let index = 0; index < statements.length; index += BATCH) {
    const slice = statements.slice(index, index + BATCH);
    if (slice.length > 0) await env.DB.batch(slice);
  }
}

function insertStatements(
  env: Env,
  table: string,
  columns: string[],
  rows: unknown[][],
): D1PreparedStatement[] {
  if (rows.length === 0) return [];
  const per = Math.max(1, Math.floor(90 / columns.length));
  const tuple = `(${columns.map(() => "?").join(", ")})`;
  const statements: D1PreparedStatement[] = [];
  for (let index = 0; index < rows.length; index += per) {
    const slice = rows.slice(index, index + per);
    statements.push(
      env.DB.prepare(
        `INSERT INTO ${table} (${columns.join(", ")}) VALUES ${slice.map(() => tuple).join(", ")}`,
      ).bind(...slice.flat()),
    );
  }
  return statements;
}

function numberOrNull(value: unknown): number | null {
  return value == null || value === "" ? null : Number(value);
}

function parseGames(value: unknown): Array<{ a: number; b: number }> {
  if (typeof value !== "string" || !value) return [];
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
      .map((item) => ({ a: Number(item.a) || 0, b: Number(item.b) || 0 }));
  } catch {
    return [];
  }
}

/** Сетки, построенные до таблицы свободных мест, считаются по прежнему порядку. */
function legacySeats(params: Record<string, unknown>): boolean {
  return params.layout !== "table";
}

function parseParams(value: unknown): Record<string, unknown> {
  if (typeof value !== "string" || !value) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

// ---------------------------------------------------------------- турниры

export async function listEventTournaments(env: Env): Promise<EventTournamentRow[]> {
  const { results } = await env.DB.prepare(
    `SELECT t.id, t.title, t.held_on, t.venue, t.organizer, t.days, t.time_start, t.time_end,
            t.rest_minutes, t.schedule_tables, t.schedule_minutes, t.event_status,
            t.is_published, t.is_finished,
            (SELECT COUNT(*) FROM tournament_events e WHERE e.tournament_id = t.id) AS event_count,
            (SELECT COUNT(*) FROM event_entrants en
               JOIN tournament_events e ON e.id = en.event_id
              WHERE e.tournament_id = t.id) AS entrant_count,
            (SELECT COUNT(*) FROM event_stage_matches m
               JOIN event_stages s ON s.id = m.stage_id
               JOIN tournament_events e ON e.id = s.event_id
              WHERE e.tournament_id = t.id) AS match_count,
            (SELECT COUNT(*) FROM event_stage_matches m
               JOIN event_stages s ON s.id = m.stage_id
               JOIN tournament_events e ON e.id = s.event_id
              WHERE e.tournament_id = t.id AND m.sets_a IS NOT NULL) AS played_count
       FROM tournaments t
      WHERE EXISTS (SELECT 1 FROM tournament_events e WHERE e.tournament_id = t.id)
      ORDER BY t.held_on DESC, t.created_at DESC`,
  ).all<Record<string, unknown>>();
  return (results ?? []).map((row) => ({
    id: String(row.id),
    title: String(row.title),
    held_on: String(row.held_on),
    venue: String(row.venue ?? ""),
    organizer: String(row.organizer ?? ""),
    days: Number(row.days ?? 1),
    time_start: String(row.time_start ?? "10:00"),
    time_end: String(row.time_end ?? "18:00"),
    rest_minutes: Number(row.rest_minutes ?? 10),
    schedule_tables: Number(row.schedule_tables ?? 8),
    schedule_minutes: Number(row.schedule_minutes ?? 15),
    event_status: String(row.event_status ?? "draft"),
    is_published: Number(row.is_published ?? 0),
    is_finished: Number(row.is_finished ?? 0),
    event_count: Number(row.event_count ?? 0),
    entrant_count: Number(row.entrant_count ?? 0),
    match_count: Number(row.match_count ?? 0),
    played_count: Number(row.played_count ?? 0),
  }));
}

export async function loadTournamentEvents(env: Env, tournamentId: string): Promise<EventRow[]> {
  const { results } = await env.DB.prepare(
    `SELECT id, tournament_id, ordinal, title, discipline, gender, birth_year_from,
            birth_year_to, scheme_id, best_of, max_entries, status,
            time_start, schedule_tables, schedule_minutes, rest_minutes
       FROM tournament_events WHERE tournament_id = ? ORDER BY ordinal`,
  )
    .bind(tournamentId)
    .all<Record<string, unknown>>();
  return (results ?? []).map((row) => ({
    id: String(row.id),
    tournament_id: String(row.tournament_id),
    ordinal: Number(row.ordinal ?? 1),
    title: String(row.title),
    discipline: String(row.discipline ?? "singles"),
    gender: String(row.gender ?? "mixed"),
    birth_year_from: numberOrNull(row.birth_year_from),
    birth_year_to: numberOrNull(row.birth_year_to),
    scheme_id: row.scheme_id == null ? null : String(row.scheme_id),
    best_of: Number(row.best_of ?? 5),
    time_start: String(row.time_start ?? "10:00"),
    schedule_tables: Number(row.schedule_tables ?? 8),
    schedule_minutes: Number(row.schedule_minutes ?? 15),
    rest_minutes: Number(row.rest_minutes ?? 10),
    max_entries: numberOrNull(row.max_entries),
    status: String(row.status ?? "draft"),
  }));
}

export async function loadEvent(env: Env, eventId: string): Promise<EventRow | null> {
  const row = await env.DB.prepare(
    `SELECT id, tournament_id, ordinal, title, discipline, gender, birth_year_from,
            birth_year_to, scheme_id, best_of, max_entries, status,
            time_start, schedule_tables, schedule_minutes, rest_minutes
       FROM tournament_events WHERE id = ?`,
  )
    .bind(eventId)
    .first<Record<string, unknown>>();
  if (!row) return null;
  return {
    id: String(row.id),
    tournament_id: String(row.tournament_id),
    ordinal: Number(row.ordinal ?? 1),
    title: String(row.title),
    discipline: String(row.discipline ?? "singles"),
    gender: String(row.gender ?? "mixed"),
    birth_year_from: numberOrNull(row.birth_year_from),
    birth_year_to: numberOrNull(row.birth_year_to),
    scheme_id: row.scheme_id == null ? null : String(row.scheme_id),
    best_of: Number(row.best_of ?? 5),
    time_start: String(row.time_start ?? "10:00"),
    schedule_tables: Number(row.schedule_tables ?? 8),
    schedule_minutes: Number(row.schedule_minutes ?? 15),
    rest_minutes: Number(row.rest_minutes ?? 10),
    max_entries: numberOrNull(row.max_entries),
    status: String(row.status ?? "draft"),
  };
}

export async function createEventTournament(
  env: Env,
  input: {
    title: string;
    heldOn: string;
    venue: string;
    organizer: string;
    days: number;
    timeStart: string;
    timeEnd: string;
    restMinutes: number;
    tables: number;
    minutes: number;
    events: Array<{
      title: string;
      discipline: string;
      gender: string;
      birth_year_from: number | null;
      birth_year_to: number | null;
      best_of: number;
    }>;
  },
): Promise<string> {
  const id = uuid();
  const format = "round_robin";
  await env.DB.prepare(
    `INSERT INTO tournaments (id, title, held_on, format, scheme_id, group_size, playoff_size,
       best_of, coefficient, is_published, is_finished, show_schedule,
       schedule_start, schedule_tables, schedule_minutes, venue, organizer, days,
       time_start, time_end, rest_minutes, event_status)
     VALUES (?, ?, ?, ?, NULL, 6, 8, 5, 0.5, 0, 0, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft')`,
  )
    .bind(
      id,
      input.title,
      input.heldOn,
      format,
      input.timeStart,
      input.tables,
      input.minutes,
      input.venue,
      input.organizer,
      input.days,
      input.timeStart,
      input.timeEnd,
      input.restMinutes,
    )
    .run();
  const statements = input.events.map((event, index) =>
    env.DB.prepare(
      `INSERT INTO tournament_events (id, tournament_id, ordinal, title, discipline, gender,
         birth_year_from, birth_year_to, best_of, time_start, schedule_tables,
         schedule_minutes, rest_minutes, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'entry')`,
    ).bind(
      uuid(),
      id,
      index + 1,
      event.title,
      event.discipline,
      event.gender,
      event.birth_year_from,
      event.birth_year_to,
      event.best_of,
      input.timeStart,
      input.tables,
      input.minutes,
      input.restMinutes,
    ),
  );
  await run(env, statements);
  return id;
}

export async function addEvent(
  env: Env,
  tournamentId: string,
  input: {
    title: string;
    discipline: string;
    gender: string;
    birth_year_from: number | null;
    birth_year_to: number | null;
    best_of: number;
    timeStart: string;
    tables: number;
    minutes: number;
    restMinutes: number;
  },
): Promise<string> {
  const order = await env.DB.prepare(
    "SELECT COALESCE(MAX(ordinal), 0) + 1 AS next FROM tournament_events WHERE tournament_id = ?",
  )
    .bind(tournamentId)
    .first<{ next: number }>();
  const id = uuid();
  await env.DB.prepare(
    `INSERT INTO tournament_events (id, tournament_id, ordinal, title, discipline, gender,
       birth_year_from, birth_year_to, best_of, time_start, schedule_tables,
       schedule_minutes, rest_minutes, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'entry')`,
  )
    .bind(
      id,
      tournamentId,
      Number(order?.next ?? 1),
      input.title,
      input.discipline,
      input.gender,
      input.birth_year_from,
      input.birth_year_to,
      input.best_of,
      input.timeStart,
      input.tables,
      input.minutes,
      input.restMinutes,
    )
    .run();
  return id;
}

export async function updateEvent(
  env: Env,
  eventId: string,
  fields: Record<string, unknown>,
): Promise<void> {
  const allowed = [
    "title",
    "discipline",
    "gender",
    "birth_year_from",
    "birth_year_to",
    "best_of",
    "status",
    "max_entries",
    "time_start",
    "schedule_tables",
    "schedule_minutes",
    "rest_minutes",
  ];
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const key of allowed) {
    if (!(key in fields)) continue;
    sets.push(`${key} = ?`);
    values.push(fields[key]);
  }
  if (sets.length === 0) return;
  values.push(eventId);
  await env.DB.prepare(
    `UPDATE tournament_events SET ${sets.join(", ")}, updated_at = datetime('now') WHERE id = ?`,
  )
    .bind(...values)
    .run();
}

export async function updateTournament(
  env: Env,
  id: string,
  fields: Record<string, unknown>,
): Promise<void> {
  const allowed = [
    "title",
    "held_on",
    "venue",
    "organizer",
    "days",
    "time_start",
    "time_end",
    "rest_minutes",
    "schedule_tables",
    "schedule_minutes",
    "event_status",
    "is_published",
    "is_finished",
  ];
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const key of allowed) {
    if (!(key in fields)) continue;
    sets.push(`${key} = ?`);
    values.push(fields[key]);
  }
  if (sets.length === 0) return;
  values.push(id);
  await env.DB.prepare(
    `UPDATE tournaments SET ${sets.join(", ")}, updated_at = datetime('now') WHERE id = ?`,
  )
    .bind(...values)
    .run();
}

// ---------------------------------------------------------------- участники

export async function listEntrants(env: Env, eventId: string): Promise<EntrantRow[]> {
  const { results } = await env.DB.prepare(
    `SELECT en.*, a.birth_year, a.gender, a.city, a.organization, a.rating AS club_rating,
            a.rating_external AS external_rating
       FROM event_entrants en
       LEFT JOIN athletes a ON a.id = en.athlete_id
      WHERE en.event_id = ?
      ORDER BY en.seed, en.display_name`,
  )
    .bind(eventId)
    .all<Record<string, unknown>>();
  const rows = results ?? [];
  const members = await loadMembers(
    env,
    rows.map((row) => String(row.id)),
  );
  return rows.map((row) => ({
    id: String(row.id),
    event_id: String(row.event_id),
    kind: String(row.kind) === "team" ? "team" : "single",
    athlete_id: row.athlete_id == null ? null : String(row.athlete_id),
    display_name: String(row.display_name ?? ""),
    seed: Number(row.seed ?? 0),
    rating_at_draw: Number(row.rating_at_draw ?? 0),
    rating_source: String(row.rating_source ?? "club"),
    status: String(row.status ?? "pending"),
    note: String(row.note ?? ""),
    birth_year: numberOrNull(row.birth_year),
    gender: row.gender == null ? null : String(row.gender),
    city: row.city == null ? null : String(row.city),
    organization: row.organization == null ? null : String(row.organization),
    club_rating: Number(row.club_rating ?? 0),
    external_rating: numberOrNull(row.external_rating),
    members: members.get(String(row.id)) ?? [],
  }));
}

async function loadMembers(
  env: Env,
  entrantIds: string[],
): Promise<Map<string, Array<{ athlete_id: string; full_name: string }>>> {
  const map = new Map<string, Array<{ athlete_id: string; full_name: string }>>();
  if (entrantIds.length === 0) return map;
  const placeholders = entrantIds.map(() => "?").join(", ");
  const { results } = await env.DB.prepare(
    `SELECT m.entrant_id, m.athlete_id, a.full_name
       FROM entrant_members m JOIN athletes a ON a.id = m.athlete_id
      WHERE m.entrant_id IN (${placeholders})`,
  )
    .bind(...entrantIds)
    .all<{ entrant_id: string; athlete_id: string; full_name: string }>();
  for (const row of results ?? []) {
    const list = map.get(row.entrant_id) ?? [];
    list.push({ athlete_id: row.athlete_id, full_name: row.full_name });
    map.set(row.entrant_id, list);
  }
  return map;
}

function ratingFor(
  athlete: { rating: number; rating_external: number | null },
  source: "club" | "external",
): number {
  if (source === "external" && athlete.rating_external != null) return Number(athlete.rating_external);
  return Number(athlete.rating ?? 0);
}

export interface AddEntrantsResult {
  added: number;
  skipped: Array<{ name: string; reason: string }>;
}

export async function addEntrants(
  env: Env,
  event: EventRow,
  athleteIds: string[],
  pairs: Array<[string, string]>,
  source: "club" | "external",
): Promise<AddEntrantsResult> {
  const ids = [...new Set([...athleteIds, ...pairs.flat()])];
  if (ids.length === 0) return { added: 0, skipped: [] };
  const placeholders = ids.map(() => "?").join(", ");
  const { results } = await env.DB.prepare(
    `SELECT id, full_name, birth_year, gender, rating, rating_external, is_archived
       FROM athletes WHERE id IN (${placeholders})`,
  )
    .bind(...ids)
    .all<Record<string, unknown>>();
  const athletes = new Map(
    (results ?? []).map((row) => [
      String(row.id),
      {
        id: String(row.id),
        full_name: String(row.full_name),
        birth_year: numberOrNull(row.birth_year),
        gender: row.gender == null ? "" : String(row.gender),
        rating: Number(row.rating ?? 0),
        rating_external: numberOrNull(row.rating_external),
        is_archived: Number(row.is_archived ?? 0) === 1,
      },
    ]),
  );

  const skipped: Array<{ name: string; reason: string }> = [];
  const eligible = (athlete: { full_name: string; birth_year: number | null; gender: string }): boolean => {
    // Лимит проверяем по текущему числу участников — ниже, через room.
    const problem = eligibilityProblem(event, athlete);
    if (!problem) return true;
    skipped.push({ name: athlete.full_name, reason: problem });
    return false;
  };

  const existing = await listEntrants(env, event.id);
  const existingAthletes = new Set(
    existing.flatMap((entrant) =>
      entrant.athlete_id ? [entrant.athlete_id] : entrant.members.map((member) => member.athlete_id),
    ),
  );
  const statements: D1PreparedStatement[] = [];
  let added = 0;
  const limit = event.max_entries;
  const room = limit == null ? Number.POSITIVE_INFINITY : Math.max(0, limit - existing.length);

  for (const id of [...new Set(athleteIds)]) {
    if (added >= room) break;
    const athlete = athletes.get(id);
    if (!athlete) {
      skipped.push({ name: id, reason: "спортсмен не найден" });
      continue;
    }
    if (existingAthletes.has(id)) {
      skipped.push({ name: athlete.full_name, reason: "уже в составе" });
      continue;
    }
    if (!eligible(athlete)) continue;
    existingAthletes.add(id);
    statements.push(
      env.DB.prepare(
        `INSERT INTO event_entrants (id, event_id, kind, athlete_id, display_name, rating_at_draw, rating_source)
         VALUES (?, ?, 'single', ?, ?, ?, ?)`,
      ).bind(uuid(), event.id, id, athlete.full_name, ratingFor(athlete, source), source),
    );
    added += 1;
  }

  for (const pair of pairs) {
    if (added >= room) break;
    const [left, right] = pair;
    if (!left || !right || left === right) {
      skipped.push({ name: "пара", reason: "нужны два разных спортсмена" });
      continue;
    }
    const first = athletes.get(left);
    const second = athletes.get(right);
    if (!first || !second) {
      skipped.push({ name: "пара", reason: "спортсмен не найден" });
      continue;
    }
    if (existingAthletes.has(left) || existingAthletes.has(right)) {
      skipped.push({ name: `${first.full_name} / ${second.full_name}`, reason: "уже в составе" });
      continue;
    }
    if (!eligible(first) || !eligible(second)) continue;
    existingAthletes.add(left);
    existingAthletes.add(right);
    const entrantId = uuid();
    const rating = ratingFor(first, source) + ratingFor(second, source);
    statements.push(
      env.DB.prepare(
        `INSERT INTO event_entrants (id, event_id, kind, display_name, rating_at_draw, rating_source)
         VALUES (?, ?, 'team', ?, ?, ?)`,
      ).bind(entrantId, event.id, `${first.full_name} / ${second.full_name}`, rating, source),
      env.DB.prepare("INSERT INTO entrant_members (entrant_id, athlete_id) VALUES (?, ?), (?, ?)").bind(
        entrantId,
        left,
        entrantId,
        right,
      ),
    );
    added += 1;
  }

  await run(env, statements);
  return { added, skipped };
}

export interface NewEntrantRow {
  full_name: string;
  gender: string;
  birth_year: number | null;
}

/**
 * Заводит новых спортсменов по именам из списка и сразу ставит их в состав.
 * Пол и год рождения проверяются по разряду так же, как при выборе из базы:
 * кого принять нельзя, тот попадает в skipped с причиной. Тёзку не дублируем —
 * берём его карточку, но только если пол совпадает.
 */
export async function addNamedEntrants(
  env: Env,
  event: EventRow,
  rows: NewEntrantRow[],
): Promise<AddEntrantsResult> {
  const skipped: Array<{ name: string; reason: string }> = [];
  if (rows.length === 0) return { added: 0, skipped };
  const existing = await listEntrants(env, event.id);
  const existingAthletes = new Set(
    existing.flatMap((entrant) =>
      entrant.athlete_id ? [entrant.athlete_id] : entrant.members.map((member) => member.athlete_id),
    ),
  );
  const room = event.max_entries == null ? Number.POSITIVE_INFINITY : Math.max(0, event.max_entries - existing.length);
  const statements: D1PreparedStatement[] = [];
  const seen = new Set<string>();
  const currentYear = new Date().getFullYear();
  let added = 0;

  for (const row of rows) {
    const name = row.full_name.replace(/\s+/g, " ").trim();
    const key = normalizePersonName(name);
    if (name.length < 2 || !key) {
      skipped.push({ name: row.full_name, reason: "укажите фамилию и имя" });
      continue;
    }
    if (seen.has(key)) {
      skipped.push({ name, reason: "повтор в списке" });
      continue;
    }
    seen.add(key);
    const gender = row.gender === "m" || row.gender === "f" ? row.gender : "";
    if (!gender) {
      skipped.push({ name, reason: "не указан пол" });
      continue;
    }
    const birthYear = row.birth_year;
    if (birthYear != null && (birthYear < 1990 || birthYear > currentYear)) {
      skipped.push({ name, reason: "проверьте год рождения" });
      continue;
    }
    if (added >= room) {
      skipped.push({ name, reason: "в разряде нет мест" });
      continue;
    }

    // Тёзка из базы подходит, только если пол тот же (или не заполнен):
    // полные тёзки в базе есть, и чужого человека в разряд ставить нельзя.
    const known = await env.DB.prepare(
      `SELECT id, full_name, gender, birth_year FROM athletes
        WHERE name_key = ? AND (gender = ? OR gender = '') LIMIT 1`,
    )
      .bind(key, gender)
      .first<{ id: string; full_name: string; gender: string | null; birth_year: number | null }>();
    // Год из списка дописываем в карточку, если там его не было.
    const knownYear = known?.birth_year ?? birthYear;
    const problem = eligibilityProblem(event, { gender: known?.gender || gender, birth_year: knownYear });
    if (problem) {
      skipped.push({ name: known?.full_name ?? name, reason: problem });
      continue;
    }
    const athleteId = known?.id ?? uuid();
    if (existingAthletes.has(athleteId)) {
      skipped.push({ name: known?.full_name ?? name, reason: "уже в составе" });
      continue;
    }
    existingAthletes.add(athleteId);
    if (!known) {
      const [lastName = "", ...firstName] = name.split(" ");
      statements.push(
        env.DB.prepare(
          `INSERT INTO athletes (id, full_name, birth_year, gender, rating, is_active, is_archived,
             last_name, first_name, name_key)
           VALUES (?, ?, ?, ?, 0, 1, 0, ?, ?, ?)`,
        ).bind(
          athleteId,
          name,
          birthYear,
          gender,
          lastName.slice(0, 80),
          firstName.join(" ").slice(0, 80),
          key,
        ),
      );
    } else if (known.birth_year == null && birthYear != null) {
      statements.push(
        env.DB.prepare("UPDATE athletes SET birth_year = ?, updated_at = datetime('now') WHERE id = ?").bind(
          birthYear,
          athleteId,
        ),
      );
    }
    statements.push(
      env.DB.prepare(
        `INSERT INTO event_entrants (id, event_id, kind, athlete_id, display_name, rating_at_draw, rating_source)
         VALUES (?, ?, 'single', ?, ?, 0, 'club')`,
      ).bind(uuid(), event.id, athleteId, known?.full_name ?? name),
    );
    added += 1;
  }

  await run(env, statements);
  return { added, skipped };
}

export async function patchEntrant(
  env: Env,
  entrantId: string,
  fields: { status?: string; seed?: number; note?: string },
): Promise<void> {
  const sets: string[] = [];
  const values: unknown[] = [];
  if (fields.status !== undefined) {
    sets.push("status = ?");
    values.push(fields.status);
  }
  if (fields.seed !== undefined) {
    sets.push("seed = ?");
    values.push(fields.seed);
  }
  if (fields.note !== undefined) {
    sets.push("note = ?");
    values.push(fields.note);
  }
  if (sets.length === 0) return;
  values.push(entrantId);
  await env.DB.prepare(
    `UPDATE event_entrants SET ${sets.join(", ")}, updated_at = datetime('now') WHERE id = ?`,
  )
    .bind(...values)
    .run();
}

export async function removeEntrant(env: Env, entrantId: string): Promise<void> {
  const used = await env.DB.prepare(
    "SELECT COUNT(*) AS count FROM event_stage_entries WHERE entrant_id = ?",
  )
    .bind(entrantId)
    .first<{ count: number }>();
  if (Number(used?.count ?? 0) > 0) {
    throw new Error("Участник уже в жеребьёвке. Сначала пересоберите жеребьёвку без него.");
  }
  await env.DB.prepare("DELETE FROM event_entrants WHERE id = ?").bind(entrantId).run();
}

/** Посев по выбранному рейтингу: внешний с подстановкой клубного. */
export async function seedEntrants(
  env: Env,
  eventId: string,
  source: "club" | "external",
): Promise<void> {
  const entrants = await listEntrants(env, eventId);
  const ordered = seedOrder(
    entrants.map((entrant) => ({
      id: entrant.id,
      name: entrant.display_name,
      rating:
        entrant.kind === "team"
          ? entrant.rating_at_draw
          : source === "external" && entrant.external_rating != null
            ? entrant.external_rating
            : entrant.club_rating,
      birth_year: entrant.birth_year,
    })),
  );
  const statements = ordered.map((entrant) =>
    env.DB.prepare(
      `UPDATE event_entrants SET seed = ?, rating_at_draw = ?, rating_source = ?,
         updated_at = datetime('now') WHERE id = ?`,
    ).bind(
      entrant.seed,
      source === "external"
        ? (entrants.find((row) => row.id === entrant.id)?.external_rating ??
            entrants.find((row) => row.id === entrant.id)?.club_rating ??
            0)
        : (entrants.find((row) => row.id === entrant.id)?.club_rating ?? 0),
      source,
      entrant.id,
    ),
  );
  await run(env, statements);
}

// ---------------------------------------------------------------- этапы

export async function loadStages(env: Env, eventId: string): Promise<StageRow[]> {
  const { results } = await env.DB.prepare(
    "SELECT * FROM event_stages WHERE event_id = ? ORDER BY ordinal",
  )
    .bind(eventId)
    .all<Record<string, unknown>>();
  return (results ?? []).map((row) => ({
    id: String(row.id),
    event_id: String(row.event_id),
    ordinal: Number(row.ordinal ?? 1),
    kind: String(row.kind) === "bracket" ? "bracket" : "groups",
    title: String(row.title ?? ""),
    params: parseParams(row.params),
  }));
}

export async function loadMatches(env: Env, stageId: string): Promise<MatchRow[]> {
  const { results } = await env.DB.prepare(
    `SELECT * FROM event_stage_matches WHERE stage_id = ?
     ORDER BY group_no, round, slot`,
  )
    .bind(stageId)
    .all<Record<string, unknown>>();
  return (results ?? []).map((row) => ({
    id: String(row.id),
    stage_id: String(row.stage_id),
    group_no: numberOrNull(row.group_no),
    round: Number(row.round ?? 1),
    slot: Number(row.slot ?? 1),
    place_from: numberOrNull(row.place_from),
    place_to: numberOrNull(row.place_to),
    entrant_a: row.entrant_a == null ? null : String(row.entrant_a),
    entrant_b: row.entrant_b == null ? null : String(row.entrant_b),
    sets_a: numberOrNull(row.sets_a),
    sets_b: numberOrNull(row.sets_b),
    games: parseGames(row.games),
    walkover_side: row.walkover_side == null ? null : String(row.walkover_side),
    winner_id: row.winner_id == null ? null : String(row.winner_id),
    status: String(row.status ?? "planned"),
    table_no: numberOrNull(row.table_no),
    scheduled_at: row.scheduled_at == null ? null : String(row.scheduled_at),
    called_at: row.called_at == null ? null : String(row.called_at),
    manual_schedule: Number(row.manual_schedule ?? 0),
  }));
}

/** Встреча базы в виде, который понимает расчёт сетки. */
function toExistingBracket(match: MatchRow): ExistingBracketMatch {
  return {
    id: match.id,
    group_no: match.group_no,
    round: match.round,
    slot: match.slot,
    place_from: match.place_from,
    place_to: match.place_to,
    a: match.entrant_a,
    b: match.entrant_b,
    sets_a: match.sets_a,
    sets_b: match.sets_b,
  };
}

export async function loadStageEntries(
  env: Env,
  stageId: string,
  entrants: EntrantRow[],
): Promise<DrawnEntrant[]> {
  const { results } = await env.DB.prepare(
    `SELECT entrant_id, group_no, seed FROM event_stage_entries WHERE stage_id = ?
     ORDER BY group_no, seed`,
  )
    .bind(stageId)
    .all<{ entrant_id: string; group_no: number | null; seed: number }>();
  const byId = new Map(entrants.map((entrant) => [entrant.id, entrant]));
  const list: DrawnEntrant[] = [];
  for (const row of results ?? []) {
    const entrant = byId.get(row.entrant_id);
    if (!entrant) continue;
    list.push({
      id: entrant.id,
      name: entrant.display_name,
      rating: entrant.rating_at_draw,
      city: entrant.city,
      organization: entrant.organization,
      gender: entrant.gender,
      birth_year: entrant.birth_year,
      kind: entrant.kind,
      group_no: numberOrNull(row.group_no),
      seed: Number(row.seed ?? 0),
    });
  }
  return list;
}

/** Удаляет прежние этапы разряда: каскад чистит встречи и состав этапов. */
export async function clearStages(env: Env, eventId: string): Promise<void> {
  await env.DB.prepare("DELETE FROM event_stages WHERE event_id = ?").bind(eventId).run();
}

/** Сколько встреч в разряде уже сыграно: по этому числу решается, можно ли менять этапы. */
export async function countPlayedMatches(env: Env, eventId: string): Promise<number> {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS played
       FROM event_stage_matches m
       JOIN event_stages s ON s.id = m.stage_id
      WHERE s.event_id = ? AND m.sets_a IS NOT NULL AND m.sets_b IS NOT NULL`,
  )
    .bind(eventId)
    .first<{ played: number }>();
  return Number(row?.played ?? 0);
}

async function insertStage(
  env: Env,
  eventId: string,
  ordinal: number,
  kind: "groups" | "bracket",
  title: string,
  params: Record<string, unknown>,
  entries: Array<{ id: string; group_no: number | null; seed: number }>,
  matches: Array<{
    id?: string;
    group_no: number | null;
    round: number;
    slot: number;
    place_from: number | null;
    place_to: number | null;
    a: string;
    b: string;
  }>,
): Promise<string> {
  const stageId = uuid();
  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      `INSERT INTO event_stages (id, event_id, ordinal, kind, title, params)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(stageId, eventId, ordinal, kind, title, JSON.stringify(params)),
    env.DB.prepare(
      `UPDATE tournament_events SET status = ?, updated_at = datetime('now') WHERE id = ?`,
    ).bind(kind === "bracket" ? "running" : "draw", eventId),
  ];
  statements.push(
    ...insertStatements(env, "event_stage_entries", ["stage_id", "entrant_id", "group_no", "seed"], entries.map((entry) => [
      stageId,
      entry.id,
      entry.group_no,
      entry.seed,
    ])),
    ...insertStatements(
      env,
      "event_stage_matches",
      [
        "id",
        "stage_id",
        "group_no",
        "round",
        "slot",
        "place_from",
        "place_to",
        "entrant_a",
        "entrant_b",
      ],
      matches.map((match) => [
        match.id ?? uuid(),
        stageId,
        match.group_no,
        match.round,
        match.slot,
        match.place_from,
        match.place_to,
        match.a,
        match.b,
      ]),
    ),
  );
  await run(env, statements);
  return stageId;
}

/** Жеребьёвка по группам: змейка или подряд, превью и сохранение. */
export async function drawGroups(
  env: Env,
  event: EventRow,
  groupCount: number,
  mode: "snake" | "random" | "uniform" | "blocks",
  save: boolean,
  /** Система «Группы + стыковые матчи»: второй этап построим сами, когда группы доиграют. */
  crossPending = false,
): Promise<{ groups: ReturnType<typeof previewGroups>; applied: boolean }> {
  const entrants = (await listEntrants(env, event.id)).filter(
    (entrant) => entrant.status !== "withdrawn",
  );
  if (entrants.length < 2) throw new Error("В составе меньше двух участников.");
  if (groupCount < 1 || groupCount > entrants.length) {
    throw new Error("Число групп должно быть от 1 до числа участников.");
  }
  const list: DrawEntrant[] = entrants.map((entrant) => ({
    id: entrant.id,
    name: entrant.display_name,
    rating: entrant.rating_at_draw,
    city: entrant.city,
    organization: entrant.organization,
    birth_year: entrant.birth_year,
    kind: entrant.kind,
  }));
  const assignment =
    mode === "uniform"
      ? sequentialGroups(list, groupCount)
      : mode === "blocks"
        ? blockGroups(list, groupCount)
        : snakeGroups(list, groupCount, { random: mode === "random" });
  const groups = previewGroups(list, assignment);
  if (!save) return { groups, applied: false };

  await clearStages(env, event.id);
  const entries: DrawnEntrant[] = [];
  for (const group of groups) {
    group.entrants.forEach((entrant, index) => {
      entries.push({ ...entrant, group_no: group.no, seed: index + 1 });
    });
  }
  await insertStage(
    env,
    event.id,
    1,
    "groups",
    "Групповой этап",
    { group_count: groupCount, mode, ...(crossPending ? { cross_pending: true } : {}) },
    entries.map((entry) => ({ id: entry.id, group_no: entry.group_no, seed: entry.seed })),
    groupMatchPlan(entries),
  );
  await env.DB.prepare(
    "INSERT INTO draw_revisions (id, event_id, action, after) VALUES (?, ?, 'generate', ?)",
  )
    .bind(uuid(), event.id, JSON.stringify({ group_count: groupCount, mode }))
    .run();
  return { groups, applied: true };
}

/** Все участники разряда по посеву, готовые к сетке: верхняя часть, место 1. */
function seededDraw(entrants: EntrantRow[]): DrawnEntrant[] {
  return seedOrder(
    entrants.map((entrant) => ({
      id: entrant.id,
      name: entrant.display_name,
      rating: entrant.rating_at_draw,
      city: entrant.city,
      organization: entrant.organization,
      gender: entrant.gender,
      birth_year: entrant.birth_year,
      kind: entrant.kind,
    })),
  ).map((entrant) => ({ ...entrant, group_no: 1 }));
}

/** Сетка: из групп берутся сильнейшие, иначе все участники по посеву. */
export async function drawBracket(
  env: Env,
  event: EventRow,
  advance: number,
): Promise<{ matches: number; qualifiers: number }> {
  const entrants = (await listEntrants(env, event.id)).filter(
    (entrant) => entrant.status !== "withdrawn",
  );
  const stages = await loadStages(env, event.id);
  // Места в «группах + финальных группах» считаются без сетки: третий этап
  // сбил бы итоги, поэтому лучше отказать, чем молча испортить места.
  if (stages.some((stage) => stage.params.final_groups === true)) {
    throw new Error("В разряде уже есть финальные группы: сетку к ним не добавляют.");
  }
  const groupStage = stages.find((stage) => stage.kind === "groups");
  let selected: DrawnEntrant[] = [];
  let title = "Сетка";
  if (groupStage) {
    const entries = await loadStageEntries(env, groupStage.id, entrants);
    const matches = await loadMatches(env, groupStage.id);
    const numbers = [...new Set(entries.map((entry) => entry.group_no ?? 1))].sort((a, b) => a - b);
    const take = Math.max(1, advance);
    const winners: DrawnEntrant[] = [];
    for (let place = 0; place < take; place += 1) {
      for (const no of numbers) {
        const table = groupStandings(
          entries,
          matches.map((match) => ({
            group_no: match.group_no,
            a: match.entrant_a ?? "",
            b: match.entrant_b ?? "",
            sets_a: match.sets_a,
            sets_b: match.sets_b,
            walkover_side: match.walkover_side,
          })),
          no,
        );
        const row = table[place];
        if (!row) continue;
        const entry = entries.find((item) => item.id === row.athlete_id);
        if (entry && !winners.some((item) => item.id === entry.id)) winners.push(entry);
      }
    }
    selected = winners.map((entry, index) => ({
      ...entry,
      group_no: 1,
      seed: index + 1,
    }));
    title = "Плей-офф";
  } else {
    selected = seededDraw(entrants);
  }
  if (selected.length < 2) throw new Error("Для сетки нужно хотя бы два участника.");

  // Прежняя сетка заменяется, групповой этап остаётся.
  await env.DB.prepare("DELETE FROM event_stages WHERE event_id = ? AND kind = 'bracket'")
    .bind(event.id)
    .run();
  const plan = bracketMatchPlan(selected, []);
  await insertStage(
    env,
    event.id,
    groupStage ? groupStage.ordinal + 1 : 1,
    "bracket",
    title,
    { advance, qualifiers: selected.length, layout: "table" },
    selected.map((entry) => ({ id: entry.id, group_no: 1, seed: entry.seed })),
    plan.map((match) => ({
      group_no: match.group_no,
      round: match.round,
      slot: match.slot,
      place_from: match.place_from,
      place_to: match.place_to,
      a: match.a,
      b: match.b,
    })),
  );
  await env.DB.prepare(
    "INSERT INTO draw_revisions (id, event_id, action, after) VALUES (?, ?, 'confirm', ?)",
  )
    .bind(uuid(), event.id, JSON.stringify({ advance, qualifiers: selected.length }))
    .run();
  return { matches: plan.length, qualifiers: selected.length };
}

/** Встречи этапа в виде, который понимает таблица групп. */
function tableMatches(matches: MatchRow[]) {
  return matches.map((match) => ({
    group_no: match.group_no,
    a: match.entrant_a ?? "",
    b: match.entrant_b ?? "",
    sets_a: match.sets_a,
    sets_b: match.sets_b,
    walkover_side: match.walkover_side,
  }));
}

/**
 * Финальные группы: все участники играют второй этап. Место в группе первого
 * этапа решает, в какой финал человек попадёт — первые места в финале А,
 * следующие в финале Б и так далее.
 *
 * Строится по текущим таблицам групп — его же зовёт пересборка после правки
 * счёта первого этапа. Тогда же keepIfSame: если расклад не поменялся, второй
 * этап не трогаем, и записанное расписание остаётся на месте.
 */
export async function drawFinalGroups(
  env: Env,
  event: EventRow,
  advance: number,
  finals: number,
  keepIfSame = false,
): Promise<{ matches: number; qualifiers: number }> {
  const entrants = (await listEntrants(env, event.id)).filter(
    (entrant) => entrant.status !== "withdrawn",
  );
  const stages = await loadStages(env, event.id);
  const groupStage = stages.find((stage) => stage.kind === "groups");
  if (!groupStage) throw new Error("Сначала проведите жеребьёвку по группам.");
  const entries = await loadStageEntries(env, groupStage.id, entrants);
  const matches = await loadMatches(env, groupStage.id);
  const numbers = [...new Set(entries.map((entry) => entry.group_no ?? 1))].sort((a, b) => a - b);
  if (new Set(entries.map((entry) => entry.group_no ?? 1)).size < 2) {
    throw new Error("Стыковые матчи строятся, когда в разряде две группы и больше.");
  }
  const take = Math.max(1, advance);
  // Место в группе первого этапа решает, в какой финал человек попадёт:
  // в финале А — первые места групп, в финале Б — следующие и так далее.
  // Так все места разыгрываются в финалах, а не только места вышедших.
  const tableInput = tableMatches(matches);
  const tables = numbers.map((no) => ({
    groupNo: no,
    rows: groupStandings(entries, tableInput, no),
  }));
  const tiers = finalGroupTiers(tables, take, finals);
  if (tiers.length === 0) throw new Error("Для финальных групп нужно хотя бы два участника.");

  const finalEntries: DrawnEntrant[] = [];
  tiers.forEach((tier, groupIndex) => {
    tier.forEach((item, position) => {
      const entry = entries.find((candidate) => candidate.id === item.row.athlete_id);
      if (!entry) return;
      finalEntries.push({ ...entry, group_no: groupIndex + 1, seed: position + 1 });
    });
  });
  if (finalEntries.length < 2) throw new Error("Для финальных групп нужно хотя бы два участника.");

  const current = stages.find((stage) => stage.params.final_groups === true);
  if (current && keepIfSame) {
    const currentEntries = await loadStageEntries(env, current.id, entrants);
    const key = (entry: DrawnEntrant): string => `${entry.group_no ?? 1}:${entry.id}`;
    const was = currentEntries.map(key).sort().join("|");
    if (was === finalEntries.map(key).sort().join("|")) {
      return { matches: (await loadMatches(env, current.id)).length, qualifiers: finalEntries.length };
    }
  }

  // Второй этап заменяется, групповой остаётся: по его таблицам считаются
  // места тех, кому финалов не хватило.
  await env.DB.prepare("DELETE FROM event_stages WHERE event_id = ? AND ordinal > ?")
    .bind(event.id, groupStage.ordinal)
    .run();
  const plan = groupMatchPlan(finalEntries);
  await insertStage(
    env,
    event.id,
    groupStage.ordinal + 1,
    "groups",
    "Финальные группы",
    { advance: take, finals: tiers.length, final_groups: true },
    finalEntries.map((entry) => ({ id: entry.id, group_no: entry.group_no, seed: entry.seed })),
    plan,
  );
  await env.DB.prepare(
    "INSERT INTO draw_revisions (id, event_id, action, after) VALUES (?, ?, 'confirm', ?)",
  )
    .bind(
      uuid(),
      event.id,
      JSON.stringify({ advance: take, finals: tiers.length, qualifiers: finalEntries.length }),
    )
    .run();
  return { matches: plan.length, qualifiers: finalEntries.length };
}

/**
 * Двойная олимпийская система: верхняя и нижняя сетки, гранд-финал.
 * Все участники сеются сразу, групповой этап не используется.
 */
export async function drawDouble(
  env: Env,
  event: EventRow,
): Promise<{ matches: number; qualifiers: number }> {
  const entrants = (await listEntrants(env, event.id)).filter(
    (entrant) => entrant.status !== "withdrawn",
  );
  if (entrants.length < 2) throw new Error("Для сетки нужно хотя бы два участника.");
  const selected: DrawnEntrant[] = seededDraw(entrants);

  await clearStages(env, event.id);
  const plan = doubleEliminationPlan(selected, []);
  await insertStage(
    env,
    event.id,
    1,
    "bracket",
    "Двойная олимпийская система",
    { format: "double", size: plan.size, qualifiers: selected.length },
    selected.map((entry) => ({ id: entry.id, group_no: 1, seed: entry.seed })),
    plan.matches.map((match) => ({
      group_no: DOUBLE_SECTION_NO[match.section],
      round: match.round,
      slot: match.slot,
      place_from: null,
      place_to: null,
      a: match.a,
      b: match.b,
    })),
  );
  await env.DB.prepare(
    "INSERT INTO draw_revisions (id, event_id, action, after) VALUES (?, ?, 'confirm', ?)",
  )
    .bind(uuid(), event.id, JSON.stringify({ format: "double", qualifiers: selected.length }))
    .run();
  return { matches: plan.matches.length, qualifiers: selected.length };
}

export interface BoardMatch extends MatchRow {
  a_name: string;
  b_name: string;
  a_seed: number | null;
  b_seed: number | null;
  round_title: string;
  /** Номер встречи в порядке игры; у групп и старых сеток null. */
  number: number | null;
}

export interface BoardGroup {
  no: number;
  title: string;
  standings: Array<{
    entrant_id: string;
    name: string;
    seed: number;
    played: number;
    wins: number;
    losses: number;
    points: number;
    sets_for: number;
    sets_against: number;
    diff: number;
    place: number;
  }>;
  matches: BoardMatch[];
  /** Полная схема сетки: все круги, даже где пары ещё не известны. */
  rounds?: BracketSchemeRound[];
}

export interface BoardStage {
  id: string;
  ordinal: number;
  kind: "groups" | "bracket";
  title: string;
  params: Record<string, unknown>;
  groups: BoardGroup[];
  match_count: number;
  played_count: number;
}

export async function loadBoard(env: Env, event: EventRow): Promise<{ stages: BoardStage[] }> {
  const entrants = await listEntrants(env, event.id);
  const names = new Map(entrants.map((entrant) => [entrant.id, entrant.display_name]));
  const seeds = new Map(entrants.map((entrant) => [entrant.id, entrant.seed]));
  const stages = await loadStages(env, event.id);
  const result: BoardStage[] = [];
  for (const stage of stages) {
    const entries = await loadStageEntries(env, stage.id, entrants);
    const matches = await loadMatches(env, stage.id);
    // Двойная сетка хранится в одном этапе: верхняя, нижняя и гранд-финал
    // различаются номером группы встреч.
    const double = stage.kind === "bracket" && stage.params.format === "double";
    const doublePlan = double ? doubleEliminationPlan(entries, matches.map(toExistingBracket)) : null;
    const doubleLabels = new Map<string, string>();
    const doubleNumbers = new Map<string, number>();
    if (doublePlan) {
      for (const round of doublePlan.rounds) {
        doubleLabels.set(`${DOUBLE_SECTION_NO[round.section]}:${round.round}`, round.label);
      }
      // Номер встречи в порядке игры: по нему судья идёт по сетке.
      for (const match of doublePlan.matches) {
        doubleNumbers.set(
          `${DOUBLE_SECTION_NO[match.section]}:${match.round}:${match.slot}`,
          match.number,
        );
      }
    }
    const numbers = doublePlan
      ? [...new Set(doublePlan.rounds.map((round) => DOUBLE_SECTION_NO[round.section]))].sort(
          (a, b) => a - b,
        )
      : [...new Set(entries.map((entry) => entry.group_no ?? 1))].sort((a, b) => a - b);
    const groups: BoardGroup[] = [];
    // Стыковые группы подписаны диапазоном мест, поэтому и таблица считает
    // места турнира: первая группа — 1 и 2, вторая — 3 и 4.
    const crossStarts = new Map<number, number>();
    if (stage.params.cross === true) {
      const sizes = numbers.map(
        (number) => entries.filter((entry) => (entry.group_no ?? 1) === number).length,
      );
      crossPlaceRanges(sizes).forEach(([from], index) => crossStarts.set(numbers[index], from));
    }
    for (const no of numbers) {
      const groupMatches = matches.filter((match) => (match.group_no ?? 1) === no);
      const scheme = doublePlan
        ? {
            numbers: new Map<string, number>(),
            rounds: doublePlan.rounds
              .filter((round) => DOUBLE_SECTION_NO[round.section] === no)
              .map((round) => ({
                bracket_no: no,
                place_from: null,
                place_to: null,
                round: round.round,
                matches: round.matches,
                order: round.order,
                label: round.label,
              })),
          }
        : stage.kind === "bracket"
          ? bracketScheme(
              entries.filter((entry) => (entry.group_no ?? 1) === no),
              groupMatches.map(toExistingBracket),
              legacySeats(stage.params),
            )
          : null;
      // Порядок игры берём из номера встречи, а не из round: у олимпийской
      // системы в одном круге несколько блоков мест, и round их путает.
      const orderedMatches = scheme
        ? [...groupMatches].sort(
            (a, b) =>
              (scheme.numbers.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
                (scheme.numbers.get(b.id) ?? Number.MAX_SAFE_INTEGER) ||
              a.round - b.round ||
              a.slot - b.slot,
          )
        : groupMatches;
      const rows = stage.kind !== "groups"
        ? []
        : groupStandings(
            entries,
            matches.map((match) => ({
              group_no: match.group_no,
              a: match.entrant_a ?? "",
              b: match.entrant_b ?? "",
              sets_a: match.sets_a,
              sets_b: match.sets_b,
              walkover_side: match.walkover_side,
            })),
            no,
          );
      groups.push({
        no,
        title: double
          ? doubleSectionTitle(no)
          : stage.kind === "groups"
            ? stage.params.cross
              ? crossGroupTitleFrom(stage.params, no)
              : stage.params.final_groups
                ? finalGroupTitle(no)
                : groupTitle(no)
            : `Финал ${no}`,
        standings: rows.map((row) => ({
          entrant_id: row.athlete_id,
          name: row.full_name,
          seed: row.seed,
          played: row.played,
          wins: row.wins,
          losses: row.losses,
          points: row.points,
          sets_for: row.sets_for,
          sets_against: row.sets_against,
          diff: row.diff,
          // В стыковой группе место турнира: «за 3–4 места» — это 3 и 4.
          place: crossStarts.has(no) ? row.place + (crossStarts.get(no) ?? 1) - 1 : row.place,
        })),
        matches: orderedMatches.map((match) => ({
          ...match,
          a_name: match.entrant_a ? names.get(match.entrant_a) ?? "—" : "—",
          b_name: match.entrant_b ? names.get(match.entrant_b) ?? "—" : "—",
          a_seed: match.entrant_a ? seeds.get(match.entrant_a) ?? null : null,
          b_seed: match.entrant_b ? seeds.get(match.entrant_b) ?? null : null,
          number: double
            ? doubleNumbers.get(`${no}:${match.round}:${match.slot}`) ?? null
            : scheme?.numbers.get(match.id) ?? null,
          round_title:
            stage.kind === "bracket"
              ? double
                ? doubleLabels.get(`${no}:${match.round}`) ?? `${match.round}-й круг`
                : roundLabel(match)
              : `${match.round}-й круг`,
        })),
        rounds: scheme?.rounds,
      });
    }
    result.push({
      id: stage.id,
      ordinal: stage.ordinal,
      kind: stage.kind,
      title: stage.title,
      params: stage.params,
      groups,
      match_count: matches.filter((match) => match.entrant_b !== null).length,
      played_count: matches.filter((match) => match.entrant_b !== null && match.sets_a !== null)
        .length,
    });
  }
  return { stages: result };
}

// ---------------------------------------------------------------- счёт

async function loadMatchForScore(env: Env, matchId: string): Promise<Record<string, unknown>> {
  const row = await env.DB.prepare(
    `SELECT m.*, s.event_id, s.kind, e.best_of
       FROM event_stage_matches m
       JOIN event_stages s ON s.id = m.stage_id
       JOIN tournament_events e ON e.id = s.event_id
      WHERE m.id = ?`,
  )
    .bind(matchId)
    .first<Record<string, unknown>>();
  if (!row) throw new Error("Встреча не найдена.");
  if (!row.entrant_a || !row.entrant_b) throw new Error("Соперники ещё не определены.");
  return row;
}

/**
 * Финальные группы зависят от таблиц первого этапа: правка счёта там меняет
 * состав второго этапа. Возвращает настройки, если эта встреча группового
 * этапа действительно влияет на финальные группы.
 */
async function finalGroupsContext(
  env: Env,
  stageId: string,
): Promise<{ eventId: string; advance: number; finals: number; finalStageId: string } | null> {
  const stage = await env.DB.prepare("SELECT event_id, kind FROM event_stages WHERE id = ?")
    .bind(stageId)
    .first<{ event_id: string; kind: string }>();
  if (!stage || stage.kind !== "groups") return null;
  const stages = await loadStages(env, stage.event_id);
  const finalStage = stages.find(
    (item) => item.kind === "groups" && item.params.final_groups === true,
  );
  if (!finalStage) return null;
  const firstGroup = stages.find(
    (item) => item.kind === "groups" && item.ordinal < finalStage.ordinal,
  );
  if (!firstGroup || firstGroup.id !== stageId) return null;
  return {
    eventId: stage.event_id,
    advance: Math.max(1, Number(finalStage.params.advance ?? 2) || 2),
    finals: Math.max(1, Number(finalStage.params.finals ?? 2) || 2),
    finalStageId: finalStage.id,
  };
}

/**
 * Проверка перед правкой счёта первого этапа: сыгранные финалы пересобрать
 * нельзя — их счёт к новой таблице уже не подходит. Лучше отказать, чем
 * оставить неверные места.
 */
async function finalGroupsProblem(env: Env, stageId: string): Promise<string | null> {
  const context = await finalGroupsContext(env, stageId);
  if (!context) return null;
  const matches = await loadMatches(env, context.finalStageId);
  if (!matches.some((match) => match.sets_a !== null)) return null;
  return "В финальных группах уже введён счёт. Если поменять таблицу групп, места в финалах станут неверными. Сначала очистите счёт финальных групп.";
}

/** Пересобирает финальные группы после правки таблицы первого этапа. */
async function syncFinalGroups(env: Env, stageId: string): Promise<void> {
  const context = await finalGroupsContext(env, stageId);
  if (!context) return;
  const event = await loadEvent(env, context.eventId);
  if (!event) return;
  await drawFinalGroups(env, event, context.advance, context.finals, true);
  // Пересборка помечает разряд как «жеребьёвка»: если он уже шёл, возвращаем статус.
  if (event.status === "running" || event.status === "finished") {
    await env.DB.prepare("UPDATE tournament_events SET status = ? WHERE id = ?")
      .bind(event.status, event.id)
      .run();
  }
}

/** После счёта пересобирается та сетка, которая записана в этапе. */
async function rebuildScoredStage(env: Env, stageId: string): Promise<void> {
  const stage = await env.DB.prepare("SELECT kind, params FROM event_stages WHERE id = ?")
    .bind(stageId)
    .first<{ kind: string; params: string }>();
  if (stage?.kind !== "bracket") return;
  if (parseParams(stage.params).format === "double") await rebuildDoubleStage(env, stageId);
  else await rebuildBracketStage(env, stageId);
}

/** Запись счёта в базу: победитель, журнал правок и пересборка сетки. */
async function writeScore(
  env: Env,
  row: Record<string, unknown>,
  games: Array<{ a: number; b: number }>,
  setsA: number,
  setsB: number,
  user: { id: string; email: string },
  walkoverSide: "a" | "b" | null,
): Promise<void> {
  const matchId = String(row.id);
  const stageId = String(row.stage_id);
  // Сначала проверка: если финалы уже сыграны, счёт групп менять нельзя.
  const crossBlock = await crossProblem(env, stageId);
  if (crossBlock) throw new Error(crossBlock);
  const problem = await finalGroupsProblem(env, stageId);
  if (problem) throw new Error(problem);
  const winner = matchWinner(String(row.entrant_a), String(row.entrant_b), setsA, setsB);
  const before = JSON.stringify({
    games: parseGames(row.games),
    sets_a: row.sets_a,
    sets_b: row.sets_b,
    walkover_side: row.walkover_side ?? null,
  });
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE event_stage_matches
          SET games = ?, sets_a = ?, sets_b = ?, walkover = ?, walkover_side = ?,
              winner_id = ?, status = 'done',
              revision = revision + 1, updated_at = datetime('now')
        WHERE id = ?`,
    ).bind(
      JSON.stringify(games),
      setsA,
      setsB,
      walkoverSide ? 1 : 0,
      walkoverSide,
      winner,
      matchId,
    ),
    env.DB.prepare(
      `INSERT INTO match_revisions (id, match_id, actor_id, actor_email, before, after)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(
      uuid(),
      matchId,
      user.id,
      user.email,
      before,
      JSON.stringify({ games, sets_a: setsA, sets_b: setsB, walkover_side: walkoverSide }),
    ),
  ]);
  await rebuildScoredStage(env, stageId);
  await syncFinalGroups(env, stageId);
  await syncCrossMatches(env, stageId);
}

/** Счёт по партиям с очками: «11:7 11:9» → партии и победитель. */
export async function saveScore(
  env: Env,
  matchId: string,
  games: Array<{ a: number; b: number }>,
  user: { id: string; email: string },
): Promise<void> {
  const row = await loadMatchForScore(env, matchId);
  const problem = scoreProblem(games, Number(row.best_of ?? 5));
  if (problem) throw new Error(problem);
  const [setsA, setsB] = gameSets(games);
  await writeScore(env, row, games, setsA, setsB, user, null);
}

/**
 * Итог встречи по партиям: 3:0, 3:1, 3:2 при игре до 5. Судья выбирает только
 * итог, очки в партиях не вводит.
 *
 * Очки, уже записанные в базу, остаются, если их сумма совпадает с выбранным
 * итогом: смена счёта не должна их стирать.
 *
 * walkoverSide — сторона, которая не явилась: ей 0 очков, сопернику 2.
 */
export async function saveSets(
  env: Env,
  matchId: string,
  setsA: number,
  setsB: number,
  user: { id: string; email: string },
  walkoverSide: "a" | "b" | null,
): Promise<void> {
  const row = await loadMatchForScore(env, matchId);
  const bestOf = Number(row.best_of ?? 5);
  const need = setsToWin(bestOf);
  const winA = setsA === need && setsB >= 0 && setsB < need;
  const winB = setsB === need && setsA >= 0 && setsA < need;
  if (!Number.isInteger(setsA) || !Number.isInteger(setsB) || !(winA || winB)) {
    const variants = Array.from({ length: need }, (_, lost) => `${need}:${lost}`).join(", ");
    throw new Error(`Встреча идёт до ${bestOf} партий: счёт — ${variants} или наоборот.`);
  }
  const previous = parseGames(row.games);
  const [wasA, wasB] = gameSets(previous);
  const games = wasA === setsA && wasB === setsB ? previous : [];
  await writeScore(env, row, games, setsA, setsB, user, walkoverSide);
}

export async function resetScore(env: Env, matchId: string): Promise<void> {
  const row = await env.DB.prepare("SELECT stage_id, round FROM event_stage_matches WHERE id = ?")
    .bind(matchId)
    .first<{ stage_id: string; round: number }>();
  if (row) {
    const crossBlock = await crossProblem(env, row.stage_id);
    if (crossBlock) throw new Error(crossBlock);
    const problem = await finalGroupsProblem(env, row.stage_id);
    if (problem) throw new Error(problem);
  }
  await env.DB.prepare(
    `UPDATE event_stage_matches
        SET games = '[]', sets_a = NULL, sets_b = NULL, winner_id = NULL,
            walkover = 0, walkover_side = NULL,
            status = 'planned', revision = revision + 1, updated_at = datetime('now')
      WHERE id = ?`,
  )
    .bind(matchId)
    .run();
  if (row) {
    await rebuildScoredStage(env, row.stage_id);
    await syncFinalGroups(env, row.stage_id);
    await syncCrossMatches(env, row.stage_id);
  }
}

/**
 * Пересобирает встречи сетки: planBracket достраивает следующие пары по
 * текущим результатам и возвращает устаревшие встречи в remove. Счёт
 * сохраняется только у встреч с теми же соперниками.
 */
async function rebuildBracketStage(env: Env, stageId: string): Promise<void> {
  const stage = await env.DB.prepare("SELECT * FROM event_stages WHERE id = ?")
    .bind(stageId)
    .first<Record<string, unknown>>();
  if (!stage) return;
  const eventId = String(stage.event_id);
  const entrants = await listEntrants(env, eventId);
  const entries = await loadStageEntries(env, stageId, entrants);
  const existing = await loadMatches(env, stageId);
  const forPlan = existing.map(toExistingBracket);
  const byKey = new Map(
    existing.map((match) => [
      `${match.group_no ?? 1}:${match.place_from ?? 1}:${match.round}:${match.slot}`,
      match,
    ]),
  );
  const planned = bracketMatchPlan(entries, forPlan, legacySeats(parseParams(stage.params)));
  const keep = new Set<string>();
  const statements: D1PreparedStatement[] = [];
  for (const match of planned) {
    const key = `${match.group_no ?? 1}:${match.place_from ?? 1}:${match.round}:${match.slot}`;
    const stored = byKey.get(key);
    const samePlayers = stored && stored.entrant_a === match.a && stored.entrant_b === match.b;
    const id = stored?.id ?? `${stageId}:b${match.group_no}-p${match.place_from}-r${match.round}-m${match.slot}`;
    keep.add(id);
    statements.push(
      env.DB.prepare(
        `INSERT INTO event_stage_matches (id, stage_id, group_no, round, slot, place_from, place_to,
           entrant_a, entrant_b, sets_a, sets_b, games, winner_id, status,
           walkover, walkover_side)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           entrant_a = excluded.entrant_a,
           entrant_b = excluded.entrant_b,
           sets_a = CASE WHEN event_stage_matches.entrant_a = excluded.entrant_a
                          AND event_stage_matches.entrant_b = excluded.entrant_b
                         THEN event_stage_matches.sets_a ELSE excluded.sets_a END,
           sets_b = CASE WHEN event_stage_matches.entrant_a = excluded.entrant_a
                          AND event_stage_matches.entrant_b = excluded.entrant_b
                         THEN event_stage_matches.sets_b ELSE excluded.sets_b END,
           games = CASE WHEN event_stage_matches.entrant_a = excluded.entrant_a
                         AND event_stage_matches.entrant_b = excluded.entrant_b
                        THEN event_stage_matches.games ELSE excluded.games END,
           walkover = excluded.walkover,
           walkover_side = excluded.walkover_side,
           winner_id = CASE WHEN event_stage_matches.entrant_a = excluded.entrant_a
                             AND event_stage_matches.entrant_b = excluded.entrant_b
                            THEN event_stage_matches.winner_id ELSE excluded.winner_id END,
           status = CASE WHEN event_stage_matches.entrant_a = excluded.entrant_a
                          AND event_stage_matches.entrant_b = excluded.entrant_b
                         THEN event_stage_matches.status ELSE 'planned' END`,
      ).bind(
        id,
        stageId,
        match.group_no,
        match.round,
        match.slot,
        match.place_from,
        match.place_to,
        match.a,
        match.b,
        samePlayers ? stored?.sets_a ?? null : null,
        samePlayers ? stored?.sets_b ?? null : null,
        samePlayers ? JSON.stringify(stored?.games ?? []) : "[]",
        samePlayers ? stored?.winner_id ?? null : null,
        samePlayers ? stored?.status ?? "planned" : "planned",
        samePlayers && stored?.walkover_side ? 1 : 0,
        samePlayers ? stored?.walkover_side ?? null : null,
      ),
    );
  }
  for (const match of existing) {
    if (!keep.has(match.id)) {
      statements.push(env.DB.prepare("DELETE FROM event_stage_matches WHERE id = ?").bind(match.id));
    }
  }
  await run(env, statements);
}

/**
 * Пересобирает двойную сетку после каждого счёта: встречи с теми же
 * соперниками сохраняют счёт, новые появляются, лишние удаляются.
 */
async function rebuildDoubleStage(env: Env, stageId: string): Promise<void> {
  const stage = await env.DB.prepare("SELECT * FROM event_stages WHERE id = ?")
    .bind(stageId)
    .first<Record<string, unknown>>();
  if (!stage) return;
  const entrants = await listEntrants(env, String(stage.event_id));
  const entries = await loadStageEntries(env, stageId, entrants);
  const existing = await loadMatches(env, stageId);
  const plan = doubleEliminationPlan(entries, existing.map(toExistingBracket));
  const byKey = new Map(
    existing.map((match) => [`${match.group_no ?? 1}:${match.round}:${match.slot}`, match]),
  );
  const keep = new Set<string>();
  const statements: D1PreparedStatement[] = [];
  for (const match of plan.matches) {
    const no = DOUBLE_SECTION_NO[match.section];
    const stored = byKey.get(`${no}:${match.round}:${match.slot}`);
    const same = stored && stored.entrant_a === match.a && stored.entrant_b === match.b;
    if (stored) {
      keep.add(stored.id);
      statements.push(
        env.DB.prepare(
          `UPDATE event_stage_matches
              SET entrant_a = ?, entrant_b = ?, sets_a = ?, sets_b = ?, games = ?,
                  winner_id = ?, status = ?, walkover = ?, walkover_side = ?,
                  updated_at = datetime('now')
            WHERE id = ?`,
        ).bind(
          match.a,
          match.b,
          same ? stored.sets_a : null,
          same ? stored.sets_b : null,
          same ? JSON.stringify(stored.games) : "[]",
          same ? stored.winner_id : null,
          same ? stored.status : "planned",
          same && stored.walkover_side ? 1 : 0,
          same ? stored.walkover_side : null,
          stored.id,
        ),
      );
      continue;
    }
    const id = `${stageId}:${match.section.charAt(0)}${match.round}-${match.slot}`;
    keep.add(id);
    statements.push(
      env.DB.prepare(
        `INSERT INTO event_stage_matches (id, stage_id, group_no, round, slot, entrant_a, entrant_b)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(id, stageId, no, match.round, match.slot, match.a, match.b),
    );
  }
  for (const match of existing) {
    if (!keep.has(match.id)) {
      statements.push(env.DB.prepare("DELETE FROM event_stage_matches WHERE id = ?").bind(match.id));
    }
  }
  await run(env, statements);
}

// ---------------------------------------------------------------- расписание

export async function autoSchedule(
  env: Env,
  eventId: string,
  options: { start: string; tables: number; minutes: number; restMinutes: number },
): Promise<{ scheduled: number; unscheduled: string[]; warnings: string[] }> {
  const { results } = await env.DB.prepare(
    `SELECT m.id, m.group_no, m.round, m.entrant_a, m.entrant_b,
            s.id AS stage_id, s.kind, s.params, e.id AS event_id,
            t.held_on, t.time_end
       FROM event_stage_matches m
       JOIN event_stages s ON s.id = m.stage_id
       JOIN tournament_events e ON e.id = s.event_id
       JOIN tournaments t ON t.id = e.tournament_id
      WHERE e.id = ? AND m.sets_a IS NULL AND m.manual_schedule = 0
        AND m.entrant_b IS NOT NULL
      ORDER BY e.ordinal, s.ordinal, m.group_no, m.round, m.slot`,
  )
    .bind(eventId)
    .all<{
      id: string;
      group_no: number | null;
      round: number;
      entrant_a: string;
      entrant_b: string;
      stage_id: string;
      kind: string;
      params: string;
      event_id: string;
      held_on: string;
      time_end: string;
    }>();
  const rows = results ?? [];
  if (rows.length === 0) return { scheduled: 0, unscheduled: [], warnings: [] };

  // Столы, занятые в этот день другими разрядами: раскладка их обойдёт.
  // Свои встречи тоже считаем, если они уже стоят вручную или сыграны.
  const { results: busyRows } = await env.DB.prepare(
    `SELECT m.scheduled_at, m.table_no, e.schedule_minutes
       FROM event_stage_matches m
       JOIN event_stages s ON s.id = m.stage_id
       JOIN tournament_events e ON e.id = s.event_id
      WHERE e.tournament_id = (SELECT tournament_id FROM tournament_events WHERE id = ?)
        AND m.scheduled_at IS NOT NULL AND m.table_no IS NOT NULL
        AND (s.event_id <> ? OR m.sets_a IS NOT NULL OR m.manual_schedule = 1)`,
  )
    .bind(eventId, eventId)
    .all<{ scheduled_at: string; table_no: number; schedule_minutes: number }>();
  const busy: ScheduleBusySlot[] = (busyRows ?? []).map((row) => ({
    scheduled_at: String(row.scheduled_at),
    minutes: Number(row.schedule_minutes ?? 15),
    table_no: Number(row.table_no),
  }));

  // День и конец дня берём из строки турнира, остальные настройки — у разряда.
  const matches: ScheduleMatchInput[] = rows.map((row) => {
    const params = parseParams(row.params);
    return {
      id: row.id,
      event: row.event_id,
      stage: row.stage_id,
      kind: row.kind === "bracket" ? "bracket" : "groups",
      format: params.format ? String(params.format) : null,
      size: params.size ? Number(params.size) : null,
      group_no: row.group_no,
      round: row.round,
      a: row.entrant_a,
      b: row.entrant_b,
    };
  });
  const plan = planSchedule(matches, {
    date: String(rows[0].held_on ?? ""),
    start: options.start,
    timeEnd: String(rows[0].time_end ?? "18:00"),
    tables: options.tables,
    minutes: options.minutes,
    restMinutes: options.restMinutes,
    busy,
  });

  const statements = plan.placements.map((slot) =>
    env.DB.prepare(
      "UPDATE event_stage_matches SET scheduled_at = ?, table_no = ? WHERE id = ?",
    ).bind(slot.scheduled_at, slot.table_no, slot.id),
  );
  for (const id of plan.unscheduled) {
    statements.push(
      env.DB.prepare(
        "UPDATE event_stage_matches SET scheduled_at = NULL, table_no = NULL WHERE id = ?",
      ).bind(id),
    );
  }
  await run(env, statements);
  return {
    scheduled: plan.placements.length,
    unscheduled: plan.unscheduled,
    warnings: plan.warnings,
  };
}

export async function patchMatch(
  env: Env,
  matchId: string,
  fields: { table_no?: number | null; scheduled_at?: string | null; called?: boolean },
): Promise<void> {
  const sets: string[] = [];
  const values: unknown[] = [];
  if (fields.table_no !== undefined) {
    sets.push("table_no = ?", "manual_schedule = 1");
    values.push(fields.table_no);
  }
  if (fields.scheduled_at !== undefined) {
    sets.push("scheduled_at = ?", "manual_schedule = 1");
    values.push(fields.scheduled_at);
  }
  if (fields.called !== undefined) {
    sets.push("called_at = ?");
    values.push(fields.called ? new Date().toISOString() : null);
  }
  if (sets.length === 0) return;
  values.push(matchId);
  await env.DB.prepare(
    `UPDATE event_stage_matches SET ${sets.join(", ")}, updated_at = datetime('now') WHERE id = ?`,
  )
    .bind(...values)
    .run();
}

// ---------------------------------------------------------------- итоги

export interface PlaceRow {
  entrant_id: string;
  place: number;
  note: string;
  wins?: number;
  losses?: number;
}

/**
 * «Группы + стыковые матчи»: второй этап — группы по равным местам первого.
 * Первые места групп играют между собой за первое, вторые — за следующие.
 * Строится только по готовым таблицам: иначе пары выйдут случайными.
 */
export async function drawCrossMatches(
  env: Env,
  event: EventRow,
  keepIfSame = false,
): Promise<{ matches: number; qualifiers: number }> {
  const entrants = (await listEntrants(env, event.id)).filter(
    (entrant) => entrant.status !== "withdrawn",
  );
  const stages = await loadStages(env, event.id);
  const groupStage = stages.find((stage) => stage.kind === "groups" && stage.params.cross !== true);
  if (!groupStage) throw new Error("Сначала проведите жеребьёвку по группам.");
  const entries = await loadStageEntries(env, groupStage.id, entrants);
  const matches = await loadMatches(env, groupStage.id);
  if (matches.some((match) => match.entrant_a && match.entrant_b && match.sets_a === null)) {
    throw new Error(
      "Сначала доиграйте групповой этап: стыковые матчи строятся по таблицам групп.",
    );
  }
  const numbers = [...new Set(entries.map((entry) => entry.group_no ?? 1))].sort((a, b) => a - b);
  const tableInput = tableMatches(matches);
  const tables = numbers.map((no) => ({
    groupNo: no,
    rows: groupStandings(entries, tableInput, no),
  }));
  const tiers = crossTiers(tables);
  const titles = crossPlaceRanges(tiers.map((tier) => tier.length)).map(([from, to]) =>
    crossGroupTitle(from, to),
  );
  const crossEntries: DrawnEntrant[] = [];
  tiers.forEach((tier, index) => {
    tier.forEach((item, position) => {
      const entry = entries.find((candidate) => candidate.id === item.row.athlete_id);
      if (!entry) return;
      crossEntries.push({ ...entry, group_no: index + 1, seed: position + 1 });
    });
  });
  if (crossEntries.length < 2) throw new Error("Для стыковых матчей нужно хотя бы два участника.");
  const current = stages.find((stage) => stage.params.cross === true);
  if (current && keepIfSame) {
    const currentEntries = await loadStageEntries(env, current.id, entrants);
    const key = (entry: DrawnEntrant): string => `${entry.group_no ?? 1}:${entry.id}`;
    if (currentEntries.map(key).sort().join("|") === crossEntries.map(key).sort().join("|")) {
      return {
        matches: (await loadMatches(env, current.id)).length,
        qualifiers: crossEntries.length,
      };
    }
  }
  // Второй этап заменяется: групповой остаётся, по его таблицам считаются места.
  await env.DB.prepare("DELETE FROM event_stages WHERE event_id = ? AND ordinal > ?")
    .bind(event.id, groupStage.ordinal)
    .run();
  const plan = groupMatchPlan(crossEntries);
  await insertStage(
    env,
    event.id,
    groupStage.ordinal + 1,
    "groups",
    "Стыковые матчи",
    { cross: true, group_titles: titles },
    crossEntries.map((entry) => ({ id: entry.id, group_no: entry.group_no, seed: entry.seed })),
    plan,
  );
  await env.DB.prepare(
    "INSERT INTO draw_revisions (id, event_id, action, after) VALUES (?, ?, 'confirm', ?)",
  )
    .bind(uuid(), event.id, JSON.stringify({ cross: true, qualifiers: crossEntries.length }))
    .run();
  return { matches: plan.length, qualifiers: crossEntries.length };
}

async function crossContext(
  env: Env,
  stageId: string,
): Promise<{ eventId: string; crossStageId: string } | null> {
  const stage = await env.DB.prepare("SELECT event_id, kind FROM event_stages WHERE id = ?")
    .bind(stageId)
    .first<{ event_id: string; kind: string }>();
  if (!stage || stage.kind !== "groups") return null;
  const stages = await loadStages(env, stage.event_id);
  const crossStage = stages.find((item) => item.params.cross === true);
  if (!crossStage) return null;
  const firstGroup = stages.find(
    (item) => item.kind === "groups" && item.ordinal < crossStage.ordinal,
  );
  if (!firstGroup || firstGroup.id !== stageId) return null;
  return { eventId: stage.event_id, crossStageId: crossStage.id };
}

/**
 * Правка таблицы групп меняет стыковые пары, а с ними и сыгранные стыковые
 * встречи. Если счёт там уже есть, лучше отказать, чем испортить места.
 */
async function crossProblem(env: Env, stageId: string): Promise<string | null> {
  const context = await crossContext(env, stageId);
  if (!context) return null;
  const matches = await loadMatches(env, context.crossStageId);
  if (!matches.some((match) => match.sets_a !== null)) return null;
  return "В стыковых матчах уже введён счёт. Если поменять таблицу групп, пары станут другими. Сначала очистите счёт стыковых матчей.";
}

/**
 * Собирает и пересобирает стыковые пары по таблицам групп.
 *
 * Счёт последней встречи группы сам поднимает второй этап, если систему выбрали
 * как «Группы + стыковые» (пометка cross_pending): судье не нужно возвращаться
 * к жеребьёвке, каждый сразу уходит в свою стыковую встречу.
 */
async function syncCrossMatches(env: Env, stageId: string): Promise<void> {
  const stage = await env.DB.prepare("SELECT event_id, kind, params FROM event_stages WHERE id = ?")
    .bind(stageId)
    .first<{ event_id: string; kind: string; params: string }>();
  if (!stage || stage.kind !== "groups") return;
  const params = parseParams(stage.params);
  // Счёт самих стыковых встреч порядок пар не меняет.
  if (params.cross === true) return;
  const stages = await loadStages(env, stage.event_id);
  const groupStage = stages.find((item) => item.kind === "groups" && item.params.cross !== true);
  if (!groupStage || groupStage.id !== stageId) return;
  const crossStage = stages.find((item) => item.params.cross === true);
  const groupMatches = await loadMatches(env, groupStage.id);
  const complete = !groupMatches.some(
    (match) => match.entrant_a && match.entrant_b && match.sets_a === null,
  );
  if (!complete) {
    // Таблица групп снова неполная: стыковые пары уже не верны.
    if (crossStage) {
      await env.DB.prepare("DELETE FROM event_stages WHERE event_id = ? AND ordinal > ?")
        .bind(stage.event_id, groupStage.ordinal)
        .run();
    }
    return;
  }
  // Второй этап строится, только если его выбрали системой или построили вручную.
  if (!crossStage && params.cross_pending !== true) return;
  const event = await loadEvent(env, stage.event_id);
  if (!event) return;
  // Причина, по которой пары не собрались: её покажет вкладка «Результаты».
  const rememberError = async (message: string | null): Promise<void> => {
    const current = typeof params.cross_error === "string" ? params.cross_error : null;
    if (current === message) return;
    const next = { ...params };
    if (message) next.cross_error = message;
    else delete next.cross_error;
    try {
      await env.DB.prepare("UPDATE event_stages SET params = ? WHERE id = ?")
        .bind(JSON.stringify(next), stageId)
        .run();
    } catch {
      // Счёт уже записан: без пометки о причине он всё равно верный.
    }
  };
  try {
    await drawCrossMatches(env, event, true);
  } catch (error) {
    // Счёт группы уже сохранён: из-за несостоявшихся стыковых его не откатываем.
    // Причина показывается отдельным предложением — запасной текст тоже с точкой.
    await rememberError(error instanceof Error ? error.message : "Не удалось составить пары.");
    return;
  }
  await rememberError(null);
  // Пересборка помечает разряд как «жеребьёвка»: статус возвращаем прежний.
  if (event.status === "running" || event.status === "finished") {
    await env.DB.prepare("UPDATE tournament_events SET status = ? WHERE id = ?")
      .bind(event.status, event.id)
      .run();
  }
}

/**
 * Места разряда, в котором есть только групповой этап. Плей-офф не играли,
 * поэтому общего порядка между группами нет: в каждой группе свой первый,
 * второй и так далее, а номер группы уходит в подпись места. Из этого списка
 * видно, что победителей несколько — по одному на группу.
 */
export function groupStagePlaces(
  tables: Array<{ no: number; rows: Array<{ athlete_id: string; place: number }> }>,
): Array<{ athlete_id: string; place: number; note: string }> {
  const places: Array<{ athlete_id: string; place: number; note: string }> = [];
  for (const table of tables) {
    const note = `Группа ${String.fromCharCode(64 + table.no)}`;
    for (const row of table.rows) {
      places.push({ athlete_id: row.athlete_id, place: row.place, note });
    }
  }
  return places;
}

/**
 * Победители разряда: все первые места. У разряда только с группами первых
 * столько, сколько групп, и в список победителей турнира попадает каждый.
 */
export function winnerPlaces<T extends { place: number }>(places: T[]): T[] {
  return places.filter((place) => place.place === 1);
}

export async function finishEvent(
  env: Env,
  event: EventRow,
  user: { id: string; email: string },
): Promise<{ places: PlaceRow[]; complete: boolean }> {
  // Повторный запуск начислил бы рейтинг второй раз: дельты считаются от
  // rating_at_draw и прибавляются к текущему рейтингу. Смотрим не только статус
  // (пересбор жеребьёвки возвращает «draw»), но и записи итогов.
  const finished = await env.DB.prepare(
    `SELECT 1
       FROM tournament_events e
      WHERE e.id = ?
        AND (e.status = 'finished'
             OR EXISTS (SELECT 1 FROM event_places WHERE event_id = e.id)
             OR EXISTS (SELECT 1 FROM rating_changes WHERE event_id = e.id))
      LIMIT 1`,
  )
    .bind(event.id)
    .first();
  if (finished) throw new Error("Итоги уже подведены.");
  const entrants = await listEntrants(env, event.id);
  const stages = await loadStages(env, event.id);
  if (stages.length === 0) throw new Error("Сначала проведите жеребьёвку.");
  for (const stage of stages) {
    const matches = await loadMatches(env, stage.id);
    if (matches.some((match) => match.entrant_a && match.entrant_b && match.sets_a === null)) {
      throw new Error("Есть непроведённые встречи: введите счёт по всем встречам.");
    }
  }
  const bracketStage = stages.find((stage) => stage.kind === "bracket");
  const doubleStage = bracketStage?.params.format === "double" ? bracketStage : null;
  const lastStage = stages[stages.length - 1];
  // «Группы + финальные группы»: сетки нет, этапов два, последний — группы.
  // «Группы + стыковые матчи»: этапов два, последний — стыковые группы.
  const crossStage =
    !bracketStage && stages.length > 1 && lastStage.kind === "groups" && lastStage.params.cross === true
      ? lastStage
      : null;
  const finalStage =
    !crossStage &&
    !bracketStage &&
    stages.length > 1 &&
    stages[0].kind === "groups" &&
    lastStage.kind === "groups"
      ? lastStage
      : null;
  const places = new Map<string, number>();
  const notes = new Map<string, string>();

  if (doubleStage) {
    // Двойная сетка сама знает места: чемпион, финалист и порядок выбывания.
    const entries = await loadStageEntries(env, doubleStage.id, entrants);
    const matches = await loadMatches(env, doubleStage.id);
    const plan = doubleEliminationPlan(entries, matches.map(toExistingBracket));
    for (const [id, place] of plan.places) {
      places.set(id, place);
      notes.set(id, "Двойная сетка");
    }
  } else if (bracketStage) {
    const entries = await loadStageEntries(env, bracketStage.id, entrants);
    const matches = await loadMatches(env, bracketStage.id);
    const planned = matches.map(toExistingBracket);
    for (const [id, place] of bracketPlaces(entries, planned, legacySeats(bracketStage.params))) {
      places.set(id, place);
      notes.set(id, "Сетка");
    }
    const groupStage = stages.find((stage) => stage.kind === "groups");
    if (groupStage) {
      const groupEntries = await loadStageEntries(env, groupStage.id, entrants);
      const groupMatches = await loadMatches(env, groupStage.id);
      const numbers = [...new Set(groupEntries.map((entry) => entry.group_no ?? 1))].sort(
        (a, b) => a - b,
      );
      let next = Math.max(0, ...places.values()) + 1;
      for (const no of numbers) {
        const table = groupStandings(
          groupEntries,
          groupMatches.map((match) => ({
            group_no: match.group_no,
            a: match.entrant_a ?? "",
            b: match.entrant_b ?? "",
            sets_a: match.sets_a,
            sets_b: match.sets_b,
            walkover_side: match.walkover_side,
          })),
          no,
        );
        for (const row of table) {
          if (places.has(row.athlete_id)) continue;
          places.set(row.athlete_id, next);
          notes.set(row.athlete_id, `Группа ${String.fromCharCode(64 + no)}`);
          next += 1;
        }
      }
    }
  } else if (crossStage) {
    // Стыковые группы идут по порядку мест: группа за 1–2 места даёт первые
    // два места, следующая — 3–4 и так далее.
    const titles = Array.isArray(crossStage.params.group_titles)
      ? crossStage.params.group_titles.map(String)
      : [];
    const crossEntries = await loadStageEntries(env, crossStage.id, entrants);
    const crossMatches = await loadMatches(env, crossStage.id);
    const crossNumbers = [...new Set(crossEntries.map((entry) => entry.group_no ?? 1))].sort(
      (a, b) => a - b,
    );
    const crossTableInput = tableMatches(crossMatches);
    let next = 1;
    for (const no of crossNumbers) {
      for (const row of groupStandings(crossEntries, crossTableInput, no)) {
        places.set(row.athlete_id, next);
        notes.set(row.athlete_id, titles[no - 1] ?? `Стыковые ${no}`);
        next += 1;
      }
    }
  } else if (finalStage) {
    // Сначала места в финалах: финал А выше финала Б, внутри финала — по
    // таблице. Кто в финалы не попал (финалов меньше, чем мест в группах),
    // получает место по таблице своей группы первого этапа.
    const finalEntries = await loadStageEntries(env, finalStage.id, entrants);
    const finalMatches = await loadMatches(env, finalStage.id);
    const finalNumbers = [...new Set(finalEntries.map((entry) => entry.group_no ?? 1))].sort(
      (a, b) => a - b,
    );
    const finalTableInput = tableMatches(finalMatches);
    let next = 1;
    for (const no of finalNumbers) {
      const table = groupStandings(finalEntries, finalTableInput, no);
      for (const row of table) {
        places.set(row.athlete_id, next);
        notes.set(row.athlete_id, `Финал ${String.fromCharCode(64 + no)}`);
        next += 1;
      }
    }
    // Места ниже финалов — по таблицам первого этапа: сначала все третьи
    // места групп, за ними четвёртые и так далее.
    const groupStage = stages[0];
    const groupEntries = await loadStageEntries(env, groupStage.id, entrants);
    const groupMatches = await loadMatches(env, groupStage.id);
    const numbers = [...new Set(groupEntries.map((entry) => entry.group_no ?? 1))].sort(
      (a, b) => a - b,
    );
    const groupTableInput = tableMatches(groupMatches);
    const rest: Array<{ no: number; row: ReturnType<typeof groupStandings>[number] }> = [];
    for (const no of numbers) {
      const table = groupStandings(groupEntries, groupTableInput, no);
      for (const row of table) {
        if (!places.has(row.athlete_id)) rest.push({ no, row });
      }
    }
    rest.sort(
      (a, b) =>
        a.row.place - b.row.place ||
        b.row.points - a.row.points ||
        b.row.diff - a.row.diff ||
        a.row.seed - b.row.seed,
    );
    for (const { no, row } of rest) {
      places.set(row.athlete_id, next);
      notes.set(row.athlete_id, `Группа ${String.fromCharCode(64 + no)}`);
      next += 1;
    }
  } else {
    // Один групповой этап без плей-офф: общего порядка между группами нет,
    // поэтому место берётся из таблицы своей группы.
    const stage = stages[0];
    const entries = await loadStageEntries(env, stage.id, entrants);
    const matches = await loadMatches(env, stage.id);
    const numbers = [...new Set(entries.map((entry) => entry.group_no ?? 1))].sort((a, b) => a - b);
    const tables = numbers.map((no) => ({
      no,
      rows: groupStandings(
        entries,
        matches.map((match) => ({
          group_no: match.group_no,
          a: match.entrant_a ?? "",
          b: match.entrant_b ?? "",
          sets_a: match.sets_a,
          sets_b: match.sets_b,
          walkover_side: match.walkover_side,
        })),
        no,
      ),
    }));
    for (const row of groupStagePlaces(tables)) {
      places.set(row.athlete_id, row.place);
      notes.set(row.athlete_id, row.note);
    }
  }

  const complete = entrants.every((entrant) => places.has(entrant.id));
  if (!complete) throw new Error("Не все места определены: остались непроведённые встречи.");

  const statements: D1PreparedStatement[] = [
    env.DB.prepare("DELETE FROM event_places WHERE event_id = ?").bind(event.id),
  ];
  for (const entrant of entrants) {
    const place = places.get(entrant.id) ?? 0;
    let wins = 0;
    let losses = 0;
    for (const stage of stages) {
      const matches = await loadMatches(env, stage.id);
      for (const match of matches) {
        if (match.sets_a === null || match.sets_b === null) continue;
        if (match.entrant_a === entrant.id) {
          if (match.winner_id === entrant.id) wins += 1;
          else losses += 1;
        } else if (match.entrant_b === entrant.id) {
          if (match.winner_id === entrant.id) wins += 1;
          else losses += 1;
        }
      }
    }
    statements.push(
      env.DB.prepare(
        `INSERT INTO event_places (event_id, entrant_id, place, place_note, wins, losses)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(event.id, entrant.id, place, notes.get(entrant.id) ?? "", wins, losses),
    );
  }

  // Клубный рейтинг: только одиночные разряды. За каждую встречу победитель
  // получает по формуле школы, проигравший теряет вдвое меньше.
  if (event.discipline === "singles") {
    // Коэффициент соревнования задаётся в его карточке, по умолчанию — 0,5.
    const coefficientRow = await env.DB.prepare("SELECT coefficient, held_on FROM tournaments WHERE id = ?")
      .bind(event.tournament_id)
      .first<{ coefficient: number; held_on: string }>();
    const coefficient = Number(coefficientRow?.coefficient ?? 0.5) || 0.5;
    // Итог разряда по каждому участнику: карточка спортсмена показывает
    // рейтинг после турнира из rating_history, поэтому туда пишем одну
    // строку на человека, а не строку на встречу.
    const totals = new Map<string, { athlete_id: string; before: number; delta: number }>();
    const addTotal = (entrant: EntrantRow, delta: number): void => {
      if (!entrant.athlete_id) return;
      const current = totals.get(entrant.athlete_id);
      if (current) current.delta += delta;
      else totals.set(entrant.athlete_id, { athlete_id: entrant.athlete_id, before: entrant.rating_at_draw, delta });
    };
    for (const stage of stages) {
      const matches = await loadMatches(env, stage.id);
      for (const match of matches) {
        if (!match.entrant_a || !match.entrant_b || match.sets_a === null) continue;
        const a = entrants.find((entrant) => entrant.id === match.entrant_a);
        const b = entrants.find((entrant) => entrant.id === match.entrant_b);
        if (!a?.athlete_id || !b?.athlete_id) continue;
        const winner = match.winner_id === a.id ? a : match.winner_id === b.id ? b : null;
        if (!winner) continue;
        const loser = winner.id === a.id ? b : a;
        const delta = winnerDelta(winner.rating_at_draw, loser.rating_at_draw, coefficient);
        const loss = loserDelta(winner.rating_at_draw, loser.rating_at_draw, coefficient);
        addTotal(winner, delta);
        addTotal(loser, loss);
        statements.push(
          env.DB.prepare(
            `UPDATE athletes SET rating = MAX(0, rating + ?), updated_at = datetime('now')
              WHERE id = ?`,
          ).bind(delta, winner.athlete_id),
          env.DB.prepare(
            `UPDATE athletes SET rating = MAX(0, rating + ?), updated_at = datetime('now')
              WHERE id = ?`,
          ).bind(loss, loser.athlete_id),
          env.DB.prepare(
            `INSERT INTO rating_changes (id, athlete_id, kind, before, after, delta, source, event_id, reason, actor_id, effective_on)
             VALUES (?, ?, 'club', ?, ?, ?, 'tournament', ?, ?, ?, date('now'))`,
          ).bind(
            uuid(),
            winner.athlete_id,
            winner.rating_at_draw,
            Math.max(0, winner.rating_at_draw + delta),
            delta,
            event.id,
            `Победа над ${loser.display_name}`,
            user.id,
          ),
        );
      }
    }
    // Рейтинг после разряда — для графика в карточке спортсмена. Строка
    // появляется только у тех, кто провёл хотя бы одну встречу.
    for (const total of totals.values()) {
      statements.push(
        env.DB.prepare(
          `INSERT INTO rating_history (id, athlete_id, tournament_id, held_on, rating_before, rating_after, delta)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          uuid(),
          total.athlete_id,
          event.tournament_id,
          coefficientRow?.held_on ?? "",
          total.before,
          Math.max(0, total.before + total.delta),
          total.delta,
        ),
      );
    }
  }

  statements.push(
    env.DB.prepare(
      "UPDATE tournament_events SET status = 'finished', updated_at = datetime('now') WHERE id = ?",
    ).bind(event.id),
  );
  const pending = await env.DB.prepare(
    "SELECT COUNT(*) AS count FROM tournament_events WHERE tournament_id = ? AND status != 'finished'",
  )
    .bind(event.tournament_id)
    .first<{ count: number }>();
  if (Number(pending?.count ?? 0) === 0) {
    statements.push(
      env.DB.prepare("UPDATE tournaments SET is_finished = 1, event_status = 'finished' WHERE id = ?").bind(
        event.tournament_id,
      ),
    );
  }
  await run(env, statements);
  await env.DB.prepare(
    "INSERT INTO audit_log (id, actor_id, actor_email, action, entity, entity_id, details) VALUES (?, ?, ?, 'finish', 'event', ?, ?)",
  )
    .bind(uuid(), user.id, user.email, event.id, `мест: ${entrants.length}`)
    .run();
  return {
    places: entrants
      .map((entrant) => ({
        entrant_id: entrant.id,
        place: places.get(entrant.id) ?? 0,
        note: notes.get(entrant.id) ?? "",
      }))
      .sort((a, b) => a.place - b.place),
    complete,
  };
}

/**
 * Откат итогов разрядов: вычитает из рейтинга изменения, записанные
 * finishEvent, и дописывает в историю обратную строку с причиной «откат
 * турнира». Прежние строки не стираются: по карточке должно быть видно, что
 * очки не пропали, а сняты. Нужен перед удалением турнира, иначе у спортсменов
 * остались бы очки за несуществующие встречи. Ссылку на турнир обратная
 * строка не получает: турнир удаляют следом, а запись должна остаться.
 */
export async function revertEventRatings(env: Env, tournamentId: string): Promise<void> {
  const { results } = await env.DB.prepare(
    `SELECT c.athlete_id, SUM(c.delta) AS delta, a.rating AS current_rating, t.held_on
       FROM rating_changes c
       JOIN tournament_events e ON e.id = c.event_id
       JOIN athletes a ON a.id = c.athlete_id
       JOIN tournaments t ON t.id = e.tournament_id
      WHERE e.tournament_id = ? AND c.source = 'tournament'
      GROUP BY c.athlete_id`,
  )
    .bind(tournamentId)
    .all<{ athlete_id: string; delta: number; current_rating: number; held_on: string }>();
  const statements: D1PreparedStatement[] = [];
  for (const row of results ?? []) {
    const earned = Math.round(Number(row.delta ?? 0) * 100) / 100;
    const before = Math.round(Number(row.current_rating) * 100) / 100;
    const after = Math.max(0, Math.round((before - earned) * 100) / 100);
    statements.push(
      env.DB.prepare(
        `INSERT INTO rating_history (id, athlete_id, tournament_id, held_on, rating_before, rating_after, delta, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        uuid(),
        row.athlete_id,
        null,
        row.held_on,
        before,
        after,
        Math.round((after - before) * 100) / 100,
        "откат турнира",
      ),
      env.DB.prepare("UPDATE athletes SET rating = ?, updated_at = datetime('now') WHERE id = ?").bind(
        after,
        row.athlete_id,
      ),
    );
  }
  statements.push(
    env.DB.prepare(
      `DELETE FROM rating_changes
        WHERE source = 'tournament'
          AND event_id IN (SELECT id FROM tournament_events WHERE tournament_id = ?)`,
    ).bind(tournamentId),
  );
  await run(env, statements);
}

/**
 * Удалить разряд. Сначала возвращаем в рейтинг всё, что он принёс, и пишем
 * обратную запись в историю — как при откате турнира. Состав, группы и встречи
 * уходят вместе с разрядом по внешним ключам.
 */
export async function removeEvent(env: Env, eventId: string): Promise<void> {
  const { results } = await env.DB.prepare(
    `SELECT c.athlete_id, SUM(c.delta) AS delta, a.rating AS current_rating, t.held_on
       FROM rating_changes c
       JOIN tournament_events e ON e.id = c.event_id
       JOIN athletes a ON a.id = c.athlete_id
       JOIN tournaments t ON t.id = e.tournament_id
      WHERE c.event_id = ? AND c.source = 'tournament'
      GROUP BY c.athlete_id`,
  )
    .bind(eventId)
    .all<{ athlete_id: string; delta: number; current_rating: number; held_on: string }>();
  const statements: D1PreparedStatement[] = [];
  for (const row of results ?? []) {
    const earned = Math.round(Number(row.delta ?? 0) * 100) / 100;
    const before = Math.round(Number(row.current_rating) * 100) / 100;
    const after = Math.max(0, Math.round((before - earned) * 100) / 100);
    statements.push(
      env.DB.prepare(
        `INSERT INTO rating_history (id, athlete_id, tournament_id, held_on, rating_before, rating_after, delta, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        uuid(),
        row.athlete_id,
        null,
        row.held_on,
        before,
        after,
        Math.round((after - before) * 100) / 100,
        "откат разряда",
      ),
      env.DB.prepare("UPDATE athletes SET rating = ?, updated_at = datetime('now') WHERE id = ?").bind(
        after,
        row.athlete_id,
      ),
    );
  }
  statements.push(
    env.DB.prepare("DELETE FROM rating_changes WHERE event_id = ? AND source = 'tournament'").bind(eventId),
    env.DB.prepare("DELETE FROM tournament_events WHERE id = ?").bind(eventId),
  );
  await run(env, statements);
}

export async function loadPlaces(env: Env, eventId: string): Promise<PlaceRow[]> {
  const { results } = await env.DB.prepare(
    "SELECT entrant_id, place, COALESCE(place_note, '') AS note, wins, losses FROM event_places WHERE event_id = ? ORDER BY place",
  )
    .bind(eventId)
    .all<PlaceRow>();
  return orderPlaces(results ?? []);
}

/**
 * Порядок мест для показа. У группового разряда места нумеруются внутри
 * группы, поэтому строки идут группа за группой («Группа A», «Группа B»),
 * а внутри группы — по месту. У сетки и финалов подпись у всех одна, и список
 * остаётся прежним: место за местом.
 */
export function orderPlaces<T extends { place: number; note: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => a.note.localeCompare(b.note, "ru") || a.place - b.place);
}

// ---------------------------------------------------------------- публичная выдача

export interface PublicStageView {
  ordinal: number;
  kind: "groups" | "bracket";
  title: string;
  /** Формат сетки: у двойной олимпийской — "double". */
  format: string | null;
  groups: Array<{
    no: number;
    title: string;
    standings: Array<{
      name: string;
      /** id спортсмена в базе: по нему страница ведёт в карточку; null — участник не привязан. */
      athlete_id: string | null;
      place: number;
      played: number;
      wins: number;
      losses: number;
      points: number;
      sets_for: number;
      sets_against: number;
      diff: number;
    }>;
    matches: Array<{
      round: number;
      round_title: string;
      /** Блок сетки: с какого по какое место разыгрывает встреча. */
      place_from: number | null;
      place_to: number | null;
      /** Номер встречи в порядке игры: 1, 2, 3 … */
      number: number | null;
      a_name: string;
      b_name: string;
      sets_a: number | null;
      sets_b: number | null;
      games: Array<{ a: number; b: number }>;
      walkover_side: string | null;
      winner: "a" | "b" | null;
      // Для живой страницы: где и когда играют встречу и вызвали ли её.
      table_no: number | null;
      scheduled_at: string | null;
      called_at: string | null;
    }>;
    /** Полная схема сетки: все круги и блоки мест, даже без известных пар. */
    rounds: Array<{
      round: number;
      place_from: number | null;
      place_to: number | null;
      label: string;
      matches: number;
    }>;
  }>;
}

export interface PublicEventView {
  id: string;
  title: string;
  gender: string;
  discipline: string;
  best_of: number;
  birth_year_from: number | null;
  birth_year_to: number | null;
  entrants: Array<{
    name: string;
    seed: number;
    rating: number;
    /** Год рождения: год стоит рядом с фамилией и в сетке разряда. */
    birth_year: number | null;
    city: string | null;
    organization: string | null;
  }>;
  stages: PublicStageView[];
  places: Array<{
    name: string;
    /** id спортсмена в базе: по нему страница ведёт в карточку; null — не привязан. */
    athlete_id: string | null;
    place: number;
    birth_year: number | null;
    /** Рейтинг на начало разряда; null — участник разряда не найден. */
    rating: number | null;
    /** Изменение рейтинга за разряд; null — участник разряда не найден. */
    delta: number | null;
    /** Рейтинг после разряда; null — участник разряда не найден. */
    rating_after: number | null;
  }>;
}

export async function publicEventViews(
  env: Env,
  tournamentId: string,
  onlyFinished: boolean,
): Promise<PublicEventView[]> {
  const events = await loadTournamentEvents(env, tournamentId);
  const result: PublicEventView[] = [];
  for (const event of events) {
    if (onlyFinished && event.status !== "finished") continue;
    const entrants = await listEntrants(env, event.id);
    const board = await loadBoard(env, event);
    const places = await loadPlaces(env, event.id);
    const entrantsById = new Map(entrants.map((entrant) => [entrant.id, entrant]));
    // Итог турнира по спортсмену: в rating_changes строка пишется только на
    // победу, поэтому поражения там не видны и сумма даёт завышенную дельту.
    // Настоящий итог со всеми встречами лежит в rating_history — из неё же
    // строится график в карточке спортсмена.
    const { results: historyRows } = await env.DB.prepare(
      `SELECT athlete_id, rating_before, delta
         FROM rating_history
        WHERE tournament_id = ?
        ORDER BY held_on, created_at, rowid`,
    )
      .bind(tournamentId)
      .all<{ athlete_id: string; rating_before: number; delta: number }>();
    // Один разряд на спортсмена в турнире: если строк всё же несколько,
    // складываем изменения, а точкой отсчёта берём первую.
    const historyByAthlete = new Map<string, { before: number; delta: number }>();
    for (const row of historyRows ?? []) {
      const current = historyByAthlete.get(row.athlete_id);
      if (current) current.delta += Number(row.delta ?? 0);
      else
        historyByAthlete.set(row.athlete_id, {
          before: Number(row.rating_before ?? 0),
          delta: Number(row.delta ?? 0),
        });
    }
    result.push({
      id: event.id,
      title: event.title,
      gender: event.gender,
      discipline: event.discipline,
      best_of: event.best_of,
      birth_year_from: event.birth_year_from,
      birth_year_to: event.birth_year_to,
      entrants: entrants
        .filter((entrant) => entrant.status !== "withdrawn")
        .map((entrant) => ({
          name: entrant.display_name,
          seed: entrant.seed,
          rating: Math.round(entrant.rating_at_draw * 10) / 10,
          birth_year: entrant.birth_year,
          city: entrant.city,
          organization: entrant.organization,
        })),
      stages: board.stages.map((stage) => ({
        ordinal: stage.ordinal,
        kind: stage.kind,
        title: stage.title,
        format: stage.params.format ? String(stage.params.format) : null,
        groups: stage.groups.map((group) => ({
          no: group.no,
          title: group.title,
          standings: group.standings.map((row) => ({
            name: row.name,
            athlete_id: entrantsById.get(row.entrant_id)?.athlete_id ?? null,
            // Год рождения стоит рядом с фамилией в таблице группы.
            birth_year: entrantsById.get(row.entrant_id)?.birth_year ?? null,
            place: row.place,
            played: row.played,
            wins: row.wins,
            losses: row.losses,
            points: row.points,
            sets_for: row.sets_for,
            sets_against: row.sets_against,
            diff: row.diff,
          })),
          matches: group.matches.map((match) => ({
            round: match.round,
            round_title: match.round_title,
            place_from: match.place_from,
            place_to: match.place_to,
            number: match.number,
            a_name: match.a_name,
            b_name: match.b_name,
            sets_a: match.sets_a,
            sets_b: match.sets_b,
            games: match.games,
            walkover_side: match.walkover_side,
            table_no: match.table_no,
            scheduled_at: match.scheduled_at,
            called_at: match.called_at,
            winner:
              match.winner_id && match.entrant_a && match.winner_id === match.entrant_a
                ? "a"
                : match.winner_id
                  ? "b"
                  : null,
          })),
          // Круги сетки нужны публичной странице: родители смотрят сетку,
          // а не список встреч. Схему уже посчитал loadBoard.
          rounds: (group.rounds ?? [])
            .filter((round) => round.bracket_no === group.no)
            .map((round) => ({
              round: round.round,
              place_from: round.place_from,
              place_to: round.place_to,
              label: round.label,
              matches: round.matches,
            })),
        })),
      })),
      places: places.map((place) => {
        const entrant = entrantsById.get(place.entrant_id);
        const history = entrant?.athlete_id ? historyByAthlete.get(entrant.athlete_id) : undefined;
        // Рейтинг на начало разряда — тот, с которым спортсмен играл;
        // тот же, что в составе участников и протоколе.
        const before = entrant
          ? Math.round((history?.before ?? entrant.rating_at_draw) * 10) / 10
          : null;
        // Без единой встречи спортсмен в историю не попадает: рейтинг не менялся.
        const delta = entrant ? Math.round((history?.delta ?? 0) * 10) / 10 : null;
        return {
          name: entrant?.display_name ?? "",
          athlete_id: entrant?.athlete_id ?? null,
          place: place.place,
          // Подпись места: «Группа A» — у группового разряда, «Сетка» — у сетки.
          note: place.note,
          birth_year: entrant?.birth_year ?? null,
          rating: before,
          delta,
          rating_after:
            before === null || delta === null
              ? null
              : Math.round(Math.max(0, before + delta) * 10) / 10,
        };
      }),
    });
  }
  return result;
}
