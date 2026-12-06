// Движок соревнований на таблицах event_*: посев, жеребьёвка по группам,
// встречи, таблицы, сетка и итоговые места.
//
// Модуль чистый: ни базы, ни сети. Его же использует панель для предпросмотра
// жеребьёвки. Встречи считаются по выигранным партиям (sets_a / sets_b),
// места — по правилам из worker/lib/tournament.ts.

import { formatClock, parseClock } from "./schedule";
import { crossGroupSizes, finalGroupSizes } from "./stages";
import {
  bracketOrder,
  bracketRoundLabel,
  bracketSeatOrder,
  bracketSize,
  getGroupRoundSchedule,
  planBracket,
  planGroupSizes,
  setsToWin,
  standings,
  type MatchInput,
  type ParticipantInput,
  type StandingRow,
} from "./tournament";

/** Участник разряда в расчёте: спортсмен или пара. */
export interface DrawEntrant {
  id: string;
  name: string;
  rating: number;
  city?: string | null;
  organization?: string | null;
  gender?: string | null;
  birth_year?: number | null;
  seed?: number;
  kind?: "single" | "team";
}

/** Участник, уже расставленный по группам или в сетку. */
export interface DrawnEntrant extends DrawEntrant {
  group_no: number | null;
  seed: number;
}

export function sortForSeed(entrants: DrawEntrant[]): DrawEntrant[] {
  return [...entrants].sort(
    (a, b) =>
      b.rating - a.rating ||
      a.name.localeCompare(b.name, "ru") ||
      (a.birth_year ?? 0) - (b.birth_year ?? 0),
  );
}

/** Посев: сильнейший получает номер 1. */
export function seedOrder(entrants: DrawEntrant[]): Array<DrawEntrant & { seed: number }> {
  return sortForSeed(entrants).map((entrant, index) => ({ ...entrant, seed: index + 1 }));
}

/** Простое перемешивание Фишера — Йетса с подставляемым генератором. */
function shuffle<T>(items: T[], random: () => number): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

/**
 * Змейка по группам: корзина — блок из G посевов. Нечётная корзина идёт
 * слева направо, чётная — справа налево. Внутри корзины можно перемешать
 * (режим «случайно»), чтобы каждый запуск не повторял один и тот же порядок.
 */
export function snakeGroups(
  entrants: DrawEntrant[],
  groupCount: number,
  options: { random?: boolean; randomFn?: () => number } = {},
): Map<string, number> {
  const ordered = seedOrder(entrants);
  const groups = Math.max(1, Math.floor(groupCount));
  const random = options.randomFn ?? Math.random;
  const result = new Map<string, number>();
  for (let start = 0; start < ordered.length; start += groups) {
    let bucket = ordered.slice(start, start + groups);
    if (options.random) bucket = shuffle(bucket, random);
    bucket.forEach((entrant, position) => {
      const bucketNo = Math.floor(start / groups);
      const group = bucketNo % 2 === 0 ? position : groups - 1 - position;
      result.set(entrant.id, group + 1);
    });
  }
  return result;
}

/**
 * Равномерный посев: сильнейшие распределяются по группам по кругу.
 * Первая группа получает первого, пятого, девятого и так далее.
 */
export function sequentialGroups(entrants: DrawEntrant[], groupCount: number): Map<string, number> {
  const ordered = seedOrder(entrants);
  const groups = Math.max(1, Math.floor(groupCount));
  const result = new Map<string, number>();
  ordered.forEach((entrant, index) => {
    result.set(entrant.id, (index % groups) + 1);
  });
  return result;
}

/**
 * Посев «по рейтингу»: группы идут блоками от сильнейших к слабейшим.
 * Первая группа — самые сильные, последняя — самые слабые. Размеры групп
 * отличаются не больше чем на одного человека.
 */
/**
 * Можно ли поставить спортсмена в разряд: пол и год рождения. Одна проверка на
 * выбор из базы и на заведение нового — причины пропуска одинаковые.
 */
export function eligibilityProblem(
  event: { gender: string; birth_year_from: number | null; birth_year_to: number | null },
  athlete: { gender: string; birth_year: number | null },
): string | null {
  if (event.gender !== "mixed" && athlete.gender && athlete.gender !== event.gender) {
    return "не подходит по полу";
  }
  if (event.birth_year_from == null && event.birth_year_to == null) return null;
  if (athlete.birth_year == null) return "неизвестен год рождения";
  if (event.birth_year_from != null && athlete.birth_year < event.birth_year_from) return "старше разряда";
  if (event.birth_year_to != null && athlete.birth_year > event.birth_year_to) return "младше разряда";
  return null;
}

export function blockGroups(entrants: DrawEntrant[], groupCount: number): Map<string, number> {
  const ordered = seedOrder(entrants);
  const groups = Math.max(1, Math.floor(groupCount));
  const result = new Map<string, number>();
  const base = Math.floor(ordered.length / groups);
  const extra = ordered.length % groups;
  let index = 0;
  for (let group = 1; group <= groups; group += 1) {
    const size = base + (group <= extra ? 1 : 0);
    for (let position = 0; position < size && index < ordered.length; position += 1) {
      result.set(ordered[index].id, group);
      index += 1;
    }
  }
  return result;
}

export interface DrawPreviewGroup {
  no: number;
  title: string;
  entrants: Array<DrawEntrant & { seed: number }>;
}

const GROUP_LETTERS = "ABCDEFGHIJKLMNOP";

export function groupTitle(no: number): string {
  return `Группа ${GROUP_LETTERS[no - 1] ?? no}`;
}

/** Подпись финальной группы: первое место первого этапа играет в финале А. */
export function finalGroupTitle(no: number): string {
  return `Финал ${GROUP_LETTERS[no - 1] ?? no}`;
}

export function previewGroups(
  entrants: DrawEntrant[],
  assignment: Map<string, number>,
): DrawPreviewGroup[] {
  const numbers = [...new Set(assignment.values())].sort((a, b) => a - b);
  return numbers.map((no) => ({
    no,
    title: groupTitle(no),
    entrants: seedOrder(entrants)
      .filter((entrant) => assignment.get(entrant.id) === no)
      .sort((a, b) => a.seed - b.seed),
  }));
}

/** План встреч группы: круговая система по фактическому числу участников. */
export interface PlannedMatch {
  group_no: number | null;
  round: number;
  slot: number;
  place_from: number | null;
  place_to: number | null;
  a: string;
  b: string;
  /** Номер встречи в порядке игры; у групп не нужен. */
  number?: number;
}

