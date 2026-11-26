-- Миграция конструктора соревнований: разряды, участники, этапы, встречи.
-- Применяется ОДИН РАЗ к базе, созданной до конструктора (старый schema.sql).
-- Новую базу разворачивайте сразу из worker/schema.sql — там всё уже есть,
-- и повторно применять этот файл не нужно (ALTER COLUMN выдаст ошибку).
-- Все изменения только добавляют: ни одна таблица с данными не удаляется.

-- 0. Роль организатора. CHECK в SQLite нельзя изменить через ALTER, поэтому
-- таблица пересобирается. Сессии сохраняются во временной копии: удаление
-- staff каскадом чистит sessions, после переименования строки возвращаются.
CREATE TABLE _staff_new (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'editor', 'organizer', 'viewer')),
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  iterations INTEGER NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT
);
INSERT INTO _staff_new (id, email, display_name, role, password_hash, password_salt, iterations, is_active, created_at, last_login_at)
  SELECT id, email, display_name, role, password_hash, password_salt, iterations, is_active, created_at, last_login_at FROM staff;
CREATE TABLE _sessions_backup (
  token_hash TEXT PRIMARY KEY,
  staff_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  user_agent TEXT
);
INSERT INTO _sessions_backup (token_hash, staff_id, created_at, expires_at, user_agent)
  SELECT token_hash, staff_id, created_at, expires_at, user_agent FROM sessions;
DROP TABLE staff;
ALTER TABLE _staff_new RENAME TO staff;
INSERT INTO sessions (token_hash, staff_id, created_at, expires_at, user_agent)
  SELECT token_hash, staff_id, created_at, expires_at, user_agent FROM _sessions_backup;
DROP TABLE _sessions_backup;

-- 1. Спортсмен: добавляем то, чего нет в текущей карточке.
ALTER TABLE athletes ADD COLUMN last_name  TEXT NOT NULL DEFAULT '';
ALTER TABLE athletes ADD COLUMN first_name TEXT NOT NULL DEFAULT '';
-- name_key = lower(trim(фамилия) || ' ' || trim(имя)), нужен для поиска дублей.
ALTER TABLE athletes ADD COLUMN name_key   TEXT NOT NULL DEFAULT '';
ALTER TABLE athletes ADD COLUMN city         TEXT;
ALTER TABLE athletes ADD COLUMN organization TEXT;
ALTER TABLE athletes ADD COLUMN rating_external    REAL;
ALTER TABLE athletes ADD COLUMN rating_external_on TEXT;   -- дата актуальности
-- Запись, которую нужно проверить руками: имя из Excel сокращено, дата неизвестна.
ALTER TABLE athletes ADD COLUMN needs_review INTEGER NOT NULL DEFAULT 0;

-- Индекс для поиска дублей по ФИО и дате рождения. Он НЕ уникальный: в базе
-- уже есть 15 пар полных тёзок с одинаковой датой (двойной импорт), и
-- уникальный индекс не дал бы заполнить name_key. Дубли помечает needs_review,
-- а слияние делает организатор.
CREATE INDEX IF NOT EXISTS idx_athletes_identity ON athletes(name_key, birth_date);
CREATE INDEX IF NOT EXISTS idx_athletes_city ON athletes(city);
CREATE INDEX IF NOT EXISTS idx_athletes_ext_rating ON athletes(rating_external DESC);

