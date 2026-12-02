-- Схема базы данных сайта Гродненской ОСДЮШОР им. Ю. К. Культиясова.
-- Один источник истины: применяется воркером при первом обращении
-- и может быть применён вручную через wrangler d1 execute --file.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS site_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS staff (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  -- organizer ведёт турниры, но не меняет настройки сайта и доступы.
  -- viewer видит панель только на чтение.
  role TEXT NOT NULL CHECK (role IN ('admin', 'editor', 'organizer', 'viewer')),
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  iterations INTEGER NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  staff_id TEXT NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  reset_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS news (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'school',
  cover_path TEXT,
  meta_title TEXT,
  meta_description TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0,
  is_published INTEGER NOT NULL DEFAULT 1,
  published_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_news_published ON news(is_published, is_demo, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_news_category ON news(category);

CREATE TABLE IF NOT EXISTS competitions (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  starts_on TEXT NOT NULL,
  ends_on TEXT,
  age_categories TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'upcoming',
  regulation_path TEXT,
  results_path TEXT,
  results_text TEXT,
  -- Плакат соревнования (R2): показывается на странице календаря.
  poster_path TEXT,
  meta_title TEXT,
  meta_description TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0,
  is_published INTEGER NOT NULL DEFAULT 1,
  -- Страница из базы «Календарь соревнований» в Notion.
  notion_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_competitions_date ON competitions(starts_on, status);
CREATE INDEX IF NOT EXISTS idx_competitions_published ON competitions(is_published, is_demo);

CREATE TABLE IF NOT EXISTS coaches (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  position TEXT NOT NULL DEFAULT '',
  category TEXT,
  bio TEXT,
  achievements TEXT,
  contacts TEXT,
  photo_path TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_published INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS achievements (
  id TEXT PRIMARY KEY,
  year TEXT,
  level TEXT NOT NULL DEFAULT 'oblast',
  title TEXT NOT NULL,
  athlete TEXT,
  place TEXT,
  description TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_published INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_achievements_level ON achievements(level, year);

CREATE TABLE IF NOT EXISTS gallery_items (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  image_path TEXT NOT NULL,
  category TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_demo INTEGER NOT NULL DEFAULT 0,
  is_published INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'other',
  description TEXT,
  file_path TEXT,
  file_size INTEGER,
  mime_type TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_published INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS locations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  phone TEXT,
  schedule_note TEXT,
  map_url TEXT,
  photo_path TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_published INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS schedule_entries (
  id TEXT PRIMARY KEY,
  group_name TEXT NOT NULL,
  coach TEXT,
  weekday TEXT NOT NULL,
  time_start TEXT NOT NULL,
  time_end TEXT NOT NULL,
  location_id TEXT,
  note TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_published INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS history_events (
  id TEXT PRIMARY KEY,
  year TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_published INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS page_seo (
  path TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  og_image TEXT,
  is_indexable INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS feedback_messages (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  contact TEXT NOT NULL,
  topic TEXT NOT NULL DEFAULT 'general',
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',
  consent INTEGER NOT NULL DEFAULT 0,
  ip_hash TEXT,
  user_agent TEXT,
  submitted_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_feedback_status ON feedback_messages(status, submitted_at DESC);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  actor_id TEXT,
  actor_email TEXT,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  details TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at DESC);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Спортсмены школы и их текущий рейтинг. Рейтинг меняется только при
-- подведении итогов турнира, вручную его можно поправить в карточке.
CREATE TABLE IF NOT EXISTS athletes (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  birth_year INTEGER,
  -- Полная дата рождения нужна только для блока «Сегодня день рождения»:
  -- на страницах сайта показываются имя, год рождения и разряд.
  birth_date TEXT,
  gender TEXT NOT NULL DEFAULT '',
  rating REAL NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  -- Архивный спортсмен играет редко: в рейтинге не показывается и места в нём
  -- не занимает, но остаётся в базе — его можно найти по фамилии и включить в турнир.
  is_archived INTEGER NOT NULL DEFAULT 0,
  -- Внешний идентификатор страницы Notion: по нему импорт обновляет запись,
  -- а не создаёт дубль. Остальные поля — карточка из базы «Спортсмены».
  notion_id TEXT,
  sport_rank TEXT,
  group_name TEXT,
  coach TEXT,
  athlete_status TEXT,
  -- Имя и фамилия отдельно: посев и протоколы печатают «Фамилия И.»,
  -- а поиск дублей сравнивает нормализованное ФИО без регистра.
  last_name TEXT NOT NULL DEFAULT '',
  first_name TEXT NOT NULL DEFAULT '',
  name_key TEXT NOT NULL DEFAULT '',
  city TEXT,
  organization TEXT,
  -- Рейтинг федерации (из книги Excel) отдельно от клубного rating.
  rating_external REAL,
  rating_external_on TEXT,
  -- 1 — запись из импорта, которую нужно проверить руками (дубль, обрезанное имя).
  needs_review INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_athletes_rating ON athletes(is_active, rating DESC);
-- Не уникальный: в базе уже есть полные тёзки с одной датой рождения
-- (двойной импорт). Дубли помечаются needs_review и сливаются организатором.
CREATE INDEX IF NOT EXISTS idx_athletes_identity ON athletes(name_key, birth_date);
CREATE INDEX IF NOT EXISTS idx_athletes_city ON athletes(city);
CREATE INDEX IF NOT EXISTS idx_athletes_ext_rating ON athletes(rating_external DESC);

-- Турнир: групповой круг или группы с плей-офф.
CREATE TABLE IF NOT EXISTS tournaments (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  held_on TEXT NOT NULL,
  format TEXT NOT NULL DEFAULT 'round_robin' CHECK (format IN ('round_robin', 'groups_playoff', 'olympic')),
  -- Схема конструктора: round_robin, round_robin_2, bracket, groups_bracket,
  -- groups_two_finals. Пусто у турниров, заведённых до конструктора: для них
  -- схема выводится из format (см. schemeForLegacyFormat).
  scheme_id TEXT,
  group_size INTEGER NOT NULL DEFAULT 6,
  playoff_size INTEGER NOT NULL DEFAULT 8,
  -- Длина встречи выбирается в настройках: до 3, 5 или 7 партий (2, 3 или 4 до победы).
  best_of INTEGER NOT NULL DEFAULT 5,
  coefficient REAL NOT NULL DEFAULT 0.5,
  notes TEXT,
  is_published INTEGER NOT NULL DEFAULT 0,
  is_finished INTEGER NOT NULL DEFAULT 0,
  -- Расписание (дата, время, стол) включается для турнира отдельно:
  -- на части турниров оно не нужно, и тогда страница выглядит как раньше.
  show_schedule INTEGER NOT NULL DEFAULT 0,
  -- Параметры авторасстановки: начало, число столов, длина встречи.
  schedule_start TEXT NOT NULL DEFAULT '10:30',
  schedule_tables INTEGER NOT NULL DEFAULT 8,
  schedule_minutes INTEGER NOT NULL DEFAULT 15,
  -- Место, организатор и временные рамки игрового дня.
  venue TEXT NOT NULL DEFAULT '',
  organizer TEXT NOT NULL DEFAULT '',
  days INTEGER NOT NULL DEFAULT 1,
  time_start TEXT NOT NULL DEFAULT '10:00',
  time_end TEXT NOT NULL DEFAULT '18:00',
  rest_minutes INTEGER NOT NULL DEFAULT 10,
  -- draft | announced | running | finished
  event_status TEXT NOT NULL DEFAULT 'draft',
  -- Порядок критериев при равенстве очков и прочие правила: JSON.
  regulation TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tournaments_date ON tournaments(held_on DESC);
CREATE INDEX IF NOT EXISTS idx_tournaments_public ON tournaments(is_published, is_finished, held_on DESC);

CREATE TABLE IF NOT EXISTS tournament_participants (
  tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  athlete_id TEXT NOT NULL REFERENCES athletes(id) ON DELETE CASCADE,
  -- Лига определяется при жеребьёвке по рейтингу спортсмена:
  -- 1 лига — 200 и больше, 2 лига — 199 и меньше.
  league INTEGER,
  group_no INTEGER,
  seed INTEGER NOT NULL DEFAULT 0,
  rating_before REAL NOT NULL DEFAULT 0,
  rating_after REAL,
  place INTEGER,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tournament_id, athlete_id)
);
CREATE INDEX IF NOT EXISTS idx_tournament_participants ON tournament_participants(tournament_id, group_no);

-- Одна встреча. stage: group | playoff. В плей-офф round 1 — первый круг,
-- последний круг — финал. score_a/score_b — счёт по сетам.
CREATE TABLE IF NOT EXISTS tournament_matches (
  id TEXT PRIMARY KEY,
  tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  stage TEXT NOT NULL DEFAULT 'group' CHECK (stage IN ('group', 'playoff')),
  group_no INTEGER,
  round INTEGER NOT NULL DEFAULT 1,
  slot INTEGER NOT NULL DEFAULT 0,
  -- Олимпийская система доигрывает все места: у встречи есть блок сетки —
  -- с какого по какое место он разыгрывает (1–2, 3–4, 5–8, 9–16 …).
  place_from INTEGER,
  place_to INTEGER,
  player_a TEXT NOT NULL REFERENCES athletes(id),
  player_b TEXT NOT NULL REFERENCES athletes(id),
  score_a INTEGER,
  score_b INTEGER,
  tech_loss_a INTEGER NOT NULL DEFAULT 0,
  tech_loss_b INTEGER NOT NULL DEFAULT 0,
  winner_id TEXT,
  delta_a REAL,
  delta_b REAL,
  -- Расписание встречи: местные дата и время (ГГГГ-ММ-ДДTЧЧ:ММ) и номер стола.
  -- Показываются, только если у турнира включён show_schedule.
  scheduled_at TEXT,
  table_no INTEGER,
  -- Время вызова встречи на стол; NULL — встреча ещё не вызвана.
  called_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tournament_matches ON tournament_matches(tournament_id, stage, round, slot);

-- Конструктор соревнований: турнир собирается из этапов, у этапа есть группы
-- (для сетки — финалы), свой состав и свои встречи. Старые tournament_matches
-- остаются для турниров прежних форматов; новая модель нужна, чтобы у турнира
-- было несколько этапов: группы → сетка, группы → финал А и финал Б.
CREATE TABLE IF NOT EXISTS tournament_stages (
  id TEXT PRIMARY KEY,
  tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  -- Порядок этапа в турнире: 1, 2 …
  ordinal INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('groups', 'bracket')),
  title TEXT NOT NULL,
  -- Параметры схемы, с которыми этап создан (круги групп, сколько выходит, финалы).
  rounds INTEGER NOT NULL DEFAULT 1,
  advance INTEGER NOT NULL DEFAULT 0,
  finals INTEGER NOT NULL DEFAULT 1,
  all_places INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tournament_stages_order ON tournament_stages(tournament_id, ordinal);

CREATE TABLE IF NOT EXISTS tournament_stage_groups (
  stage_id TEXT NOT NULL REFERENCES tournament_stages(id) ON DELETE CASCADE,
  no INTEGER NOT NULL,
  title TEXT NOT NULL,
  PRIMARY KEY (stage_id, no)
);

-- Участник этапа: посев и группа (у сетки — номер финала). source_* хранят,
-- откуда человек пришёл: этап, место в группе и сама группа.
CREATE TABLE IF NOT EXISTS tournament_stage_entries (
  stage_id TEXT NOT NULL REFERENCES tournament_stages(id) ON DELETE CASCADE,
  athlete_id TEXT NOT NULL REFERENCES athletes(id) ON DELETE CASCADE,
  group_no INTEGER,
  seed INTEGER NOT NULL DEFAULT 0,
  source_stage INTEGER,
  source_place INTEGER,
  source_group INTEGER,
  PRIMARY KEY (stage_id, athlete_id)
);
CREATE INDEX IF NOT EXISTS idx_tournament_stage_entries ON tournament_stage_entries(stage_id, group_no, seed);

-- Встреча этапа. score_a/score_b — выигранные партии (3:1, 4:2 …).
-- group_no — группа этапа или номер финала; place_from/place_to — блок сетки.
CREATE TABLE IF NOT EXISTS tournament_stage_matches (
  id TEXT PRIMARY KEY,
  stage_id TEXT NOT NULL REFERENCES tournament_stages(id) ON DELETE CASCADE,
  group_no INTEGER,
  round INTEGER NOT NULL DEFAULT 1,
  slot INTEGER NOT NULL DEFAULT 1,
  place_from INTEGER,
  place_to INTEGER,
  player_a TEXT NOT NULL REFERENCES athletes(id),
  player_b TEXT NOT NULL REFERENCES athletes(id),
  score_a INTEGER,
  score_b INTEGER,
  called_at TEXT,
  tech_loss_a INTEGER NOT NULL DEFAULT 0,
  tech_loss_b INTEGER NOT NULL DEFAULT 0,
  winner_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tournament_stage_matches ON tournament_stage_matches(stage_id, group_no, round, slot);

-- Итоговые места турнира: одно место на участника, считается по последнему этапу.
CREATE TABLE IF NOT EXISTS tournament_places (
  tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  athlete_id TEXT NOT NULL REFERENCES athletes(id) ON DELETE CASCADE,
  place INTEGER NOT NULL,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (tournament_id, athlete_id)
);
CREATE INDEX IF NOT EXISTS idx_tournament_places ON tournament_places(tournament_id, place);

-- Конструктор соревнований: турнир → разряды → участники → этапы → встречи.
-- Таблицы tournament_* выше остаются для турниров прежних форматов.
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
  -- Свои параметры раскладки: разряды могут идти в разное время и на разных столах.
  time_start TEXT NOT NULL DEFAULT '10:00',
  schedule_tables INTEGER NOT NULL DEFAULT 8,
  schedule_minutes INTEGER NOT NULL DEFAULT 15,
  rest_minutes INTEGER NOT NULL DEFAULT 10,
  max_entries INTEGER,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','entry','draw','running','finished','archived')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_events_order ON tournament_events(tournament_id, ordinal);

-- Участник разряда: один спортсмен или пара.
CREATE TABLE IF NOT EXISTS event_entrants (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES tournament_events(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'single' CHECK (kind IN ('single','team')),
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
  -- Счёт по партиям: [{"a":11,"b":7}]. Пустой массив — встреча не введена.
  games TEXT NOT NULL DEFAULT '[]',
  walkover INTEGER NOT NULL DEFAULT 0,
  walkover_side TEXT CHECK (walkover_side IN ('a','b')),
  winner_id TEXT REFERENCES event_entrants(id),
  status TEXT NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned','ready','running','done','canceled')),
  table_no INTEGER,
  scheduled_at TEXT,
  called_at TEXT,
  manual_schedule INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_matches_stage ON event_stage_matches(stage_id, group_no, round, slot);
CREATE INDEX IF NOT EXISTS idx_matches_schedule ON event_stage_matches(scheduled_at, table_no);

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

-- История рейтинга: клубный и внешний в одной таблице.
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

-- Тонкие права организатора и журнал резервных копий.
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

CREATE TABLE IF NOT EXISTS rating_history (
  id TEXT PRIMARY KEY,
  athlete_id TEXT NOT NULL REFERENCES athletes(id) ON DELETE CASCADE,
  -- Турнир может исчезнуть: в конструкторе откат итогов — это удаление
  -- турнира. Ссылка тогда обнуляется, чтобы история рейтинга оставалась.
  tournament_id TEXT REFERENCES tournaments(id) ON DELETE SET NULL,
  held_on TEXT NOT NULL,
  rating_before REAL NOT NULL,
  rating_after REAL NOT NULL,
  delta REAL NOT NULL,
  -- Откат турнира не стирает прежние строки, а дописывает обратную: без
  -- пометки в карточке не понять, почему рейтинг шагнул назад.
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_rating_history_athlete ON rating_history(athlete_id, held_on DESC);
CREATE INDEX IF NOT EXISTS idx_rating_history_tournament ON rating_history(tournament_id);

-- Архив результатов из Notion: спортсмен и занятое им место. Это только
-- история — рейтинг школы считается по клубным турнирам и от этих строк не
-- зависит. Соревнование может быть не привязано, если его нет в календаре.
CREATE TABLE IF NOT EXISTS competition_results (
  id TEXT PRIMARY KEY,
  notion_id TEXT,
  competition_id TEXT REFERENCES competitions(id) ON DELETE CASCADE,
  athlete_id TEXT REFERENCES athletes(id) ON DELETE CASCADE,
  held_on TEXT,
  place INTEGER,
  age_category TEXT,
  event_kind TEXT,
  city TEXT,
  source_title TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_competition_results_notion ON competition_results(notion_id);
CREATE INDEX IF NOT EXISTS idx_competition_results_athlete ON competition_results(athlete_id, held_on DESC);
CREATE INDEX IF NOT EXISTS idx_competition_results_competition ON competition_results(competition_id, place);

-- Личные встречи из протоколов: с кем и как сыграл воспитанник. Строка пишется
-- только на спортсмена школы, соперник хранится текстом вместе с городом,
-- годом рождения и разрядом из списка участников. Эти данные дополняют место
-- в карточке спортсмена и на рейтинг школы не влияют.
CREATE TABLE IF NOT EXISTS competition_matches (
  id TEXT PRIMARY KEY,
  notion_id TEXT,
  competition_id TEXT REFERENCES competitions(id) ON DELETE CASCADE,
  athlete_id TEXT NOT NULL REFERENCES athletes(id) ON DELETE CASCADE,
  held_on TEXT,
  stage TEXT,
  opponent_name TEXT NOT NULL,
  opponent_city TEXT,
  opponent_birth_year INTEGER,
  opponent_rank TEXT,
  result TEXT NOT NULL DEFAULT '',
  score TEXT,
  source_title TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_competition_matches_notion ON competition_matches(notion_id);
CREATE INDEX IF NOT EXISTS idx_competition_matches_athlete ON competition_matches(athlete_id, held_on DESC);
CREATE INDEX IF NOT EXISTS idx_competition_matches_competition ON competition_matches(competition_id);

-- Настройки по умолчанию. Пустые значения — осознанные заготовки:
-- администрация заполняет их через панель, публичный сайт показывает «Уточняется».
INSERT OR IGNORE INTO site_settings (key, value) VALUES
  ('org_full_name', 'Гродненская областная специализированная детско-юношеская школа олимпийского резерва имени Ю. К. Культиясова'),
  ('org_short_name', 'Гродненская ОСДЮШОР им. Ю. К. Культиясова'),
  ('org_sport', 'Настольный теннис'),
  ('org_city', 'Гродно'),
  ('org_tagline', 'Воспитываем чемпионов. Открываем возможности.'),
  ('logo_path', ''),
  ('about_lead', 'Гродненская ОСДЮШОР им. Ю. К. Культиясова — учреждение спортивной подготовки, где дети и подростки делают первые шаги в настольном теннисе и растут до уверенных турнирных результатов.'),
  ('about_text', 'Школа сочетает системную спортивную подготовку с вниманием к каждому ребёнку: от первых занятий и базовой техники до тренировочных групп и соревновательной практики. Настольный теннис здесь — не только спорт, но и школа характера, дисциплины и уважения к сопернику.'),
  ('about_training', 'Тренировочный процесс строится последовательно: общая физическая подготовка, техника ударов и подач, работа у стола, тактика, игровая практика и участие в соревнованиях. Группы формируются с учётом возраста и уровня подготовки.'),
  ('about_halls', 'Сведения о спортивных залах и местах проведения занятий публикуются в разделе «Спортивные базы». Администрация школы может добавить адреса, фотографии и схему проезда.'),
  ('history_intro', 'История школы — это история тренеров, воспитанников и традиций настольного тенниса Гродненской области. Мы публикуем только подтверждённые сведения.'),
  ('history_note', 'Раздел находится в наполнении. Даты, имена основателей и значимые этапы будут добавлены администрацией после проверки архивных данных.'),
  ('enrollment_age', ''),
  ('enrollment_status', ''),
  ('enrollment_documents', ''),
  ('enrollment_schedule', ''),
  ('enrollment_contact_name', ''),
  ('enrollment_contact_phone', ''),
  ('enrollment_contact_email', ''),
  ('contact_email', 'tttennis.grodno@gmail.com'),
  ('contact_phone', ''),
  ('contact_address', ''),
  ('work_hours', ''),
  ('social_telegram', ''),
  ('social_vk', ''),
  ('social_instagram', ''),
  ('social_youtube', ''),
  ('official_unp', ''),
  ('official_registration', ''),
  ('official_legal_address', ''),
  ('official_superior', ''),
  ('official_work_hours', ''),
  ('official_reception', ''),
  ('official_note', 'Сведения об организации заполняются администрацией на основании учредительных документов.'),
  ('seo_title', 'Гродненская ОСДЮШОР им. Ю. К. Культиясова — настольный теннис в Гродно'),
  ('seo_description', 'Официальный сайт Гродненской ОСДЮШОР им. Ю. К. Культиясова: детская секция настольного тенниса в Гродно, набор детей, тренировки, календарь соревнований и достижения воспитанников.'),
  ('analytics_yandex', ''),
  ('analytics_google', ''),
  ('photo_disclaimer', 'На сайте используются иллюстративные фотографии. Фотографии воспитанников публикуются только с согласия законных представителей.'),
  ('contacts_verified', '0'),
  ('enrollment_verified', '0'),
  ('official_verified', '0');

INSERT OR IGNORE INTO page_seo (path, title, description) VALUES
  ('/', 'Гродненская ОСДЮШОР им. Ю. К. Культиясова — настольный теннис в Гродно', 'Официальный сайт школы олимпийского резерва по настольному теннису в Гродно: набор детей, тренировки, соревнования, результаты и достижения воспитанников.'),
  ('/o-shkole', 'О школе — Гродненская ОСДЮШОР им. Ю. К. Культиясова', 'О специализации, спортивной подготовке и традициях Гродненской ОСДЮШОР им. Ю. К. Культиясова. Настольный теннис для детей и подростков в Гродно.'),
  ('/istoriya', 'История школы — Гродненская ОСДЮШОР им. Ю. К. Культиясова', 'История Гродненской школы олимпийского резерва по настольному теннису: значимые этапы, тренеры и воспитанники.'),
  ('/trenery', 'Тренерский состав — настольный теннис в Гродно', 'Тренеры по настольному теннису Гродненской ОСДЮШОР им. Ю. К. Культиясова: квалификация, спортивные достижения и контакты.'),
  ('/nabor', 'Набор в секцию настольного тенниса в Гродно — ОСДЮШОР им. Ю. К. Культиясова', 'Как записать ребёнка в секцию настольного тенниса в Гродно: возраст приёма, документы, порядок собеседования и контакты школы.'),
  ('/raspisanie', 'Расписание занятий — настольный теннис, Гродно', 'Расписание тренировок по настольному теннису в Гродненской ОСДЮШОР им. Ю. К. Культиясова.'),
  ('/novosti', 'Новости школы — Гродненская ОСДЮШОР им. Ю. К. Культиясова', 'Новости, объявления, соревнования и результаты Гродненской ОСДЮШОР им. Ю. К. Культиясова.'),
  ('/kalendar', 'Календарь соревнований по настольному теннису — Гродненская область', 'Календарь соревнований по настольному теннису: даты, места проведения, возрастные категории и положения.'),
  ('/planner', 'Планировщик соревнований — настольный теннис, Гродно', 'Расчёт времени турнира по настольному теннису: число столов, туры группового этапа, финалы, запас времени и расписание встреч.'),
  ('/rezultaty', 'Результаты соревнований — настольный теннис, Гродно', 'Результаты соревнований по настольному теннису и достижения воспитанников Гродненской ОСДЮШОР им. Ю. К. Культиясова.'),
  ('/sportsmeny', 'Спортсмены и достижения — Гродненская ОСДЮШОР им. Ю. К. Культиясова', 'Достижения воспитанников школы на областных, республиканских и международных соревнованиях по настольному теннису.'),
  ('/fotogalereya', 'Фотогалерея — Гродненская ОСДЮШОР им. Ю. К. Культиясова', 'Фотографии тренировок, соревнований и награждений школы настольного тенниса в Гродно.'),
  ('/dokumenty', 'Документы — Гродненская ОСДЮШОР им. Ю. К. Культиясова', 'Нормативные документы, локальные акты и материалы о деятельности учреждения.'),
  ('/kontakty', 'Контакты и спортивные базы — Гродненская ОСДЮШОР им. Ю. К. Культиясова', 'Адреса спортивных баз, телефоны, режим работы и карта проезда к Гродненской ОСДЮШОР им. Ю. К. Культиясова.'),
  ('/obratnaya-svyaz', 'Обратная связь — Гродненская ОСДЮШОР им. Ю. К. Культиясова', 'Задайте вопрос администрации школы о наборе, тренировках и соревнованиях по настольному теннису.'),
  ('/oficialnaya-informaciya', 'Официальная информация — Гродненская ОСДЮШОР им. Ю. К. Культиясова', 'Сведения об организации, режим работы, нормативные документы и обязательная информация государственного учреждения.'),
  ('/politika-personalnyh-dannyh', 'Политика обработки персональных данных — Гродненская ОСДЮШОР им. Ю. К. Культиясова', 'Как школа обрабатывает и защищает персональные данные посетителей сайта и законных представителей воспитанников.'),
  ('/reyting', 'Рейтинг спортсменов — Гродненская ОСДЮШОР им. Ю. К. Культиясова', 'Текущий рейтинг воспитанников школы настольного тенниса в Гродно: победы, поражения и изменения после турниров.'),
  ('/turniry', 'Турниры школы — результаты и архив — Гродненская ОСДЮШОР', 'Турниры по настольному теннису Гродненской ОСДЮШОР: сетки, группы, результаты встреч, итоговые места и изменения рейтинга.');
