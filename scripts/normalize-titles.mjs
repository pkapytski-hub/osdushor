#!/usr/bin/env node
/**
 * Единое написание названий соревнований в календаре.
 *
 *   node scripts/normalize-titles.mjs          # отчёт: что и на что поменяется
 *   node scripts/normalize-titles.mjs --write  # записать в рабочую базу
 *   node scripts/normalize-titles.mjs --local  # смотреть локальную базу
 *
 * Что правится в поле competitions.title:
 *   – лишние пробелы: двойные, перед скобкой, по краям, перевод строки;
 *   – «им. … Сапеги» в любом написании → «им.А.Н.Сапеги»;
 *   – «г. р.» → «г.р.»;
 *   – прямые и кривые кавычки → «ёлочки».
 *
 * Меняется только заголовок. Slug, даты, результаты и ссылки не трогаются.
 * Если кавычки в названии не парные, строка пропускается: такую правку
 * лучше сделать руками, чем угадывать.
 *
 * Запрос идёт в рабочую базу, как у остальных скриптов. Без --write ничего
 * не записывается.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const argList = process.argv.slice(2);
const hasFlag = (name) => argList.includes(`--${name}`);
const remote = !hasFlag("local");
const write = hasFlag("write");
const DB_NAME = "osdushor-db";
const WRANGLER_CLI = fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url));

// ---------------------------------------------------------------------------
// Правила написания
// ---------------------------------------------------------------------------

/** Наведение кавычек на «ёлочки». null — если кавычки не парные. */
function fixQuotes(text) {
  const open = new Set(['"', "“", "„"]);
  const close = new Set(["”", "»"]);
  let out = "";
  let depth = 0;
  let broken = false;
  for (const ch of text) {
    if (ch === "«") {
      out += ch;
      if (depth === 0) depth = 1;
      continue;
    }
    if (ch === "»") {
      out += ch;
      if (depth > 0) depth -= 1;
      else broken = true;
      continue;
    }
    if (open.has(ch) || close.has(ch)) {
      if (depth > 0) {
        out += "»";
        depth = 0;
      } else {
        out += "«";
        depth = 1;
      }
      continue;
    }
    out += ch;
  }
  return depth === 0 && !broken ? out : null;
}

/**
 * Было и станет. rules — какие правила сработали, для отчёта.
 */
function normalizeTitle(raw) {
  const source = String(raw ?? "");
  const collapsed = source.replace(/[\u00a0\u2007\u202f]/g, " ").replace(/\s+/g, " ").trim();
  const quoted = fixQuotes(collapsed);
  const base = quoted ?? collapsed;
  // Прилипшие дефис и «г.р.»: «детско- юношеских», «г.р.и моложе».
  const spaced = base.replace(/- (?=[а-яё])/g, "-").replace(/г\.р\.(?=[а-яё])/gi, "г.р. ");
  const text = spaced
    .replace(/им\.\s*А\.\s*Н\.\s*Сапеги/g, "им.А.Н.Сапеги")
    .replace(/г\.\s+р\./g, "г.р.")
    .replace(/\s+/g, " ")
    .trim();

  const rules = [];
  if (source !== collapsed || spaced !== base) rules.push("пробелы");
  if (quoted !== null && quoted !== collapsed) rules.push("кавычки");
  // После наведения кавычек и пробелов текст меняется только написанием.
  if (text !== spaced) rules.push("написание");
  return { text, rules, balanceBroken: quoted === null };
}

/** Показать пробел, который иначе не видно. */
const show = (text) =>
  text
    .replace(/\n/g, "⏎")
    .replace(/\t/g, "⇥")
    .replace(/ {2,}/g, (spaces) => "␣".repeat(spaces.length));

// ---------------------------------------------------------------------------
// Чтение и запись базы
// ---------------------------------------------------------------------------

function runWrangler(args) {
  const result = spawnSync(process.execPath, [WRANGLER_CLI, "d1", "execute", DB_NAME, ...args], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.status !== 0) {
    process.stderr.write(result.stdout ?? "");
    process.stderr.write(result.stderr ?? "");
    throw new Error(`wrangler завершился с кодом ${result.status ?? "?"}`);
  }
  return result.stdout ?? "";
}

function readCompetitions() {
  const sql = "SELECT slug, title, starts_on, is_published FROM competitions ORDER BY starts_on, title";
  const output = runWrangler([remote ? "--remote" : "--local", "--json", "--command", sql]);
  const start = output.indexOf("[");
  const end = output.lastIndexOf("]");
  if (start < 0 || end < 0) throw new Error("Не разобрал ответ wrangler: нет JSON.");
  return JSON.parse(output.slice(start, end + 1))[0]?.results ?? [];
}

const sqlText = (value) => `'${String(value).replace(/'/g, "''")}'`;

function executeSql(statements) {
  if (statements.length === 0) return;
  const dir = mkdtempSync(join(tmpdir(), "osdushor-titles-"));
  const path = join(dir, "titles.sql");
  writeFileSync(path, `${statements.join("\n")}\n`, "utf8");
  const args = remote ? ["--remote", "--file", path, "--yes"] : ["--local", "--file", path];
  runWrangler(args);
}

// ---------------------------------------------------------------------------
// Основной проход
// ---------------------------------------------------------------------------

const rows = readCompetitions();
const changes = [];
const skipped = [];

for (const row of rows) {
  const { text, rules, balanceBroken } = normalizeTitle(row.title);
  if (text === row.title) continue;
  if (balanceBroken) {
    skipped.push(row);
    continue;
  }
  changes.push({ ...row, next: text, rules });
}

const countByRule = (rule) => changes.filter((change) => change.rules.includes(rule)).length;

console.log(`Соревнований в базе: ${rows.length}`);
console.log(`Нужно поправить: ${changes.length}`);
console.log(`  пробелы и переводы строк: ${countByRule("пробелы")}`);
console.log(`  написание «им.А.Н.Сапеги» и «г.р.»: ${countByRule("написание")}`);
console.log(`  кавычки: ${countByRule("кавычки")}`);

changes.forEach((change, index) => {
  const flags = change.is_published ? "" : " · не опубликовано";
  console.log(`\n${index + 1}. ${change.starts_on} · ${change.slug}${flags}`);
  console.log(`   было:   ${show(change.title)}`);
  console.log(`   станет: ${change.next}`);
});

if (skipped.length > 0) {
  console.log(`\nПропущено, кавычки не парные (правка руками): ${skipped.length}`);
  for (const row of skipped) console.log(`   ${row.starts_on} · ${row.slug}: ${show(row.title)}`);
}

if (!write) {
  console.log("\nЭто отчёт: в базу ничего не записано. Для записи добавьте --write.");
} else {
  // В условии ещё и старое название: если кто-то уже поправил строку,
  // её не перетираем.
  const statements = changes.map(
    (change) =>
      `UPDATE competitions SET title = ${sqlText(change.next)}, updated_at = datetime('now') WHERE slug = ${sqlText(change.slug)} AND title = ${sqlText(change.title)};`,
  );
  executeSql(statements);
  console.log(`\nЗаписано: ${statements.length} названий.`);
}
