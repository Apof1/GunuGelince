// Hesap sahibi için: mühürlü bütün zarfları (şifreli) ve kimlik veritabanını bilgisayara indirir. Önce: npx wrangler login
//   node tools/kurtar/yedek-al.ts [klasör]            yayındaki kasa
//   node tools/kurtar/yedek-al.ts [klasör] --local    npm start ile yazılan deneme mektupları
import { createHash } from "node:crypto";
import { appendFileSync, globSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { zarfOku } from "../../shared/bicim.ts";
import { klasor, sorgula, sqlYazi, wrangler, yerel } from "./ortak.ts";

interface Satir {
  yazan: string;
  id: string;
  iv: string;
  boy: number;
}
// wrangler R2'deki nesneleri listeleyemiyor: liste veritabanından gelir. Cron 15 dakikada bir mühürler, ondan uzun bekleyen takılmıştır.
const [satirlar, bekleyen, onarim] = (await sorgula(
  "kasa",
  `SELECT yazan_id AS yazan, id, iv, length(sifre) AS boy FROM mektup; SELECT count(*) AS n FROM bekleyen WHERE muhur_ms < ${Date.now() - 15 * 60_000}; SELECT count(*) AS n FROM onarim`,
).catch((e) => {
  console.error(`Mektup listesi alınamadı. İnternet var mı, "npx wrangler login" yapıldı mı?\n${e.stdout}${e.stderr}`);
  process.exit(1);
})) as [Satir[], [{ n: number }], [{ n: number }]];

mkdirSync(klasor, { recursive: true });
// "sha256sum -c ozetler.txt" ile de denetlenebilir. Yıllar içinde diskte bozulan kopya buradan anlaşılır.
const ozetYolu = join(klasor, "ozetler.txt");
const oku = (yol: string) => {
  try {
    return readFileSync(yol);
  } catch {
    return null;
  }
};
const ozetler = new Map((oku(ozetYolu)?.toString() ?? "").split("\n").map((x) => [x.slice(66), x.slice(0, 64)]));
const ozet = (b: Buffer) => createHash("sha256").update(b).digest("hex");

function zarfi(b: Buffer | null, s: Satir) {
  try {
    const z = zarfOku(JSON.parse(b!.toString()));
    return z?.yazanId === s.yazan && z.mektupId === s.id ? z : null;
  } catch {
    return null;
  }
}

let yeni = 0;
let vardi = 0;
const sorunlu: string[] = [];
const farkli: string[] = [];
const sira = [...satirlar];
await Promise.all(
  // Yerel depo aynı anda tek süreç kaldırır (SQLITE_BUSY).
  Array.from({ length: yerel ? 1 : 4 }, async () => {
    for (let s = sira.pop(); s; s = sira.pop()) {
      const ad = `mektuplar/${s.yazan}/${s.id}.json`;
      const dosya = join(klasor, ad);
      let b = oku(dosya);
      if (b && ozetler.get(ad) === ozet(b)) vardi++;
      else {
        // Yanına indirilir, sağlamsa yerine geçer: yarım kalan indirme ya da bozuk kopya eldekini ezmesin.
        const gecici = `${dosya}.yeni`;
        const indir = () =>
          wrangler("kasa", "r2", "object", "get", `gunu-gelince-yedek/${ad}`, "--file", gecici).then(
            () => "BOZUK",
            (e) => (/key does not exist/.test(e.stdout + e.stderr) ? "EKSİK" : `İNDİRİLEMEDİ (${/ERROR\S* *(.*)/.exec(e.stderr)?.[1] ?? "wrangler hatası"})`),
          );
        let hata = await indir();
        if (hata.startsWith("İNDİRİLEMEDİ")) hata = await indir(); // geçici ağ ya da wrangler hatası olabilir
        b = oku(gecici);
        if (!zarfi(b, s)) {
          rmSync(gecici, { force: true });
          sorunlu.push(`${hata}: ${ad}`);
          continue;
        }
        renameSync(gecici, dosya);
        appendFileSync(ozetYolu, `${ozet(b!)}  ${ad}\n`);
        yeni++;
      }
      const z = zarfi(b, s);
      if (z?.iv !== s.iv || z.sifre.length !== s.boy) farkli.push(ad);
    }
  }),
);
const listede = new Set(satirlar.map((s) => join(s.yazan, `${s.id}.json`)));
const kayip = globSync("*/*.json", { cwd: join(klasor, "mektuplar") }).filter((f) => !listede.has(f));

/** Hesaplar, passkey'ler, kurtarma kodları ve kişi bağları. Kısa ömürlü tablolar (oturum, kod...) alınmaz. Dosya adı ya da null. */
async function kimlikAl(): Promise<string | null> {
  const atla = ["oturum", "meydan", "eposta_kodu", "posta_sayaci", "esles", "kurtarma_istegi", "d1_migrations"].map((x) => `'${x}'`).join();
  // Oluşturulma sırası: başka tabloya bağlı olan ondan sonra yazılsın.
  const [tablolar] = await sorgula("web", `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT IN (${atla}) AND name NOT GLOB '_cf*' AND name NOT GLOB 'sqlite*' ORDER BY rowid`);
  const veri = await sorgula("web", tablolar!.map((t) => `SELECT * FROM ${t.name}`).join("; "));
  if (!veri[tablolar!.findIndex((t) => t.name === "uye")]?.length) return null; // boş ya da silinmiş veritabanı yedek sayılmasın
  const deger = (x: unknown) => (typeof x === "string" ? sqlYazi(x) : x === null ? "NULL" : String(x));
  const sql = veri.flatMap((satirlar, i) => satirlar.map((r) => `INSERT INTO ${tablolar![i].name} (${Object.keys(r).join()}) VALUES (${Object.values(r).map(deger).join()});`));
  const ad = `kimlik-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-")}.sql`;
  writeFileSync(join(klasor, ad), `${sql.join("\n")}\n`, { mode: 0o600, flag: "wx" });
  return ad;
}
const kimlik = await kimlikAl().catch(() => null);

console.log(`${satirlar.length} mühürlü mektup: ${yeni} yeni indirildi, ${vardi} zaten vardı, ${sorunlu.length} sorunlu. Klasör: ${klasor}`);
if (kimlik) console.log(`Hesaplar ve kişi bağları: ${kimlik} (içinde ad ve e-posta var, gizli tut)`);
else console.error("UYARI: kimlik veritabanı (hesaplar, kişi bağları) alınamadı ya da boş. O olmadan mektuplar doğru kişiye ulaşmaz, yeniden dene.");
for (const s of sorunlu) console.error(s);
if (bekleyen[0].n) console.error(`UYARI: süresi dolmuş ${bekleyen[0].n} mektup henüz mühürlenememiş, yedekte yok. Cloudflare panelinden kasanın günlüğüne bak, sonra yeniden çalıştır.`);
if (onarim[0].n) console.error(`UYARI: ${onarim[0].n} mektup onarım sırasında. Kasa 15 dakikada bir işler, sonra yeniden çalıştır.`);
if (farkli.length) console.error(`UYARI: veritabanındaki ${farkli.length} mektup yedektekinden farklı. Yedekteki alındı; OKU.md "Veritabanını geri yüklemek" 3. adım düzeltir:\n${farkli.map((f) => `  ${f}`).join("\n")}`);
if (kayip.length) console.error(`UYARI: şu ${kayip.length} mektubun kopyası burada var ama veritabanında yok, silinmiş olabilir. Kopyaları SİLME, OKU.md "Veritabanını geri yüklemek" bölümüne bak:\n${kayip.map((f) => `  ${f}`).join("\n")}`);
if (!kimlik || sorunlu.length || bekleyen[0].n || onarim[0].n || farkli.length || kayip.length) process.exitCode = 1;
