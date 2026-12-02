// Правила рейтинга школы проверяются без базы: расчёт живёт в
// worker/lib/tournament.ts, а запись в worker/lib/rating.ts проверяется на
// подставном D1, который просто запоминает запросы.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MIN_RATING,
  planFinalize,
  type MatchInput,
  type ParticipantInput,
} from "../worker/lib/tournament.ts";
import { applyRatings, revertRatings } from "../worker/lib/rating.ts";
import { revertEventRatings } from "../worker/lib/events-db.ts";

function participant(id: string, rating: number): ParticipantInput {
  return {
    athlete_id: id,
    full_name: id,
    birth_year: 2010,
    league: 1,
    group_no: 1,
    seed: 1,
    rating_before: rating,
  };
}

function match(id: string, a: string, b: string, scoreA: number, scoreB: number): MatchInput {
  return {
    id,
    stage: "group",
    group_no: 1,
    round: 1,
    slot: 1,
    player_a: a,
    player_b: b,
    score_a: scoreA,
    score_b: scoreB,
  };
}

/** Подставной D1: запоминает SQL и значения, ничего не исполняет. */
function fakeEnv(rows: unknown[] = []): { env: Env; statements: Array<{ sql: string; values: unknown[] }> } {
  const statements: Array<{ sql: string; values: unknown[] }> = [];
  const make = (sql: string) => {
    const statement = {
      sql,
      values: [] as unknown[],
      bind(...values: unknown[]) {
        statement.values = values;
        return statement;
      },
      first: async () => null,
      all: async () => ({ results: rows }),
      run: async () => ({ success: true }),
    };
    return statement;
  };
  const env = {
    DB: {
      prepare: (sql: string) => {
        const statement = make(sql);
        statements.push(statement);
        return statement;
      },
      batch: async () => [],
    },
  } as unknown as Env;
  return { env, statements };
}

test("проигравший с малым рейтингом останавливается на нуле", () => {
  const plan = planFinalize(
    [participant("strong", 10), participant("newbie", 5)],
    [match("m1", "strong", "newbie", 3, 0)],
    1,
    "round_robin",
  );

  // (100 − 5) / 20 = 4,75 — проигравший теряет 5, но ниже нуля не падает.
  assert.equal(plan.matchDeltas.get("m1")?.b, -5);
  assert.equal(plan.totals.get("newbie"), -5);
  assert.equal(plan.ratingAfter.get("newbie"), MIN_RATING);
});

test("серия поражений не опускает рейтинг ниже нуля", () => {
  // Соперники близки по силе, поэтому каждое поражение действительно снимает
  // очки: (100 − 5) / 20 = 4,75, округление до целого — 5.
  const participants = [participant("a", 10), participant("b", 10), participant("c", 10), participant("weak", 5)];
  const matches = [
    match("m1", "weak", "a", 0, 3),
    match("m2", "weak", "b", 0, 3),
    match("m3", "weak", "c", 0, 3),
  ];
  const plan = planFinalize(participants, matches, 1, "round_robin");

  assert.equal(plan.ratingAfter.get("weak"), MIN_RATING);
  assert.equal(plan.totals.get("weak"), -5, "у нуля дальнейшие поражения не уводят в минус");
  assert.equal(plan.matchDeltas.get("m1")?.a, -5);
  assert.equal(plan.matchDeltas.get("m2")?.a, 0);
  assert.equal(plan.matchDeltas.get("m3")?.a, 0);
  for (const after of plan.ratingAfter.values()) {
    assert.ok(after >= MIN_RATING, "рейтинг не может быть ниже нуля");
  }
});

test("новичок с нулём попадает в рейтинг и получает очки за победы", () => {
  const plan = planFinalize(
    [participant("newbie", 0), participant("rival", 0)],
    [match("m1", "newbie", "rival", 3, 1)],
    1,
    "round_robin",
  );

  const after = plan.ratingAfter.get("newbie") as number;
  assert.ok(after > 0, "за победу новичок должен подняться выше нуля");
  assert.equal(plan.totals.get("newbie"), after);
});

