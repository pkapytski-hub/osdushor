/**
 * Переставляет куски дампа так, чтобы файл разворачивался с первого раза.
 *
 * `wrangler d1 export` пишет таблицы в порядке sqlite_master и сразу после
 * CREATE TABLE кладёт строки этой таблицы. Из-за этого `sessions` со ссылкой на
 * `staff` вставляется раньше, чем создана `staff`, и восстановление падает с
 * «no such table». PRAGMA не спасает: `wrangler d1 execute` выполняет каждый
 * оператор отдельно, поэтому настройки соединения между операторами не живут.
 *
 * Поэтому куски ставятся по зависимостям: сначала родители (кого указывают в
 * REFERENCES), потом дети. Индексы и прочие объекты — в конце.
 */
const CREATE_TABLE = /^CREATE TABLE\s+(?:IF NOT EXISTS\s+)?["'`]?([A-Za-z0-9_]+)["'`]?\s*\(/;
const SECONDARY = /^CREATE\s+(?:UNIQUE\s+)?(?:INDEX|VIEW|TRIGGER)\s/;
const REFERENCE = /REFERENCES\s+["'`]?([A-Za-z0-9_]+)["'`]?/gi;

export function orderForRestore(text) {
  const head = [];
  const tail = [];
  const sections = [];
  let current = null;
  let inTail = false;

  for (const line of text.split("\n")) {
    if (!inTail && SECONDARY.test(line)) {
      inTail = true;
      current = null;
    }
    if (inTail) {
      tail.push(line);
      continue;
    }
    const created = CREATE_TABLE.exec(line);
    if (created) {
      current = { name: created[1], lines: [line] };
      sections.push(current);
    } else if (current) {
      // Строки и прочее тело таблицы едут вместе с её CREATE.
      current.lines.push(line);
    } else {
      head.push(line);
    }
  }

  const byName = new Map(sections.map((section) => [section.name, section]));
  const ordered = [];
  const placed = new Set();
  // chain отсекает циклы внешних ключей: такие таблицы останутся в порядке
  // дампа, и выгрузка не зациклится.
  const place = (section, chain) => {
    if (placed.has(section.name) || chain.includes(section.name)) return;
    for (const match of section.lines.join("\n").matchAll(REFERENCE)) {
      const parent = byName.get(match[1]);
      if (parent && parent !== section) place(parent, [...chain, section.name]);
    }
    placed.add(section.name);
    ordered.push(section);
  };
  for (const section of sections) place(section, []);

  return [...head, ...ordered.flatMap((section) => section.lines), ...tail].join("\n");
}