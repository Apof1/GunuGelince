// npm start: her şeyi bu bilgisayarda çalıştırır. Uydurma anahtar kullanır, internete hiçbir şey göndermez.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { UYGULAMA_ADI } from "../shared/metin.ts";
import { DENEME_TABLOLARI } from "../workers/kasa/deneme-tablo.ts";
import { derle } from "./derle.ts";
import { denemeAnahtari } from "./duzenek.ts";

const SITE = "http://localhost:8787";
const DEPO = ".wrangler/yerel";
const WEB = "workers/web/wrangler.jsonc";
const KASA = "workers/kasa/wrangler.deneme.jsonc";
const wrangler = (...a: string[]) => [process.execPath, ["node_modules/wrangler/bin/wrangler.js", ...a]] as const;
const uyu = (ms: number) => new Promise((r) => setTimeout(r, ms));

if (await fetch(SITE).then(() => true, () => false)) {
  console.error("8787 kapısı dolu: uygulama zaten açık olabilir. Önce onu kapat.");
  process.exit(1);
}
const gizli = "workers/kasa/.dev.vars";
if (!existsSync(gizli)) {
  const [k, v] = await Promise.all([denemeAnahtari(), denemeAnahtari()]);
  writeFileSync(gizli, `KASA_OZEL_ANAHTAR='${JSON.stringify(k)}'\nVAPID_OZEL_ANAHTAR='${JSON.stringify(v)}'\n`);
}
await derle();
for (const [ayar, vt] of [[WEB, "KIMLIK"], [KASA, "MEKTUPLAR"]] as const)
  execFileSync(...wrangler("d1", "migrations", "apply", vt, "--local", "--persist-to", DEPO, "-c", ayar), { stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, CI: "1" } });

const sunucu = spawn(
  ...wrangler("dev", "-c", WEB, "-c", KASA, "--port", "8787", "--persist-to", DEPO, "--var", `SITE_ADRESI:${SITE}`, "TURNSTILE_ACIK:", "--show-interactive-dev-session=false", "--log-level", "warn"),
  { stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, WRANGLER_HIDE_BANNER: "true" } },
);
sunucu.on("exit", (kod) => process.exit(kod ?? 0));
// Windows'ta kill() yalnızca dış süreci kapatır; wrangler'ın alt süreçleri açık kalmasın.
const kapat = () => (process.platform === "win32" ? spawn("taskkill", ["/pid", String(sunucu.pid), "/T", "/F"], { stdio: "ignore" }) : sunucu.kill());
process.on("SIGINT", kapat);
process.on("SIGTERM", kapat);
while (!(await fetch(SITE).then((r) => r.ok, () => false))) await uyu(300);

// wrangler dev'in yerel kapısı: D1 sorgusu ve cron tetikleme.
const ic = async (yol: string, govde: unknown) => {
  const r = await fetch(`${SITE}/cdn-cgi/local/explorer/api${yol}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(govde) });
  if (!r.ok) throw new Error(await r.text());
  return r.json() as Promise<any>;
};
const sql = (vt: string, s: string, params: unknown[] = []) => ic(`/d1/database/YAYINDA-DOLDUR-${vt}/raw`, { sql: s, params });

let sonPosta = 0;
const yeniPostalar = async () => {
  const r = await sql("MEKTUPLAR", `SELECT sira, kime, konu, metin FROM deneme_posta WHERE sira > ${sonPosta} ORDER BY sira`);
  for (const [sira, kime, konu, metin] of r.result[0].results.rows) {
    if (sonPosta >= 0) console.log(`\n--- E-posta (deneme, gerçekten gitmedi) ---\nKime: ${kime}\nKonu: ${konu}\n${metin}\n---`);
    sonPosta = sira;
  }
};

let kasaFarki = 0; // kasanın saati - gerçek saat
const saatYaz = async (ms: number | null) => {
  await sql("MEKTUPLAR", "DELETE FROM deneme_saat");
  if (ms !== null) await sql("MEKTUPLAR", `INSERT INTO deneme_saat VALUES (${ms}, ${Date.now()})`);
  kasaFarki = ms === null ? 0 : ms - Date.now();
  await ic("/local/scheduled?worker=gunu-gelince-kasa", { cron: "*/15 * * * *" });
  const yazi = new Date(Date.now() + kasaFarki).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", dateStyle: "long", timeStyle: "short" });
  console.log(`Kasanın saati: ${yazi}. Mühür ve bildirim turu çalıştı, sayfayı yenile.`);
};
const komutlar: Record<string, (x: string) => Promise<unknown>> = {
  async ileri(x) {
    if (!/^\d+$/.test(x)) return console.log("Örnek: ileri 5   (kasanın saatini 5 saat ileri alır)");
    await saatYaz(Date.now() + kasaFarki + Number(x) * 3_600_000);
  },
  async saat(x) {
    const gun = x.match(/^(\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}))?$/);
    if (!gun && x !== "bugun") return console.log("Örnek: saat 2044-06-15 09:00   ya da   saat bugun");
    await saatYaz(gun ? Date.parse(`${gun[1]}T${gun[2] ?? "09:00"}:00+03:00`) : null);
  },
  async cik() {
    kapat();
  },
};

for (const s of DENEME_TABLOLARI) await sql("MEKTUPLAR", s);
const eski = await sql("MEKTUPLAR", "SELECT ms - akar_ms FROM deneme_saat");
kasaFarki = eski.result[0].results.rows[0]?.[0] ?? 0;
sonPosta = (await sql("MEKTUPLAR", "SELECT coalesce(max(sira), 0) FROM deneme_posta")).result[0].results.rows[0][0];
console.log(`\n${UYGULAMA_ADI} açık: ${SITE}`);
console.log("E-postalar (kayıt kodu dahil) bu pencereye düşer. Herhangi bir uydurma adres yaz: ayse@deneme.example");
console.log("Komutlar:  ileri 5  (saat)  |  saat 2044-06-15 09:00  |  saat bugun  |  cik");
setInterval(() => yeniPostalar().catch(() => {}), 1000);
createInterface({ input: process.stdin }).on("line", (satir) => {
  const [ad = "", ...x] = satir.trim().split(" ");
  const k = Object.hasOwn(komutlar, ad) ? komutlar[ad] : undefined;
  if (!k) return void (ad && console.log("Bilmediğim komut:", ad));
  k(x.join(" ")).catch((e) => console.error("Olmadı:", e.message));
});
