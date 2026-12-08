// Разряд только с групповым этапом: плей-офф не играли, поэтому общего порядка
// между группами нет и место берётся из таблицы своей группы. Проверяем, что
// победители разных групп получают первое место, места идут группа за группой,
// а в списке победителей турнира оказываются все первые места групп.

import assert from "node:assert/strict";
import { test } from "node:test";

import { groupStagePlaces, orderPlaces, winnerPlaces } from "../worker/lib/events-db.ts";

/** Две группы по три человека: место внутри группы уже посчитала таблица. */
const tables = [
  {
    no: 1,
    rows: [
      { athlete_id: "a1", place: 1 },
      { athlete_id: "a2", place: 2 },
      { athlete_id: "a3", place: 3 },
    ],
  },
  {
    no: 2,
    rows: [
      { athlete_id: "b1", place: 1 },
      { athlete_id: "b2", place: 2 },
      { athlete_id: "b3", place: 3 },
    ],
  },
];

test("победители разных групп получают первое место", () => {
  const places = groupStagePlaces(tables);

  assert.deepEqual(
    places.map((row) => row.place),
    [1, 2, 3, 1, 2, 3],
  );
  assert.deepEqual(
    places.map((row) => row.note),
    ["Группа A", "Группа A", "Группа A", "Группа B", "Группа B", "Группа B"],
  );
  // Сквозной нумерации нет: второе место группы A не поднимается до второго
  // места турнира, а победитель группы B не уезжает на седьмое.
  assert.deepEqual(
    winnerPlaces(places).map((row) => row.athlete_id),
    ["a1", "b1"],
  );
});

test("места идут группа за группой, внутри группы — по месту", () => {
  // Из базы строки могут прийти в любом порядке: список сортируется группами.
  const shuffled = [...groupStagePlaces(tables)].reverse();

  const ordered = orderPlaces(shuffled);

  assert.deepEqual(
    ordered.map((row) => `${row.note}:${row.place}:${row.athlete_id}`),
    [
      "Группа A:1:a1",
      "Группа A:2:a2",
      "Группа A:3:a3",
      "Группа B:1:b1",
      "Группа B:2:b2",
      "Группа B:3:b3",
    ],
  );
});

test("в победители турнира попадают все первые места групп", () => {
  const winners = winnerPlaces(orderPlaces(groupStagePlaces(tables)));

  assert.deepEqual(
    winners.map((row) => row.athlete_id),
    ["a1", "b1"],
  );

  // У сетки место одно: победитель турнира остаётся один.
  const bracket = [
    { athlete_id: "c1", place: 1, note: "Сетка" },
    { athlete_id: "c2", place: 2, note: "Сетка" },
  ];
  assert.deepEqual(
    winnerPlaces(bracket).map((row) => row.athlete_id),
    ["c1"],
  );
});
