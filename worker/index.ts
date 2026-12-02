import { ApiProblem, decodeSegment, fail, isApiProblem, ok } from "./lib/http";
import { ensureSchema } from "./lib/bootstrap";
import {
  getAthlete,
  getCompetition,
  getNews,
  health,
  listAchievements,
  listArchive,
  listBirthdays,
  listCoaches,
  listCompetitions,
  listDocuments,
  listGallery,
  listHistory,
  listLocations,
  listNews,
  listResults,
  listSchedule,
  publicSettings,
  submitFeedback,
} from "./api/public";
import { changePassword, login, logout, me, setup } from "./api/auth";
import { handleAdmin } from "./api/admin";
import { getTournament, listRating, listTournaments } from "./api/tournaments";
import { serveFile } from "./api/files";
import { serveSpa } from "./meta";
import { renewSession } from "./lib/auth";
import { syncFiles } from "./lib/backup";
import { robots, sitemap } from "./sitemap";

function hasFileExtension(pathname: string): boolean {
  const last = pathname.split("/").pop() ?? "";
  return last.includes(".");
}

// Vite складывает в /assets только сгенерированные файлы с хешем содержимого
// в имени. Такие файлы можно кешировать на год вперёд: при изменении кода
// меняется имя, а уже скачанные версии остаются валидными.
const HASHED_ASSET_PATH = /^\/assets\/[^/]+-[A-Za-z0-9_-]{6,}\.[a-z0-9]+$/i;
const IMMUTABLE_CACHE = "public, max-age=31536000, immutable";

const NOT_FOUND = () =>
  new Response("Файл не найден", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });

async function serveAsset(request: Request, assets: Fetcher, pathname: string): Promise<Response> {
  const response = await assets.fetch(request);
  const contentType = response.headers.get("Content-Type") ?? "";
  // Несуществующий файл отдаётся SPA-фолбэком: index.html с кодом 200. Для
  // скриптов и картинок это хуже честного 404 — браузер пытается исполнить HTML
  // как модуль, и вкладка остаётся с пустым экраном без внятной причины.
  if (response.status === 200 && contentType.startsWith("text/html") && !pathname.endsWith("/index.html")) {
    return NOT_FOUND();
  }
  // Такой HTML нельзя кешировать на год, иначе браузер надолго запомнит 404-путь.
  const cacheable =
    (response.status === 200 || response.status === 304) && !contentType.startsWith("text/html");
  if (!cacheable || !HASHED_ASSET_PATH.test(pathname)) return response;
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", IMMUTABLE_CACHE);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function apiRoute(request: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname;
  const method = request.method;
  const segments = path.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  const head = segments[0] ?? "";
  const rest = segments.slice(1);
  const isRead = method === "GET" || method === "HEAD";

  if (head === "health") return health(env);
  if (head === "files") return serveFile(request, env, url);
  if (head === "admin") return handleAdmin(request, env, url);
  if (head === "auth") {
    const action = rest[0] ?? "";
    if (action === "me" && isRead) return me(request, env);
    if (action === "setup" && method === "POST") return setup(request, env);
    if (action === "login" && method === "POST") return login(request, env);
    if (action === "logout" && method === "POST") return logout(request, env);
    if (action === "change-password" && method === "POST") return changePassword(request, env);
    return fail(404, "not_found", "Действие не найдено.");
  }
  if (head === "settings" && isRead) return publicSettings(env);
  if (head === "news") {
    if (rest.length === 0 && isRead) return listNews(env, url);
    if (rest.length === 1 && isRead) return getNews(env, decodeSegment(rest[0]));
    return fail(405, "method_not_allowed", "Метод не поддерживается.");
  }
  if (head === "competitions") {
    if (rest.length === 0 && isRead) return listCompetitions(env, url);
    if (rest.length === 1 && isRead) return getCompetition(env, decodeSegment(rest[0]));
    return fail(405, "method_not_allowed", "Метод не поддерживается.");
  }
  if (head === "coaches" && isRead) return listCoaches(env);
  if (head === "achievements" && isRead) return listAchievements(env, url);
  if (head === "gallery" && isRead) return listGallery(env, url);
  if (head === "documents" && isRead) return listDocuments(env, url);
  if (head === "locations" && isRead) return listLocations(env);
  if (head === "schedule" && isRead) return listSchedule(env);
  if (head === "history" && isRead) return listHistory(env);
  if (head === "results" && isRead) return listResults(env);
  if (head === "archive" && isRead) return listArchive(env);
  if (head === "birthdays" && isRead) return listBirthdays(env);
  if (head === "athletes") {
    if (rest.length === 1 && isRead) return getAthlete(env, decodeSegment(rest[0]));
    return fail(404, "not_found", "Спортсмен не найден.");
  }
  if (head === "rating" && isRead) return listRating(env, url);
  if (head === "tournaments") {
    if (rest.length === 0 && isRead) return listTournaments(env, url);
    if (rest.length === 1 && isRead) return getTournament(env, decodeSegment(rest[0]));
    return fail(405, "method_not_allowed", "Метод не поддерживается.");
  }
  if (head === "feedback") {
    if (method === "POST") return submitFeedback(request, env);
    return fail(405, "method_not_allowed", "Отправьте форму методом POST.");
  }
  return fail(404, "not_found", "API-метод не найден.");
}

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  if (path.startsWith("/api/")) {
    return apiRoute(request, env, url);
  }
  if (path === "/sitemap.xml") return sitemap(env, url.origin);
  if (path === "/robots.txt") return robots(url.origin);
  if (path === "/healthz") return ok({ status: "ok" });
  if (hasFileExtension(path)) {
    if (!env.ASSETS) return fail(503, "not_deployed", "Статические файлы не подключены.");
    return serveAsset(request, env.ASSETS, path);
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return fail(405, "method_not_allowed", "Метод не поддерживается.");
  }
  return serveSpa(request, env, url);
}

export default {
  // Ночное копирование файлов по cron из wrangler.toml. Здесь только перенос
  // новых файлов: он укладывается в лимиты бесплатного плана (10 мс CPU).
  // Дамп базы делает scripts/backup-db.mjs вне воркера.
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      (async () => {
        await ensureSchema(env);
        const run = await syncFiles(env, "cron");
        if (run.status === "failed") console.error(`backup_failed ${run.note}`);
      })().catch((error) => console.error("backup_failed", error)),
    );
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const requestId = crypto.randomUUID().slice(0, 8);
    try {
      await ensureSchema(env);
      const url = new URL(request.url);
      const response = await route(request, env);
      // Продлеваем вход только на страницах и в API: картинки и стили не должны
      // писать в базу на каждую загрузку.
      if (hasFileExtension(url.pathname)) return response;
      return await renewSession(request, env, response);
    } catch (error) {
      if (isApiProblem(error)) {
        return fail(error.status, error.code, error.message, error.fields);
      }
      if (error instanceof ApiProblem) {
        return fail(error.status, error.code, error.message, error.fields);
      }
      console.error(`request_failed request_id=${requestId}`, error);
      return fail(500, "internal_error", "Внутренняя ошибка сервера. Попробуйте позже.");
    }
  },
} satisfies ExportedHandler<Env>;
