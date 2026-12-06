// Движок конструктора соревнований: этапы, группы, встречи по партиям,
// таблицы и итоговые места.
//
// Модуль чистый: его использует и браузерная страница-черновик, и воркер,
// когда турнир сохраняется в базу. Поэтому здесь нет ни обращений к базе,
// ни работы с датами — только расчёт.
//
// Счёт встречи — выигранные партии (3:1, 4:2 …), как в протоколах RTTF.
// Подсчёт мест в группах берётся из worker/lib/tournament.ts: правило 4.2.2
// (очки, личные встречи, отношение партий) уже реализовано там.

import {
  bracketRoundLabel,
  getGroupRoundSchedule,
  planBracket,
  planGroupSizes,
  setsToWin,
  standings,
  type MatchInput,
  type ParticipantInput,
  type StandingRow,
} from "./tournament";
import { GROUP_SIZE_OPTIONS, schemeById, type SchemeId, type SchemeStage } from "./schemes";

/** Участник, которого отдаёт страница соревнования или база. */
export interface DraftParticipant {
  athlete_id: string;
  full_name: string;
  rating: number;
  /** Пол нужен схемам, которые делят участников на отдельные сетки. */
  gender?: string | null;
}

/** Участник этапа: посев внутри группы или финала. */
export interface StageEntry {
  athlete_id: string;
  full_name: string;
  rating: number;
  seed: number;
  /** Для групп — номер группы, для сетки — номер финала (1 или 2). */
  group_no: number | null;
  /** Откуда пришёл: номер предыдущего этапа и место в своей группе. */
  source_stage: number | null;
  source_place: number | null;
  source_group: number | null;
}

export interface StageGroup {
  no: number;
  title: string;
}

export interface StageMatch {
  id: string;
  stage_no: number;
  /** Группа или финал, к которому относится встреча. */
  group_no: number | null;
  round: number;
  slot: number;
  /** Блок сетки: с какого по какое место разыгрывает встреча. */
  place_from: number | null;
  place_to: number | null;
  player_a: string;
  player_b: string;
  score_a: number | null;
  score_b: number | null;
  /** Номер встречи в порядке игры: 1, 2, 3 … Есть только у схемы сетки. */
  number?: number | null;
  /** Когда встречу вызвали на стол; null — вызова нет. */
  called_at: string | null;
}

export interface Stage {
  no: number;
  kind: "groups" | "bracket";
  title: string;
  recipe: SchemeStage;
  groups: StageGroup[];
  entries: StageEntry[];
  matches: StageMatch[];
}

export interface CompetitionDraft {
  scheme_id: SchemeId;
  /** До скольких партий идёт встреча: 3, 5 или 7. */
  best_of: number;
  stages: Stage[];
}

export interface CompetitionPlace {
  athlete_id: string;
  full_name: string;
  place: number;
  wins: number;
  losses: number;
  /** Откуда место: «Группа A», «Финал А», «Сетка». */
  note: string;
}

type GroupPlace = { full_name: string; place: number; note: string | null };

/**
 * Победители схемы «Группы 5–6»: финала в ней нет, поэтому у каждой группы
 * свой победитель. Места в группах нумеруются сквозным счётом (1–6 в группе A,
 * 7–12 в группе B), так что победитель группы — не place = 1, а первое место
 * внутри своей группы из поля note.
 */
export function groupWinnersFromPlaces(places: GroupPlace[]): string[] {
  const best = new Map<string, GroupPlace>();
  for (const place of places) {
    const group = place.note ?? "";
    const current = best.get(group);
    if (!current || place.place < current.place) best.set(group, place);
  }
  return [...best.values()]
    .sort((a, b) => a.place - b.place)
    .map((place) => place.full_name);
}

export interface BracketRoundView {
  key: string;
  round: number;
  place_from: number;
  place_to: number;
  label: string;
  matches: StageMatch[];
  /** Сколько встреч должно быть в круге: остальные рисуются пустыми. */
  planned: number;
  /** Номер первой встречи круга: по нему круги идут в порядке игры. */
  order: number;
}

function orderByRating(participants: DraftParticipant[]): DraftParticipant[] {
  return [...participants].sort(
    (a, b) => b.rating - a.rating || a.full_name.localeCompare(b.full_name, "ru"),
  );
}

function groupNumbers(entries: StageEntry[]): number[] {
  return [...new Set(entries.map((entry) => entry.group_no).filter((no): no is number => no != null))].sort(
    (a, b) => a - b,
  );
}

function groupLetter(no: number): string {
  return no >= 1 && no <= 26 ? String.fromCharCode(64 + no) : String(no);
}

export function stageGroupTitle(stage: Stage, no: number): string {
  const group = stage.groups.find((item) => item.no === no);
  if (group) return group.title;
  if (stage.kind === "groups") {
    return stage.recipe.finalGroups ? `Финал ${groupLetter(no)}` : `Группа ${groupLetter(no)}`;
  }
  return `Финал ${no}`;
}

