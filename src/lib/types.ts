export type NewsCategory =
  | "school"
  | "competitions"
  | "results"
  | "announcements"
  | "enrollment"
  | "congratulations";

export const NEWS_CATEGORIES: { value: NewsCategory; label: string }[] = [
  { value: "school", label: "Новости школы" },
  { value: "competitions", label: "Соревнования" },
  { value: "results", label: "Результаты" },
  { value: "announcements", label: "Объявления" },
  { value: "enrollment", label: "Набор детей" },
  { value: "congratulations", label: "Поздравления и достижения" },
];

export const newsCategoryLabel = (value: string): string =>
  NEWS_CATEGORIES.find((c) => c.value === value)?.label ?? "Новости";

export interface NewsItem {
  id: string;
  slug: string;
  title: string;
  summary: string;
  body: string;
  category: NewsCategory;
  cover_path: string | null;
  meta_title?: string | null;
  meta_description?: string | null;
  is_demo: boolean;
  is_published: boolean;
  published_at: string;
  created_at: string;
  updated_at: string;
}

export type CompetitionStatus = "upcoming" | "ongoing" | "finished";

export const COMPETITION_STATUSES: { value: CompetitionStatus; label: string }[] = [
  { value: "upcoming", label: "Предстоящее" },
  { value: "ongoing", label: "Проходит" },
  { value: "finished", label: "Завершено" },
];

export const competitionStatusLabel = (value: string): string =>
  COMPETITION_STATUSES.find((c) => c.value === value)?.label ?? "";

export interface Competition {
  id: string;
  slug: string;
  title: string;
  description: string;
  location: string;
  starts_on: string;
  ends_on: string | null;
  age_categories: string[];
  status: CompetitionStatus;
  regulation_path: string | null;
  results_path: string | null;
  results_text: string | null;
  /** Плакат соревнования из папки «медиа» протокола. */
  poster_path: string | null;
  meta_title?: string | null;
  meta_description?: string | null;
  is_demo: boolean;
  is_published: boolean;
  created_at: string;
  updated_at: string;
}

export interface Coach {
  id: string;
  full_name: string;
  position: string;
  category: string | null;
  bio: string | null;
  achievements: string | null;
  contacts: string | null;
  photo_path: string | null;
  sort_order: number;
  is_published: boolean;
}

export type AchievementLevel = "oblast" | "respublika" | "international";

export const ACHIEVEMENT_LEVELS: { value: AchievementLevel; label: string }[] = [
  { value: "international", label: "Международный уровень" },
  { value: "respublika", label: "Республиканский уровень" },
  { value: "oblast", label: "Областной уровень" },
];

export const achievementLevelLabel = (value: string): string =>
  ACHIEVEMENT_LEVELS.find((c) => c.value === value)?.label ?? "";

export interface Achievement {
  id: string;
  year: string | null;
  level: AchievementLevel;
  title: string;
  athlete: string | null;
  place: string | null;
  description: string | null;
  sort_order: number;
  is_published: boolean;
}

export interface GalleryItem {
  id: string;
  title: string;
  image_path: string;
  category: string | null;
  sort_order: number;
  is_demo?: boolean;
  is_published: boolean;
}

export type DocumentCategory = "normative" | "activity" | "personal-data" | "other";

export const DOCUMENT_CATEGORIES: { value: DocumentCategory; label: string }[] = [
  { value: "normative", label: "Нормативные документы" },
  { value: "activity", label: "Деятельность учреждения" },
  { value: "personal-data", label: "Персональные данные" },
  { value: "other", label: "Другие материалы" },
];

export const documentCategoryLabel = (value: string): string =>
  DOCUMENT_CATEGORIES.find((c) => c.value === value)?.label ?? "Документы";

export interface DocumentItem {
  id: string;
  title: string;
  category: DocumentCategory;
  description: string | null;
  file_path: string | null;
  file_size: number | null;
  mime_type: string | null;
  sort_order: number;
  is_published: boolean;
}

export interface Location {
  id: string;
  name: string;
  address: string;
  phone: string | null;
  schedule_note: string | null;
  map_url: string | null;
  photo_path: string | null;
  sort_order: number;
  is_published: boolean;
}

