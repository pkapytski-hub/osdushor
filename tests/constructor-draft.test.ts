// Турнир, собранный в разделе «Соревнования», в конструкторе приходит без
// этапов. syncDraft не должен на нём падать: раньше он читал предыдущий этап
// у пустого массива и ронял запрос конструктора с ошибкой 500.
//
// Дальше — крайний случай «Группы + финальные группы» с выходом один человек:
// группа одна (турнир всё равно должен дойти до итогов) и группа делится на две
// (победители играют финальную группу из двух).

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

// Схема «Группы + финальные группы» с выходом один человек. Группы 5–7 дают
// одну группу: второй этап собрать не из кого, турнир завершается по таблице.
// 8 и 9 делятся на две группы: их победители играют финальную группу из двух.
const CASES = [
  { size: 5, groups: [5], finalEntries: 0 },
  { size: 6, groups: [6], finalEntries: 0 },
  { size: 7, groups: [7], finalEntries: 0 },
  { size: 8, groups: [4, 4], finalEntries: 2 },
  { size: 9, groups: [5, 4], finalEntries: 2 },
] as const;

for (const { size, groups, finalEntries } of CASES) {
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

    assert.equal(draft.stages.length, finalEntries > 0 ? 2 : 1);
    if (finalEntries > 0) {
      assert.equal(draft.stages[1].entries.length, finalEntries, "в финале — победители групп");
    }
    assert.equal(draftFinished(draft), true, "турнир можно подвести итоги");

    const places = computePlaces(draft)
      .map((place) => place.place)
      .sort((a, b) => a - b);
    assert.deepEqual(places, placesCover(size), `места идут 1–${size} без пропусков`);
  });
}