function toParticipant(entry: StageEntry, groupNo: number | null = entry.group_no, seed = entry.seed): ParticipantInput {
  return {
    athlete_id: entry.athlete_id,
    full_name: entry.full_name,
    birth_year: null,
    league: null,
    group_no: groupNo,
    seed,
    rating_before: entry.rating,
  };
}

function toMatchInput(match: StageMatch, kind: "groups" | "bracket"): MatchInput {
  return {
    id: match.id,
    stage: kind === "bracket" ? "playoff" : "group",
    group_no: match.group_no,
    round: match.round,
    slot: match.slot,
    place_from: match.place_from,
    place_to: match.place_to,
    player_a: match.player_a,
    player_b: match.player_b,
    score_a: match.score_a,
    score_b: match.score_b,
  };
}

/**
 * Жеребьёвка групп: участники идут подряд по силе (первая группа — сильнейшие),
 * размеры групп берёт planGroupSizes — ровно, обычно по 5–6 человек, а у восьми
 * и девяти участников — две группы поменьше (4+4 и 5+4).
 * Для круговой схемы groupSize = 0: все играют в одной группе.
 */
function drawGroupEntries(participants: DraftParticipant[], recipe: SchemeStage): StageEntry[] {
  const ordered = orderByRating(participants);
  const sizes = recipe.groupSize > 0 ? planGroupSizes(ordered.length, recipe.groupSize) : [ordered.length];
  const entries: StageEntry[] = [];
  let index = 0;
  sizes.forEach((size, groupIndex) => {
    for (let position = 0; position < size && index < ordered.length; position += 1) {
      const participant = ordered[index];
      entries.push({
        athlete_id: participant.athlete_id,
        full_name: participant.full_name,
        rating: participant.rating,
        seed: position + 1,
        group_no: groupIndex + 1,
        source_stage: null,
        source_place: null,
        source_group: null,
      });
      index += 1;
    }
  });
  return entries;
}

/**
 * Сетки по полу: юноши — первая, девушки — вторая. Внутри каждой сетки
 * участники идут от сильнейшего, посев начинается с единицы.
 */
function splitBracketEntries(participants: DraftParticipant[]): StageEntry[] {
  const divisions: { groupNo: number; gender: string }[] = [
    { groupNo: 1, gender: "m" },
    { groupNo: 2, gender: "f" },
  ];
  const entries: StageEntry[] = [];
  for (const division of divisions) {
    const list = participants.filter((participant) => (participant.gender ?? "") === division.gender);
    orderByRating(list).forEach((participant, index) => {
      entries.push({
        athlete_id: participant.athlete_id,
        full_name: participant.full_name,
        rating: participant.rating,
        seed: index + 1,
        group_no: division.groupNo,
        source_stage: null,
        source_place: null,
        source_group: null,
      });
    });
  }
  return entries;
}

function bracketEntries(participants: DraftParticipant[], recipe: SchemeStage): StageEntry[] {
  if (recipe.splitByGender) return splitBracketEntries(participants);
  return orderByRating(participants).map((participant, index) => ({
    athlete_id: participant.athlete_id,
    full_name: participant.full_name,
    rating: participant.rating,
    seed: index + 1,
    group_no: 1,
    source_stage: null,
    source_place: null,
    source_group: null,
  }));
}

/** Встречи группового этапа: по официальному порядку туров, при двух кругах — с переменой сторон. */
function buildGroupMatches(stageNo: number, entries: StageEntry[], rounds: 1 | 2): StageMatch[] {
  const matches: StageMatch[] = [];
  for (const groupNo of groupNumbers(entries)) {
    const ordered = entries.filter((entry) => entry.group_no === groupNo).sort((a, b) => a.seed - b.seed);
    if (ordered.length < 2) continue;
    const schedule = getGroupRoundSchedule(ordered.length);
    for (let circle = 0; circle < rounds; circle += 1) {
      schedule.forEach((pairs, roundIndex) => {
        const round = circle * schedule.length + roundIndex + 1;
        let slot = 0;
        for (const [left, right] of pairs) {
          if (left > ordered.length || right > ordered.length) continue;
          slot += 1;
          const first = ordered[left - 1];
          const second = ordered[right - 1];
          const swap = circle % 2 === 1;
          matches.push({
            id: `s${stageNo}-g${groupNo}-r${round}-m${slot}`,
            stage_no: stageNo,
            group_no: groupNo,
            round,
            slot,
            place_from: null,
            place_to: null,
            player_a: swap ? second.athlete_id : first.athlete_id,
            player_b: swap ? first.athlete_id : second.athlete_id,
            score_a: null,
            score_b: null,
            called_at: null,
          });
        }
      });
    }
  }
  return matches;
}

