// Резервные копии.
//
// Файлы: в отдельном бакете BACKUPS лежит одно зеркало всех загруженных файлов.
// Имена файлов — UUID, перезаписать файл нельзя, поэтому каждый запуск
// докладывает только недостающие ключи, а не копирует всё заново.
//
// База: дамп здесь не делается. У Cron Trigger на бесплатном плане 10 мс CPU,
// а 4 МБ SQL туда не помещаются. Дамп снимает scripts/backup-db.mjs командой
// wrangler d1 export — по расписанию это делает GitHub Actions.

import { audit } from "./auth";
import { uuid } from "./http";

/** Папка зеркала файлов в бакете копий. */
export const FILES_PREFIX = "files/";
/** Папка выгрузок базы: их кладёт scripts/backup-db.mjs. */
export const DUMP_PREFIX = "db/";
/** Сколько файлов максимум догружаем за один запуск. */
export const COPY_LIMIT = 200;

export type BackupKind = "cron" | "manual";
export type BackupStatus = "ok" | "failed";

/** Строка журнала backup_runs: одна попытка догрузки файлов. */
export interface BackupRun {
  id: string;
  kind: BackupKind;
  path: string;
  size: number;
  status: BackupStatus;
  note: string;
  created_at: string;
}

/** Выгрузка базы в бакете копий. */
export interface BackupDump {
  key: string;
  size: number;
  uploaded: string;
}

async function saveRun(env: Env, run: BackupRun): Promise<BackupRun> {
  await env.DB.prepare(
    `INSERT INTO backup_runs (id, kind, path, size, status, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(run.id, run.kind, run.path, run.size, run.status, run.note, run.created_at)
    .run();
  return run;
}

/** Ключи, которые уже лежат в копии. */
async function copiedKeys(env: Env): Promise<Set<string>> {
  const keys = new Set<string>();
  let cursor: string | undefined;
  do {
    const listed = await env.BACKUPS!.list({ prefix: FILES_PREFIX, cursor });
    for (const object of listed.objects) keys.add(object.key.slice(FILES_PREFIX.length));
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);
  return keys;
}

/** Ключи, которых ещё нет в копии. */
async function missingKeys(env: Env, have: Set<string>): Promise<string[]> {
  const missing: string[] = [];
  let cursor: string | undefined;
  do {
    const listed = await env.FILES!.list({ cursor, limit: 500 });
    for (const object of listed.objects) {
      if (!have.has(object.key)) missing.push(object.key);
    }
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);
  return missing;
}

/**
 * Догружает в копию недостающие файлы и пишет строку в backup_runs.
 * Ошибку не выбрасывает: в журнале она останется строкой status = failed
 * с человеческим пояснением, что делать дальше.
 */
export async function syncFiles(
  env: Env,
  kind: BackupKind,
  actor?: { id: string; email: string },
): Promise<BackupRun> {
  const startedAt = new Date();
  const id = uuid();
  let size = 0;
  let status: BackupStatus = "ok";
  let note = "";

  try {
    if (!env.BACKUPS) {
      throw new Error(
        "Копирование не настроено: в wrangler.toml нет бакета BACKUPS. Добавьте биндинг и опубликуйте сайт.",
      );
    }
    if (!env.FILES) {
      throw new Error("Хранилище файлов не подключено: в wrangler.toml нет бакета FILES.");
    }

    const have = await copiedKeys(env);
    const missing = await missingKeys(env, have);
    const batch = missing.slice(0, COPY_LIMIT);
    let added = 0;

    for (const key of batch) {
      const item = await env.FILES.get(key);
      if (!item) continue;
      await env.BACKUPS.put(`${FILES_PREFIX}${key}`, item.body, {
        httpMetadata: item.httpMetadata,
      });
      added += 1;
      size += item.size;
    }

    note = `В копии было ${have.size}, добавлено ${added}.`;
    if (missing.length > added) {
      note += ` Осталось ${missing.length - added}: это больше ${COPY_LIMIT} файлов за запуск, доберём в следующий раз.`;
    }
  } catch (error) {
    status = "failed";
    note = error instanceof Error ? error.message.slice(0, 400) : "Неизвестная ошибка копирования.";
  }

  const run: BackupRun = {
    id,
    kind,
    path: FILES_PREFIX,
    size,
    status,
    note,
    created_at: startedAt.toISOString(),
  };
  await saveRun(env, run);
  if (actor) await audit(env, actor, "backup", "files", id, note.slice(0, 300));
  return run;
}

export async function listBackupRuns(env: Env, limit = 30): Promise<BackupRun[]> {
  const { results } = await env.DB.prepare(
    `SELECT id, kind, path, size, status, note, created_at
       FROM backup_runs ORDER BY created_at DESC LIMIT ?`,
  )
    .bind(limit)
    .all<BackupRun>();
  return results ?? [];
}

export async function listBackupDumps(env: Env, limit = 20): Promise<BackupDump[]> {
  if (!env.BACKUPS) return [];
  // Без limit: бакет отдаёт объекты по алфавиту, то есть старые первыми, а
  // в панели нужны последние выгрузки.
  const listed = await env.BACKUPS.list({ prefix: DUMP_PREFIX });
  return listed.objects
    .map((object) => ({
      key: object.key,
      size: object.size,
      uploaded: object.uploaded.toISOString(),
    }))
    .sort((left, right) => right.uploaded.localeCompare(left.uploaded))
    .slice(0, limit);
}
