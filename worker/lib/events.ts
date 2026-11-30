// Движок соревнований на таблицах event_*: посев, жеребьёвка по группам,
// встречи, таблицы, сетка и итоговые места.
//
// Модуль чистый: ни базы, ни сети. Его же использует панель для предпросмотра
// жеребьёвки. Встречи считаются по выигранным партиям (sets_a / sets_b),
// места — по правилам из worker/lib/tournament.ts.

import { finalGroupSizes } from "./stages";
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
  place_from: number;
  place_to: number;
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
      "groups_final_groups",
      "Группы + финальные группы",
      `${groupsWord(groupCount)} ${groupSizePhrase(groupSizeMin, groupSizeMax)}, из каждой выходят ${advance}; дальше ${groupsWord(finalGroupCount)} ${groupSizePhrase(finalSizeMin, finalSizeMax)}.`,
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