export function groupMatchPlan(entries: DrawnEntrant[]): PlannedMatch[] {
  const result: PlannedMatch[] = [];
  const groups = [...new Set(entries.map((entry) => entry.group_no ?? 1))].sort((a, b) => a - b);
  for (const group of groups) {
    const ordered = entries
      .filter((entry) => (entry.group_no ?? 1) === group)
      .sort((a, b) => a.seed - b.seed);
    if (ordered.length < 2) continue;
    const schedule = getGroupRoundSchedule(ordered.length);
    schedule.forEach((pairs, roundIndex) => {
      let slot = 0;
      for (const [left, right] of pairs) {
        if (left > ordered.length || right > ordered.length) continue;
        slot += 1;
        result.push({
          group_no: group,
          round: roundIndex + 1,
          slot,
          place_from: null,
          place_to: null,
          a: ordered[left - 1].id,
          b: ordered[right - 1].id,
        });
      }
    });
  }
  return result;
}

/**
 * Сетка: план строит planBracket — он же достраивает следующие пары после
 * каждой встречи и убирает устаревшие. Места внутри блока относительные.
 */
export interface ExistingBracketMatch {
  id: string;
  group_no: number | null;
  round: number;
  slot: number;
  place_from: number | null;
  place_to: number | null;
  a: string | null;
  b: string | null;
  sets_a: number | null;
  sets_b: number | null;
}

export function bracketMatchPlan(
  entries: DrawnEntrant[],
  existing: ExistingBracketMatch[],
  /** Прежний порядок мест: так считаются сетки, построенные до таблицы. */
  legacySeats = false,
): Array<PlannedMatch & { id?: string }> {
  const result: Array<PlannedMatch & { id?: string }> = [];
  const brackets = [...new Set(entries.map((entry) => entry.group_no ?? 1))].sort((a, b) => a - b);
  for (const bracketNo of brackets) {
    const list = entries
      .filter((entry) => (entry.group_no ?? 1) === bracketNo)
      .sort((a, b) => a.seed - b.seed);
    if (list.length < 2) continue;
    const participants: ParticipantInput[] = list.map((entry, index) => ({
      athlete_id: entry.id,
      full_name: entry.name,
      birth_year: entry.birth_year ?? null,
      league: null,
      group_no: bracketNo,
      seed: index + 1,
      rating_before: entry.rating,
    }));
    const stored = existing
      .filter((match) => (match.group_no ?? 1) === bracketNo)
      .map((match) => ({
        id: match.id,
        stage: "playoff" as const,
        group_no: bracketNo,
        round: match.round,
        slot: match.slot,
        place_from: match.place_from,
        place_to: match.place_to,
        player_a: match.a ?? "",
        player_b: match.b ?? "",
        score_a: match.sets_a,
        score_b: match.sets_b,
      }));
    const plan = planBracket(participants, stored, legacySeats ? bracketOrder : bracketSeatOrder);
    for (const match of plan.matches) {
      result.push({
        id: match.id,
        group_no: bracketNo,
        round: match.round,
        slot: match.slot,
        place_from: match.place_from,
        place_to: match.place_to,
        a: match.player_a,
        b: match.player_b,
        number: match.number,
      });
    }
  }
  return result;
}

/** Круг полной схемы сетки: даже если пары ещё не определены. */
export interface BracketSchemeRound {
  bracket_no: number;
  /** Диапазон мест блока; у двойной сетки его нет — части сетки разделены номером группы. */
  place_from: number | null;
  place_to: number | null;
  round: number;
  matches: number;
  order: number;
  label: string;
}

export interface BracketScheme {
  rounds: BracketSchemeRound[];
  /** Номера уже заведённых встреч: по ним список идёт в порядке игры. */
  numbers: Map<string, number>;
}

/**
 * Полная схема сетки: все блоки мест и все круги, включая те, где участники
 * ещё не определились. Без этого на экране был виден только первый круг.
 */
export function bracketScheme(
  entries: DrawnEntrant[],
  existing: ExistingBracketMatch[],
  legacySeats = false,
): BracketScheme {
  const result: BracketScheme = { rounds: [], numbers: new Map() };
  const brackets = [...new Set(entries.map((entry) => entry.group_no ?? 1))].sort((a, b) => a - b);
  for (const bracketNo of brackets) {
    const list = entries
      .filter((entry) => (entry.group_no ?? 1) === bracketNo)
      .sort((a, b) => a.seed - b.seed);
    if (list.length < 2) continue;
    const participants: ParticipantInput[] = list.map((entry, index) => ({
      athlete_id: entry.id,
      full_name: entry.name,
      birth_year: entry.birth_year ?? null,
      league: null,
      group_no: bracketNo,
      seed: index + 1,
      rating_before: entry.rating,
    }));
    const stored = existing
      .filter((match) => (match.group_no ?? 1) === bracketNo)
      .map((match) => ({
        id: match.id,
        stage: "playoff" as const,
        group_no: bracketNo,
        round: match.round,
        slot: match.slot,
        place_from: match.place_from,
        place_to: match.place_to,
        player_a: match.a ?? "",
        player_b: match.b ?? "",
        score_a: match.sets_a,
        score_b: match.sets_b,
      }));
    const plan = planBracket(participants, stored, legacySeats ? bracketOrder : bracketSeatOrder);
    for (const round of plan.rounds.values()) {
      result.rounds.push({
        bracket_no: bracketNo,
        place_from: round.place_from,
        place_to: round.place_to,
        round: round.round,
        matches: round.matches,
        order: round.order,
        label: roundLabel({ place_from: round.place_from, place_to: round.place_to }),
      });
    }
    for (const match of plan.matches) {
      if (match.id) result.numbers.set(match.id, match.number);
    }
  }
  return result;
}

/** Счёт неявки: первый победил (не явился второй). */
export const WALKOVER_WIN_A = "w:0";
/** Счёт неявки: второй победил (не явился первый). */
export const WALKOVER_WIN_B = "0:w";

/** Счёт неявки: «a» — не явился первый, «b» — второй; null — встреча сыграна. */
export function walkoverLabel(side: string | null | undefined): string | null {
  if (side !== "a" && side !== "b") return null;
  return side === "a" ? WALKOVER_WIN_B : WALKOVER_WIN_A;
}

