// Справочник схем проведения соревнований — как в программе Tournament Manager
// (RTTF). Схема задаёт последовательность этапов; параметры этапов повторяют
// PredefinedSchemas.xml: Type=Group|Bracket, MaxGroupCount, MaxPlayerCount,
// BuildingMode, SequenceMethod, SubStages.
//
// Названия и порядок этапов держим простыми: у схемы не больше двух этапов,
// а всё, что относится к подсчёту, живёт в worker/lib/stages.ts.

/** Семь схем, которые программа предлагает в «Экспорте результатов». */
export type SchemeId =
  | "round_robin"
  | "round_robin_2"
  | "bracket"
  | "bracket_split_gender"
  | "groups"
  | "groups_bracket"
  | "groups_two_finals"
  | "groups_final_groups"
  | "groups_cross";

export type StageKind = "groups" | "bracket";

export interface SchemeStage {
  kind: StageKind;
  /** Заголовок этапа в интерфейсе и протоколе. */
  title: string;
  /** Группы: 1 — каждый с каждым один раз, 2 — в два круга. */
  rounds: 1 | 2;
  /** Группы: сколько человек в группе; 0 — все участники в одной группе. */
  groupSize: number;
  /** Группы: сколько человек выходит из каждой группы на следующий этап. */
  advance: number;
  /** Сетка: 1 — одна сетка, 2 — финал А и финал Б. У финальных групп — сколько их. */
  finals: number;
  /** Сетка: доигрываются ли все места (олимпийская система). */
  allPlaces: boolean;
  /** Сетка: участники делятся на отдельные сетки по полу. */
  splitByGender?: boolean;
  /** Групповой этап, который играют вышедшие: заголовок «Финал А», «Финал Б». */
  finalGroups?: boolean;
  /**
   * Стыковые матчи: второй этап — группы по равным местам. Первые места
   * первого этапа играют между собой, вторые — между собой и так далее.
   */
  cross?: boolean;
}

export interface Scheme {
  id: SchemeId;
  title: string;
  /** Короткая подпись для карточки выбора. */
  short: string;
  description: string;
  /** Как выглядят этапы: «Группы → сетка». */
  flow: string;
  /** Жеребьёвка делит участников по полу: юноши и девушки играют отдельно. */
  splitByGender?: boolean;
  stages: SchemeStage[];
}

const groups = (options: {
  title: string;
  rounds?: 1 | 2;
  groupSize?: number;
  advance?: number;
  /** У финальных групп — их число; у первого этапа — сколько их будет. */
  finals?: number;
  finalGroups?: boolean;
  cross?: boolean;
}): SchemeStage => ({
  kind: "groups",
  title: options.title,
  rounds: options.rounds ?? 1,
  groupSize: options.groupSize ?? 6,
  advance: options.advance ?? 0,
  finals: options.finals ?? 1,
  allPlaces: false,
  finalGroups: options.finalGroups,
  cross: options.cross,
});

const bracket = (options: {
  title: string;
  finals?: 1 | 2;
  allPlaces?: boolean;
  splitByGender?: boolean;
}): SchemeStage => ({
  kind: "bracket",
  title: options.title,
  rounds: 1,
  groupSize: 0,
  advance: 0,
  finals: options.finals ?? 1,
  allPlaces: options.allPlaces ?? true,
  splitByGender: options.splitByGender,
});

