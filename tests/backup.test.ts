// Копирование файлов проверяем без R2: важно, что в копию уходят только
// недостающие ключи, что лимит за запуск соблюдается и что сбой попадает
// в журнал человеческим текстом.

import assert from "node:assert/strict";
import { test } from "node:test";

import { COPY_LIMIT, FILES_PREFIX, syncFiles } from "../worker/lib/backup.ts";

interface FakeBucket {
  bucket: Record<string, unknown>;
  keys: string[];
}

function fakeBucket(keys: string[]): FakeBucket {
  const state: string[] = [...keys];
  const bucket = {
    async list(options: { prefix?: string; cursor?: string } = {}) {
      const prefix = options.prefix ?? "";
      const objects = state
        .filter((key) => key.startsWith(prefix))
        .sort()
        .map((key) => ({
          key,
          size: 100,
          uploaded: new Date("2026-11-27T00:00:00.000Z"),
          httpMetadata: {},
        }));
      return { objects, truncated: false, cursor: undefined };
    },
    async get(key: string) {
      return { key, size: 100, body: null, httpMetadata: { contentType: "image/png" } };
    },
    async put(key: string) {
      if (!state.includes(key)) state.push(key);
      return {};
    },
  };
  return { bucket, keys: state };
}

function fakeEnv(options: { files?: FakeBucket; backups?: FakeBucket }) {
  const runs: Array<{ sql: string; values: unknown[] }> = [];
  const env = {
    DB: {
      prepare(sql: string) {
        const statement = {
          values: [] as unknown[],
          bind(...values: unknown[]) {
            statement.values = values;
            runs.push({ sql, values });
            return statement;
          },
          run: async () => ({ success: true }),
          all: async () => ({ results: [] }),
          first: async () => null,
        };
        return statement;
      },
    },
    FILES: options.files?.bucket,
    BACKUPS: options.backups?.bucket,
  } as unknown as Env;
  return { env, runs };
}

test("в копию уходят только новые файлы", async () => {
  // На сайте три файла, один уже скопирован раньше.
  const files = fakeBucket(["images/a.png", "images/b.png", "documents/c.pdf"]);
  const backups = fakeBucket([`${FILES_PREFIX}images/a.png`]);
  const { env, runs } = fakeEnv({ files, backups });

  const run = await syncFiles(env, "manual");

  assert.equal(run.status, "ok");
  assert.equal(run.path, FILES_PREFIX);
  assert.equal(run.size, 200, "размер — только добавленные файлы");
  assert.match(run.note, /В копии было 1, добавлено 2/);
  assert.deepEqual(
    backups.keys.sort(),
    [
      `${FILES_PREFIX}documents/c.pdf`,
      `${FILES_PREFIX}images/a.png`,
      `${FILES_PREFIX}images/b.png`,
    ],
  );
  assert.equal(runs.length, 1, "в журнал пишется одна строка");
  assert.match(runs[0].sql, /INSERT INTO backup_runs/);
});

test("за один запуск копируется не больше лимита", async () => {
  const many = Array.from({ length: COPY_LIMIT + 5 }, (_, index) => `images/${index}.png`);
  const files = fakeBucket(many);
  const backups = fakeBucket([]);
  const { env } = fakeEnv({ files, backups });

  const run = await syncFiles(env, "cron");

  assert.equal(run.status, "ok");
  assert.equal(backups.keys.length, COPY_LIMIT);
  assert.match(run.note, /Осталось 5/);
});

test("без бакета копий сбой понятен в журнале", async () => {
  const files = fakeBucket(["images/a.png"]);
  const { env, runs } = fakeEnv({ files });

  const run = await syncFiles(env, "cron");

  assert.equal(run.status, "failed");
  assert.match(run.note, /BACKUPS/);
  assert.match(run.note, /wrangler\.toml/);
  assert.equal(runs.length, 1, "сбой тоже попадает в журнал");
});