/** Таблица группы: обёртка над общим standings, ключ — участник разряда. */
export function groupStandings(
  entries: DrawnEntrant[],
  matches: Array<{
    group_no: number | null;
    a: string;
    b: string;
    sets_a: number | null;
    sets_b: number | null;
    /** Кто не явился: «a» или «b»; иначе встреча сыграна. */
    walkover_side?: string | null;
  }>,
  groupNo: number,
): StandingRow[] {
  const participants: ParticipantInput[] = entries
    .filter((entry) => (entry.group_no ?? 1) === groupNo)
    .map((entry, index) => ({
      athlete_id: entry.id,
      full_name: entry.name,
      birth_year: entry.birth_year ?? null,
      league: null,
      group_no: groupNo,
      seed: entry.seed || index + 1,
      rating_before: entry.rating,
    }));
  const input: MatchInput[] = matches
    .filter((match) => (match.group_no ?? 1) === groupNo)
    .map((match, index) => ({
      id: String(index),
      stage: "group",
      group_no: groupNo,
      round: 1,
      slot: index + 1,
      player_a: match.a,
      player_b: match.b,
      score_a: match.sets_a,
      score_b: match.sets_b,
      // Неявившийся получает 0 очков — как за техническое поражение.
      tech_loss_a: match.walkover_side === "a",
      tech_loss_b: match.walkover_side === "b",
    }));
  return standings(participants, input);
}

/** Победитель встречи по выигранным партиям. */
export function matchWinner(a: string | null, b: string | null, setsA: number | null, setsB: number | null): string | null {
  if (!a || !b || setsA === null || setsB === null || setsA === setsB) return null;
  return setsA > setsB ? a : b;
}

/** Проверка счёта по партиям: победитель берёт ровно setsToWin(bestOf) партий. */
export function scoreProblem(
  games: Array<{ a: number; b: number }>,
  bestOf: number,
): string | null {
  if (games.length === 0) return "Введите счёт по партиям.";
  if (games.length > bestOf) {
    return `Встреча идёт до ${bestOf} партий: партий в счёте больше, чем бывает.`;
  }
  let left = 0;
  let right = 0;
  for (const game of games) {
    if (!Number.isInteger(game.a) || !Number.isInteger(game.b)) return "Счёт партии — целые числа.";
    if (game.a < 0 || game.b < 0) return "Счёт партии не может быть отрицательным.";
    if (game.a > 30 || game.b > 30) return "Слишком большой счёт партии.";
    if (game.a === game.b) return "Партия не может закончиться вничью.";
    if (game.a > game.b) left += 1;
    else right += 1;
  }
  const need = setsToWin(bestOf);
  if (left === need && right < need) return null;
  if (right === need && left < need) return null;
  return `Встреча идёт до ${bestOf} партий: победитель берёт ${need}, соперник — меньше.`;
}

/** Итоговые места: сетка даёт места 1–N, группы — места по таблицам. */
export interface EventPlace {
  entrant_id: string;
  place: number;
  note: string;
}

export function bracketPlaces(
  entries: DrawnEntrant[],
  matches: ExistingBracketMatch[],
  legacySeats = false,
): Map<string, number> {
  const places = new Map<string, number>();
  const brackets = [...new Set(entries.map((entry) => entry.group_no ?? 1))].sort((a, b) => a - b);
  let offset = 0;
  for (const bracketNo of brackets) {
    const list = entries
      .filter((entry) => (entry.group_no ?? 1) === bracketNo)
      .sort((a, b) => a.seed - b.seed);
    if (list.length < 2) continue;
    const participants: ParticipantInput[] = list.map((entry, index) => ({
      athlete_id: entry.id,
      full_name: entry.name,
      birth_year: entry.birth_year ?? null,
      league: null,
      group_no: bracketNo,
      seed: index + 1,
      rating_before: entry.rating,
    }));
    const plan = planBracket(
      participants,
      matches
        .filter((match) => (match.group_no ?? 1) === bracketNo)
        .map((match) => ({
          id: match.id,
          stage: "playoff" as const,
          group_no: bracketNo,
          round: match.round,
          slot: match.slot,
          place_from: match.place_from,
          place_to: match.place_to,
          player_a: match.a ?? "",
          player_b: match.b ?? "",
          score_a: match.sets_a,
          score_b: match.sets_b,
        })),
      legacySeats ? bracketOrder : bracketSeatOrder,
    );
    for (const [id, place] of plan.places) places.set(id, offset + place);
    offset += list.length;
  }
  return places;
}

export function placesComplete(entries: DrawnEntrant[], places: Map<string, number>): boolean {
  return entries.length > 0 && entries.every((entry) => places.has(entry.id));
}

/** Подпись круга сетки для экрана и протокола. */
export function roundLabel(match: { place_from: number | null; place_to: number | null }): string {
  const from = match.place_from ?? 1;
  const to = match.place_to ?? 1;
  const matchCount = Math.max(1, Math.floor((to - from + 1) / 2));
  return bracketRoundLabel(from, to, matchCount);
}

/** «1 группа», «3 группы», «6 групп». */
function groupsWord(count: number): string {
  const rest100 = count % 100;
  const rest10 = count % 10;
  const word =
    rest100 >= 11 && rest100 <= 14 ? "групп" : rest10 === 1 ? "группа" : rest10 >= 2 && rest10 <= 4 ? "группы" : "групп";
  return `${count} ${word}`;
}

/** «по 6 человек», «по 3–4 человека» — как люди реально поделятся. */
function groupSizePhrase(min: number, max: number): string {
  const label = min === max ? `${max}` : `${min}–${max}`;
  const rest100 = max % 100;
  const rest10 = max % 10;
  const few = rest10 >= 2 && rest10 <= 4 && !(rest100 >= 12 && rest100 <= 14);
  const word = few ? "человека" : "человек";
  return `по ${label} ${word}`;
}

/** Вариант системы проведения для подбора. */
export interface SchemeOption {
  id: string;
  title: string;
  description: string;
  matches: number;
  per_player_min: number;
  per_player_max: number;
  rounds: number;
  minutes: number;
  fits: boolean;
  tables_needed: number;
  all_places: boolean;
  /** Сколько групп создаст вариант и по сколько человек. */
  group_count: number;
  group_size: number;
  /** У схемы с финальными группами: сколько выходит из группы. */
  advance?: number;
  /** У схемы с финальными группами: сколько их будет по факту. */
  finals?: number;
  pros: string[];
  cons: string[];
}

/**
 * Сколько встреч проведёт один игрок в олимпийской сетке со всеми местами:
 * [минимум, максимум] по всем игрокам и всем исходам. Обход повторяет разбивку
 * planBlock: свободный проход идёт без встречи, победитель остаётся в блоке
 * мест, проигравший уходит в блок ниже. Поэтому минимум — у того, кто
 * проигрывает сразу и падает до своего места, максимум — у финалиста.
 */