/**
 * Смещение мест каждого финала: финал А разыгрывает 1–N, финал Б — следующие
 * места. У сеток по полу смещения нет: каждая сетка считается с первого места.
 */
function bracketOffsets(entries: StageEntry[], perGroup: boolean): Map<number, number> {
  const offsets = new Map<number, number>();
  let offset = 0;
  for (const no of groupNumbers(entries)) {
    offsets.set(no, perGroup ? 0 : offset);
    offset += entries.filter((entry) => entry.group_no === no).length;
  }
  return offsets;
}

/**
 * Сетка финала: пары и встречи за места считает planBracket из
 * worker/lib/tournament.ts. Места в плане относительные (1–N внутри финала),
 * поэтому для финала Б они сдвигаются на число участников финала А.
 */
function buildBracketMatches(
  stageNo: number,
  entries: StageEntry[],
  existing: StageMatch[],
  perGroup: boolean,
): StageMatch[] {
  const result: StageMatch[] = [];
  const byId = new Map(existing.map((match) => [match.id, match]));
  for (const [bracketNo, offset] of bracketOffsets(entries, perGroup).entries()) {
    const list = entries
      .filter((entry) => entry.group_no === bracketNo)
      .sort((a, b) => a.seed - b.seed);
    if (list.length < 2) continue;
    const planParticipants = list.map((entry, index) => toParticipant(entry, bracketNo, index + 1));
    const planMatches = existing
      .filter((match) => match.group_no === bracketNo)
      .map((match) => ({
        ...toMatchInput(match, "bracket"),
        place_from: (match.place_from ?? 1) - offset,
        place_to: (match.place_to ?? 1) - offset,
      }));
    const plan = planBracket(planParticipants, planMatches);
    for (const match of plan.matches) {
      const placeFrom = match.place_from + offset;
      const placeTo = match.place_to + offset;
      const id =
        match.id ?? `s${stageNo}-b${bracketNo}-p${placeFrom}-r${match.round}-m${match.slot}`;
      const stored = byId.get(id);
      result.push({
        id,
        stage_no: stageNo,
        group_no: bracketNo,
        round: match.round,
        slot: match.slot,
        place_from: placeFrom,
        place_to: placeTo,
        player_a: match.player_a,
        player_b: match.player_b,
        score_a: stored?.score_a ?? null,
        score_b: stored?.score_b ?? null,
        // Вызов на стол не зависит от состава пар: он остаётся за встречей.
        called_at: stored?.called_at ?? null,
      });
    }
  }
  return result;
}

function makeStage(no: number, recipe: SchemeStage, entries: StageEntry[]): Stage {
  if (recipe.kind === "groups") {
    const numbers = groupNumbers(entries);
    // Стыковые группы подписаны местами, которые разыгрывают.
    const ranges = crossPlaceRanges(
      numbers.map((groupNo) => entries.filter((entry) => entry.group_no === groupNo).length),
    );
    const groups = numbers.map((groupNo, index) => ({
      no: groupNo,
      title: recipe.cross
        ? crossGroupTitle(ranges[index][0], ranges[index][1])
        : recipe.finalGroups
          ? `Финал ${groupLetter(groupNo)}`
          : `Группа ${groupLetter(groupNo)}`,
    }));
    return {
      no,
      kind: "groups",
      title: recipe.title,
      recipe,
      groups,
      entries,
      matches: buildGroupMatches(no, entries, recipe.rounds),
    };
  }
  const finals = groupNumbers(entries);
  const divisionTitles: Record<number, string> = { 1: "Юноши", 2: "Девушки", 3: "Пол не указан" };
  const groups = finals.map((groupNo, index) => ({
    no: groupNo,
    title: recipe.splitByGender
      ? divisionTitles[groupNo] ?? `Сетка ${groupNo}`
      : recipe.finals > 1
        ? index === 0
          ? "Финал А"
          : "Финал Б"
        : "Сетка",
  }));
  return {
    no,
    kind: "bracket",
    title: recipe.title,
    recipe,
    groups,
    entries,
    matches: buildBracketMatches(no, entries, [], Boolean(recipe.splitByGender)),
  };
}

/**
 * Размер группы из настроек турнира. Меняется только у схем с групповым этапом:
 * у круговой группы нет, у сетки группового этапа нет вовсе.
 */
function withGroupSize(recipe: SchemeStage, groupSize: number): SchemeStage {
  if (recipe.kind !== "groups" || recipe.groupSize === 0) return recipe;
  if (!GROUP_SIZE_OPTIONS.includes(groupSize)) return recipe;
  return { ...recipe, groupSize };
}

/** Настройки жеребьёвки схемы «Группы + финальные группы». */
export interface DrawSettings {
  /** Сколько человек выходит из каждой группы. */
  advance?: number;
  /** Сколько будет финальных групп. */
  finals?: number;
}

