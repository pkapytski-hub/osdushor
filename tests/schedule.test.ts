// Раскладка расписания: worker/lib/events.ts. Модуль чистый, база не нужна.
//
// Проверяем то, чего не видно в коде: волны идут в порядке игры, между ними
// ровно отдых, столы не заняты дважды, а не влезшее в день попадает в
// unscheduled. Отдельно сверяем порядок волн двойной сетки с rounds[].order.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DOUBLE_SECTION_NO,
  bracketMatchPlan,
  doubleEliminationPlan,
  doubleWaveList,
  groupMatchPlan,
  planSchedule,
  stageWaveNumbers,
  type DoublePlanMatch,
  type DrawnEntrant,
  type ScheduleMatchInput,
} from "../worker/lib/events.ts";

/** Состав по посеву: p1 — сильнейший. */
function field(count: number): DrawnEntrant[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index + 1}`,
    name: `Игрок ${index + 1}`,
    rating: 100 - index,
    group_no: 1,
    seed: index + 1,
  }));
}

const SETTINGS = {
  date: "2026-05-16",
  start: "10:00",
  timeEnd: "22:00",
  tables: 4,
  minutes: 15,
  restMinutes: 10,
};

/** Минуты от полуночи по «ГГГГ-ММ-ДДTЧЧ:ММ». */
function clock(value: string): number {
  const [hours, minutes] = value.split("T")[1].split(":").map(Number);
  return hours * 60 + minutes;
}

function doubleInputs(
  plan: { size: number; matches: DoublePlanMatch[] },
  event: string,
  stage: string,
  onlyReady = true,
): ScheduleMatchInput[] {
  return plan.matches
    .filter((match) => (onlyReady ? match.a && match.b : true))
    .map((match, index) => ({
      id: `${stage}-${index}`,
      event,
      stage,
      kind: "bracket" as const,
      format: "double",
      size: plan.size,
      group_no: DOUBLE_SECTION_NO[match.section],
      round: match.round,
      a: match.a,
      b: match.b,
    }));
}

function toInputs(
  plan: Array<{ a: string; b: string; group_no: number | null; round: number }>,
  options: { event: string; stage: string; kind: "groups" | "bracket" },
): ScheduleMatchInput[] {
  return plan
    .filter((match) => match.a && match.b)
    .map((match, index) => ({
      id: `${options.stage}-${index}`,
      event: options.event,
      stage: options.stage,
      kind: options.kind,
      group_no: match.group_no,
      round: match.round,
      a: match.a,
      b: match.b,
    }));
}

test("двойная сетка: волны идут в порядке плана, а не по номерам кругов", () => {
  const plan = doubleEliminationPlan(field(8));
  // Встречи строим по схеме целиком: в плане пока есть только первый круг,
  // а порядок волн нужен для всех кругов.
  const inputs: ScheduleMatchInput[] = [];
  for (const round of plan.rounds) {
    for (let slot = 1; slot <= round.matches; slot += 1) {
      inputs.push({
        id: `s1-${round.order}-${slot}`,
        event: "e1",
        stage: "s1",
        kind: "bracket",
        format: "double",
        size: plan.size,
        group_no: DOUBLE_SECTION_NO[round.section],
        round: round.round,
        a: "",
        b: "",
      });
    }
  }
  const waves = stageWaveNumbers(inputs);
  const order = new Map(
    plan.rounds.map((round) => [`${DOUBLE_SECTION_NO[round.section]}:${round.round}`, round.order]),
  );

  for (const match of inputs) {
    const key = `${match.group_no}:${match.round}`;
    assert.equal(waves.get(match.id), order.get(key), `волна встречи ${key} не совпала с rounds[].order`);
  }

  // Сортировка по части сетки и кругу дала бы другой порядок: круги нижней
  // сетки встали бы после верхних, хотя нижний круг 2 играется до верхнего 3.
  const byWave = [...inputs].sort((left, right) => (waves.get(left.id) ?? 0) - (waves.get(right.id) ?? 0));
  const byNumbers = [...inputs].sort(
    (left, right) => (left.group_no ?? 0) - (right.group_no ?? 0) || left.round - right.round,
  );
  assert.notDeepEqual(
    byNumbers.map((match) => match.id),
    byWave.map((match) => match.id),
  );

  assert.equal(doubleWaveList(3).length, 9, "у двойной сетки на восемь девять кругов вместе с решающей встречей");
  assert.equal(plan.rounds.length, 8, "без решающей встречи в плане восемь волн");
});

test("между волнами ровно отдых, столы внутри волны не повторяются", () => {
  const inputs = toInputs(groupMatchPlan(field(6)), { event: "e1", stage: "s1", kind: "groups" });
  const plan = planSchedule(inputs, SETTINGS);
  assert.equal(plan.unscheduled.length, 0);

  const at = new Map(plan.placements.map((slot) => [slot.id, slot]));
  const startOf = (round: number) => {
    const times = inputs
      .filter((match) => match.round === round)
      .map((match) => at.get(match.id)?.scheduled_at ?? "");
    assert.equal(new Set(times).size, 1, `встречи круга ${round} должны начинаться вместе`);
    return times[0];
  };

  assert.equal(startOf(1), "2026-05-16T10:00");
  assert.equal(startOf(2), "2026-05-16T10:25", "15 минут встречи и 10 отдыха");
  assert.equal(startOf(3), "2026-05-16T10:50");

  const byTime = new Map<string, number[]>();
  for (const slot of plan.placements) {
    const tables = byTime.get(slot.scheduled_at) ?? [];
    tables.push(slot.table_no);
    byTime.set(slot.scheduled_at, tables);
  }
  for (const [time, tables] of byTime) {
    assert.equal(new Set(tables).size, tables.length, `в ${time} один стол занят дважды`);
  }
});

test("волна с шестью встречами на двух столах идёт в три ряда", () => {
  // Одна волна — шесть встреч, а столов два: волна делится на три ряда по 15 мин.
  const inputs: ScheduleMatchInput[] = Array.from({ length: 6 }, (_, index) => ({
    id: `w1-${index}`,
    event: "e1",
    stage: "s1",
    kind: "groups" as const,
    group_no: 1,
    round: 1,
    a: `p${index * 2 + 1}`,
    b: `p${index * 2 + 2}`,
  }));
  // Вторая волна нужна, чтобы проверить отдых: он считается после всей волны,
  // то есть после последнего ряда, а не после первого.
  inputs.push(
    { id: "w2-0", event: "e1", stage: "s1", kind: "groups", group_no: 1, round: 2, a: "p1", b: "p3" },
    { id: "w2-1", event: "e1", stage: "s1", kind: "groups", group_no: 1, round: 2, a: "p2", b: "p4" },
  );

  const plan = planSchedule(inputs, { ...SETTINGS, tables: 2 });
  assert.equal(plan.unscheduled.length, 0);
  const at = new Map(plan.placements.map((slot) => [slot.id, slot]));
  const when = (id: string) => at.get(id)?.scheduled_at;

  assert.equal(when("w1-0"), "2026-05-16T10:00");
  assert.equal(when("w1-1"), "2026-05-16T10:00");
  assert.equal(when("w1-2"), "2026-05-16T10:15", "вторая половина волны начинается позже");
  assert.equal(when("w1-3"), "2026-05-16T10:15");
  assert.equal(when("w1-4"), "2026-05-16T10:30");
  assert.equal(when("w1-5"), "2026-05-16T10:30");

  // ceil(6 / 2) = 3 ряда по 15 мин, затем отдых 10 мин: 10:00 + 45 + 10 = 10:55.
  assert.equal(when("w2-0"), "2026-05-16T10:55");
  assert.equal(when("w2-1"), "2026-05-16T10:55");
});

test("без отдыха волны идут вплотную", () => {
  const inputs = toInputs(groupMatchPlan(field(6)), { event: "e1", stage: "s1", kind: "groups" });
  const plan = planSchedule(inputs, { ...SETTINGS, restMinutes: 0 });
  const starts = [...new Set(plan.placements.map((slot) => slot.scheduled_at))].sort();
  assert.deepEqual(starts, [
    "2026-05-16T10:00",
    "2026-05-16T10:15",
    "2026-05-16T10:30",
    "2026-05-16T10:45",
    "2026-05-16T11:00",
  ]);
});

test("волна, которая не влезает в день, остаётся без времени", () => {
  const inputs = toInputs(groupMatchPlan(field(6)), { event: "e1", stage: "s1", kind: "groups" });
  const plan = planSchedule(inputs, { ...SETTINGS, timeEnd: "10:30" });

  assert.equal(plan.placements.length, 3, "влезает только первый круг");
  assert.equal(plan.unscheduled.length, inputs.length - 3);
  for (const id of plan.unscheduled) {
    assert.equal(id.startsWith("s1-"), true);
  }
});

test("спортсмен в двух разрядах получает предупреждение", () => {
  const inputs: ScheduleMatchInput[] = [
    { id: "a", event: "e1", stage: "s1", kind: "groups", group_no: 1, round: 1, a: "p1", b: "p2" },
    { id: "b", event: "e2", stage: "s2", kind: "groups", group_no: 1, round: 1, a: "p1", b: "p3" },
  ];
  const plan = planSchedule(inputs, SETTINGS);
  assert.equal(plan.warnings.length, 1);
  assert.match(plan.warnings[0], /две встречи/);
});

test("на реальных планах у каждого спортсмена перерыв не меньше отдыха", () => {
  const double = doubleEliminationPlan(field(8));
  const scenarios: Array<[string, ScheduleMatchInput[]]> = [
    ["круговая", toInputs(groupMatchPlan(field(6)), { event: "e1", stage: "s1", kind: "groups" })],
    ["олимпийская", toInputs(bracketMatchPlan(field(8), []), { event: "e2", stage: "s2", kind: "bracket" })],
    ["двойная", doubleInputs(double, "e3", "s3")],
    [
      "группы и плей-офф",
      [
        ...toInputs(groupMatchPlan(field(6)), { event: "e4", stage: "s4", kind: "groups" }),
        ...toInputs(bracketMatchPlan(field(6), []), { event: "e4", stage: "s5", kind: "bracket" }),
      ],
    ],
  ];

  for (const [title, inputs] of scenarios) {
    assert.ok(inputs.length > 0, `${title}: нет встреч для проверки`);
    const plan = planSchedule(inputs, SETTINGS);
    assert.equal(plan.unscheduled.length, 0, `${title}: всё должно влезть в день`);

    const at = new Map(plan.placements.map((slot) => [slot.id, slot]));
    const spans = new Map<string, Array<[number, number]>>();
    for (const match of inputs) {
      const placement = at.get(match.id);
      assert.ok(placement, `${title}: у встречи ${match.id} нет времени`);
      const start = clock(placement.scheduled_at);
      for (const who of [match.a, match.b]) {
        const list = spans.get(who) ?? [];
        list.push([start, start + SETTINGS.minutes]);
        spans.set(who, list);
      }
    }

    for (const [who, list] of spans) {
      list.sort((left, right) => left[0] - right[0]);
      for (let index = 1; index < list.length; index += 1) {
        const gap = list[index][0] - list[index - 1][1];
        assert.ok(
          gap >= SETTINGS.restMinutes,
          `${title}: ${who} играет две встречи с перерывом ${gap} мин`,
        );
      }
    }
  }
});

test("встречи не встают на столы, занятые другим разрядом", () => {
  const first = toInputs(groupMatchPlan(field(4)), { event: "e1", stage: "s1", kind: "groups" });
  const planA = planSchedule(first, { ...SETTINGS, tables: 2 });
  assert.equal(planA.unscheduled.length, 0);
  const busy = planA.placements.map((slot) => ({
    scheduled_at: slot.scheduled_at,
    minutes: SETTINGS.minutes,
    table_no: slot.table_no,
  }));

  // Второй разряд в то же время на тех же столах, но с другими участниками.
  const second = toInputs(groupMatchPlan(field(4)), { event: "e2", stage: "s2", kind: "groups" }).map(
    (match) => ({ ...match, a: `x${match.a}`, b: `x${match.b}` }),
  );
  const planB = planSchedule(second, { ...SETTINGS, tables: 2, busy });

  assert.equal(planB.unscheduled.length, 0, "после сдвига всё должно поместиться");
  const taken = new Set(planA.placements.map((slot) => `${slot.scheduled_at}#${slot.table_no}`));
  for (const slot of planB.placements) {
    assert.equal(
      taken.has(`${slot.scheduled_at}#${slot.table_no}`),
      false,
      `стол ${slot.table_no} в ${slot.scheduled_at} занят другим разрядом`,
    );
  }
  const firstStart = planB.placements.find((slot) => slot.id === "s2-0")?.scheduled_at;
  assert.notEqual(firstStart, "2026-05-16T10:00", "первая волна сдвинулась с занятого времени");
  assert.ok(
    planB.warnings.some((warning) => warning.includes("другие разряды")),
    "в отчёте есть предупреждение про занятые столы",
  );
});

test("сдвиг только до конца занятого отрезка", () => {
  const inputs = toInputs(groupMatchPlan(field(4)), { event: "e1", stage: "s1", kind: "groups" });
  // Чужой стол занят 10:00–10:35: волна ждёт его конца, а не сетки по 15 минут.
  const plan = planSchedule(inputs, {
    ...SETTINGS,
    tables: 1,
    busy: [{ scheduled_at: "2026-05-16T10:00", minutes: 35, table_no: 1 }],
  });

  assert.equal(plan.unscheduled.length, 0);
  const first = plan.placements.find((slot) => slot.id === "s1-0");
  assert.equal(first?.scheduled_at, "2026-05-16T10:35", "волна ждёт только занятое время");
});
