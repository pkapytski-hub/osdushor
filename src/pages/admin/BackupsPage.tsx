import { useState } from "react";
import { toast } from "sonner";
import { DatabaseBackup } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { useAsync } from "@/hooks/useAsync";
import { formatDateTime, formatFileSize } from "@/lib/format";
import { AdminCard, AdminPageHeader } from "./admin-ui";

const KIND_LABELS: Record<string, string> = {
  cron: "По расписанию",
  manual: "Вручную",
};

export default function BackupsPage() {
  const backups = useAsync((signal) => api.admin.backups.list(signal), []);
  const [busy, setBusy] = useState(false);

  const sync = async () => {
    setBusy(true);
    try {
      const result = await api.admin.backups.run();
      toast.success(result.item.note || "Новые файлы скопированы.");
      backups.reload();
    } catch (cause) {
      toast.error(cause instanceof ApiError ? cause.message : "Не удалось скопировать файлы.");
    } finally {
      setBusy(false);
    }
  };

  const runs = backups.data?.items ?? [];
  const dumps = backups.data?.dumps ?? [];

  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow="Данные"
        title="Резервные копии"
        description="В отдельном бакете osdushor-backups лежит зеркало всех файлов сайта и выгрузки базы."
      />

      <AdminCard>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <DatabaseBackup size={22} className="mt-0.5 shrink-0 text-accent-600" aria-hidden="true" />
            <div>
              <p className="font-medium text-navy-900">Копии файлов</p>
              <p className="mt-1 max-w-xl text-sm leading-relaxed text-graphite-600">
                Файлы на сайте не перезаписываются — у каждого своё имя. Поэтому копия одна, а кнопка
                докладывает только новые файлы. Уже скопированное не трогаем и ничего не удаляем.
              </p>
            </div>
          </div>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={sync}>
            {busy ? "Копируем…" : "Догрузить новые файлы"}
          </button>
        </div>
      </AdminCard>

      <AdminCard>
        <h2 className="text-lg normal-case tracking-normal">Журнал копирования файлов</h2>
        <p className="mt-1 text-sm text-graphite-500">
          Сервер докладывает новые файлы каждую ночь. Здесь видно, что получилось и что осталось.
        </p>

        {backups.error && (
          <div className="mt-4 border border-accent-600/30 bg-white p-4 text-sm text-accent-700">
            <p>{backups.error}</p>
            <button type="button" className="btn btn-outline btn-sm mt-3" onClick={backups.reload}>
              Повторить
            </button>
          </div>
        )}

        {backups.data && runs.length === 0 && (
          <div className="mt-4 rounded-[22px] border border-navy-100 bg-mist/40 p-8 text-center text-sm text-graphite-500">
            Запусков пока не было. Первый пройдёт ночью по расписанию или сразу после нажатия кнопки.
          </div>
        )}

        {runs.length > 0 && (
          <div className="mt-4 overflow-x-auto">
            <table className="table-excel text-sm">
              <thead className="bg-mist text-[10px] uppercase tracking-[0.14em] text-graphite-500">
                <tr>
                  <th scope="col" className="px-4 py-3 text-left font-medium">Когда</th>
                  <th scope="col" className="px-4 py-3 text-left font-medium">Как</th>
                  <th scope="col" className="px-4 py-3 text-left font-medium">Размер</th>
                  <th scope="col" className="px-4 py-3 text-left font-medium">Итог</th>
                  <th scope="col" className="hidden px-4 py-3 text-left font-medium md:table-cell">
                    Подробности
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-100">
                {runs.map((run) => (
                  <tr key={run.id} className="hover:bg-mist/40">
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-graphite-600">
                      {formatDateTime(run.created_at)}
                    </td>
                    <td className="px-4 py-3 text-xs text-graphite-600">
                      {KIND_LABELS[run.kind] ?? run.kind}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-graphite-600">
                      {formatFileSize(run.size) || "—"}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <span
                        className={
                          run.status === "ok"
                            ? "badge border border-emerald-600/30 text-emerald-700"
                            : "badge border border-accent-600/40 text-accent-700"
                        }
                      >
                        {run.status === "ok" ? "Готово" : "Ошибка"}
                      </span>
                    </td>
                    <td className="hidden max-w-[420px] px-4 py-3 text-xs text-graphite-500 md:table-cell">
                      {run.note || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AdminCard>

      <AdminCard>
        <h2 className="text-lg normal-case tracking-normal">Выгрузки базы</h2>
        <p className="mt-1 max-w-2xl text-sm leading-relaxed text-graphite-600">
          Дамп базы снимается командой <code>npm run backup:db</code> или по расписанию в GitHub Actions —
          раз в неделю. В панели его нет: у ночного задания на бесплатном плане всего 10 мс процессора, и
          дамп базы туда не помещается.
        </p>

        {backups.data && dumps.length === 0 && (
          <div className="mt-4 rounded-[22px] border border-navy-100 bg-mist/40 p-8 text-center text-sm text-graphite-500">
            Выгрузок пока нет. Первая появится после ближайшего запуска по расписанию.
          </div>
        )}

        {dumps.length > 0 && (
          <div className="mt-4 overflow-x-auto">
            <table className="table-excel text-sm">
              <thead className="bg-mist text-[10px] uppercase tracking-[0.14em] text-graphite-500">
                <tr>
                  <th scope="col" className="px-4 py-3 text-left font-medium">Когда</th>
                  <th scope="col" className="px-4 py-3 text-left font-medium">Размер</th>
                  <th scope="col" className="px-4 py-3 text-left font-medium">Файл в бакете</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-100">
                {dumps.map((dump) => (
                  <tr key={dump.key} className="hover:bg-mist/40">
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-graphite-600">
                      {formatDateTime(dump.uploaded)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-graphite-600">
                      {formatFileSize(dump.size) || "—"}
                    </td>
                    <td className="px-4 py-3 text-xs text-graphite-500">{dump.key}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <p className="mt-4 border-l-2 border-navy-200 pl-3 text-xs leading-relaxed text-graphite-500">
          Если нужно откатить недавнее изменение, быстрее взять встроенный откат D1 (Time Travel): он хранит
          состояние базы по минутам — 7 дней на бесплатном плане, 30 на платном. Дамп из бакета нужен для
          более старых точек и для переноса базы.
        </p>
      </AdminCard>
    </div>
  );
}
