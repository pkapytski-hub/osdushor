import { useState } from "react";
import { Link } from "react-router-dom";
import { CalendarDays, GitBranch, Plus, Trash2, Trophy } from "lucide-react";
import { toast } from "sonner";
import { ApiError, api } from "@/lib/api";
import { useAsync } from "@/hooks/useAsync";
import { AdminPageHeader, ConfirmDialog } from "./admin-ui";
import { formatDate } from "@/lib/format";
import { cn, winnersLabel } from "@/lib/utils";
import { TOURNAMENT_FORMATS, type Tournament } from "@/lib/types";
import { schemeById } from "../../../worker/lib/schemes";

/** Подпись схемы: у турнира конструктора — из справочника, у прежнего — по формату. */
function formatLabel(item: Tournament): string {
  const scheme = schemeById(item.scheme_id ?? "");
  if (scheme) return scheme.title;
  return TOURNAMENT_FORMATS.find((format) => format.value === item.format)?.label ?? "Турнир";
}

/** Турнир конструктора продолжается в конструкторе, прежний — в старом редакторе. */
function editorHref(item: Tournament): string {
  return item.scheme_id
    ? `/admin/konstruktor?id=${encodeURIComponent(item.id)}`
    : `/admin/tournaments/${item.id}`;
}

function isFinished(item: Tournament): boolean {
  if (item.is_finished) return true;
  // У конструктора итоги — это записанные места: is_finished там не ставится.
  const participants = item.participants ?? 0;
  return Boolean(item.scheme_id) && participants > 0 && (item.places ?? 0) >= participants;
}

export default function TournamentsAdminPage() {
  const list = useAsync((signal) => api.admin.tournaments.list(signal), []);
  const items = list.data?.items ?? [];
  const courses = items.filter((item) => item.scheme_id).length;
  const [toDelete, setToDelete] = useState<Tournament | null>(null);
  const [busy, setBusy] = useState(false);

  const confirmDelete = async () => {
    if (!toDelete) return;
    setBusy(true);
    try {
      await api.admin.tournaments.remove(toDelete.id);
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
        description="Один список для всех турниров школы: новые собираются в разделе «Собрать турнир», турниры прежнего формата открываются в старом редакторе, где подводятся итоги и пересчитывается рейтинг."
        actions={
          <Link to="/admin/events" className="btn btn-primary btn-sm">
            <Plus size={15} aria-hidden="true" /> Собрать турнир
          </Link>
        }
      />

      <div className="rounded-[22px] border border-navy-100 bg-white">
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
                  const finished = isFinished(item);
                  return (
                    <tr key={item.id} className="hover:bg-mist/50">
                      <td className="px-4 py-3">
                        <span className="block font-medium text-navy-900">{item.title}</span>
                        <span className="mt-0.5 flex items-center gap-1.5 text-xs text-graphite-500">
                          {item.scheme_id && <GitBranch size={12} aria-hidden="true" />}
                          {formatLabel(item)}
                          {item.scheme_id ? " · конструктор" : ""}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-graphite-600">{formatDate(item.held_on)}</td>
                      <td className="px-4 py-3 text-right text-graphite-600">{item.participants ?? 0}</td>
                      <td className="px-4 py-3 text-graphite-600">
                        {winnersLabel(item.winners, item.winner) ? (
                          <span className="inline-flex items-center gap-1.5 text-accent-700">
                            <Trophy size={13} aria-hidden="true" /> {winnersLabel(item.winners, item.winner)}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={cn(
                            "badge",
                            finished
                              ? "border border-emerald-600/30 bg-emerald-50 text-emerald-800"
                              : "border border-graphite-300 bg-mist text-graphite-500",
                          )}
                        >
                          {finished ? "Итоги подведены" : item.is_published ? "Опубликован" : "Черновик"}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-2">
                          <Link to={editorHref(item)} className="btn btn-outline btn-sm">
                            Открыть
                          </Link>
                          <button
                            type="button"
                            className="flex h-8 w-8 items-center justify-center text-graphite-500 hover:bg-accent-50 hover:text-accent-700 disabled:cursor-not-allowed disabled:text-graphite-300 disabled:hover:bg-transparent disabled:hover:text-graphite-300"
                            onClick={() => setToDelete(item)}
                            disabled={Boolean(item.is_finished)}
                            aria-label={`Удалить турнир: ${item.title}`}
                            title={item.is_finished ? "Сначала отмените итоги турнира" : "Удалить"}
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
        Турнир виден на сайте после публикации — кнопка в открытом турнире. Турниры конструктора
        ({courses}) считают итоговые места по этапам; турнир прежнего формата можно завести в старом
        редакторе, если нужен пересчёт рейтинга.{" "}
        <Link to="/admin/tournaments/new" className="text-navy-800 underline decoration-navy-300 underline-offset-2 hover:text-accent-600">
          Турнир прежнего формата
        </Link>
      </p>

      <ConfirmDialog
        open={Boolean(toDelete)}
        title="Удалить турнир?"
        text={`Турнир «${toDelete?.title ?? ""}» будет удалён вместе с участниками, встречами и итоговыми местами, без возможности восстановления.`}
        busy={busy}
        onCancel={() => setToDelete(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
