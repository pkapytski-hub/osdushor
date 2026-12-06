// «Группы + стыковые матчи»: после групп каждый играет с занявшим то же место
// в другой группе. Проверяем, что пары собираются по местам, а итоговые места
// идут подряд: победитель стыка за 1–2 места — первый, проигравший — второй.

import assert from "node:assert/strict";
import { test } from "node:test";

import { applyScore, computePlaces, createDraft, draftFinished } from "../worker/lib/stages.ts";
import { crossGroupSizes, crossGroupTitle, crossPlaceRanges, crossTiers } from "../worker/lib/stages.ts";

function participants(size: number) {
  return Array.from({ length: size }, (_, index) => ({
    athlete_id: `p${index + 1}`,
    full_name: `p${index + 1}`,
    rating: 100 - index * 10,
  }));
}

/** Доигрывает этап: в каждой паре выигрывает первый. */
function playAll(draft: ReturnType<typeof createDraft>, stageIndex: number) {
  let next = draft;
  for (const match of draft.stages[stageIndex].matches) {
    next = applyScore(next, match.id, 3, 0);
  }
  return next;
}

test("стыковые группы собираются по равным местам", () => {
  const tiers = crossTiers([
    { groupNo: 1, rows: ["a1", "a2", "a3"] },
    { groupNo: 2, rows: ["b1", "b2", "b3"] },
    { groupNo: 3, rows: ["c1", "c2"] },
  ]);

  assert.deepEqual(
    tiers.map((tier) => tier.map((item) => item.row)),
    [
      ["a1", "b1", "c1"],
      ["a2", "b2", "c2"],
      ["a3", "b3"],
    ],
  );
});

test("подписи и размеры стыковых групп", () => {
  assert.deepEqual(crossPlaceRanges([2, 2, 1]), [
    [1, 2],
    [3, 4],
    [5, 5],
  ]);
  assert.equal(crossGroupTitle(1, 2), "Стыковые за 1–2 места");
  assert.equal(crossGroupTitle(5, 5), "Стыковые за 5 место");
  assert.deepEqual(crossGroupSizes([4, 4]), [2, 2, 2, 2]);
  assert.deepEqual(crossGroupSizes([5, 4]), [2, 2, 2, 2, 1]);
});

test("«Группы + стыковые матчи»: 8 участников — пары по местам, места подряд", () => {
  let draft = createDraft("groups_cross", participants(8), 5);
  assert.equal(draft.stages.length, 1, "второго этапа до конца групп нет");
  assert.equal(draft.stages[0].matches.length, 12, "две группы по четыре — 12 встреч");

  draft = playAll(draft, 0);
  assert.equal(draft.stages.length, 2, "после групп идут стыковые матчи");
  const cross = draft.stages[1];
  assert.deepEqual(
    [1, 2, 3, 4].map((no) => cross.groups.find((group) => group.no === no)?.title),
    ["Стыковые за 1–2 места", "Стыковые за 3–4 места", "Стыковые за 5–6 места", "Стыковые за 7–8 места"],
  );
  assert.equal(cross.matches.length, 4, "по одной встрече за место");

  draft = playAll(draft, 1);
  assert.equal(draftFinished(draft), true);
  const places = computePlaces(draft);
  assert.deepEqual(
    places.map((place) => place.place).sort((a, b) => a - b),
    [1, 2, 3, 4, 5, 6, 7, 8],
  );
  // В каждой стыковой группе победитель получает нечётное место, проигравший — следующее.
  for (const no of [1, 2, 3, 4]) {
    const rows = places
      .filter((place) => place.note === crossGroupTitle(no * 2 - 1, no * 2))
      .sort((a, b) => a.place - b.place);
    assert.deepEqual(
      rows.map((row) => row.place),
      [no * 2 - 1, no * 2],
      `стыковая группа ${no} разыгрывает свои места`,
    );
  }
});

test("«Группы + стыковые матчи»: 9 участников — группы 5 и 4, стык из одного человека", () => {
  let draft = createDraft("groups_cross", participants(9), 5);
  assert.equal(draft.stages[0].matches.length, 10 + 6, "5 и 4 человека в группах");

  draft = playAll(draft, 0);
  const cross = draft.stages[1];
  const sizes = cross.groups.map(
    (group) => cross.entries.filter((entry) => entry.group_no === group.no).length,
  );
  assert.deepEqual(sizes, [2, 2, 2, 2, 1], "последняя стыковая группа — из одного человека");
  assert.equal(cross.matches.length, 4, "одиночная группа не играет");

  draft = playAll(draft, 1);
  assert.equal(draftFinished(draft), true);
  assert.deepEqual(
    computePlaces(draft)
      .map((place) => place.place)
      .sort((a, b) => a - b),
    [1, 2, 3, 4, 5, 6, 7, 8, 9],
  );
});

test("«Группы + стыковые матчи»: одна группа — стыковых матчей нет", () => {
  let draft = createDraft("groups_cross", participants(5), 5);
  draft = playAll(draft, 0);
  assert.equal(draft.stages.length, 1, "стыковать нечего");
  assert.deepEqual(
    computePlaces(draft)
      .map((place) => place.place)
      .sort((a, b) => a - b),
    [1, 2, 3, 4, 5],
  );
});
