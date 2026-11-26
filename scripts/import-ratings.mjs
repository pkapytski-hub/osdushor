#!/usr/bin/env node
/**
 * Импорт внешнего рейтинга из «Соревновательной базы.xlsx».
 *
 *   node scripts/import-ratings.mjs                    # локальная база
 *   node scripts/import-ratings.mjs --remote           # рабочая база на Cloudflare
 *   node scripts/import-ratings.mjs --dry-run          # только разбор и отчёт
 *   node scripts/import-ratings.mjs --file=путь.xlsx   # другой файл
 *
 * Читаются только листы «R-муж» и «R-жен»: место, рейтинг, «Фамилия И.»,
 * дата рождения и город. Год рождения в книге потерян (везде 1905), поэтому
 * дата не сохраняется. Рейтинг попадает в rating_external и не меняет клубный.
 * Имя сокращено до инициала, поэтому запись помечается needs_review = 1.
 *
 * Повторный запуск обновляет рейтинг по name_key, а не создаёт дубли.
 * База сайта — только воспитанники школы: незнакомых людей из книги
 * скрипт не заводит, а показывает в отчёте.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readWorkbook } from "./lib/xlsx.mjs";

const args = process.argv.slice(2);
const option = (name) => {
  const prefix = `--${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = args.indexOf(`--${name}`);
  const next = index >= 0 ? args[index + 1] : undefined;
  return next && !next.startsWith("--") ? next : null;
};
const hasFlag = (name) => args.includes(`--${name}`);

const remote = hasFlag("remote");
const dryRun = hasFlag("dry-run");
const persistTo = option("persist-to");
const DB_NAME = "osdushor-db";
const WRANGLER_CLI = fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url));
const BOOK = option("file") ?? "incoming/Соревновательная база.xlsx";

const text = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const normalize = (value) =>
  text(value).toLocaleLowerCase("ru").replace(/ё/g, "е").replace(/[^a-zа-я0-9]+/gi, " ").trim();

// В xlsx дата — число дней от 30.12.1899; в книге встречается и текст.
function parseDate(value) {
  const raw = text(value);
  if (!raw) return "";
  const serial = Number(raw.replace(",", "."));
  if (Number.isFinite(serial) && serial > 1000 && serial < 80_000) {
    return new Date(Date.UTC(1899, 11, 30) + Math.round(serial) * 86_400_000).toISOString().slice(0, 10);
  }
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dotted = raw.match(/^(\d{1,2})[./](\d{1,2})[./](\d{2,4})/);
  if (dotted) {
    const year = dotted[3].length === 2 ? `20${dotted[3]}` : dotted[3];
    return `${year}-${dotted[2].padStart(2, "0")}-${dotted[1].padStart(2, "0")}`;
  }
  return "";
}

// В книге только «Платонов П.» — фамилия и инициал.
function splitName(value) {
  const full = text(value).replace(/\s+до\s+\d{1,2}[./]\d{1,2}[./]\d{2,4}\s*$/i, "");
  if (!full) return null;
  const parts = full.split(" ").filter(Boolean);
  if (parts.length === 0) return null;
  return {
    full_name: full,
    last_name: parts[0],
    first_name: parts.slice(1).join(" "),
    name_key: normalize(`${parts[0]} ${parts.slice(1).join(" ")}`),
  };
}

if (!existsSync(BOOK)) throw new Error(`Файл не найден: ${BOOK}`);

const book = readWorkbook(BOOK);
const sheets = book.filter((sheet) => /^R-(муж|жен)$/i.test(sheet.name.trim()));
if (sheets.length === 0) {
  throw new Error(`В книге нет листов «R-муж» и «R-жен». Листы: ${book.map((s) => s.name).join(", ")}`);
}

const warnings = [];
const entries = [];
const seen = new Map();

for (const sheet of sheets) {
  const gender = /муж/i.test(sheet.name) ? "m" : "f";
  const rows = sheet.rows;
  if (rows.length === 0) continue;
  const actuality = parseDate(rows[0]?.[7]) || new Date().toISOString().slice(0, 10);
  for (const row of rows.slice(1)) {
    const place = Number(text(row[0]));
    const rating = Number(text(row[1]).replace(",", "."));
    const person = splitName(row[2]);
    if (!person || !Number.isFinite(rating) || rating <= 0) continue;
    const city = text(row[4]) || null;
    const birthDate = parseDate(row[3]);
    // 1905 год — потерянный год из книги: дату не сохраняем.
    const birth = birthDate && Number(birthDate.slice(0, 4)) > 1906 ? birthDate : null;
    const key = `${person.name_key}|${gender}`;
    const previous = seen.get(key);
    if (previous) {
      warnings.push(`повтор в книге: ${person.full_name} (${gender === "m" ? "муж" : "жен"}) — оставлен больший рейтинг`);
      if (rating > previous.rating) Object.assign(previous, { rating, place, city, actuality, birth });
      continue;
    }
    const entry = {
      ...person,
      gender,
      place: Number.isFinite(place) ? place : null,
      rating,
      city,
      birth,
      actuality,
    };
    seen.set(key, entry);
    entries.push(entry);
  }
}

if (entries.length === 0) throw new Error("В книге не найдено ни одной строки рейтинга.");

console.log(`Книга: ${BOOK}`);
console.log(`Листов рейтинга: ${sheets.length}; записей: ${entries.length}`);

if (dryRun) {
  for (const entry of entries.slice(0, 10)) {
    console.log(
      `  ${entry.place ?? "—"}. ${entry.full_name} — ${entry.rating} · ${entry.city ?? "город не указан"} · ` +
        `${entry.gender === "m" ? "муж" : "жен"}`,
    );
  }
  console.log(`  … ещё ${Math.max(0, entries.length - 10)}`);
  if (warnings.length > 0) {
    console.log("\nТребуют внимания:");
    for (const warning of warnings) console.log(`  - ${warning}`);
  }
  process.exit(0);
}

const quote = (value) => `'${String(value).replace(/'/g, "''")}'`;
const sqlValue = (value) => (value === null || value === undefined || value === "" ? "NULL" : quote(value));

function wranglerSql(args, { capture = false } = {}) {
  const result = spawnSync(
    process.execPath,
    [WRANGLER_CLI, "d1", "execute", DB_NAME, ...args],
    { encoding: "utf8", stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit" },
  );
  if (result.status !== 0) {
    const detail = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim().split("\n").slice(-6).join("\n");
    throw new Error(`wrangler завершился с кодом ${result.status ?? "?"}${detail ? `:\n${detail}` : ""}`);
  }
  return result.stdout ?? "";
}

function query(sql) {
  const target = remote ? ["--remote"] : ["--local"];
  const extra = persistTo ? ["--persist-to", persistTo] : [];
  const output = wranglerSql([...target, "--command", sql, "--json", ...extra], { capture: true });
  const start = output.indexOf("[");
  const end = output.lastIndexOf("]");
  if (start === -1 || end === -1) throw new Error("Не удалось разобрать ответ wrangler.");
  return JSON.parse(output.slice(start, end + 1))[0]?.results ?? [];
}

const existing = query("SELECT id, full_name, name_key, gender FROM athletes");
// Ключ — имя и пол: «Ковальчук А.» есть и у мужчин, и у женщин.
const byKey = new Map();
const byKeyNoGender = new Map();
for (const row of existing) {
  const key = String(row.name_key || "") || normalize(row.full_name);
  if (!key) continue;
  if (row.gender === "m" || row.gender === "f") {
    if (!byKey.has(`${key}|${row.gender}`)) byKey.set(`${key}|${row.gender}`, row.id);
  } else if (!byKeyNoGender.has(key)) {
    byKeyNoGender.set(key, row.id);
  }
}

// В книге рейтинга имя сокращено до инициала: «Ковальчук А.». Ищем нашего
// спортсмена по фамилии, первой букве имени и полу. Если подходит ровно
// один — это он. Незнакомых людей не заводим.
const byInitial = new Map();
for (const row of existing) {
  const parts = normalize(row.full_name).split(" ").filter(Boolean);
  if (parts.length < 2 || !row.gender) continue;
  const key = `${parts[0]}|${parts[1][0]}|${row.gender}`;
  const list = byInitial.get(key) ?? [];
  list.push(row.id);
  byInitial.set(key, list);
}

const statements = [];
let updated = 0;
const skipped = [];

for (const entry of entries) {
  const key = `${entry.name_key}|${entry.gender}`;
  const initialKey = `${normalize(entry.last_name)}|${normalize(entry.first_name)[0] ?? ""}|${entry.gender}`;
  const candidates = byInitial.get(initialKey) ?? [];
  const id =
    byKey.get(key) ?? byKeyNoGender.get(entry.name_key) ?? (candidates.length === 1 ? candidates[0] : null);
  if (!id) {
    skipped.push(`${entry.full_name} (${entry.city ?? "город не указан"})`);
    continue;
  }
  statements.push(
    `UPDATE athletes SET rating_external = ${entry.rating}, rating_external_on = ${quote(entry.actuality)}, ` +
      `needs_review = 1, city = COALESCE(NULLIF(city, ''), ${sqlValue(entry.city)}), ` +
      `gender = CASE WHEN gender = '' THEN ${quote(entry.gender)} ELSE gender END, ` +
      `updated_at = datetime('now') WHERE id = ${quote(id)};`,
  );
  updated += 1;
}

const dir = mkdtempSync(join(tmpdir(), "osdushor-ratings-"));
const path = join(dir, "ratings.sql");
writeFileSync(path, `${statements.join("\n")}\n`, "utf8");
const target = remote ? ["--remote"] : ["--local"];
const extra = persistTo ? ["--persist-to", persistTo] : [];
wranglerSql([...target, "--file", path, ...extra, ...(remote ? ["--yes"] : [])]);

console.log(`\nРейтинги → ${remote ? "рабочая" : "локальная"} база`);
console.log(`Обновлено наших спортсменов: ${updated}`);
console.log(`Пропущено чужих: ${skipped.length} — в базе сайта остаются только воспитанники школы.`);
console.log("Обновлённые записи помечены «требует проверки»: имя в книге сокращено до инициала.");
if (skipped.length > 0) {
  console.log("\nКого нет в списке школы:");
  for (const name of skipped.slice(0, 20)) console.log(`  - ${name}`);
  if (skipped.length > 20) console.log(`  … ещё ${skipped.length - 20}`);
}
if (warnings.length > 0) {
  console.log("\nТребуют внимания:");
  for (const warning of warnings) console.log(`  - ${warning}`);
}
