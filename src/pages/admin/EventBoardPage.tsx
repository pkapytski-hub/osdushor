import { Fragment, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  CalendarClock,
  Check,
  Download,
  Megaphone,
  Pencil,
  Plus,
  Trash2,
  Trophy,
  UserPlus,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api, ApiError, type ConstructorAthlete, type ScheduleRun } from "@/lib/api";
import { useAsync } from "@/hooks/useAsync";
import { formatDate, plural } from "@/lib/format";
import { cn, formatRating } from "@/lib/utils";
import { callQueue } from "@/lib/call-order";
import { setsRatioColumn } from "@/lib/sets-ratio";
import { SetsRatioHint } from "@/components/ui/Hint";
import { BracketView, bracketTotals } from "@/components/BracketView";
import { AdminCard, AdminPageHeader, ConfirmDialog } from "./admin-ui";
import { useAdmin } from "./AdminGuard";
import { EventProtocol } from "./EventProtocol";
import { bracketSize, byeSeats, planGroupSizes, setsToWin } from "../../../worker/lib/tournament";
import { WALKOVER_WIN_A, WALKOVER_WIN_B, walkoverLabel } from "../../../worker/lib/events";
import type {
  EventAdmin,
  EventBoardGroup,
  EventBoardStage,
  EventEntrant,
  EventMatch,
  EventPlaceRow,
  TournamentMatch,
  TournamentPlayoffRound,
} from "@/lib/types";

type Tab = "entries" | "draw" | "scheme" | "results" | "places" | "protocol";

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "entries", label: "Состав" },
  { id: "scheme", label: "Подбор системы" },
  { id: "draw", label: "Жеребьёвка" },
  { id: "results", label: "Результаты" },
  { id: "places", label: "Итоги" },
  { id: "protocol", label: "Протокол" },
];

function genderLabel(value: string): string {
  return value === "m" ? "юноши" : value === "f" ? "девушки" : "все";
}

function disciplineLabel(value: string): string {
  return value === "doubles" ? "парный" : value === "mixed_doubles" ? "смешанный парный" : "одиночный";
}

/**
 * Ключ для сравнения имён — тот же, каким сервер заполняет athletes.name_key:
 * без регистра, ё = е, только буквы и цифры.
 */
function nameKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^a-zа-я0-9]+/gi, " ")
    .trim();
}

/** Имена из вставленного списка: по одному на строку, без повторов. */
function parseNameList(text: string): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const name = line.replace(/\s+/g, " ").trim();
    if (!name || seen.has(nameKey(name))) continue;
    seen.add(nameKey(name));
    names.push(name);
  }
  return names;
}

/**
 * Счёт встречи — только итог по партиям: 3:0, 3:1, 3:2 при игре до 5.
 * Очки в партиях вводить не нужно, сохранение идёт сразу по выбору.
 * Неявка вписывается как w:0 или 0:w: партии считаются 3:0, неявившийся берёт 0 очков.
 */
