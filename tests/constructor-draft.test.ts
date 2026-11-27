// Турнир, собранный в разделе «Соревнования», в конструкторе приходит без
// этапов. syncDraft не должен на нём падать: раньше он читал предыдущий этап
// у пустого массива и ронял запрос конструктора с ошибкой 500.

import assert from "node:assert/strict";
import { test } from "node:test";

import { syncDraft } from "../worker/lib/stages.ts";

test("черновик без этапов возвращается как есть", () => {
  const draft = syncDraft({ scheme_id: "round_robin", best_of: 5, stages: [] });

  assert.deepEqual(draft.stages, []);
  assert.equal(draft.scheme_id, "round_robin");
  assert.equal(draft.best_of, 5);
});
