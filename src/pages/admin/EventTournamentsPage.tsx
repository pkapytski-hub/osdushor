import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Plus, X } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { AdminCard, AdminPageHeader } from "./admin-ui";
import { useAdmin } from "./AdminGuard";
import { cn } from "@/lib/utils";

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

export default function EventTournamentsPage() {
  const { user } = useAdmin();
  const canEdit = user.role !== "viewer";
  const [busy, setBusy] = useState(false);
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
      else window.location.assign("/admin/tournaments");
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

  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow="Соревнования"
        title="Собрать турнир"
        description="Мастер заводит турнир и его разряды. Дальше — состав, жеребьёвка, группы, сетки, счёт и протокол. Все турниры школы собраны в разделе «Турниры»."
        actions={
          <Link to="/admin/tournaments" className="btn btn-outline btn-sm">
            К списку турниров
          </Link>
        }
      />

      {!canEdit && (
        <AdminCard>
          <p className="text-sm leading-relaxed text-graphite-500">
            У вас только просмотр: турниры заводит редактор. Список турниров — в разделе
            «Турниры».
          </p>
        </AdminCard>
      )}

      {canEdit && (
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

    </div>
  );
}