function ScoreCell({
  match,
  bestOf,
  disabled,
  onSaved,
}: {
  match: EventMatch;
  bestOf: number;
  disabled: boolean;
  onSaved: () => void;
}) {
  const need = setsToWin(bestOf);
  const current =
    walkoverLabel(match.walkover_side) ??
    (match.sets_a !== null && match.sets_b !== null ? `${match.sets_a}:${match.sets_b}` : "");
  const [value, setValue] = useState(current);
  const [busy, setBusy] = useState(false);
  // После сохранения или снятия счёта поле показывает то, что лежит в базе.
  useEffect(() => setValue(current), [current]);

  const variants = [
    ...Array.from({ length: need }, (_, lost) => `${need}:${lost}`),
    ...Array.from({ length: need }, (_, lost) => `${lost}:${need}`),
    WALKOVER_WIN_A,
    WALKOVER_WIN_B,
  ];

  const save = async (next: string) => {
    setValue(next);
    setBusy(true);
    try {
      if (next === WALKOVER_WIN_A) {
        // Первый выиграл: второй не явился.
        await api.admin.events.scoreSets(match.id, need, 0, "b");
      } else if (next === WALKOVER_WIN_B) {
        // Второй выиграл: первый не явился.
        await api.admin.events.scoreSets(match.id, 0, need, "a");
      } else {
        const [setsA, setsB] = next.split(":").map((part) => Number(part));
        await api.admin.events.scoreSets(match.id, setsA, setsB);
      }
      onSaved();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Счёт не принят");
      setValue(current);
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    setBusy(true);
    try {
      await api.admin.events.resetScore(match.id);
      onSaved();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Не удалось снять счёт");
    } finally {
      setBusy(false);
    }
  };

  if (disabled) {
    return (
      <span className="font-display tabular-nums">
        {walkoverLabel(match.walkover_side) ??
          `${match.sets_a ?? "—"}:${match.sets_b ?? "—"}`}
      </span>
    );
  }
  return (
    <div className="flex shrink-0 items-center gap-1">
      <select
        className="input h-8 w-20 px-1 text-center text-sm tabular-nums"
        value={value}
        onChange={(event) => void save(event.target.value)}
        disabled={busy}
        aria-label="Счёт встречи по партиям"
      >
        {/* Прочерк — только подсказка: счёт снимают кнопкой с корзиной. */}
        <option value="" disabled>
          —
        </option>
        {variants.map((variant) => (
          <option key={variant} value={variant}>
            {variant}
          </option>
        ))}
      </select>
      {match.sets_a !== null && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={reset} disabled={busy} title="Снять счёт">
          <Trash2 size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

function MatchRow({
  match,
  bestOf,
  canEdit,
  onSaved,
  onCall,
  calling = false,
}: {
  match: EventMatch;
  bestOf: number;
  canEdit: boolean;
  onSaved: () => void;
  /** Вызов на стол; undefined — у встречи вызова нет (сетка). */
  onCall?: (called: boolean) => void;
  calling?: boolean;
}) {
  const played = match.sets_a !== null && match.sets_b !== null;
  const calledAt = match.called_at;
  const calledTime = calledAt
    ? new Date(calledAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })
    : "";
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-navy-100 px-3 py-2 text-sm last:border-0 sm:flex-nowrap">
      {/* Фамилии слева, ввод счёта справа. Длинные фамилии переносятся, а не обрезаются. */}
      <span className="min-w-0 flex-1 basis-full break-words leading-snug sm:basis-0">
        <span className={cn(match.winner_id === match.entrant_a && "font-semibold text-navy-900")}>
          {match.a_seed ? <span className="mr-1 text-[11px] text-graphite-400">{match.a_seed}.</span> : null}
          {match.a_name}
        </span>
        <span className="mx-1 text-graphite-400">—</span>
        <span className={cn(match.winner_id === match.entrant_b && "font-semibold text-navy-900")}>
          {match.b_seed ? <span className="mr-1 text-[11px] text-graphite-400">{match.b_seed}.</span> : null}
          {match.b_name}
        </span>
      </span>
      {onCall && !played && (
        <button
          type="button"
          className={cn(
            "flex h-7 shrink-0 items-center justify-center gap-1 px-1.5 text-[11px] font-semibold uppercase tracking-wide",
            calledAt
              ? "bg-amber-100 text-amber-900 hover:bg-amber-200"
              : "text-graphite-400 hover:bg-mist hover:text-navy-900",
          )}
          disabled={!canEdit || calling}
          onClick={() => onCall(!calledAt)}
          title={
            calledAt
              ? `Встреча вызвана в ${calledTime}. Нажмите, чтобы снять вызов.`
              : "Вызвать встречу на стол"
          }
          aria-label={calledAt ? `Снять вызов (вызвана в ${calledTime})` : "Вызвать встречу на стол"}
        >
          {calledAt ? (
            <>
              <X size={13} aria-hidden="true" /> {calledTime}
            </>
          ) : (
            <Megaphone size={15} aria-hidden="true" />
          )}
        </button>
      )}
      <ScoreCell match={match} bestOf={bestOf} disabled={!canEdit} onSaved={onSaved} />
      <span className="hidden w-24 shrink-0 text-right text-[11px] text-graphite-500 sm:block">
        {match.scheduled_at ? match.scheduled_at.slice(11, 16) : ""}
        {match.table_no ? ` · стол ${match.table_no}` : ""}
      </span>
    </div>
  );
}

/**
 * Встречи одного финала по кругам — для схемы сетки. Группа админки — это
 * отдельный блок плей-офф, поэтому схему рисуем для каждой группы отдельно.
 */
function bracketRounds(group: EventBoardGroup, bestOf: number): TournamentPlayoffRound[] {
  // Сервер отдаёт полную схему: все блоки и круги, даже без известных пар.
  if (group.rounds?.length) {
    const used = new Set<EventMatch>();
    const rounds = [...group.rounds]
      .sort((a, b) => (a.place_from ?? 0) - (b.place_from ?? 0) || a.round - b.round)
      .map((meta) => ({
        round: meta.round,
        place_from: meta.place_from,
        place_to: meta.place_to,
        label: meta.label,
        planned: meta.matches,
        matches: group.matches
          .filter((match) => {
            const hit =
              (match.place_from ?? null) === (meta.place_from ?? null) && match.round === meta.round;
            if (hit) used.add(match);
            return hit;
          })
          .sort((a, b) => a.slot - b.slot)
          .map(bracketMatch),
        best_of: bestOf,
        sets_to_win: setsToWin(bestOf),
      }));
    // Жеребьёвку переделывали: у встречи остался круг, которого в схеме уже нет.
    // Такие встречи показываем отдельным кругом в своём блоке мест — иначе они
    // пропадают из схемы, хотя счёт у них есть.
    const extra = new Map<string, EventMatch[]>();
    for (const match of group.matches) {
      if (used.has(match)) continue;
      const key = `${match.place_from ?? ""}:${match.round}`;
      const list = extra.get(key) ?? [];
      list.push(match);
      extra.set(key, list);
    }
    const extraRounds = [...extra.values()].map((matches) => {
      const ordered = [...matches].sort((a, b) => a.slot - b.slot);
      const first = ordered[0];
      return {
        round: first.round,
        place_from: first.place_from ?? null,
        place_to: Math.max(...ordered.map((match) => match.place_to ?? match.place_from ?? 1)),
        label: first.round_title ?? `${first.round}-й круг`,
        extra: true,
        matches: ordered.map(bracketMatch),
        best_of: bestOf,
        sets_to_win: setsToWin(bestOf),
      };
    });
    return [...rounds, ...extraRounds].sort(
      (a, b) =>
        (a.place_from ?? Number.MAX_SAFE_INTEGER) - (b.place_from ?? Number.MAX_SAFE_INTEGER) ||
        a.round - b.round,
    );
  }
  // В олимпийской системе у одного номера круга несколько блоков мест:
  // группируем по паре «блок + круг», иначе схема склеивается в один круг.
  const keyOf = (match: EventMatch): string => `${match.place_from ?? 1}:${match.round}`;
  const byRound = new Map<string, EventMatch[]>();
  for (const match of group.matches) {
    const key = keyOf(match);
    const list = byRound.get(key) ?? [];
    list.push(match);
    byRound.set(key, list);
  }
  return [...byRound.entries()]
    .map(([, matches]) => {
      const ordered = [...matches].sort((a, b) => a.slot - b.slot);
      const first = ordered[0];
      const round = first?.round ?? 1;
      return {
        round,
        place_from: first?.place_from ?? null,
        place_to: Math.max(...ordered.map((match) => match.place_to ?? match.place_from ?? 1)),
        label: first?.round_title ?? `${round}-й круг`,
        matches: ordered.map(bracketMatch),
        best_of: bestOf,
        sets_to_win: setsToWin(bestOf),
      };
    })
    .sort((a, b) => (a.place_from ?? 0) - (b.place_from ?? 0) || a.round - b.round);
}

/** Встреча админки в виде, который понимает схема сетки. */
function bracketMatch(match: EventMatch): TournamentMatch {
  return {
    id: match.id,
    stage: "playoff",
    group_no: match.group_no,
    round: match.round,
    slot: match.slot,
    place_from: match.place_from,
    place_to: match.place_to,
    player_a: match.entrant_a ?? "",
    player_b: match.entrant_b ?? "",
    player_a_name: match.a_name,
    player_b_name: match.b_name,
    score_a: match.sets_a,
    score_b: match.sets_b,
    tech_loss_a: match.walkover_side === "a",
    tech_loss_b: match.walkover_side === "b",
    winner_id: match.winner_id,
    delta_a: null,
    delta_b: null,
    scheduled_at: match.scheduled_at,
    table_no: match.table_no,
    called_at: match.called_at,
  };
}

// Две колонки — только с 1280 px: на узком экране таблица занимает почти всё место
// и фамилиям остаётся полоска в несколько букв. До 1280 таблица стоит сверху.
// Колонка таблицы тянется по содержимому: фамилии должны стоять в одну строку.
const TABLE_WIDTH_CLASS = "xl:grid-cols-[auto_minmax(0,1fr)]";

function GroupCard({
  group,
  kind,
  bestOf,
  canEdit,
  onSaved,
}: {
  group: EventBoardGroup;
  kind: "groups" | "bracket";
  bestOf: number;
  canEdit: boolean;
  onSaved: () => void;
}) {
  const hasTable = kind === "groups" && group.standings.length > 0;
  // Группы вызываются волнами: встреча встаёт в список, когда оба участника
  // свободны. Кто на столе без счёта — тот играет, его встречи идут ниже.
  const [calling, setCalling] = useState("");
  const toggleCall = async (match: EventMatch, called: boolean) => {
    setCalling(match.id);
    try {
      await api.admin.events.patchMatch(match.id, { called });
      onSaved();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Не удалось изменить вызов");
    } finally {
      setCalling("");
    }
  };
  // Ввод счёта идёт в порядке игры; если номера ещё нет — по кругам и слотам.
  const matches =
    kind === "bracket"
      ? [...group.matches].sort(
          (a, b) =>
            (a.number ?? Number.MAX_SAFE_INTEGER) - (b.number ?? Number.MAX_SAFE_INTEGER) ||
            a.round - b.round ||
            a.slot - b.slot,
        )
      : group.matches;
  const queue = kind === "groups" ? callQueue(matches) : null;
  // Порядок в карточке: на столе, очередь вызова, сыгранные.
  const rows = queue ? [...queue.onTable, ...queue.queue, ...queue.played] : matches;
  const playedFrom =
    queue && queue.onTable.length + queue.queue.length > 0 && queue.played.length > 0
      ? queue.onTable.length + queue.queue.length
      : -1;
  // Соотношение партий решает только при равенстве очков у трёх и более участников:
  // партии считаются по встречам между этими участниками.
  const ratio = setsRatioColumn(
    group.standings,
    matches.map((match) => ({
      player_a: match.entrant_a,
      player_b: match.entrant_b,
      score_a: match.sets_a,
      score_b: match.sets_b,
    })),
  );
  return (
    <div className="panel">
      <div className="flex items-center justify-between border-b border-navy-100 bg-mist px-3 py-2">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-graphite-700">{group.title}</h4>
        <span className="text-[11px] text-graphite-500">{matches.length} встреч</span>
      </div>
      {/* Таблица и ввод счёта рядом: судья видит места и сразу вписывает результат. */}
      <div className={cn("grid grid-cols-1", hasTable && TABLE_WIDTH_CLASS)}>
        {hasTable && (
          <div className="overflow-x-auto border-b border-navy-100 xl:border-b-0 xl:border-r">
            <table className="table-excel text-xs">
            <thead className="bg-white text-graphite-500">
              <tr className="border-b border-navy-100">
                <th className="px-1 py-1.5 sm:px-1.5 text-left">Место</th>
                <th className="px-1 py-1.5 sm:min-w-[7rem] sm:px-1.5 text-left">Участник</th>
                <th className="px-1 py-1.5 sm:px-1.5 text-center">И</th>
                <th className="px-1 py-1.5 sm:px-1.5 text-center">В</th>
                <th className="px-1 py-1.5 sm:px-1.5 text-center">П</th>
                <th className="px-1 py-1.5 sm:px-1.5 text-center"><span className="sm:hidden">Оч.</span><span className="hidden sm:inline">Очки</span></th>
                {ratio.show && (
                  <th
                    className="px-1 py-1.5 sm:px-1.5 text-center"
                  >
                    <span className="inline-flex items-center gap-0.5">
                      Соотн
                      <SetsRatioHint />
                    </span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {group.standings.map((row) => (
                <tr key={row.entrant_id} className="border-b border-navy-50 last:border-0">
                  <td className="px-1 py-1.5 sm:px-1.5 text-graphite-500">{row.place}</td>
                  <td className="px-1 py-1.5 sm:px-1.5 font-medium text-navy-900 [overflow-wrap:anywhere] sm:whitespace-nowrap">{row.name}</td>
                  <td className="px-1 py-1.5 sm:px-1.5 text-center">{row.played}</td>
                  <td className="px-1 py-1.5 sm:px-1.5 text-center">{row.wins}</td>
                  <td className="px-1 py-1.5 sm:px-1.5 text-center">{row.losses}</td>
                  <td className="px-1 py-1.5 sm:px-1.5 text-center font-semibold">{row.points}</td>
                  {ratio.show && (
                    <td className="px-1 py-1.5 sm:px-1.5 text-center whitespace-nowrap">
                      {ratio.valueOf(row)}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
        <div>
          {kind === "bracket" && matches.length > 0 && (
            <div className="border-b border-navy-100 bg-mist/60 px-3 py-1 text-[11px] uppercase tracking-wider text-graphite-500">
              Плей-офф
            </div>
          )}
          {rows.map((match, index) => (
            <Fragment key={match.id}>
              {index === playedFrom && (
                <div className="border-b border-navy-100 bg-mist/60 px-3 py-1 text-[11px] uppercase tracking-wider text-graphite-500">
                  Сыграно
                </div>
              )}
              <MatchRow
                match={match}
                bestOf={bestOf}
                canEdit={canEdit}
                onSaved={onSaved}
                onCall={kind === "groups" ? (called) => void toggleCall(match, called) : undefined}
                calling={calling === match.id}
              />
            </Fragment>
          ))}
          {matches.length === 0 && (
            <p className="px-3 py-4 text-xs text-graphite-500">{kind === "groups" && group.standings.length === 1 ? `Без пары — место ${group.standings[0].place}` : "Соперники ещё не определены."}</p>
          )}
        </div>
      </div>
    </div>
  );
}

function EntriesTab({
  event,
  entrants,
  canEdit,
  reload,
}: {
  event: EventAdmin;
  entrants: EventEntrant[];
  canEdit: boolean;
  reload: () => void;
}) {
  const athletes = useAsync((signal) => api.admin.constructor.athletes(signal), []);
  const [query, setQuery] = useState("");
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [pairLeft, setPairLeft] = useState("");
  const [pairRight, setPairRight] = useState("");
  const [busy, setBusy] = useState(false);

  const inEvent = useMemo(
    () =>
      new Set(
        entrants.flatMap((entrant) =>
          entrant.athlete_id ? [entrant.athlete_id] : entrant.members.map((member) => member.athlete_id),
        ),
      ),
    [entrants],
  );
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return (athletes.data?.items ?? [])
      .filter((athlete) => !inEvent.has(athlete.id))
      .filter((athlete) => {
        if (event.gender !== "mixed" && athlete.gender && athlete.gender !== event.gender) return false;
        if (event.birth_year_from != null && athlete.birth_year != null && athlete.birth_year < event.birth_year_from) return false;
        if (event.birth_year_to != null && athlete.birth_year != null && athlete.birth_year > event.birth_year_to) return false;
        if (!term) return true;
        return athlete.full_name.toLowerCase().includes(term);
      })
      .slice(0, 60);
  }, [athletes.data, inEvent, query, event]);

  // Список имён из Excel или из чата: каждого ищем в базе школы, а кого нет —
  // предлагаем завести, указав пол и год рождения.
  const bulk = useMemo(() => {
    const byName = new Map<string, ConstructorAthlete>();
    for (const athlete of athletes.data?.items ?? []) byName.set(nameKey(athlete.full_name), athlete);
    const names = parseNameList(bulkText);
    const found: ConstructorAthlete[] = [];
    const unknown: string[] = [];
    const problems: Array<{ name: string; reason: string }> = [];
    for (const name of names) {
      const athlete = byName.get(nameKey(name));
      if (!athlete) {
        unknown.push(name);
      } else if (inEvent.has(athlete.id)) {
        problems.push({ name: athlete.full_name, reason: "уже в составе" });
      } else if (event.gender !== "mixed" && athlete.gender && athlete.gender !== event.gender) {
        problems.push({ name: athlete.full_name, reason: "не подходит по полу" });
      } else if ((event.birth_year_from != null || event.birth_year_to != null) && athlete.birth_year == null) {
        problems.push({ name: athlete.full_name, reason: "неизвестен год рождения" });
      } else if (
        (event.birth_year_from != null && (athlete.birth_year ?? 0) < event.birth_year_from) ||
        (event.birth_year_to != null && (athlete.birth_year ?? 0) > event.birth_year_to)
      ) {
        problems.push({ name: athlete.full_name, reason: "не подходит по году рождения" });
      } else {
        found.push(athlete);
      }
    }
    return { names, found, unknown, problems };
  }, [bulkText, athletes.data, inEvent, event]);

  // Пол и год для имён, которых нет в базе: без них спортсмена не завести.
  const [drafts, setDrafts] = useState<Record<string, { gender: string; birth_year: string }>>({});
  const needYear = event.birth_year_from != null || event.birth_year_to != null;
  const draftOf = (key: string) =>
    drafts[key] ?? { gender: event.gender === "mixed" ? "" : event.gender, birth_year: "" };
  const setDraft = (key: string, patch: { gender?: string; birth_year?: string }) =>
    setDrafts((current) => ({ ...current, [key]: { ...draftOf(key), ...patch } }));

  // Неизвестных имён в списке единицы, поэтому считаем без мемо — зато нет
  // расхождений с зависимостями.
  const newcomers = bulk.unknown.map((name) => {
    const key = nameKey(name);
    const draft = draftOf(key);
    const year = draft.birth_year.trim() === "" ? null : Number(draft.birth_year);
    let problem: string | null = null;
    if (!["m", "f"].includes(draft.gender)) problem = "выберите пол";
    else if (needYear && year == null) problem = "укажите год рождения";
    else if (year != null && (!Number.isInteger(year) || year < 1990 || year > new Date().getFullYear()))
      problem = "проверьте год рождения";
    else if (year != null && event.birth_year_from != null && year < event.birth_year_from) problem = "старше разряда";
    else if (year != null && event.birth_year_to != null && year > event.birth_year_to) problem = "младше разряда";
    return { name, key, gender: draft.gender, year, problem };
  });
  const ready = newcomers.filter((row) => row.problem == null);

  const add = async (payload: {
    athlete_ids?: string[];
    pairs?: string[][];
    new_athletes?: Array<{ full_name: string; gender: string; birth_year: number | null }>;
  }) => {
    setBusy(true);
    try {
      const result = await api.admin.events.addEntries(event.id, { ...payload, rating_source: "club" });
      if (result.added > 0) toast.success(`Добавлено: ${result.added}`);
      for (const skipped of result.skipped) toast.warning(`${skipped.name}: ${skipped.reason}`);
      setSelected([]);
      setPairLeft("");
      setPairRight("");
      reload();
      return true;
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Не удалось добавить участников");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const patch = async (id: string, payload: { status?: string }) => {
    try {
      await api.admin.events.patchEntrant(id, payload);
      reload();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Не удалось изменить участника");
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm("Убрать участника из разряда?")) return;
    try {
      await api.admin.events.removeEntrant(id);
      reload();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Не удалось убрать участника");
    }
  };

  return (
    <div className="space-y-4">
      <AdminCard>
        <div className="flex flex-wrap items-end gap-3">
          {canEdit && (
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={busy || entrants.length < 2}
              onClick={async () => {
                setBusy(true);
                try {
                  await api.admin.events.seed(event.id, "club");
                  toast.success("Посев обновлён");
                  reload();
                } catch (error) {
                  toast.error(error instanceof ApiError ? error.message : "Не удалось выполнить посев");
                } finally {
                  setBusy(false);
                }
              }}
            >
              Посеять по рейтингу
            </button>
          )}
          <p className="text-xs text-graphite-500">
            Пара получает сумму рейтингов. Участник с известным годом проверяется по границам разряда.
          </p>
        </div>
      </AdminCard>

      <div className="grid gap-4 wide:grid-cols-2">
        <AdminCard className="p-0">
          <div className="border-b border-navy-100 p-3">
            <h3 className="text-sm font-semibold uppercase tracking-wider text-graphite-600">
              В разряде ({entrants.length})
            </h3>
          </div>
          <div className="divide-y divide-navy-100">
            {entrants.map((entrant) => (
              <div key={entrant.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                <span className="w-7 text-center text-xs text-graphite-400">{entrant.seed || "—"}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-navy-900">{entrant.display_name}</p>
                  <p className="truncate text-[11px] text-graphite-500">
                    {entrant.birth_year ?? "год н/д"} · {entrant.city ?? "город н/д"} · рейтинг {entrant.rating_at_draw} (клубный)
                  </p>
                </div>
                <span
                  className={cn(
                    "badge",
                    entrant.status === "withdrawn"
                      ? "badge-muted"
                      : entrant.status === "confirmed"
                        ? "badge-green"
                        : "badge-amber",
                  )}
                >
                  {entrant.status === "withdrawn"
                    ? "снят"
                    : entrant.status === "confirmed"
                      ? "подтверждён"
                      : "заявлен"}
                </span>
                {canEdit && (
                  <div className="flex gap-1">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      title={entrant.status === "confirmed" ? "Вернуть в заявку" : "Подтвердить"}
                      onClick={() => patch(entrant.id, { status: entrant.status === "confirmed" ? "pending" : "confirmed" })}
                    >
                      <Check size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      title="Убрать"
                      onClick={() => remove(entrant.id)}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>
            ))}
            {entrants.length === 0 && (
              <p className="p-5 text-sm text-graphite-500">Состав пуст. Добавьте спортсменов справа.</p>
            )}
          </div>
        </AdminCard>

        {canEdit && (
          <AdminCard>
            <h3 className="text-sm font-semibold uppercase tracking-wider text-graphite-600">Добавить</h3>
            {event.discipline === "singles" ? (
              <>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => setBulkOpen((open) => !open)}
                  >
                    {bulkOpen ? "Скрыть список" : "Добавить списком"}
                  </button>
                  <span className="text-xs text-graphite-500">Имена можно вставить столбцом из Excel</span>
                </div>
                {bulkOpen && (
                  <div className="mt-3 space-y-2 rounded-card border border-navy-100 bg-mist/60 p-3">
                    <textarea
                      className="input min-h-28 w-full resize-y"
                      placeholder="По одному имени на строку"
                      value={bulkText}
                      onChange={(input) => setBulkText(input.target.value)}
                    />
                    {bulk.names.length > 0 && (
                      <div className="space-y-1 text-xs">
                        {bulk.found.length > 0 && (
                          <p className="text-graphite-600">Нашли в базе: {bulk.found.length}</p>
                        )}
                        {bulk.problems.map((problem, index) => (
                          <p key={`${problem.name}-${index}`} className="text-accent-700">
                            {problem.name}: {problem.reason}
                          </p>
                        ))}
                      </div>
                    )}
                    {newcomers.length > 0 && (
                      <div className="space-y-2 border-t border-navy-100 pt-2">
                        <p className="text-xs text-graphite-600">
                          Нет в базе школы: {newcomers.length}. Укажите пол и год — спортсмен заведётся в базу и попадёт в
                          состав.
                        </p>
                        {newcomers.map((row) => (
                          <div key={row.key} className="space-y-1 text-xs">
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="min-w-0 truncate font-medium text-graphite-700">{row.name}</span>
                              {row.problem && <span className="shrink-0 text-accent-700">{row.problem}</span>}
                            </div>
                            <div className="flex gap-2">
                              <select
                                className="input h-9 flex-1 text-xs"
                                value={draftOf(row.key).gender}
                                onChange={(input) => setDraft(row.key, { gender: input.target.value })}
                              >
                                <option value="">пол</option>
                                <option value="m">юноша</option>
                                <option value="f">девушка</option>
                              </select>
                              <input
                                className="input h-9 w-20 text-xs"
                                inputMode="numeric"
                                placeholder="год"
                                value={draftOf(row.key).birth_year}
                                onChange={(input) => setDraft(row.key, { birth_year: input.target.value.replace(/\D/g, "").slice(0, 4) })}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busy || bulk.found.length + ready.length === 0}
                      onClick={async () => {
                        const saved = await add({
                          athlete_ids: bulk.found.map((athlete) => athlete.id),
                          new_athletes: ready.map((row) => ({
                            full_name: row.name,
                            gender: row.gender,
                            birth_year: row.year,
                          })),
                        });
                        // При ошибке список остаётся, чтобы не набирать его заново.
                        if (saved) {
                          setBulkText("");
                          setDrafts({});
                        }
                      }}
                    >
                      <UserPlus size={14} aria-hidden="true" /> Добавить из списка (
                      {bulk.found.length + ready.length})
                    </button>
                  </div>
                )}
                <input
                  className="input mt-3"
                  placeholder="Поиск по фамилии"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                <div className="mt-3 max-h-64 overflow-y-auto rounded-2xl border border-navy-100">
                  {filtered.map((athlete: ConstructorAthlete) => (
                    <label key={athlete.id} className="flex cursor-pointer items-center gap-2 border-b border-navy-50 px-3 py-2 text-sm last:border-0 hover:bg-mist">
                      <input
                        type="checkbox"
                        checked={selected.includes(athlete.id)}
                        onChange={(event) =>
                          setSelected((current) =>
                            event.target.checked
                              ? [...current, athlete.id]
                              : current.filter((id) => id !== athlete.id),
                          )
                        }
                      />
                      <span className="min-w-0 flex-1 truncate">{athlete.full_name}</span>
                      <span className="text-xs text-graphite-500">
                        {athlete.birth_year ?? "год н/д"} · {formatRating(athlete.rating)}
                      </span>
                    </label>
                  ))}
                  {filtered.length === 0 && (
                    <p className="p-3 text-xs text-graphite-500">Ничего не найдено.</p>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm mt-3"
                  disabled={busy || selected.length === 0}
                  onClick={() => add({ athlete_ids: selected })}
                >
                  <UserPlus size={14} aria-hidden="true" /> Добавить выбранных ({selected.length})
                </button>
              </>
            ) : (
              <>
                <div className="mt-3 grid gap-2">
                  <select className="input" value={pairLeft} onChange={(e) => setPairLeft(e.target.value)}>
                    <option value="">Первый спортсмен</option>
                    {(athletes.data?.items ?? []).map((athlete) => (
                      <option key={athlete.id} value={athlete.id}>
                        {athlete.full_name} · {formatRating(athlete.rating)}
                      </option>
                    ))}
                  </select>
                  <select className="input" value={pairRight} onChange={(e) => setPairRight(e.target.value)}>
                    <option value="">Второй спортсмен</option>
                    {(athletes.data?.items ?? []).map((athlete) => (
                      <option key={athlete.id} value={athlete.id}>
                        {athlete.full_name} · {formatRating(athlete.rating)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy || !pairLeft || !pairRight || pairLeft === pairRight}
                    onClick={() => add({ pairs: [[pairLeft, pairRight]] })}
                  >
                    <Plus size={14} aria-hidden="true" /> Добавить пару
                  </button>
                </div>
              </>
            )}
          </AdminCard>
        )}
      </div>
    </div>
  );
}

/** Сколько встреч в этапах уже со счётом. */
function playedMatches(stages: EventBoardStage[]): number {
  return stages.reduce((sum, stage) => sum + stage.played_count, 0);
}

/**
 * Вопрос перед заменой этапов. Сыгранные встречи называем числом: сервер без
 * такого подтверждения (force) замену не пропустит.
 */
function replaceQuestion(base: string, played: number): string {
  if (played === 0) return `${base}. Продолжить?`;
  return `${base}, а счёт уже есть у ${played} ${plural(played, "встречи", "встреч", "встреч")} — он пропадёт безвозвратно. Продолжить?`;
}

/**
 * Замена этапов с подтверждением. Если страница о счёте не знает, сервер
 * ответит 409 и своим числом — тогда спрашиваем ещё раз и повторяем с force.
 * askFirst — спросить заранее, когда по данным страницы счёта ещё нет.
 * Возвращает результат run или null, если администратор отказался.
 */
async function replaceStages<T>(
  base: string,
  played: number,
  askFirst: boolean,
  run: (force: boolean) => Promise<T>,
): Promise<T | null> {
  if (askFirst && !window.confirm(replaceQuestion(base, played))) return null;
  try {
    return await run(played > 0);
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== "played_matches") throw error;
    const actual = Number(error.fields.played) || played;
    if (!window.confirm(replaceQuestion(base, actual))) return null;
    return await run(true);
  }
}

function DrawTab({
  event,
  stages,
  entrants,
  loading,
  canEdit,
  reload,
}: {
  event: EventAdmin;
  stages: EventBoardStage[];
  entrants: EventEntrant[];
  loading: boolean;
  canEdit: boolean;
  reload: () => void;
}) {
  const active = entrants.filter((entrant) => entrant.status !== "withdrawn");
  const played = playedMatches(stages);
  // Столько групп предлагаем, сколько их получится по правилам школы: размеры
  // берёт planGroupSizes — им же делит участников конструктор.
  const suggested = Math.max(1, planGroupSizes(active.length).length);
  const [groups, setGroups] = useState(suggested);
  const [mode, setMode] = useState<"snake" | "random" | "uniform" | "blocks">("snake");
  const [advance, setAdvance] = useState(2);
  const [preview, setPreview] = useState<Array<{ no: number; title: string; entrants: Array<{ id: string; name: string; seed: number }> }> | null>(null);
  const [busy, setBusy] = useState(false);

  // Состав сетки: у построенной он уже записан в этапе, иначе считаем по форме —
  // все участники или вышедшие из групп при текущем числе групп.
  const bracketStage = stages.find((stage) => stage.kind === "bracket");
  const groupStage = stages.find((stage) => stage.kind === "groups");
  const fromGroups = groupStage ? Math.min(active.length, groupStage.groups.length * advance) : active.length;
  const bracketEntrants = bracketStage ? Number(bracketStage.params.qualifiers ?? fromGroups) : fromGroups;
  const bracketSeats = bracketEntrants >= 2 ? bracketSize(bracketEntrants) : 0;
  const freeSeats = bracketSeats - bracketEntrants;
  // Олимпийская система: есть сетка и нет группового этапа. Тогда форма групп
  // на этой вкладке лишняя — она бы заменила сетку группами.
  const olympic = Boolean(bracketStage) && !groupStage;

  const runPreview = async () => {
    setBusy(true);
    try {
      const result = await api.admin.events.drawPreview(event.id, { groups, mode });
      setPreview(result.groups);
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Не удалось построить жеребьёвку");
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    setBusy(true);
    try {
      const applied = await replaceStages(
        "Жеребьёвка заменит текущие этапы",
        played,
        stages.length > 0,
        (force) => api.admin.events.drawApply(event.id, { groups, mode, force }),
      );
      if (applied === null) return;
      toast.success("Жеребьёвка сохранена");
      setPreview(null);
      reload();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Не удалось сохранить жеребьёвку");
    } finally {
      setBusy(false);
    }
  };

  const bracket = async () => {
    if (!window.confirm("Построить сетку? Прежняя сетка будет заменена.")) return;
    setBusy(true);
    try {
      const result = await api.admin.events.bracket(event.id, { advance });
      toast.success(`Сетка построена: участников ${result.qualifiers}`);
      reload();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Не удалось построить сетку");
    } finally {
      setBusy(false);
    }
  };

  const makeDouble = async () => {
    setBusy(true);
    try {
      const result = await replaceStages(
        "Двойная олимпийская система заменит текущие этапы",
        played,
        stages.length > 0,
        (force) => api.admin.events.double(event.id, force),
      );
      if (result === null) return;
      toast.success(`Двойная сетка: участников ${result.qualifiers}`);
      reload();
    } catch (error) {
      toast.error(
        error instanceof ApiError ? error.message : "Не удалось построить двойную сетку",
      );
    } finally {
      setBusy(false);
    }
  };

  // Пока грузятся новые этапы, вместо прежних показываем заглушку.
  if (loading) {
    return <p className="text-sm text-graphite-500">Обновляем жеребьёвку…</p>;
  }

  const doubleStage = stages.find(
    (stage) => stage.kind === "bracket" && stage.params.format === "double",
  );

  if (doubleStage) {
    return (
      <div className="space-y-4">
        <AdminCard>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-lg normal-case tracking-normal">Двойная олимпийская система</h3>
            <span className="text-[11px] uppercase tracking-wider text-graphite-500">
              верхняя и нижняя сетки
            </span>
          </div>
          <p className="mt-2 text-sm leading-relaxed text-graphite-600">
            Участники разведены по рейтингу. Проигравший в верхней сетке не выбывает: он уходит в
            нижнюю и может дойти до гранд-финала. Если нижний выиграл первый финал, играется
            решающая встреча.
          </p>
          {canEdit && (
            <button type="button" className="btn btn-outline btn-sm mt-3" onClick={makeDouble} disabled={busy}>
              <Trophy size={14} aria-hidden="true" /> Перестроить двойную сетку
            </button>
          )}
          <p className="mt-3 text-xs text-graphite-500">
            Перестроение разведёт участников заново по рейтингу и заменит все встречи.
          </p>
        </AdminCard>
      </div>
    );
  }

  if (olympic) {
    return (
      <div className="space-y-4">
        <AdminCard>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-lg normal-case tracking-normal">Олимпийская система</h3>
            <span className="text-[11px] uppercase tracking-wider text-graphite-500">без групп</span>
          </div>
          <p className="mt-2 text-sm leading-relaxed text-graphite-600">
            Сетка уже разведена: участники расставлены по рейтингу, сильнейшие получили свободные места
            в первом круге. Групп в этой системе нет, поэтому жеребьёвка по группам не нужна.
          </p>
          {bracketSeats > 0 && (
            <p className="mt-2 text-xs text-graphite-700">
              Сетка на {bracketSeats}, участников {bracketEntrants}.
              {freeSeats > 0 ? ` Свободных мест: ${freeSeats}.` : ""}
            </p>
          )}
          {canEdit && (
            <button type="button" className="btn btn-outline btn-sm mt-3" onClick={bracket} disabled={busy}>
              <Trophy size={14} aria-hidden="true" /> Перестроить сетку
            </button>
          )}
          <p className="mt-3 text-xs text-graphite-500">
            Перестроение разведёт участников заново по рейтингу и заменит встречи сетки.
          </p>
        </AdminCard>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <AdminCard>
        <div className="flex flex-wrap items-end gap-3">
          <label className="field">
            <span className="field-label">Групп</span>
            <input
              type="number"
              min={1}
              max={32}
              className="input w-24"
              value={groups}
              onChange={(e) => setGroups(Number(e.target.value) || 1)}
              disabled={!canEdit}
            />
          </label>
          <label className="field">
            <span className="field-label">Порядок</span>
            <select className="input" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} disabled={!canEdit}>
              <option value="snake">Змейкой — группы равны по силе</option>
              <option value="uniform">Равномерно — сильнейшие по кругу</option>
              <option value="blocks">По рейтингу — сильнейшие в первой группе</option>
              <option value="random">Случайно внутри корзины</option>
            </select>
          </label>
          <button type="button" className="btn btn-outline btn-sm" onClick={runPreview} disabled={busy || !canEdit}>
            Предпросмотр
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={apply} disabled={busy || !canEdit}>
            Сохранить жеребьёвку
          </button>
          <span className="mx-2 h-6 w-px bg-navy-100" />
          <label className="field">
            <span className="field-label">В сетку из группы</span>
            <input
              type="number"
              min={1}
              max={8}
              className="input w-20"
              value={advance}
              onChange={(e) => setAdvance(Number(e.target.value) || 1)}
              disabled={!canEdit}
            />
          </label>
          <button type="button" className="btn btn-outline btn-sm" onClick={bracket} disabled={busy || !canEdit}>
            <Trophy size={14} aria-hidden="true" /> Построить сетку
          </button>
        </div>
        {stages.length === 0 && (
          <p className="mt-3 border-l-2 border-accent-600/40 bg-accent-50/60 px-3 py-2 text-xs text-graphite-700">
            Сначала подберите систему проведения на вкладке «Подбор системы»: от неё зависит, будут группы или сетка.
          </p>
        )}
        <p className="mt-3 text-xs text-graphite-500">
          Змейкой группы получаются равными по силе. Равномерно — сильнейшие расходятся по кругу. По рейтингу — группы идут блоками: сильнейшие в первой, слабейшие в последней. Сетка строится из победителей групп или, если групп нет, из всех участников по посеву.
        </p>
        {bracketSeats > 0 && (
          <p className="mt-1 text-xs text-graphite-700">
            {freeSeats > 0
              ? `Свободных мест в сетке: ${freeSeats} — места ${byeSeats(bracketSeats, freeSeats).join(", ")}.`
              : "Свободных мест в сетке нет."}{" "}
            Сетка на {bracketSeats}, участников {bracketEntrants}.
          </p>
        )}
      </AdminCard>

      <AdminCard>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-lg normal-case tracking-normal">Двойная олимпийская система</h3>
          <span className="text-[11px] uppercase tracking-wider text-graphite-500">
            верхняя и нижняя сетки
          </span>
        </div>
        <p className="mt-2 text-sm leading-relaxed text-graphite-600">
          Одно поражение не выбивает: проигравший в верхней сетке уходит в нижнюю и получает второй шанс.
          Победитель верхней встречается с победителем нижней в гранд-финале. Если нижний выиграл финал,
          играется решающая встреча.
        </p>
        <div className="mt-3">
          <button type="button" className="btn btn-outline btn-sm" onClick={makeDouble} disabled={busy || !canEdit}>
            Создать двойную сетку
          </button>
        </div>
      </AdminCard>

      {preview && (
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {preview.map((group) => (
            <AdminCard key={group.no} className="xl:px-5 wide:px-6">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-graphite-600">{group.title}</h4>
              <ol className="mt-2 space-y-1 text-sm">
                {group.entrants.map((entrant) => (
                  <li key={entrant.id} className="flex gap-1">
                    <span className="shrink-0 text-[11px] leading-5 text-graphite-400">{entrant.seed}</span>
                    <span className="truncate">{entrant.name}</span>
                  </li>
                ))}
              </ol>
            </AdminCard>
          ))}
        </div>
      )}

      {stages.length > 0 && (
        <p className="text-sm text-graphite-600">
          Этапы: {stages.map((stage) => `${stage.title} (${stage.match_count} встреч)`).join(", ")}
        </p>
      )}
    </div>
  );
}

function SchemeTab({
  event,
  played,
  canEdit,
  onApplied,
}: {
  event: EventAdmin;
  /** Сыгранные встречи: их счёт пропадёт при смене системы. */
  played: number;
  canEdit: boolean;
  /** После применения: обновить разряд и открыть «Жеребьёвку». */
  onApplied: () => void;
}) {
  const options = useAsync((signal) => api.admin.events.options(event.id, signal), [event.id]);
  const [busy, setBusy] = useState("");
  // Выход из группы и число финалов: по умолчанию — как в карточке подбора,
  // но судья может поменять под состав.
  const [finalAdvance, setFinalAdvance] = useState<number | null>(null);
  const [finalFinals, setFinalFinals] = useState<number | null>(null);

  const apply = async (option: {
    id: string;
    title: string;
    group_count: number;
    advance?: number;
    finals?: number;
  }) => {
    setBusy(option.id);
    try {
      const applied = await replaceStages(
        `Применить вариант «${option.title}»: текущие этапы и сыгранные встречи будут заменены`,
        played,
        true,
        async (force) => {
          if (option.id === "bracket" || option.id === "bracket_all") {
            await api.admin.events.bracket(event.id, { advance: 2 });
          } else if (option.id === "double") {
            await api.admin.events.double(event.id, force);
          } else if (option.id === "groups_bracket") {
            await api.admin.events.drawApply(event.id, {
              groups: Math.max(1, option.group_count),
              mode: "snake",
              force,
            });
            await api.admin.events.bracket(event.id, { advance: 2 });
          } else if (option.id === "groups_final_groups") {
            await api.admin.events.drawApply(event.id, {
              groups: Math.max(1, option.group_count),
              mode: "snake",
              force,
            });
            await api.admin.events.finalGroups(event.id, {
              advance: finalAdvance ?? option.advance ?? 2,
              finals: finalFinals ?? option.finals ?? 2,
            });
          } else if (option.id === "groups_cross") {
            // Стыковые пары считаются по таблицам групп, поэтому строятся сами —
            // когда в группах будет сыграно всё. Здесь только помечаем систему.
            await api.admin.events.drawApply(event.id, {
              groups: Math.max(2, option.group_count),
              mode: "snake",
              force,
              cross: true,
            });
          } else {
            await api.admin.events.drawApply(event.id, {
              groups: option.id === "round_robin" ? 1 : Math.max(1, option.group_count),
              mode: "snake",
              force,
            });
          }
        },
      );
      if (applied === null) return;
      toast.success("Система применена");
      onApplied();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Не удалось применить систему");
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="space-y-4">
      <AdminCard>
        <p className="text-sm text-graphite-600">
          Варианты считаются по числу участников, столов и окну времени турнира. Время — оценка: параллельно идёт не больше встреч, чем столов.
        </p>
      </AdminCard>
      {options.loading ? (
        <p className="text-sm text-graphite-500">Считаем варианты…</p>
      ) : options.error ? (
        <p className="text-sm text-accent-700">{options.error}</p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {(options.data?.items ?? []).map((option) => (
            <AdminCard key={option.id} className="flex flex-col justify-between">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-lg normal-case tracking-normal">{option.title}</h3>
                  <span className={cn("badge", option.fits ? "badge-green" : "badge-amber")}>
                    {option.fits ? "укладывается" : "не хватает времени"}
                  </span>
                </div>
                <p className="mt-1 text-xs text-graphite-500">{option.description}</p>
                <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
                  <div>
                    <dt className="text-[11px] uppercase tracking-wider text-graphite-400">Встреч</dt>
                    <dd className="font-display text-lg">{option.matches}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] uppercase tracking-wider text-graphite-400">Время</dt>
                    <dd className="font-display text-lg">{option.minutes} мин</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] uppercase tracking-wider text-graphite-400">На игрока</dt>
                    <dd>
                      {option.per_player_min === option.per_player_max
                        ? option.per_player_min
                        : `${option.per_player_min}–${option.per_player_max}`}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] uppercase tracking-wider text-graphite-400">Все места</dt>
                    <dd>{option.all_places ? "да" : "нет"}</dd>
                  </div>
                  {option.advance ? (
                    <div>
                      <dt className="text-[11px] uppercase tracking-wider text-graphite-400">
                        Выход из группы
                      </dt>
                      <dd>{option.advance}</dd>
                    </div>
                  ) : null}
                  {option.advance ? (
                    <div>
                      <dt className="text-[11px] uppercase tracking-wider text-graphite-400">
                        Финальных групп
                      </dt>
                      <dd>{option.finals ?? 0}</dd>
                    </div>
                  ) : null}
                </dl>
                <ul className="mt-3 space-y-1 text-xs">
                  {option.pros.map((pro) => (
                    <li key={pro} className="text-emerald-800">+ {pro}</li>
                  ))}
                  {option.cons.map((con) => (
                    <li key={con} className="text-accent-700">− {con}</li>
                  ))}
                </ul>
              </div>
              {canEdit &&
                (option.id === "groups_final_groups" ? (
                  <div className="mt-4 space-y-2">
                    <div className="flex flex-wrap gap-2">
                      <label className="field">
                        <span className="field-label">Выход из группы</span>
                        <input
                          type="number"
                          min={1}
                          max={8}
                          className="input w-20"
                          value={finalAdvance ?? option.advance ?? 2}
                          onChange={(e) =>
                            setFinalAdvance(Math.min(8, Math.max(1, Number(e.target.value) || 1)))
                          }
                          disabled={Boolean(busy)}
                        />
                      </label>
                      <label className="field">
                        <span className="field-label">Финальных групп</span>
                        <input
                          type="number"
                          min={1}
                          max={4}
                          className="input w-20"
                          value={finalFinals ?? option.finals ?? 2}
                          onChange={(e) =>
                            setFinalFinals(Math.min(4, Math.max(1, Number(e.target.value) || 1)))
                          }
                          disabled={Boolean(busy)}
                        />
                      </label>
                    </div>
                    <p className="text-xs leading-relaxed text-graphite-500">
                      "Выход из группы" — сколько мест берёт один финал. Первые места групп играют в финале
                      А, следующие — в финале Б и так далее. Если финалов меньше, чем мест в группах, остальные
                      места — по таблицам групп.
                    </p>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => apply(option)}
                      disabled={Boolean(busy)}
                    >
                      {busy === option.id ? "Применяем…" : "Применить и развести"}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm mt-4"
                    onClick={() => apply(option)}
                    disabled={Boolean(busy)}
                  >
                    {busy === option.id ? "Применяем…" : "Применить и развести"}
                  </button>
                ))}
            </AdminCard>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Результаты одного разряда. Свой план загружается сам: на странице видно
 * все разряды сразу, и судья не переключается между ними, чтобы вписать счёт.
 */
function EventResults({
  event,
  canEdit,
  onSaved,
}: {
  event: EventAdmin;
  canEdit: boolean;
  onSaved: () => void;
}) {
  const detail = useAsync((signal) => api.admin.events.event(event.id, signal), [event.id]);
  const stages: EventBoardStage[] = detail.data?.item.board.stages ?? [];
  // Места нужны схеме сетки: она подписывает «N место» во встрече, где место решилось.
  const placesByEntrant = new Map(
    (detail.data?.item.places ?? []).map((place) => [place.entrant_id, place.place]),
  );
  // Сетка показывает и пустые места схемы, поэтому её план считаем карточками;
  // у групп пустых карточек нет, и в счёт идут заведённые встречи.
  const counts = stages.map((stage) => {
    if (stage.kind === "bracket") {
      return bracketTotals(stage.groups.map((group) => bracketRounds(group, event.best_of)));
    }
    const matches = stage.groups.flatMap((group) => group.matches);
    return {
      played: matches.filter((match) => match.sets_a !== null && match.sets_b !== null).length,
      total: matches.length,
    };
  });
  const played = counts.reduce((sum, count) => sum + count.played, 0);
  const total = counts.reduce((sum, count) => sum + count.total, 0);
  const hasCross = stages.some((stage) => stage.params.cross === true);
  // Группы доиграны: пора собирать стыковые пары.
  const complete = counts.map((count) => count.played === count.total);
  const [crossBusy, setCrossBusy] = useState(false);
  const reload = () => {
    detail.reload();
    onSaved();
  };

  const buildCross = async () => {
    setCrossBusy(true);
    try {
      const result = await api.admin.events.crossMatches(event.id);
      toast.success(`Стыковые матчи: встреч ${result.matches}`);
      reload();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Не удалось построить стыковые матчи");
    } finally {
      setCrossBusy(false);
    }
  };

  return (
    <section className="panel">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-100 bg-mist/70 px-4 py-3">
        <div className="min-w-0">
          <h3 className="text-lg leading-none">{event.title}</h3>
          <p className="mt-1 text-[11px] uppercase tracking-wider text-graphite-500">
            {genderLabel(event.gender)} · {disciplineLabel(event.discipline)} · до {event.best_of} партий
          </p>
        </div>
        {total > 0 && (
          <span className="text-xs text-graphite-500">
            Сыграно {played} из {total}
          </span>
        )}
      </header>
      <div className="space-y-4 p-4">
        {detail.loading && stages.length === 0 ? (
          <p className="text-sm text-graphite-500">Загружаем разряд…</p>
        ) : detail.error ? (
          <p className="text-sm text-accent-700">{detail.error}</p>
        ) : stages.length === 0 ? (
          <p className="text-sm text-graphite-500">
            Сначала проведите жеребьёвку: групп или сетки ещё нет.
          </p>
        ) : (
          stages.map((stage, index) => (
            <div key={stage.id} className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-graphite-600">
                  {stage.title}
                </h4>
                <div className="flex items-center gap-2">
                  {canEdit && stage.kind === "groups" && stage.params.cross !== true && !hasCross && (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={buildCross}
                      disabled={crossBusy || !complete[index]}
                      title={
                        complete[index]
                          ? undefined
                          : "Стыковые пары считаются по таблицам групп. Сначала доиграйте групповой этап."
                      }
                    >
                      Стыковые матчи
                    </button>
                  )}
                  <span className="text-xs text-graphite-500">
                    сыграно {counts[index].played} из {counts[index].total}
                  </span>
                </div>
              </div>
              {stage.kind === "groups" && stage.params.cross !== true && stage.params.cross_pending === true && !hasCross && (
                <p className={cn("text-[11px]", complete[index] ? "text-accent-700" : "text-graphite-500")}>
                  {complete[index]
                    ? typeof stage.params.cross_error === "string"
                      ? `Стыковые пары не собрались. ${stage.params.cross_error}`
                      : "Стыковые пары не собрались. Нажмите «Стыковые матчи»."
                    : "Система «Группы + стыковые матчи»: пары соберутся сами, как только будет введён счёт по всем встречам групп."}
                </p>
              )}
              {(() => {
                const scoreCards = (
                  <div className="min-w-0 space-y-3">
                    {stage.groups.map((group) => (
                      <GroupCard
                        key={group.no}
                        group={group}
                        kind={stage.kind}
                        bestOf={event.best_of}
                        canEdit={canEdit}
                        onSaved={reload}
                      />
                    ))}
                  </div>
                );
                const hasBracket =
                  stage.kind === "bracket" &&
                  stage.groups.some(
                    (group) => group.matches.length > 0 || (group.rounds?.length ?? 0) > 0,
                  );
                // В сетке участник уходит в следующую встречу по линиям, поэтому
                // запись счёта стоит справа: судья видит путь победителя и сразу
                // вписывает результат в списке встреч.
                if (!hasBracket) return scoreCards;
                return (
                  <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
                    <div className="min-w-0 space-y-3">
                      {stage.groups.map((group) => {
                        const rounds = bracketRounds(group, event.best_of);
                        if (rounds.length === 0) return null;
                        return (
                          <BracketView
                            key={`scheme-${group.no}`}
                            rounds={rounds}
                            places={placesByEntrant}
                            layout={stage.params.format === "double" ? "columns" : "tree"}
                            title={stage.params.format === "double" ? group.title : undefined}
                          />
                        );
                      })}
                    </div>
                    <div className="min-w-0 space-y-3">
                      <p className="text-[11px] uppercase tracking-[0.14em] text-graphite-500">Ввод счёта</p>
                      {scoreCards}
                    </div>
                  </div>
                );
              })()}
            </div>
          ))
        )}
      </div>
    </section>
  );
}

function ResultsTab({
  eventId,
  events,
  canEdit,
  onSaved,
  settings,
  report,
  onReport,
}: {
  eventId: string;
  events: EventAdmin[];
  canEdit: boolean;
  onSaved: () => void;
  /** Сохранённые настройки разряда: панель показывает их, а не константы. */
  settings: { start: string; tables: number; minutes: number; rest: number };
  /** Итог последней раскладки; null — ещё не раскладывали. */
  report: ScheduleRun | null;
  onReport: (report: ScheduleRun) => void;
}) {
  const [start, setStart] = useState(settings.start);
  const [tables, setTables] = useState(settings.tables);
  const [minutes, setMinutes] = useState(settings.minutes);
  const [rest, setRest] = useState(settings.rest);
  const [busy, setBusy] = useState(false);

  // Выбранный разряд идёт первым: судья выбрал его сверху, и на вкладке
  // «Результаты» он должен открываться сразу, а не в конце списка.
  const orderedEvents = useMemo(() => {
    const current = events.find((item) => item.id === eventId);
    if (!current) return events;
    return [current, ...events.filter((item) => item.id !== eventId)];
  }, [events, eventId]);

  const schedule = async () => {
    setBusy(true);
    try {
      onReport(await api.admin.events.schedule(eventId, { start, tables, minutes, rest }));
      onSaved();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Не удалось разложить расписание");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {canEdit && (
        <AdminCard>
          <div className="flex flex-wrap items-end gap-3">
            <label className="field">
              <span className="field-label">Начало</span>
              <input type="time" className="input w-28" value={start} onChange={(e) => setStart(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Столов</span>
              <input
                type="number"
                min={1}
                max={64}
                className="input w-24"
                value={tables}
                onChange={(e) => setTables(Number(e.target.value) || 1)}
              />
            </label>
            <label className="field">
              <span className="field-label">Минут на встречу</span>
              <input
                type="number"
                min={5}
                max={120}
                className="input w-28"
                value={minutes}
                onChange={(e) => setMinutes(Number(e.target.value) || 15)}
              />
            </label>
            <label className="field">
              <span className="field-label">Отдых, минут</span>
              <input
                type="number"
                min={0}
                max={120}
                className="input w-28"
                value={rest}
                onChange={(e) => setRest(Number(e.target.value) || 0)}
              />
            </label>
            <button type="button" className="btn btn-outline btn-sm" onClick={schedule} disabled={busy}>
              <CalendarClock size={14} aria-hidden="true" /> Разложить расписание
            </button>
          </div>
          {report && (
            <div className="mt-3 space-y-1 text-sm leading-relaxed">
              <p className="text-graphite-600">Расставлено встреч: {report.scheduled}.</p>
              {report.unscheduled.length > 0 && (
                <p className="text-accent-700">Не влезло в день: {report.unscheduled.length}.</p>
              )}
              {report.warnings.map((warning) => (
                <p key={warning} className="text-accent-700">
                  {warning}
                </p>
              ))}
            </div>
          )}
        </AdminCard>
      )}
      <p className="text-sm leading-relaxed text-graphite-600">
        Ниже все разряды соревнования: счёт выбирается у любой встречи и сохраняется сразу.
        Переключаться между разрядами не нужно. Выбранный разряд идёт первым.
      </p>
      {events.length === 0 ? (
        <AdminCard>
          <p className="text-sm text-graphite-500">В соревновании пока нет разрядов.</p>
        </AdminCard>
      ) : (
        orderedEvents.map((item) => (
          <EventResults
            key={item.id}
            event={item}
            canEdit={canEdit}
            onSaved={onSaved}
          />
        ))
      )}
    </div>
  );
}

function PlacesTab({
  event,
  entrants,
  places,
  canEdit,
  reload,
}: {
  event: EventAdmin;
  entrants: EventEntrant[];
  places: EventPlaceRow[];
  canEdit: boolean;
  reload: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const names = new Map(entrants.map((entrant) => [entrant.id, entrant.display_name]));
  const byCity = new Map<string, number>();
  for (const entrant of entrants) {
    if (entrant.city) byCity.set(entrant.city, (byCity.get(entrant.city) ?? 0) + 1);
  }
  const stats = [...byCity.entries()].sort((a, b) => b[1] - a[1]);
  const finish = async () => {
    setBusy(true);
    try {
      await api.admin.events.finish(event.id);
      toast.success("Итоги подведены");
      reload();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Не удалось подвести итоги");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4">
      <AdminCard>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold uppercase tracking-wider text-graphite-600">Итоговые места</h3>
            <p className="mt-1 text-xs text-graphite-500">
              Места считаются по сетке и таблицам групп. Клубный рейтинг меняется только в одиночных разрядах.
            </p>
          </div>
          <div className="flex gap-2">
            {canEdit && event.status !== "finished" && (
              <button type="button" className="btn btn-primary btn-sm" onClick={finish} disabled={busy}>
                {busy ? "Считаем…" : "Подвести итоги"}
              </button>
            )}
            {places.length > 0 && (
              <>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => window.print()}>
                  Печать
                </button>
                <a
                  className="btn btn-outline btn-sm"
                  href={`/api/admin/events/events/${encodeURIComponent(event.id)}/protocol`}
                >
                  <Download size={14} aria-hidden="true" /> Протокол CSV
                </a>
              </>
            )}
          </div>
        </div>
      </AdminCard>
      {places.length > 0 ? (
        <AdminCard className="p-0">
          <div className="overflow-x-auto">
            <table className="table-excel min-w-[420px] text-sm">
              <thead>
                <tr className="border-b border-navy-100 text-left text-xs uppercase tracking-[0.08em] text-graphite-500">
                  <th className="w-16 px-3 py-2">Место</th>
                  <th className="px-3 py-2">Участник</th>
                  <th className="w-14 px-3 py-2 text-center whitespace-nowrap">Победы</th>
                  <th className="w-16 px-3 py-2 text-center whitespace-nowrap">Пораж.</th>
                  <th className="px-3 py-2 whitespace-nowrap">Откуда</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-100">
                {places.map((place) => (
                  <tr key={place.entrant_id}>
                    <td className="px-3 py-2 font-display text-lg">{place.place}</td>
                    <td className="px-3 py-2">{names.get(place.entrant_id) ?? "—"}</td>
                    <td className="px-3 py-2 text-center tabular-nums">{place.wins ?? "—"}</td>
                    <td className="px-3 py-2 text-center tabular-nums">{place.losses ?? "—"}</td>
                    <td className="px-3 py-2 text-xs text-graphite-500">{place.note || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </AdminCard>
      ) : (
        <AdminCard>
          <p className="text-sm text-graphite-500">Итоги ещё не подведены.</p>
        </AdminCard>
      )}
      {stats.length > 0 && (
        <AdminCard>
          <h3 className="text-sm font-semibold uppercase tracking-wider text-graphite-600">
            Участники по городам
          </h3>
          <div className="mt-3 grid gap-x-8 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
            {stats.map(([city, count]) => (
              <div key={city} className="flex items-baseline justify-between gap-3 border-b border-navy-100 py-1.5 text-sm">
                <span className="truncate text-graphite-700">{city}</span>
                <span className="font-display text-navy-900">{count}</span>
              </div>
            ))}
          </div>
        </AdminCard>
      )}
    </div>
  );
}

// Поля нового разряда те же, что в мастере турнира: пол, границы года рождения
// и число партий выбираются сразу, иначе второй разряд заводится «все · до 5».
const NEW_EVENT_DRAFT = {
  title: "",
  discipline: "singles",
  gender: "mixed",
  birth_year_from: "",
  birth_year_to: "",
  best_of: 5,
};

export default function EventBoardPage() {
  const { id = "" } = useParams();
  const { user } = useAdmin();
  const canEdit = user.role !== "viewer";
  const detail = useAsync((signal) => api.admin.events.tournament(id, signal), [id]);
  const [activeEvent, setActiveEvent] = useState<string>("");
  const [tab, setTab] = useState<Tab>("entries");
  // Черновик разряда: null — панель закрыта, "add" — новый разряд, "edit" — правка текущего.
  const [draftMode, setDraftMode] = useState<"add" | "edit" | null>(null);
  const [newEvent, setNewEvent] = useState({ ...NEW_EVENT_DRAFT });
  const [eventBusy, setEventBusy] = useState(false);
  const [removingEvent, setRemovingEvent] = useState(false);
  const [publishing, setPublishing] = useState(false);
  // Отчёт раскладки живёт здесь, а не во вкладке: вкладка размонтируется при
  // переключении, а итог последнего запуска должен остаться на экране.
  const [scheduleReport, setScheduleReport] = useState<ScheduleRun | null>(null);

  const tournament = detail.data?.item.tournament as Record<string, unknown> | undefined;
  const events = detail.data?.item.events ?? [];
  const eventId = activeEvent || events[0]?.id || "";

  // Отчёт раскладки относится к одному разряду: при смене разряда он больше не нужен.
  useEffect(() => setScheduleReport(null), [eventId]);

  const eventDetail = useAsync(
    (signal) => api.admin.events.event(eventId, signal),
    [eventId],
    Boolean(eventId),
  );

  const reloadEvent = () => {
    eventDetail.reload();
    detail.reload();
  };

  // Систему выбрали — сразу показываем жеребьёвку, это следующий шаг.
  const schemeApplied = () => {
    reloadEvent();
    setTab("draw");
  };

  const event = eventDetail.data?.item.event;
  const entrants = eventDetail.data?.item.entrants ?? [];
  const stages = eventDetail.data?.item.board.stages ?? [];
  // Сыгранные встречи: при смене системы их счёт пропадёт.
  const playedInEvent = playedMatches(stages);
  const places = eventDetail.data?.item.places ?? [];

  const publish = async (value: boolean) => {
    setPublishing(true);
    try {
      await api.admin.events.updateTournament(id, { is_published: value });
      toast.success(value ? "Соревнование опубликовано" : "Соревнование снято с сайта");
      detail.reload();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Не удалось изменить публикацию");
    } finally {
      setPublishing(false);
    }
  };

  const closeDraft = () => {
    setNewEvent({ ...NEW_EVENT_DRAFT });
    setDraftMode(null);
  };

  /** Правка идёт теми же полями, что и создание: черновик заполняем из разряда. */
  const openEditEvent = () => {
    if (!event) return;
    setNewEvent({
      title: event.title,
      discipline: event.discipline,
      gender: event.gender,
      birth_year_from: event.birth_year_from == null ? "" : String(event.birth_year_from),
      birth_year_to: event.birth_year_to == null ? "" : String(event.birth_year_to),
      best_of: event.best_of,
    });
    setDraftMode("edit");
  };

  const saveEvent = async () => {
    if (newEvent.title.trim().length < 2) {
      toast.error("Название разряда слишком короткое");
      return;
    }
    const payload = {
      title: newEvent.title.trim(),
      discipline: newEvent.discipline,
      gender: newEvent.gender,
      birth_year_from: newEvent.birth_year_from ? Number(newEvent.birth_year_from) : null,
      birth_year_to: newEvent.birth_year_to ? Number(newEvent.birth_year_to) : null,
      best_of: newEvent.best_of,
    };
    setEventBusy(true);
    try {
      if (draftMode === "edit" && eventId) {
        await api.admin.events.updateEvent(eventId, payload);
        closeDraft();
        toast.success("Разряд сохранён");
        reloadEvent();
      } else {
        const result = await api.admin.events.addEvent(id, payload);
        closeDraft();
        setActiveEvent(result.id);
        toast.success("Разряд добавлен");
        detail.reload();
      }
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Не удалось сохранить разряд");
    } finally {
      setEventBusy(false);
    }
  };

  const removeEvent = async () => {
    if (!event) return;
    setEventBusy(true);
    try {
      await api.admin.events.removeEvent(event.id);
      // После удаления показываем соседний разряд, а не пустую карточку.
      setActiveEvent(events.find((item) => item.id !== event.id)?.id ?? "");
      setRemovingEvent(false);
      toast.success("Разряд удалён");
      detail.reload();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Не удалось удалить разряд");
    } finally {
      setEventBusy(false);
    }
  };

  if (detail.loading && !tournament) {
    return <p className="p-6 text-sm text-graphite-500">Загружаем соревнование…</p>;
  }
  if (detail.error || !tournament) {
    return (
      <div className="space-y-4">
        <Link to="/admin/tournaments" className="btn btn-outline btn-sm">
          <ArrowLeft size={14} aria-hidden="true" /> К списку
        </Link>
        <p className="text-sm text-accent-700">{detail.error ?? "Соревнование не найдено."}</p>
      </div>
    );
  }

  const published = Number(tournament.is_published ?? 0) === 1;

  return (
    <div className="space-y-6">
      <Link to="/admin/tournaments" className="inline-flex items-center gap-1 text-xs uppercase tracking-wider text-graphite-500 hover:text-navy-900">
        <ArrowLeft size={13} aria-hidden="true" /> Все соревнования
      </Link>
      <AdminPageHeader
        eyebrow={String(tournament.event_status ?? "draft") === "finished" ? "Завершено" : "Соревнование"}
        title={String(tournament.title ?? "")}
        description={[formatDate(String(tournament.held_on ?? "")), String(tournament.venue ?? "")].filter(Boolean).join(" · ")}
        actions={
          <>
            <a
              className="btn btn-outline btn-sm"
              href={`/turniry/${encodeURIComponent(id)}`}
              target="_blank"
              rel="noreferrer"
            >
              Открыть на сайте
            </a>
            {canEdit && (
              <button
                type="button"
                className={published ? "btn btn-outline btn-sm" : "btn btn-primary btn-sm"}
                onClick={() => publish(!published)}
                disabled={publishing}
              >
                {published ? "Снять с сайта" : "Опубликовать"}
              </button>
            )}
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        {events.map((item) => (
          <button
            key={item.id}
            type="button"
            className={cn(
              "border px-4 py-2 text-left text-sm transition-colors",
              item.id === eventId
                ? "border-navy-900 bg-navy-900 text-white"
                : "border-navy-100 bg-white text-graphite-700 hover:border-navy-300",
            )}
            onClick={() => setActiveEvent(item.id)}
          >
            <span className="block font-medium">{item.title}</span>
            <span className={cn("block text-[11px]", item.id === eventId ? "text-white/60" : "text-graphite-500")}>
              {genderLabel(item.gender)} · {disciplineLabel(item.discipline)} · до {item.best_of} · участников {item.entrants ?? 0}
            </span>
          </button>
        ))}
        {canEdit && !draftMode && (
          <>
            {event && (
              <>
                <button type="button" className="btn btn-ghost btn-sm" onClick={openEditEvent}>
                  <Pencil size={14} aria-hidden="true" /> Изменить
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm text-accent-700"
                  onClick={() => setRemovingEvent(true)}
                >
                  <Trash2 size={14} aria-hidden="true" /> Удалить
                </button>
              </>
            )}
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setDraftMode("add")}>
              <Plus size={14} aria-hidden="true" /> Разряд
            </button>
          </>
        )}
      </div>

      {canEdit && draftMode && (
        <AdminCard>
          <h3 className="text-sm font-semibold uppercase tracking-wider text-graphite-600">
            {draftMode === "edit" ? "Правка разряда" : "Новый разряд"}
          </h3>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
            <label className="field min-w-0 lg:col-span-2">
              <span className="field-label">Название</span>
              <input
                className="input w-full min-w-0"
                autoFocus
                placeholder="Юноши 2012 г.р."
                value={newEvent.title}
                onChange={(e) => setNewEvent({ ...newEvent, title: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void saveEvent();
                  if (e.key === "Escape") closeDraft();
                }}
              />
            </label>
            <label className="field min-w-0">
              <span className="field-label">Дисциплина</span>
              <select
                className="input w-full min-w-0"
                value={newEvent.discipline}
                onChange={(e) => setNewEvent({ ...newEvent, discipline: e.target.value })}
              >
                <option value="singles">Одиночный</option>
                <option value="doubles">Парный</option>
                <option value="mixed_doubles">Смешанный парный</option>
              </select>
            </label>
            <label className="field min-w-0">
              <span className="field-label">Пол</span>
              <select
                className="input w-full min-w-0"
                value={newEvent.gender}
                onChange={(e) => setNewEvent({ ...newEvent, gender: e.target.value })}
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
                  className="input w-full min-w-0"
                  value={newEvent.birth_year_from}
                  onChange={(e) => setNewEvent({ ...newEvent, birth_year_from: e.target.value })}
                />
              </label>
              <label className="field min-w-0">
                <span className="field-label">по</span>
                <input
                  type="number"
                  inputMode="numeric"
                  className="input w-full min-w-0"
                  value={newEvent.birth_year_to}
                  onChange={(e) => setNewEvent({ ...newEvent, birth_year_to: e.target.value })}
                />
              </label>
            </div>
            <label className="field min-w-0">
              <span className="field-label">Партий</span>
              <select
                className="input w-full min-w-0"
                value={newEvent.best_of}
                onChange={(e) => setNewEvent({ ...newEvent, best_of: Number(e.target.value) })}
              >
                <option value={3}>до 3</option>
                <option value={5}>до 5</option>
                <option value={7}>до 7</option>
              </select>
            </label>
          </div>
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={closeDraft}>
              Отмена
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={saveEvent} disabled={eventBusy}>
              <Check size={14} aria-hidden="true" /> {draftMode === "edit" ? "Сохранить" : "Добавить разряд"}
            </button>
          </div>
        </AdminCard>
      )}

      <ConfirmDialog
        open={removingEvent}
        title="Удалить разряд?"
        text={`«${event?.title ?? ""}» уйдёт вместе с составом, группами и встречами. Если разряд уже попал в рейтинг, очки вернутся к прежним значениям.`}
        busy={eventBusy}
        onConfirm={() => void removeEvent()}
        onCancel={() => setRemovingEvent(false)}
      />

      {!eventId ? (
        <AdminCard>
          <p className="text-sm text-graphite-500">В соревновании пока нет разрядов. Добавьте первый.</p>
        </AdminCard>
      ) : eventDetail.loading && !event ? (
        <p className="text-sm text-graphite-500">Загружаем разряд…</p>
      ) : eventDetail.error ? (
        <p className="text-sm text-accent-700">{eventDetail.error}</p>
      ) : event ? (
        <>
          <div className="flex flex-wrap gap-1 border-b border-navy-100">
            {TABS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={cn(
                  "border-b-2 px-4 py-2 text-sm transition-colors",
                  tab === item.id
                    ? "border-accent-600 font-medium text-navy-900"
                    : "border-transparent text-graphite-500 hover:text-navy-900",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>

          {tab === "entries" && (
            <EntriesTab event={event} entrants={entrants} canEdit={canEdit} reload={reloadEvent} />
          )}
          {tab === "draw" && (
            <DrawTab
              event={event}
              stages={stages}
              entrants={entrants}
              loading={eventDetail.loading}
              canEdit={canEdit}
              reload={reloadEvent}
            />
          )}
          {tab === "scheme" && (
            <SchemeTab event={event} played={playedInEvent} canEdit={canEdit} onApplied={schemeApplied} />
          )}
          {tab === "results" && (
            <ResultsTab
              // При смене разряда поля настроек берут значения заново: без key
              // вкладка не пересоздаётся и хранит числа прошлого разряда.
              key={eventId}
              eventId={event.id}
              events={events}
              canEdit={canEdit}
              onSaved={reloadEvent}
              report={scheduleReport}
              onReport={setScheduleReport}
              settings={{
                start: String(event.time_start ?? "10:00"),
                tables: Number(event.schedule_tables ?? 8),
                minutes: Number(event.schedule_minutes ?? 15),
                rest: Number(event.rest_minutes ?? 10),
              }}
            />
          )}
          {tab === "places" && (
            <PlacesTab event={event} entrants={entrants} places={places} canEdit={canEdit} reload={reloadEvent} />
          )}
          {tab === "protocol" && (
            <EventProtocol
              tournament={{
                title: String(tournament.title ?? ""),
                held_on: String(tournament.held_on ?? ""),
                venue: String(tournament.venue ?? ""),
                organizer: String(tournament.organizer ?? ""),
              }}
              event={event}
              entrants={entrants}
              stages={stages}
              places={places}
            />
          )}
        </>
      ) : null}
    </div>
  );
}
