import { useState } from "react";
import { Link } from "react-router-dom";
import { CalendarDays, Layers, Plus, Trash2, Trophy } from "lucide-react";
import { toast } from "sonner";
import { ApiError, api } from "@/lib/api";
import { useAsync } from "@/hooks/useAsync";
import { AdminPageHeader, ConfirmDialog } from "./admin-ui";
import { formatDate } from "@/lib/format";
import { cn, winnersLabel } from "@/lib/utils";
import { TOURNAMENT_FORMATS, type Tournament } from "@/lib/types";
import { schemeById } from "../../../worker/lib/schemes";

/** Чем ведётся турнир: разрядами, конструктором или прежним редактором. */
type Kind = "events" | "constructor" | "classic";

/** Всё, что нужно строке списка: вид турнира и то, что из него следует. */
function describe(item: Tournament) {
  const kind: Kind = (item.events ?? 0) > 0 ? "events" : item.scheme_id ? "constructor" : "classic";
  const participants = kind === "events" ? item.entrants ?? 0 : item.participants ?? 0;
  const finished =
    Boolean(item.is_finished) ||
    (kind === "events"
      ? item.event_status === "finished"
      : // У конструктора итоги — это записанные места: is_finished там не ставится.
        kind === "constructor" && participants > 0 && (item.places ?? 0) >= participants);
  const scheme = schemeById(item.scheme_id ?? "");
  return {
    kind,
    participants,
    finished,
    // Из строки открывается тот редактор, в котором турнир и ведётся.
    href:
      kind === "events"
        ? `/admin/events/${encodeURIComponent(item.id)}`
        : kind === "constructor"
          ? `/admin/konstruktor?id=${encodeURIComponent(item.id)}`
          : `/admin/tournaments/${item.id}`,
    label:
      kind === "events"
        ? `Разряды: ${item.events ?? 0}`
        : scheme
          ? `${scheme.title} · конструктор`
          : (TOURNAMENT_FORMATS.find((format) => format.value === item.format)?.label ?? "Турнир"),
    status: finished
      ? "Итоги подведены"
      : kind === "events" && item.event_status === "running"
        ? "Идёт"
        : item.is_published
          ? "Опубликован"
          : "Черновик",
  };
}

type Row = ReturnType<typeof describe>;

function deleteText(item: Tournament, view: Row): string {
  if (view.kind === "events") {
    const revert = view.finished
      ? " Рейтинги, начисленные за итоги, вернутся к значениям до турнира."
      : "";
    return `Турнир «${item.title}» будет удалён вместе с разрядами, составом, встречами и местами.${revert} Восстановить его не получится.`;
  }
  return `Турнир «${item.title}» будет удалён вместе с участниками, встречами и итоговыми местами, без возможности восстановления.`;
}

