import type { EventAdmin, EventBoardStage, EventEntrant, EventMatch, EventPlaceRow } from "@/lib/types";
import type { Row, Sheet, SheetData } from "write-excel-file/universal";
import { formatTime } from "@/lib/format";

/** Соревнование, к которому относится разряд: шапка протокола. */
export interface ProtocolTournament {
  title: string;
  held_on: string;
  venue: string;
  organizer: string;
}

export interface ProtocolData {
  tournament: ProtocolTournament;
  event: EventAdmin;
  entrants: EventEntrant[];
  stages: EventBoardStage[];
  places: EventPlaceRow[];
}

const HEADER = { fontWeight: "bold", backgroundColor: "#E8EEF5" } as const;

const COMPOSITION_COLUMNS = [
  { width: 6 },
  { width: 40 },
  { width: 12 },
  { width: 18 },
  { width: 28 },
  { width: 9 },
  { width: 10 },
];

const MATCH_COLUMNS = [
  { width: 22 },
  { width: 18 },
  { width: 18 },
  { width: 34 },
  { width: 9 },
  { width: 34 },
  { width: 7 },
  { width: 9 },
];

const PLACE_COLUMNS = [{ width: 8 }, { width: 40 }, { width: 10 }, { width: 12 }, { width: 24 }];

/** Счёт встречи словами: неявка показывается как w:0 или 0:w. */
export function matchScore(match: EventMatch): string {
  if (match.walkover_side === "a") return "0:w";
  if (match.walkover_side === "b") return "w:0";
  if (match.sets_a === null || match.sets_b === null) return "—";
  return `${match.sets_a}:${match.sets_b}`;
}

function roundLabel(match: EventMatch): string {
  return match.round_title || `${match.round}-й круг`;
}

/** Все встречи разряда в порядке игры: этап, группа, круг, номер. */
function orderedMatches(stages: EventBoardStage[]): Array<{ stage: string; group: string; match: EventMatch }> {
  return stages.flatMap((stage) =>
    stage.groups
      .flatMap((group) =>
        [...group.matches]
          .sort((a, b) => a.round - b.round || a.slot - b.slot)
          .map((match) => ({ stage: stage.title, group: group.title, match })),
      )
      .sort((a, b) => a.match.round - b.match.round || a.match.slot - b.match.slot),
  );
}

function text(value: string | number | null | undefined): string {
  return value === null || value === undefined ? "" : String(value);
}

function buildSheets(data: ProtocolData): Sheet<Blob>[] {
  const names = new Map(data.entrants.map((entrant) => [entrant.id, entrant.display_name]));
  const ordered = [...data.entrants].sort(
    (a, b) => (a.seed || 999) - (b.seed || 999) || a.display_name.localeCompare(b.display_name, "ru"),
  );

  const composition: SheetData = [
    [
      { value: "№", ...HEADER },
      { value: "Участник", ...HEADER },
      { value: "Год рождения", ...HEADER },
      { value: "Город", ...HEADER },
      { value: "Организация", ...HEADER },
      { value: "Посев", ...HEADER },
      { value: "Рейтинг", ...HEADER },
    ],
    ...ordered.map((entrant, index): Row => [
      { value: index + 1, type: Number, align: "left" },
      { value: entrant.display_name, type: String },
      entrant.birth_year ? { value: entrant.birth_year, type: Number, align: "left" } : null,
      entrant.city ? { value: entrant.city, type: String } : null,
      entrant.organization ? { value: entrant.organization, type: String } : null,
      entrant.seed ? { value: entrant.seed, type: Number, align: "left" } : null,
      { value: Math.round(entrant.rating_at_draw), type: Number, format: "0" },
    ]),
  ];

  const matches: SheetData = [
    [
      { value: "Этап", ...HEADER },
      { value: "Группа", ...HEADER },
      { value: "Круг", ...HEADER },
      { value: "Участник 1", ...HEADER },
      { value: "Счёт", ...HEADER },
      { value: "Участник 2", ...HEADER },
      { value: "Стол", ...HEADER },
      { value: "Время", ...HEADER },
    ],
    ...orderedMatches(data.stages).map(
      ({ stage, group, match }): Row => [
        { value: stage, type: String },
        { value: group, type: String },
        { value: roundLabel(match), type: String },
        { value: match.a_name || "—", type: String },
        { value: matchScore(match), type: String },
        { value: match.b_name || "—", type: String },
        match.table_no ? { value: match.table_no, type: Number, align: "left" } : null,
        { value: formatTime(match.scheduled_at), type: String },
      ],
    ),
  ];

  const places: SheetData = [
    [
      { value: "Место", ...HEADER },
      { value: "Участник", ...HEADER },
      { value: "Победы", ...HEADER },
      { value: "Поражения", ...HEADER },
      { value: "Откуда", ...HEADER },
    ],
    ...data.places.map(
      (place): Row => [
        { value: place.place, type: Number, align: "left" },
        { value: names.get(place.entrant_id) ?? "—", type: String },
        place.wins === undefined ? null : { value: place.wins, type: Number, align: "left" },
        place.losses === undefined ? null : { value: place.losses, type: Number, align: "left" },
        { value: place.note || "", type: String },
      ],
    ),
  ];

  const head = `${data.tournament.title} · ${data.event.title}`;
  const withHead = (title: string, table: SheetData): SheetData => [
    [{ value: head, fontWeight: "bold", fontSize: 13 }],
    [],
    ...table,
  ];

  return [
    { data: withHead("Состав", composition), sheet: "Состав", columns: COMPOSITION_COLUMNS, stickyRowsCount: 3 },
    { data: withHead("Встречи", matches), sheet: "Встречи", columns: MATCH_COLUMNS, stickyRowsCount: 3 },
    { data: withHead("Итоги", places), sheet: "Итоги", columns: PLACE_COLUMNS, stickyRowsCount: 3 },
  ];
}

/** Скачивает протокол разряда в .xlsx: состав, встречи и итоговые места. */
export async function downloadProtocolExcel(data: ProtocolData): Promise<void> {
  const { default: writeXlsxFile } = await import("write-excel-file/universal");
  const blob = await writeXlsxFile(buildSheets(data)).toBlob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `protokol-${data.event.ordinal || 1}.xlsx`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