function bracketPlayerRange(count: number): [number, number] {
  const size = bracketSize(Math.max(2, count));
  const slots = bracketSeatOrder(size).map((seed) => seed <= count);
  const walk = (real: boolean[]): Array<[number, number] | null> => {
    const ranges: Array<[number, number] | null> = real.map(() => null);
    if (real.filter(Boolean).length <= 1) {
      real.forEach((on, index) => {
        if (on) ranges[index] = [0, 0];
      });
      return ranges;
    }
    const winners: boolean[] = [];
    const losers: boolean[] = [];
    for (let index = 0; index < real.length; index += 2) {
      const first = real[index] === true;
      const second = real[index + 1] === true;
      winners.push(first || second);
      losers.push(first && second);
    }
    const up = walk(winners);
    const down = walk(losers);
    for (let index = 0; index < real.length; index += 2) {
      const first = real[index] === true;
      const second = real[index + 1] === true;
      if (!first && !second) continue;
      const next = up[index / 2];
      if (!next) continue;
      // Свободный проход: встречи в этом круге нет, счёт не меняется.
      if (!first || !second) {
        if (first) ranges[index] = next;
        else ranges[index + 1] = next;
        continue;
      }
      const below = down[index / 2];
      if (!below) continue;
      ranges[index] = [1 + Math.min(next[0], below[0]), 1 + Math.max(next[1], below[1])];
      ranges[index + 1] = ranges[index];
    }
    return ranges;
  };
  const ranges = walk(slots).filter((range): range is [number, number] => range !== null);
  return [
    Math.min(...ranges.map((range) => range[0])),
    Math.max(...ranges.map((range) => range[1])),
  ];
}

/**
 * Подбор системы: считает варианты по числу участников, столов и окну времени.
 * Время — оценка: параллельно идёт не больше «столов» встреч, но не быстрее
 * числа туров.
 */
export function schemeOptions(input: {
  entrants: number;
  tables: number;
  start: string;
  end: string;
  minutes: number;
  bestOf: number;
}): SchemeOption[] {
  const n = Math.max(2, input.entrants);
  const tables = Math.max(1, input.tables);
  const minutes = Math.max(5, input.minutes);
  const [sh, sm] = input.start.split(":").map((value) => Number.parseInt(value, 10));
  const [eh, em] = input.end.split(":").map((value) => Number.parseInt(value, 10));
  const window = Math.max(0, (eh * 60 + em) - (sh * 60 + sm));
  const timeFor = (matches: number, rounds: number) =>
    Math.max(rounds * minutes, Math.ceil(matches / tables) * minutes);

  const make = (
    id: string,
    title: string,
    description: string,
    matches: number,
    perPlayer: [number, number],
    rounds: number,
    allPlaces: boolean,
    pros: string[],
    cons: string[],
    options: {
      groupCount: number;
      groupSize: number;
      advance?: number;
      finals?: number;
    } = { groupCount: 0, groupSize: 0 },
  ): SchemeOption => {
    const needed = Math.max(1, Math.ceil(matches / Math.max(1, Math.floor(window / minutes))));
    return {
      id,
      title,
      description,
      matches,
      per_player_min: perPlayer[0],
      per_player_max: perPlayer[1],
      rounds,
      minutes: timeFor(matches, rounds),
      fits: timeFor(matches, rounds) <= window,
      tables_needed: needed,
      all_places: allPlaces,
      group_count: options.groupCount,
      group_size: options.groupSize,
      advance: options.advance,
      finals: options.finals,
      pros,
      cons,
    };
  };

  const roundRobinMatches = (n * (n - 1)) / 2;
  // Групп столько, сколько нужно при размере до 6 человек, и они ровные:
  // 8 участников — две группы по 4, 13 — по 7 и 6. Размеры берём у
  // planGroupSizes: этой же
  // функцией делит участников конструктор, иначе карточка обещает не то,
  // что получится после «Применить».
  const groupSizes = planGroupSizes(n);
  const groupCount = groupSizes.length;
  const groupSizeMin = Math.min(...groupSizes);
  const groupSizeMax = Math.max(...groupSizes);
  // Кругов в группе столько, сколько их в расписании движка: у пяти человек
  // пять кругов с одним отдыхающим, а не четыре.
  const scheduleRounds = (size: number) => getGroupRoundSchedule(size).length;
  const groupRounds = Math.max(...groupSizes.map(scheduleRounds));
  // Название схемы — правило школы, а не расчёт по текущему составу: даже на
  // пустом разряде в подборе должна быть схема «Группы 5–6».
  const groupsGap = n < 5 ? ["Нужно от 5 участников в разряде"] : [];
  const advance = 2;
  const qualifiers = Math.min(n, groupCount * advance);
  // Встречи считаем теми же функциями, что и движок: у групп — план пар
  // внутри групп, у сетки — полная схема со всеми блоками мест. Иначе
  // карточка обещает одну цифру, а после «Применить» выходит другая.
  const planEntries = (sizes: number[]): DrawnEntrant[] => {
    const list: DrawnEntrant[] = [];
    sizes.forEach((size, groupIndex) => {
      for (let index = 0; index < size; index += 1) {
        list.push({
          id: `plan-${groupIndex + 1}-${index + 1}`,
          name: `Участник ${index + 1}`,
          rating: 0,
          group_no: groupIndex + 1,
          seed: index + 1,
        });
      }
    });
    return list;
  };
  const bracketMatches = (count: number) =>
    bracketScheme(planEntries([count]), []).rounds.reduce((sum, round) => sum + round.matches, 0);
  const bracketDepth = (count: number) => Math.ceil(Math.log2(Math.max(2, count)));
  const groupsPlanMatches = groupMatchPlan(planEntries(groupSizes)).length;
  const playoffMatches = bracketMatches(qualifiers);
  const [playoffPlayerMin, playoffPlayerMax] = bracketPlayerRange(qualifiers);
  const allBracketMatches = bracketMatches(n);
  const allBracketDepth = bracketDepth(n);
  const [allBracketPlayerMin, allBracketPlayerMax] = bracketPlayerRange(n);
  // «Группы + финальные группы»: размеры финалов считает сам движок — та же
  // функция решает расклад после группового этапа. Число финалов — отдельная
  // настройка, а не выход из группы: в подборе берём значение по умолчанию,
  // то же, с которым конструктор заводит турнир.
  const finalSizes = finalGroupSizes(groupSizes, advance, 2);
  const finalGroupCount = finalSizes.length;
  const finalMatches = finalSizes.length > 0 ? groupMatchPlan(planEntries(finalSizes)).length : 0;
  const finalSizeMin = finalSizes.length > 0 ? Math.min(...finalSizes) : 0;
  const finalSizeMax = finalSizes.length > 0 ? Math.max(...finalSizes) : 0;
  const finalRounds = finalSizes.length > 0 ? Math.max(...finalSizes.map(scheduleRounds)) : 0;
  // Стыковые матчи: каждый играет с занявшим то же место в другой группе,
  // поэтому при двух группах это ровно одна встреча на человека.
  const crossSizes = crossGroupSizes(groupSizes);
  const crossMatches = crossSizes.reduce((sum, size) => sum + (size * (size - 1)) / 2, 0);
  const crossRounds = crossSizes.length > 0 ? Math.max(...crossSizes.map(scheduleRounds)) : 0;
  const crossPerPlayer = crossSizes.length > 0 ? crossSizes[0] - 1 : 0;

  return [
    make(
      "round_robin",
      "Круговая",
      "Все играют каждый с каждым. Места определяются полностью.",
      roundRobinMatches,
      [n - 1, n - 1],
      scheduleRounds(n),
      true,
      ["Каждое место честно разыграно", "Не нужна жеребьёвка по силе"],
      ["Больше всего встреч", "Долго при большом составе"],
      { groupCount: 1, groupSize: n },
    ),
    make(
      "groups",
      "Группы 5–6",
      `${groupsWord(groupCount)} ${groupSizePhrase(groupSizeMin, groupSizeMax)} — каждый с каждым внутри группы.`,
      groupsPlanMatches,
      [groupSizeMin - 1, groupSizeMax - 1],
      groupRounds,
      true,
      ["Умеренное число встреч", "Все места внутри групп"],
      ["Места между группами сравнивать сложнее", ...groupsGap],
      { groupCount, groupSize: groupSizeMax },
    ),
    make(
      "groups_bracket",
      "Группы + сетка",
      `${groupsWord(groupCount)} ${groupSizePhrase(groupSizeMin, groupSizeMax)}, из каждой выходят ${advance}.`,
      groupsPlanMatches + playoffMatches,
      [groupSizeMin - 1 + playoffPlayerMin, groupSizeMax - 1 + playoffPlayerMax],
      groupRounds + bracketDepth(qualifiers),
      true,
      ["Быстро и привычно", "Сильнейшие встречаются в финале"],
      ["Места ниже призовых делятся по группам", ...groupsGap],
      { groupCount, groupSize: groupSizeMax },
    ),
    make(
      "groups_cross",
      "Группы + стыковые матчи",
      `${groupsWord(groupCount)} ${groupSizePhrase(groupSizeMin, groupSizeMax)}, после групп каждый играет с занявшим то же место в другой группе.`,
      groupsPlanMatches + crossMatches,
      [groupSizeMin - 1 + crossPerPlayer, groupSizeMax - 1 + crossPerPlayer],
      groupRounds + crossRounds,
      true,
      ["Каждый играет за своё место", "Встреч немного"],
      ["Сильные соперники только из своей группы", ...groupsGap],
      { groupCount, groupSize: groupSizeMax },
    ),
    make(
      "groups_final_groups",
      "Группы + финальные группы",
      `${groupsWord(groupCount)} ${groupSizePhrase(groupSizeMin, groupSizeMax)}; дальше ${groupsWord(finalGroupCount)} ${groupSizePhrase(finalSizeMin, finalSizeMax)} — место в группе решает, в какой финал человек попадёт.`,
      groupsPlanMatches + finalMatches,
      [groupSizeMin - 1, groupSizeMax - 1 + Math.max(0, finalSizeMax - 1)],
      groupRounds + finalRounds,
      true,
      ["Второй этап — тоже группы", "Все места разыграны"],
      ["Финальные группы дольше сетки", ...groupsGap],
      { groupCount, groupSize: groupSizeMax, advance, finals: finalGroupCount },
    ),
    make(
      "bracket_all",
      "Олимпийская",
      "Сетка на вылет: проигравший не выбывает, а доигрывает свой блок мест.",
      allBracketMatches,
      [allBracketPlayerMin, allBracketPlayerMax],
      allBracketDepth,
      true,
      ["Каждое место разыграно", "Не нужны группы"],
      ["Больше встреч, чем у групп при том же составе"],
      { groupCount: 0, groupSize: 0 },
    ),
    make(
      "double",
      "Двойная олимпийская",
      "Верхняя и нижняя сетки: одно поражение не выбивает, победители встречаются в гранд-финале.",
      Math.max(1, 2 * n - 2),
      [2, Math.max(2, 2 * Math.ceil(Math.log2(n)) - 1)],
      Math.max(1, 2 * Math.ceil(Math.log2(n)) - 1),
      false,
      ["Второй шанс после поражения", "Сильнейшие реже выбывают случайно"],
      ["Больше встреч, чем в олимпийской", "Места ниже призовых могут делиться"],
      { groupCount: 0, groupSize: 0 },
    ),
  ].sort((a, b) => Number(b.fits) - Number(a.fits) || a.minutes - b.minutes);
}

