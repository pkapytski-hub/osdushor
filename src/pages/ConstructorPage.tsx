import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import {
  ArrowLeft,
  Check,
  CircleDot,
  ExternalLink,
  Globe,
  Info,
  ListOrdered,
  Loader2,
  Megaphone,
  Pencil,
  RefreshCw,
  RotateCcw,
  Search,
  Trophy,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import {
  api,
  ApiError,
  type ConstructorAthlete,
  type ConstructorRating,
  type ConstructorRecord,
  type ConstructorRedraw,
  type ConstructorRedrawMatch,
  type ConstructorTournament,
} from "@/lib/api";
import { CrossTable } from "@/components/CrossTable";
import { formatDate, plural } from "@/lib/format";
import type { EventAdmin } from "@/lib/types";
import { cn, formatRating, winnersLabel } from "@/lib/utils";
import { AdminCard, AdminPageHeader } from "@/pages/admin/admin-ui";
import {
  FINAL_GROUPS_OPTIONS,
  GROUP_SIZE_OPTIONS,
  hasFinalGroups,
  hasGroupSize,
  SCHEMES,
  schemeById,
  type SchemeId,
} from "../../worker/lib/schemes";
import {
  bracketRounds,
  computePlaces,
  draftDrawSettings,
  draftFinished,
  groupWinnersFromPlaces,
  participantName,
  scoreError,
  stageMatchTotals,
  stageTables,
  type BracketRoundView,
  type CompetitionDraft,
  type Stage,
  type StageMatch,
} from "../../worker/lib/stages";
import { planGroupSizes, setsToWin } from "../../worker/lib/tournament";

// Конструктор турнира: схема, этапы, группы и сетки, встречи со счётом
// по партиям и итоговые места. Всё сохраняется в базу сразу — после
// перезагрузки турнир открывается по ссылке /admin/konstruktor?id=…

const BEST_OF = [3, 5, 7];
const LABEL = "text-[11px] uppercase tracking-[0.14em] text-graphite-500";
const INPUT =
  "mt-1 h-10 w-full border border-navy-200 bg-white px-3 text-sm text-navy-900 outline-none focus:border-navy-900";

function today(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function messageOf(error: unknown): string {
  return error instanceof ApiError ? error.message : "Не удалось выполнить действие. Повторите попытку.";
}

export default function ConstructorPage() {
  const [params, setParams] = useSearchParams();
  const openId = params.get("id") ?? "";

  const [athletes, setAthletes] = useState<ConstructorAthlete[]>([]);
  const [list, setList] = useState<ConstructorTournament[]>([]);
  const [record, setRecord] = useState<ConstructorRecord | null>(null);
  // Разряды турнира, собранного в «Соревнованиях»: конструктор их только показывает.
  const [eventRows, setEventRows] = useState<EventAdmin[]>([]);
  const [loading, setLoading] = useState(Boolean(openId));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [savingMatch, setSavingMatch] = useState("");

  const [title, setTitle] = useState("Турнир школы");
  const [heldOn, setHeldOn] = useState(today);
  const [schemeId, setSchemeId] = useState<SchemeId>("groups_bracket");
  const [groupSize, setGroupSize] = useState(6);
  // Схема «Группы + финальные группы»: сколько выходит и сколько будет финалов.
  const [advance, setAdvance] = useState(2);
  const [finals, setFinals] = useState(2);
  const [bestOf, setBestOf] = useState(5);
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [genderFilter, setGenderFilter] = useState<"all" | "m" | "f">("all");

  // Правка сведений идущего турнира и добавление спортсмена прямо в его составе.
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editHeldOn, setEditHeldOn] = useState(today);
  const [editBestOf, setEditBestOf] = useState(5);
  const [editGroupSize, setEditGroupSize] = useState(6);
  const [editAdvance, setEditAdvance] = useState(2);
  const [editFinals, setEditFinals] = useState(2);
  const [savingEdit, setSavingEdit] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [newYear, setNewYear] = useState("");
  const [newGender, setNewGender] = useState("");
  const [newRating, setNewRating] = useState("0");
  const [savingParticipant, setSavingParticipant] = useState(false);
  // План пересборки от сервера: показывается до подтверждения добавления.
  const [redraw, setRedraw] = useState<ConstructorRedraw | null>(null);

  async function reloadList() {
    try {
      const response = await api.admin.constructor.list();
      setList(response.items);
    } catch {
      // Список — подсказка: ошибка загрузки не должна мешать работать с турниром.
    }
  }

  useEffect(() => {
    let alive = true;
    api.admin.constructor
      .athletes()
      .then((response) => {
        if (alive) setAthletes(response.items);
      })
      .catch((cause) => {
        if (alive) setError(messageOf(cause));
      });
    api.admin.constructor
      .list()
      .then((response) => {
        if (alive) setList(response.items);
      })
      .catch(() => {
        /* список необязателен */
      });
    return () => {
      alive = false;
    };
  }, []);

  async function openTournament(id: string) {
    setLoading(true);
    setError("");
    setEventRows([]);
    try {
      const response = await api.admin.constructor.item(id);
      setRecord(response.item);
      setEventRows(response.events ?? []);
    } catch (cause) {
      setRecord(null);
      setError(messageOf(cause));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!openId) {
      setRecord(null);
      return;
    }
    void openTournament(openId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId]);

  const visibleAthletes = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return athletes.filter((athlete) => {
      if (genderFilter !== "all" && (athlete.gender || "") !== genderFilter) return false;
      if (!needle) return true;
      return athlete.full_name.toLowerCase().includes(needle);
    });
  }, [athletes, query, genderFilter]);

  function toggle(athleteId: string) {
    setSelected((current) =>
      current.includes(athleteId)
        ? current.filter((id) => id !== athleteId)
        : [...current, athleteId],
    );
  }

  async function create() {
    setBusy(true);
    setError("");
    try {
      const response = await api.admin.constructor.create({
        title: title.trim(),
        held_on: heldOn,
        scheme_id: schemeId,
        group_size: groupSize,
        advance,
        finals,
        best_of: bestOf,
        athlete_ids: selected,
      });
      if (!response.item) throw new ApiError("Сервер не вернул турнир.", "empty_response");
      setRecord(response.item);
      setParams({ id: response.item.tournament.id });
      toast.success("Турнир сохранён в базу");
      void reloadList();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  async function publishTournament(published: boolean) {
    if (!record) return;
    setPublishing(true);
    try {
      const response = await api.admin.constructor.publish(record.tournament.id, published);
      if (response.item) setRecord(response.item);
      toast.success(published ? "Турнир опубликован на сайте" : "Турнир снят с публикации");
      void reloadList();
    } catch (cause) {
      toast.error(messageOf(cause));
    } finally {
      setPublishing(false);
    }
  }

  // Итоги фиксируют рейтинг: после них счёт заблокирован, пока итоги не отменят.
  async function finalizeTournament() {
    if (!record) return;
    const confirmed = window.confirm(
      "Подвести итоги? Рейтинг участников будет пересчитан и записан в историю, а счёт заблокирован.",
    );
    if (!confirmed) return;
    setFinalizing(true);
    try {
      const response = await api.admin.constructor.finalize(record.tournament.id);
      if (response.item) setRecord(response.item);
      toast.success("Итоги подведены, рейтинг пересчитан");
      void reloadList();
    } catch (cause) {
      toast.error(messageOf(cause));
    } finally {
      setFinalizing(false);
    }
  }

  async function reopenTournament() {
    if (!record) return;
    const confirmed = window.confirm(
      "Отменить итоги? Рейтинги вернутся к значениям до турнира, счёт снова можно будет менять.",
    );
    if (!confirmed) return;
    setFinalizing(true);
    try {
      const response = await api.admin.constructor.reopen(record.tournament.id);
      if (response.item) setRecord(response.item);
      toast.success("Итоги отменены, рейтинги возвращены");
      void reloadList();
    } catch (cause) {
      toast.error(messageOf(cause));
    } finally {
      setFinalizing(false);
    }
  }

  // Вызов встречи на стол меняет только отметку времени: введённый, но ещё
  // не сохранённый счёт в полях должен остаться.
  async function saveCall(matchId: string, called: boolean) {
    if (!record) return;
    setSavingMatch(matchId);
    try {
      const response = await api.admin.constructor.call(record.tournament.id, matchId, called);
      const stamp =
        response.item?.draft.stages
          .flatMap((stage) => stage.matches)
          .find((match) => match.id === matchId)?.called_at ?? null;
      setRecord((current) =>
        current
          ? {
              ...current,
              draft: {
                ...current.draft,
                stages: current.draft.stages.map((stage) => ({
                  ...stage,
                  matches: stage.matches.map((match) =>
                    match.id === matchId ? { ...match, called_at: stamp } : match,
                  ),
                })),
              },
            }
          : current,
      );
      toast.success(called ? "Встреча вызвана на стол" : "Вызов снят");
    } catch (cause) {
      toast.error(messageOf(cause));
    } finally {
      setSavingMatch("");
    }
  }

  function startEditing() {
    if (!record) return;
    setEditTitle(record.tournament.title);
    setEditHeldOn(record.tournament.held_on);
    setEditBestOf(record.draft.best_of);
    setEditGroupSize(record.tournament.group_size || 6);
    const draw = draftDrawSettings(record.draft);
    setEditAdvance(draw.advance || 2);
    setEditFinals(draw.finals || 2);
    setAdding(false);
    setEditing(true);
  }

  async function saveDetails(event: React.FormEvent) {
    event.preventDefault();
    if (!record) return;
    setSavingEdit(true);
    try {
      const response = await api.admin.constructor.update(record.tournament.id, {
        title: editTitle.trim(),
        held_on: editHeldOn,
        best_of: editBestOf,
        group_size: editGroupSize,
        advance: editAdvance,
        finals: editFinals,
      });
      if (response.item) setRecord(response.item);
      setEditing(false);
      toast.success("Сведения турнира сохранены");
      void reloadList();
    } catch (cause) {
      toast.error(messageOf(cause));
    } finally {
      setSavingEdit(false);
    }
  }

  async function addNewAthlete(event: React.FormEvent) {
    event.preventDefault();
    await submitParticipant(false);
  }

  // Без подтверждения сервер только возвращает план пересборки; турнир
  // меняется лишь со вторым запросом — после явного согласия.
  async function submitParticipant(confirm: boolean) {
    if (!record) return;
    if (newName.trim().length < 2) {
      toast.error("Укажите фамилию и имя спортсмена");
      return;
    }
    setSavingParticipant(true);
    try {
      const response = await api.admin.constructor.addParticipant(record.tournament.id, {
        new_athlete: {
          full_name: newName.trim(),
          birth_year: newYear.trim() === "" ? null : Number(newYear),
          gender: newGender,
          rating: Number(newRating) || 0,
        },
        confirm,
      });
      if (response.item) setRecord(response.item);
      setNewName("");
      setNewYear("");
      setNewGender("");
      setNewRating("0");
      setAdding(false);
      setRedraw(null);
      toast.success("Спортсмен добавлен в турнир");
      // Новый спортсмен появился в общем списке школы.
      api.admin.constructor
        .athletes()
        .then((listResponse) => setAthletes(listResponse.items))
        .catch(() => undefined);
      void reloadList();
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === "redraw_required" && cause.details) {
        setRedraw(cause.details as ConstructorRedraw);
        return;
      }
      toast.error(messageOf(cause));
    } finally {
      setSavingParticipant(false);
    }
  }

  async function saveScore(matchId: string, scoreA: number | null, scoreB: number | null) {
    if (!record) return;
    setSavingMatch(matchId);
    try {
      const response = await api.admin.constructor.score(
        record.tournament.id,
        matchId,
        scoreA,
        scoreB,
      );
      if (response.item) setRecord(response.item);
      void reloadList();
    } catch (cause) {
      toast.error(messageOf(cause));
    } finally {
      setSavingMatch("");
    }
  }

  const scheme = record ? schemeById(record.draft.scheme_id) ?? SCHEMES[0] : null;
  const draft = record?.draft ?? null;
  const places = useMemo(() => (draft ? computePlaces(draft) : []), [draft]);
  // У схемы «Группы 5–6» финала нет, а у сетки по полу две сетки: победитель
  // есть в каждой группе и в каждой сетке.
  const groupWinners = useMemo(
    () =>
      scheme?.id === "groups" || scheme?.splitByGender ? groupWinnersFromPlaces(places) : [],
    [scheme?.id, scheme?.splitByGender, places],
  );
  const finished = draft ? draftFinished(draft) : false;
  const finalized = record?.tournament.is_finished === 1;
  const ratings = useMemo(
    () => new Map((record?.ratings ?? []).map((row) => [row.athlete_id, row])),
    [record],
  );
  const played = draft
    ? draft.stages.reduce((sum, stage) => sum + stage.matches.filter(isScored).length, 0)
    : 0;
  const total = draft
    ? draft.stages.reduce((sum, stage) => sum + stageMatchTotals(stage).planned, 0)
    : 0;
  // В группе может оказаться больше людей, чем выбранный размер: 13 участников
  // при лимите 6 делятся на группы по 7 и 6. Размеры берём у planGroupSizes —
  // этой же функцией делит участников движок.
  const groupSizes = planGroupSizes(
    record?.tournament.participants ?? 0,
    record?.tournament.group_size || 6,
  );
  const groupSizeLabel =
    groupSizes.length === 0
      ? `${record?.tournament.group_size ?? 6}`
      : Math.min(...groupSizes) === Math.max(...groupSizes)
        ? `${Math.max(...groupSizes)}`
        : `${Math.min(...groupSizes)}–${Math.max(...groupSizes)}`;
  const drawSettings = draft ? draftDrawSettings(draft) : { advance: 0, finals: 0 };

  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow="Соревнования"
        title="Конструктор турнира"
        description="Схема, этапы, группы и сетки, встречи со счётом по партиям и итоговые места. Турнир сохраняется в базу и открывается снова в том же виде."
        actions={
          openId ? (
            <>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => void openTournament(openId)}
                disabled={loading}
              >
                <RefreshCw size={14} aria-hidden="true" /> Обновить
              </button>
              <Link to="/admin/tournaments" className="btn btn-outline btn-sm">
                <ArrowLeft size={14} aria-hidden="true" /> К списку турниров
              </Link>
              {record && record.draft.stages.length > 0 && (
                <>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={startEditing}
                    disabled={loading}
                  >
                    <Pencil size={14} aria-hidden="true" /> Изменить
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      setEditing(false);
                      setRedraw(null);
                      setAdding((current) => !current);
                    }}
                    disabled={loading || finalized}
                    title={finalized ? "Сначала отмените итоги" : undefined}
                  >
                    <UserPlus size={14} aria-hidden="true" /> Добавить спортсмена
                  </button>
                </>
              )}
            </>
          ) : undefined
        }
      />

      {error && (
        <p className="border-l-2 border-accent-600 bg-white px-4 py-3 text-sm text-accent-700" role="alert">
          {error}
        </p>
      )}

      {!openId && (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
          <AdminCard>
            <h2 className="text-lg">Новый турнир</h2>
            <p className="mt-1 text-sm leading-relaxed text-graphite-500">
              Выберите схему и участников из списка спортсменов. Жеребьёвка и встречи сохранятся
              в базу сразу — турнир не потеряется при перезагрузке.
            </p>

            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className={LABEL}>Название</span>
                <input
                  className={INPUT}
                  value={title}
                  maxLength={200}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="Первенство школы"
                />
              </label>
              <label className="block">
                <span className={LABEL}>Дата</span>
                <input
                  className={INPUT}
                  type="date"
                  value={heldOn}
                  onChange={(event) => setHeldOn(event.target.value)}
                />
              </label>
            </div>

            <p className={cn(LABEL, "mt-6")}>Схема проведения</p>
            <div className="mt-2 grid gap-2 sm:grid-cols-2 2xl:grid-cols-3">
              {SCHEMES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSchemeId(item.id)}
                  className={cn(
                    "border p-3 text-left transition-colors",
                    item.id === schemeId
                      ? "border-navy-900 bg-navy-900 text-white"
                      : "border-navy-100 bg-white hover:border-navy-300",
                  )}
                  aria-pressed={item.id === schemeId}
                >
                  <span
                    className={cn(
                      "text-[10px] uppercase tracking-[0.14em]",
                      item.id === schemeId ? "text-accent-300" : "text-accent-600",
                    )}
                  >
                    {item.flow}
                  </span>
                  <span className="mt-1 block font-display text-sm uppercase leading-tight">
                    {item.title}
                  </span>
                  <span
                    className={cn(
                      "mt-1 block text-[12px] leading-snug",
                      item.id === schemeId ? "text-navy-100" : "text-graphite-500",
                    )}
                  >
                    {item.description}
                  </span>
                </button>
              ))}
            </div>

            <div className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,1fr)_240px]">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <p className={LABEL}>Участники</p>
                  <div className="flex gap-3 text-[11px] uppercase tracking-[0.1em]">
                    <button
                      type="button"
                      className="text-graphite-500 hover:text-accent-600"
                      onClick={() => setSelected(athletes.map((athlete) => athlete.id))}
                    >
                      Выбрать всех
                    </button>
                    <button
                      type="button"
                      className="text-graphite-500 hover:text-accent-600"
                      onClick={() => setSelected([])}
                    >
                      Снять
                    </button>
                  </div>
                </div>
                <div className="mt-1 flex items-center gap-2 border border-navy-200 bg-white px-2">
                  <Search size={14} className="shrink-0 text-graphite-400" aria-hidden="true" />
                  <input
                    className="h-9 w-full border-0 bg-transparent text-sm outline-none"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Поиск по фамилии"
                    aria-label="Поиск спортсмена"
                  />
                </div>
                <div className="mt-2 flex gap-2">
                  {([
                    ["all", "Все"],
                    ["m", "Юноши"],
                    ["f", "Девушки"],
                  ] as const).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      className={cn("chip", genderFilter === value && "chip-active")}
                      onClick={() => setGenderFilter(value)}
                      aria-pressed={genderFilter === value}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="mt-2 max-h-64 divide-y divide-navy-100 overflow-y-auto rounded-[22px] border border-navy-100 bg-white">
                  {visibleAthletes.map((athlete) => (
                    <label
                      key={athlete.id}
                      className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm hover:bg-mist"
                    >
                      <input
                        type="checkbox"
                        className="h-4 w-4 shrink-0"
                        checked={selected.includes(athlete.id)}
                        onChange={() => toggle(athlete.id)}
                      />
                      <span className="min-w-0 flex-1 truncate text-navy-900">{athlete.full_name}</span>
                      {athlete.is_archived && (
                        <span className="shrink-0 border border-graphite-300 px-1.5 py-0.5 text-[10px] uppercase tracking-[0.08em] text-graphite-500">
                          архив
                        </span>
                      )}
                      <span className="shrink-0 text-xs text-graphite-500">
                        {Math.round(athlete.rating)}
                      </span>
                    </label>
                  ))}
                  {visibleAthletes.length === 0 && (
                    <p className="px-3 py-4 text-sm text-graphite-500">
                      {athletes.length === 0 ? "Список спортсменов пуст." : "Никого не найдено."}
                    </p>
                  )}
                </div>
                <p className="mt-2 text-xs text-graphite-500">
                  Выбрано {selected.length} из {athletes.length}. Рейтинг показан справа.
                </p>
                {schemeById(schemeId)?.splitByGender && (
                  <p className="mt-1 text-xs text-graphite-500">
                    Для этой схемы нужно минимум по два юноши и две девушки — у каждого должен
                    быть указан пол.
                  </p>
                )}
              </div>

              <div>
                {hasGroupSize(schemeById(schemeId)) && (
                  <div className="mb-5">
                    <p className={LABEL}>Размер группы</p>
                    <div className="mt-2 flex gap-2">
                      {GROUP_SIZE_OPTIONS.map((value) => (
                        <button
                          key={value}
                          type="button"
                          className={cn("chip", value === groupSize && "chip-active")}
                          onClick={() => {
                            setGroupSize(value);
                            setAdvance((current) => Math.min(current, value - 1));
                          }}
                          aria-pressed={value === groupSize}
                        >
                          {value} человек
                        </button>
                      ))}
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-graphite-500">
                      Участники делятся подряд по рейтингу: первая группа — сильнейшие.
                    </p>
                  </div>
                )}
                {hasFinalGroups(schemeById(schemeId)) && (
                  <div className="mb-5 space-y-4">
                    <div>
                      <p className={LABEL}>Выходит из группы</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {Array.from({ length: Math.max(1, groupSize - 1) }, (_, index) => index + 1).map(
                          (value) => (
                            <button
                              key={value}
                              type="button"
                              className={cn("chip", value === advance && "chip-active")}
                              onClick={() => setAdvance(value)}
                              aria-pressed={value === advance}
                            >
                              {value}
                            </button>
                          ),
                        )}
                      </div>
                    </div>
                    <div>
                      <p className={LABEL}>Финальных групп</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {FINAL_GROUPS_OPTIONS.map((value) => (
                          <button
                            key={value}
                            type="button"
                            className={cn("chip", value === finals && "chip-active")}
                            onClick={() => setFinals(value)}
                            aria-pressed={value === finals}
                          >
                            {value}
                          </button>
                        ))}
                      </div>
                    </div>
                    <p className="text-xs leading-relaxed text-graphite-500">
                      Первые места групп играют в финале А, вторые — в финале Б и так далее.
                      Кто не вышел, получает место по таблице своей группы.
                    </p>
                  </div>
                )}
                <p className={LABEL}>Партии во встрече</p>
                <div className="mt-2 flex gap-2">
                  {BEST_OF.map((value) => (
                    <button
                      key={value}
                      type="button"
                      className={cn("chip", value === bestOf && "chip-active")}
                      onClick={() => setBestOf(value)}
                    >
                      до {value}
                    </button>
                  ))}
                </div>
                <p className="mt-4 flex items-start gap-2 text-xs leading-relaxed text-graphite-500">
                  <Info size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                  Счёт вводится по партиям: при встрече до {bestOf} партий победитель берёт{" "}
                  {setsToWin(bestOf)}.
                </p>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-navy-100 pt-4">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void create()}
                disabled={busy || selected.length < 2 || title.trim().length < 2}
              >
                {busy ? (
                  <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                ) : null}
                Создать турнир и провести жеребьёвку
              </button>
              {selected.length < 2 && (
                <span className="text-xs text-graphite-500">Нужны хотя бы два участника.</span>
              )}
            </div>
          </AdminCard>

          <AdminCard className="h-fit">
            <h2 className="text-lg">Сохранённые турниры</h2>
            {list.length === 0 ? (
              <p className="mt-3 text-sm leading-relaxed text-graphite-500">
                Пока пусто. Создайте турнир — он появится здесь и откроется после перезагрузки
                страницы.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-navy-100">
                {list.map((item) => (
                  <li key={item.id}>
                    <Link
                      to={`/admin/konstruktor?id=${encodeURIComponent(item.id)}`}
                      className="-mx-2 block px-2 py-3 hover:bg-mist"
                    >
                      <span className="block font-medium text-navy-900">{item.title}</span>
                      <span className="mt-0.5 block text-xs text-graphite-500">
                        {formatDate(item.held_on)} ·{" "}
                        {schemeById(item.scheme_id)?.short ?? item.scheme_id}
                      </span>
                      <span className="mt-1 block text-xs text-graphite-500">
                        встреч {item.played} из {item.matches} · мест в базе {item.places} ·{" "}
                        {item.is_published ? "на сайте" : "черновик"}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </AdminCard>
        </div>
      )}

      {openId && loading && (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, index) => (
            <div key={index} className="h-24 animate-pulse rounded-[22px] border border-navy-100 bg-white" />
          ))}
        </div>
      )}

      {openId && !loading && record && draft && draft.stages.length === 0 && (
        <AdminCard>
          <p className="section-label">
            {eventRows.length > 0 ? "Разряды соревнования" : "Прежний редактор"}
          </p>
          <h2 className="mt-1 text-xl">{record.tournament.title}</h2>
          <p className="mt-1 text-sm text-graphite-500">{formatDate(record.tournament.held_on)}</p>
          {eventRows.length > 0 ? (
            <>
              <p className="mt-4 max-w-2xl text-sm leading-relaxed text-graphite-700">
                Турнир собран в разделе «Соревнования»: {eventRows.length}{" "}
                {plural(eventRows.length, "разряд", "разряда", "разрядов")}, участники и встречи
                ведутся там. В конструкторе он открывается только на просмотр — второй жеребьёвки
                для него не будет.
              </p>
              <ul className="mt-4 divide-y divide-navy-100 rounded-[22px] border border-navy-100 bg-white">
                {eventRows.map((event) => (
                  <li
                    key={event.id}
                    className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-3 py-2"
                  >
                    <span className="text-sm text-navy-900">{event.title}</span>
                    <span className="text-xs text-graphite-500">
                      участников {event.entrants ?? 0} · встреч {event.played ?? 0} из{" "}
                      {event.matches ?? 0}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="mt-4">
                <Link
                  to={`/admin/events/${encodeURIComponent(record.tournament.id)}`}
                  className="btn btn-primary btn-sm"
                >
                  Открыть в «Соревнованиях»
                </Link>
              </div>
            </>
          ) : (
            <>
              <p className="mt-4 max-w-2xl text-sm leading-relaxed text-graphite-700">
                Турнир заведён в прежнем редакторе: встречи и итоги ведутся там. В конструкторе он
                открывается только на просмотр.
              </p>
              <div className="mt-4">
                <Link
                  to={`/admin/tournaments/${encodeURIComponent(record.tournament.id)}`}
                  className="btn btn-primary btn-sm"
                >
                  Открыть в прежнем редакторе
                </Link>
              </div>
            </>
          )}
        </AdminCard>
      )}

      {openId && !loading && record && draft && draft.stages.length > 0 && scheme && (
        <div className="space-y-6">
          <AdminCard>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="section-label">{scheme.flow}</p>
                <h2 className="mt-1 text-xl">{record.tournament.title}</h2>
                <p className="mt-1 text-sm text-graphite-500">
                  {formatDate(record.tournament.held_on)} · {record.tournament.participants} участников · до{" "}
                  {draft.best_of} партий
                </p>
              </div>
              <div className="text-right">
                <span
                  className={cn(
                    "badge",
                    finished
                      ? "border border-emerald-600/30 bg-emerald-50 text-emerald-800"
                      : "border border-graphite-300 bg-mist text-graphite-500",
                  )}
                >
                  {finalized
                    ? "Итоги · рейтинг пересчитан"
                    : finished
                      ? `Итоги · ${record.tournament.places} мест в базе`
                      : "Черновик · сохранён в базу"}
                </span>
                <p className="mt-2 text-xs text-graphite-500">
                  Этап {draft.stages.length} из {scheme.stages.length}
                </p>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-navy-100 pt-3">
              <span
                className={cn(
                  "badge",
                  record.tournament.is_published
                    ? "border border-emerald-600/30 bg-emerald-50 text-emerald-800"
                    : "border border-graphite-300 bg-mist text-graphite-500",
                )}
              >
                {record.tournament.is_published
                  ? "Опубликован на сайте"
                  : "Черновик — на сайте не виден"}
              </span>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void publishTournament(record.tournament.is_published !== 1)}
                disabled={publishing}
              >
                {publishing ? (
                  <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Globe size={14} aria-hidden="true" />
                )}
                {record.tournament.is_published ? "Снять с публикации" : "Опубликовать"}
              </button>
              {finalized ? (
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => void reopenTournament()}
                  disabled={finalizing}
                >
                  {finalizing ? (
                    <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <RotateCcw size={14} aria-hidden="true" />
                  )}
                  Отменить итоги
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => void finalizeTournament()}
                  disabled={!finished || finalizing}
                  title={
                    finished ? "Пересчитать рейтинг и завершить турнир" : "Сначала заполните все встречи"
                  }
                >
                  {finalizing ? (
                    <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Trophy size={14} aria-hidden="true" />
                  )}
                  Подвести итоги
                </button>
              )}
              {record.tournament.is_published === 1 && (
                <Link
                  to={`/turniry/${record.tournament.id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-outline btn-sm"
                >
                  <ExternalLink size={14} aria-hidden="true" /> Открыть на сайте
                </Link>
              )}
              <span className="text-xs leading-relaxed text-graphite-500">
                {finalized
                  ? "Итоги подведены: счёт заблокирован, рейтинг участников записан в историю."
                  : "Опубликованный турнир открывается на странице «Турниры»."}
              </span>
            </div>
            <div className="mt-4 flex flex-wrap gap-x-8 gap-y-2 border-t border-navy-100 pt-3 text-sm text-graphite-600">
              <span className="inline-flex items-center gap-2">
                <Users size={15} aria-hidden="true" /> {record.tournament.participants} участников
              </span>
              <span className="inline-flex items-center gap-2">
                <CircleDot size={15} aria-hidden="true" /> до {draft.best_of} партий
              </span>
              {hasGroupSize(scheme) && (
                <span className="inline-flex items-center gap-2">
                  <Users size={15} aria-hidden="true" /> группы по {groupSizeLabel}
                </span>
              )}
              {hasFinalGroups(scheme) && (
                <span className="inline-flex items-center gap-2">
                  <Trophy size={15} aria-hidden="true" /> выходят {drawSettings.advance} · финальных
                  групп {drawSettings.finals}
                </span>
              )}
              <span className="inline-flex items-center gap-2">
                <ListOrdered size={15} aria-hidden="true" /> встреч: {played} из {total}
              </span>
            </div>
          </AdminCard>

          {editing && (
            <form onSubmit={saveDetails} className="rounded-[22px] border border-navy-100 bg-white p-4 sm:p-5">
              <h2 className="text-lg">Изменить турнир</h2>
              <p className="mt-1 text-xs leading-relaxed text-graphite-500">
                Название и дату можно менять в любой момент. Длину встречи и размер группы —
                только пока не сыграно ни одной встречи: они задают пары и счёт.
              </p>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <label className="block sm:col-span-2">
                  <span className={LABEL}>Название</span>
                  <input
                    className={INPUT}
                    value={editTitle}
                    maxLength={200}
                    onChange={(event) => setEditTitle(event.target.value)}
                    required
                  />
                </label>
                <label className="block">
                  <span className={LABEL}>Дата</span>
                  <input
                    className={INPUT}
                    type="date"
                    value={editHeldOn}
                    onChange={(event) => setEditHeldOn(event.target.value)}
                    required
                  />
                </label>
                <div className="sm:col-span-2 grid gap-4 sm:grid-cols-2">
                  <div>
                    <span className={LABEL}>Партии во встрече</span>
                    <div className="mt-2 flex gap-2">
                      {BEST_OF.map((value) => (
                        <button
                          key={value}
                          type="button"
                          className={cn("chip", value === editBestOf && "chip-active")}
                          onClick={() => setEditBestOf(value)}
                          disabled={played > 0}
                        >
                          до {value}
                        </button>
                      ))}
                    </div>
                  </div>
                  {hasGroupSize(scheme) && (
                    <div>
                      <span className={LABEL}>Размер группы</span>
                      <div className="mt-2 flex gap-2">
                        {GROUP_SIZE_OPTIONS.map((value) => (
                          <button
                            key={value}
                            type="button"
                            className={cn("chip", value === editGroupSize && "chip-active")}
                            onClick={() => {
                              setEditGroupSize(value);
                              setEditAdvance((current) => Math.min(current, value - 1));
                            }}
                            disabled={played > 0}
                          >
                            {value} человек
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {hasFinalGroups(scheme) && (
                    <div>
                      <span className={LABEL}>Выходит из группы</span>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {Array.from(
                          { length: Math.max(1, editGroupSize - 1) },
                          (_, index) => index + 1,
                        ).map((value) => (
                          <button
                            key={value}
                            type="button"
                            className={cn("chip", value === editAdvance && "chip-active")}
                            onClick={() => setEditAdvance(value)}
                            disabled={played > 0}
                          >
                            {value}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {hasFinalGroups(scheme) && (
                    <div>
                      <span className={LABEL}>Финальных групп</span>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {FINAL_GROUPS_OPTIONS.map((value) => (
                          <button
                            key={value}
                            type="button"
                            className={cn("chip", value === editFinals && "chip-active")}
                            onClick={() => setEditFinals(value)}
                            disabled={played > 0}
                          >
                            {value}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
              {played > 0 && (
                <p className="mt-3 border-l-2 border-amber-500 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900">
                  Уже сыграно встреч: {played}. Длину встречи и размер группы изменить нельзя —
                  сначала снимите результаты этих встреч.
                </p>
              )}
              <div className="mt-4 flex flex-wrap gap-2 border-t border-navy-100 pt-3">
                <button type="submit" className="btn btn-primary btn-sm" disabled={savingEdit}>
                  {savingEdit ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : null}
                  Сохранить сведения
                </button>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditing(false)}>
                  Отмена
                </button>
              </div>
            </form>
          )}

          {adding && (
            <form onSubmit={addNewAthlete} className="rounded-[22px] border border-navy-100 bg-white p-4 sm:p-5">
              <h2 className="text-lg">Новый спортсмен в турнире</h2>
              <p className="mt-1 text-xs leading-relaxed text-graphite-500">
                Спортсмен появится в списке школы и сразу вступит в турнир. Жеребьёвка
                пересоберётся: счёт сохранится только у пар, которые встретятся и после
                пересборки. Перед изменением покажем, что останется, а что пропадёт.
              </p>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <label className="block sm:col-span-2">
                  <span className={LABEL}>Фамилия и имя</span>
                  <input
                    className={INPUT}
                    value={newName}
                    maxLength={160}
                    onChange={(event) => setNewName(event.target.value)}
                    placeholder="Иванов Иван"
                    required
                  />
                </label>
                <label className="block">
                  <span className={LABEL}>Год рождения</span>
                  <input
                    className={INPUT}
                    type="number"
                    min={1990}
                    max={new Date().getFullYear()}
                    value={newYear}
                    onChange={(event) => setNewYear(event.target.value)}
                    placeholder="2013"
                  />
                </label>
                <label className="block">
                  <span className={LABEL}>Пол</span>
                  <select
                    className={INPUT}
                    value={newGender}
                    onChange={(event) => setNewGender(event.target.value)}
                  >
                    <option value="">Не указан</option>
                    <option value="m">Мужской</option>
                    <option value="f">Женский</option>
                  </select>
                </label>
                <label className="block">
                  <span className={LABEL}>Рейтинг</span>
                  <input
                    className={INPUT}
                    type="number"
                    min={0}
                    max={3000}
                    value={newRating}
                    onChange={(event) => setNewRating(event.target.value)}
                  />
                </label>
              </div>
              {redraw && <RedrawWarning redraw={redraw} saving={savingParticipant} onConfirm={() => void submitParticipant(true)} onCancel={() => setRedraw(null)} />}
              <div className="mt-4 flex flex-wrap gap-2 border-t border-navy-100 pt-3">
                <button type="submit" className="btn btn-primary btn-sm" disabled={savingParticipant}>
                  {savingParticipant ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : null}
                  Добавить в турнир
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => {
                    setAdding(false);
                    setRedraw(null);
                  }}
                >
                  Отмена
                </button>
              </div>
            </form>
          )}

          {draft.stages.map((stage, index) => {
            const stagePlayed = stage.matches.filter(isScored).length;
            const next = scheme.stages[index + 1];
            return (
              <article key={`${stage.no}-${stage.kind}`} className="rounded-[22px] border border-navy-100 bg-white">
                <header className="flex flex-wrap items-center justify-between gap-3 border-b border-navy-100 bg-mist/70 px-4 py-3 sm:px-5">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="badge bg-navy-900 text-white">Этап {stage.no}</span>
                    <h2 className="text-lg leading-none">{stage.title}</h2>
                    <span className="text-xs uppercase tracking-[0.12em] text-graphite-500">
                      {stage.kind === "groups" ? "Группы" : "Сетка"} · {stage.entries.length}{" "}
                      участников
                    </span>
                  </div>
                  <span className="text-xs text-graphite-500">
                    Встреч: {stagePlayed} из {stageMatchTotals(stage).planned}
                  </span>
                </header>

                {stage.kind === "groups" ? (
                  <GroupStage
                    draft={draft}
                    stage={stage}
                    savingMatch={savingMatch}
                    locked={finalized}
                    onScore={saveScore}
                    onCall={saveCall}
                  />
                ) : (
                  <BracketStage
                    draft={draft}
                    stage={stage}
                    savingMatch={savingMatch}
                    locked={finalized}
                    onScore={saveScore}
                    onCall={saveCall}
                  />
                )}

                {next && stagePlayed === stage.matches.length && (
                  <p className="border-t border-navy-100 bg-navy-50/60 px-4 py-2.5 text-xs leading-relaxed text-graphite-600 sm:px-5">
                    Этап доигран. Следующий этап — «{next.title}» — собирается автоматически по
                    местам в группах и тоже сохраняется.
                  </p>
                )}
              </article>
            );
          })}

          {!finished && draft.stages.length < scheme.stages.length && (
            <p className="flex items-start gap-2 border-l-2 border-navy-300 bg-white px-4 py-3 text-sm leading-relaxed text-graphite-600">
              <Info size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              Заполните все встречи текущего этапа — следующий этап появится сам: пары соберутся по
              таблицам, без ручной жеребьёвки.
            </p>
          )}

          {finished && places.length > 0 && (
            <section className="border border-navy-900">
              <header className="flex flex-wrap items-center justify-between gap-3 bg-navy-900 px-4 py-4 text-white sm:px-5">
                <div className="flex items-center gap-3">
                  <Trophy size={20} aria-hidden="true" />
                  <h2 className="text-xl text-white">Итоговые места</h2>
                </div>
                <span className="text-sm text-navy-100">
                  {winnersLabel(
                    groupWinners,
                    places[0]?.full_name,
                    scheme?.splitByGender ? "сеток" : undefined,
                  )}
                  {finalized ? " · рейтинг пересчитан" : " · места сохранены в базе"}
                </span>
              </header>
              <div className="overflow-x-auto">
                <table className="table-excel text-sm">
                  <thead className="bg-mist text-[10px] uppercase tracking-[0.14em] text-graphite-500">
                    <tr>
                      <th scope="col" className="px-4 py-2.5 font-medium">Место</th>
                      <th scope="col" className="px-4 py-2.5 font-medium">Спортсмен</th>
                      <th scope="col" className="px-4 py-2.5 font-medium">В</th>
                      <th scope="col" className="px-4 py-2.5 font-medium">П</th>
                      {finalized && (
                        <>
                          <th scope="col" className="px-4 py-2.5 text-right font-medium">Было</th>
                          <th scope="col" className="px-4 py-2.5 text-right font-medium">Стало</th>
                          <th scope="col" className="px-4 py-2.5 text-right font-medium">+ / −</th>
                        </>
                      )}
                      <th scope="col" className="px-4 py-2.5 font-medium">Откуда место</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-navy-100">
                    {places.map((row) => (
                      <tr key={row.athlete_id} className={row.place === 1 ? "bg-accent-50" : undefined}>
                        <td className="px-4 py-2 font-display text-base text-navy-900">{row.place}</td>
                        <td className="px-4 py-2 font-medium text-navy-900">{row.full_name}</td>
                        <td className="px-4 py-2 text-graphite-600">{row.wins}</td>
                        <td className="px-4 py-2 text-graphite-600">{row.losses}</td>
                        {finalized && <RatingCells rating={ratings.get(row.athlete_id)} />}
                        <td className="px-4 py-2 text-graphite-500">{row.note}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="rounded-[22px] border border-navy-100 bg-white">
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-100 px-4 py-3 sm:px-5">
              <h2 className="text-lg">Все встречи</h2>
              <span className="text-xs uppercase tracking-[0.12em] text-graphite-500">
                {played} из {total} сыграно
              </span>
            </header>
            <div className="max-h-[420px] overflow-auto">
              <table className="table-excel text-[13px]">
                <thead className="sticky top-0 bg-mist text-[10px] uppercase tracking-[0.14em] text-graphite-500">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">Этап</th>
                    <th scope="col" className="px-3 py-2 font-medium">Группа</th>
                    <th scope="col" className="px-3 py-2 font-medium">Круг</th>
                    <th scope="col" className="px-3 py-2 font-medium">Встреча</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Счёт</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-navy-100">
                  {draft.stages.flatMap((stage) =>
                    stage.matches.map((match) => (
                      <tr key={match.id}>
                        <td className="px-3 py-1.5 text-graphite-500">{stage.no}</td>
                        <td className="px-3 py-1.5 text-graphite-500">
                          {match.group_no == null ? "—" : match.group_no}
                        </td>
                        <td className="px-3 py-1.5 text-graphite-500">{match.round}</td>
                        <td className="px-3 py-1.5">
                          {participantName(draft, match.player_a)} —{" "}
                          {participantName(draft, match.player_b)}
                        </td>
                        <td className="px-3 py-1.5 text-right font-medium text-navy-900">
                          {isScored(match) ? `${match.score_a}:${match.score_b}` : "—"}
                        </td>
                      </tr>
                    )),
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {openId && !loading && !record && !error && (
        <p className="rounded-[22px] border border-navy-100 bg-white px-4 py-6 text-sm text-graphite-500">
          Турнир не найден. Откройте его из списка сохранённых.
        </p>
      )}
    </div>
  );
}

function isScored(match: StageMatch): boolean {
  return match.score_a !== null && match.score_b !== null;
}

function redrawLine(row: ConstructorRedrawMatch): string {
  const group = row.group_no == null ? "" : `, группа ${row.group_no}`;
  return `${row.player_a} — ${row.player_b}: ${row.score_a}:${row.score_b} (этап ${row.stage_no}${group})`;
}

/**
 * Предупреждение перед пересборкой жеребьёвки: конкретные встречи, которые
 * сохранят счёт, и конкретные, которые пропадут. Без согласия турнир не меняется.
 */
function RedrawWarning({
  redraw,
  saving,
  onConfirm,
  onCancel,
}: {
  redraw: ConstructorRedraw;
  saving: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="mt-4 border-l-2 border-amber-500 bg-amber-50 px-3 py-3 text-xs leading-relaxed text-amber-900">
      <p className="text-sm font-medium">
        {redraw.athlete} вступит в турнир — жеребьёвка пересоберётся
      </p>
      <p className="mt-1">Группы соберутся заново, поэтому часть пар больше не встретится.</p>

      <p className="mt-3 font-medium">Счёт сохранится: {redraw.kept.length}</p>
      {redraw.kept.length === 0 ? (
        <p>Ни одной сыгранной встречи не останется.</p>
      ) : (
        <ul className="mt-1 list-disc space-y-0.5 pl-4">
          {redraw.kept.map((row, index) => (
            <li key={`kept-${index}`}>{redrawLine(row)}</li>
          ))}
        </ul>
      )}

      <p className="mt-3 font-medium">Результаты пропадут: {redraw.lost.length}</p>
      {redraw.lost.length === 0 ? (
        <p>Все сыгранные встречи сохранятся.</p>
      ) : (
        <ul className="mt-1 list-disc space-y-0.5 pl-4">
          {redraw.lost.map((row, index) => (
            <li key={`lost-${index}`}>
              {redrawLine(row)} —{" "}
              {row.reason === "repeat"
                ? "пара встречалась в турнире дважды, счёт не переносится"
                : "пара разошлась по разным группам и больше не встречается"}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={onConfirm}
          disabled={saving}
        >
          {saving ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : null}
          Пересобрать и добавить
        </button>
        <button type="button" className="btn btn-outline btn-sm" onClick={onCancel} disabled={saving}>
          Не пересобирать
        </button>
      </div>
    </div>
  );
}

/** Три колонки рейтинга в таблице мест: было, стало и изменение. */
function RatingCells({ rating }: { rating?: ConstructorRating }) {
  const after = rating?.rating_after ?? null;
  if (!rating || after === null) {
    return (
      <>
        <td className="px-4 py-2 text-right text-graphite-500">
          {rating ? formatRating(rating.rating_before) : "—"}
        </td>
        <td className="px-4 py-2 text-right text-graphite-500">—</td>
        <td className="px-4 py-2 text-right text-graphite-500">—</td>
      </>
    );
  }
  const delta = after - rating.rating_before;
  return (
    <>
      <td className="px-4 py-2 text-right text-graphite-600">{formatRating(rating.rating_before)}</td>
      <td className="px-4 py-2 text-right font-display text-navy-900">{formatRating(after)}</td>
      <td
        className={cn(
          "px-4 py-2 text-right font-medium",
          delta > 0 ? "text-emerald-700" : delta < 0 ? "text-accent-700" : "text-graphite-500",
        )}
      >
        {delta > 0 ? "+" : ""}
        {formatRating(delta)}
      </td>
    </>
  );
}

type ScoreHandler = (
  matchId: string,
  scoreA: number | null,
  scoreB: number | null,
) => Promise<void> | void;

function GroupStage({
  draft,
  stage,
  savingMatch,
  locked,
  onScore,
  onCall,
}: {
  draft: CompetitionDraft;
  stage: Stage;
  savingMatch: string;
  /** Итоги подведены: счёт и вызовы заморожены до отмены итогов. */
  locked: boolean;
  onScore: ScoreHandler;
  onCall: (matchId: string, called: boolean) => Promise<void> | void;
}) {
  const tables = stageTables(stage);

  // Вызов встреч идёт по кругам: сначала 1-й круг 1-й группы, затем 1-й круг
  // 2-й группы и так далее — все группы проходят круг, прежде чем начнётся
  // следующий. Нумерация встреч сквозная, как в протоколе.
  const callPlan = useMemo(() => {
    const rounds = [...new Set(stage.matches.map((match) => match.round))].sort((a, b) => a - b);
    let number = 0;
    return rounds.map((round) => ({
      round,
      groups: stage.groups
        .map((group) => ({
          group,
          matches: stage.matches
            .filter((match) => match.group_no === group.no && match.round === round)
            .sort((a, b) => a.slot - b.slot)
            .map((match) => ({ match, number: (number += 1) })),
        }))
        .filter((entry) => entry.matches.length > 0),
    }));
  }, [stage]);

  return (
    <div className="p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg">Круговые таблицы и встречи</h2>
        <p className="max-w-xl text-xs text-graphite-500">
          Встречи вызываются по кругам: сначала 1-й круг 1-й группы, затем 1-й круг 2-й группы и
          так далее — все группы проходят круг, прежде чем начнётся следующий.
        </p>
      </div>

      <div className="mt-4 grid gap-6 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] xl:items-start">
        {/* Слева — круговые таблицы всех групп: в них сразу видны очки и места. */}
        <div className="min-w-0 space-y-5">
          {tables.map((table) => (
            <div key={table.no} className="min-w-0">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h3 className="text-base">{table.title}</h3>
                <p className="text-xs text-graphite-500">
                  {table.rows.length} человек · встречи до {draft.best_of} партий (победа —{" "}
                  {setsToWin(draft.best_of)})
                </p>
              </div>
              <CrossTable
                standings={table.rows}
                matches={stage.matches.filter((match) => match.group_no === table.no)}
                showRating
                showSetsRatio
                className="mt-2 rounded-[22px] border border-navy-100 bg-white"
              />
              <p className="mt-1 text-[11px] text-graphite-500 xl:hidden">
                На телефоне таблицу можно прокручивать вбок.
              </p>
            </div>
          ))}
        </div>

        {/* Справа — встречи по кругам: счёт вводится в этом же порядке. */}
        <div className="min-w-0">
          <h3 className="text-base">Встречи по кругам</h3>
          <p className="mt-1 text-xs text-graphite-500">
            Счёт сохраняется сразу: таблицы слева обновятся после записи результата.
          </p>
          <div className="mt-3 space-y-3">
            {callPlan.map((round) => (
              <div key={round.round} className="rounded-2xl border border-navy-100">
                <div className="border-b border-navy-100 bg-mist px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-graphite-600">
                  {round.round}-й круг
                </div>
                {round.groups.map((entry) => (
                  <div key={entry.group.no}>
                    <div className="border-b border-navy-100 px-3 py-1 text-[11px] font-medium text-graphite-500">
                      {entry.group.title}
                    </div>
                    <div className="divide-y divide-navy-100">
                      {entry.matches.map(({ match, number }) => (
                        <div
                          key={match.id}
                          className="grid grid-cols-[24px_minmax(0,1fr)_auto_minmax(0,1fr)_auto] items-center gap-2 px-3 py-1.5 text-[13px]"
                        >
                          <span className="text-[11px] tabular-nums text-graphite-400">{number}</span>
                          <span
                            className={cn(
                              "truncate text-navy-900",
                              winner(match) === "a" && "font-semibold",
                            )}
                          >
                            {participantName(draft, match.player_a)}
                          </span>
                          <ScorePick
                            draft={draft}
                            match={match}
                            saving={savingMatch === match.id}
                            locked={locked}
                            onScore={onScore}
                          />
                          <span
                            className={cn(
                              "truncate text-right text-navy-900",
                              winner(match) === "b" && "font-semibold",
                            )}
                          >
                            {participantName(draft, match.player_b)}
                          </span>
                          {!isScored(match) && (
                            <CallButton
                              calledAt={match.called_at}
                              disabled={savingMatch === match.id || locked}
                              onCall={(called) => void onCall(match.id, called)}
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Вызов встречи на стол: та же отметка времени, что в старом редакторе. */
function CallButton({
  calledAt,
  disabled,
  onCall,
}: {
  calledAt: string | null;
  disabled: boolean;
  onCall: (called: boolean) => void;
}) {
  const time = calledAt
    ? new Date(calledAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })
    : "";
  return (
    <button
      type="button"
      className={cn(
        "flex h-8 shrink-0 items-center justify-center gap-1 text-[11px] font-semibold uppercase tracking-wide",
        calledAt
          ? "bg-amber-100 px-2 text-amber-900 hover:bg-amber-200"
          : "w-8 text-graphite-500 hover:bg-mist hover:text-navy-900",
      )}
      disabled={disabled}
      onClick={() => onCall(!calledAt)}
      title={
        calledAt
          ? `Встреча вызвана в ${time}. Нажмите, чтобы снять вызов.`
          : "Вызвать встречу на стол"
      }
      aria-label={calledAt ? `Снять вызов (встреча вызвана в ${time})` : "Вызвать встречу на стол"}
    >
      {calledAt ? (
        <>
          <X size={13} aria-hidden="true" /> {time}
        </>
      ) : (
        <Megaphone size={15} aria-hidden="true" />
      )}
    </button>
  );
}

function BracketStage({
  draft,
  stage,
  savingMatch,
  locked,
  onScore,
  onCall,
}: {
  draft: CompetitionDraft;
  stage: Stage;
  savingMatch: string;
  /** Итоги подведены: счёт и вызовы заморожены до отмены итогов. */
  locked: boolean;
  onScore: ScoreHandler;
  onCall: (matchId: string, called: boolean) => Promise<void> | void;
}) {
  return (
    <div className="space-y-5 p-3 sm:p-4">
      {stage.groups.map((group) => {
        const entries = stage.entries.filter((entry) => entry.group_no === group.no);
        const offset = stage.entries.filter((entry) => (entry.group_no ?? 1) < group.no).length;
        const rounds = bracketRounds(stage, group.no);
        return (
          <div key={group.no}>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 className="text-base leading-none">{group.title}</h3>
              <span className="text-[11px] uppercase tracking-[0.12em] text-graphite-500">
                {entries.length} участников · места {offset + 1}–{offset + entries.length}
              </span>
            </div>
            {rounds.length === 0 ? (
              <p className="mt-2 border border-dashed border-navy-200 bg-mist px-3 py-3 text-sm text-graphite-500">
                Пары появятся, когда определятся участники.
              </p>
            ) : (
              <div className="mt-2 overflow-x-auto pb-1">
                <BracketLadder
                  draft={draft}
                  rounds={rounds}
                  savingMatch={savingMatch}
                  locked={locked}
                  onScore={onScore}
                  onCall={onCall}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Шаг сетки по вертикали: одна строка мест. */
const LADDER_ROW = 26;
/** Шаг между кругами по горизонтали. */
const LADDER_COL = 288;
const LADDER_BOX_W = 264;
const LADDER_BOX_H = 40;
/** Полоса подписей кругов над сеткой. */
const LADDER_HEADER = 26;

type LadderNode = {
  key: string;
  round: number;
  place_from: number;
  place_to: number;
  /** Сколько встреч в круге: остальные клетки рисуются пустыми. */
  planned: number;
  order: number;
  label: string;
  matches: StageMatch[];
  column: number;
  /** Вертикальные координаты клеток в строках мест. */
  centers: number[];
  winnerKey: string | null;
  loserKey: string | null;
};

type LadderLink = {
  id: string;
  fromKey: string;
  fromSlot: number;
  toKey: string;
  toSlot: number;
};

/**
 * Раскладка сетки как в книге: круги идут слева направо, клетка встречи
 * стоит по центру двух своих кормильцев, а блоки за нижние места уходят
 * вниз отдельными полосами. Возвращает клетки с координатами и связи.
 */
/**
 * Раскладка сетки как в книге: круги идут слева направо, клетка встречи
 * стоит по центру двух своих кормильцев, а блоки за нижние места уходят
 * вниз полосами — от лучших мест к худшим.
 */
function ladderLayout(rounds: BracketRoundView[]): { nodes: LadderNode[]; links: LadderLink[] } {
  const nodes: LadderNode[] = rounds.map((round) => {
    const slots = round.matches.reduce((max, match) => Math.max(max, match.slot), round.planned);
    return {
      key: `${round.place_from}:${round.round}`,
      round: round.round,
      place_from: round.place_from,
      place_to: round.place_to,
      planned: Math.max(1, slots),
      order: round.order,
      label: round.label,
      matches: round.matches,
      column: 0,
      centers: [],
      winnerKey: null,
      loserKey: null,
    };
  });
  const byKey = new Map(nodes.map((node) => [node.key, node]));
  const losers = new Set<string>();
  for (const node of nodes) {
    const winners = byKey.get(`${node.place_from}:${node.round + 1}`);
    if (!winners) continue;
    node.winnerKey = winners.key;
    // Проигравшие круга играют за места сразу после победителей: блок
    // начинается с места ниже последнего места круга победителей.
    const block = byKey.get(`${winners.place_to + 1}:1`);
    if (block) {
      node.loserKey = block.key;
      losers.add(block.key);
    }
  }
  const root = nodes.find((node) => !losers.has(node.key));
  if (!root) return { nodes, links: [] };

  // Колонка — это круг игры: победители и проигравшие уходят на одну вправо.
  const queue: LadderNode[] = [root];
  const seen = new Set([root.key]);
  while (queue.length > 0) {
    const node = queue.shift() as LadderNode;
    for (const childKey of [node.winnerKey, node.loserKey]) {
      if (!childKey) continue;
      const child = byKey.get(childKey);
      if (!child || seen.has(childKey)) continue;
      seen.add(childKey);
      child.column = node.column + 1;
      queue.push(child);
    }
  }

  // Клетки стоят равномерно в своей полосе мест: у первого круга это пары
  // подряд, у следующих — середина между двумя кормильцами.
  const band = (from: number, to: number, count: number) =>
    Array.from({ length: count }, (_, index) => from - 1 + ((index + 0.5) * (to - from + 1)) / count);

  const midpoints = (centers: number[], count: number) =>
    Array.from({ length: count }, (_, index) => {
      const first = centers[index * 2];
      const second = centers[index * 2 + 1];
      if (first === undefined) return centers[centers.length - 1] ?? 0;
      if (second === undefined) return first;
      return (first + second) / 2;
    });

  /** Цепочка победителей растягивается по тем же строкам, что и первый круг блока. */
  const placeChain = (start: LadderNode) => {
    const stack: LadderNode[] = [start];
    while (stack.length > 0) {
      const node = stack.pop() as LadderNode;
      if (!node.winnerKey) continue;
      const winners = byKey.get(node.winnerKey);
      if (!winners || winners.centers.length > 0) continue;
      winners.centers = midpoints(node.centers, winners.planned);
      stack.push(winners);
    }
  };

  root.column = 0;
  root.centers = band(root.place_from, root.place_to, root.planned);
  placeChain(root);
  let cursor = Math.max(...root.centers) + 2;

  // Блоки нижних мест ставим по порядку мест: 3–4, 5–8, 9–16 и так далее.
  // Так таблица читается сверху вниз, как в книге.
  const blocks = nodes
    .filter((node) => losers.has(node.key))
    .sort((a, b) => a.place_from - b.place_from || a.round - b.round);
  for (const block of blocks) {
    if (block.centers.length > 0) continue;
    const shift = cursor - (block.place_from - 1);
    block.centers = band(block.place_from, block.place_to, block.planned).map((value) => value + shift);
    cursor = Math.max(cursor, ...block.centers.map((value) => value + 2));
    placeChain(block);
  }

  // Победитель пары идёт в следующую встречу своего круга, проигравший —
  // в первую встречу блока нижних мест.
  const links: LadderLink[] = [];
  for (const node of nodes) {
    for (const childKey of [node.winnerKey, node.loserKey]) {
      if (!childKey) continue;
      const child = byKey.get(childKey);
      if (!child) continue;
      node.centers.forEach((_, index) => {
        const toSlot = Math.floor(index / 2);
        if (child.centers[toSlot] === undefined) return;
        links.push({
          id: `${node.key}:${index + 1}-${childKey}:${toSlot + 1}`,
          fromKey: node.key,
          fromSlot: index,
          toKey: childKey,
          toSlot,
        });
      });
    }
  }
  return { nodes, links };
}

/**
 * Сетка олимпийской системы клетками с линиями: как в книге школы и на
 * сайтах соревнований. Счёт и вызов встречи правятся прямо в клетке.
 */
function BracketLadder({
  draft,
  rounds,
  savingMatch,
  locked,
  onScore,
  onCall,
}: {
  draft: CompetitionDraft;
  rounds: BracketRoundView[];
  savingMatch: string;
  locked: boolean;
  onScore: ScoreHandler;
  onCall: (matchId: string, called: boolean) => Promise<void> | void;
}) {
  const layout = useMemo(() => ladderLayout(rounds), [rounds]);
  const byKey = useMemo(() => new Map(layout.nodes.map((node) => [node.key, node])), [layout.nodes]);
  const columns = useMemo(() => {
    const map = new Map<number, LadderNode>();
    for (const node of layout.nodes) {
      const current = map.get(node.column);
      if (!current || node.place_from < current.place_from) map.set(node.column, node);
    }
    return [...map.entries()];
  }, [layout.nodes]);
  const right = Math.max(0, ...layout.nodes.map((node) => node.column));
  const bottom = Math.max(0, ...layout.nodes.flatMap((node) => node.centers));
  const width = right * LADDER_COL + LADDER_BOX_W + 92;
  const height = LADDER_HEADER + bottom * LADDER_ROW + LADDER_BOX_H / 2 + 8;

  return (
    <div className="relative" style={{ width, height }}>
      <svg className="pointer-events-none absolute inset-0" width={width} height={height} aria-hidden="true">
        {layout.links.map((link) => {
          const from = byKey.get(link.fromKey);
          const to = byKey.get(link.toKey);
          if (!from || !to) return null;
          const x1 = from.column * LADDER_COL + LADDER_BOX_W;
          const y1 = LADDER_HEADER + (from.centers[link.fromSlot] ?? 0) * LADDER_ROW;
          const x2 = to.column * LADDER_COL;
          const y2 = LADDER_HEADER + (to.centers[link.toSlot] ?? 0) * LADDER_ROW;
          const mid = x1 + (x2 - x1) / 2;
          return (
            <path
              key={link.id}
              d={`M ${x1} ${y1} H ${mid} V ${y2} H ${x2}`}
              fill="none"
              stroke="#c9d2e0"
              strokeWidth="1"
            />
          );
        })}
      </svg>
      {columns.map(([column, node]) => (
        <span
          key={`head-${column}`}
          className="absolute top-0 whitespace-nowrap text-[11px] font-semibold uppercase tracking-[0.12em] text-graphite-600"
          style={{ left: column * LADDER_COL }}
        >
          {node.label}
        </span>
      ))}
      {layout.nodes.flatMap((node) =>
        node.centers.map((center, index) => {
          const match = node.matches.find((item) => item.slot === index + 1) ?? null;
          const number = match?.number ?? node.order + index;
          const place = node.winnerKey
            ? null
            : node.place_from === node.place_to
              ? `${node.place_from} место`
              : `${node.place_from}–${node.place_to} места`;
          return (
            <div
              key={`${node.key}:${index}`}
              className="absolute"
              style={{
                left: node.column * LADDER_COL,
                top: LADDER_HEADER + center * LADDER_ROW - LADDER_BOX_H / 2,
                width: LADDER_BOX_W,
                height: LADDER_BOX_H,
              }}
              title={`${node.label} · встреча ${number}`}
            >
              <div
                className={cn(
                  "flex h-full items-stretch",
                  match ? "border border-navy-200 bg-white" : "border border-dashed border-navy-200 bg-mist/40",
                )}
              >
                <div className="flex min-w-0 flex-1 flex-col justify-center px-1.5">
                  <span
                    className={cn(
                      "truncate text-[11px] leading-[17px] text-navy-900",
                      match && winner(match) === "a" && "font-semibold",
                    )}
                  >
                    {match ? participantName(draft, match.player_a) : "—"}
                  </span>
                  <span
                    className={cn(
                      "truncate text-[11px] leading-[17px] text-navy-900",
                      match && winner(match) === "b" && "font-semibold",
                    )}
                  >
                    {match ? participantName(draft, match.player_b) : "—"}
                  </span>
                </div>
                {match ? (
                  <>
                    <LadderScore
                      draft={draft}
                      match={match}
                      saving={savingMatch === match.id}
                      locked={locked}
                      onScore={onScore}
                    />
                    <CallMark
                      calledAt={match.called_at}
                      disabled={savingMatch === match.id || locked}
                      onCall={(called) => void onCall(match.id, called)}
                    />
                  </>
                ) : (
                  <span className="flex w-14 shrink-0 items-center justify-center text-[11px] text-graphite-400">
                    —
                  </span>
                )}
              </div>
              <span className="absolute -top-2 -left-1 bg-white px-1 text-[9px] font-medium tabular-nums text-graphite-500">
                {number}
              </span>
              {place && (
                <span className="absolute left-full top-1/2 ml-2 -translate-y-1/2 whitespace-nowrap text-[10px] uppercase tracking-[0.08em] text-graphite-500">
                  {place}
                </span>
              )}
            </div>
          );
        }),
      )}
    </div>
  );
}

/**
 * Счёт прямо в клетке сетки: две колонки партий, по одной на участника.
 * Как только выбраны обе цифры, счёт сохраняется сам — кнопка не нужна.
 */
function LadderScore({
  draft,
  match,
  saving,
  locked,
  onScore,
}: {
  draft: CompetitionDraft;
  match: StageMatch;
  saving: boolean;
  locked: boolean;
  onScore: ScoreHandler;
}) {
  const win = setsToWin(draft.best_of);
  const [a, setA] = useState(match.score_a === null ? "" : String(match.score_a));
  const [b, setB] = useState(match.score_b === null ? "" : String(match.score_b));

  useEffect(() => {
    setA(match.score_a === null ? "" : String(match.score_a));
    setB(match.score_b === null ? "" : String(match.score_b));
  }, [match.id, match.score_a, match.score_b]);

  const values = Array.from({ length: win + 1 }, (_, index) => index);
  const error = a !== "" && b !== "" ? scoreError(draft, Number(a), Number(b)) : null;
  const disabled = saving || locked;

  const pick = (nextA: string, nextB: string) => {
    setA(nextA);
    setB(nextB);
    if (disabled) return;
    // Обе цифры стёрли — счёт снимаем, встречу можно переиграть заново.
    if (nextA === "" && nextB === "") {
      if (match.score_a !== null || match.score_b !== null) void onScore(match.id, null, null);
      return;
    }
    if (nextA === "" || nextB === "") return;
    const scoreA = Number(nextA);
    const scoreB = Number(nextB);
    if (scoreError(draft, scoreA, scoreB)) return;
    if (scoreA === match.score_a && scoreB === match.score_b) return;
    void onScore(match.id, scoreA, scoreB);
  };

  const select = "h-[17px] w-9 border bg-white px-0 text-center text-[10px] tabular-nums text-navy-900 disabled:opacity-60";

  return (
    <div className="flex shrink-0 flex-col justify-center gap-0.5" title={error ?? "Счёт по партиям"}>
      <select
        aria-label="Партии первого участника"
        className={cn(select, error ? "border-accent-500" : "border-navy-200")}
        value={a}
        disabled={disabled}
        onChange={(event) => pick(event.target.value, b)}
      >
        <option value="">—</option>
        {values.map((value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </select>
      <select
        aria-label="Партии второго участника"
        className={cn(select, error ? "border-accent-500" : "border-navy-200")}
        value={b}
        disabled={disabled}
        onChange={(event) => pick(a, event.target.value)}
      >
        <option value="">—</option>
        {values.map((value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Вызов встречи в клетке сетки: в узкой полосе помещается только время. */
function CallMark({
  calledAt,
  disabled,
  onCall,
}: {
  calledAt: string | null;
  disabled: boolean;
  onCall: (called: boolean) => void;
}) {
  const time = calledAt
    ? new Date(calledAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })
    : "";
  return (
    <button
      type="button"
      className={cn(
        "flex w-7 shrink-0 items-center justify-center border-l",
        calledAt
          ? "border-amber-200 bg-amber-100 text-amber-900 hover:bg-amber-200"
          : "border-navy-100 text-graphite-500 hover:bg-mist hover:text-navy-900",
      )}
      disabled={disabled}
      onClick={() => onCall(!calledAt)}
      title={
        calledAt
          ? `Встреча вызвана в ${time}. Нажмите, чтобы снять вызов.`
          : "Вызвать встречу на стол"
      }
      aria-label={calledAt ? `Снять вызов (встреча вызвана в ${time})` : "Вызвать встречу на стол"}
    >
      {calledAt ? (
        <span className="text-[9px] font-semibold tabular-nums">{time}</span>
      ) : (
        <Megaphone size={12} aria-hidden="true" />
      )}
    </button>
  );
}

function winner(match: StageMatch): "a" | "b" | null {
  if (match.score_a === null || match.score_b === null) return null;
  return match.score_a > match.score_b ? "a" : "b";
}

function ScorePick({
  draft,
  match,
  saving,
  locked,
  onScore,
  compact = false,
}: {
  draft: CompetitionDraft;
  match: StageMatch;
  saving: boolean;
  locked: boolean;
  onScore: ScoreHandler;
  /** Внутри клетки Excel-таблицы поля и кнопки ниже на строку. */
  compact?: boolean;
}) {
  const select = compact ? "h-7 w-9 text-[11px]" : "h-8 w-11 text-xs";
  const icon = compact ? "h-7 w-7" : "h-8 w-8";
  const win = setsToWin(draft.best_of);
  const [a, setA] = useState(match.score_a === null ? "" : String(match.score_a));
  const [b, setB] = useState(match.score_b === null ? "" : String(match.score_b));

  useEffect(() => {
    setA(match.score_a === null ? "" : String(match.score_a));
    setB(match.score_b === null ? "" : String(match.score_b));
  }, [match.id, match.score_a, match.score_b]);

  const values = Array.from({ length: win + 1 }, (_, index) => index);
  const parsedA = a === "" ? null : Number(a);
  const parsedB = b === "" ? null : Number(b);
  const error = parsedA !== null && parsedB !== null ? scoreError(draft, parsedA, parsedB) : null;
  const canApply = parsedA !== null && parsedB !== null && error === null && !saving && !locked;

  return (
    <div className={cn("flex items-center", compact ? "gap-0.5" : "gap-1")} title={error ?? "Счёт по партиям"}>
      <select
        aria-label="Партии первого участника"
        className={cn(
          "border border-navy-200 bg-white text-center text-navy-900 disabled:opacity-60",
          select,
        )}
        value={a}
        disabled={saving || locked}
        onChange={(event) => setA(event.target.value)}
      >
        <option value="">—</option>
        {values.map((value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </select>
      <span className="text-graphite-400">:</span>
      <select
        aria-label="Партии второго участника"
        className={cn(
          "border border-navy-200 bg-white text-center text-navy-900 disabled:opacity-60",
          select,
        )}
        value={b}
        disabled={saving || locked}
        onChange={(event) => setB(event.target.value)}
      >
        <option value="">—</option>
        {values.map((value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </select>
      <button
        type="button"
        aria-label="Сохранить счёт"
        className={cn(
          "inline-flex items-center justify-center border border-navy-200 text-navy-700 transition-colors hover:border-navy-900 hover:bg-navy-900 hover:text-white disabled:cursor-not-allowed disabled:opacity-40",
          icon,
        )}
        disabled={!canApply}
        onClick={() => {
          if (parsedA !== null && parsedB !== null) void onScore(match.id, parsedA, parsedB);
        }}
      >
        {saving ? (
          <Loader2 size={14} className="animate-spin" aria-hidden="true" />
        ) : (
          <Check size={14} aria-hidden="true" />
        )}
      </button>
      {(match.score_a !== null || match.score_b !== null) && (
        <button
          type="button"
          aria-label="Сбросить счёт"
          className={cn(
            "inline-flex items-center justify-center text-graphite-400 transition-colors hover:text-accent-600 disabled:opacity-40",
            compact ? "h-7 w-6" : "h-8 w-7",
          )}
          disabled={saving || locked}
          onClick={() => void onScore(match.id, null, null)}
        >
          <X size={13} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
