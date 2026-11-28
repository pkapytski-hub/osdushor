// Жеребьёвка и построение сетки: worker/lib/events.ts и planBracket из
// worker/lib/tournament.ts. Модули чистые, база не нужна.
//
// Проверяем то, что видно только на живом турнире: посев по рейтингу, змейку
// по группам, круговой план при нечётном составе и свободные проходы в сетке,
// когда участников не хватает до степени двойки.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  bracketMatchPlan,
  bracketPlaces,
  bracketScheme,
  groupMatchPlan,
  placesComplete,
  blockGroups,
  seedOrder,
  sequentialGroups,
  snakeGroups,
  type DrawnEntrant,
  type DrawEntrant,
  type ExistingBracketMatch,
} from "../worker/lib/events.ts";
import {
  bracketSeatOrder,
  byeSeats,
  planBracket,
  type MatchInput,
  type ParticipantInput,
} from "../worker/lib/tournament.ts";
import { bracketRounds, createDraft } from "../worker/lib/stages.ts";

function entrant(id: string, rating: number): DrawEntrant {
  return { id, name: id, rating };
}

/** Участник уже в группе или в сетке: посев задаём явно. */
function drawn(id: string, rating: number, seed: number, groupNo = 1): DrawnEntrant {
  return { ...entrant(id, rating), group_no: groupNo, seed };
}

function participants(entries: DrawnEntrant[]): ParticipantInput[] {
  return [...entries]
    .sort((a, b) => a.seed - b.seed)
    .map((entry) => ({
      athlete_id: entry.id,
      full_name: entry.name,
      birth_year: null,
      league: null,
      group_no: entry.group_no ?? 1,
      seed: entry.seed,
      rating_before: entry.rating,
    }));
}

function playoff(entries: ExistingBracketMatch[]): MatchInput[] {
  return entries.map((match) => ({
    id: match.id,
    stage: "playoff",
    group_no: match.group_no,
    round: match.round,
    slot: match.slot,
    place_from: match.place_from,
    place_to: match.place_to,
    player_a: match.a ?? "",
    player_b: match.b ?? "",
    score_a: match.sets_a,
    score_b: match.sets_b,
  }));
}

/** Сильнейший по рейтингу всегда выигрывает — так сетка доигрывается целиком. */
function playAll(entries: DrawnEntrant[]): ExistingBracketMatch[] {
  const stored = new Map<string, ExistingBracketMatch>();
  const rating = new Map(entries.map((entry) => [entry.id, entry.rating]));
  for (let step = 0; step < 20; step += 1) {
    const planned = bracketMatchPlan(entries, [...stored.values()]);
    let added = 0;
    for (const match of planned) {
      const key = `${match.group_no}:${match.place_from}:${match.round}:${match.slot}`;
      if (stored.get(key)) continue;
      const aWins = (rating.get(match.a) ?? 0) >= (rating.get(match.b) ?? 0);
      stored.set(key, {
        id: key,
        group_no: match.group_no,
        round: match.round,
        slot: match.slot,
        place_from: match.place_from,
        place_to: match.place_to,
        a: match.a,
        b: match.b,
        sets_a: aWins ? 3 : 0,
        sets_b: aWins ? 0 : 3,
      });
      added += 1;
    }
    if (added === 0) break;
  }
  return [...stored.values()];
}

test("посев: сильнейший первый, при равном рейтинге решает имя", () => {
  const seeds = seedOrder([entrant("b", 90), entrant("c", 50), entrant("a", 50)]);

  assert.deepEqual(
    seeds.map((item) => [item.id, item.seed]),
    [
      ["b", 1],
      ["a", 2],
      ["c", 3],
    ],
  );
});

test("змейка: сильнейшие расходятся по группам, группы равны по силе", () => {
  const ratings = [100, 95, 90, 85, 80, 75, 70, 65];
  const entrants = ratings.map((rating, index) => entrant(`p${index + 1}`, rating));

  const groups = snakeGroups(entrants, 2);

  // Корзины идут змейкой: 1–2 слева направо, 3–4 справа налево и так далее.
  assert.deepEqual(
    ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"].map((id) => groups.get(id)),
    [1, 2, 2, 1, 1, 2, 2, 1],
  );
  const sums = [0, 0];
  for (const [id, group] of groups) sums[group - 1] += ratings[Number(id.slice(1)) - 1];
  assert.deepEqual(sums, [330, 330], "группы должны быть равны по сумме рейтингов");
});

