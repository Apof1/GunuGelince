// app/ klasörünü dist/app/ içine derler. Tek paket, harici istek yok.
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
import { UYGULAMA_ADI } from "../shared/metin.ts";

/** Yeni klonda kendi ayarın yok: yerel deneme ve testler örnekle çalışır. Yayından önce içini doldur (docs/YAYIN.md). */
function ayarlariHazirla() {
  for (const w of ["web", "kasa"]) if (!existsSync(`workers/${w}/wrangler.jsonc`)) copyFileSync(`workers/${w}/wrangler.example.jsonc`, `workers/${w}/wrangler.jsonc`);
}

export async function derle(): Promise<void> {
  ayarlariHazirla();
  mkdirSync("dist/app", { recursive: true });
  cpSync("app/public", "dist/app", { recursive: true });
  for (const f of ["index.html", "manifest.webmanifest"]) writeFileSync(`dist/app/${f}`, readFileSync(`dist/app/${f}`, "utf8").replaceAll("%AD%", UYGULAMA_ADI));
  await build({
    entryPoints: { app: "app/main.ts", sw: "app/sw.ts" },
    outdir: "dist/app",
    bundle: true,
    minify: true,
    format: "esm",
    target: ["safari16.4", "chrome120", "firefox120"],
    logLevel: "warning",
  });
}

if (import.meta.main) {
  rmSync("dist/app", { recursive: true, force: true });
  await derle();
}
