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
  // Строки подготовлены как из запроса: место, подпись и фамилия.
  const rows = [
    { tournament_id: "t1", place: 1, note: "Группа A", full_name: "Буйницкая Варвара" },
    { tournament_id: "t1", place: 1, note: "Группа B", full_name: "Якшук Полина" },
    { tournament_id: "t1", place: 1, note: "Группа C", full_name: "Машнюк Кирилл" },
    { tournament_id: "t2", place: 1, note: "Сетка", full_name: "Струпинский Роман" },
  ];

  assert.deepEqual(
    winnerPlaces(rows).map((row) => row.full_name),
    ["Буйницкая Варвара", "Якшук Полина", "Машнюк Кирилл", "Струпинский Роман"],
  );

  // Вторые места в победители не попадают: отбор — только первые места.
  const withRunnersUp = [
    ...rows,
    { tournament_id: "t1", place: 2, note: "Группа A", full_name: "Шлапик Николай" },
    { tournament_id: "t1", place: 3, note: "Группа B", full_name: "Шишко Анастасия" },
  ];
  assert.deepEqual(
    winnerPlaces(withRunnersUp).map((row) => row.full_name),
    ["Буйницкая Варвара", "Якшук Полина", "Машнюк Кирилл", "Струпинский Роман"],
  );
});
