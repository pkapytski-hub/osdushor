import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ChevronDown, Download, Search, Trophy, X } from "lucide-react";
import { toast } from "sonner";
import { Seo } from "@/components/Seo";
import { Field, Select } from "@/components/ui/Field";
import { PageHero } from "@/components/site/PageHero";
import { EmptyState, ErrorState, LoadingBlock } from "@/components/site/primitives";
import { api } from "@/lib/api";
import { downloadRatingExcel } from "@/lib/rating-export";
import { useAsync } from "@/hooks/useAsync";
import { cn, formatRating } from "@/lib/utils";

/** Подсветка призовых мест; у архивных спортсменов места нет (null). */
function isTopPlace(place: number | null): boolean {
  return typeof place === "number" && place <= 3;
}

/** Ссылки-фильтры по лигам: лига — это место в общем рейтинге школы. */
const LEAGUES = [
  { value: "", label: "Все" },
  { value: "1", label: "1 лига" },
  { value: "2", label: "2 лига" },
  { value: "3", label: "3 лига" },
];

export default function RatingPage() {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [year, setYear] = useState("");
  const [gender, setGender] = useState("");
  const [exporting, setExporting] = useState(false);
  const [params] = useSearchParams();
  const leagueParam = params.get("league") ?? "";
  const league = /^[123]$/.test(leagueParam) ? Number(leagueParam) : null;

  const leagueHref = (value: string): string => {
    const next = new URLSearchParams(params);
    if (value) next.set("league", value);
    else next.delete("league");
    const qs = next.toString();
    return qs ? `/reyting?${qs}` : "/reyting";
  };

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const rating = useAsync((signal) => api.public.rating({ q: query, year, gender }, signal), [query, year, gender]);
  const items = rating.data?.items ?? [];
  // Лигу фильтруем на месте: места и лиги в ответе сквозные по всему рейтингу.
  const visibleItems = league ? items.filter((item) => item.league === league) : items;

  // Выгружается то, что сейчас на экране: фильтры поиска, пола, года и лиги учитываются.
  const handleExport = async () => {
    if (visibleItems.length === 0 || exporting) return;
    setExporting(true);
    try {
      await downloadRatingExcel(visibleItems);
      toast.success("Рейтинг выгружен в Excel", {
        description: league ? `Только ${league} лига, один лист.` : "Отдельный лист на каждую лигу.",
      });
    } catch {
      toast.error("Не удалось подготовить файл", { description: "Попробуйте ещё раз или обновите страницу." });
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <Seo
        title="Рейтинг спортсменов — Гродненская ОСДЮШОР им. Ю. К. Культиясова"
        description="Текущий рейтинг воспитанников школы настольного тенниса в Гродно. Рейтинг пересчитывается после каждого турнира по результатам встреч."
        path="/reyting"
      />
      <PageHero
        label="Спортсмены"
        title="Рейтинг школы"
        description="Рейтинг обновляется после подведения итогов турнира. В расчёт идёт каждая встреча: чем сильнее соперник, тем больше очков можно получить за победу. В списке — спортсмены из рейтинга школы; те, кто давно не играет, перенесены в архив и не занимают места в лигах, но находятся через поиск."
        crumbs={[{ label: "Соревнования", to: "/turniry" }, { label: "Рейтинг" }]}
        compact
      >
        <Link to="/turniry" className="btn btn-light">
          Турниры и архив <Trophy size={15} aria-hidden="true" />
        </Link>
      </PageHero>

      <section className="section bg-white">
        <div className="container-site">
          <div className="flex flex-col gap-5 border-b border-navy-100 pb-6">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Фильтр по лиге">
              {LEAGUES.map((entry) => (
                <Link
                  key={entry.value || "all"}
                  to={leagueHref(entry.value)}
                  className={cn("chip", leagueParam === entry.value && "chip-active")}
                  aria-current={leagueParam === entry.value ? "page" : undefined}
                >
                  {entry.label}
                </Link>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <form
                className="flex min-w-0 flex-1 gap-2 sm:max-w-xl"
                onSubmit={(event) => {
                  event.preventDefault();
                  setQuery(search.trim());
                }}
                role="search"
              >
                <label htmlFor="rating-search" className="sr-only">Поиск спортсмена</label>
                <div className="relative flex-1">
                  <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-graphite-400" aria-hidden="true" />
                  <input
                    id="rating-search"
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Фамилия или имя"
                    className="field-input pl-10"
                  />
                  {search && (
                    <button
                      type="button"
                      className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center text-graphite-400 hover:text-navy-900"
                      onClick={() => setSearch("")}
                      aria-label="Очистить поиск"
                    >
                      <X size={15} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </form>
              <button
                type="button"
                className="btn btn-outline btn-sm whitespace-nowrap disabled:opacity-60"
                onClick={handleExport}
                disabled={exporting || visibleItems.length === 0}
                title={league ? `Только ${league} лига, один лист` : "Отдельный лист на каждую лигу"}
              >
                <Download size={15} aria-hidden="true" />
                {exporting ? "Готовим файл…" : "Скачать Excel"}
              </button>
            </div>
            <div className="flex flex-wrap items-start gap-4">
              <Field label="Пол" htmlFor="rating-gender" className="w-full sm:w-52">
                <div className="relative">
                  <Select id="rating-gender" value={gender} onChange={(event) => setGender(event.target.value)}>
                    <option value="">Все</option>
                    <option value="m">Мужской</option>
                    <option value="f">Женский</option>
                  </Select>
                  <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-graphite-400" aria-hidden="true" />
                </div>
              </Field>
              <Field
                label="Год рождения"
                htmlFor="rating-year"
                className="w-full sm:w-60"
                hint="Год означает возрастную группу: 2010 — это 2010 и моложе."
              >
                <div className="relative">
                  <Select id="rating-year" value={year} onChange={(event) => setYear(event.target.value)}>
                    <option value="">Все годы</option>
                    {(rating.data?.years ?? []).map((value) => (
                      <option key={value} value={String(value)}>
                        {value} и моложе
                      </option>
                    ))}
                  </Select>
                  <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-graphite-400" aria-hidden="true" />
                </div>
              </Field>
            </div>
          </div>

          <div className="mt-8">
            {rating.loading && <LoadingBlock rows={5} />}
            {rating.error && <ErrorState message={rating.error} onRetry={rating.reload} />}
            {!rating.loading && !rating.error && items.length === 0 && (
              <EmptyState
                icon={<Trophy size={22} aria-hidden="true" />}
                title="Рейтинг пока не сформирован"
                text="Таблица появится, когда администрация добавит спортсменов и проведёт первый турнир."
                action={<Link to="/turniry" className="btn btn-outline btn-sm">Перейти к турнирам</Link>}
              />
            )}
            {!rating.loading && !rating.error && items.length > 0 && visibleItems.length === 0 && (
              <p className="text-sm text-graphite-600">В этой лиге пока никого нет.</p>
            )}
            {visibleItems.length > 0 && (
              <>
                <div className="hidden overflow-x-auto border border-navy-100 md:block">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead className="bg-mist text-[10px] uppercase tracking-[0.14em] text-graphite-500">
                      <tr>
                        <th scope="col" className="w-20 px-4 py-3 font-medium">Место</th>
                        <th scope="col" className="px-4 py-3 font-medium">Спортсмен</th>
                        <th scope="col" className="px-4 py-3 text-right font-medium">Рейтинг</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-navy-100">
                      {visibleItems.map((item) => (
                        <tr key={item.id} className={cn("hover:bg-mist/50", isTopPlace(item.place) && "bg-mist/40")}>
                          <td className="px-4 py-3">
                            <span className={cn("font-display text-lg", item.place === 1 ? "text-accent-600" : "text-navy-900")}>
                              {item.place ?? "—"}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-medium text-navy-900">
                            <Link to={`/sportsmeny/${item.id}`} className="transition-colors hover:text-accent-600">
                              {item.full_name}
                            </Link>
                          </td>
                          <td className="px-4 py-3 text-right font-display text-base text-navy-900">
                            {formatRating(item.rating)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <ul className="divide-y divide-navy-100 border border-navy-100 md:hidden">
                  {visibleItems.map((item) => (
                    <li key={item.id} className="flex items-center gap-3 p-4">
                      <span className={cn("w-8 shrink-0 font-display text-lg", isTopPlace(item.place) ? "text-accent-600" : "text-graphite-500")}>
                        {item.place ?? "—"}
                      </span>
                      <div className="min-w-0 flex-1">
                        <Link to={`/sportsmeny/${item.id}`} className="block truncate font-medium text-navy-900 transition-colors hover:text-accent-600">
                          {item.full_name}
                        </Link>
                      </div>
                      <span className="font-display text-base text-navy-900">{formatRating(item.rating)}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-6 border-l-2 border-navy-300 bg-mist px-4 py-3 text-xs leading-relaxed text-graphite-600">
                  <p className="font-medium text-navy-900">Как считается рейтинг</p>
                  <p className="mt-1">
                    Разница считается как «рейтинг победителя − рейтинг проигравшего» на начало турнира.
                    Победа: (100 − разница) / 10 × коэффициент турнира. Поражение: (100 − разница) / 20 × коэффициент.
                    Если разница 100 и больше, встреча рейтинг не меняет. Итог — сумма по всем встречам, округлённая до 0,1.
                    Ноль — нижняя граница: даже если проиграны все встречи, рейтинг не опускается ниже нуля.
                  </p>
                  <p className="mt-2">
                    Спортсмен, впервые сыгравший турнир, сразу попадает в список рейтинга — с тем рейтингом,
                    который у него есть (у новичка это ноль). Архивный спортсмен остаётся в архиве и после турнира:
                    он находится поиском, но места в лигах не занимает.
                  </p>
                  <p className="mt-2">
                    На турнирах спортсмены делятся на лиги по месту в этом рейтинге: 1 лига — места 1–50,
                    2 лига — 51–70, 3 лига — с 71-го и ниже. Лига определяет только время игры:
                    1 лига обычно играет в 9:00, 2 и 3 — в 12:00. Группы на турнире набираются подряд
                    по рейтингу, без «змейки» и без разделения по лигам, поэтому спортсмены разных лиг
                    могут встретиться в одной группе.
                  </p>
                </div>
              </>
            )}
          </div>
        </div>
      </section>
    </>
  );
}