export interface ScheduleEntry {
  id: string;
  group_name: string;
  coach: string | null;
  weekday: string;
  time_start: string;
  time_end: string;
  location_id: string | null;
  location_name?: string | null;
  location_address?: string | null;
  note: string | null;
  sort_order: number;
  is_published: boolean;
}

export interface HistoryEvent {
  id: string;
  year: string;
  title: string;
  description: string | null;
  sort_order: number;
  is_published: boolean;
}

export interface PageSeo {
  path: string;
  title: string;
  description: string;
  og_image: string | null;
  is_indexable: boolean;
  updated_at: string;
}

export type StaffRole = "admin" | "editor" | "organizer" | "viewer";

export interface StaffMember {
  id: string;
  email: string;
  display_name: string;
  role: StaffRole;
  is_active: number;
  created_at: string;
  last_login_at: string | null;
}

export interface FeedbackMessage {
  id: string;
  submitted_at: string;
  name: string;
  contact: string;
  topic: string;
  message: string;
  status: "new" | "read" | "archived";
  consent: number;
}

export interface AuditEntry {
  id: string;
  actor_email: string;
  action: string;
  entity: string;
  entity_id: string | null;
  details: string | null;
  created_at: string;
}

/** Одна попытка догрузки файлов в резервную копию. */
export interface BackupRun {
  id: string;
  kind: "cron" | "manual";
  path: string;
  size: number;
  status: "ok" | "failed";
  note: string;
  created_at: string;
}

/** Выгрузка базы в бакете копий: файл database.sql и его размер. */
export interface BackupDump {
  key: string;
  size: number;
  uploaded: string;
}

export interface MeInfo {
  user: { id: string; email: string; name: string; role: StaffRole } | null;
  setup_required: boolean;
  setup_available: boolean;
  demo_mode: boolean;
}

export interface SiteSettings {
  [key: string]: string;
}

export interface AdminStats {
  counts: {
    news: number;
    competitions: number;
    coaches: number;
    achievements: number;
    gallery: number;
    new_messages: number;
    demo: number;
  };
  empty_settings: string[];
  verification: Record<string, boolean>;
  recent_messages: { id: string; name: string; topic: string; submitted_at: string }[];
  role: StaffRole;
  demo_mode: boolean;
}

export interface Athlete {
  id: string;
  full_name: string;
  birth_year: number | null;
  gender: string;
  rating: number;
  is_active: boolean | number;
  /** Дата последнего турнира (YYYY-MM-DD); null — не участвовал ни разу. */
  last_tournament_on?: string | null;
  /** Архивный спортсмен: играет редко, в рейтинге не показывается и места не занимает. */
  is_archived?: boolean | number;
  created_at?: string;
  updated_at?: string;
}

/** Строка рейтинга в панели: клубный и внешний рядом, места по полу и общие. */
export interface AdminRatingRow {
  id: string;
  full_name: string;
  birth_year: number | null;
  birth_date: string | null;
  gender: string;
  sport_rank: string | null;
  rating: number;
  rating_external: number | null;
  rating_external_on: string | null;
  is_archived: number;
  needs_review: number;
  /** Место по клубному рейтингу среди всех спортсменов в рейтинге. */
  place_club: number | null;
  /** Место по клубному рейтингу среди своего пола. */
  place_gender: number | null;
  /** Место по внешнему рейтингу среди своего пола. */
  place_external: number | null;
}

export interface RatingChangeRow {
  id: string;
  kind: "club" | "external";
  before: number;
  after: number;
  delta: number;
  source: "tournament" | "import" | "manual";
  reason: string;
  effective_on: string;
  created_at: string;
}

/** Строка сверки: последняя запись истории против текущего рейтинга. */
export interface RatingCheckRow {
  id: string;
  full_name: string;
  rating: number;
  /** Значение из последней записи истории рейтинга. */
  history_rating: number;
  /** Дата турнира, к которому относится эта запись. */
  held_on: string;
  tournament_title: string;
}