test("змейка при нечётном числе участников: все расставлены, группы ровные", () => {
  const entrants = [100, 90, 80, 70, 60, 50, 40].map((rating, index) =>
    entrant(`p${index + 1}`, rating),
  );

  const groups = snakeGroups(entrants, 3);

  assert.equal(groups.size, 7, "каждый участник получает группу");
  // Седьмой участник — лишний в последней корзине: он уходит в первую группу.
  assert.deepEqual(
    [...groups.values()].sort((a, b) => a - b),
    [1, 1, 1, 2, 2, 3, 3],
  );
  assert.deepEqual(
    ["p1", "p2", "p3"].map((id) => groups.get(id)),
    [1, 2, 3],
    "три сильнейших должны оказаться в разных группах",
  );
});

test("режим «по порядку» ставит участников подряд, без змейки", () => {
  const entrants = [60, 50, 40, 30, 20, 10].map((rating, index) =>
    entrant(`p${index + 1}`, rating),
  );

  const groups = sequentialGroups(entrants, 2);

  assert.deepEqual(
    ["p1", "p2", "p3", "p4", "p5", "p6"].map((id) => groups.get(id)),
    [1, 2, 1, 2, 1, 2],
  );
});

test("посев по рейтингу: группы идут блоками от сильных к слабым", () => {
  const ratings = [1600, 1500, 1400, 1300, 1200, 1100, 1000, 900, 800, 700, 600, 500, 400, 300, 200, 100];
  const entrants = ratings.map((rating, index) => entrant(`p${index + 1}`, rating));

  const groups = blockGroups(entrants, 4);

  assert.deepEqual(
    ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9", "p10", "p11", "p12", "p13", "p14", "p15", "p16"].map(
      (id) => groups.get(id),
    ),
    [1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4],
  );
});

test("посев по рейтингу при неровном делении: группы отличаются на одного", () => {
  const entrants = [100, 90, 80, 70, 60, 50, 40, 30, 20, 10].map((rating, index) =>
    entrant(`p${index + 1}`, rating),
  );

  const groups = blockGroups(entrants, 3);
  const sizes = [1, 2, 3].map((group) => [...groups.values()].filter((no) => no === group).length);

  assert.equal(groups.size, 10, "каждый участник получает группу");
  assert.deepEqual(sizes, [4, 3, 3]);
});

test("полная схема сетки на 16: все круги, а не только первый", () => {
  const entries = Array.from({ length: 16 }, (_, index) => drawn(`p${index + 1}`, 1600 - index * 100, index + 1));

  const scheme = bracketScheme(entries, []);

  // Блоки: основная сетка 1–16, затем 9–16, 5–8, 13–16, 1–8 и остальные.
  // Всего в сетке на 16 мест 15 встреч и 15 кругов по блокам.
  assert.equal(scheme.rounds.length, 15);
  const main = scheme.rounds
    .filter((round) => round.place_from === 1)
    .sort((a, b) => a.round - b.round);
  assert.deepEqual(
    main.map((round) => [round.round, round.place_to, round.matches, round.label]),
    [
      [1, 16, 8, "1/8 финала"],
      [2, 8, 4, "1/4 финала"],
      [3, 4, 2, "1/2 финала"],
      [4, 2, 1, "Финал"],
    ],
  );
  // Пока встреч нет, номеров тоже нет: пары появятся после первых результатов.
  assert.equal(scheme.numbers.size, 0);

  // Первая встреча получает номер 1 — по нему список идёт в порядке игры.
  const opening = bracketMatchPlan(entries, [])[0];
  const withResult = bracketScheme(entries, [
    {
      id: "m1",
      group_no: opening.group_no,
      round: opening.round,
      slot: opening.slot,
      place_from: opening.place_from,
      place_to: opening.place_to,
      a: opening.a,
      b: opening.b,
      sets_a: 3,
      sets_b: 0,
    },
  ]);
  assert.equal(withResult.numbers.get("m1"), opening.number);
  assert.equal(opening.number, 1);
});