/**
 * Сколько выходит из группы и сколько финальных групп выбрано у турнира.
 * Обе настройки живут в строке первого этапа, поэтому читаются из его рецепта.
 */
export function draftDrawSettings(draft: CompetitionDraft): { advance: number; finals: number } {
  const first = draft.stages.find((stage) => stage.kind === "groups" && stage.recipe.advance > 0);
  return { advance: first?.recipe.advance ?? 0, finals: first?.recipe.finals ?? 0 };
}

/** Подставляет выбранные «сколько выходит» и «сколько финальных групп». */
function withDrawSettings(recipe: SchemeStage, settings: DrawSettings): SchemeStage {
  if (recipe.kind !== "groups") return recipe;
  const next = { ...recipe };
  if (next.advance > 0 && settings.advance) next.advance = Math.max(1, Math.floor(settings.advance));
  if (next.finals > 0 && settings.finals) next.finals = Math.max(1, Math.floor(settings.finals));
  return next;
}

/**
 * Финальные группы берут своё число у первого этапа: настройка выбрана при
 * заведении турнира, а второго этапа до конца группового ещё нет.
 */
function inheritDrawSettings(previous: Stage, next: SchemeStage): SchemeStage {
  if (!next.finalGroups || previous.kind !== "groups") return next;
  return { ...next, finals: Math.max(1, previous.recipe.finals) };
}

/** Создаёт черновик соревнования: первый этап по схеме, жеребьёвка, встречи. */
export function createDraft(
  schemeId: SchemeId,
  participants: DraftParticipant[],
  bestOf = 5,
  groupSize = 0,
  settings: DrawSettings = {},
): CompetitionDraft {
  const scheme = schemeById(schemeId);
  if (!scheme) throw new Error(`Неизвестная схема: ${schemeId}`);
  const first = withGroupSize(withDrawSettings(scheme.stages[0], settings), groupSize);
  const entries =
    first.kind === "groups" ? drawGroupEntries(participants, first) : bracketEntries(participants, first);
  return syncDraft({
    scheme_id: schemeId,
    best_of: [3, 5, 7].includes(bestOf) ? bestOf : 5,
    stages: [makeStage(1, first, entries)],
  });
}

/** Таблица одной группы этапа. */
export function stageTable(stage: Stage, groupNo: number): StandingRow[] {
  const entries = stage.entries.filter((entry) => entry.group_no === groupNo);
  const matches = stage.matches
    .filter((match) => match.group_no === groupNo)
    .map((match) => toMatchInput(match, stage.kind));
  return standings(entries.map((entry) => toParticipant(entry)), matches);
}

/** Все таблицы этапа: номер группы → строки. */
export function stageTables(stage: Stage): { no: number; title: string; rows: StandingRow[] }[] {
  return groupNumbers(stage.entries).map((groupNo) => ({
    no: groupNo,
    title: stageGroupTitle(stage, groupNo),
    rows: stageTable(stage, groupNo),
  }));
}

/**
 * Встречи этапа: сыгранные и все по схеме. В сетке встречи заводятся только
 * тогда, когда известны оба соперника, поэтому полное число берём из плана
 * кругов — иначе счётчик показывает половину турнира.
 */
export function stageMatchTotals(stage: Stage): { played: number; planned: number } {
  const played = stage.matches.filter(scored).length;
  if (stage.kind !== "bracket") return { played, planned: stage.matches.length };
  let planned = 0;
  for (const groupNo of groupNumbers(stage.entries)) {
    for (const round of bracketRounds(stage, groupNo)) {
      planned += Math.max(round.planned, round.matches.length);
    }
  }
  return { played, planned: Math.max(planned, stage.matches.length) };
}

/**
 * Места внутри сетки: финал А — 1–N, финал Б — N+1–M. У сеток по полу
 * смещения нет: каждая сетка считается от первого места.
 */
function bracketPlaces(stage: Stage): Map<string, number> {
  const result = new Map<string, number>();
  const perGroup = Boolean(stage.recipe.splitByGender);
  let offset = 0;
  for (const bracketNo of groupNumbers(stage.entries)) {
    const list = stage.entries
      .filter((entry) => entry.group_no === bracketNo)
      .sort((a, b) => a.seed - b.seed);
    if (list.length < 2) continue;
    const planParticipants = list.map((entry, index) => toParticipant(entry, bracketNo, index + 1));
    // Места в плане сетки считаются внутри финала (1–N), поэтому у финала Б
    // отнимаем смещение, а к найденным местам прибавляем его обратно.
    const base = perGroup ? 0 : offset;
    const matches = stage.matches
      .filter((match) => match.group_no === bracketNo)
      .map((match) => ({
        ...toMatchInput(match, "bracket"),
        place_from: (match.place_from ?? 1) - base,
        place_to: (match.place_to ?? 1) - base,
      }));
    const plan = planBracket(planParticipants, matches);
    for (const [athleteId, place] of plan.places) result.set(athleteId, base + place);
    offset += list.length;
  }
  return result;
}

