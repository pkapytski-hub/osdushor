// Групповые зачёты рейтинга: места внутри пола и года рождения.
// Общий балл не участвует — проверяем только номера в группе.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  assignGroupPlaces,
  placeWithinList,
  groupLabel,
  parseRatingScope,
  type GroupAthlete,
} from "../worker/lib/rating-groups.ts";

function athlete(
  id: string,
  rating: number,
  gender = "m",
  birthYear: number | null = 2011,
): GroupAthlete {
  return { id, full_name: id, gender, birth_year: birthYear, rating };
}

test("общий зачёт не раскладывает места по группам", () => {
  const places = assignGroupPlaces([athlete("a", 300), athlete("b", 200)], "overall");
  assert.equal(places.size, 0);
});

test("зачёт по полу даёт отдельный номер один юношам и девушкам", () => {
  const places = assignGroupPlaces(
    [
      athlete("boy1", 300, "m"),
      athlete("girl1", 250, "f"),
      athlete("boy2", 200, "m"),
      athlete("girl2", 100, "f"),
    ],
    "gender",
  );
  assert.deepEqual(places.get("boy1"), { key: "m", label: "Юноши", place: 1, total: 2 });
  assert.deepEqual(places.get("girl1"), { key: "f", label: "Девушки", place: 1, total: 2 });
  assert.equal(places.get("boy2")?.place, 2);
  assert.equal(places.get("girl2")?.place, 2);
});

test("одинаковый рейтинг — одинаковое место, следующее пропускается", () => {
  const places = assignGroupPlaces(
    [athlete("a", 250), athlete("b", 200), athlete("c", 200), athlete("d", 100)],
    "gender",
  );
  assert.equal(places.get("a")?.place, 1);
  assert.equal(places.get("b")?.place, 2);
  assert.equal(places.get("c")?.place, 2);
  assert.equal(places.get("d")?.place, 4);
});

test("выбранный год — одна категория, старшие в неё не попадают", () => {
  const places = assignGroupPlaces(
    [
      athlete("young1", 300, "m", 2012),
      athlete("old1", 280, "m", 2011),
      athlete("young2", 200, "f", 2012),
      athlete("old2", 150, "m", 2011),
    ],
    "year",
    2012,
  );
  assert.deepEqual(places.get("young1"), { key: "2012", label: "2012 и моложе", place: 1, total: 2 });
  assert.equal(places.get("young2")?.place, 2);
  assert.equal(places.has("old1"), false);
  assert.equal(places.has("old2"), false);
});

test("выбранный год включает младших: места сквозные по всей категории", () => {
  const places = assignGroupPlaces(
    [
      athlete("old", 400, "m", 2011),
      athlete("same", 300, "m", 2012),
      athlete("young", 200, "f", 2013),
    ],
    "year",
    2012,
  );
  // 2013-й младше категории, но входит в неё: место 2 из 2.
  assert.deepEqual(places.get("same"), { key: "2012", label: "2012 и моложе", place: 1, total: 2 });
  assert.deepEqual(places.get("young"), { key: "2012", label: "2012 и моложе", place: 2, total: 2 });
  assert.equal(places.has("old"), false);
});

test("без выбранного года каждый год — своя группа, места с единицы", () => {
  const places = assignGroupPlaces(
    [athlete("a", 300, "m", 2012), athlete("b", 280, "m", 2011), athlete("c", 200, "f", 2012)],
    "year",
  );
  assert.deepEqual(places.get("a"), { key: "2012", label: "2012 год", place: 1, total: 2 });
  assert.equal(places.get("c")?.place, 2);
  assert.deepEqual(places.get("b"), { key: "2011", label: "2011 год", place: 1, total: 1 });
});

test("пустой пол и год попадают в отдельную группу", () => {
  const gender = assignGroupPlaces([athlete("x", 100, ""), athlete("y", 90, "m")], "gender");
  assert.equal(gender.get("x")?.label, "Пол не указан");
  assert.equal(gender.get("x")?.place, 1);

  const year = assignGroupPlaces([athlete("x", 100, "m", null)], "year");
  assert.equal(year.get("x")?.label, "Год не указан");
  assert.equal(year.get("x")?.place, 1);
  // Спортсмен без года не попадает в возрастные категории.
  const mixed = assignGroupPlaces([athlete("x", 100, "m", null), athlete("y", 90, "m", 2012)], "year");
  assert.equal(mixed.get("y")?.total, 1);
});

test("неизвестный параметр зачёта — общий список", () => {
  assert.equal(parseRatingScope("gender"), "gender");
  assert.equal(parseRatingScope("year"), "year");
  assert.equal(parseRatingScope("club"), "overall");
  assert.equal(parseRatingScope(""), "overall");
  assert.equal(groupLabel("", "overall"), "Общий зачёт");
});

test("места в отфильтрованном списке нумеруются подряд", () => {
  const places = placeWithinList([
    { id: "a", rating: 600 },
    { id: "b", rating: 550 },
    { id: "c", rating: 500 },
  ]);
  assert.deepEqual([...places.entries()], [["a", 1], ["b", 2], ["c", 3]]);
});

test("одинаковый рейтинг в отфильтрованном списке — одинаковое место", () => {
  const places = placeWithinList([
    { id: "a", rating: 600 },
    { id: "b", rating: 600 },
    { id: "c", rating: 500 },
  ]);
  assert.equal(places.get("a"), 1);
  assert.equal(places.get("b"), 1);
  assert.equal(places.get("c"), 3);
});
