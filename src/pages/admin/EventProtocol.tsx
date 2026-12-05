import { useEffect, useState } from "react";
import { Download, Printer } from "lucide-react";
import { toast } from "sonner";
import type { EventBoardGroup, EventMatch } from "@/lib/types";
import { formatDate, formatTime } from "@/lib/format";
import { downloadProtocolExcel, matchScore, type ProtocolData } from "@/lib/protocol-export";

function genderLabel(value: string): string {
  return value === "m" ? "юноши" : value === "f" ? "девушки" : "все";
}

function disciplineLabel(value: string): string {
  return value === "doubles" ? "парный" : value === "mixed_doubles" ? "смешанный парный" : "одиночный";
}

function roundLabel(match: EventMatch): string {
  return match.round_title || `${match.round}-й круг`;
}

/**
 * Встречи сетки по кругам. Ключ — блок мест и круг: у олимпийской системы
 * один номер круга встречается в нескольких блоках, и без блока они склеятся.
 */
function bracketBlocks(group: EventBoardGroup): Array<{ label: string; matches: EventMatch[] }> {
  const order: string[] = [];
  const map = new Map<string, EventMatch[]>();
  for (const match of [...group.matches].sort((a, b) => a.round - b.round || a.slot - b.slot)) {
    const key = `${match.place_from ?? ""}:${match.round}`;
    const list = map.get(key);
    if (list) list.push(match);
    else {
      map.set(key, [match]);
      order.push(key);
    }
  }
  return order.map((key) => {
    const matches = map.get(key) ?? [];
    return { label: matches[0] ? roundLabel(matches[0]) : "", matches };
  });
}