function scored(match: StageMatch): boolean {
  return match.score_a !== null && match.score_b !== null;
}

function stageComplete(stage: Stage): boolean {
  if (stage.matches.length === 0) return false;
  if (!stage.matches.every(scored)) return false;
  if (stage.kind === "groups") return true;
  return bracketPlaces(stage).size === stage.entries.length;
}

interface Qualifier {
  groupNo: number;
  row: StandingRow;
}

/** Кто выходит из групп: сначала все первые места, затем все вторые и так далее. */
function qualifiedRows(previous: Stage): Qualifier[] {
  const advance = Math.max(1, previous.recipe.advance);
  const tables = groupNumbers(previous.entries).map((groupNo) => ({
    groupNo,
    rows: stageTable(previous, groupNo),
  }));
  const result: Qualifier[] = [];
  for (let place = 1; place <= advance; place += 1) {
    const bucket: Qualifier[] = [];
    for (const table of tables) {
      const row = table.rows[place - 1];
      if (row) bucket.push({ groupNo: table.groupNo, row });
    }
    bucket.sort(
      (a, b) =>
        b.row.points - a.row.points ||
        b.row.diff - a.row.diff ||
        b.row.rating_before - a.row.rating_before,
    );
    result.push(...bucket);
  }
  return result;
}

/** Остальные участники групп — для финала Б и для мест после сетки. */
function remainingRows(previous: Stage, taken: Set<string>): Qualifier[] {
  const result: Qualifier[] = [];
  for (const groupNo of groupNumbers(previous.entries)) {
    for (const row of stageTable(previous, groupNo)) {
      if (!taken.has(row.athlete_id)) result.push({ groupNo, row });
    }
  }
  result.sort(
    (a, b) =>
      a.row.place - b.row.place ||
      b.row.points - a.row.points ||
      b.row.diff - a.row.diff ||
      b.row.rating_before - a.row.rating_before,
  );
  return result;
}

function bracketEntry(item: Qualifier, index: number, bracketNo: number, stageNo: number): StageEntry {
  return {
    athlete_id: item.row.athlete_id,
    full_name: item.row.full_name,
    rating: item.row.rating_before,
    seed: index + 1,
    group_no: bracketNo,
    source_stage: stageNo,
    source_place: item.row.place,
    source_group: item.groupNo,
  };
}

/**
 * Кто играет в какой финальной группе. Финал А — занявшие места 1…`advance`
 * в своих группах, финал Б — следующие `advance` мест и так далее. Так все
 * места разыгрываются в финалах, как в бумажном протоколе.
 * Группа из одного человека не играется, поэтому такого добавляем к
 * последнему финалу — иначе этап завис бы без встреч.
 */
/**
 * Стыковые группы: в одну группу идут занявшие одинаковое место в своих
 * группах первого этапа — первые места между собой, вторые между собой и так
 * далее. Группа из одного человека ни с кем не встречается, но остаётся в
 * списке: её место определено позицией в своей группе.
 */
export function crossTiers<T>(
  tables: Array<{ groupNo: number; rows: T[] }>,
): Array<Array<{ groupNo: number; row: T }>> {
  const depth = Math.max(0, ...tables.map((table) => table.rows.length));
  const tiers: Array<Array<{ groupNo: number; row: T }>> = [];
  for (let place = 1; place <= depth; place += 1) {
    const tier: Array<{ groupNo: number; row: T }> = [];
    for (const table of tables) {
      const row = table.rows[place - 1];
      if (row !== undefined) tier.push({ groupNo: table.groupNo, row });
    }
    if (tier.length > 0) tiers.push(tier);
  }
  return tiers;
}

/** Диапазоны мест стыковых групп: 2, 2, 2 → 1–2, 3–4, 5–6. */
export function crossPlaceRanges(widths: number[]): Array<[number, number]> {
  let next = 1;
  return widths.map((width) => {
    const from = next;
    next += width;
    return [from, next - 1] as [number, number];
  });
}

/** Подпись стыковой группы: «Стыковые за 1–2 места». */
export function crossGroupTitle(from: number, to: number): string {
  return from === to
    ? `Стыковые за ${from} место`
    : `Стыковые за ${from}–${to} места`;
}

/** Сколько человек попадёт в каждую стыковую группу при таких размерах групп. */
export function crossGroupSizes(groupSizes: number[]): number[] {
  const depth = Math.max(0, ...groupSizes);
  const sizes: number[] = [];
  for (let place = 1; place <= depth; place += 1) {
    const size = groupSizes.filter((groupSize) => groupSize >= place).length;
    if (size > 0) sizes.push(size);
  }
  return sizes;
}

