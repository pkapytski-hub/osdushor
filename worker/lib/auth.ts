import {
  ApiProblem,
  constantTimeEqual,
  nowIso,
  parseCookies,
  sha256Hex,
  uuid,
} from "./http";

export const SESSION_COOKIE = "osdushor_sid";
const SESSION_HOURS = 12;
// crypto.subtle в Workers не принимает PBKDF2 с числом итераций выше 100 000:
// с 210 000 вход на проде падал с internal_error. Берём платформенный максимум.
const PBKDF2_ITERATIONS = 100_000;

// organizer ведёт турниры и спортсменов; настройки сайта и доступы — у admin.
// viewer видит панель только на чтение.
export type Role = "admin" | "editor" | "organizer" | "viewer";

export interface StaffUser {
  id: string;
  email: string;
  display_name: string;
  role: Role;
  is_active: number;
}

export interface SessionUser extends StaffUser {
  session_token: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export async function hashPassword(
  password: string,
): Promise<{ hash: string; salt: string; iterations: number }> {
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  const salt = bytesToBase64(saltBytes);
  const hash = await derivePassword(password, salt, PBKDF2_ITERATIONS);
  return { hash, salt, iterations: PBKDF2_ITERATIONS };
}

export async function verifyPassword(
  password: string,
  hash: string,
  salt: string,
  iterations: number,
): Promise<boolean> {
  let candidate: string;
  try {
    candidate = await derivePassword(password, salt, iterations);
  } catch {
    // Хеш с числом итераций выше платформенного предела проверить нельзя:
    // считаем пароль неверным, пока администратор его не сбросит.
    return false;
  }
  return constantTimeEqual(candidate, hash);
}

async function derivePassword(password: string, salt: string, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: base64ToBytes(salt),
      iterations,
    },
    key,
    256,
  );
  return bytesToBase64(new Uint8Array(bits));
}

export async function createSession(
  env: Env,
  staffId: string,
  userAgent: string,
): Promise<{ token: string; expiresAt: string; cookie: string }> {
  const token = bytesToBase64(crypto.getRandomValues(new Uint8Array(32)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  const tokenHash = await sha256Hex(token);
  const expires = new Date(Date.now() + SESSION_HOURS * 60 * 60 * 1000);
  await env.DB.prepare(
    "INSERT INTO sessions (token_hash, staff_id, expires_at, user_agent) VALUES (?, ?, ?, ?)",
  )
    .bind(tokenHash, staffId, expires.toISOString(), userAgent.slice(0, 250))
    .run();
  return {
    token,
    expiresAt: expires.toISOString(),
    cookie: sessionCookie(token, expires, env),
  };
}

function sessionCookie(token: string, expires: Date, env: Env): string {
  const secure = env.ENVIRONMENT === "production" || env.APP_ORIGIN?.startsWith("https://");
  return [
    `${SESSION_COOKIE}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Expires=${expires.toUTCString()}`,
    secure ? "Secure" : "",
  ]
    .filter(Boolean)
    .join("; ");
}

export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

export async function getSessionUser(request: Request, env: Env): Promise<SessionUser | null> {
  const token = parseCookies(request)[SESSION_COOKIE];
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    `SELECT s.token_hash, s.expires_at, u.id, u.email, u.display_name, u.role, u.is_active
     FROM sessions s JOIN staff u ON u.id = s.staff_id
     WHERE s.token_hash = ?`,
  )
    .bind(tokenHash)
    .first<{
      token_hash: string;
      expires_at: string;
      id: string;
      email: string;
      display_name: string;
      role: Role;
      is_active: number;
    }>();
  if (!row) return null;
  if (row.expires_at <= nowIso() || !row.is_active) {
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(tokenHash).run();
    return null;
  }
  return {
    id: row.id,
    email: row.email,
    display_name: row.display_name,
    role: row.role,
    is_active: row.is_active,
    session_token: tokenHash,
  };
}

// Сессия скользящая: пока панелью пользуются, срок сдвигается ещё на 12 часов,
// поэтому вход слетает только после 12 часов простоя. Срок двигаем, когда до
// конца осталось меньше 11 часов: база и cookie обновляются не чаще раза в час.
const RENEW_BEFORE_HOURS = SESSION_HOURS - 1;

export async function renewSession(
  request: Request,
  env: Env,
  response: Response,
): Promise<Response> {
  // Вход, выход, настройка и смена пароля ставят cookie сами — их ответ не трогаем.
  if (response.headers.has("Set-Cookie")) return response;
  const token = parseCookies(request)[SESSION_COOKIE];
  if (!token) return response;
  const now = Date.now();
  const expires = new Date(now + SESSION_HOURS * 3_600_000);
  const result = await env.DB.prepare(
    "UPDATE sessions SET expires_at = ? WHERE token_hash = ? AND expires_at > ? AND expires_at < ?",
  )
    .bind(
      expires.toISOString(),
      await sha256Hex(token),
      nowIso(),
      new Date(now + RENEW_BEFORE_HOURS * 3_600_000).toISOString(),
    )
    .run();
  if (!result.meta.changes) return response;
  const headers = new Headers(response.headers);
  headers.set("Set-Cookie", sessionCookie(token, expires, env));
  return new Response(response.body, { status: response.status, headers });
}

export async function requireUser(request: Request, env: Env): Promise<SessionUser> {
  const user = await getSessionUser(request, env);
  if (!user) throw new ApiProblem(401, "login_required", "Требуется вход в панель управления.");
  return user;
}

export async function requireAdmin(request: Request, env: Env): Promise<SessionUser> {
  const user = await requireUser(request, env);
  if (user.role !== "admin") {
    throw new ApiProblem(403, "forbidden", "Недостаточно прав для этого действия.");
  }
  return user;
}

export async function destroySession(request: Request, env: Env): Promise<void> {
  const token = parseCookies(request)[SESSION_COOKIE];
  if (!token) return;
  await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?")
    .bind(await sha256Hex(token))
    .run();
}

export async function staffCount(env: Env): Promise<number> {
  const row = await env.DB.prepare("SELECT COUNT(*) AS count FROM staff").first<{ count: number }>();
  return row?.count ?? 0;
}

export async function audit(
  env: Env,
  user: { id: string; email: string },
  action: string,
  entity: string,
  entityId: string | null,
  details?: string,
): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO audit_log (id, actor_id, actor_email, action, entity, entity_id, details) VALUES (?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(uuid(), user.id, user.email, action, entity, entityId, details?.slice(0, 500) ?? null)
    .run();
}