-- 2. Турнир: параметры, которых не хватает (часть уже есть: schedule_*).
ALTER TABLE tournaments ADD COLUMN venue        TEXT NOT NULL DEFAULT '';
ALTER TABLE tournaments ADD COLUMN organizer    TEXT NOT NULL DEFAULT '';
ALTER TABLE tournaments ADD COLUMN days         INTEGER NOT NULL DEFAULT 1;
ALTER TABLE tournaments ADD COLUMN time_start   TEXT NOT NULL DEFAULT '10:00';
ALTER TABLE tournaments ADD COLUMN time_end     TEXT NOT NULL DEFAULT '18:00';
ALTER TABLE tournaments ADD COLUMN rest_minutes INTEGER NOT NULL DEFAULT 10;
-- draft | announced | running | finished
ALTER TABLE tournaments ADD COLUMN event_status TEXT NOT NULL DEFAULT 'draft';
-- Порядок критериев при равенстве очков и прочие правила: JSON.
ALTER TABLE tournaments ADD COLUMN regulation   TEXT NOT NULL DEFAULT '{}';

-- 3. Разряд.
CREATE TABLE IF NOT EXISTS tournament_events (
  id TEXT PRIMARY KEY,
  tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL,
  discipline TEXT NOT NULL DEFAULT 'singles'
    CHECK (discipline IN ('singles','doubles','mixed_doubles')),
  gender TEXT NOT NULL DEFAULT 'mixed' CHECK (gender IN ('m','f','mixed')),
  birth_year_from INTEGER,
  birth_year_to INTEGER,
  scheme_id TEXT,
  best_of INTEGER NOT NULL DEFAULT 5 CHECK (best_of IN (3,5,7)),
  max_entries INTEGER,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','entry','draw','running','finished','archived')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_events_order ON tournament_events(tournament_id, ordinal);

-- 4. Участник разряда: спортсмен или пара.
CREATE TABLE IF NOT EXISTS event_entrants (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES tournament_events(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'single' CHECK (kind IN ('single','team')),
  -- Для одиночного — ссылка на спортсмена; для пары пусто, состав в entrant_members.
  athlete_id TEXT REFERENCES athletes(id),
  display_name TEXT NOT NULL DEFAULT '',
  seed INTEGER NOT NULL DEFAULT 0,
  rating_at_draw REAL NOT NULL DEFAULT 0,
  rating_source TEXT NOT NULL DEFAULT 'club'
    CHECK (rating_source IN ('club','external','manual')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','confirmed','withdrawn','disqualified')),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Один спортсмен — один раз в одном разряде.
CREATE UNIQUE INDEX IF NOT EXISTS idx_entrant_single
  ON event_entrants(event_id, athlete_id) WHERE athlete_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_entrants_event ON event_entrants(event_id, seed);

CREATE TABLE IF NOT EXISTS entrant_members (
  entrant_id TEXT NOT NULL REFERENCES event_entrants(id) ON DELETE CASCADE,
  athlete_id TEXT NOT NULL REFERENCES athletes(id),
  role TEXT NOT NULL DEFAULT 'player',
  PRIMARY KEY (entrant_id, athlete_id)
);
CREATE INDEX IF NOT EXISTS idx_entrant_members_athlete ON entrant_members(athlete_id);

-- 5. Этапы: группы, сетка, классификация.
CREATE TABLE IF NOT EXISTS event_stages (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES tournament_events(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('groups','bracket','classification')),
  title TEXT NOT NULL,
  -- rounds, advance, finals, all_places, split_by_gender — всё в одном JSON.
  params TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_stage_order ON event_stages(event_id, ordinal);

CREATE TABLE IF NOT EXISTS event_stage_groups (
  stage_id TEXT NOT NULL REFERENCES event_stages(id) ON DELETE CASCADE,
  no INTEGER NOT NULL,
  title TEXT NOT NULL,
  PRIMARY KEY (stage_id, no)
);

CREATE TABLE IF NOT EXISTS event_stage_entries (
  stage_id TEXT NOT NULL REFERENCES event_stages(id) ON DELETE CASCADE,
  entrant_id TEXT NOT NULL REFERENCES event_entrants(id) ON DELETE CASCADE,
  group_no INTEGER,
  seed INTEGER NOT NULL DEFAULT 0,
  source_stage INTEGER,
  source_place INTEGER,
  source_group INTEGER,
  PRIMARY KEY (stage_id, entrant_id)
);
CREATE INDEX IF NOT EXISTS idx_stage_entries ON event_stage_entries(stage_id, group_no, seed);

-- 6. Встреча.
CREATE TABLE IF NOT EXISTS event_stage_matches (
  id TEXT PRIMARY KEY,
  stage_id TEXT NOT NULL REFERENCES event_stages(id) ON DELETE CASCADE,
  group_no INTEGER,
  round INTEGER NOT NULL DEFAULT 1,
  slot INTEGER NOT NULL DEFAULT 1,
  place_from INTEGER,
  place_to INTEGER,
  entrant_a TEXT REFERENCES event_entrants(id),
  entrant_b TEXT REFERENCES event_entrants(id),
  sets_a INTEGER,
  sets_b INTEGER,
  -- Счёт по партиям: [{"a":11,"b":7}, …]. Пустой массив — встреча не введена.
  games TEXT NOT NULL DEFAULT '[]',
  walkover INTEGER NOT NULL DEFAULT 0,
  walkover_side TEXT CHECK (walkover_side IN ('a','b')),
  winner_id TEXT REFERENCES event_entrants(id),
  status TEXT NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned','ready','running','done','canceled')),
  table_no INTEGER,
  scheduled_at TEXT,
  called_at TEXT,
  -- 1 — время поставлено вручную, автораскладка его не трогает.
  manual_schedule INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_matches_stage ON event_stage_matches(stage_id, group_no, round, slot);
CREATE INDEX IF NOT EXISTS idx_matches_schedule ON event_stage_matches(scheduled_at, table_no);

-- 7. История правок встречи.
CREATE TABLE IF NOT EXISTS match_revisions (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES event_stage_matches(id) ON DELETE CASCADE,
  actor_id TEXT,
  actor_email TEXT,
  before TEXT NOT NULL,
  after TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_match_revisions ON match_revisions(match_id, created_at DESC);

-- 8. История жеребьёвки и ручных перемещений.
CREATE TABLE IF NOT EXISTS draw_revisions (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES tournament_events(id) ON DELETE CASCADE,
  stage_id TEXT,
  actor_id TEXT,
  action TEXT NOT NULL CHECK (action IN ('generate','move','confirm','reseed')),
  before TEXT,
  after TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 9. Итоговые места разряда.
CREATE TABLE IF NOT EXISTS event_places (
  event_id TEXT NOT NULL REFERENCES tournament_events(id) ON DELETE CASCADE,
  entrant_id TEXT NOT NULL REFERENCES event_entrants(id) ON DELETE CASCADE,
  place INTEGER NOT NULL,
  place_note TEXT NOT NULL DEFAULT '',
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (event_id, entrant_id)
);
CREATE INDEX IF NOT EXISTS idx_event_places ON event_places(event_id, place);

-- 10. История рейтинга: клубный и внешний в одной таблице.
CREATE TABLE IF NOT EXISTS rating_changes (
  id TEXT PRIMARY KEY,
  athlete_id TEXT NOT NULL REFERENCES athletes(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('club','external')),
  before REAL NOT NULL DEFAULT 0,
  after REAL NOT NULL DEFAULT 0,
  delta REAL NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'manual'
    CHECK (source IN ('tournament','import','manual')),
  event_id TEXT REFERENCES tournament_events(id) ON DELETE SET NULL,
  reason TEXT NOT NULL DEFAULT '',
  actor_id TEXT,
  effective_on TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_rating_changes_athlete ON rating_changes(athlete_id, effective_on DESC);

-- 11. Тонкие права и журнал копий.
CREATE TABLE IF NOT EXISTS staff_permissions (
  staff_id TEXT NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  permission TEXT NOT NULL,
  PRIMARY KEY (staff_id, permission)
);

CREATE TABLE IF NOT EXISTS backup_runs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('cron','manual')),
  path TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ok',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