test("сетка конструктора: все круги и порядок встреч по номеру", () => {
  const participants = Array.from({ length: 16 }, (_, index) => ({
    athlete_id: `p${index + 1}`,
    full_name: `p${index + 1}`,
    rating: 1600 - index * 100,
  }));
  const draft = createDraft("bracket", participants);
  const rounds = bracketRounds(draft.stages[0], 1);

  // Схема отдаёт все 15 кругов блоков, а не только те, где уже есть встречи.
  assert.equal(rounds.length, 15);
  // Круги идут в порядке игры: первый круг основной сетки — раньше утешительных.
  const orders = rounds.map((round) => round.order);
  assert.deepEqual([...orders].sort((a, b) => a - b), orders);
  assert.equal(rounds[0].key, "1:1");

  const main = rounds
    .filter((round) => round.place_from === 1)
    .sort((a, b) => a.round - b.round);
  assert.deepEqual(
    main.map((round) => [round.round, round.planned, round.label]),
    [
      [1, 8, "1/8 финала"],
      [2, 4, "1/4 финала"],
      [3, 2, "1/2 финала"],
      [4, 1, "Финал"],
    ],
  );

  // Заведены пока только встречи первого круга: 8 пар на 16 человек.
  // Номера идут подряд в порядке игры, а будущие круги остаются пустыми.
  assert.equal(rounds[0].matches.length, 8);
  assert.deepEqual(
    rounds[0].matches.map((match) => match.number),
    [1, 2, 3, 4, 5, 6, 7, 8],
  );
  assert.ok(rounds.slice(1).every((round) => round.matches.length === 0));
  assert.ok(rounds.slice(1).every((round) => round.planned > 0));
});

test("группа с нечётным составом: каждый играет с каждым ровно раз", () => {
  const group = [1, 2, 3, 4, 5].map((seed) => drawn(`p${seed}`, 100 - seed * 10, seed));

  const plan = groupMatchPlan(group);

  // Пятеро играют по круговой: 5 × 4 / 2 = 10 встреч, у каждого по четыре.
  assert.equal(plan.length, 10);
  const pairs = new Set(plan.map((match) => [match.a, match.b].sort().join("-")));
  assert.equal(pairs.size, 10, "пары не должны повторяться");
  for (const seed of [1, 2, 3, 4, 5]) {
    assert.equal(
      plan.filter((match) => match.a === `p${seed}` || match.b === `p${seed}`).length,
      4,
    );
  }
});

test("группа из одного участника встреч не даёт", () => {
  const entries = [drawn("alone", 100, 1, 1), drawn("a", 80, 1, 2), drawn("b", 70, 2, 2)];

  const plan = groupMatchPlan(entries);

  assert.equal(plan.length, 1);
  assert.equal(plan[0].group_no, 2);
  assert.deepEqual([plan[0].a, plan[0].b], ["a", "b"]);
});

test("сетка на троих: сильнейший ждёт, играют второй с третьим", () => {
  const entries = [drawn("p1", 100, 1), drawn("p2", 90, 2), drawn("p3", 80, 3)];

  const plan = bracketMatchPlan(entries, []);

  assert.equal(plan.length, 1, "свободный проход не превращается во встречу");
  assert.deepEqual([plan[0].a, plan[0].b], ["p3", "p2"]);
  assert.deepEqual([plan[0].round, plan[0].place_from, plan[0].place_to], [1, 1, 3]);
});

test("сетка на пятерых: свободные проходы, затем полуфиналы", () => {
  const entries = [1, 2, 3, 4, 5].map((seed) => drawn(`p${seed}`, 110 - seed * 10, seed));

  const first = bracketMatchPlan(entries, []);
  // Свободный проход не превращается во встречу, но второй с третьим
  // встречаются уже в полуфинале: у них просто нет соперников в первом круге.
  assert.deepEqual(
    first.map((match) => [match.round, match.a, match.b]),
    [
      [1, "p5", "p4"],
      [2, "p3", "p2"],
    ],
  );

  const [opening] = first;
  const next = bracketMatchPlan(entries, [
    {
      id: "m1",
      group_no: 1,
      round: opening.round,
      slot: opening.slot,
      place_from: opening.place_from,
      place_to: opening.place_to,
      a: opening.a,
      b: opening.b,
      sets_a: 0,
      sets_b: 3,
    },
  ]);

  assert.deepEqual(
    next
      .filter((match) => match.round === 2)
      .map((match) => [match.a, match.b].join("-"))
      .sort(),
    ["p1-p4", "p3-p2"],
    "после встречи 4–5 собираются два полуфинала",
  );
});