function MatchTable({ matches, numbered }: { matches: EventMatch[]; numbered: boolean }) {
  if (matches.length === 0) return <p className="text-xs text-graphite-500">Встречи ещё не заведены.</p>;
  return (
    <table>
      <thead>
        <tr>
          <th className="w-10">№</th>
          <th>Участник 1</th>
          <th className="w-14 text-center">Счёт</th>
          <th>Участник 2</th>
          <th className="w-12 text-center">Стол</th>
          <th className="w-16 text-center">Время</th>
        </tr>
      </thead>
      <tbody>
        {matches.map((match, index) => (
          <tr key={match.id}>
            <td className="text-center tabular-nums">{numbered ? (match.number ?? index + 1) : ""}</td>
            <td>{match.a_name || "—"}</td>
            <td className="text-center tabular-nums font-medium">{matchScore(match)}</td>
            <td>{match.b_name || "—"}</td>
            <td className="text-center tabular-nums">{match.table_no ?? ""}</td>
            <td className="text-center tabular-nums">{formatTime(match.scheduled_at)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function StandingsTable({ group }: { group: EventBoardGroup }) {
  if (group.standings.length === 0) return null;
  return (
    <table>
      <thead>
        <tr>
          <th className="w-10">Место</th>
          <th>Участник</th>
          <th className="w-10 text-center">И</th>
          <th className="w-10 text-center">В</th>
          <th className="w-10 text-center">П</th>
          <th className="w-20 text-center">Сеты</th>
          <th className="w-14 text-center">Очки</th>
        </tr>
      </thead>
      <tbody>
        {group.standings.map((row) => (
          <tr key={row.entrant_id}>
            <td className="text-center tabular-nums">{row.place}</td>
            <td>{row.name}</td>
            <td className="text-center tabular-nums">{row.played}</td>
            <td className="text-center tabular-nums">{row.wins}</td>
            <td className="text-center tabular-nums">{row.losses}</td>
            <td className="text-center tabular-nums">
              {row.sets_for}:{row.sets_against}
            </td>
            <td className="text-center tabular-nums">{row.points}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Печатный протокол разряда: состав, группы и сетки, встречи, итоговые места.
 * На бумагу уходит только сам лист: на время показа вкладки на body стоит
 * класс protocol-print, меню панели на печати скрыто.
 */
export function EventProtocol({
  tournament,
  event,
  entrants,
  stages,
  places,
}: ProtocolData) {
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.body.classList.add("protocol-print");
    return () => document.body.classList.remove("protocol-print");
  }, []);

  const names = new Map(entrants.map((entrant) => [entrant.id, entrant.display_name]));
  const orderedEntrants = [...entrants].sort(
    (a, b) => (a.seed || 999) - (b.seed || 999) || a.display_name.localeCompare(b.display_name, "ru"),
  );
  const years =
    event.birth_year_from || event.birth_year_to
      ? [event.birth_year_from ? `с ${event.birth_year_from}` : "", event.birth_year_to ? `по ${event.birth_year_to}` : ""]
          .filter(Boolean)
          .join(" ")
      : "";

  const download = async () => {
    setBusy(true);
    try {
      await downloadProtocolExcel({ tournament, event, entrants, stages, places });
    } catch {
      toast.error("Не удалось выгрузить протокол в Excel");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="protocol-noprint flex flex-wrap items-center justify-between gap-2 rounded-card border border-navy-100 bg-white px-4 py-3">
        <p className="text-sm text-graphite-600">
          Печать идёт на A4: меню панели на бумагу не попадает. В Excel три листа — состав, встречи, итоги.
        </p>
        <div className="flex gap-2">
          <button type="button" className="btn btn-outline btn-sm" onClick={() => window.print()}>
            <Printer size={14} aria-hidden="true" /> Печать
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={download} disabled={busy}>
            <Download size={14} aria-hidden="true" /> {busy ? "Готовим…" : "Excel"}
          </button>
        </div>
      </div>

      <div className="protocol-print-area">
        <article className="protocol-sheet mx-auto max-w-[210mm] bg-white p-8 shadow-sm">
          <header className="protocol-head">
            <p className="protocol-org">Протокол соревнования</p>
            <h1>{tournament.title}</h1>
            <p className="protocol-meta">
              {formatDate(tournament.held_on)}
              {tournament.venue ? ` · ${tournament.venue}` : ""}
            </p>
            {tournament.organizer && <p className="protocol-meta">Организатор: {tournament.organizer}</p>}
            <p className="protocol-title">Разряд: {event.title}</p>
            <p className="protocol-meta">
              {disciplineLabel(event.discipline)} · {genderLabel(event.gender)}
              {years ? ` · ${years}` : ""} · до {event.best_of} партий · участников {entrants.length}
            </p>
          </header>

          <section className="protocol-section">
            <h2>Состав участников</h2>
            <table>
              <thead>
                <tr>
                  <th className="w-8">№</th>
                  <th>Участник</th>
                  <th className="w-14 text-center">Год</th>
                  <th className="w-28">Город</th>
                  <th>Организация</th>
                  <th className="w-12 text-center">Посев</th>
                  <th className="w-16 text-center">Рейтинг</th>
                </tr>
              </thead>
              <tbody>
                {orderedEntrants.map((entrant, index) => (
                  <tr key={entrant.id}>
                    <td className="text-center tabular-nums">{index + 1}</td>
                    <td>{entrant.display_name}</td>
                    <td className="text-center tabular-nums">{entrant.birth_year ?? ""}</td>
                    <td>{entrant.city ?? ""}</td>
                    <td>{entrant.organization ?? ""}</td>
                    <td className="text-center tabular-nums">{entrant.seed || ""}</td>
                    <td className="text-center tabular-nums">{Math.round(entrant.rating_at_draw)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          {stages.map((stage) => (
            <section key={stage.id} className="protocol-section">
              <h2>{stage.title}</h2>
              {stage.kind === "groups" ? (
                stage.groups.map((group) => (
                  <div key={group.no} className="protocol-block">
                    <h3>{group.title}</h3>
                    <StandingsTable group={group} />
                    <MatchTable matches={[...group.matches].sort((a, b) => a.round - b.round || a.slot - b.slot)} numbered />
                  </div>
                ))
              ) : stage.groups.length === 0 || stage.groups.every((group) => group.matches.length === 0) ? (
                <p className="protocol-note">Сетка ещё не построена.</p>
              ) : (
                stage.groups.map((group) => (
                  <div key={group.no} className="protocol-block">
                    <h3>{group.title}</h3>
                    {bracketBlocks(group).map((block) => (
                      <div key={block.label} className="protocol-round">
                        <p className="protocol-round-label">{block.label}</p>
                        <MatchTable matches={block.matches} numbered={false} />
                      </div>
                    ))}
                  </div>
                ))
              )}
            </section>
          ))}

          <section className="protocol-section">
            <h2>Итоговые места</h2>
            {places.length === 0 ? (
              <p className="protocol-note">Итоги ещё не подведены.</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th className="w-12">Место</th>
                    <th>Участник</th>
                    <th className="w-16 text-center">Победы</th>
                    <th className="w-20 text-center">Поражения</th>
                    <th className="w-40">Откуда</th>
                  </tr>
                </thead>
                <tbody>
                  {places.map((place) => (
                    <tr key={place.entrant_id}>
                      <td className="text-center tabular-nums">{place.place}</td>
                      <td>{names.get(place.entrant_id) ?? "—"}</td>
                      <td className="text-center tabular-nums">{place.wins ?? ""}</td>
                      <td className="text-center tabular-nums">{place.losses ?? ""}</td>
                      <td>{place.note || ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <footer className="protocol-sign">
            <span>Главный судья ____________________</span>
            <span>Главный секретарь ____________________</span>
          </footer>
        </article>
      </div>
    </div>
  );
}
