import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Plus, Trash2, Trophy, X } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { useAsync } from "@/hooks/useAsync";
import { formatDate } from "@/lib/format";
import { AdminCard, AdminPageHeader, ConfirmDialog } from "./admin-ui";
import { useAdmin } from "./AdminGuard";
import { cn } from "@/lib/utils";
import type { EventTournamentSummary } from "@/lib/types";

interface DraftEvent {
  title: string;
  discipline: string;
  gender: string;
  birth_year_from: string;
  birth_year_to: string;
  best_of: number;
}

// Поля формы тянутся по ширине колонки и не вылезают за карточку на узком экране.
const INPUT = "input w-full min-w-0";

const EMPTY_EVENT: DraftEvent = {
  title: "",
  discipline: "singles",
  gender: "mixed",
  birth_year_from: "",
  birth_year_to: "",
  best_of: 5,
};

function statusLabel(item: EventTournamentSummary): string {
  if (item.is_finished) return "Завершено";
  if (item.played_count > 0) return "Идёт";
  if (item.event_count > 0) return "Черновик";
  return "Без разрядов";
}

export default function EventTournamentsPage() {
  const { user } = useAdmin();
  const canEdit = user.role !== "viewer";
  const list = useAsync((signal) => api.admin.events.tournaments(signal), []);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toDelete, setToDelete] = useState<EventTournamentSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [form, setForm] = useState({
    title: "",
    held_on: new Date().toISOString().slice(0, 10),
    venue: "",
    organizer: "",
    days: 1,
    time_start: "10:00",
    time_end: "18:00",
    tables: 8,
    minutes: 15,
    rest_minutes: 10,
  });
  const [events, setEvents] = useState<DraftEvent[]>([{ ...EMPTY_EVENT, title: "Одиночный разряд" }]);
  const listRef = useRef<HTMLDivElement>(null);
  const scrollToNew = useRef(false);

  // Добавленный разряд показываем сразу: на телефоне он иначе остаётся ниже экрана.
  useEffect(() => {
    if (!scrollToNew.current) return;
    scrollToNew.current = false;
    const rows = listRef.current?.querySelectorAll<HTMLElement>("[data-event-row]");
    rows?.[rows.length - 1]?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [events.length]);

  const addEvent = () => {
    scrollToNew.current = true;
    setEvents((current) => [...current, { ...EMPTY_EVENT }]);
  };

  const patchEvent = (index: number, patch: Partial<DraftEvent>) =>
    setEvents((current) => current.map((item, i) => (i === index ? { ...item, ...patch } : item)));

  const submit = async () => {
    const rowErrors: Record<string, string> = {};
    events.forEach((event, index) => {
      if (event.title.trim().length < 2) {
        rowErrors[`events.${index}.title`] = "Название разряда — не короче двух символов.";
      }
    });
    if (Object.keys(rowErrors).length > 0) {
      setErrors(rowErrors);
      toast.error("Проверьте названия разрядов");
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      const result = await api.admin.events.createTournament({
        ...form,
        events: events.map((event) => ({
          title: event.title,
          discipline: event.discipline,
          gender: event.gender,
          birth_year_from: event.birth_year_from ? Number(event.birth_year_from) : null,
          birth_year_to: event.birth_year_to ? Number(event.birth_year_to) : null,
          best_of: event.best_of,
        })),
      });
      const id = String(result.item.tournament.id ?? "");
      toast.success("Соревнование создано");
      if (id) window.location.assign(`/admin/events/${id}`);
      else list.reload();
    } catch (error) {
      if (error instanceof ApiError) {
        setErrors(error.fields);
        toast.error(error.message);
      } else {
        toast.error("Не удалось создать соревнование");
      }
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await api.admin.events.removeTournament(toDelete.id);
      toast.success("Турнир удалён");
      setToDelete(null);
      list.reload();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Не удалось удалить турнир");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow="Соревнования"
        title="Собрать турнир"
        description="Мастер заводит турнир и его разряды. Дальше — состав, жеребьёвка, группы, сетки, счёт и протокол. Турниры прежнего формата остались в разделе «Старые турниры»."
        actions={
          canEdit ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreating((value) => !value)}>
              {creating ? <X size={15} aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />}
              {creating ? "Закрыть" : "Создать соревнование"}
            </button>
          ) : null
        }
      />

      {creating && canEdit && (
        <AdminCard>
          <h2 className="text-lg normal-case tracking-normal">Новое соревнование</h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="field min-w-0 sm:col-span-2">
              <span className="field-label">Название</span>
              <input
                className={cn(INPUT, errors.title && "input-error")}
                value={form.title}
                onChange={(event) => setForm({ ...form, title: event.target.value })}
                placeholder="Открытое первенство школы"
              />
              {errors.title && <span className="field-error">{errors.title}</span>}
            </label>
            <label className="field min-w-0">
              <span className="field-label">Дата</span>
              <input
                type="date"
                className={cn(INPUT, errors.held_on && "input-error")}
                value={form.held_on}
                onChange={(event) => setForm({ ...form, held_on: event.target.value })}
              />
              {errors.held_on && <span className="field-error">{errors.held_on}</span>}
            </label>
            <label className="field min-w-0">
              <span className="field-label">Место</span>
              <input
                className={INPUT}
                value={form.venue}
                onChange={(event) => setForm({ ...form, venue: event.target.value })}
              />
            </label>
            <label className="field min-w-0">
              <span className="field-label">Организатор</span>
              <input
                className={INPUT}
                value={form.organizer}
                onChange={(event) => setForm({ ...form, organizer: event.target.value })}
              />
            </label>
            <label className="field min-w-0">
              <span className="field-label">Столов</span>
              <input
                type="number"
                min={1}
                max={64}
                className={INPUT}
                value={form.tables}
                onChange={(event) => setForm({ ...form, tables: Number(event.target.value) || 1 })}
              />
            </label>
            <label className="field min-w-0">
              <span className="field-label">Минут на встречу</span>
              <input
                type="number"
                min={5}
                max={120}
                className={INPUT}
                value={form.minutes}
                onChange={(event) => setForm({ ...form, minutes: Number(event.target.value) || 15 })}
              />
            </label>
            <label className="field min-w-0">
              <span className="field-label">Отдых, минут</span>
              <input
                type="number"
                min={0}
                max={120}
                className={INPUT}
                value={form.rest_minutes}
                onChange={(event) => setForm({ ...form, rest_minutes: Number(event.target.value) || 0 })}
              />
            </label>
            <label className="field min-w-0">
              <span className="field-label">Начало</span>
              <input
                type="time"
                className={INPUT}
                value={form.time_start}
                onChange={(event) => setForm({ ...form, time_start: event.target.value })}
              />
            </label>
            <label className="field min-w-0">
              <span className="field-label">Конец</span>
              <input
                type="time"
                className={INPUT}
                value={form.time_end}
                onChange={(event) => setForm({ ...form, time_end: event.target.value })}
              />
            </label>
          </div>

          <p className="mt-3 text-xs text-graphite-500">
            Начало, столы, длина встречи и отдых получат все разряды — у каждого их можно поменять отдельно.
          </p>

          <div className="mt-6 flex items-center justify-between">
            <h3 className="text-sm font-semibold uppercase tracking-wider text-graphite-600">Разряды</h3>
            <button type="button" className="btn btn-outline btn-sm" onClick={addEvent}>
              <Plus size={14} aria-hidden="true" /> Добавить разряд
            </button>
          </div>
          {errors.events && <p className="mt-2 text-sm text-accent-700">{errors.events}</p>}
          <div className="mt-3 space-y-3" ref={listRef}>
            {events.map((event, index) => (
              <div key={index} data-event-row className="rounded-2xl border border-navy-100">
                <div className="flex items-center justify-between gap-2 border-b border-navy-100 bg-mist px-3 py-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-graphite-600">
                    Разряд {index + 1}
                  </span>
                  {events.length > 1 && (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 text-[12px] uppercase tracking-[0.12em] text-graphite-500 hover:text-accent-600"
                      onClick={() => setEvents((current) => current.filter((_, i) => i !== index))}
                    >
                      <X size={14} aria-hidden="true" /> Убрать
                    </button>
                  )}
                </div>
                <div className="grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-6">
                  <label className="field min-w-0 lg:col-span-2">
                    <span className="field-label">Название</span>
                    <input
                      className={cn(INPUT, errors[`events.${index}.title`] && "input-error")}
                      value={event.title}
                      onChange={(e) => patchEvent(index, { title: e.target.value })}
                      placeholder="Юноши 2012 г.р."
                    />
                    {errors[`events.${index}.title`] && (
                      <span className="field-error">{errors[`events.${index}.title`]}</span>
                    )}
                  </label>
                  <label className="field min-w-0">
                    <span className="field-label">Дисциплина</span>
                    <select
                      className={INPUT}
                      value={event.discipline}
                      onChange={(e) => patchEvent(index, { discipline: e.target.value })}
                    >
                      <option value="singles">Одиночный</option>
                      <option value="doubles">Парный</option>
                      <option value="mixed_doubles">Смешанный парный</option>
                    </select>
                  </label>
                  <label className="field min-w-0">
                    <span className="field-label">Пол</span>
                    <select
                      className={INPUT}
                      value={event.gender}
                      onChange={(e) => patchEvent(index, { gender: e.target.value })}
                    >
                      <option value="mixed">Все</option>
                      <option value="m">Юноши</option>
                      <option value="f">Девушки</option>
                    </select>
                  </label>
                  <div className="grid min-w-0 grid-cols-2 gap-2">
                    <label className="field min-w-0">
                      <span className="field-label">Год с</span>
                      <input
                        type="number"
                        inputMode="numeric"
                        className={INPUT}
                        value={event.birth_year_from}
                        onChange={(e) => patchEvent(index, { birth_year_from: e.target.value })}
                      />
                    </label>
                    <label className="field min-w-0">
                      <span className="field-label">по</span>
                      <input
                        type="number"
                        inputMode="numeric"
                        className={INPUT}
                        value={event.birth_year_to}
                        onChange={(e) => patchEvent(index, { birth_year_to: e.target.value })}
                      />
                    </label>
                  </div>
                  <label className="field min-w-0">
                    <span className="field-label">Партий</span>
                    <select
                      className={INPUT}
                      value={event.best_of}
                      onChange={(e) => patchEvent(index, { best_of: Number(e.target.value) })}
                    >
                      <option value={3}>до 3</option>
                      <option value={5}>до 5</option>
                      <option value={7}>до 7</option>
                    </select>
                  </label>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-4 flex justify-end">
            <button type="button" className="btn btn-primary" onClick={submit} disabled={busy}>
              {busy ? "Создаём…" : "Создать"}
            </button>
          </div>
        </AdminCard>
      )}

      <AdminCard className="p-0">
        {list.loading ? (
          <p className="p-6 text-sm text-graphite-500">Загружаем…</p>
        ) : list.error ? (
          <p className="p-6 text-sm text-accent-700">{list.error}</p>
        ) : (list.data?.items ?? []).length === 0 ? (
          <div className="p-10 text-center">
            <Trophy size={28} className="mx-auto text-graphite-300" aria-hidden="true" />
            <p className="mt-3 text-sm text-graphite-500">Соревнований пока нет. Создайте первое.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-excel">
              <thead>
                <tr>
                  <th>Соревнование</th>
                  <th>Дата</th>
                  <th className="text-right">Разряды</th>
                  <th className="text-right">Участники</th>
                  <th className="text-right">Встречи</th>
                  <th>Статус</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {(list.data?.items ?? []).map((item) => (
                  <tr key={item.id}>
                    <td>
                      <Link to={`/admin/events/${item.id}`} className="font-medium text-navy-900 hover:text-accent-700">
                        {item.title}
                      </Link>
                      {item.venue && <p className="text-xs text-graphite-500">{item.venue}</p>}
                    </td>
                    <td className="whitespace-nowrap">{formatDate(item.held_on)}</td>
                    <td className="text-right">{item.event_count}</td>
                    <td className="text-right">{item.entrant_count}</td>
                    <td className="text-right">
                      {item.played_count} / {item.match_count}
                    </td>
                    <td>
                      <span className={cn("badge", item.is_published ? "badge-green" : "badge-muted")}>
                        {item.is_published ? "На сайте" : "Черновик"}
                      </span>
                      <span className="ml-2 text-xs text-graphite-500">{statusLabel(item)}</span>
                    </td>
                    <td>
                      <div className="flex justify-end gap-2">
                        <Link to={`/admin/events/${item.id}`} className="btn btn-outline btn-sm">
                          Открыть
                        </Link>
                        {canEdit && (
                          <button
                            type="button"
                            className="flex h-8 w-8 items-center justify-center text-graphite-500 hover:bg-accent-50 hover:text-accent-700 disabled:cursor-not-allowed disabled:text-graphite-300 disabled:hover:bg-transparent disabled:hover:text-graphite-300"
                            onClick={() => setToDelete(item)}
                            aria-label={`Удалить турнир: ${item.title}`}
                            title="Удалить"
                          >
                            <Trash2 size={16} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AdminCard>

      <ConfirmDialog
        open={Boolean(toDelete)}
        title="Удалить турнир?"
        text={`Турнир «${toDelete?.title ?? ""}» будет удалён вместе с разрядами, составом, встречами и местами.${
          toDelete?.is_finished ? " Рейтинги, начисленные за итоги, вернутся к значениям до турнира." : ""
        } Восстановить его не получится.`}
        busy={deleting}
        onCancel={() => setToDelete(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
