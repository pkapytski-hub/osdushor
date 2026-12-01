// Двойная олимпийская система: worker/lib/events.ts. Модуль чистый, база не нужна.
//
// Проверяем то, что видно только на живом турнире: проигравший один раз играет
// дальше в нижней сетке, чемпионом можно стать оттуда, гранд-финал получает
// решающую встречу, свободные места не дают встреч, а места не теряются.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DOUBLE_SECTION_NO,
  doubleEliminationPlan,
  doubleRoundLabel,
  type DoublePlanMatch,
  type DrawnEntrant,
  type ExistingBracketMatch,
} from "../worker/lib/events.ts";

/** Состав по посеву: p1 — сильнейший. */
function field(count: number): DrawnEntrant[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index + 1}`,
    name: `Игрок ${index + 1}`,
    rating: 100 - index,
    group_no: 1,
    seed: index + 1,
  }));
}

function sameNode(row: ExistingBracketMatch, match: DoublePlanMatch): boolean {
  return (
    row.group_no === DOUBLE_SECTION_NO[match.section] &&
    row.round === match.round &&
    row.slot === match.slot
  );
}

function rowOf(match: DoublePlanMatch, aWins: boolean, id: string): ExistingBracketMatch {
  return {
    id,
    group_no: DOUBLE_SECTION_NO[match.section],
    round: match.round,
    slot: match.slot,
    place_from: null,
    place_to: null,
    a: match.a,
    b: match.b,
    sets_a: aWins ? 3 : 0,
    sets_b: aWins ? 0 : 3,
  };
}

/** Сильнейший по посеву выигрывает, если правило не заменено. */
function stronger(entries: DrawnEntrant[]) {
  const seed = new Map(entries.map((entry) => [entry.id, entry.seed]));
  return (match: DoublePlanMatch): "a" | "b" =>
    (seed.get(match.a) ?? 999) <= (seed.get(match.b) ?? 999) ? "a" : "b";
}

/** Достраивает турнир до конца: берёт первую встречу без счёта и записывает исход. */
function playAll(
  entries: DrawnEntrant[],
  choose: (match: DoublePlanMatch) => "a" | "b" = stronger(entries),
) {
  const results: ExistingBracketMatch[] = [];
  for (let step = 0; step < 500; step += 1) {
    const plan = doubleEliminationPlan(entries, results);
    const next = plan.matches.find((match) => !results.some((row) => sameNode(row, match)));
    if (!next) break;
    results.push(rowOf(next, choose(next) === "a", `m${results.length + 1}`));
  }
  return { results, plan: doubleEliminationPlan(entries, results) };
}

function lossesOf(results: ExistingBracketMatch[]): Map<string, number> {
  const losses = new Map<string, number>();
  for (const row of results) {
    if (!row.a || !row.b || row.sets_a === null || row.sets_b === null) continue;
    const loser = row.sets_a > row.sets_b ? row.b : row.a;
    losses.set(loser, (losses.get(loser) ?? 0) + 1);
  }
  return losses;
}

test("двойная сетка на восемь: 14 встреч, ни у кого больше двух поражений", () => {
  const entries = field(8);
  const { results, plan } = playAll(entries);

  assert.equal(results.length, 14, "на 8 участников двойная сетка играет 2n−2 встреч");
  const losses = lossesOf(results);
  for (const entry of entries) {
    assert.ok((losses.get(entry.id) ?? 0) <= 2, `${entry.id} выбыл раньше второго поражения`);
  }
  assert.equal(losses.get("p1") ?? 0, 0, "чемпион прошёл без поражений");
  assert.equal(plan.places.get("p1"), 1);
  assert.equal(plan.places.get("p2"), 2);
  assert.equal(plan.places.size, 8, "места получили все участники");
  assert.deepEqual(
    [...plan.places.values()].sort((a, b) => a - b),
    [1, 2, 3, 4, 5, 5, 7, 7],
    "выбывшие в одном круге делят места",
  );
});

test("проигравший в верхней сетке продолжает играть в нижней", () => {
  const entries = field(8);
  const { results } = playAll(entries);

  const firstUpper = results.find(
    (row) => row.group_no === DOUBLE_SECTION_NO.upper && row.round === 1 && row.slot === 1,
  );
  assert.ok(firstUpper?.a && firstUpper.b);
  const loser = (firstUpper.sets_a ?? 0) > (firstUpper.sets_b ?? 0) ? firstUpper.b : firstUpper.a;
  const lower = results.filter(
    (row) =>
      row.group_no === DOUBLE_SECTION_NO.lower &&
      (row.a === loser || row.b === loser),
  );
  assert.ok(lower.length > 0, "проигравший первый круг верхней сетки попал в нижнюю");
  assert.ok(lower[0].round >= 1);
});

test("нижний может стать чемпионом: гранд-финал и решающая встреча", () => {
  const entries = field(8);
  const base = stronger(entries);
  let firstFinalWinner: "a" | "b" | null = null;
  const { results, plan } = playAll(entries, (match) => {
    if (match.section === "final") {
      // Сначала нижний (сторона b) обыгрывает верхнего, затем выигрывает решающую:
      // в решающей встрече стороны меняются, поэтому там побеждает a.
      if (match.round === 1) {
        firstFinalWinner = "b";
        return "b";
      }
      return "a";
    }
    return base(match);
  });

  assert.equal(firstFinalWinner, "b");
  assert.equal(results.length, 15, "решающая встреча добавляет одну игру");
  const reset = plan.matches.filter((match) => match.section === "final" && match.round === 2);
  assert.equal(reset.length, 1, "решающая встреча появилась");
  assert.ok(
    plan.rounds.some((round) => round.section === "final" && round.round === 2),
    "схема показывает решающую встречу",
  );

  const champion = [...plan.places.entries()].find(([, place]) => place === 1)?.[0];
  assert.ok(champion, "чемпион определён");
  assert.equal(lossesOf(results).get(champion) ?? 0, 1, "чемпион из нижней сетки имеет одно поражение");
});

test("решающая встреча не появляется, если верхний выиграл финал", () => {
  const entries = field(8);
  const { plan } = playAll(entries);
  assert.equal(
    plan.matches.filter((match) => match.section === "final" && match.round === 2).length,
    0,
  );
  assert.equal(
    plan.rounds.some((round) => round.section === "final" && round.round === 2),
    false,
  );
});

test("свободные места: 5, 6, 7 и 9 участников доигрываются до мест", () => {
  for (const count of [5, 6, 7, 9]) {
    const entries = field(count);
    const { results, plan } = playAll(entries);
    assert.equal(plan.places.size, count, `${count} участников: места есть у всех`);
    assert.equal(plan.places.get("p1"), 1, `${count} участников: сильнейший первый`);
    assert.equal(plan.places.get("p2"), 2, `${count} участников: второй посев второй`);
    for (const match of results) {
      assert.notEqual(match.a, match.b, "участник не играет сам с собой");
    }
    for (const entry of entries) {
      assert.ok(
        results.some((row) => row.a === entry.id || row.b === entry.id),
        `${entry.id} провёл хотя бы одну встречу`,
      );
    }
    // Встреч в двойной сетке не больше 2n−2 (плюс решающая — 2n−1).
    assert.ok(results.length <= 2 * count - 1, `${count} участников: встреч не больше 2n−1`);
  }
});

test("схема строится заранее: все круги, включая финалы", () => {
  const plan = doubleEliminationPlan(field(8), []);
  const labels = plan.rounds.map((round) => round.label);

  assert.deepEqual(labels, [
    "1/4 финала верхней сетки",
    "1-й круг нижней сетки",
    "1/2 финала верхней сетки",
    "2-й круг нижней сетки",
    "3-й круг нижней сетки",
    "Финал верхней сетки",
    "Финал нижней сетки",
    "Гранд-финал",
  ]);
  assert.equal(plan.size, 8);
  assert.equal(plan.matches.length, 4, "пока известен только первый круг верхней сетки");
});

test("двойная сетка на двоих — один финал", () => {
  const entries = field(2);
  const plan = doubleEliminationPlan(entries, []);
  assert.equal(plan.matches.length, 1);
  assert.equal(plan.rounds.length, 1);
  assert.equal(plan.rounds[0].label, "Финал");
  assert.equal(doubleRoundLabel("final", 2, 3), "Гранд-финал, решающая встреча");
});

test("исправление счёта в верхней сетке пересобирает нижнюю", () => {
  const entries = field(8);
  const { results } = playAll(entries);
  const before = doubleEliminationPlan(entries, results);
  const lowerBefore = before.matches.find((match) => match.section === "lower" && match.round === 1);
  assert.ok(lowerBefore);

  // Меняем исход первой встречи верхней сетки: вместо сильнейшего проходит восьмой.
  const changed = results.map((row) =>
    row.group_no === DOUBLE_SECTION_NO.upper && row.round === 1 && row.slot === 1
      ? { ...row, sets_a: 0, sets_b: 3 }
      : row,
  );
  const after = doubleEliminationPlan(entries, changed);
  const lowerAfter = after.matches.find((match) => match.section === "lower" && match.round === 1);
  assert.ok(lowerAfter);
  assert.notDeepEqual(
    [lowerBefore.a, lowerBefore.b],
    [lowerAfter.a, lowerAfter.b],
    "пара нижней сетки пересобрана под новый результат",
  );
  const stale = after.matches.some(
    (match) => match.a === lowerBefore.a && match.b === lowerBefore.b && match.section === "lower",
  );
  assert.equal(stale, false, "старая пара нижней сетки не осталась в плане");
});
