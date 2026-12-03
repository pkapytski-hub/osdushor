// Турнир, собранный в разделе «Соревнования», в конструкторе приходит без
// этапов. syncDraft не должен на нём падать: раньше он читал предыдущий этап
// у пустого массива и ронял запрос конструктора с ошибкой 500.
//
// Дальше — «Группы + финальные группы»: место в группе решает, в какой финал
// человек попадёт. Первые места групп играют в финале А, следующие — в финале Б,
// так что все места разыгрываются в финальных группах.

import assert from "node:assert/strict";
import { test } from "node:test";

import { applyScore, computePlaces, createDraft, draftFinished, syncDraft } from "../worker/lib/stages.ts";

function participants(size: number) {
  return Array.from({ length: size }, (_, index) => ({
    athlete_id: `p${index + 1}`,
    full_name: `p${index + 1}`,
    rating: 100 - index * 10,
  }));
}

/** Места без пропусков: 1, 2, 3 … N. */
function placesCover(size: number) {
  return Array.from({ length: size }, (_, index) => index + 1);
}

test("черновик без этапов возвращается как есть", () => {
  const draft = syncDraft({ scheme_id: "round_robin", best_of: 5, stages: [] });

  assert.deepEqual(draft.stages, []);
  assert.equal(draft.scheme_id, "round_robin");
  assert.equal(draft.best_of, 5);
});

// Схема «Группы + финальные группы» с выходом один человек и двумя финалами.
// Одна группа: первый и второй играют финал из двух — больше людей нет.
// 8 и 9 делятся на две группы: первые места — финал А, вторые — финал Б,
// в каждом по двое.
const CASES = [
  { size: 5, groups: [5], finals: [2] },
  { size: 6, groups: [6], finals: [2] },
  { size: 7, groups: [7], finals: [2] },
  { size: 8, groups: [4, 4], finals: [2, 2] },
  { size: 9, groups: [5, 4], finals: [2, 2] },
] as const;

for (const { size, groups, finals } of CASES) {
  test(`«Группы + финальные группы»: ${size} участников и выход 1 — турнир доигран`, () => {
    let draft = createDraft("groups_final_groups", participants(size), 5, 0, {
      advance: 1,
      finals: 2,
    });

    const stage = draft.stages[0];
    const drawn = groups.map(
      (_, index) => stage.entries.filter((entry) => entry.group_no === index + 1).length,
    );
    assert.deepEqual(drawn, [...groups], "участники разложены по группам");
    // Круговая в каждой группе: если участников разложат иначе, встреч будет другое число.
    const matches = groups.reduce((sum, count) => sum + (count * (count - 1)) / 2, 0);
    assert.equal(stage.matches.length, matches, `встреч в группах — ${matches}`);

    // Первый в паре всегда выигрывает — доигрываем этапы по порядку.
    for (let index = 0; index < draft.stages.length; index += 1) {
      for (const match of draft.stages[index].matches) {
        draft = applyScore(draft, match.id, 3, 0);
      }
    }

    assert.equal(draft.stages.length, 2, "после групп идут финальные группы");
    const sizes = finals.map(
      (_, index) =>
        draft.stages[1].entries.filter((entry) => entry.group_no === index + 1).length,
    );
    assert.deepEqual(sizes, [...finals], "место в группе решает, в какой финал человек попадёт");
    assert.equal(draftFinished(draft), true, "турнир можно подвести итоги");

    const places = computePlaces(draft)
      .map((place) => place.place)
      .sort((a, b) => a - b);
    assert.deepEqual(places, placesCover(size), `места идут 1–${size} без пропусков`);
  });
}

test("«Группы + финальные группы»: первые места разыгрывают места 1–4", () => {
  let draft = createDraft("groups_final_groups", participants(8), 5, 0, {
    advance: 2,
    finals: 2,
  });

  for (let index = 0; index < draft.stages.length; index += 1) {
    for (const match of draft.stages[index].matches) {
      draft = applyScore(draft, match.id, 3, 0);
    }
  }

  const finals = draft.stages[1];
  assert.deepEqual(
    [1, 2].map((no) => finals.entries.filter((entry) => entry.group_no === no).length),
    [4, 4],
    "в каждом финале по четыре человека",
  );

  const places = computePlaces(draft);
  const top = places
    .filter((place) => finals.entries.some((entry) => entry.athlete_id === place.athlete_id && entry.group_no === 1))
    .map((place) => place.place)
    .sort((a, b) => a - b);
  assert.deepEqual(top, [1, 2, 3, 4], "финал А разыгрывает места 1–4");
  assert.deepEqual(
    places
      .map((place) => place.place)
      .sort((a, b) => a - b),
    placesCover(8),
  );
});