/** Разбор строки счёта «11:7 9:11 11:5» в партии. */
export function parseGames(value: string): Array<{ a: number; b: number }> {
  return value
    .split(/[\s,;]+/)
    .filter(Boolean)
    .map((part) => {
      const [a, b] = part.split(":").map((number) => Number.parseInt(number.trim(), 10));
      return { a: Number.isFinite(a) ? a : 0, b: Number.isFinite(b) ? b : 0 };
    });
}

/** Сумма партий: [выиграно A, выиграно B]. */
export function gameSets(games: Array<{ a: number; b: number }>): [number, number] {
  let left = 0;
  let right = 0;
  for (const game of games) {
    if (game.a > game.b) left += 1;
    else if (game.b > game.a) right += 1;
  }
  return [left, right];
}

// ---------------------------------------------------------------- двойная олимпийская

/** Часть двойной сетки: верхняя, нижняя или гранд-финал. */
export type DoubleSection = "upper" | "lower" | "final";

/** Номер группы встреч в базе: 1 — верхняя сетка, 2 — нижняя, 3 — гранд-финал. */
export const DOUBLE_SECTION_NO: Record<DoubleSection, number> = {
  upper: 1,
  lower: 2,
  final: 3,
};

/** Подпись части сетки для панели и публичной страницы. */
export function doubleSectionTitle(no: number): string {
  if (no === DOUBLE_SECTION_NO.lower) return "Нижняя сетка";
  if (no === DOUBLE_SECTION_NO.final) return "Гранд-финал";
  return "Верхняя сетка";
}

/** Что известно про место в сетке: игрок, пусто (свободный проход) или ещё не решено. */
type DoubleSlot = { kind: "player"; id: string } | { kind: "empty" } | { kind: "pending" };

const DOUBLE_EMPTY: DoubleSlot = { kind: "empty" };
const DOUBLE_PENDING: DoubleSlot = { kind: "pending" };
const doublePlayer = (id: string): DoubleSlot => ({ kind: "player", id });

