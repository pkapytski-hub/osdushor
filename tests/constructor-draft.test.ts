// Турнир, собранный в разделе «Соревнования», в конструкторе приходит без
// этапов. syncDraft не должен на нём падать: раньше он читал предыдущий этап
// у пустого массива и ронял запрос конструктора с ошибкой 500.

import assert from "node:assert/strict";
import { test } from "node:test";

import { applyScore, computePlaces, createDraft, draftFinished, syncDraft } from "../worker/lib/stages.ts";

test("черновик без этапов возвращается как есть", () => {
  const draft = syncDraft({ scheme_id: "round_robin", best_of: 5, stages: [] });

  assert.deepEqual(draft.stages, []);
  assert.equal(draft.scheme_id, "round_robin");
  assert.equal(draft.best_of, 5);
});

test("«Группы + финальные группы»: одна группа и выход 1 — турнир доигран", () => {
  const participants = [100, 80, 60, 40, 20].map((rating, index) => ({
    athlete_id: `p${index + 1}`,
    full_name: `p${index + 1}`,
    rating,
  }));
  // Пятеро дают одну группу, из неё выходит один человек — второй этап
  // собрать не из кого, поэтому финалов будет 2, но играть их некому.
  let draft = createDraft("groups_final_groups", participants, 5, 0, { advance: 1, finals: 2 });

  assert.equal(draft.stages.length, 1, "группа одна");
  assert.equal(draft.stages[0].matches.length, 10, "круговая на пятерых — 10 встреч");

  // Первый в паре всегда выигрывает — доигрываем группу целиком.
  for (const match of draft.stages[0].matches) {
    draft = applyScore(draft, match.id, 3, 0);
  }

  assert.equal(draft.stages.length, 1, "второй этап не строится: вышел один человек");
  assert.equal(draftFinished(draft), true, "турнир можно подвести итоги");

  const places = computePlaces(draft)
    .map((place) => place.place)
    .sort((a, b) => a - b);
  assert.deepEqual(places, [1, 2, 3, 4, 5], "места идут 1–5 без пропусков");
});