test("итоги турнира не меняют архивный признак спортсмена", async () => {
  const { env, statements } = fakeEnv();
  const participants = [participant("archived", 40), participant("rival", 40)];

  await applyRatings(env, {
    tournamentId: "t1",
    heldOn: "2026-11-23",
    participants,
    matches: [match("m1", "rival", "archived", 3, 0)],
    coefficient: 1,
    places: new Map([
      ["archived", { place: 2, wins: 0, losses: 1 }],
      ["rival", { place: 1, wins: 1, losses: 0 }],
    ]),
  });

  const athleteUpdates = statements.filter((statement) => statement.sql.includes("UPDATE athletes"));
  assert.equal(athleteUpdates.length, participants.length);
  for (const statement of athleteUpdates) {
    assert.match(statement.sql, /SET rating = \?/);
    assert.ok(!statement.sql.includes("is_archived"), "архивный спортсмен должен остаться в архиве");
    assert.ok(!statement.sql.includes("is_active"), "турнир не должен оживлять спортсмена");
  }
});

test("новый спортсмен записывается в историю рейтинга с нуля", async () => {
  const { env, statements } = fakeEnv();

  await applyRatings(env, {
    tournamentId: "t1",
    heldOn: "2026-11-23",
    participants: [participant("newbie", 0), participant("rival", 0)],
    matches: [match("m1", "newbie", "rival", 3, 0)],
    coefficient: 1,
    places: new Map([
      ["newbie", { place: 1, wins: 1, losses: 0 }],
      ["rival", { place: 2, wins: 0, losses: 1 }],
    ]),
  });

  const history = statements.filter((statement) => statement.sql.includes("INSERT INTO rating_history"));
  assert.equal(history.length, 2);
  for (const statement of history) {
    const [, , , , before, after] = statement.values;
    assert.equal(before, 0);
    assert.ok((after as number) >= 0);
  }
});

test("откат турнира дописывает обратную запись в историю и не стирает прежние", async () => {
  const { env, statements } = fakeEnv([
    { athlete_id: "a", rating_before: 10, rating_after: 15, current_rating: 15, held_on: "2026-11-23" },
  ]);

  await revertRatings(env, "t1");

  assert.ok(
    !statements.some((statement) => statement.sql.includes("DELETE FROM rating_history")),
    "прежние строки истории должны остаться",
  );
  const history = statements.filter((statement) => statement.sql.includes("INSERT INTO rating_history"));
  assert.equal(history.length, 1);
  const [, athleteId, tournamentId, heldOn, before, after, delta, reason] = history[0].values;
  assert.equal(athleteId, "a");
  assert.equal(tournamentId, "t1");
  assert.equal(heldOn, "2026-11-23");
  assert.equal(before, 15);
  assert.equal(after, 10);
  assert.equal(delta, -5);
  assert.equal(reason, "откат турнира");
});

test("обратная запись при удалении турнира остаётся без ссылки на турнир", async () => {
  const { env, statements } = fakeEnv([
    { athlete_id: "a", delta: 5, current_rating: 15, held_on: "2026-11-23" },
  ]);

  await revertEventRatings(env, "t1");

  const history = statements.filter((statement) => statement.sql.includes("INSERT INTO rating_history"));
  assert.equal(history.length, 1);
  const [, athleteId, tournamentId, heldOn, before, after, delta, reason] = history[0].values;
  assert.equal(athleteId, "a");
  // Турнир удаляют следом: ссылка на него обнулила бы запись каскадом.
  assert.equal(tournamentId, null);
  assert.equal(heldOn, "2026-11-23");
  assert.equal(before, 15);
  assert.equal(after, 10);
  assert.equal(delta, -5);
  assert.equal(reason, "откат турнира");
});
