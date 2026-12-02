import { useEffect, useMemo, useState } from "react";
import { History, Pencil, Search, X } from "lucide-react";
import { toast } from "sonner";
import { ApiError, api } from "@/lib/api";
import { useAsync } from "@/hooks/useAsync";
import { AdminCard, AdminPageHeader } from "./admin-ui";
import { Field, FormAlert, Select, TextInput } from "@/components/ui/Field";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAdmin } from "./AdminGuard";
import type { AdminRatingRow, RatingChangeRow } from "@/lib/types";

const GENDERS = [
  { value: "", label: "Все спортсмены" },
  { value: "m", label: "Мужской рейтинг" },
  { value: "f", label: "Женский рейтинг" },
];

function ratingText(value: number | null, digits = 1): string {
  if (value === null || value === undefined) return "—";
  return value.toFixed(digits).replace(/\.0$/, "");
}

export default function RatingsPage() {
  const { user } = useAdmin();
  const readOnly = user.role === "viewer";
  const [gender, setGender] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<AdminRatingRow | null>(null);
  const [historyFor, setHistoryFor] = useState<AdminRatingRow | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const list = useAsync(
    (signal) => api.admin.ratings.list({ gender, q: query }, signal),
    [gender, query],
  );
  const items = list.data?.items ?? [];
  const top = useMemo(() => items.slice(0, 3), [items]);

  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow="Спортсмены"
        title="Рейтинги"
        description="Клубный рейтинг считается по встречам турниров, внешний — загружается из книги федерации. Место в общем списке и среди своего пола считается по клубному рейтингу. Ручная правка сохраняется в истории с причиной."
      />

      <RatingCheckPanel />

      <AdminCard className="space-y-4">
        <div className="flex flex-wrap items-end gap-4">
          <Field label="Список" htmlFor="rating-gender">
            <Select id="rating-gender" value={gender} onChange={(event) => setGender(event.target.value)}>
              {GENDERS.map((entry) => (
                <option key={entry.value || "all"} value={entry.value}>
                  {entry.label}
                </option>
              ))}
            </Select>
          </Field>
          <div className="min-w-[220px] flex-1">
            <Field label="Поиск" htmlFor="rating-search">
              <div className="relative">
                <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-graphite-400" aria-hidden="true" />
                <TextInput
                  id="rating-search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Фамилия или имя"
                  className="pl-10"
                />
              </div>
            </Field>
          </div>
        </div>

        {list.loading && <p className="text-sm text-graphite-500">Загружаем рейтинг…</p>}
        {list.error && <FormAlert>{list.error}</FormAlert>}

        {!list.loading && !list.error && (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              {top.map((row, index) => (
                <div key={row.id} className="rounded-card border border-navy-100 bg-mist/40 px-4 py-3">
                  <p className="text-[11px] uppercase tracking-[0.14em] text-graphite-500">
                    {index + 1} место
                  </p>
                  <p className="mt-1 truncate font-medium text-navy-900">{row.full_name}</p>
                  <p className="text-xs text-graphite-500">
                    Клубный {ratingText(row.rating)} · внешний {ratingText(row.rating_external)}
                  </p>
                </div>
              ))}
            </div>

            <div className="overflow-x-auto">
              <table className="table-excel min-w-[760px] text-sm">
                <thead>
                  <tr className="border-b border-navy-100 text-left text-xs uppercase tracking-[0.08em] text-graphite-500">
                    <th className="px-3 py-3">Место</th>
                    <th className="px-3 py-3">Спортсмен</th>
                    <th className="px-3 py-3">Разряд</th>
                    <th className="px-3 py-3 text-right">Клубный</th>
                    <th className="px-3 py-3 text-right">Внешний</th>
                    <th className="px-3 py-3 text-right">Действия</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-navy-100">
                  {items.map((row) => (
                    <tr key={row.id} className={cn("hover:bg-mist/40", row.is_archived ? "text-graphite-500" : "text-graphite-800")}>
                      <td className="px-3 py-2.5 tabular-nums">
                        {row.place_club ?? "—"}
                        {row.place_gender ? <span className="ml-1 text-xs text-graphite-400">/{row.place_gender}</span> : null}
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="font-medium text-navy-900">{row.full_name}</p>
                        <p className="text-xs text-graphite-500">
                          {row.birth_year ?? "год не указан"}
                          {row.is_archived ? " · архив" : ""}
                          {row.needs_review ? " · проверить" : ""}
                        </p>
                      </td>
                      <td className="px-3 py-2.5">{row.sport_rank || "—"}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{ratingText(row.rating)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {ratingText(row.rating_external)}
                        {row.rating_external_on ? (
                          <span className="ml-1 text-xs text-graphite-400">на {formatDate(row.rating_external_on)}</span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex justify-end gap-1">
                          <button
                            type="button"
                            className="flex h-8 w-8 items-center justify-center text-graphite-500 hover:bg-mist hover:text-navy-900"
                            onClick={() => setHistoryFor(row)}
                            aria-label="История рейтинга"
                            title="История"
                          >
                            <History size={16} aria-hidden="true" />
                          </button>
                          {!readOnly && (
                            <button
                              type="button"
                              className="flex h-8 w-8 items-center justify-center text-graphite-500 hover:bg-mist hover:text-navy-900"
                              onClick={() => setEditing(row)}
                              aria-label="Изменить рейтинг"
                              title="Изменить"
                            >
                              <Pencil size={16} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {items.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-3 py-8 text-center text-graphite-500">
                        Никого не нашли. Измените фильтр или запрос.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-graphite-500">
              Показано {items.length}. Место до черты — общее, после черты — среди своего пола.
            </p>
          </>
        )}
      </AdminCard>

      {editing && (
        <RatingEditor
          row={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            list.reload();
          }}
        />
      )}

      {historyFor && <RatingHistoryPanel row={historyFor} onClose={() => setHistoryFor(null)} />}
    </div>
  );
}

/**
 * Сверка истории с рейтингом: показывает тех, у кого последняя запись истории
 * не совпадает с текущим рейтингом. Нужна, чтобы расхождения было видно без
 * запросов к базе.
 */
function RatingCheckPanel() {
  const check = useAsync((signal) => api.admin.ratings.check(signal), []);
  const items = check.data?.items ?? [];

  return (
    <AdminCard className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg normal-case tracking-normal">Сверка с историей</h2>
          <p className="mt-1 text-sm text-graphite-600">
            Спортсмены, у которых последняя запись истории не совпадает с текущим рейтингом. Сверяются только опубликованные турниры — их и показывает карточка на сайте. Разница считается как «сейчас минус история».
          </p>
        </div>
        <button type="button" className="btn btn-outline btn-sm" onClick={check.reload} disabled={check.loading}>
          {check.loading ? "Проверяем…" : "Обновить"}
        </button>
      </div>

      {check.error && <FormAlert>{check.error}</FormAlert>}

      {!check.loading && !check.error && items.length === 0 && (
        <p className="text-sm text-graphite-500">Расхождений нет: у всех, у кого есть история, она сходится с рейтингом.</p>
      )}

      {items.length > 0 && (
        <div className="overflow-x-auto">
          <table className="table-excel min-w-[680px] text-sm">
            <thead>
              <tr className="border-b border-navy-100 text-left text-xs uppercase tracking-[0.08em] text-graphite-500">
                <th className="px-3 py-3">Спортсмен</th>
                <th className="px-3 py-3 text-right">Сейчас</th>
                <th className="px-3 py-3 text-right">В истории</th>
                <th className="px-3 py-3 text-right">Разница</th>
                <th className="px-3 py-3">Последняя запись</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-navy-100">
              {items.map((row) => {
                const diff = row.rating - row.history_rating;
                return (
                  <tr key={row.id} className="hover:bg-mist/40 text-graphite-800">
                    <td className="px-3 py-2.5 font-medium text-navy-900">{row.full_name}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{ratingText(row.rating)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{ratingText(row.history_rating)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {diff > 0 ? `+${ratingText(diff)}` : ratingText(diff)}
                    </td>
                    <td className="px-3 py-2.5 text-graphite-600">
                      {formatDate(row.held_on)}
                      <span className="ml-1 text-xs text-graphite-400">{row.tournament_title}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </AdminCard>
  );
}

function RatingEditor({ row, onClose, onSaved }: { row: AdminRatingRow; onClose: () => void; onSaved: () => void }) {
  const [club, setClub] = useState(String(row.rating));
  const [external, setExternal] = useState(row.rating_external === null ? "" : String(row.rating_external));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const reasonText = reason.trim();
    if (reasonText.length < 3) return setError("Укажите причину изменения.");
    const nextClub = Number(club);
    const nextExternal = external.trim() === "" ? null : Number(external);
    if (!Number.isFinite(nextClub) || nextClub < 0) return setError("Клубный рейтинг — число от нуля.");
    if (nextExternal !== null && (!Number.isFinite(nextExternal) || nextExternal < 0)) {
      return setError("Внешний рейтинг — число от нуля или пустое поле.");
    }
    const changes: { kind: "club" | "external"; value: number }[] = [];
    if (nextClub !== row.rating) changes.push({ kind: "club", value: nextClub });
    if (nextExternal !== row.rating_external) {
      if (nextExternal === null) return setError("Внешний рейтинг нельзя стереть — укажите число.");
      changes.push({ kind: "external", value: nextExternal });
    }
    if (changes.length === 0) {
      toast.info("Значения не изменились");
      return;
    }
    setBusy(true);
    try {
      for (const change of changes) {
        await api.admin.ratings.adjust(row.id, { ...change, reason: reasonText });
      }
      toast.success("Рейтинг обновлён");
      onSaved();
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Не удалось сохранить рейтинг.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdminCard className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg normal-case tracking-normal">Изменить рейтинг</h2>
          <p className="mt-1 text-sm text-graphite-600">{row.full_name}</p>
        </div>
        <button type="button" className="flex h-8 w-8 items-center justify-center text-graphite-500 hover:text-navy-900" onClick={onClose} aria-label="Закрыть">
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      {error && <FormAlert>{error}</FormAlert>}
      <form onSubmit={save} className="grid gap-4 sm:grid-cols-2" noValidate>
        <Field label="Клубный рейтинг" htmlFor="rating-club">
          <TextInput id="rating-club" type="number" min={0} step="0.1" value={club} onChange={(event) => setClub(event.target.value)} />
        </Field>
        <Field label="Внешний рейтинг" htmlFor="rating-external" hint="Пустое поле — рейтинга нет.">
          <TextInput id="rating-external" type="number" min={0} step="0.1" value={external} onChange={(event) => setExternal(event.target.value)} />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Причина изменения" htmlFor="rating-reason" required hint="Например: «Перенос рейтинга из книги федерации».">
            <TextInput id="rating-reason" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} />
          </Field>
        </div>
        <div className="flex gap-2 sm:col-span-2">
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
            {busy ? "Сохраняем…" : "Сохранить"}
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={onClose} disabled={busy}>
            Отмена
          </button>
        </div>
      </form>
    </AdminCard>
  );
}

function RatingHistoryPanel({ row, onClose }: { row: AdminRatingRow; onClose: () => void }) {
  const history = useAsync((signal) => api.admin.ratings.history(row.id, signal), [row.id]);
  const items = history.data?.items ?? [];
  return (
    <AdminCard className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg normal-case tracking-normal">История рейтинга</h2>
          <p className="mt-1 text-sm text-graphite-600">{row.full_name}</p>
        </div>
        <button type="button" className="flex h-8 w-8 items-center justify-center text-graphite-500 hover:text-navy-900" onClick={onClose} aria-label="Закрыть">
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      {history.loading && <p className="text-sm text-graphite-500">Загружаем историю…</p>}
      {history.error && <FormAlert>{history.error}</FormAlert>}
      {!history.loading && !history.error && items.length === 0 && (
        <p className="text-sm text-graphite-500">Изменений пока нет.</p>
      )}
      {items.length > 0 && (
        <div className="overflow-x-auto">
          <table className="table-excel min-w-[560px] text-sm">
            <thead>
              <tr className="border-b border-navy-100 text-left text-xs uppercase tracking-[0.08em] text-graphite-500">
                <th className="px-3 py-2">Дата</th>
                <th className="px-3 py-2">Рейтинг</th>
                <th className="px-3 py-2 text-right">Было</th>
                <th className="px-3 py-2 text-right">Стало</th>
                <th className="px-3 py-2">Причина</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-navy-100">
              {items.map((item: RatingChangeRow) => (
                <tr key={item.id}>
                  <td className="px-3 py-2">{formatDate(item.effective_on)}</td>
                  <td className="px-3 py-2">{item.kind === "club" ? "Клубный" : "Внешний"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{ratingText(item.before)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{ratingText(item.after)}</td>
                  <td className="px-3 py-2 text-graphite-600">{item.reason || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </AdminCard>
  );
}