/** Место внутри группового зачёта: по полу или по году рождения. */
export interface RatingGroupInfo {
  /** Пол («m», «f», «x») или год рождения («2011», «x»). */
  key: string;
  /** Подпись группы для интерфейса. */
  label: string;
  place: number;
  total: number;
}

export interface AthleteRating extends Athlete {
  /** Место в общем рейтинге; null — спортсмен в архиве и места не занимает. */
  place: number | null;
  /** Лига по рейтингу: 1 — 200 и больше, 2 — 199 и меньше; null — вне рейтинга. */
  league: number | null;
  /** Место в группе; null — общий зачёт или архивный спортсмен. */
  group: RatingGroupInfo | null;
}

export type TournamentFormat = "round_robin" | "groups_playoff" | "olympic";

export const TOURNAMENT_FORMATS: { value: TournamentFormat; label: string; hint: string }[] = [
  { value: "round_robin", label: "Круговой турнир в группах", hint: "Все играют с каждым в своей группе." },
  { value: "groups_playoff", label: "Группы + плей-офф", hint: "После групп сильнейшие выходят в сетку." },
  { value: "olympic", label: "Олимпийская система", hint: "Сетка на вылет без групп: проигравший выбывает." },
];

export interface Tournament {
  id: string;
  title: string;
  held_on: string;
  format: TournamentFormat;
  group_size: number;
  playoff_size: number;
  /** Длина встречи: до 3, 5 или 7 партий (2, 3 или 4 до победы). */
  best_of: number;
  coefficient: number;
  notes: string | null;
  is_published: boolean;
  is_finished: boolean;
  /** Показывать ли на странице турнира дату, время и стол каждой встречи. */
  show_schedule: boolean;
  /** Параметры авторасстановки: начало первой волны, число столов, длина встречи. */
  schedule_start: string;
  schedule_tables: number;
  schedule_minutes: number;
  created_at?: string;
  updated_at?: string;
  participants?: number;
  matches?: number;
  played?: number;
  /** Сколько мест записано в турнире: у конструктора — из tournament_places. */
  places?: number;
  winner?: string | null;
  /** Все победители: у схемы «Группы 5–6» их столько, сколько групп. */
  winners?: string[];
  /** Сколько разрядов заведено: больше нуля — турнир собран в «Соревнованиях». */
  events?: number;
  /** Участники всех разрядов: у такого турнира вместо participants. */
  entrants?: number;
  /** Стадия соревнования с разрядами: draft, running, finished. */
  event_status?: string;
  /** Схема конструктора: round_robin, bracket, groups_bracket … Пусто у турниров прежних форматов. */
  scheme_id?: string | null;
  /** Короткое название схемы: «Группы + сетка». */
  scheme_title?: string | null;
}

export interface TournamentParticipant {
  athlete_id: string;
  full_name: string;
  birth_year: number | null;
  /** Лига по рейтингу: 1 — 200 и больше, 2 — 199 и меньше. Влияет только на время турнира. До жеребьёвки — null. */
  league: number | null;
  group_no: number | null;
  seed: number;
  rating_before: number;
  rating_after: number | null;
  place: number | null;
  wins: number;
  losses: number;
  projected_rating?: number | null;
  projected_delta?: number | null;
}

export interface TournamentMatch {
  id: string;
  stage: "group" | "playoff";
  group_no: number | null;
  round: number;
  slot: number;
  /** Блок сетки олимпийской системы: разыгрываемые им места. */
  place_from?: number | null;
  place_to?: number | null;
  /** Номер встречи в порядке игры (олимпийская система): 1, 2, 3 … */
  number?: number | null;
  player_a: string;
  player_b: string;
  player_a_name: string;
  player_b_name: string;
  score_a: number | null;
  score_b: number | null;
  /** Техническое поражение стороны A/B: 0 очков в таблице. */
  tech_loss_a: boolean;
  tech_loss_b: boolean;
  winner_id: string | null;
  delta_a: number | null;
  delta_b: number | null;
  /** Местные дата и время встречи: ГГГГ-ММ-ДДTЧЧ:ММ. */
  scheduled_at?: string | null;
  /** Номер стола; null — стол ещё не назначен. */
  table_no?: number | null;
  /** Когда встречу вызвали на стол (вызов снимается в null). */
  called_at?: string | null;
}

