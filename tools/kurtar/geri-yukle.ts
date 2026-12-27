// Veritabanı kaybolduysa, eski bir ana döndürüldüyse ya da satır bozulduysa: yedek dosyalarını kasanın "onarim" tablosuna koyan SQL'i üretir.
// Gerisini kasa yapar: damgayı doğrular, eksik ya da bozuk mektubu yerine koyar. Bu araç veritabanına yazmaz, uygulamayı OKU.md anlatır.
//   node tools/kurtar/geri-yukle.ts [klasör]            bildirim adreslerini yayındaki KIMLIK'ten okur
//   node tools/kurtar/geri-yukle.ts [klasör] --local    npm start'ın veritabanından
import { globSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { uuidMi, zarfOku } from "../../shared/bicim.ts";
import { anahtarNo } from "../../shared/kripto.ts";
import { klasor, sorgula, sqlYazi } from "./ortak.ts";

const PARCA = 50_000; // D1 tek ifadede en çok 100 KB alır, en uzun mektup bunu aşar

interface Mektup {
  dosya: string;
  yazan: string;
  id: string;
  anahtar: string;
  json: string;
}

/** Yalnızca bilinen alanlar, kasanın yazdığı sırayla; uymayan dosya null. */
async function mektupOku(dosya: string): Promise<Mektup | null> {
  let ham;
  try {
    ham = JSON.parse(readFileSync(join(klasor, dosya), "utf8"));
  } catch {
    return null;
  }
  const z = zarfOku(ham);
  const { muhurMs, damga } = ham ?? {};
  if (!z || !Number.isSafeInteger(muhurMs) || muhurMs <= 0 || typeof damga !== "string" || !/^[\w-]{43}$/.test(damga)) return null;
  if ((await anahtarNo(z.kasaAcik)) !== z.anahtarNo) return null;
  return { dosya, yazan: z.yazanId, id: z.mektupId, anahtar: z.anahtarNo, json: JSON.stringify({ ...z, muhurMs, damga }) };
}

/** Önceki denemeden kalan kaydın üstüne yazılır: bozuk kopya konduysa doğrusuyla yeniden çalıştırmak yeter. */
function sqlYap({ yazan, id, json }: Mektup): string[] {
  const [ilk, ...kalan] = json.match(new RegExp(`.{1,${PARCA}}`, "gsu"))!;
  const bu = `WHERE yazan_id = '${yazan}' AND id = '${id}'`;
  return [
    `INSERT INTO onarim (yazan_id, id, json, hazir) VALUES ('${yazan}', '${id}', ${sqlYazi(ilk!)}, 0) ON CONFLICT (yazan_id, id) DO UPDATE SET json = excluded.json, hazir = 0;`,
    ...kalan.map((p) => `UPDATE onarim SET json = json || ${sqlYazi(p)} ${bu};`),
    `UPDATE onarim SET hazir = 1 ${bu};`,
  ];
}

/** Bildirim adresleri yedekte yoktur, kimlik veritabanında vardır. O da yoksa null. */
async function adresler(): Promise<string[] | null> {
  const [uyeler] = await sorgula("web", "SELECT id, eposta FROM uye").catch(() => []);
  if (!uyeler?.every((x) => uuidMi(x.id) && typeof x.eposta === "string")) return null;
  // Kayıt yıldönümü bilinmiyor: yıllık posta bugünden bir yıl sonra başlar.
  return uyeler.map((x) => `INSERT INTO iletisim (uye_id, eposta, yillik) VALUES ('${x.id}', ${sqlYazi(x.eposta)}, date('now', '+1 year')) ON CONFLICT DO NOTHING;`);
}

const cikti = join(klasor, "geri-yukle.sql");
rmSync(cikti, { force: true }); // durursak önceki çalıştırmanın dosyası uygulanmasın

const mektuplar = new Map<string, Mektup>();
const anahtarlar = new Map<string, string[]>(); // numara -> dosyalar
let atlanan = 0;
let dur = false;
for (const dosya of globSync("**/*.json", { cwd: klasor }).sort()) {
  const m = await mektupOku(dosya);
  if (!m) {
    atlanan++;
    console.error(`ATLANDI, bozuk ya da mektup yedeği değil: ${dosya}`);
    continue;
  }
  anahtarlar.set(m.anahtar, [...(anahtarlar.get(m.anahtar) ?? []), dosya]);
  const onceki = mektuplar.get(m.id);
  if (onceki && onceki.json !== m.json) {
    dur = true;
    console.error(`DUR: aynı mektubun birbirinden farklı iki kopyası var, biri oynanmış olabilir. Cloudflare'den (R2) yeniden indirip doğrusunu bırak:\n  ${onceki.dosya}\n  ${dosya}`);
  } else mektuplar.set(m.id, m);
}
if (anahtarlar.size > 1) {
  dur = true;
  console.error("DUR: dosyalar farklı anahtarlarla yazılmış. Kâğıttaki anahtar numarasına bak, onunla aynı OLMAYAN dosyaları klasörden çıkar:");
  for (const [no, liste] of anahtarlar) console.error(`  ${no}: ${liste.length} dosya\n${liste.slice(0, 5).map((f) => `    ${f}`).join("\n")}${liste.length > 5 ? "\n    ..." : ""}`);
}
if (dur || !mektuplar.size) {
  console.error("SQL dosyası yazılmadı.");
  process.exit(1);
}

const adres = await adresler();
writeFileSync(cikti, `${[...[...mektuplar.values()].flatMap(sqlYap), ...(adres ?? [])].join("\n")}\n`);
console.log(`${mektuplar.size} mektup, ${adres?.length ?? 0} adres yazıldı, ${atlanan} dosya atlandı. Anahtar no ${[...anahtarlar.keys()]}, kâğıttakiyle aynı olmalı: ${cikti}`);
if (!adres) console.error("UYARI: kimlik veritabanı (KIMLIK) okunamadı, bildirim adresleri SQL'de yok: günü gelen mektupların haberi gitmez. Önce onu geri getir (OKU.md), sonra yeniden çalıştır.");
if (atlanan || !adres) process.exitCode = 1;