export const SCHEMES: Scheme[] = [
  {
    id: "round_robin",
    title: "Круговая (каждый с каждым)",
    short: "Круговая",
    description:
      "Все участники в одной группе и играют каждый с каждым один раз. Места — по таблице группы: очки, затем личные встречи и партии.",
    flow: "Одна группа · один круг",
    stages: [groups({ title: "Круговая", groupSize: 0 })],
  },
  {
    id: "round_robin_2",
    title: "Круговая в 2 круга",
    short: "2 круга",
    description:
      "Каждая пара встречается дважды, второй круг — с переменой сторон. Места считаются по общей таблице, как в одном круге.",
    flow: "Одна группа · два круга",
    stages: [groups({ title: "Круговая в 2 круга", rounds: 2, groupSize: 0 })],
  },
  {
    id: "bracket",
    title: "Сетка (все места)",
    short: "Сетка",
    description:
      "Олимпийская система: проигравший не выбывает из турнира, а переходит в сетку за места пониже. Итоговое место получает каждый участник.",
    flow: "Сетка на вылет · все места",
    stages: [bracket({ title: "Сетка" })],
  },
  {
    id: "bracket_split_gender",
    title: "Сетка: юноши и девушки",
    short: "Сетка · юноши/девушки",
    description:
      "Один турнир и две отдельные сетки: юноши играют свою, девушки — свою. Внутри каждой сетки — олимпийская система со всеми местами.",
    flow: "Две сетки · юноши и девушки",
    splitByGender: true,
    stages: [bracket({ title: "Сетка", finals: 2, splitByGender: true })],
  },
  {
    id: "groups",
    title: "Группы 5–6",
    short: "Группы",
    description:
      "Участники делятся подряд по рейтингу: первая группа — сильнейшие, в каждой 5–6 человек, а при неровном числе — ровно, сколько получится (бывает и 4, и 7). Каждый играет с каждым в своей группе, места — по таблицам групп.",
    flow: "Только группы · один круг",
    stages: [groups({ title: "Группы", groupSize: 6 })],
  },
  {
    id: "groups_bracket",
    title: "Группы + Сетка",
    short: "Группы + сетка",
    description:
      "Группы по 5–6 человек (при неровном числе — ровно, сколько получится), из каждой выходят двое сильнейших. Они играют сетку на вылет за первые места, остальные места — по таблицам групп.",
    flow: "Группы → сетка",
    stages: [
      groups({ title: "Групповой этап", groupSize: 6, advance: 2 }),
      bracket({ title: "Сетка" }),
    ],
  },
  {
    id: "groups_final_groups",
    title: "Группы + финальные группы",
    short: "Финальные группы",
    description:
      "Группы по 5–6 человек (при неровном числе — ровно, сколько получится): все участники играют финальные группы. Первые места групп — финал А, следующие — финал Б. Сколько человек берёт один финал («выход из группы») и сколько финалов — выбираете при заведении. Если финалов меньше, чем мест в группах, остальные места — по таблицам групп.",
    flow: "Группы → финальные группы",
    stages: [
      // Число финальных групп хранится у первого этапа: второго этапа до
      // конца группового ещё нет, а настройка нужна сразу.
      groups({ title: "Групповой этап", groupSize: 6, advance: 2, finals: 2 }),
      groups({ title: "Финальные группы", groupSize: 0, finals: 2, finalGroups: true }),
    ],
  },
  {
    id: "groups_cross",
    title: "Группы + стыковые матчи",
    short: "Группы + стыковые",
    description:
      "Группы по 5–6 человек (при неровном числе — ровно, сколько получится): после групп каждый играет стыковой матч с тем, кто занял то же место в другой группе. Первые места разыгрывают первое, вторые — следующее и так далее. Если групп три и больше, стыковая группа играет в один круг. Все места разыграны.",
    flow: "Группы → стыковые матчи",
    stages: [
      groups({ title: "Групповой этап", groupSize: 6 }),
      groups({ title: "Стыковые матчи", groupSize: 0, cross: true }),
    ],
  },
  {
    id: "groups_two_finals",
    title: "Группы + два финала",
    short: "Два финала",
    description:
      "Группы по 5–6 человек (при неровном числе — ровно, сколько получится): двое сильнейших из каждой играют финал А, остальные — финал Б. В каждом финале сетка на вылет со всеми местами.",
    flow: "Группы → финал А и финал Б",
    stages: [
      groups({ title: "Групповой этап", groupSize: 6, advance: 2 }),
      bracket({ title: "Финалы", finals: 2 }),
    ],
  },
];

export const DEFAULT_SCHEME: SchemeId = "groups_bracket";

/** Размер группы выбирается у схем с групповым этапом: 5 или 6 человек. */
export const GROUP_SIZE_OPTIONS = [5, 6];

/** Сколько финальных групп можно выбрать у схемы «Группы + финальные группы». */
export const FINAL_GROUPS_OPTIONS = [1, 2, 3, 4];

/**
 * Есть ли в схеме групповой этап с настраиваемым размером группы. У круговой
 * схемы и у сетки размер группы не нужен.
 */
export function hasGroupSize(scheme: Scheme | null | undefined): boolean {
  return Boolean(scheme?.stages.some((stage) => stage.kind === "groups" && stage.groupSize > 0));
}

/** Есть ли в схеме второй этап группами — тогда выбирают выход и число финалов. */
export function hasFinalGroups(scheme: Scheme | null | undefined): boolean {
  return Boolean(scheme?.stages.some((stage) => stage.kind === "groups" && stage.finalGroups));
}

export function schemeById(id: string): Scheme | null {
  return SCHEMES.find((scheme) => scheme.id === id) ?? null;
}

/** Схема по старому формату турнира — для турниров, заведённых до конструктора. */
export function schemeForLegacyFormat(format: string): SchemeId {
  if (format === "olympic") return "bracket";
  if (format === "groups_playoff") return "groups_bracket";
  return "round_robin";
}

/**
 * Старый формат турнира для колонки tournaments.format: по ней работают
 * публичные страницы и прежний подсчёт рейтинга. Схема конструктора хранится
 * рядом в scheme_id и остаётся главной.
 */
export function legacyFormatForScheme(id: SchemeId): "round_robin" | "groups_playoff" | "olympic" {
  if (id === "bracket" || id === "bracket_split_gender") return "olympic";
  if (
    id === "groups_bracket" ||
    id === "groups_two_finals" ||
    id === "groups_final_groups" ||
    id === "groups_cross"
  ) {
    return "groups_playoff";
  }
  // «Группы 5–6» — тот же круговой подсчёт, только в нескольких группах:
  // старый формат round_robin остаётся для публичных страниц и запасного вида.
  return "round_robin";
}
