#!/usr/bin/env node
/**
 * Чистка базы спортсменов: оставляем только воспитанников школы.
 *
 *   node scripts/prune-athletes.mjs            # отчёт, база не меняется
 *   node scripts/prune-athletes.mjs --write    # применить к локальной базе
 *   node scripts/prune-athletes.mjs --write --remote   # рабочая база
 *
 * «Наши» — это записи из книги учащихся (есть группа), из базы Notion
 * (есть notion_id), участники турниров и соревнований школы, а также те,
 * у кого есть клубный рейтинг. Остальные строки — выгрузка рейтинга
 * федерации по всей Беларуси: их скрипт удаляет.
 *
 * Дубли ищутся по нормализованному ФИО и году рождения. Перед удалением
 * дубля все ссылки (турниры, встречи, история рейтинга, результаты)
 * переводятся на основную запись. Если обе записи уже играли в одном
 * турнире или встречаются друг с другом в одной встрече, пара остаётся
 * нетронутой и попадает в отчёт: такие случаи решает человек.
 *
 * Перед изменениями скрипт делает выгрузку базы в .wrangler/backup-*.sql.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const write = args.includes("--write");
const remote = args.includes("--remote");

const DB_NAME = "osdushor-db";
const WRANGLER_CLI = fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url));

function wrangler(extraArgs, { capture = false } = {}) {
  const result = spawnSync(process.execPath, [WRANGLER_CLI, "d1", "execute", DB_NAME, ...extraArgs], {
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
  });
  if (result.status !== 0) {
    const detail = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim().split("\n").slice(-8).join("\n");
    throw new Error(`wrangler завершился с кодом ${result.status ?? "?"}${detail ? `:\n${detail}` : ""}`);
  }
  return result.stdout ?? "";
}

function query(sql) {
  const output = wrangler([remote ? "--remote" : "--local", "--command", sql, "--json"], { capture: true });
  const start = output.indexOf("[");
  const end = output.lastIndexOf("]");
  if (start === -1 || end === -1) throw new Error("Не удалось разобрать ответ wrangler.");
  return JSON.parse(output.slice(start, end + 1))[0]?.results ?? [];
}

const quote = (value) => `'${String(value).replace(/'/g, "''")}'`;
const sqlValue = (value) => (value === null || value === undefined || value === "" ? "NULL" : quote(value));
const numberOrNull = (value) => (value === null || value === undefined ? null : Number(value));

const normalize = (value) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^a-zа-я0-9]+/gi, " ")
    .trim();

const yearOf = (row) => {
  if (row.birth_year) return Number(row.birth_year);
  const fromDate = String(row.birth_date ?? "").slice(0, 4);
  return fromDate ? Number(fromDate) : null;
};

console.log(`Читаю ${remote ? "рабочую" : "локальную"} базу…`);

// Схемы локальной и рабочей базы расходятся: миграции новее на локальной.
// Поэтому читаем только то, что реально есть, а остальное считаем пустым.
const tables = new Set(query("SELECT name FROM sqlite_master WHERE type='table'").map((row) => row.name));
const hasTable = (name) => tables.has(name);
const athleteColumns = new Set(query("PRAGMA table_info(athletes)").map((row) => row.name));
const hasColumn = (name) => athleteColumns.has(name);

const countFields = [
  ["tp", "tournament_participants"],
  ["se", "tournament_stage_entries"],
  ["ee", "event_entrants"],
  ["cr", "competition_results"],
  ["cm", "competition_matches"],
  ["rh", "rating_history"],
  ["rc", "rating_changes"],
  ["tpl", "tournament_places"],
];
const countExpr = countFields
  .map(([alias, table]) =>
    hasTable(table) ? `(SELECT COUNT(*) FROM ${table} x WHERE x.athlete_id = a.id) AS ${alias}` : `0 AS ${alias}`,
  )
  .join(",\n         ");

const extraFields = [
  "birth_date", "group_name", "notion_id", "rating", "rating_external", "rating_external_on",
  "sport_rank", "coach", "gender", "city", "last_name", "first_name", "is_archived", "needs_review",
];
const extraSelect = extraFields.map((field) => (hasColumn(field) ? `a.${field}` : `NULL AS ${field}`)).join(", ");

const rows = query(`
  SELECT a.id, a.full_name, a.birth_year,
         ${extraSelect},
         ${countExpr}
  FROM athletes a
`);

const played = (row) => row.tp + row.se + row.ee + row.cr + row.cm + row.rh + row.rc + row.tpl > 0;
const isSchool = (row) => Boolean(row.group_name) || Boolean(row.notion_id) || played(row) || Number(row.rating) > 0;

const school = rows.filter(isSchool);
const outsiders = rows.filter((row) => !isSchool(row));

console.log(`Всего записей: ${rows.length}`);
console.log(`Наших: ${school.length}`);
console.log(`Чужих (рейтинг федерации и прочее): ${outsiders.length}`);

// Дубли среди наших: одинаковое ФИО и год рождения.
const byPerson = new Map();
for (const row of school) {
  const year = yearOf(row);
  if (!year) continue;
  const key = `${normalize(row.full_name)}|${year}`;
  const list = byPerson.get(key) ?? [];
  list.push(row);
  byPerson.set(key, list);
}
const duplicateGroups = [...byPerson.values()].filter((list) => list.length > 1);
const duplicateExtras = duplicateGroups.reduce((sum, list) => sum + list.length - 1, 0);

console.log(`\nДубли (ФИО + год рождения): ${duplicateGroups.length} пар/групп, лишних записей ${duplicateExtras}.`);

// Кто с кем уже играл: нужен, чтобы не слить записи, которые встречались друг с другом.
const matches = [
  ...(hasTable("tournament_matches") ? query("SELECT player_a AS a, player_b AS b FROM tournament_matches") : []),
  ...(hasTable("tournament_stage_matches") ? query("SELECT player_a AS a, player_b AS b FROM tournament_stage_matches") : []),
];
const pairs = new Set();
for (const match of matches) {
  pairs.add(`${match.a}|${match.b}`);
  pairs.add(`${match.b}|${match.a}`);
}

const owners = {
  tp: hasTable("tournament_participants")
    ? query("SELECT athlete_id AS athlete, tournament_id AS owner FROM tournament_participants")
    : [],
  se: hasTable("tournament_stage_entries")
    ? query("SELECT athlete_id AS athlete, stage_id AS owner FROM tournament_stage_entries")
    : [],
  ee: hasTable("event_entrants")
    ? query("SELECT athlete_id AS athlete, event_id AS owner FROM event_entrants WHERE athlete_id IS NOT NULL")
    : [],
  em: hasTable("entrant_members")
    ? query("SELECT athlete_id AS athlete, entrant_id AS owner FROM entrant_members")
    : [],
};

function hasOwnershipConflict(group) {
  // Турниры и соревнования ссылаются на спортсмена напрямую (athlete_id), и
  // у участника турнира ключ (турнир + спортсмен). Две записи одного человека
  // в одном турнире слить нельзя: останется дубль участника.
  // Соревнования (event_*) устроены иначе: матчи и места ссылаются на заявку
  // (entrant), а не на спортсмена. Поэтому слияние там безопасно — заявок
  // останется две, как и было до слияния.
  for (const kind of ["tp", "se"]) {
    const seen = new Set();
    for (const row of group) {
      for (const item of owners[kind]) {
        if (item.athlete !== row.id) continue;
        const key = `${kind}|${item.owner}`;
        if (seen.has(key)) return `${kind}:${item.owner}`;
        seen.add(key);
      }
    }
  }
  for (const left of group) {
    for (const right of group) {
      if (left.id !== right.id && pairs.has(`${left.id}|${right.id}`)) {
        return `встреча:${left.full_name}`;
      }
    }
  }
  return null;
}

const score = (row) =>
  (row.tp + row.se + row.ee > 0 ? 40 : 0) +
  (row.cr + row.cm > 0 ? 20 : 0) +
  (Number(row.rating) > 0 ? 16 : 0) +
  (row.group_name ? 8 : 0) +
  (row.notion_id ? 8 : 0) +
  (row.birth_date ? 4 : 0) +
  (row.sport_rank ? 2 : 0) +
  (row.coach ? 2 : 0) +
  Number(row.rating ?? 0) / 10000;

const mergedInto = new Map();
const mergeGroups = [];
const manualGroups = [];
let droppedEntrants = 0;
for (const group of duplicateGroups) {
  const conflict = hasOwnershipConflict(group);
  if (conflict) {
    manualGroups.push({ group, conflict });
  } else {
    mergeGroups.push(group);
  }
}

console.log(`  можно слить автоматически: ${mergeGroups.length}`);
console.log(`  требуют ручного решения: ${manualGroups.length}`);
for (const item of manualGroups.slice(0, 10)) {
  console.log(`   - ${item.group.map((row) => `${row.full_name} (${yearOf(row)})`).join(" / ")} — ${item.conflict}`);
}

// Похожие имена (опечатки, сокращения) — не сливаем, только показываем.
function levenshtein(left, right) {
  const a = [...left];
  const b = [...right];
  const cost = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      cost[i][j] = Math.min(
        cost[i - 1][j] + 1,
        cost[i][j - 1] + 1,
        cost[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  }
  return cost[a.length][b.length];
}
const uniqueSchool = [...new Map(school.map((row) => [`${normalize(row.full_name)}|${yearOf(row)}`, row])).values()];
// Похожие, но точно разные дети: проверили вручную, больше не показываем.
const knownDifferent = new Set(
  [
    ["савко александр", "сабко алексей"],
    ["сыантович дмитрий", "сыантович денис"],
  ].map((names) => [...names].sort().join("|")),
);

const near = [];
const nearSeen = new Set();
for (let i = 0; i < uniqueSchool.length; i += 1) {
  for (let j = i + 1; j < uniqueSchool.length; j += 1) {
    const left = uniqueSchool[i];
    const right = uniqueSchool[j];
    const year = yearOf(left);
    if (!year || year !== yearOf(right)) continue;
    const leftParts = normalize(left.full_name).split(" ");
    const rightParts = normalize(right.full_name).split(" ");
    if (leftParts[0] !== rightParts[0]) {
      if (levenshtein(leftParts[0], rightParts[0]) > 1) continue;
    }
    if (normalize(left.full_name) === normalize(right.full_name)) continue;
    if (leftParts[1]?.[0] !== rightParts[1]?.[0]) continue;
    const pairKey = [normalize(left.full_name), normalize(right.full_name)].sort().join("|");
    if (knownDifferent.has(pairKey)) continue;
    if (nearSeen.has(pairKey)) continue;
    nearSeen.add(pairKey);
    near.push(`${left.full_name} / ${right.full_name} (${year})`);
  }
}
console.log(`\nПохожие имена без точного совпадения: ${near.length}`);
for (const line of near.slice(0, 15)) console.log(`  - ${line}`);

// ---------------------------------------------------------------------------
// План изменений
// ---------------------------------------------------------------------------
const statements = [];
const fieldDefaults = ["group_name", "coach", "birth_date", "sport_rank", "notion_id", "city", "last_name", "first_name", "gender"];
const maxFields = ["rating", "rating_external", "birth_year"];
const mergedIds = new Set();

for (const group of mergeGroups) {
  const sorted = [...group].sort((left, right) => score(right) - score(left));
  const canonical = sorted[0];
  const rests = sorted.slice(1);
  const all = sorted;

  const assignments = [];
  for (const field of fieldDefaults) {
    if (!hasColumn(field)) continue;
    if (canonical[field]) continue;
    const donor = all.find((row) => row[field]);
    if (donor) assignments.push(`${field} = ${sqlValue(donor[field])}`);
  }
  for (const field of maxFields) {
    if (!hasColumn(field)) continue;
    const values = all.map((row) => numberOrNull(row[field])).filter((value) => value !== null);
    if (values.length === 0) continue;
    const best = Math.max(...values);
    if (numberOrNull(canonical[field]) !== best) assignments.push(`${field} = ${best}`);
  }
  if (hasColumn("is_archived")) {
    const archived = all.every((row) => Number(row.is_archived) === 1);
    assignments.push(`is_archived = ${archived ? 1 : 0}`);
  }
  if (hasColumn("needs_review")) assignments.push("needs_review = 0");
  if (hasColumn("name_key")) assignments.push(`name_key = ${quote(normalize(canonical.full_name))}`);
  assignments.push("updated_at = datetime('now')");
  statements.push(`UPDATE athletes SET ${assignments.join(", ")} WHERE id = ${quote(canonical.id)};`);

  for (const rest of rests) {
    mergedIds.add(rest.id);
    mergedInto.set(rest.id, canonical.id);

    // В одном соревновании не может быть двух заявок одного спортсмена:
    // ключ там — соревнование плюс спортсмен. Если обе записи заявлены
    // в одно и то же соревнование, лишнюю заявку убираем вместе с её
    // матчами и местом, иначе слияние не пройдёт.
    const sharedEntrants = hasTable("event_entrants")
      ? `(SELECT id FROM event_entrants WHERE athlete_id = ${quote(rest.id)} AND event_id IN (SELECT event_id FROM event_entrants WHERE athlete_id = ${quote(canonical.id)}))`
      : null;
    if (sharedEntrants) {
      const dropped = query(`SELECT COUNT(*) AS n FROM event_entrants WHERE id IN ${sharedEntrants}`)[0]?.n ?? 0;
      if (dropped > 0) {
        droppedEntrants += dropped;
        if (hasTable("event_stage_matches")) {
          statements.push(`DELETE FROM event_stage_matches WHERE entrant_a IN ${sharedEntrants} OR entrant_b IN ${sharedEntrants};`);
        }
        if (hasTable("event_stage_entries")) {
          statements.push(`DELETE FROM event_stage_entries WHERE entrant_id IN ${sharedEntrants};`);
        }
        if (hasTable("event_places")) {
          statements.push(`DELETE FROM event_places WHERE entrant_id IN ${sharedEntrants};`);
        }
        if (hasTable("entrant_members")) {
          statements.push(`DELETE FROM entrant_members WHERE entrant_id IN ${sharedEntrants};`);
        }
        statements.push(`DELETE FROM event_entrants WHERE id IN ${sharedEntrants};`);
      }
    }

    // Ссылки переводим только в тех таблицах, которые есть в этой базе.
    const relink = [
      ["tournament_participants", "athlete_id"],
      ["tournament_stage_entries", "athlete_id"],
      ["event_entrants", "athlete_id"],
      ["entrant_members", "athlete_id"],
      ["tournament_matches", "player_a"],
      ["tournament_matches", "player_b"],
      ["tournament_stage_matches", "player_a"],
      ["tournament_stage_matches", "player_b"],
      ["tournament_places", "athlete_id"],
      ["rating_history", "athlete_id"],
      ["rating_changes", "athlete_id"],
      ["competition_results", "athlete_id"],
      ["competition_matches", "athlete_id"],
    ];
    for (const [table, column] of relink) {
      if (!hasTable(table)) continue;
      statements.push(
        `UPDATE ${table} SET ${column} = ${quote(canonical.id)} WHERE ${column} = ${quote(rest.id)};`,
      );
    }
    statements.push(`DELETE FROM athletes WHERE id = ${quote(rest.id)};`);
  }
}

// Заполняем name_key у наших записей: по нему ищутся дубли в админке.
const keyStatements = hasColumn("name_key")
  ? school
      .filter((row) => !mergedIds.has(row.id))
      .map((row) => `UPDATE athletes SET name_key = ${quote(normalize(row.full_name))} WHERE id = ${quote(row.id)} AND name_key = '';`)
  : [];

// Внешний рейтинг федерации переносим на нашего спортсмена, если фамилия и
// инициал однозначно указывают на него. Иначе запись просто удаляется.
const externalCopies = [];
for (const outsider of hasColumn("rating_external") ? outsiders : []) {
  const external = numberOrNull(outsider.rating_external);
  if (!external) continue;
  const key = normalize(outsider.full_name);
  if (!key) continue;
  const matchesSchool = school.filter((row) => {
    if (row.gender && outsider.gender && row.gender !== outsider.gender) return false;
    return normalize(row.full_name).startsWith(key);
  });
  if (matchesSchool.length !== 1) continue;
  const target = matchesSchool[0];
  const targetId = mergedInto.get(target.id) ?? target.id;
  const targetDate = String(target.rating_external_on ?? "");
  const outsiderDate = String(outsider.rating_external_on ?? "");
  if (target.rating_external && targetDate >= outsiderDate) continue;
  externalCopies.push({
    targetId,
    external,
    on: outsider.rating_external_on,
    sourceName: outsider.full_name,
    sourceCity: outsider.city,
  });
}

const uniqueExternal = new Map();
for (const copy of externalCopies) {
  const previous = uniqueExternal.get(copy.targetId);
  if (!previous || (copy.on ?? "") > (previous.on ?? "")) uniqueExternal.set(copy.targetId, copy);
}
for (const copy of uniqueExternal.values()) {
  statements.push(
    `UPDATE athletes SET rating_external = ${copy.external}, rating_external_on = ${sqlValue(copy.on)}, updated_at = datetime('now') WHERE id = ${quote(copy.targetId)};`,
  );
}
console.log(`\nВнешний рейтинг перенесётся на наших: ${uniqueExternal.size} записей.`);
for (const copy of [...uniqueExternal.values()].slice(0, 50)) {
  const athlete = school.find((row) => row.id === copy.targetId);
  console.log(
    `  - ${athlete?.full_name ?? copy.targetId} ← ${copy.sourceName} (${copy.sourceCity ?? "город не указан"}): ${copy.external}`,
  );
}

// Чужих удаляем, только если на них нигде нет ссылок.
const blocking = outsiders.filter(played);
const deletable = outsiders.filter((row) => !played(row));
if (blocking.length > 0) {
  console.log(`\nНе удаляю ${blocking.length} чужих записей: на них есть ссылки в турнирах.`);
  for (const row of blocking.slice(0, 10)) console.log(`  - ${row.full_name} (${yearOf(row)})`);
}
for (const row of deletable) {
  statements.push(`DELETE FROM athletes WHERE id = ${quote(row.id)};`);
}

if (droppedEntrants > 0) {
  console.log(`\nЛишних заявок в соревнованиях (оба дубля заявлены в одно соревнование): ${droppedEntrants}.`);
  console.log("  Их придётся убрать вместе с матчами и местом — двух заявок одного спортсмена в соревновании быть не может.");
}

console.log(`\nИтого: слить ${mergedIds.size} дублей, удалить ${deletable.length} чужих записей.`);

if (!write) {
  console.log("\nЭто отчёт. Чтобы применить: node scripts/prune-athletes.mjs --write");
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Применение
// ---------------------------------------------------------------------------
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const backupPath = `.wrangler/backup-athletes-${stamp}.sql`;
console.log(`\nДелаю выгрузку базы: ${backupPath}`);
const exported = spawnSync(
  process.execPath,
  [WRANGLER_CLI, "d1", "export", DB_NAME, remote ? "--remote" : "--local", "--output", backupPath, ...(remote ? ["-y"] : [])],
  { encoding: "utf8", stdio: "inherit" },
);
if (exported.status !== 0) {
  throw new Error("Не удалось сделать выгрузку базы. Изменения не применялись.");
}

const dir = mkdtempSync(join(tmpdir(), "osdushor-prune-"));
const sqlPath = join(dir, "prune.sql");
writeFileSync(sqlPath, `${statements.join("\n")}\n`, "utf8");

if (statements.length === 0 && keyStatements.length === 0) {
  console.log("\nМенять нечего: чужих и дублей в базе нет.");
} else {
  console.log(`Применяю ${statements.length + keyStatements.length} команд…`);
  if (statements.length > 0) {
    wrangler([remote ? "--remote" : "--local", "--file", sqlPath, ...(remote ? ["-y"] : [])]);
  }
  if (keyStatements.length > 0) {
    const keyPath = join(dir, "name-keys.sql");
    writeFileSync(keyPath, `${keyStatements.join("\n")}\n`, "utf8");
    wrangler([remote ? "--remote" : "--local", "--file", keyPath, ...(remote ? ["-y"] : [])]);
  }
}

const left = query("SELECT COUNT(*) AS n FROM athletes")[0]?.n;
console.log(`\nГотово. Записей в базе теперь: ${left}.`);