test("доигранная сетка на пятерых расставляет всех с первого по пятое место", () => {
  const entries = [1, 2, 3, 4, 5].map((seed) => drawn(`p${seed}`, 110 - seed * 10, seed));

  const places = bracketPlaces(entries, playAll(entries));

  assert.equal(places.size, 5, "место должен получить каждый участник");
  // Третье место берёт тот, кто сильнее в встрече проигравших полуфиналы:
  // им становится p3, а p4 остаётся четвёртым.
  assert.deepEqual(
    ["p1", "p2", "p3", "p4", "p5"].map((id) => places.get(id)),
    [1, 2, 3, 4, 5],
  );
  assert.ok(placesComplete(entries, places));
});

test("смена счёта убирает устаревшую встречу и оставляет счёт у прежней", () => {
  const entries = [drawn("p1", 100, 1), drawn("p2", 90, 2), drawn("p3", 80, 3), drawn("p4", 70, 4)];
  const semi: ExistingBracketMatch = {
    id: "semi-1",
    group_no: 1,
    round: 1,
    slot: 1,
    place_from: 1,
    place_to: 4,
    a: "p1",
    b: "p4",
    sets_a: 3,
    sets_b: 0,
  };
  const other: ExistingBracketMatch = {
    id: "semi-2",
    group_no: 1,
    round: 1,
    slot: 2,
    place_from: 1,
    place_to: 4,
    a: "p2",
    b: "p3",
    sets_a: 3,
    sets_b: 0,
  };
  const final: ExistingBracketMatch = {
    id: "final-1",
    group_no: 1,
    round: 2,
    slot: 1,
    place_from: 1,
    place_to: 2,
    a: "p1",
    b: "p2",
    sets_a: null,
    sets_b: null,
  };

  const same = planBracket(participants(entries), playoff([semi, other, final]));
  assert.ok(
    same.matches.some((match) => match.id === "final-1"),
    "при том же счёте финал остаётся на месте",
  );

  // Исправили счёт первого полуфинала: в финал выходит p4, прежний финал устарел.
  const flipped = planBracket(participants(entries), playoff([{ ...semi, sets_a: 0, sets_b: 3 }, other, final]));
  assert.ok(flipped.remove.includes("final-1"));
  assert.ok(flipped.matches.some((match) => match.id === "semi-1"), "сама встреча со счётом остаётся");
  assert.ok(
    flipped.matches.some((match) => match.player_a === "p4" && match.player_b === "p2"),
    "финал должен собраться из новых соперников",
  );
});

// Таблица свободных мест: при нехватке участников свободными остаются места
// напротив сильнейших по посеву. Номера берутся из таблицы жеребьёвки — одна
// строка на число свободных мест, столбцы — сетки на 8, 16, 32 и 64 места.
const BYE_SEATS: Record<number, number[]> = {
  8: [2, 7, 6, 3],
  16: [2, 15, 10, 7, 6, 11, 14],
  32: [2, 31, 18, 15, 10, 23, 26, 7, 6, 27, 22, 11, 14, 19, 30],
  64: [
    2, 63, 34, 31, 18, 47, 50, 15, 10, 55, 42, 23, 26, 39, 58, 7, 6, 59, 38, 27, 22, 43, 54, 11,
    14, 51, 46, 19, 30, 35, 62,
  ],
};

test("порядок мест в сетке: сильнейший сверху, второй снизу", () => {
  assert.deepEqual(bracketSeatOrder(8), [1, 8, 5, 4, 3, 6, 7, 2]);
  assert.deepEqual(bracketSeatOrder(16), [1, 16, 9, 8, 5, 12, 13, 4, 3, 14, 11, 6, 7, 10, 15, 2]);
});

test("свободные места совпадают с таблицей жеребьёвки", () => {
  for (const [size, seats] of Object.entries(BYE_SEATS)) {
    const count = Number(size);
    for (let byes = 1; byes <= seats.length; byes += 1) {
      assert.deepEqual(
        byeSeats(count, byes),
        seats.slice(0, byes),
        `сетка на ${count} мест: ${byes} свободных`,
      );
    }
  }
});

test("сетка на восемь строится по таблице мест: 1–8, 5–4, 3–6, 7–2", () => {
  const entries = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) => drawn(`p${seed}`, 110 - seed * 10, seed));

  const plan = bracketMatchPlan(entries, []);

  assert.deepEqual(
    plan.map((match) => [match.round, match.a, match.b]),
    [
      [1, "p1", "p8"],
      [1, "p5", "p4"],
      [1, "p3", "p6"],
      [1, "p7", "p2"],
    ],
  );
});