export default function TournamentsAdminPage() {
  const list = useAsync((signal) => api.admin.tournaments.list(signal), []);
  const items = list.data?.items ?? [];
  const [toDelete, setToDelete] = useState<{ item: Tournament; view: Row } | null>(null);
  const [busy, setBusy] = useState(false);

  const confirmDelete = async () => {
    if (!toDelete) return;
    setBusy(true);
    try {
      // Турнир с разрядами удаляется своим путём: он же возвращает рейтинги.
      if (toDelete.view.kind === "events") await api.admin.events.removeTournament(toDelete.item.id);
      else await api.admin.tournaments.remove(toDelete.item.id);
      toast.success("Турнир удалён");
      setToDelete(null);
      list.reload();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Не удалось удалить турнир");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow="Соревнования"
        title="Турниры"
        description="Один список всех турниров школы. Из строки открывается тот редактор, в котором турнир ведётся: разряды, конструктор или прежний редактор с подведением итогов и пересчётом рейтинга."
        actions={
          <Link to="/admin/events" className="btn btn-primary btn-sm">
            <Plus size={15} aria-hidden="true" /> Собрать турнир
          </Link>
        }
      />

      <div className="panel">
        {list.loading && (
          <div className="space-y-3 p-5">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="h-12 animate-pulse bg-navy-50" />
            ))}
          </div>
        )}
        {list.error && (
          <div className="p-6 text-sm text-accent-700">
            <p>{list.error}</p>
            <button type="button" className="btn btn-outline btn-sm mt-3" onClick={list.reload}>Повторить</button>
          </div>
        )}
        {!list.loading && !list.error && items.length === 0 && (
          <div className="p-10 text-center">
            <p className="font-display text-lg uppercase text-navy-900">Турниров пока нет</p>
            <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-graphite-500">
              Нажмите «Собрать турнир»: мастер заведёт турнир и его разряды, дальше — состав и жеребьёвка.
            </p>
            <Link to="/admin/events" className="btn btn-primary btn-sm mt-4">
              <Plus size={14} aria-hidden="true" /> Собрать турнир
            </Link>
          </div>
        )}
        {items.length > 0 && (
          <div className="overflow-x-auto">
            <table className="table-excel text-sm">
              <thead className="bg-mist text-[10px] uppercase tracking-[0.14em] text-graphite-500">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">Турнир</th>
                  <th scope="col" className="px-4 py-3 font-medium">Дата</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Участники</th>
                  <th scope="col" className="px-4 py-3 font-medium">Победитель</th>
                  <th scope="col" className="px-4 py-3 font-medium">Статус</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Действия</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-100">
                {items.map((item) => {
                  const view = describe(item);
                  // У турнира с разрядами победителей столько, сколько разрядов.
                  const podium = winnersLabel(
                    item.winners,
                    item.winner,
                    view.kind === "events" ? "разрядов" : undefined,
                  );
                  // У турниров прежних редакторов сначала отменяют итоги,
                  // удаление турнира с разрядами само возвращает рейтинги.
                  const locked = view.finished && view.kind !== "events";
                  return (
                    <tr key={item.id} className="hover:bg-mist/50">
                      <td className="px-4 py-3">
                        <span className="block font-medium text-navy-900">{item.title}</span>
                        <span className="mt-0.5 flex items-center gap-1.5 text-xs text-graphite-500">
                          {view.kind === "events" && <Layers size={12} aria-hidden="true" />}
                          {view.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-graphite-600">{formatDate(item.held_on)}</td>
                      <td className="px-4 py-3 text-right text-graphite-600">{view.participants}</td>
                      <td className="px-4 py-3 text-graphite-600">
                        {podium ? (
                          <span className="inline-flex items-center gap-1.5 text-accent-700">
                            <Trophy size={13} aria-hidden="true" /> {podium}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={cn(
                            "badge",
                            view.finished
                              ? "border border-emerald-600/30 bg-emerald-50 text-emerald-800"
                              : "border border-graphite-300 bg-mist text-graphite-500",
                          )}
                        >
                          {view.status}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-2">
                          <Link to={view.href} className="btn btn-outline btn-sm">
                            Открыть
                          </Link>
                          <button
                            type="button"
                            className="flex h-8 w-8 items-center justify-center text-graphite-500 hover:bg-accent-50 hover:text-accent-700 disabled:cursor-not-allowed disabled:text-graphite-300 disabled:hover:bg-transparent disabled:hover:text-graphite-300"
                            onClick={() => setToDelete({ item, view })}
                            disabled={locked}
                            aria-label={`Удалить турнир: ${item.title}`}
                            title={locked ? "Сначала отмените итоги турнира" : "Удалить"}
                          >
                            <Trash2 size={16} aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="flex items-start gap-2 border-l-2 border-navy-300 bg-white px-4 py-3 text-xs leading-relaxed text-graphite-500">
        <CalendarDays size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
        Турнир виден на сайте после публикации — кнопка в открытом турнире. Турнир с разрядами считает
        места по разрядам, конструктор — по этапам. Если нужен пересчёт рейтинга, турнир заводят в
        прежнем редакторе:{" "}
        <Link to="/admin/tournaments/new" className="text-navy-800 underline decoration-navy-300 underline-offset-2 hover:text-accent-600">
          Турнир прежнего формата
        </Link>
      </p>

      <ConfirmDialog
        open={Boolean(toDelete)}
        title="Удалить турнир?"
        text={toDelete ? deleteText(toDelete.item, toDelete.view) : ""}
        busy={busy}
        onCancel={() => setToDelete(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
