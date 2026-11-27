#!/usr/bin/env node
/**
 * Выгрузка базы и отправка дампа в бакет резервных копий.
 *
 *   node scripts/backup-db.mjs                  # рабочая база
 *   node scripts/backup-db.mjs --local          # локальная база
 *   node scripts/backup-db.mjs --out=dump.sql   # оставить дамп на диске
 *
 * Дамп снимается штатной командой wrangler d1 export: она знает про типы,
 * схему и порядок таблиц лучше, чем самодельный генератор SQL.
 *
 * Почему отдельным скриптом, а не ночным заданием воркера: у Cron Trigger на
 * бесплатном плане 10 мс процессора, а дамп на несколько мегабайт туда не
 * помещается. По расписанию скрипт запускает GitHub Actions
 * (.github/workflows/backup.yml), вручную — эта команда.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { orderForRestore } from "./lib/order-dump.mjs";

const args = process.argv.slice(2);
const local = args.includes("--local");
const outArg = args.find((arg) => arg.startsWith("--out="))?.slice("--out=".length);

const DB_NAME = "osdushor-db";
const BUCKET = "osdushor-backups";
const DUMP_PREFIX = "db/";
const WRANGLER_CLI = fileURLToPath(
  new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url),
);

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
}

function runWrangler(command, extraArgs) {
  const result = spawnSync(process.execPath, [WRANGLER_CLI, command, ...extraArgs], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.status !== 0) {
    const detail = `${result.stdout ?? ""}${result.stderr ?? ""}`
      .trim()
      .split("\n")
      .slice(-10)
      .join("\n");
    throw new Error(
      `wrangler ${command} завершился с кодом ${result.status ?? "?"}${detail ? `:\n${detail}` : ""}`,
    );
  }
}

const dir = outArg ? null : mkdtempSync(join(tmpdir(), "osdushor-backup-"));
const target = outArg ?? join(dir, "database.sql");

try {
  console.log(`Снимаем дамп базы ${DB_NAME}${local ? " (локальная)" : ""}…`);
  runWrangler("d1", [
    "export",
    DB_NAME,
    local ? "--local" : "--remote",
    "--output",
    target,
    ...(local ? [] : ["--skip-confirmation"]),
  ]);

  if (!existsSync(target)) throw new Error(`Дамп не появился: ${target}`);
  // Дамп сразу пригоден для восстановления, а не только для хранения.
  writeFileSync(target, orderForRestore(readFileSync(target, "utf8")));
  const size = statSync(target).size;
  if (size < 1024) {
    throw new Error(`Дамп подозрительно маленький: ${formatSize(size)}. Проверьте базу и повторите.`);
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const key = `${DUMP_PREFIX}${stamp}.sql`;
  console.log(`Кладём в ${BUCKET}/${key} (${formatSize(size)})…`);
  runWrangler("r2", [
    "object",
    "put",
    `${BUCKET}/${key}`,
    "--file",
    target,
    local ? "--local" : "--remote",
    "--content-type",
    "application/sql",
    "--cache-control",
    "private, no-store",
  ]);

  console.log(`Готово: ${BUCKET}/${key}, ${formatSize(size)}.`);
  if (outArg) console.log(`Дамп остался на диске: ${target}`);
} catch (error) {
  console.error(`Копия базы не создана: ${error instanceof Error ? error.message : error}`);
  console.error(
    "Что проверить: вход в wrangler (npx wrangler whoami), имя базы в wrangler.toml и доступ к бакету " +
      `${BUCKET}.`,
  );
  process.exitCode = 1;
} finally {
  if (dir) rmSync(dir, { recursive: true, force: true });
}
