import type { CompetitionDraft } from "../../worker/lib/stages";
import type { DrawPreviewGroup, SchemeOption } from "../../worker/lib/events";
import type {
  Achievement,
  AdminRatingRow,
  AdminStats,
  ArchiveCompetition,
  ArchiveResult,
  Athlete,
  AthleteProfile,
  BirthdayItem,
  AuditEntry,
  BackupDump,
  BackupRun,
  Coach,
  Competition,
  CompetitionListResult,
  DocumentItem,
  FeedbackMessage,
  GalleryItem,
  HistoryEvent,
  ListResult,
  Location,
  MeInfo,
  NewsItem,
  PageSeo,
  RatingChangeRow,
  RatingCheckRow,
  RatingResponse,
  ScheduleEntry,
  SiteSettings,
  StaffMember,
  Tournament,
  TournamentDetail,
  TournamentListResponse,
  EventAdmin,
  EventEntrant,
  EventBoardStage,
  EventPlaceRow,
} from "./types";

/** Итог раскладки: что встало, что не влезло в день и о чём предупредить. */
export interface ScheduleRun {
  scheduled: number;
  unscheduled: string[];
  warnings: string[];
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number = 0,
    readonly fields: Record<string, string> = {},
    /** Данные ошибки, которые не помещаются в текстовые поля. */
    readonly details: unknown = null,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const NETWORK_MESSAGE = "Не удалось связаться с сервером. Проверьте подключение и повторите попытку.";
const GENERIC_MESSAGE = "Запрос не выполнен. Проверьте данные и повторите попытку.";

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  const method = (init.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") headers.set("X-CSRF", "1");
  if (init.body && typeof init.body === "string" && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  let response: Response;
  try {
    response = await fetch(path, { ...init, headers, credentials: "same-origin" });
  } catch (error) {
    if ((init.signal as AbortSignal | undefined)?.aborted) throw error;
    throw new ApiError(NETWORK_MESSAGE, "network_error");
  }
  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  const body = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  if (!response.ok || body?.ok === false) {
    const message =
      typeof body?.message === "string" && body.message.length > 0
        ? body.message
        : response.status === 401 || response.status === 403
          ? "Доступ не подтверждён. Войдите в панель управления."
          : GENERIC_MESSAGE;
    const fields =
      body?.fields && typeof body.fields === "object"
        ? (body.fields as Record<string, string>)
        : {};
    throw new ApiError(
      message,
      typeof body?.error === "string" ? body.error : "request_failed",
      response.status,
      fields,
      body?.details ?? null,
    );
  }
  return data as T;
}

function query(params: Record<string, string | number | boolean | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.set(key, String(value));
  }
  const result = search.toString();
  return result ? `?${result}` : "";
}

const get = <T>(path: string, signal?: AbortSignal) => request<T>(path, { signal });
const mutate = <T>(path: string, method: string, payload?: unknown) =>
  request<T>(path, {
    method,
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });

/** Сыгранная встреча, которую пересборка жеребьёвки сохранит или потеряет. */
export interface ConstructorRedrawMatch {
  stage_no: number;
  stage_title: string;
  group_no: number | null;
  player_a: string;
  player_b: string;
  score_a: number;
  score_b: number;
  /** Только у потерянных: пара разошлась по группам или встречалась дважды. */
  reason?: "pair_split" | "repeat";
}

/** План пересборки: сервер сам говорит, что останется, а что исчезнет. */
export interface ConstructorRedraw {
  athlete: string;
  kept: ConstructorRedrawMatch[];
  lost: ConstructorRedrawMatch[];
}

/** Спортсмен в списке выбора конструктора. */
export interface ConstructorAthlete {
  id: string;
  full_name: string;
  rating: number;
  birth_year: number | null;
  gender: string;
  is_archived: boolean;
}

/** Турнир, заведённый конструктором: сводка для списка и шапки страницы. */
export interface ConstructorTournament {
  id: string;
  title: string;
  held_on: string;
  scheme_id: string;
  /** Размер группы у схем с группами: 5 или 6. */
  group_size: number;
  best_of: number;
  /** Коэффициент турнира: по нему считается изменение рейтинга. */
  coefficient: number;
  is_published: number;
  is_finished: number;
  participants: number;
  matches: number;
  played: number;
  /** Сколько итоговых мест сохранено в базе. */
  places: number;
}

/** Рейтинг участника турнира конструктора: после итогов показывается «было → стало». */
export interface ConstructorRating {
  athlete_id: string;
  rating_before: number;
  rating_after: number | null;
}

/** Турнир конструктора вместе с этапами, группами, встречами и счётом. */
export interface ConstructorRecord {
  tournament: ConstructorTournament;
  draft: CompetitionDraft;
  ratings: ConstructorRating[];
}

export interface SettingsResponse {
  settings: SiteSettings;
  /** Открытый sitekey Turnstile для формы обратной связи; пусто, если защита выключена. */
  turnstile_sitekey?: string;
}

export const api = {
  public: {
    settings: (signal?: AbortSignal) => get<SettingsResponse>("/api/settings", signal),
    news: (params: { category?: string; q?: string; limit?: number; offset?: number }, signal?: AbortSignal) =>
      get<ListResult<NewsItem>>(`/api/news${query(params)}`, signal),
    newsItem: (slug: string, signal?: AbortSignal) =>
      get<{ item: NewsItem }>(`/api/news/${encodeURIComponent(slug)}`, signal),
    competitions: (
      params: {
        status?: string;
        q?: string;
        from?: string;
        to?: string;
        year?: string;
        age?: string;
        sort?: string;
        limit?: number;
        offset?: number;
      },
      signal?: AbortSignal,
    ) => get<CompetitionListResult>(`/api/competitions${query(params)}`, signal),
    competition: (slug: string, signal?: AbortSignal) =>
      get<{ item: Competition; results: ArchiveResult[] }>(
        `/api/competitions/${encodeURIComponent(slug)}`,
        signal,
      ),
    coaches: (signal?: AbortSignal) => get<{ items: Coach[] }>("/api/coaches", signal),
    achievements: (params: { level?: string; year?: string }, signal?: AbortSignal) =>
      get<{ items: Achievement[] }>(`/api/achievements${query(params)}`, signal),
    gallery: (params: { category?: string }, signal?: AbortSignal) =>
      get<{ items: GalleryItem[] }>(`/api/gallery${query(params)}`, signal),
    documents: (params: { category?: string }, signal?: AbortSignal) =>
      get<{ items: DocumentItem[] }>(`/api/documents${query(params)}`, signal),
    locations: (signal?: AbortSignal) => get<{ items: Location[] }>("/api/locations", signal),
    schedule: (signal?: AbortSignal) => get<{ items: ScheduleEntry[] }>("/api/schedule", signal),
    history: (signal?: AbortSignal) => get<{ items: HistoryEvent[] }>("/api/history", signal),
    results: (signal?: AbortSignal) => get<{ items: Competition[] }>("/api/results", signal),
    archive: (signal?: AbortSignal) => get<{ items: ArchiveCompetition[] }>("/api/archive", signal),
    birthdays: (signal?: AbortSignal) => get<{ items: BirthdayItem[]; date: string }>("/api/birthdays", signal),
    athlete: (id: string, signal?: AbortSignal) =>
      get<{ item: AthleteProfile }>(`/api/athletes/${encodeURIComponent(id)}`, signal),
    feedback: (payload: Record<string, unknown>) =>
      mutate<{ accepted: boolean; message?: string }>("/api/feedback", "POST", payload),
    rating: (
      params: { q?: string; year?: string; gender?: string; scope?: string; league?: string },
      signal?: AbortSignal,
    ) =>
      get<RatingResponse>(`/api/rating${query(params)}`, signal),
    tournaments: (params: { year?: string }, signal?: AbortSignal) =>
      get<TournamentListResponse>(`/api/tournaments${query(params)}`, signal),
    tournament: (id: string, signal?: AbortSignal) =>
      get<{ item: TournamentDetail }>(`/api/tournaments/${encodeURIComponent(id)}`, signal),
  },
  auth: {
    me: (signal?: AbortSignal) => get<MeInfo>("/api/auth/me", signal),
    setup: (payload: { token: string; name: string; email: string; password: string }) =>
      mutate<{ user: MeInfo["user"] }>("/api/auth/setup", "POST", payload),
    login: (payload: { email: string; password: string }) =>
      mutate<{ user: MeInfo["user"] }>("/api/auth/login", "POST", payload),
    logout: () => mutate<{ logged_out: boolean }>("/api/auth/logout", "POST"),
    changePassword: (payload: { current_password: string; new_password: string }) =>
      mutate<{ message: string }>("/api/auth/change-password", "POST", payload),
  },
  admin: {
    stats: (signal?: AbortSignal) => get<AdminStats>("/api/admin/stats", signal),
    list: <T>(resource: string, signal?: AbortSignal) =>
      get<{ items: T[] }>(`/api/admin/${resource}`, signal),
    item: <T>(resource: string, id: string, signal?: AbortSignal) =>
      get<{ item: T }>(`/api/admin/${resource}/${id}`, signal),
    create: <T>(resource: string, payload: unknown) =>
      mutate<{ item: T }>(`/api/admin/${resource}`, "POST", payload),
    update: <T>(resource: string, id: string, payload: unknown) =>
      mutate<{ item: T }>(`/api/admin/${resource}/${id}`, "PUT", payload),
    remove: (resource: string, id: string) =>
      mutate<{ deleted: boolean }>(`/api/admin/${resource}/${id}`, "DELETE"),
    upload: (file: File) => {
      const form = new FormData();
      form.append("file", file);
      return request<{ path: string; url: string; size: number; mime: string }>("/api/admin/upload", {
        method: "POST",
        body: form,
      });
    },
    settings: (signal?: AbortSignal) =>
      get<{ items: { key: string; value: string; updated_at: string }[] }>("/api/admin/settings", signal),
    saveSettings: (values: SiteSettings) =>
      mutate<{ updated: number }>("/api/admin/settings", "PUT", { values }),
    seo: (signal?: AbortSignal) => get<{ items: PageSeo[] }>("/api/admin/seo", signal),
    saveSeo: (path: string, payload: Partial<PageSeo>) =>
      mutate<{ updated: boolean }>(`/api/admin/seo${query({ path })}`, "PUT", payload),
    staff: (signal?: AbortSignal) => get<{ items: StaffMember[] }>("/api/admin/staff", signal),
    createStaff: (payload: unknown) => mutate<{ id: string }>("/api/admin/staff", "POST", payload),
    updateStaff: (id: string, payload: unknown) =>
      mutate<{ updated: boolean }>(`/api/admin/staff/${id}`, "PATCH", payload),
    removeStaff: (id: string) => mutate<{ deleted: boolean }>(`/api/admin/staff/${id}`, "DELETE"),
    messages: (status?: string, signal?: AbortSignal) =>
      get<{ items: FeedbackMessage[] }>(`/api/admin/messages${query({ status })}`, signal),
    updateMessage: (id: string, status: string) =>
      mutate<{ updated: boolean }>(`/api/admin/messages/${id}`, "PATCH", { status }),
    removeMessage: (id: string) => mutate<{ deleted: boolean }>(`/api/admin/messages/${id}`, "DELETE"),
    audit: (signal?: AbortSignal) => get<{ items: AuditEntry[] }>("/api/admin/audit", signal),
    backups: {
      list: (signal?: AbortSignal) =>
        get<{ items: BackupRun[]; dumps: BackupDump[] }>("/api/admin/backups", signal),
      run: () => mutate<{ item: BackupRun }>("/api/admin/backups", "POST"),
    },
    demoDelete: () => mutate<{ deleted: boolean }>("/api/admin/demo", "DELETE"),
    exportUrl: "/api/admin/export",
    tournaments: {
      list: (signal?: AbortSignal) => get<{ items: Tournament[] }>("/api/admin/tournaments", signal),
      item: (id: string, signal?: AbortSignal) =>
        get<{ item: TournamentDetail }>(`/api/admin/tournaments/${id}`, signal),
      create: (payload: unknown) => mutate<{ item: TournamentDetail }>("/api/admin/tournaments", "POST", payload),
      update: (id: string, payload: unknown) =>
        mutate<{ item: TournamentDetail }>(`/api/admin/tournaments/${id}`, "PUT", payload),
      remove: (id: string) => mutate<{ deleted: boolean }>(`/api/admin/tournaments/${id}`, "DELETE"),
      setParticipants: (id: string, athleteIds: string[]) =>
        mutate<{ item: TournamentDetail }>(`/api/admin/tournaments/${id}/participants`, "PUT", {
          athlete_ids: athleteIds,
        }),
      draw: (id: string) => mutate<{ item: TournamentDetail }>(`/api/admin/tournaments/${id}/draw`, "POST"),
      playoff: (id: string) => mutate<{ item: TournamentDetail }>(`/api/admin/tournaments/${id}/playoff`, "POST"),
      score: (
        id: string,
        matchId: string,
        scoreA: number | null,
        scoreB: number | null,
        techLossA = false,
        techLossB = false,
      ) =>
        mutate<{ item: TournamentDetail }>(`/api/admin/tournaments/${id}/matches/${matchId}`, "PATCH", {
          score_a: scoreA,
          score_b: scoreB,
          tech_loss_a: techLossA,
          tech_loss_b: techLossB,
        }),
      call: (id: string, matchId: string, called: boolean) =>
        mutate<{ item: TournamentDetail }>(
          `/api/admin/tournaments/${id}/matches/${matchId}/call`,
          "POST",
          { called },
        ),
      /** Дата/время и стол встречи; null снимает значение. */
      schedule: (id: string, matchId: string, payload: { scheduled_at: string | null; table_no: number | null }) =>
        mutate<{ item: TournamentDetail }>(
          `/api/admin/tournaments/${id}/matches/${matchId}/schedule`,
          "PATCH",
          payload,
        ),
      /** Расставляет дату, время и столы всех встреч по волнам. */
      generateSchedule: (id: string, payload: { start: string; tables: number; minutes: number; overwrite?: boolean }) =>
        mutate<{ item: TournamentDetail }>(`/api/admin/tournaments/${id}/schedule`, "POST", payload),
      finalize: (id: string) => mutate<{ item: TournamentDetail }>(`/api/admin/tournaments/${id}/finalize`, "POST"),
      reopen: (id: string) => mutate<{ item: TournamentDetail }>(`/api/admin/tournaments/${id}/reopen`, "POST"),
    },
    athletes: (signal?: AbortSignal) => get<{ items: Athlete[] }>("/api/admin/athletes", signal),
    ratings: {
      list: (params: { gender?: string; q?: string }, signal?: AbortSignal) =>
        get<{ items: AdminRatingRow[]; total: number }>(`/api/admin/ratings${query(params)}`, signal),
      history: (id: string, signal?: AbortSignal) =>
        get<{ items: RatingChangeRow[] }>(`/api/admin/ratings/${encodeURIComponent(id)}/history`, signal),
      adjust: (id: string, payload: { kind: "club" | "external"; value: number; reason: string }) =>
        mutate<{ updated: boolean; before: number; after: number }>(
          `/api/admin/ratings/${encodeURIComponent(id)}/adjust`,
          "POST",
          payload,
        ),
      /** Сверка: у кого последняя запись истории не совпадает с рейтингом. */
      check: (signal?: AbortSignal) => get<{ items: RatingCheckRow[] }>("/api/admin/ratings/check", signal),
    },
    constructor: {
      /** Настоящий список спортсменов школы для выбора участников. */
      athletes: (signal?: AbortSignal) =>
        get<{ items: ConstructorAthlete[] }>("/api/admin/constructor/athletes", signal),
      create: (payload: {
        title: string;
        held_on: string;
        scheme_id: string;
        /** Размер группы для схем «Группы + сетка» и «Группы + два финала». */
        group_size?: number;
        /** Сколько выходит из группы — у схемы «Группы + финальные группы». */
        advance?: number;
        /** Сколько будет финальных групп — там же. */
        finals?: number;
        best_of: number;
        athlete_ids: string[];
      }) =>
        mutate<{ item: ConstructorRecord | null }>("/api/admin/constructor/tournaments", "POST", payload),
      /**
       * Турнир конструктора. У турнира из «Соревнований» этапов нет: тогда
       * приходят его разряды, а сам турнир только показывается.
       */
      item: (id: string, signal?: AbortSignal) =>
        get<{ item: ConstructorRecord; events?: EventAdmin[] }>(
          `/api/admin/constructor/tournaments/${encodeURIComponent(id)}`,
          signal,
        ),
      /** Счёт встречи: null в обоих полях снимает результат. */
      score: (id: string, matchId: string, scoreA: number | null, scoreB: number | null) =>
        mutate<{ item: ConstructorRecord | null }>(
          `/api/admin/constructor/tournaments/${encodeURIComponent(id)}/matches/${encodeURIComponent(matchId)}`,
          "PATCH",
          { score_a: scoreA, score_b: scoreB },
        ),
      /** Вызов встречи на стол: отметка времени, которую ставит судья. */
      call: (id: string, matchId: string, called: boolean) =>
        mutate<{ item: ConstructorRecord | null }>(
          `/api/admin/constructor/tournaments/${encodeURIComponent(id)}/matches/${encodeURIComponent(matchId)}/call`,
          "PATCH",
          { called },
        ),
      /** Публикация турнира: флаг is_published открывает страницу /turniry/<id>. */
      publish: (id: string, published: boolean) =>
        mutate<{ item: ConstructorRecord | null }>(
          `/api/admin/constructor/tournaments/${encodeURIComponent(id)}`,
          "PATCH",
          { is_published: published },
        ),
      /** Название, дата, длина встречи и размер группы: формат меняется до первого счёта. */
      update: (
        id: string,
        payload: {
          title: string;
          held_on: string;
          best_of: number;
          group_size: number;
          advance?: number;
          finals?: number;
        },
      ) =>
        mutate<{ item: ConstructorRecord | null }>(
          `/api/admin/constructor/tournaments/${encodeURIComponent(id)}`,
          "PATCH",
          payload,
        ),
      /**
       * Добавляет участника: существующего по id или сразу заводит нового.
       * Без `confirm` сервер только проверит пересборку и ответит ошибкой
       * `redraw_required` с планом: что сохранится, а что пропадёт.
       */
      addParticipant: (
        id: string,
        payload:
          | { athlete_id: string; confirm?: boolean }
          | {
              new_athlete: { full_name: string; birth_year: number | null; gender: string; rating: number };
              confirm?: boolean;
            },
      ) =>
        mutate<{ item: ConstructorRecord | null; athlete: { id: string; full_name: string } | null }>(
          `/api/admin/constructor/tournaments/${encodeURIComponent(id)}/participants`,
          "POST",
          payload,
        ),
      /** Итоги: места по последнему этапу и пересчёт рейтинга участников. */
      finalize: (id: string) =>
        mutate<{ item: ConstructorRecord | null }>(
          `/api/admin/constructor/tournaments/${encodeURIComponent(id)}/finalize`,
          "POST",
        ),
      /** Отмена итогов: рейтинги возвращаются к значениям до турнира. */
      reopen: (id: string) =>
        mutate<{ item: ConstructorRecord | null }>(
          `/api/admin/constructor/tournaments/${encodeURIComponent(id)}/reopen`,
          "POST",
        ),
    },
    events: {
      tournament: (id: string, signal?: AbortSignal) =>
        get<{ item: { tournament: Record<string, unknown>; events: EventAdmin[] } }>(
          `/api/admin/events/tournaments/${encodeURIComponent(id)}`,
          signal,
        ),
      createTournament: (payload: {
        title: string;
        held_on: string;
        venue: string;
        organizer: string;
        days: number;
        time_start: string;
        time_end: string;
        tables: number;
        minutes: number;
        rest_minutes: number;
        events: Array<{
          title: string;
          discipline: string;
          gender: string;
          birth_year_from: number | null;
          birth_year_to: number | null;
          best_of: number;
        }>;
      }) => mutate<{ item: { tournament: Record<string, unknown> } }>("/api/admin/events/tournaments", "POST", payload),
      updateTournament: (id: string, payload: Record<string, unknown>) =>
        mutate<{ item: unknown }>(`/api/admin/events/tournaments/${encodeURIComponent(id)}`, "PATCH", payload),
      removeTournament: (id: string) =>
        mutate<{ deleted: boolean }>(`/api/admin/events/tournaments/${encodeURIComponent(id)}`, "DELETE"),
      addEvent: (id: string, payload: Record<string, unknown>) =>
        mutate<{ id: string }>(`/api/admin/events/tournaments/${encodeURIComponent(id)}/events`, "POST", payload),
      schedule: (id: string, payload: { start: string; tables: number; minutes: number; rest: number }) =>
        mutate<ScheduleRun>(
          `/api/admin/events/events/${encodeURIComponent(id)}/schedule`,
          "POST",
          payload,
        ),
      event: (id: string, signal?: AbortSignal) =>
        get<{
          item: {
            event: EventAdmin;
            tournament: Record<string, unknown>;
            entrants: EventEntrant[];
            board: { stages: EventBoardStage[] };
            places: EventPlaceRow[];
          };
        }>(`/api/admin/events/events/${encodeURIComponent(id)}`, signal),
      updateEvent: (id: string, payload: Record<string, unknown>) =>
        mutate<{ item: EventAdmin }>(`/api/admin/events/events/${encodeURIComponent(id)}`, "PATCH", payload),
      removeEvent: (id: string) =>
        mutate<{ deleted: boolean }>(`/api/admin/events/events/${encodeURIComponent(id)}`, "DELETE"),
      entries: (id: string, signal?: AbortSignal) =>
        get<{ items: EventEntrant[] }>(`/api/admin/events/events/${encodeURIComponent(id)}/entries`, signal),
      addEntries: (
        id: string,
        payload: {
          athlete_ids?: string[];
          pairs?: string[][];
          new_athletes?: Array<{ full_name: string; gender: string; birth_year: number | null }>;
          rating_source?: "club" | "external";
        },
      ) =>
        mutate<{ added: number; skipped: Array<{ name: string; reason: string }>; items: EventEntrant[] }>(
          `/api/admin/events/events/${encodeURIComponent(id)}/entries`,
          "POST",
          payload,
        ),
      patchEntrant: (id: string, payload: { status?: string; seed?: number; note?: string }) =>
        mutate<{ saved: boolean }>(`/api/admin/events/entrants/${encodeURIComponent(id)}`, "PATCH", payload),
      removeEntrant: (id: string) =>
        mutate<{ deleted: boolean }>(`/api/admin/events/entrants/${encodeURIComponent(id)}`, "DELETE"),
      seed: (id: string, rating_source: "club" | "external") =>
        mutate<{ items: EventEntrant[] }>(`/api/admin/events/events/${encodeURIComponent(id)}/seed`, "POST", { rating_source }),
      drawPreview: (id: string, payload: { groups: number; mode: string }) =>
        mutate<{ groups: DrawPreviewGroup[] }>(`/api/admin/events/events/${encodeURIComponent(id)}/draw/preview`, "POST", payload),
      drawApply: (id: string, payload: { groups: number; mode: string; force?: boolean; cross?: boolean }) =>
        mutate<{ item: { stages: EventBoardStage[] } }>(`/api/admin/events/events/${encodeURIComponent(id)}/draw/apply`, "POST", payload),
      bracket: (id: string, payload: { advance: number }) =>
        mutate<{ matches: number; qualifiers: number; item: { stages: EventBoardStage[] } }>(
          `/api/admin/events/events/${encodeURIComponent(id)}/bracket`,
          "POST",
          payload,
        ),
      /** Группы + финальные группы: второй этап тоже группами. */
      finalGroups: (id: string, payload: { advance: number; finals: number }) =>
        mutate<{ matches: number; qualifiers: number; item: { stages: EventBoardStage[] } }>(
          `/api/admin/events/events/${encodeURIComponent(id)}/final-groups`,
          "POST",
          payload,
        ),
      /** Группы + стыковые матчи: второй этап — группы по равным местам. */
      crossMatches: (id: string) =>
        mutate<{ matches: number; qualifiers: number; item: { stages: EventBoardStage[] } }>(
          `/api/admin/events/events/${encodeURIComponent(id)}/cross-matches`,
          "POST",
          {},
        ),
      /** Двойная олимпийская: верхняя и нижняя сетки, гранд-финал. */
      double: (id: string, force = false) =>
        mutate<{ matches: number; qualifiers: number; item: { stages: EventBoardStage[] } }>(
          `/api/admin/events/events/${encodeURIComponent(id)}/double`,
          "POST",
          { force },
        ),
      options: (id: string, signal?: AbortSignal) =>
        get<{ items: SchemeOption[] }>(`/api/admin/events/events/${encodeURIComponent(id)}/options`, signal),
      score: (matchId: string, games: Array<{ a: number; b: number }>) =>
        mutate<{ saved: boolean }>(`/api/admin/events/matches/${encodeURIComponent(matchId)}/score`, "PUT", { games }),
      /**
       * Итог встречи по партиям: при игре до 5 это 3:0, 3:1 или 3:2.
       * walkoverSide — сторона, которая не явилась: ей 0 очков, партии — 3:0.
       */
      scoreSets: (matchId: string, setsA: number, setsB: number, walkoverSide: "a" | "b" | null = null) =>
        mutate<{ saved: boolean }>(`/api/admin/events/matches/${encodeURIComponent(matchId)}/score`, "PUT", {
          sets_a: setsA,
          sets_b: setsB,
          walkover: walkoverSide,
        }),
      resetScore: (matchId: string) =>
        mutate<{ reset: boolean }>(`/api/admin/events/matches/${encodeURIComponent(matchId)}/score`, "DELETE"),
      patchMatch: (matchId: string, payload: { table_no?: number | null; scheduled_at?: string | null; called?: boolean }) =>
        mutate<{ saved: boolean }>(`/api/admin/events/matches/${encodeURIComponent(matchId)}`, "PATCH", payload),
      finish: (id: string) =>
        mutate<{ places: EventPlaceRow[]; complete: boolean }>(`/api/admin/events/events/${encodeURIComponent(id)}/finish`, "POST"),
    },
  },
};

export function fileUrl(path: string | null | undefined): string {
  if (!path) return "";
  if (/^https?:\/\//.test(path) || path.startsWith("/")) return path;
  return `/api/files/${path.split("/").map(encodeURIComponent).join("/")}`;
}