export interface TournamentStanding extends TournamentParticipant {
  played: number;
  wins: number;
  losses: number;
  /** Сумма очков: победа — 2, поражение — 1, техническое поражение — 0. */
  points: number;
  sets_for: number;
  sets_against: number;
  diff: number;
}

export interface TournamentGroup {
  group_no: number;
  standings: TournamentStanding[];
  matches: TournamentMatch[];
  /** Сколько человек в группе: от этого зависит длина встреч. */
  player_count: number;
  /** Встречи в группе играются до стольких партий (7, 5 или 3). */
  best_of: number;
  /** Сколько партий нужно выиграть для победы. */
  sets_to_win: number;
}

export interface TournamentPlayoffRound {
  round: number;
  /** Блок сетки: с какого по какое место (null для групп с плей-офф). */
  place_from: number | null;
  place_to: number | null;
  /** Подпись круга: «1/2 финала», «1/2 финала (9–16)», «5–6». */
  label: string;
  matches: TournamentMatch[];
  /** Сколько встреч должно быть в круге: остальные рисуются пустыми. */
  planned?: number;
  /** Круг добран из встреч вне схемы: жеребьёвку переделывали. */
  extra?: boolean;
  best_of: number;
  sets_to_win: number;
}

/** Лига — справочная информация: она определяет только время начала турнира. */
export interface TournamentLeague {
  league: number;
  title: string;
  start_time: string;
  participants: number;
  matches: number;
  played: number;
}

export interface TournamentDetail {
  tournament: Tournament;
  participants: TournamentParticipant[];
  leagues: TournamentLeague[];
  groups: TournamentGroup[];
  playoff: TournamentPlayoffRound[];
  group_done: boolean;
  can_playoff: boolean;
  can_finalize: boolean;
  champion: TournamentParticipant | null;
  match_count: number;
  played_count: number;
  /** Этапы турнира конструктора; у турниров прежних форматов пусто. */
  stages?: ConstructorStage[];
  /** Итоговые места турнира конструктора: появляются, когда схема доиграна. */
  places?: TournamentPlaceRow[];
  /** Разряды соревнования нового конструктора. */
  events?: PublicEventView[];
}

/** Группа или финал этапа турнира конструктора. */
export interface ConstructorStageGroup {
  group_no: number;
  title: string;
  /** Таблица группы; у финала пустая — места разыгрывает сетка. */
  standings: TournamentStanding[];
  matches: TournamentMatch[];
  /** Круги сетки финала; у групп пусто. */
  rounds: TournamentPlayoffRound[];
  player_count: number;
  best_of: number;
  sets_to_win: number;
}

/** Этап турнира конструктора: групповой круг или сетка. */
export interface ConstructorStage {
  no: number;
  kind: "groups" | "bracket";
  title: string;
  match_count: number;
  played_count: number;
  groups: ConstructorStageGroup[];
}

/** Итоговое место турнира конструктора. */
export interface TournamentPlaceRow {
  athlete_id: string;
  full_name: string;
  place: number;
  wins: number;
  losses: number;
  /** Откуда место: «Группа А», «Финал А», «Сетка». */
  note: string;
}

export interface RatingResponse {
  items: AthleteRating[];
  years: number[];
}

export interface TournamentListResponse {
  items: Tournament[];
  years: string[];
}

export interface ArchiveResult {
  id: string;
  athlete_id: string;
  full_name: string;
  birth_year: number | null;
  /** Пол спортсмена в базе: "m" или "f"; может быть пустым у архивных. */
  gender: string | null;
  place: number | null;
  age_category: string | null;
  event_kind: string | null;
  city: string | null;
}

export interface ArchiveCompetition {
  id: string;
  slug: string | null;
  title: string;
  starts_on: string;
  ends_on: string | null;
  location: string;
  age_categories: string[];
  results: ArchiveResult[];
}

export interface AthleteProfileResult {
  id: string;
  held_on: string | null;
  place: number | null;
  age_category: string | null;
  event_kind: string | null;
  city: string | null;
  source_title: string;
  competition_id: string | null;
  competition_slug: string | null;
  competition_title: string | null;
  starts_on: string | null;
}