export function finalGroupTiers<T>(
  tables: Array<{ groupNo: number; rows: T[] }>,
  advance: number,
  finals: number,
): Array<Array<{ groupNo: number; row: T }>> {
  const step = Math.max(1, Math.floor(advance));
  const count = Math.max(1, Math.floor(finals));
  const tiers = Array.from({ length: count }, (_, index) => {
    const from = index * step + 1;
    const to = from + step - 1;
    const list: Array<{ groupNo: number; row: T }> = [];
    for (let place = from; place <= to; place += 1) {
      for (const table of tables) {
        const row = table.rows[place - 1];
        if (row !== undefined) list.push({ groupNo: table.groupNo, row });
      }
    }
    return list;
  });
  const real = tiers.filter((tier) => tier.length >= 2);
  const lonely = tiers.filter((tier) => tier.length < 2);
  if (real.length === 0) {
    const all = lonely.flat();
    return all.length > 0 ? [all] : [];
  }
  for (const tier of lonely) real[real.length - 1].push(...tier);
  return real;
}

/**
 * Размеры финальных групп: сколько человек попадёт в каждый финал. Считает
 * по тем же правилам, что и состав, — карточка подбора обещает ровно то, что
 * получится после жеребьёвки.
 */
export function finalGroupSizes(groupSizes: number[], advance: number, finals: number): number[] {
  const tables = groupSizes.map((size, index) => ({
    groupNo: index + 1,
    rows: Array.from({ length: size }, (_, place) => place + 1),
  }));
  return finalGroupTiers(tables, advance, finals).map((tier) => tier.length);
}

/**
 * Состав следующего этапа. Для «группы + сетка» в сетку идут первые
 * `advance` человек из каждой группы, остальные получают места по таблицам.
 * Для «группы + два финала» финал А — те же сильнейшие, финал Б — все остальные.
 */
function advanceEntries(previous: Stage, next: SchemeStage): StageEntry[] {
  // Финальные группы: место в таблице решает, в какой финал человек попадёт.
  // В финале А — первые места групп, в финале Б — следующие и так далее.
  if (next.kind === "groups") {
    const tables = groupNumbers(previous.entries).map((groupNo) => ({
      groupNo,
      rows: stageTable(previous, groupNo),
    }));
    const tiers = finalGroupTiers(tables, previous.recipe.advance, next.finals);
    // Стыковые матчи: место в группе решает, с кем человек встретится.
    if (next.cross) {
      // Одна группа — стыковать нечего: все места уже разыграны в ней.
      if (tables.length < 2) return [];
      const crossTierList = crossTiers(tables);
      if (crossTierList.flat().length < 2) return [];
      return crossTierList.flatMap((tier, groupIndex) =>
        tier.map((item, position) => ({
          ...bracketEntry(item, position, groupIndex + 1, previous.no),
          source_place: position + 1,
        })),
      );
    }
    if (tiers.flat().length < 2) return [];
    return tiers.flatMap((tier, groupIndex) =>
      tier.map((item, position) => bracketEntry(item, position, groupIndex + 1, previous.no)),
    );
  }
  const qualified = qualifiedRows(previous);
  if (qualified.length < 2) return [];
  const taken = new Set(qualified.map((item) => item.row.athlete_id));
  if (next.finals > 1) {
    const rest = remainingRows(previous, taken);
    // Если на второй финал не хватает людей, играем один финал: двое — минимум.
    if (rest.length < 2) {
      return qualified.map((item, index) => bracketEntry(item, index, 1, previous.no));
    }
    return [
      ...qualified.map((item, index) => bracketEntry(item, index, 1, previous.no)),
      ...rest.map((item, index) => bracketEntry(item, index, 2, previous.no)),
    ];
  }
  return qualified.map((item, index) => bracketEntry(item, index, 1, previous.no));
}

/**
 * Приводит черновик в согласованный вид: пересобирает встречи сетки по
 * текущим результатам и создаёт следующий этап, когда предыдущий доигран.
 */
export function syncDraft(draft: CompetitionDraft): CompetitionDraft {
  // Турнир без этапов — ещё без жеребьёвки или собранный в другом разделе:
  // достраивать нечего, а предыдущего этапа, с которого начинается переход, нет.
  if (draft.stages.length === 0) return draft;
  const scheme = schemeById(draft.scheme_id);
  if (!scheme) return draft;
  const stages = draft.stages.map((stage) =>
    stage.kind === "bracket"
      ? {
          ...stage,
          matches: buildBracketMatches(
            stage.no,
            stage.entries,
            stage.matches,
            Boolean(stage.recipe.splitByGender),
          ),
        }
      : stage,
  );
  const planned = scheme.stages[stages.length];
  if (!planned) return { ...draft, stages };
  const previous = stages[stages.length - 1];
  if (!stageComplete(previous)) return { ...draft, stages };
  const next = inheritDrawSettings(previous, planned);
  const entries = advanceEntries(previous, next);
  if (entries.length < 2) return { ...draft, stages };
  stages.push(makeStage(stages.length + 1, next, entries));
  return syncDraft({ ...draft, stages });
}