export interface DoublePlanMatch {
  section: DoubleSection;
  round: number;
  slot: number;
  a: string;
  b: string;
  /** Номер встречи в порядке игры. */
  number: number;
}

export interface DoublePlanRound {
  section: DoubleSection;
  round: number;
  /** Сколько встреч в круге по схеме: пустые места тоже считаются. */
  matches: number;
  /** Место круга в порядке игры. */
  order: number;
  label: string;
}

export interface DoublePlan {
  /** Размер верхней сетки: степень двойки не меньше числа участников. */
  size: number;
  matches: DoublePlanMatch[];
  rounds: DoublePlanRound[];
  places: Map<string, number>;
}

/** Сколько встреч в круге нижней сетки: нечётные сводят пары между собой, чётные принимают проигравших сверху. */
function doubleLowerMatches(size: number, round: number): number {
  return round % 2 === 1 ? size >> ((round + 3) / 2) : size >> (round / 2 + 1);
}

/** Подпись круга: верхняя сетка считает круги до финала, нижняя — по номеру. */
export function doubleRoundLabel(section: DoubleSection, round: number, depth: number): string {
  if (section === "final") return round === 1 ? "Гранд-финал" : "Гранд-финал, решающая встреча";
  if (depth <= 1) return "Финал";
  if (section === "upper") {
    if (round >= depth) return "Финал верхней сетки";
    if (round === depth - 1) return "1/2 финала верхней сетки";
    if (round === depth - 2) return "1/4 финала верхней сетки";
    return `${round}-й круг верхней сетки`;
  }
  if (round === 2 * depth - 2) return "Финал нижней сетки";
  return `${round}-й круг нижней сетки`;
}

/**
 * План двойной олимпийской системы.
 *
 * Верхняя сетка — обычное выбывание. Проигравший в ней уходит в нижнюю и
 * получает второй шанс: выбывает только после второго поражения. Победитель
 * нижней встречается с победителем верхней в гранд-финале. Если нижний выиграл
 * первый финал, у обоих по одному поражению — играется решающая встреча.
 *
 * Свободные места (когда участников меньше степени двойки) проходят дальше без
 * встречи и не дают проигравшего. Встречи заводятся только тогда, когда известны
 * оба участника; схема при этом показывает все круги.
 */
export function doubleEliminationPlan(
  entries: DrawnEntrant[],
  existing: ExistingBracketMatch[] = [],
): DoublePlan {
  const list = [...entries].sort((a, b) => (a.seed || 999) - (b.seed || 999));
  const plan: DoublePlan = { size: 0, matches: [], rounds: [], places: new Map() };
  const count = list.length;
  if (count < 2) return plan;

  const size = bracketSize(count);
  const depth = Math.round(Math.log2(size));
  plan.size = size;
  const ids = list.map((entry) => entry.id);
  const seats = bracketSeatOrder(size);
  const seatSlot = (seat: number): DoubleSlot => {
    const seed = seats[seat - 1] ?? 0;
    return seed >= 1 && seed <= count ? doublePlayer(ids[seed - 1]) : DOUBLE_EMPTY;
  };

  // Встречи из базы: счёт учитываем, только если пара та же.
  const stored = new Map<string, ExistingBracketMatch>();
  for (const match of existing) {
    const section: DoubleSection =
      match.group_no === DOUBLE_SECTION_NO.lower
        ? "lower"
        : match.group_no === DOUBLE_SECTION_NO.final
          ? "final"
          : "upper";
    stored.set(`${section}:${match.round}:${match.slot}`, match);
  }

  const outcomes = new Map<string, { winner: DoubleSlot; loser: DoubleSlot }>();
  const matches = plan.matches;

  function outcome(section: DoubleSection, round: number, slot: number) {
    const key = `${section}:${round}:${slot}`;
    const cached = outcomes.get(key);
    if (cached) return cached;
    const [a, b] = inputs(section, round, slot);
    let result: { winner: DoubleSlot; loser: DoubleSlot };
    if (a.kind === "empty" && b.kind === "empty") {
      result = { winner: DOUBLE_EMPTY, loser: DOUBLE_EMPTY };
    } else if (a.kind === "empty") {
      // Свободный проход: соперника нет, значит и проигравшего нет.
      result = { winner: b, loser: DOUBLE_EMPTY };
    } else if (b.kind === "empty") {
      result = { winner: a, loser: DOUBLE_EMPTY };
    } else if (a.kind === "player" && b.kind === "player") {
      matches.push({ section, round, slot, a: a.id, b: b.id, number: 0 });
      const row = stored.get(key);
      const same = row && row.a === a.id && row.b === b.id;
      if (same && row.sets_a !== null && row.sets_b !== null && row.sets_a !== row.sets_b) {
        const winner = row.sets_a > row.sets_b ? a.id : b.id;
        result = {
          winner: doublePlayer(winner),
          loser: doublePlayer(winner === a.id ? b.id : a.id),
        };
      } else {
        result = { winner: DOUBLE_PENDING, loser: DOUBLE_PENDING };
      }
    } else {
      // Один из участников ещё не определился — встречу пока не заводим.
      result = { winner: DOUBLE_PENDING, loser: DOUBLE_PENDING };
    }
    outcomes.set(key, result);
    return result;
  }

  function inputs(section: DoubleSection, round: number, slot: number): [DoubleSlot, DoubleSlot] {
    if (section === "upper") {
      if (round === 1) return [seatSlot(slot * 2 - 1), seatSlot(slot * 2)];
      return [
        outcome("upper", round - 1, slot * 2 - 1).winner,
        outcome("upper", round - 1, slot * 2).winner,
      ];
    }
    if (section === "lower") {
      if (round === 1) {
        return [outcome("upper", 1, slot * 2 - 1).loser, outcome("upper", 1, slot * 2).loser];
      }
      if (round % 2 === 1) {
        return [
          outcome("lower", round - 1, slot * 2 - 1).winner,
          outcome("lower", round - 1, slot * 2).winner,
        ];
      }
      return [
        outcome("lower", round - 1, slot).winner,
        outcome("upper", round / 2 + 1, slot).loser,
      ];
    }
    if (round === 1) {
      return [outcome("upper", depth, 1).winner, outcome("lower", 2 * depth - 2, 1).winner];
    }
    // Решающая встреча нужна, только если первый финал выиграл нижний.
    const first = outcome("final", 1, 1);
    const fromLower = outcome("lower", 2 * depth - 2, 1).winner;
    if (
      first.winner.kind === "player" &&
      first.loser.kind === "player" &&
      fromLower.kind === "player" &&
      first.winner.id === fromLower.id
    ) {
      return [doublePlayer(first.winner.id), doublePlayer(first.loser.id)];
    }
    return [DOUBLE_EMPTY, DOUBLE_EMPTY];
  }

  // Считаем всю схему: пустые места тоже, иначе не узнать, кто выбыл.
  const lowerRounds = depth >= 2 ? 2 * (depth - 1) : 0;
  for (let round = 1; round <= depth; round += 1) {
    for (let slot = 1; slot <= size >> round; slot += 1) outcome("upper", round, slot);
  }
  const eliminatedAt = new Map<string, number>();
  for (let round = 1; round <= lowerRounds; round += 1) {
    for (let slot = 1; slot <= doubleLowerMatches(size, round); slot += 1) {
      const node = outcome("lower", round, slot);
      if (node.loser.kind === "player") eliminatedAt.set(node.loser.id, round);
    }
  }

  let champion: string | null = null;
  let runnerUp: string | null = null;
  if (depth >= 2) {
    for (const round of [1, 2]) {
      const node = outcome("final", round, 1);
      if (node.winner.kind === "player" && node.loser.kind === "player") {
        champion = node.winner.id;
        runnerUp = node.loser.id;
      }
    }
  } else {
    const node = outcome("upper", 1, 1);
    if (node.winner.kind === "player" && node.loser.kind === "player") {
      champion = node.winner.id;
      runnerUp = node.loser.id;
    }
  }

  if (champion && runnerUp) {
    plan.places.set(champion, 1);
    plan.places.set(runnerUp, 2);
    // Кто выбыл позже, тот и выше. В одном круге выбывают сразу двое — места делятся.
    const groups = new Map<number, string[]>();
    for (const [id, round] of eliminatedAt) {
      if (id === champion || id === runnerUp) continue;
      const group = groups.get(round) ?? [];
      group.push(id);
      groups.set(round, group);
    }
    let place = 3;
    for (const round of [...groups.keys()].sort((a, b) => b - a)) {
      const group = groups.get(round) ?? [];
      for (const id of group) plan.places.set(id, place);
      place += group.length;
    }
  }

  // Порядок игры: круг верхней, затем круги нижней, которые он открывает.
  const order = doubleWaveList(depth);
  const stageOf = new Map<string, number>();
  order.forEach(([section, round], index) => stageOf.set(`${section}:${round}`, index));
  matches.sort(
    (a, b) =>
      (stageOf.get(`${a.section}:${a.round}`) ?? 0) -
        (stageOf.get(`${b.section}:${b.round}`) ?? 0) || a.slot - b.slot,
  );
  matches.forEach((match, index) => {
    match.number = index + 1;
  });

  const hasReset = matches.some((match) => match.section === "final" && match.round === 2);
  order.forEach(([section, round], index) => {
    if (section === "final" && round === 2 && !hasReset) return;
    const total =
      section === "upper"
        ? size >> round
        : section === "lower"
          ? doubleLowerMatches(size, round)
          : 1;
    plan.rounds.push({
      section,
      round,
      matches: total,
      order: index + 1,
      label: doubleRoundLabel(section, round, depth),
    });
  });

  return plan;
}

