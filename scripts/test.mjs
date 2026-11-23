// Тесты воркера: исходники используют импорты без расширений, поэтому Node
// не может выполнить их напрямую. Собираем тесты esbuild (он уже в проекте) в
// один временный файл и отдаём встроенному node --test.
import { build } from "esbuild";
import { rm, mkdir } from "node:fs/promises";
import { spawn } from "node:child_process";
import { globSync } from "node:fs";

const OUT = ".test-build";

const entries = globSync("tests/**/*.test.ts").map((file) => file.split("\\").join("/"));
if (entries.length === 0) {
  console.error("Не найдено ни одного файла tests/**/*.test.ts");
  process.exit(1);
}

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

await build({
  entryPoints: entries,
  outdir: OUT,
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node22",
  outExtension: { ".js": ".mjs" },
  external: ["node:*"],
  logLevel: "warning",
});

const child = spawn(process.execPath, ["--test", `${OUT}/**/*.mjs`], { stdio: "inherit" });
child.on("exit", async (code) => {
  await rm(OUT, { recursive: true, force: true });
  process.exit(code ?? 1);
});