/** Проверка счёта встречи: победитель берёт нужное число партий, ничья невозможна. */
export function scoreError(draft: CompetitionDraft, scoreA: number, scoreB: number): string | null {
  const win = setsToWin(draft.best_of);
  if (!Number.isInteger(scoreA) || !Number.isInteger(scoreB) || scoreA < 0 || scoreB < 0) {
    return "Счёт — целое число партий.";
  }
  if (scoreA === scoreB) return "Нужен победитель: счёт не может быть равным.";
  if (Math.max(scoreA, scoreB) !== win || Math.min(scoreA, scoreB) >= win) {
    return `Встреча идёт до ${draft.best_of} партий: победитель берёт ${win}, соперник — меньше.`;
  }
  return null;
}

/**
 * Записывает счёт встречи. Если правят встречу прошлого этапа, следующие
 * этапы сбрасываются: состав сетки зависит от таблиц групп.
 */
export function applyScore(
  draft: CompetitionDraft,
  matchId: string,
  scoreA: number | null,
  scoreB: number | null,
): CompetitionDraft {
  const stageIndex = draft.stages.findIndex((stage) => stage.matches.some((match) => match.id === matchId));
  if (stageIndex < 0) return draft;
  const stages = draft.stages.slice(0, stageIndex + 1).map((stage) => ({
    ...stage,
    matches: stage.matches.map((match) =>
      match.id === matchId ? { ...match, score_a: scoreA, score_b: scoreB } : match,
    ),
  }));
  return syncDraft({ ...draft, stages });
}

export function matchDone(match: StageMatch): boolean {
  return scored(match);
}

/** Итоговые места турнира по последнему этапу. */
export function computePlaces(draft: CompetitionDraft): CompetitionPlace[] {
  const last = draft.stages[draft.stages.length - 1];
  if (!last) return [];
  const places = new Map<string, number>();
  const notes = new Map<string, string>();
  const names = new Map<string, string>();
  const groupOrder = new Map<string, number>();
  // Сетки по полу нумеруются отдельно: у юношей и у девушек свои места с первого.
  const split = Boolean(last.recipe.splitByGender);

  if (last.kind === "groups") {
    let next = 1;
    for (const table of stageTables(last)) {
      for (const row of table.rows) {
        places.set(row.athlete_id, next);
        notes.set(row.athlete_id, table.title);
        names.set(row.athlete_id, row.full_name);
        next += 1;
      }
    }
    // Финальные группы: кто в них не вышел, получает место по таблице своего
    // группового этапа — сразу после финальных групп.
    const groupStage = draft.stages.find((stage) => stage.kind === "groups" && stage.no < last.no);
    if (groupStage && last.entries.length < groupStage.entries.length) {
      const taken = new Set(last.entries.map((entry) => entry.athlete_id));
      for (const item of remainingRows(groupStage, taken)) {
        places.set(item.row.athlete_id, next);
        notes.set(item.row.athlete_id, `Группа ${groupLetter(item.groupNo)}`);
        names.set(item.row.athlete_id, item.row.full_name);
        next += 1;
      }
    }
  } else {
    let offset = 0;
    for (const bracketNo of groupNumbers(last.entries)) {
      const list = last.entries
        .filter((entry) => entry.group_no === bracketNo)
        .sort((a, b) => a.seed - b.seed);
      if (list.length < 2) continue;
      // У обычных финалов места сквозные (финал А — 1–N, финал Б — N+1–M),
      // у сетки по полу у каждой сетки свой отсчёт от первого места.
      const base = split ? 0 : offset;
      const plan = planBracket(
        list.map((entry, index) => toParticipant(entry, bracketNo, index + 1)),
        last.matches
          .filter((match) => match.group_no === bracketNo)
          .map((match) => ({
            ...toMatchInput(match, "bracket"),
            place_from: (match.place_from ?? 1) - base,
            place_to: (match.place_to ?? 1) - base,
          })),
      );
      const title = stageGroupTitle(last, bracketNo);
      for (const [athleteId, place] of plan.places) {
        places.set(athleteId, base + place);
        notes.set(athleteId, title);
        groupOrder.set(athleteId, bracketNo);
        names.set(athleteId, list.find((entry) => entry.athlete_id === athleteId)?.full_name ?? "");
      }
      offset += list.length;
    }
    // У схемы «группы + сетка» часть участников в сетку не вышла — их места
    // идут сразу после сетки, по таблицам групп.
    const groupStage = draft.stages.find((stage) => stage.kind === "groups");
    if (groupStage && last.entries.length < groupStage.entries.length) {
      const taken = new Set(last.entries.map((entry) => entry.athlete_id));
      const rest = remainingRows(groupStage, taken);
      let next = last.entries.length + 1;
      for (const item of rest) {
        places.set(item.row.athlete_id, next);
        notes.set(item.row.athlete_id, `Группа ${groupLetter(item.groupNo)}`);
        names.set(item.row.athlete_id, item.row.full_name);
        next += 1;
      }
    }
  }

  const wins = new Map<string, number>();
  const losses = new Map<string, number>();
  for (const stage of draft.stages) {
    for (const match of stage.matches) {
      if (!matchDone(match)) continue;
      const winner = (match.score_a as number) > (match.score_b as number) ? match.player_a : match.player_b;
      const loser = winner === match.player_a ? match.player_b : match.player_a;
      wins.set(winner, (wins.get(winner) ?? 0) + 1);
      losses.set(loser, (losses.get(loser) ?? 0) + 1);
    }
  }

  return [...places.entries()]
    .map(([athleteId, place]) => ({
      athlete_id: athleteId,
      full_name: names.get(athleteId) ?? "",
      place,
      wins: wins.get(athleteId) ?? 0,
      losses: losses.get(athleteId) ?? 0,
      note: notes.get(athleteId) ?? "",
    }))
    // Места сеток по полу идут блоками: сначала все юноши, затем все девушки.
    .sort((a, b) =>
      split
        ? (groupOrder.get(a.athlete_id) ?? 0) - (groupOrder.get(b.athlete_id) ?? 0) || a.place - b.place
        : a.place - b.place,
    );
}