// ---------------------------------------------------------------- расписание

/**
 * Волны двойной сетки в порядке игры: пары «часть сетки, круг».
 *
 * Это тот же список, из которого получается `rounds[].order` в плане. Он
 * нужен там, где плана под рукой нет: в базе у встречи есть только часть
 * сетки и номер круга, а номера у верхней и нижней повторяются.
 */
export function doubleWaveList(depth: number): Array<[DoubleSection, number]> {
  const order: Array<[DoubleSection, number]> = [];
  for (let round = 1; round <= depth; round += 1) {
    order.push(["upper", round]);
    if (depth < 2) continue;
    if (round === 1) order.push(["lower", 1]);
    else if (round < depth) {
      order.push(["lower", 2 * round - 2]);
      order.push(["lower", 2 * round - 1]);
    } else {
      order.push(["lower", 2 * depth - 2]);
    }
  }
  if (depth >= 2) {
    order.push(["final", 1]);
    order.push(["final", 2]);
  }
  return order;
}

/** Встреча для раскладки: где она стоит в сетке и кто играет. */
export interface ScheduleMatchInput {
  id: string;
  /** Разряд: волны разных разрядов идут параллельно. */
  event: string;
  /** Этап: внутри разряда этапы идут один за другим. */
  stage: string;
  kind: "groups" | "bracket";
  /** Формат сетки: `double` — двойная система. */
  format?: string | null;
  /** Размер верхней сетки двойной системы. */
  size?: number | null;
  group_no: number | null;
  round: number;
  a: string;
  b: string;
}

type WaveShape = Pick<ScheduleMatchInput, "id" | "kind" | "format" | "size" | "group_no" | "round">;

/**
 * Номера волн внутри одного этапа, с 1.
 *
 * Волна — все встречи одного круга одной части сетки, в круговой — одного
 * круга одной группы. Двойную сетку считает `doubleWaveList`: номера кругов
 * у верхней и нижней повторяются, и простая сортировка их путает.
 */
export function stageWaveNumbers(matches: WaveShape[]): Map<string, number> {
  const result = new Map<string, number>();
  const first = matches[0];
  if (!first) return result;

  if (first.format === "double") {
    const upper = matches.filter((match) => (match.group_no ?? 1) === DOUBLE_SECTION_NO.upper);
    const depth =
      first.size && first.size >= 2
        ? Math.round(Math.log2(first.size))
        : Math.max(1, ...upper.map((match) => match.round));
    const spot = new Map(
      doubleWaveList(depth).map(([part, no], index) => [`${part}:${no}`, index + 1]),
    );
    for (const match of matches) {
      const no = match.group_no ?? DOUBLE_SECTION_NO.upper;
      const section: DoubleSection =
        no === DOUBLE_SECTION_NO.lower ? "lower" : no === DOUBLE_SECTION_NO.final ? "final" : "upper";
      // Незнакомый круг не теряем: ставим его после плана.
      result.set(match.id, spot.get(`${section}:${match.round}`) ?? 1000 + no * 100 + match.round);
    }
    return result;
  }

  // Круговой этап сначала идёт группами, сетка — кругами: в сетке первые
  // круги разных блоков мест играются вместе, в группах так нельзя.
  const groups = first.kind === "groups";
  const point = (match: WaveShape): [number, number] => {
    const no = match.group_no ?? 1;
    return groups ? [no, match.round] : [match.round, no];
  };
  const keys = new Map<string, [number, number]>();
  for (const match of matches) {
    const [a, b] = point(match);
    keys.set(`${a}:${b}`, [a, b]);
  }
  const sorted = [...keys.entries()].sort(
    (left, right) => left[1][0] - right[1][0] || left[1][1] - right[1][1],
  );
  const waveOf = new Map(sorted.map(([key], index) => [key, index + 1]));
  for (const match of matches) {
    result.set(match.id, waveOf.get(point(match).join(":")) ?? 1);
  }
  return result;
}

