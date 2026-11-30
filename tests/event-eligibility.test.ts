// Кого можно ставить в разряд: пол и год рождения. Правило одно и для выбора
// из базы, и для заведения нового спортсмена по списку имён.

import assert from "node:assert/strict";
import { test } from "node:test";

import { eligibilityProblem } from "../worker/lib/events.ts";

function event(
  over: Partial<{ gender: string; birth_year_from: number | null; birth_year_to: number | null }> = {},
) {
  return { gender: "m", birth_year_from: null, birth_year_to: null, ...over };
}

test("пол разряда: чужая девушка не проходит, пустой пол в карточке — проходит", () => {
  assert.equal(eligibilityProblem(event(), { gender: "f", birth_year: 2010 }), "не подходит по полу");
  assert.equal(eligibilityProblem(event(), { gender: "m", birth_year: 2010 }), null);
  assert.equal(eligibilityProblem(event(), { gender: "", birth_year: 2010 }), null);
  assert.equal(eligibilityProblem(event({ gender: "mixed" }), { gender: "f", birth_year: 2010 }), null);
});

test("год разряда: без года в карточке не берём, границы соблюдаем", () => {
  const bounded = event({ birth_year_from: 2008, birth_year_to: 2010 });
  assert.equal(eligibilityProblem(bounded, { gender: "m", birth_year: 2011 }), "младше разряда");
  assert.equal(eligibilityProblem(bounded, { gender: "m", birth_year: 2007 }), "старше разряда");
  assert.equal(eligibilityProblem(bounded, { gender: "m", birth_year: 2009 }), null);
  assert.equal(eligibilityProblem(bounded, { gender: "m", birth_year: null }), "неизвестен год рождения");
  // Без границ год не обязателен: архивные карточки часто без него.
  assert.equal(eligibilityProblem(event(), { gender: "m", birth_year: null }), null);
});