/**
 * Круги одного финала для показа сетки. Полную схему даёт planBracket:
 * круги берутся из плана, а не из уже заведённых встреч, поэтому видны и
 * будущие встречи, где соперники ещё не определились. Порядок кругов —
 * по времени игры (order), а не по номеру круга: у олимпийской системы
 * утешительные блоки играются между кругами основной сетки.
 */
export function bracketRounds(stage: Stage, bracketNo: number): BracketRoundView[] {
  const entries = stage.entries.filter((entry) => entry.group_no === bracketNo);
  if (entries.length < 2) return [];
  // Места в базе хранятся со смещением финала: у финала Б это N+1…M.
  // planBracket считает места внутри своего финала, поэтому смещение снимаем.
  const offset = bracketOffsets(stage.entries, Boolean(stage.recipe.splitByGender)).get(bracketNo) ?? 0;
  const list = [...entries].sort((a, b) => a.seed - b.seed);
  const stored = stage.matches.filter((match) => match.group_no === bracketNo);
  const plan = planBracket(
    list.map((entry, index) => toParticipant(entry, bracketNo, index + 1)),
    stored.map((match) => ({
      ...toMatchInput(match, "bracket"),
      place_from: (match.place_from ?? 1) - offset,
      place_to: (match.place_to ?? 1) - offset,
    })),
  );
  const numbers = new Map<string, number>();
  for (const match of plan.matches) {
    if (match.id) numbers.set(match.id, match.number);
  }
  return [...plan.rounds.values()]
    .sort((a, b) => a.order - b.order)
    .map((round) => {
      const matches = stored
        .filter(
          (match) =>
            (match.place_from ?? 1) - offset === round.place_from && match.round === round.round,
        )
        .sort((a, b) => a.slot - b.slot)
        .map((match) => ({ ...match, number: numbers.get(match.id) ?? null }));
      return {
        key: `${round.place_from}:${round.round}`,
        round: round.round,
        place_from: round.place_from + offset,
        place_to: round.place_to + offset,
        label: bracketRoundLabel(round.place_from + offset, round.place_to + offset, round.matches),
        matches,
        planned: round.matches,
        order: round.order,
      };
    });
}

/**
 * Соревнование доиграно: все встречи заполнены, а следующий этап либо собран,
 * либо собирать его не из кого. Второго этапа нет, если из групп вышел один
 * человек (например, группа одна, а выходит один): играть ему не с кем, и
 * турнир завершается по последнему этапу.
 */
export function draftFinished(draft: CompetitionDraft): boolean {
  const scheme = schemeById(draft.scheme_id);
  if (!scheme || draft.stages.length === 0) return false;
  if (!draft.stages.every(stageComplete)) return false;
  if (draft.stages.length >= scheme.stages.length) return true;
  const last = draft.stages[draft.stages.length - 1];
  const next = inheritDrawSettings(last, scheme.stages[draft.stages.length]);
  return advanceEntries(last, next).length < 2;
}

export function participantName(draft: CompetitionDraft, athleteId: string): string {
  for (const stage of draft.stages) {
    const entry = stage.entries.find((item) => item.athlete_id === athleteId);
    if (entry) return entry.full_name;
  }
  return athleteId;
}