/** Место, которое уже занято другим разрядом: стол и отрезок времени. */
export interface ScheduleBusySlot {
  /** Начало чужой встречи: ГГГГ-ММ-ДДTЧЧ:ММ. */
  scheduled_at: string;
  /** Сколько минут эта встреча держит стол. */
  minutes: number;
  /** Номер стола. */
  table_no: number;
}

/** Настройки раскладки: день, окно времени, столы, встреча и отдых. */
export interface ScheduleSettings {
  /** День турнира: ГГГГ-ММ-ДД. */
  date: string;
  /** Начало первой волны: ЧЧ:ММ. */
  start: string;
  /** Конец дня: волна, которая не успевает до него, не ставится. */
  timeEnd: string;
  /** Сколько столов занято одновременно. */
  tables: number;
  /** Длительность встречи в минутах. */
  minutes: number;
  /** Отдых между волнами в минутах; 0 — волны вплотную. */
  restMinutes: number;
  /** Столы, уже занятые другими разрядами: раскладка их обойдёт. */
  busy?: ScheduleBusySlot[];
}

export interface SchedulePlacement {
  id: string;
  scheduled_at: string;
  table_no: number;
}

export interface ScheduleResult {
  placements: SchedulePlacement[];
  /** Встречи, которым не хватило дня. */
  unscheduled: string[];
  warnings: string[];
}

/**
 * Раскладывает встречи по волнам и столам.
 *
 * Волна занимает `ceil(встреч / столов) · минуты`: встречи внутри идут рядами
 * по столам. Между волнами — `restMinutes` отдыха. Волна, которая не успевает
 * до конца дня, не ставится: её встречи попадают в `unscheduled`.
 *
 * Модуль чистый: ни базы, ни сети, поэтому раскладку можно проверить тестом.
 */
export function planSchedule(matches: ScheduleMatchInput[], settings: ScheduleSettings): ScheduleResult {
  const result: ScheduleResult = { placements: [], unscheduled: [], warnings: [] };
  if (matches.length === 0) return result;

  // Этапы одного разряда идут по очереди, разные разряды — параллельно:
  // номер волны считается от начала своего разряда.
  const stagesByEvent = new Map<string, string[]>();
  for (const match of matches) {
    const stages = stagesByEvent.get(match.event) ?? [];
    if (!stages.includes(match.stage)) stages.push(match.stage);
    stagesByEvent.set(match.event, stages);
  }
  const waveOf = new Map<string, number>();
  for (const [event, stages] of stagesByEvent) {
    let offset = 0;
    for (const stage of stages) {
      const list = matches.filter((match) => match.event === event && match.stage === stage);
      const local = stageWaveNumbers(list);
      let last = 0;
      for (const match of list) {
        const wave = (local.get(match.id) ?? 1) + offset;
        waveOf.set(match.id, wave);
        if (wave > last) last = wave;
      }
      offset = last;
    }
  }

  const waves = new Map<number, ScheduleMatchInput[]>();
  for (const match of matches) {
    const wave = waveOf.get(match.id) ?? 1;
    const list = waves.get(wave) ?? [];
    list.push(match);
    waves.set(wave, list);
  }

  const start = parseClock(settings.start) ?? 600;
  const end = parseClock(settings.timeEnd) ?? 1439;
  const tables = Math.max(1, Math.floor(settings.tables));
  const minutes = Math.max(1, Math.round(settings.minutes));
  const rest = Math.max(0, Math.round(settings.restMinutes));

  // Занятые места на этот же день: стол и отрезок времени.
  const busy = new Map<number, Array<[number, number]>>();
  for (const slot of settings.busy ?? []) {
    const at = String(slot.scheduled_at ?? "");
    if (!at.startsWith(settings.date)) continue;
    const from = parseClock(at.slice(11, 16));
    if (from == null) continue;
    const length = Math.max(1, Math.round(slot.minutes || minutes));
    const list = busy.get(slot.table_no) ?? [];
    list.push([from, from + length]);
    busy.set(slot.table_no, list);
  }

  let ready = start;
  let closed = false;
  let shifted = 0;
  for (const wave of [...waves.keys()].sort((left, right) => left - right)) {
    const list = waves.get(wave) ?? [];
    const length = Math.ceil(list.length / tables) * minutes;
    // Если столы заняты другим разрядом, волна ждёт конца занятого отрезка:
    // не сдвигается на всю встречу и не дальше, чем нужно.
    let waveStart = ready;
    while (waveStart + length <= end) {
      let next = waveStart;
      for (let index = 0; index < list.length; index += 1) {
        const at = waveStart + Math.floor(index / tables) * minutes;
        for (const [from, to] of busy.get((index % tables) + 1) ?? []) {
          if (at < to && from < at + minutes) next = Math.max(next, to);
        }
      }
      if (next === waveStart) break;
      waveStart = next;
    }
    if (closed || waveStart + length > end) {
      closed = true;
      result.unscheduled.push(...list.map((match) => match.id));
      continue;
    }
    if (waveStart !== ready) shifted += 1;
    list.forEach((match, index) => {
      result.placements.push({
        id: match.id,
        scheduled_at: `${settings.date}T${formatClock(waveStart + Math.floor(index / tables) * minutes)}`,
        table_no: (index % tables) + 1,
      });
    });

    // Один спортсмен в двух разрядах может попасть в одну волну: считаем и
    // предупреждаем. Чинить это раскладка не берётся.
    const seen = new Set<string>();
    const twice = new Set<string>();
    for (const match of list) {
      for (const who of [match.a, match.b]) {
        if (!who) continue;
        if (seen.has(who)) twice.add(who);
        else seen.add(who);
      }
    }
    if (twice.size > 0) {
      result.warnings.push(
        `Волна ${wave}: у ${twice.size} ${twice.size === 1 ? "участника" : "участников"} две встречи.`,
      );
    }

    ready = waveStart + length + rest;
  }

  // Сдвиг виден в отчёте: иначе два разряда на одних столах выглядят
  // как ошибка раскладки.
  if (shifted > 0) {
    result.warnings.push(
      `Столы занимают другие разряды: ${shifted} ${shifted === 1 ? "волна сдвинута" : "волн сдвинуто"} позже.`,
    );
  }

  return result;
}
