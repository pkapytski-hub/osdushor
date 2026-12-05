// Групповые зачёты рейтинга: места внутри пола и года рождения.
// Общий балл не участвует — проверяем только номера в группе.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  assignGroupPlaces,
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

test("зачёт по году рождения считает места в своём году", () => {
  const places = assignGroupPlaces(
    [
      athlete("young1", 300, "m", 2012),
      athlete("old1", 280, "m", 2011),
      athlete("young2", 200, "f", 2012),
      athlete("old2", 150, "m", 2011),
    ],
    "year",
  );
  assert.deepEqual(places.get("young1"), { key: "2012", label: "2012 год", place: 1, total: 2 });
  assert.equal(places.get("old1")?.place, 1);
  assert.equal(places.get("young2")?.place, 2);
  assert.equal(places.get("old2")?.place, 2);
});

test("пустой пол и год попадают в отдельную группу", () => {
  const gender = assignGroupPlaces([athlete("x", 100, ""), athlete("y", 90, "m")], "gender");
  assert.equal(gender.get("x")?.label, "Пол не указан");
  assert.equal(gender.get("x")?.place, 1);

  const year = assignGroupPlaces([athlete("x", 100, "m", null)], "year");
  assert.equal(year.get("x")?.label, "Год не указан");
  assert.equal(year.get("x")?.place, 1);
});

test("неизвестный параметр зачёта — общий список", () => {
  assert.equal(parseRatingScope("gender"), "gender");
  assert.equal(parseRatingScope("year"), "year");
  assert.equal(parseRatingScope("club"), "overall");
  assert.equal(parseRatingScope(""), "overall");
  assert.equal(groupLabel("", "overall"), "Общий зачёт");
});