/** Личная встреча из протокола: соперник, его карточка и счёт. */
export interface AthleteProfileMatch {
  id: string;
  held_on: string | null;
  stage: string | null;
  opponent_name: string;
  opponent_city: string | null;
  opponent_birth_year: number | null;
  opponent_rank: string | null;
  result: "win" | "loss" | "";
  score: string | null;
  source_title: string;
  competition_slug: string | null;
  competition_title: string | null;
}

/** Один шаг рейтинга школы: турнир и значение рейтинга после него. */
export interface AthleteProfileRating {
  id: string;
  held_on: string;
  rating_before: number;
  rating_after: number;
  delta: number;
  /** Пусто у итогов турнира, «откат турнира» у обратной записи. */
  reason: string;
  /** Пусто, если турнир удалён: история рейтинга остаётся без него. */
  tournament_title: string;
}

/** Карточка спортсмена: год рождения, разряд и история мест. */
export interface AthleteProfile {
  id: string;
  full_name: string;
  birth_year: number | null;
  sport_rank: string | null;
  results: AthleteProfileResult[];
  matches: AthleteProfileMatch[];
  /** Рейтинг после каждого завершённого турнира школы, от старого к новому. */
  rating_history?: AthleteProfileRating[];
}

/** Спортсмен, у которого сегодня день рождения. */
export interface BirthdayItem {
  id: string;
  full_name: string;
}

export interface ListResult<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
}

export interface CompetitionListResult extends ListResult<Competition> {
  /** Годы календаря с опубликованными соревнованиями — для фильтра по годам. */
  years: string[];
}

// ------------------------------------------------------------ конструктор 2

/** Соревнование с разрядами: строка списка в панели. */
export interface EventTournamentSummary {
  id: string;
  title: string;
  held_on: string;
  venue: string;
  organizer: string;
  days: number;
  time_start: string;
  time_end: string;
  rest_minutes: number;
  schedule_tables: number;
  schedule_minutes: number;
  event_status: string;
  is_published: number;
  is_finished: number;
  event_count: number;
  entrant_count: number;
  match_count: number;
  played_count: number;
}

/** Разряд соревнования. */
export interface EventAdmin {
  id: string;
  tournament_id: string;
  ordinal: number;
  title: string;
  discipline: string;
  gender: string;
  birth_year_from: number | null;
  birth_year_to: number | null;
  scheme_id: string | null;
  best_of: number;
  max_entries: number | null;
  /** Настройки раскладки этого разряда: у разных разрядов своё время и столы. */
  time_start: string;
  schedule_tables: number;
  schedule_minutes: number;
  rest_minutes: number;
  status: string;
  entrants?: number;
  matches?: number;
  played?: number;
}

/** Участник разряда: спортсмен или пара. */
export interface EventEntrant {
  id: string;
  event_id: string;
  kind: "single" | "team";
  athlete_id: string | null;
  display_name: string;
  seed: number;
  rating_at_draw: number;
  rating_source: string;
  status: string;
  note: string;
  birth_year: number | null;
  gender: string | null;
  city: string | null;
  organization: string | null;
  club_rating: number;
  external_rating: number | null;
  members: Array<{ athlete_id: string; full_name: string }>;
}

/** Встреча разряда со счётом по партиям. */
export interface EventMatch {
  id: string;
  group_no: number | null;
  round: number;
  slot: number;
  place_from: number | null;
  place_to: number | null;
  entrant_a: string | null;
  entrant_b: string | null;
  sets_a: number | null;
  sets_b: number | null;
  games: Array<{ a: number; b: number }>;
  /** Номер встречи в порядке игры; у групп и старых сеток null. */
  number?: number | null;
  /** Кто не явился: «a» или «b»; null — встреча сыграна. */
  walkover_side: string | null;
  winner_id: string | null;
  status: string;
  table_no: number | null;
  scheduled_at: string | null;
  called_at: string | null;
  a_name: string;
  b_name: string;
  a_seed: number | null;
  b_seed: number | null;
  round_title: string;
}

