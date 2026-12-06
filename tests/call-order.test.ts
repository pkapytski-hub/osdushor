// Очередь вызова встреч: src/lib/call-order.ts. Функция чистая, база не нужна.
//
// Проверяем главное правило: встреча встаёт в очередь, когда оба участника
// свободны, а вызванная без счёта пара держит своих игроков до результата.

import assert from "node:assert/strict";
import { test } from "node:test";

import { callQueue } from "../src/lib/call-order.ts";

type Row = {
  id: string;
  entrant_a: string | null;
  entrant_b: string | null;
  sets_a: number | null;
  sets_b: number | null;
  called_at: string | null;
};

function match(id: string, a: string, b: string, extra: Partial<Row> = {}): Row {
  return { id, entrant_a: a, entrant_b: b, sets_a: null, sets_b: null, called_at: null, ...extra };
}

test("вызванная встреча идёт первой, а её участники — только во второй волне", () => {
  const queue = callQueue([
    match("1", "p1", "p2", { called_at: "2026-05-16T10:00" }),
    match("2", "p1", "p3"),
    match("3", "p2", "p3"),
    match("4", "p4", "p5"),
  ]);
  assert.deepEqual(
    queue.onTable.map((item) => item.id),
    ["1"],
    "вызванная встреча — на столе",
  );
  assert.deepEqual(
    queue.queue.map((item) => item.id),
    ["4", "2", "3"],
    "свободная пара вызывается раньше тех, кто ещё играет",
  );
});

test("без вызовов порядок волн не меняется", () => {
  const queue = callQueue([match("1", "p1", "p2"), match("2", "p3", "p4"), match("3", "p1", "p3")]);
  assert.deepEqual(
    queue.queue.map((item) => item.id),
    ["1", "2", "3"],
    "первая волна берёт две встречи, вторая — оставшуюся",
  );
});

test("в волне участник играет не больше одной встречи", () => {
  const queue = callQueue([match("1", "p1", "p2"), match("2", "p1", "p3")]);
  assert.equal(queue.queue.length, 2);
  assert.deepEqual(queue.onTable, []);
});

test("сыгранные встречи уходят в конец и не держат участников", () => {
  const queue = callQueue([
    match("1", "p1", "p2", { sets_a: 3, sets_b: 1 }),
    match("2", "p1", "p3"),
  ]);
  assert.deepEqual(
    queue.played.map((item) => item.id),
    ["1"],
  );
  assert.deepEqual(
    queue.queue.map((item) => item.id),
    ["2"],
    "после счёта участник снова свободен",
  );
});

test("если все на столе, очередь всё равно заполняется", () => {
  const queue = callQueue([
    match("1", "p1", "p2", { called_at: "2026-05-16T10:00" }),
    match("2", "p3", "p4", { called_at: "2026-05-16T10:00" }),
  ]);
  assert.equal(queue.onTable.length, 2);
  assert.deepEqual(queue.queue, [], "встреч без вызова нет");
});
