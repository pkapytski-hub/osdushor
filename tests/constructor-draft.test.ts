// Турнир, собранный в разделе «Соревнования», в конструкторе приходит без
// этапов. syncDraft не должен на нём падать: раньше он читал предыдущий этап
// у пустого массива и ронял запрос конструктора с ошибкой 500.
//
// Второй тест — крайний случай «Группы + финальные группы»: группа одна,
// выходит один человек, и турнир всё равно должен дойти до итогов.

import assert from "node:assert/strict";
import { test } from "node:test";

import { applyScore, computePlaces, createDraft, draftFinished, syncDraft } from "../worker/lib/stages.ts";

test("черновик без этапов возвращается как есть", () => {
  const draft = syncDraft({ scheme_id: "round_robin", best_of: 5, stages: [] });

  assert.deepEqual(draft.stages, []);
  assert.equal(draft.scheme_id, "round_robin");
  assert.equal(draft.best_of, 5);
});

// 5, 6 и 7 человек — по правилам школы это одна группа (planGroupSizes).
// Из неё выходит один человек — второй этап собрать не из кого, поэтому
// финалов будет 2, но играть их некому.
for (const size of [5, 6, 7]) {
  test(`«Группы + финальные группы»: одна группа из ${size} и выход 1 — турнир доигран`, () => {
    const participants = Array.from({ length: size }, (_, index) => ({
      athlete_id: `p${index + 1}`,
      full_name: `p${index + 1}`,
      rating: 100 - index * 10,
    }));
    let draft = createDraft("groups_final_groups", participants, 5, 0, { advance: 1, finals: 2 });

    const matches = (size * (size - 1)) / 2;
    // Столько встреч даёт круговая в одной группе: если участников разложат
    // по двум группам, встреч будет меньше и проверка упадёт.
    assert.equal(draft.stages[0].matches.length, matches, `круговая на ${size} — ${matches} встреч`);

    // Первый в паре всегда выигрывает — доигрываем группу целиком.
    for (const match of draft.stages[0].matches) {
      draft = applyScore(draft, match.id, 3, 0);
    }

    assert.equal(draft.stages.length, 1, "второй этап не строится: вышел один человек");
    assert.equal(draftFinished(draft), true, "турнир можно подвести итоги");

    const places = computePlaces(draft)
      .map((place) => place.place)
      .sort((a, b) => a - b);
    assert.deepEqual(
      places,
      Array.from({ length: size }, (_, index) => index + 1),
      `места идут 1–${size} без пропусков`,
    );
  });
}
