// Итоги турнира и рейтинг школы: один расчёт и одна запись для обоих
// редакторов — прежнего (tournament_matches) и конструктора (этапы).
// Формулы живут в worker/lib/tournament.ts: planFinalize считает изменения
// по встречам от рейтинга на начало турнира.

import { uuid } from "./http";
import {
  planFinalize,
  type FinalizePlan,
  type MatchInput,
  type ParticipantInput,
} from "./tournament";

/** Итоговое место участника и его зачёт по встречам. */
export interface RatingPlace {
  place: number | null;
  wins: number;
  losses: number;
}

export interface RatingFinalizeInput {
  tournamentId: string;
  /** Дата турнира — она же дата записи в истории рейтинга. */
  heldOn: string;
  /** Участники с рейтингом на начало турнира. */
  participants: ParticipantInput[];
  matches: MatchInput[];
  coefficient: number;
  /** Места считает редактор: у конструктора они берутся по этапам. */
  places: Map<string, RatingPlace>;
}

/** D1 не любит гигантские batch: пишем пачками по 50 команд. */
const BATCH_SIZE = 50;

async function runStatements(env: Env, statements: D1PreparedStatement[]): Promise<void> {
  for (let index = 0; index < statements.length; index += BATCH_SIZE) {
    await env.DB.batch(statements.slice(index, index + BATCH_SIZE));
  }
}

/**
 * Пересчитывает рейтинг и записывает итоги: у участников появляются
 * rating_after и место, у спортсменов обновляется рейтинг, в истории
 * остаётся строка «было → стало». Возвращает план — для дельт по встречам.
 */
export async function applyRatings(env: Env, input: RatingFinalizeInput): Promise<FinalizePlan> {
  // places из плана не нужны: места приходят из редактора. Круговой формат
  // здесь только заглушка для обязательного параметра.
  const plan = planFinalize(input.participants, input.matches, input.coefficient, "round_robin");
  const statements: D1PreparedStatement[] = [];
  // Рейтинг уже не может быть ниже нуля — это держит planFinalize. Признак
  // архива здесь не трогаем: архивный спортсмен остаётся в архиве и после
  // турнира, а новичок, впервые вышедший на площадку, уже есть в базе и
  // попадает в список рейтинга с нулём.
  for (const participant of input.participants) {
    const after = Math.max(0, plan.ratingAfter.get(participant.athlete_id) ?? participant.rating_before);
    const place = input.places.get(participant.athlete_id);
    statements.push(
      env.DB.prepare(
        `UPDATE tournament_participants SET rating_before = ?, rating_after = ?, place = ?, wins = ?, losses = ?
         WHERE tournament_id = ? AND athlete_id = ?`,
      ).bind(
        participant.rating_before,
        after,
        place?.place ?? null,
        place?.wins ?? 0,
        place?.losses ?? 0,
        input.tournamentId,
        participant.athlete_id,
      ),
      env.DB.prepare("UPDATE athletes SET rating = ?, updated_at = datetime('now') WHERE id = ?").bind(
        after,
        participant.athlete_id,
      ),
      env.DB.prepare(
        `INSERT INTO rating_history (id, athlete_id, tournament_id, held_on, rating_before, rating_after, delta)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        uuid(),
        participant.athlete_id,
        input.tournamentId,
        input.heldOn,
        participant.rating_before,
        after,
        plan.totals.get(participant.athlete_id) ?? 0,
      ),
    );
  }
  await runStatements(env, statements);
  return plan;
}

/**
 * Откат итогов: рейтинг возвращается к точному значению «до турнира» —
 * вычитать округлённую сумму из рейтинга нельзя, остался бы дробный хвост.
 * Прежние строки истории не стираются: рядом встаёт обратная запись с причиной
 * «откат турнира», иначе по карточке не понять, куда исчезли очки. Места
 * участников сбрасываются, дельты встреч — тоже.
 */
export async function revertRatings(env: Env, tournamentId: string): Promise<void> {
  const { results } = await env.DB.prepare(
    `SELECT p.athlete_id, p.rating_before, p.rating_after, a.rating AS current_rating, t.held_on
       FROM tournament_participants p
       JOIN athletes a ON a.id = p.athlete_id
       JOIN tournaments t ON t.id = p.tournament_id
      WHERE p.tournament_id = ? AND p.rating_after IS NOT NULL`,
  )
    .bind(tournamentId)
    .all<{
      athlete_id: string;
      rating_before: number;
      rating_after: number;
      current_rating: number;
      held_on: string;
    }>();
  const statements: D1PreparedStatement[] = [];
  for (const row of results ?? []) {
    // Сколько турнир добавил (или снял) — считаем по «было / стало» самого
    // турнира, а не по сумме дельт встреч: дробный хвост так не копится.
    const earned = Math.round((Number(row.rating_after) - Number(row.rating_before)) * 100) / 100;
    const before = Math.round(Number(row.current_rating) * 100) / 100;
    const after = Math.max(0, Math.round((before - earned) * 100) / 100);
    statements.push(
      env.DB.prepare(
        `INSERT INTO rating_history (id, athlete_id, tournament_id, held_on, rating_before, rating_after, delta, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        uuid(),
        row.athlete_id,
        tournamentId,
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
      "UPDATE tournament_participants SET rating_after = NULL, place = NULL, wins = 0, losses = 0 WHERE tournament_id = ?",
    ).bind(tournamentId),
    // У конструктора дельт по встречам нет: UPDATE просто не находит строк.
    env.DB.prepare("UPDATE tournament_matches SET delta_a = NULL, delta_b = NULL WHERE tournament_id = ?").bind(
      tournamentId,
    ),
  );
  await runStatements(env, statements);
}