/** Таблица группы. */
export interface EventStandingRow {
  entrant_id: string;
  name: string;
  seed: number;
  played: number;
  wins: number;
  losses: number;
  points: number;
  sets_for: number;
  sets_against: number;
  diff: number;
  place: number;
}

/** Группа или финал этапа. */
export interface EventBoardGroup {
  no: number;
  title: string;
  standings: EventStandingRow[];
  matches: EventMatch[];
  /** Полная схема сетки: все блоки и круги, даже где пары ещё не известны. */
  rounds?: Array<{
    /** Диапазон мест блока; у двойной сетки его нет — части сетки разделены группой. */
    place_from: number | null;
    place_to: number | null;
    round: number;
    matches: number;
    order: number;
    label: string;
  }>;
}

/** Этап разряда: групповой круг или сетка. */
export interface EventBoardStage {
  id: string;
  ordinal: number;
  kind: "groups" | "bracket";
  title: string;
  params: Record<string, unknown>;
  groups: EventBoardGroup[];
  match_count: number;
  played_count: number;
}

/** Итоговое место разряда. */
export interface EventPlaceRow {
  entrant_id: string;
  place: number;
  note: string;
  wins?: number;
  losses?: number;
}

/** Разряд на публичной странице турнира. */
export interface PublicEventView {
  id: string;
  title: string;
  gender: string;
  discipline: string;
  best_of: number;
  birth_year_from: number | null;
  birth_year_to: number | null;
  entrants: Array<{
    name: string;
    seed: number;
    rating: number;
    /** Год рождения: показывается рядом с фамилией в блоках сетки. */
    birth_year: number | null;
    city: string | null;
    organization: string | null;
  }>;
  stages: Array<{
    ordinal: number;
    kind: "groups" | "bracket";
    title: string;
    /** Формат сетки: у двойной олимпийской — "double". */
    format?: string | null;
    groups: Array<{
      no: number;
      title: string;
      standings: Array<{
        name: string;
        /** id спортсмена в базе: по нему страница ведёт в карточку; null — не привязан. */
        athlete_id?: string | null;
        /** Год рождения: показывается колонкой сразу после фамилии. */
        birth_year: number | null;
        place: number;
        played: number;
        wins: number;
        losses: number;
        points: number;
        sets_for: number;
        sets_against: number;
        diff: number;
      }>;
      matches: Array<{
        round: number;
        round_title: string;
        /** Блок сетки: с какого по какое место разыгрывает встреча. */
        place_from: number | null;
        place_to: number | null;
        /** Номер встречи в порядке игры: 1, 2, 3 … */
        number: number | null;
        a_name: string;
        b_name: string;
        sets_a: number | null;
        sets_b: number | null;
        games: Array<{ a: number; b: number }>;
        walkover_side: string | null;
        winner: "a" | "b" | null;
        /** Номер стола; null — стол ещё не назначен. */
        table_no: number | null;
        /** Местные дата и время встречи: ГГГГ-ММ-ДДTЧЧ:ММ:СС. */
        scheduled_at: string | null;
        /** Когда встречу вызвали на стол; null — вызова не было. */
        called_at: string | null;
      }>;
      /** Полная схема сетки: все круги и блоки мест, даже без известных пар. */
      rounds: Array<{
        round: number;
        place_from: number | null;
        place_to: number | null;
        label: string;
        matches: number;
      }>;
    }>;
  }>;
  places: Array<{
    name: string;
    /** id спортсмена в базе: по нему страница ведёт в карточку; null — не привязан. */
    athlete_id?: string | null;
    /** Место внутри группы («Группа A») или в сетке («Сетка»). */
    place: number;
    /** Откуда место: «Группа A», «Финал A», «Сетка». */
    note: string;
    birth_year: number | null;
    /** Рейтинг на начало разряда; null — участник разряда не найден. */
    rating: number | null;
    /** Изменение рейтинга за разряд; null — участник разряда не найден. */
    delta: number | null;
    /** Рейтинг после разряда; null — участник разряда не найден. */
    rating_after: number | null;
  }>;
}
