// Дамп из wrangler d1 export нельзя развернуть как есть: таблицы идут в
// порядке sqlite_master, и строка со ссылкой на ещё не созданную таблицу
// роняет восстановление. Проверяем, что перестановка ставит родителей вперёд.

import assert from "node:assert/strict";
import { test } from "node:test";

import { orderForRestore } from "../scripts/lib/order-dump.mjs";

const dump = [
  "PRAGMA defer_foreign_keys=TRUE;",
  "CREATE TABLE sessions (",
  "  token TEXT PRIMARY KEY,",
  "  staff_id TEXT REFERENCES staff(id)",
  ");",
  "INSERT INTO \"sessions\" (\"token\",\"staff_id\") VALUES('t1','s1');",
  "CREATE TABLE staff (",
  "  id TEXT PRIMARY KEY",
  ");",
  "INSERT INTO \"staff\" (\"id\") VALUES('s1');",
  "CREATE TABLE tournament_matches (",
  "  id TEXT PRIMARY KEY,",
  "  player_a TEXT NOT NULL REFERENCES athletes(id)",
  ");",
  "INSERT INTO \"tournament_matches\" (\"id\",\"player_a\") VALUES('m1','a1');",
  "CREATE TABLE athletes (",
  "  id TEXT PRIMARY KEY",
  ");",
  "INSERT INTO \"athletes\" (\"id\") VALUES('a1');",
  "CREATE INDEX idx_matches ON tournament_matches(player_a);",
].join("\n");

test("родительская таблица идёт раньше дочерней", () => {
  const result = orderForRestore(dump);

  assert.ok(
    result.indexOf("CREATE TABLE staff") < result.indexOf("CREATE TABLE sessions"),
    "staff должна создаваться раньше sessions",
  );
  assert.ok(
    result.indexOf("CREATE TABLE athletes") < result.indexOf("CREATE TABLE tournament_matches"),
    "athletes должна создаваться раньше tournament_matches",
  );
  // Строки едут вместе со своей таблицей, иначе вставка уйдёт не туда.
  for (const table of ["staff", "sessions", "athletes", "tournament_matches"]) {
    const create = result.indexOf(`CREATE TABLE ${table} `);
    const insert = result.indexOf(`INSERT INTO "${table}"`);
    assert.ok(create >= 0 && insert > create, `строки ${table} должны идти после её CREATE`);
  }
});

test("индексы остаются в конце, ничего не теряется", () => {
  const result = orderForRestore(dump);

  assert.ok(result.trimEnd().endsWith("CREATE INDEX idx_matches ON tournament_matches(player_a);"));
  assert.equal(result.split("INSERT INTO").length - 1, 4, "все строки на месте");
  assert.ok(result.startsWith("PRAGMA defer_foreign_keys=TRUE;"), "служебные строки остаются сверху");
});
