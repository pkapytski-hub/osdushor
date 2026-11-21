/** Тексты описаний, которые одинаково нужны серверной разметке и странице. */

const MONTHS_RU = [
  "января",
  "февраля",
  "марта",
  "апреля",
  "мая",
  "июня",
  "июля",
  "августа",
  "сентября",
  "октября",
  "ноября",
  "декабря",
];

/** Схлопывает пробелы и обрезает текст до длины, пригодной для description. */
export function plain(value: string, max = 300): string {
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

/** «2026-11-21» → «21 ноября 2026»; неразобранную дату возвращает как есть. */
export function longDate(value: string): string {
  const parts = value.split("-").map(Number);
  return parts.length === 3 && MONTHS_RU[parts[1] - 1] ? `${parts[2]} ${MONTHS_RU[parts[1] - 1]} ${parts[0]}` : value;
}

/** Заголовок страницы турнира: один и тот же текст в серверной разметке и в <Seo>. */
export function tournamentTitle(row: { title: string }): string {
  return `${row.title} — турнир по настольному теннису`;
}

/** Заголовок ненайденного турнира: одинаковый в серверном 404 и в <Seo>. */
export const TOURNAMENT_NOT_FOUND_TITLE = "Турнир не найден — Гродненская ОСДЮШОР";

/** Описание страницы турнира: примечание турнира или сборный текст из названия и даты. */
export function tournamentDescription(row: { title: string; held_on: string; notes: string | null }): string {
  return plain(
    row.notes ||
      `${row.title}: турнир по настольному теннису Гродненской ОСДЮШОР ${longDate(row.held_on)} года — сетки, результаты встреч и итоговые места.`,
  );
}
