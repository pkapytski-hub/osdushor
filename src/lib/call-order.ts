/**
 * Очередь вызова встреч.
 *
 * Правило: встреча встаёт в очередь, когда оба участника свободны. Спортсмен
 * занят, пока его встреча вызвана на стол, а счёт не вписан. Волны остаются:
 * в одной волне участник играет не больше одной встречи, поэтому отдых
 * получается сам, без слежения за каждым игроком.
 */

export interface CallQueueMatch {
  id: string;
  entrant_a: string | null;
  entrant_b: string | null;
  sets_a: number | null;
  sets_b: number | null;
  called_at: string | null;
}

export interface CallQueue<T extends CallQueueMatch> {
  /** Вызваны на стол, счёта пока нет: играют сейчас. */
  onTable: T[];
  /** Очередь: волна за волной, свободные участники первыми. */
  queue: T[];
  /** Счёт вписан — встреча закрыта. */
  played: T[];
}

const isPlayed = (match: CallQueueMatch) => match.sets_a !== null && match.sets_b !== null;

/** Ключ участника: у пары без соперника (сетка) остаётся своя встреча. */
const sideKey = (match: CallQueueMatch, side: "a" | "b") =>
  (side === "a" ? match.entrant_a : match.entrant_b) ?? `${match.id}:${side}`;

export function callQueue<T extends CallQueueMatch>(matches: T[]): CallQueue<T> {
  const played = matches.filter(isPlayed);
  const rest = matches.filter((match) => !isPlayed(match));
  const onTable = rest.filter((match) => match.called_at);
  const waiting = rest.filter((match) => !match.called_at);

  // Кто играет прямо сейчас: такого спортсмена нельзя вызывать в первой волне,
  // пока судья не впишет счёт. В следующих волнах он уже свободен.
  const busy = new Set<string>();
  for (const match of onTable) {
    busy.add(sideKey(match, "a"));
    busy.add(sideKey(match, "b"));
  }

  const queue: T[] = [];
  let pool = [...waiting];
  let wave = 0;
  while (pool.length > 0) {
    wave += 1;
    const used = new Set<string>();
    const blocked: T[] = [];
    for (const match of pool) {
      const a = sideKey(match, "a");
      const b = sideKey(match, "b");
      const stillPlaying = wave === 1 && (busy.has(a) || busy.has(b));
      if (stillPlaying || used.has(a) || used.has(b)) {
        blocked.push(match);
        continue;
      }
      used.add(a);
      used.add(b);
      queue.push(match);
    }
    // Первая волна могла не взять ни одной встречи: все участники на столе.
    // Это не тупик — их очередь придёт во второй волне.
    if (blocked.length === pool.length && wave > 1) {
      queue.push(...blocked);
      break;
    }
    pool = blocked;
  }

  return { onTable, queue, played };
}
