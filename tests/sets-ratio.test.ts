// «Соотн» в таблице группы: src/lib/sets-ratio.ts. Функция чистая, база не нужна.
//
// Правило: партии считаются только в личных встречах участников с равными
// очками (трое и более), значение — число до сотых. У остальных пусто.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  SETS_RATIO_MIN_TIED,
  setsRatioColumn,
  standingPoints,
  type SetsRatioMatch,
  type SetsRatioRow,
} from "../src/lib/sets-ratio.ts";

function row(id: string, points: number, played = 3): SetsRatioRow {
  return { athlete_id: id, name: id, played, wins: 0, losses: 0, points };
}

function meeting(a: string, b: string, scoreA: number, scoreB: number): SetsRatioMatch {
  return { player_a: a, player_b: b, score_a: scoreA, score_b: scoreB };
}

test("партии считаются только во встречах между равными по очкам", () => {
  const column = setsRatioColumn(
    [row("a", 6), row("b", 6), row("c", 6), row("d", 2)],
    [
      meeting("a", "b", 3, 0),
      meeting("a", "c", 2, 1),
      meeting("b", "c", 2, 2),
      // Встречи с участником без равных по очкам в «Соотн» не попадают.
      meeting("a", "d", 0, 3),
      meeting("d", "b", 3, 0),
    ],
  );

  assert.equal(column.show, true);
  assert.equal(column.valueOf(row("a", 6)), "5.00", "3:0 и 2:1 — пять партий за, одна против");
  assert.equal(column.valueOf(row("b", 6)), "0.40", "0:3 и 2:2 — две за, пять против");
  assert.equal(column.valueOf(row("c", 6)), "0.75", "1:2 и 2:2 — три за, четыре против");
  assert.equal(column.valueOf(row("d", 2)), null, "у неравного по очкам значения нет");
});

test("значение выводится числом до сотых", () => {
  const column = setsRatioColumn(
    [row("a", 6), row("b", 6), row("c", 6)],
    [meeting("a", "b", 3, 1), meeting("a", "c", 2, 2), meeting("b", "c", 2, 1)],
  );

  assert.equal(column.valueOf(row("a", 6)), "1.67", "5:3 округляется до двух знаков");
  assert.equal(column.valueOf(row("b", 6)), "0.75", "3:4 — ровно два знака");
  assert.equal(column.valueOf(row("c", 6)), "0.75");
});

test("без проигранных партий в личных встречах — бесконечность", () => {
  const column = setsRatioColumn(
    [row("x", 6), row("y", 6), row("z", 6)],
    [meeting("x", "y", 2, 0), meeting("x", "z", 2, 0), meeting("y", "z", 2, 0)],
  );

  assert.equal(column.valueOf(row("x", 6)), "∞", "все партии выиграны — делить не на что");
  assert.equal(column.valueOf(row("y", 6)), "1.00");
  assert.equal(column.valueOf(row("z", 6)), "0.00");
});

test("участник без равных по очкам остаётся пустым", () => {
  const column = setsRatioColumn(
    [row("a", 6), row("b", 4), row("c", 2)],
    [meeting("a", "b", 3, 0), meeting("a", "c", 3, 0), meeting("b", "c", 3, 0)],
  );

  assert.equal(column.show, false);
  assert.equal(column.valueOf(row("a", 6)), null);
  assert.equal(column.valueOf(row("b", 4)), null);
  assert.equal(column.valueOf(row("c", 2)), null);
});

test("двое с равными очками не включают «Соотн»", () => {
  assert.equal(SETS_RATIO_MIN_TIED, 3, "порог — трое участников");
  const column = setsRatioColumn(
    [row("a", 6), row("b", 6), row("c", 3)],
    [meeting("a", "b", 2, 0), meeting("b", "c", 2, 0)],
  );

  assert.equal(column.show, false);
  assert.equal(column.valueOf(row("a", 6)), null, "равенство двух решает личная встреча");
  assert.equal(column.valueOf(row("b", 6)), null);
});

test("очки берутся из встреч, если их нет в строке", () => {
  assert.equal(standingPoints({ played: 3, wins: 2, losses: 1 }), 5);

  const tied: SetsRatioRow[] = [
    { entrant_id: "e1", name: "e1", played: 3, wins: 2, losses: 1 },
    { entrant_id: "e2", name: "e2", played: 3, wins: 2, losses: 1 },
    { entrant_id: "e3", name: "e3", played: 3, wins: 2, losses: 1 },
    { entrant_id: "e4", name: "e4", played: 3, wins: 1, losses: 2 },
  ];
  const column = setsRatioColumn(tied, [
    meeting("e1", "e2", 2, 1),
    meeting("e1", "e3", 2, 0),
    meeting("e2", "e3", 1, 2),
    meeting("e4", "e1", 3, 0),
  ]);

  assert.equal(column.valueOf(tied[0]!), "4.00", "e1: две встречи без e4 — 4:1");
  assert.equal(column.valueOf(tied[1]!), "0.50", "e2: 2:4");
  assert.equal(column.valueOf(tied[2]!), "0.67", "e3: 2:3");
  assert.equal(column.valueOf(tied[3]!), null, "e4 — четвёртый по очкам");
});
