// Неявка в группе: победитель получает 2 очка, неявившийся — 0, а партии
// записываются как 3:0. Считает это groupStandings из worker/lib/events.ts.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  groupStandings,
  walkoverLabel,
  type DrawnEntrant,
} from "../worker/lib/events.ts";

function drawn(id: string, seed: number): DrawnEntrant {
  return { id, name: id, rating: 100, group_no: 1, seed };
}

test("неявка приносит победителю 2 очка, а неявившемуся 0", () => {
  const table = groupStandings(
    [drawn("a", 1), drawn("b", 2), drawn("c", 3)],
    [
      // Второй не явился: партии 3:0, очки 2:0.
      { group_no: 1, a: "a", b: "b", sets_a: 3, sets_b: 0, walkover_side: "b" },
      { group_no: 1, a: "c", b: "b", sets_a: 3, sets_b: 0 },
    ],
    1,
  );
  const rows = new Map(table.map((row) => [row.athlete_id, row]));
  assert.equal(rows.get("a")?.points, 2);
  assert.equal(rows.get("b")?.points, 1);
  assert.equal(rows.get("a")?.wins, 1);
  assert.equal(rows.get("b")?.losses, 2);
  assert.equal(rows.get("b")?.sets_against, 6);
});

test("неявка показывается как w:0 или 0:w", () => {
  assert.equal(walkoverLabel("b"), "w:0");
  assert.equal(walkoverLabel("a"), "0:w");
  assert.equal(walkoverLabel(null), null);
});
