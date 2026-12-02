import schemaSql from "../schema.sql";
import { seedDemo } from "../demo";

let schemaPromise: Promise<void> | null = null;
let demoPromise: Promise<void> | null = null;

export async function ensureSchema(env: Env): Promise<void> {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      // D1 exec разбивает SQL по строкам, поэтому применяем statements через batch.
      const schemaStatements = () => {
        const sql = schemaSql.replace(/^\s*--.*$/gm, "").replace(/^\s*PRAGMA[^;]+;/gim, "");
        return sql
          .split(";")
          .map((part) => part.trim())
          .filter(Boolean)
          .map((statement) => env.DB.prepare(statement));
      };
      await env.DB.batch(schemaStatements());
      // Колонка появилась позже самой таблицы: на уже развёрнутой базе
      // добавляем её отдельно, ошибку «duplicate column» просто пропускаем.
      try {
        await env.DB.prepare("ALTER TABLE tournament_participants ADD COLUMN league INTEGER").run();
      } catch {
        /* колонка уже есть */
      }
      // Отметки технического поражения появились вместе с правилом «0 очков».
      for (const column of ["tech_loss_a", "tech_loss_b"]) {
        try {
          await env.DB.prepare(
            `ALTER TABLE tournament_matches ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`,
          ).run();
        } catch {
          /* колонка уже есть */
        }
      }
      // Признак «архивный спортсмен»: редко играющие не показываются в рейтинге,
      // но остаются доступны для поиска и для состава турнира.
      try {
        await env.DB.prepare("ALTER TABLE athletes ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0").run();
      } catch {
        /* колонка уже есть */
      }
      // Длину встречи (3, 5 или 7 партий) стали выбирать в настройках турнира.
      // Вызов встречи на стол — отметка времени, которую ставит судья.
      try {
        await env.DB.prepare("ALTER TABLE tournament_matches ADD COLUMN called_at TEXT").run();
      } catch {
        /* колонка уже есть */
      }
      // Расписание турнира: включается флагом, у встречи — дата/время и стол.
      try {
        await env.DB.prepare("ALTER TABLE tournaments ADD COLUMN show_schedule INTEGER NOT NULL DEFAULT 0").run();
      } catch {
        /* колонка уже есть */
      }
      // Параметры авторасстановки расписания: во сколько начинается первый
      // круг, сколько столов и сколько минут длится встреча.
      for (const column of [
        "schedule_start TEXT NOT NULL DEFAULT '10:30'",
        "schedule_tables INTEGER NOT NULL DEFAULT 8",
        "schedule_minutes INTEGER NOT NULL DEFAULT 15",
      ]) {
        try {
          await env.DB.prepare(`ALTER TABLE tournaments ADD COLUMN ${column}`).run();
        } catch {
          /* колонка уже есть */
        }
      }
      for (const column of ["scheduled_at TEXT", "table_no INTEGER"]) {
        try {
          await env.DB.prepare(`ALTER TABLE tournament_matches ADD COLUMN ${column}`).run();
        } catch {
          /* колонка уже есть */
        }
      }
      // Блок сетки (1–2, 3–4, 5–8, 9–16 …) появился вместе с розыгрышем всех
      // мест в олимпийской системе.
      for (const column of ["place_from", "place_to"]) {
        try {
          await env.DB.prepare(`ALTER TABLE tournament_matches ADD COLUMN ${column} INTEGER`).run();
        } catch {
          /* колонка уже есть */
        }
      }
      try {
        await env.DB.prepare("ALTER TABLE tournaments ADD COLUMN best_of INTEGER NOT NULL DEFAULT 5").run();
      } catch {
        /* колонка уже есть */
      }
      // Схема конструктора (этапы, группы, два финала) появилась позже
      // самой таблицы турниров.
      try {
        await env.DB.prepare("ALTER TABLE tournaments ADD COLUMN scheme_id TEXT").run();
      } catch {
        /* колонка уже есть */
      }
      // Вызов встречи на стол появился и у встреч конструктора: у групп
      // встреча вызывается по кругам, как в протоколе.
      try {
        await env.DB.prepare("ALTER TABLE tournament_stage_matches ADD COLUMN called_at TEXT").run();
      } catch {
        /* колонка уже есть */
      }
      // Настройки раскладки стали своими у каждого разряда. У старых разрядов
      // значения переносим из соревнования, где они жили раньше.
      for (const [name, type] of [
        ["time_start", "TEXT NOT NULL DEFAULT '10:00'"],
        ["schedule_tables", "INTEGER NOT NULL DEFAULT 8"],
        ["schedule_minutes", "INTEGER NOT NULL DEFAULT 15"],
        ["rest_minutes", "INTEGER NOT NULL DEFAULT 10"],
      ]) {
        try {
          await env.DB.prepare(`ALTER TABLE tournament_events ADD COLUMN ${name} ${type}`).run();
        } catch {
          continue;
        }
        // Перенос не должен валить весь старт: если у старой базы нет колонки
        // в соревновании, остаётся значение по умолчанию.
        try {
          await env.DB.prepare(
            `UPDATE tournament_events SET ${name} = (SELECT t.${name} FROM tournaments t WHERE t.id = tournament_id)`,
          ).run();
        } catch {
          /* перенести нечего */
        }
      }
      // Карточка спортсмена из «Книги учащихся»: полная дата рождения
      // (нужна для блока «Сегодня день рождения»), разряд, группа, тренер.
      for (const column of ["birth_date", "notion_id", "sport_rank", "group_name", "coach", "athlete_status"]) {
        try {
          await env.DB.prepare(`ALTER TABLE athletes ADD COLUMN ${column} TEXT`).run();
        } catch {
          /* колонка уже есть */
        }
      }
      // Причина записи истории рейтинга: откат турнира дописывает обратную
      // строку и не стирает прежние, поэтому у строки появилась пометка.
      try {
        await env.DB.prepare("ALTER TABLE rating_history ADD COLUMN reason TEXT NOT NULL DEFAULT ''").run();
      } catch {
        /* колонка уже есть */
      }
      // След отката не должен исчезать вместе с турниром: прежний внешний
      // ключ удалял историю каскадом, и у спортсмена оставался рейтинг без
      // записей. Теперь при удалении турнира ссылка обнуляется
      // (ON DELETE SET NULL). SQLite не меняет правило внешнего ключа на
      // месте, поэтому таблицу пересобираем один раз — по виду её схемы.
      const historySql = await env.DB
        .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'rating_history'")
        .first<{ sql: string }>();
      const historyDdl = historySql?.sql?.replace(/\s+/g, " ").toUpperCase() ?? "";
      if (historyDdl && !historyDdl.includes("ON DELETE SET NULL")) {
        // Старую таблицу переименовываем, а новую берём из schema.sql: так
        // описание остаётся в одном месте. Индексы переименованной таблицы
        // сохраняют имена и не дали бы создать новые, поэтому удаляем их —
        // schema.sql создаст свои заново.
        try {
          await env.DB.batch([
            env.DB.prepare("ALTER TABLE rating_history RENAME TO _rating_history_old"),
            env.DB.prepare("DROP INDEX IF EXISTS idx_rating_history_athlete"),
            env.DB.prepare("DROP INDEX IF EXISTS idx_rating_history_tournament"),
            ...schemaStatements(),
            env.DB.prepare(
              `INSERT INTO rating_history
                 (id, athlete_id, tournament_id, held_on, rating_before, rating_after, delta, reason, created_at)
               SELECT id, athlete_id, tournament_id, held_on, rating_before, rating_after, delta, reason, created_at
                 FROM _rating_history_old`,
            ),
            env.DB.prepare("DROP TABLE _rating_history_old"),
          ]);
        } catch (error) {
          // Пересборка не должна ронять сайт: пишем в лог и пробуем вернуть
          // прежнюю таблицу, если пачка успела дойти до переименования.
          console.error("rating_history_rebuild_failed", error);
          try {
            await env.DB.prepare("ALTER TABLE _rating_history_old RENAME TO rating_history").run();
          } catch {
            /* старая таблица уже пересобрана или удалена */
          }
        }
      }
      // Ноль — нижняя граница рейтинга. Старые расчёты оставили минусы не
      // только в карточках, но и в истории и составах турниров: без этого
      // в прошедших турнирах «было / стало / + −» и график показывали минус.
      // Дельта пересчитывается по уже поднятым до нуля значениям, чтобы
      // строка истории сходилась с новым рейтингом. Условие ловит и строки,
      // где «было / стало» уже неотрицательны, а дельта осталась от прежнего
      // расчёта: показывать в «+ −» число, не равное «стало − было», нельзя.
      await env.DB.batch([
        env.DB.prepare("UPDATE athletes SET rating = 0 WHERE rating < 0"),
        env.DB.prepare(
          `UPDATE tournament_participants
              SET rating_before = max(0, rating_before),
                  rating_after = CASE WHEN rating_after IS NULL THEN NULL ELSE max(0, rating_after) END
            WHERE rating_before < 0 OR rating_after < 0`,
        ),
        env.DB.prepare(
          `UPDATE rating_history
              SET rating_before = max(0, rating_before),
                  rating_after = max(0, rating_after),
                  delta = max(0, rating_after) - max(0, rating_before)
            WHERE rating_before < 0
               OR rating_after < 0
               OR delta <> max(0, rating_after) - max(0, rating_before)`,
        ),
      ]);
      try {
        await env.DB.prepare("ALTER TABLE competitions ADD COLUMN notion_id TEXT").run();
      } catch {
        /* колонка уже есть */
      }
      // Плакат соревнования: картинка из папки «медиа» протокола.
      try {
        await env.DB.prepare("ALTER TABLE competitions ADD COLUMN poster_path TEXT").run();
      } catch {
        /* колонка уже есть */
      }
      // Одна и та же страница Notion не должна попасть в базу дважды.
      for (const index of [
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_athletes_notion ON athletes(notion_id)",
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_competitions_notion ON competitions(notion_id)",
      ]) {
        await env.DB.prepare(index).run();
      }
      // Формат «олимпийская система» добавился в CHECK-ограничение таблицы
      // турниров, а SQLite не меняет CHECK на месте. На базе со старой схемой
      // пересобираем таблицы турнира, сохраняя строки во временных таблицах:
      // они нужны, потому что DROP родительской таблицы каскадом удаляет
      // участников, встречи и историю рейтинга.
      const tournamentsSql = await env.DB
        .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tournaments'")
        .first<{ sql: string }>();
      const tournamentsDdl = tournamentsSql?.sql?.replace(/\s+/g, " ") ?? "";
      if (tournamentsSql?.sql && !tournamentsDdl.includes("'olympic'")) {
        await env.DB.batch([
          env.DB.prepare("DROP TABLE IF EXISTS _backup_participants"),
          env.DB.prepare("DROP TABLE IF EXISTS _backup_matches"),
          env.DB.prepare("DROP TABLE IF EXISTS _backup_rating_history"),
          env.DB.prepare("CREATE TABLE _backup_participants AS SELECT * FROM tournament_participants"),
          env.DB.prepare("CREATE TABLE _backup_matches AS SELECT * FROM tournament_matches"),
          env.DB.prepare("CREATE TABLE _backup_rating_history AS SELECT * FROM rating_history"),
          env.DB.prepare("DROP TABLE tournament_participants"),
          env.DB.prepare("DROP TABLE tournament_matches"),
          env.DB.prepare("DROP TABLE rating_history"),
          env.DB.prepare("DROP TABLE tournaments"),
        ]);
        await env.DB.batch(schemaStatements());
        await env.DB.batch([
          env.DB.prepare("INSERT INTO tournament_participants SELECT * FROM _backup_participants"),
          env.DB.prepare("INSERT INTO tournament_matches SELECT * FROM _backup_matches"),
          env.DB.prepare("INSERT INTO rating_history SELECT * FROM _backup_rating_history"),
          env.DB.prepare("DROP TABLE _backup_participants"),
          env.DB.prepare("DROP TABLE _backup_matches"),
          env.DB.prepare("DROP TABLE _backup_rating_history"),
        ]);
      }
    })().catch((error) => {
      schemaPromise = null;
      throw error;
    });
  }
  await schemaPromise;
  if (env.DEMO_DATA === "true" && !demoPromise) {
    demoPromise = seedDemo(env).catch((error) => {
      demoPromise = null;
      console.error("demo_seed_failed", error);
    });
  }
  if (demoPromise) await demoPromise;
}
