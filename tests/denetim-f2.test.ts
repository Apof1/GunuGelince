// Bağımsız denetim F2: iç bütünlük ve zaman. Her test DOĞRU davranışı bekler; ilk denetimde kırmızı olanlar düzeltildi, burada regresyon testi olarak durur. Adı BULGU ile başlayan iki test hâlâ kırmızıdır.
// Çalıştırma: node --test tests/denetim-f2.test.ts   (uydurma veri, tek kur(), uzağa bağlanmaz)
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { createDecipheriv, createECDH, createHash, hkdfSync, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { promisify } from "node:util";
import { BEKLEME_MS, type Icerik, type Okur, type Zarf, yeniYerKimligi } from "../shared/bicim.ts";
import { anahtarNo, kagidaYaz, zarfla } from "../shared/kripto.ts";
import type { BildirimRpc, KasaRpc } from "../shared/rpc.ts";
import { denemeAnahtari, kur } from "../tools/duzenek.ts";
import type { KasaEnv } from "../workers/kasa/ortam.ts";

// Kasanın kodu Node'da da yüklenir: yanlış anahtarlı bir kasa ancak böyle denenir. Verisi yine düzeneğin D1'i ve R2'sidir.
registerHooks({
  resolve: (ad, baglam, sonraki) =>
    ad === "cloudflare:workers"
      ? { url: "data:text/javascript,export class WorkerEntrypoint { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }", shortCircuit: true }
      : sonraki(ad, baglam),
});

const d = await kur();
const gecici = mkdtempSync(join(tmpdir(), "denetim-f2-"));
after(async () => {
  await d.kapat();
  rmSync(gecici, { recursive: true, force: true });
});

const { ortam } = await import("../workers/kasa/ortam.ts");
ortam.simdi = async (env) => (await env.MEKTUPLAR.prepare("SELECT ms FROM deneme_saat").first<number>("ms")) ?? Date.now();
ortam.epostaGonder = async (env, e) => void (await env.MEKTUPLAR.prepare("INSERT INTO deneme_posta (kime, konu, metin) VALUES (?, ?, ?)").bind(e.kime, e.konu, e.metin).run());
const { KasaKapisi, muhurleriBas } = await import("../workers/kasa/kasa.ts");
const { zamanlanmis } = await import("../workers/kasa/bildirim/index.ts");

// Düzenek yanıtları vekil nesne olarak verir, karşılaştırmak için düz nesneye çevrilir.
const KASA = new Proxy({} as KasaRpc, {
  get: (_, ad) => async (...a: unknown[]) => JSON.parse(JSON.stringify(await (d.webEnv.KASA as any)[ad](...a))),
});
const BILDIRIM = d.webEnv.BILDIRIM as unknown as BildirimRpc;
const { MEKTUPLAR: db, YEDEK } = d.kasaEnv;
const { kasaAcik } = await KASA.acikAnahtar();
const GONDERIM = "2026-12-25T12:00:00+03:00";

const kimlik = () => randomUUID() as string;
interface Istek {
  yazanId?: string;
  okurlar?: Okur[];
  acilis?: string;
  yazilis?: string;
  icerik?: Icerik;
}
const zarf = ({ yazanId = kimlik(), okurlar = [], acilis = "2044-06-15", yazilis = GONDERIM.slice(0, 10), icerik = { metin: "Merhaba", imza: "Baban" } }: Istek = {}): Promise<Zarf> =>
  zarfla({ mektupId: kimlik(), yazanId, yazanAd: "Ümit Şahin", acilis, yazilis, okurlar: [{ kimlik: yazanId, yazan: "kendim" as const, bildir: false }, ...okurlar].sort((a, b) => (a.kimlik < b.kimlik ? -1 : 1)) }, icerik, kasaAcik);
/** Saati kurar ve gönderir; mührün basılacağı anı döner. */
async function gonder(z: Zarf, an = GONDERIM): Promise<number> {
  await d.saat(an);
  const s = await KASA.gonder(z.yazanId, z);
  assert.ok(s.tamam, "gönderildi");
  return s.muhurMs;
}
/** Gönderir, 5 saat sonra gerçek cron mühürler. */
async function muhurlu(i: Istek = {}): Promise<Zarf> {
  const z = await zarf(i);
  await d.saat(new Date((await gonder(z)) + 0).toISOString());
  await d.cron();
  assert.ok(await db.prepare("SELECT 1 FROM mektup WHERE id = ?").bind(z.mektupId).first(), "mühürlendi");
  return z;
}
const yedekMetni = async (z: Zarf) => (await YEDEK.get(`mektuplar/${z.yazanId}/${z.mektupId}.json`))?.text() ?? null;
const isletene = async () => (await d.posta()).filter((p) => p.kime === d.kasaEnv.ISLETEN_EPOSTA);
const postasi = async (adres: string) => (await d.posta()).filter((p) => p.kime === adres).map((p) => p.konu);

/** Tetikleyiciler yokken çalıştırır, sonra geri kurar: disk arızası ya da veritabanına doğrudan yazan bir el. */
async function tetikleyicisiz(is: () => Promise<unknown>) {
  const { results } = await db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger'").all<{ name: string; sql: string }>();
  await db.batch(results.map((t) => db.prepare(`DROP TRIGGER ${t.name}`)));
  try {
    await is();
  } finally {
    await db.batch(results.map((t) => db.prepare(t.sql)));
  }
}
/** OKU.md'deki araç: verilen yedek dosyalarından geri-yukle.sql üretir. Kimlik veritabanı yokken 1 ile çıkar ama SQL'i yazar. */
async function geriYukleSql(dosya: string): Promise<string> {
  const klasor = mkdtempSync(join(gecici, "yedek-"));
  writeFileSync(join(klasor, "mektup.json"), dosya);
  await promisify(execFile)(process.execPath, ["tools/kurtar/geri-yukle.ts", klasor, "--local", "--persist-to", mkdtempSync(join(gecici, "depo-"))], { env: { ...process.env, CI: "1" } }).catch(() => {});
  return readFileSync(join(klasor, "geri-yukle.sql"), "utf8");
}
const uygula = (sql: string) => db.batch(sql.trim().split("\n").map((x) => db.prepare(x)));
const harfiBoz = (s: string) => (s[0] === "A" ? "B" : "A") + s.slice(1);

// ---- İlk denetimin bulguları: düzeltildi, kalıcı regresyon testleri

test("cron durmuşsa günü gelen mektup yine açılır, yedeklenir ve işleten uyarılır", async () => {
  const z = await zarf({ acilis: "2026-12-28" });
  await gonder(z);
  // Zamanlayıcı üç gündür çalışmıyor (yanlış yayın, platform arızası); uygulama kullanılmayı sürdürüyor.
  await d.saat("2026-12-28T10:00:00+03:00");
  const once = (await isletene()).length;
  const yeni = await zarf({ yazilis: "2026-12-28", acilis: "2027-06-01" });
  assert.equal((await KASA.gonder(yeni.yazanId, yeni)).tamam, true, "kasa yeni mektup almayı sürdürüyor");
  await KASA.listele(z.yazanId);
  assert.equal((await KASA.ac(z.yazanId, z.mektupId)).tamam, true, "mühür yalnızca cron'a bağlı kalmamalı");
  assert.ok(await yedekMetni(z), "yedeği de yazılır");
  assert.ok((await isletene()).slice(once).some((p) => /cron/.test(p.metin)), "işletene cron'un durduğu söylenir");
});

test("BULGU (kalan) cron mektubu işaretleyip bitiremeden durduysa da mektup günü gelince açılır", async () => {
  await d.saat("2026-12-29T00:00:00+03:00");
  await d.cron(); // öncekilerden bekleyen kalmasın: bu mektubu başkasının gecikmesi kurtarmasın
  const z = await zarf({ yazilis: "2026-12-29", acilis: "2027-01-02" });
  const muhurMs = await gonder(z, "2026-12-29T12:00:00+03:00");
  // Son tur: yedek deposu o an yanıt vermedi, satır "mühürleniyor" diye işaretli kaldı. Sonra cron hiç çalışmadı.
  await d.saat(new Date(muhurMs).toISOString());
  const hata = async () => {
    throw new Error("R2 yok");
  };
  await muhurleriBas({ ...d.kasaEnv, YEDEK: { put: hata, get: hata } as unknown as R2Bucket });
  assert.equal(await db.prepare("SELECT muhurleniyor FROM bekleyen WHERE id = ?").bind(z.mektupId).first("muhurleniyor"), 1);
  await d.saat("2027-01-02T10:00:00+03:00");
  await KASA.listele(z.yazanId);
  assert.equal((await KASA.ac(z.yazanId, z.mektupId)).tamam, true, "bekçi yalnızca hiç işaretlenmemiş satıra bakıyor: işaretli kalan mektup cron dönene kadar açılmıyor");
});

test("geri yükleme: bozuk kopya reddedilir ve uyarılır; doğru kopyayla yeniden çalıştırmak mektubu kurtarır", async () => {
  const icerik = { metin: "Bozuk kopyadan sonra da okunmalıyım", imza: "Baban" };
  const z = await muhurlu({ acilis: "2027-03-01", icerik });
  const dogru = (await yedekMetni(z))!;
  const y = JSON.parse(dogru);
  // Yıllarca USB bellekte duran kopyanın tek harfi bozulmuş: biçimi sağlam, araç "ATLANDI" demez.
  const [bozukSql, dogruSql] = await Promise.all([geriYukleSql(JSON.stringify({ ...y, sifre: harfiBoz(y.sifre) })), geriYukleSql(dogru)]);
  await tetikleyicisiz(() => db.batch([db.prepare("DELETE FROM okur WHERE mektup_id = ?").bind(z.mektupId), db.prepare("DELETE FROM mektup WHERE id = ?").bind(z.mektupId)]));
  const once = (await isletene()).length;
  await uygula(bozukSql);
  await d.saat("2027-02-01T10:00:00+03:00");
  await d.cron();
  assert.equal(await db.prepare("SELECT count(*) AS n FROM mektup WHERE id = ?").bind(z.mektupId).first("n"), 0, "doğrulanmamış kopya kalıcı tabloya girmez");
  assert.equal(await db.prepare("SELECT count(*) AS n FROM onarim WHERE id = ?").bind(z.mektupId).first("n"), 0, "reddedilen kayıt ortada kalmaz");
  assert.ok((await isletene()).slice(once).some((p) => /geri yüklenemedi/.test(p.metin)), "işleten aynı tur uyarılır");
  // İşleten R2'deki doğru kopyayı indirir ve OKU.md'nin dediği gibi yeniden çalıştırır.
  await uygula(dogruSql);
  await uygula(dogruSql);
  await d.cron();
  await d.saat("2027-03-01T00:00:00+03:00");
  const r = await KASA.ac(z.yazanId, z.mektupId);
  assert.deepEqual(r.tamam && r.icerik, icerik);
});

test("veritabanında yerinde bozulmuş mühürlü satırı kasa kendisi bulur, yedekten onarır ve işleteni uyarır; kimin açtığı kaybolmaz", async () => {
  const icerik = { metin: "Satırım bozulsa da yedeğim sağlam", imza: "Baban" };
  const z = await muhurlu({ acilis: "2026-12-27", icerik });
  await d.saat("2026-12-27T10:00:00+03:00");
  assert.equal((await KASA.ac(z.yazanId, z.mektupId)).tamam, true);
  await tetikleyicisiz(() => db.prepare("UPDATE mektup SET sifre = ? WHERE id = ?").bind(harfiBoz(z.sifre), z.mektupId).run());
  const once = (await isletene()).length;
  await d.saat("2027-06-01T10:00:00+03:00"); // uyarı günde bir: önceki testlerin gününden ayrı
  // Tarama her turda birkaç mektuba bakar; bu küçük veritabanında birkaç turda hepsini dolaşır.
  for (let i = 0; i < 12 && (await db.prepare("SELECT sifre FROM mektup WHERE id = ?").bind(z.mektupId).first("sifre")) !== z.sifre; i++) await d.cron();
  assert.equal(await db.prepare("SELECT sifre FROM mektup WHERE id = ?").bind(z.mektupId).first("sifre"), z.sifre, "geri-yukle çalıştırılmadan onarılır");
  assert.ok((await isletene()).slice(once).some((p) => /bozulmuş ya da değiştirilmiş/.test(p.metin)), "bozulma açılış gününü beklemeden bildirilir");
  assert.equal(await db.prepare("SELECT count(*) AS n FROM acildi WHERE mektup_id = ?").bind(z.mektupId).first("n"), 1);
  const r = await KASA.ac(z.yazanId, z.mektupId);
  assert.deepEqual(r.tamam && r.icerik, icerik);
});

const silmeyiDene = (z: Zarf) => [db.prepare("DELETE FROM mektup WHERE id = ?").bind(z.mektupId).run(), db.prepare("DELETE FROM okur WHERE mektup_id = ?").bind(z.mektupId).run()];

test("onarım kaydı sağlam mektuba dokunmaz; silme yasağı kayıt işlenince geri gelir", async () => {
  const icerik = { metin: "Bana dokunma", imza: "" };
  const [sahte, gercek] = [await muhurlu({ acilis: "2027-07-01", icerik }), await muhurlu({ acilis: "2027-07-01", icerik })];
  for (const z of [sahte, gercek]) for (const silme of silmeyiDene(z)) await assert.rejects(silme, /silinemez/);
  // Biri uydurma, biri sağlam mektubun kendi yedeği: ikisi de duran mektubu değiştirmemeli.
  const kayit = db.prepare("INSERT INTO onarim (yazan_id, id, json) VALUES (?, ?, ?)");
  await db.batch([kayit.bind(sahte.yazanId, sahte.mektupId, JSON.stringify({ ...sahte, sifre: harfiBoz(sahte.sifre), muhurMs: 1, damga: "A".repeat(43) })), kayit.bind(gercek.yazanId, gercek.mektupId, (await yedekMetni(gercek))!)]);
  await d.saat("2027-06-15T10:00:00+03:00");
  await d.cron();
  assert.equal(await db.prepare("SELECT count(*) AS n FROM onarim WHERE id IN (?, ?)").bind(sahte.mektupId, gercek.mektupId).first("n"), 0);
  for (const z of [sahte, gercek]) {
    assert.equal(await db.prepare("SELECT sifre FROM mektup WHERE id = ?").bind(z.mektupId).first("sifre"), z.sifre);
    for (const silme of silmeyiDene(z)) await assert.rejects(silme, /silinemez/, "kayıt işlendi, yasak geri geldi");
  }
  await d.saat("2027-07-01T00:00:00+03:00");
  for (const z of [sahte, gercek]) assert.deepEqual(((await KASA.ac(z.yazanId, z.mektupId)) as { icerik?: Icerik }).icerik, icerik);
});

test("BULGU (yeni) yarım kalmış (hazir = 0) onarım kaydı mektubun silme yasağını açık bırakmaz", async () => {
  const z = await muhurlu({ acilis: "2027-08-01" });
  // geri-yukle.sql'in uygulanması ilk ifadeden sonra kesildi: kayıt hiç tamamlanmadı, kasa onu işlemez ve silmez.
  await db.prepare("INSERT INTO onarim (yazan_id, id, json, hazir) VALUES (?, ?, '{', 0)").bind(z.yazanId, z.mektupId).run();
  await d.saat("2027-07-10T10:00:00+03:00");
  await d.cron();
  const sonuc = await Promise.allSettled(silmeyiDene(z));
  assert.deepEqual(sonuc.map((x) => x.status), ["rejected", "rejected"], "işlenmeyecek bir kayıt, mektubu süresiz silinebilir bırakıyor");
});

test("işletenin uyarı adresi: YAYIN.md ayarlatır ve denetir; kasa ilk turda oraya bir kez 'çalışıyor' postası yollar", async () => {
  const yayin = readFileSync("docs/YAYIN.md", "utf8");
  assert.ok(yayin.includes("ISLETEN_EPOSTA") && /uyarı adresin çalışıyor/.test(yayin), "adres adımı ve geldiğinin denetimi");
  await d.cron();
  assert.equal((await isletene()).filter((p) => /uyarı adresin çalışıyor/.test(p.konu)).length, 1);
});

test("kâğıttaki anahtar sunucuya geri konabilir: --kagittan asıl anahtarı verir, --vapid kasaya dokunmaz, OKU.md anlatır", async () => {
  const calistir = (kip: string, girdi = "") => spawnSync(process.execPath, ["tools/kurtar/anahtar-uret.ts", kip], { input: girdi, encoding: "utf8", env: { ...process.env, TEMP: gecici, TMP: gecici, TMPDIR: gecici } });
  const kagit = await kagidaYaz(d.kasaAnahtari);
  const r = calistir("--kagittan", `${kagit.toLowerCase()}\n`);
  assert.equal(r.status, 0, r.stderr);
  const { kty, crv, d: ozel, x, y } = d.kasaAnahtari;
  assert.deepEqual(JSON.parse(readFileSync(/< "([^"]+kasa\.anahtar\.json)"/.exec(r.stdout)![1]!, "utf8")), { kty, crv, d: ozel, x, y }, "kasanın beklediği biçimde, aynı anahtar");
  assert.ok(r.stdout.includes(await anahtarNo(kasaAcik)), "yedeklerdeki anahtar numarasını gösterir");
  assert.ok(!r.stdout.includes(ozel!) && !r.stdout.includes(kagit.slice(0, 19)), "anahtar ekrana yazılmaz");
  const yanlis = calistir("--kagittan", (kagit[0] === "0" ? "1" : "0") + kagit.slice(1));
  assert.equal(yanlis.status, 1);
  assert.ok(!/kasa\.anahtar\.json/.test(yanlis.stdout), "yazım hatasında dosya yazılmaz");
  const vapid = calistir("--vapid");
  assert.equal(vapid.status, 0, vapid.stderr);
  assert.ok(/VAPID_OZEL_ANAHTAR/.test(vapid.stdout) && !/secret put KASA_OZEL_ANAHTAR/.test(vapid.stdout), "bildirim anahtarını yenilemek kasa anahtarını ezdirmez");
  const oku = readFileSync("tools/kurtar/OKU.md", "utf8");
  assert.ok(oku.includes("--kagittan") && oku.includes("KASA_OZEL_ANAHTAR") && oku.includes("--vapid"));
});

test("YAYIN.md'deki R2 kilit komutu Windows PowerShell'de eksiksiz ulaşır ve soru sormaz", { skip: process.platform !== "win32" && "yalnızca Windows" }, () => {
  const komut = /^npx wrangler (r2 bucket lock add .*)$/m.exec(readFileSync("docs/YAYIN.md", "utf8"))![1]!;
  // anahtar-uret Windows'ta PowerShell komutu yazdırır; aynı kabukta wrangler'ın yerine argümanlarını döken bir betik.
  const r = spawnSync("powershell.exe", ["-NoProfile", "-Command", `& '${process.execPath}' -e 'console.log(JSON.stringify(process.argv.slice(1)))' ${komut}`], { encoding: "utf8" });
  const gelen = JSON.parse(r.stdout) as string[];
  const [kova, ad, onek] = gelen.slice(gelen.indexOf("add") + 1);
  // Boş "" PowerShell 5.1'de yolda düşer; önek ulaşmazsa wrangler soru sorar ve Enter'la kilit eklenmeden çıkar.
  assert.ok(kova && ad && onek !== undefined && !onek.startsWith("--") && gelen.includes("--retention-indefinite"), gelen.join(" "));
  assert.ok(gelen.includes("--force") || gelen.includes("-y"), "onay sorusu varsayılanı 'hayır'");
  assert.ok(onek === "" || "mektuplar/".startsWith(onek), "kural yedeklerin durduğu mektuplar/ yolunu kapsar");
});

test("düzeltme, okuduğu satır arada vazgeçilip aynı kimlikle yeniden gönderildiyse reddedilir; yeni mektup mühürlenir", async () => {
  const [yazanId, mektupId] = [kimlik(), kimlik()];
  const yap = (metin: string) => zarfla({ mektupId, yazanId, yazanAd: "Ümit Şahin", acilis: "2027-01-05", yazilis: GONDERIM.slice(0, 10), okurlar: [{ kimlik: yazanId, yazan: "kendim", bildir: false }] }, { metin, imza: "" }, kasaAcik);
  const [ilk, duzeltme, yeniden] = await Promise.all(["ilk", "düzeltme", "yeniden"].map(yap));
  await gonder(ilk!);
  // Düzeltme satırı okudu, yazmak üzere; tam o arada öteki cihaz vazgeçip bir dakika sonra aynı kimlikle yeniden gönderdi.
  let girildi = false;
  const araya = async () => {
    if (girildi) return;
    girildi = true;
    assert.deepEqual(await KASA.bekleyendenVazgec(yazanId, mektupId), { tamam: true });
    await gonder(yeniden!, "2026-12-25T12:01:00+03:00");
  };
  const arali = new Proxy(db, {
    get(t: any, ad) {
      if (ad !== "prepare") return typeof t[ad] === "function" ? t[ad].bind(t) : t[ad];
      return (sql: string) => {
        const ifade = t.prepare(sql);
        if (!sql.startsWith("UPDATE bekleyen SET v")) return ifade;
        return { bind: (...a: unknown[]) => ({ first: async () => (await araya(), ifade.bind(...a).first()) }) };
      };
    },
  });
  const s = await new KasaKapisi({} as ExecutionContext, { ...d.kasaEnv, MEKTUPLAR: arali }).bekleyeniDegistir(yazanId, duzeltme!);
  assert.ok(girildi);
  assert.deepEqual(s, { tamam: false, hata: "gecersiz" }, "okumadığı satıra eski mühür anının damgasını basmamalı");
  await d.saat("2026-12-25T17:01:00+03:00");
  await d.cron();
  await d.saat("2027-01-05T00:00:00+03:00");
  const r = await KASA.ac(yazanId, mektupId);
  assert.equal(r.tamam && r.icerik.metin, "yeniden", "son gönderilen mühürlenir ve açılır");
});

// ---- Sağlam çıkan yollar (yeşil)

test("aylar süren duruş: mektup kaybolmaz; dönünce asıl saatiyle mühürlenir, yedeklenir, açılır; haber sabah 9'da bir kez, hatırlatma yalnızca açmayana", async () => {
  const [baba, kizi] = [kimlik(), kimlik()];
  const [babaya, kizina] = [`baba-${baba}@f2.example`, `kizi-${kizi}@f2.example`];
  await d.saat(GONDERIM);
  await Promise.all([BILDIRIM.iletisimAyarla(baba, babaya), BILDIRIM.iletisimAyarla(kizi, kizina)]);
  const icerik = { metin: "Dört ay kimse bakmadı ama buradayım", imza: "Baban" };
  const z = await zarf({ yazanId: baba, okurlar: [{ kimlik: kizi, yazan: "baba", bildir: true }], acilis: "2027-02-01", icerik });
  const muhurMs = await gonder(z);
  assert.equal(muhurMs, Date.parse(GONDERIM) + BEKLEME_MS);

  // Zamanlayıcı dört ay çalışmadı; açılış günü de geçti.
  await d.saat("2027-04-20T08:00:00+03:00");
  assert.deepEqual((await KASA.listele(kizi)).mektuplar, [], "mühür basılmadan okur hiçbir şey görmez");
  assert.deepEqual(await KASA.bekleyeniGetir(baba, z.mektupId), { tamam: false }, "süre saate bağlı: yazan da artık okuyamaz");
  await d.cron();
  assert.equal(await db.prepare("SELECT muhurlendi_ms FROM mektup WHERE id = ?").bind(z.mektupId).first("muhurlendi_ms"), muhurMs, "mühür anı taşındığı an değil, 5 saatin dolduğu an");
  assert.equal(JSON.parse((await yedekMetni(z))!).muhurMs, muhurMs);
  assert.equal((await KASA.listele(kizi)).mektuplar[0]?.durum, "acilabilir");
  assert.deepEqual(await postasi(kizina), [], "telafi de 09:00'dan önce gitmez");

  const [ACILIS, HATIRLATMA] = ["Babanız size 25 Aralık 2026'da bir mesaj gönderdi.", "25 Aralık 2026'da size bırakılan mesaj hâlâ okunmayı bekliyor."];
  await d.saat("2027-04-20T09:00:00+03:00");
  await Promise.all([d.cron(), d.cron()]);
  await d.cron();
  assert.deepEqual(await postasi(kizina), [ACILIS], "bir kez");
  assert.deepEqual(await postasi(babaya), [], "seçilmeyen yazana gitmez");
  await d.saat("2027-04-27T09:00:00+03:00");
  await d.cron();
  assert.deepEqual(await postasi(kizina), [ACILIS, HATIRLATMA], "kaçan aşamalar üst üste değil, bir hafta arayla");
  const r = await KASA.ac(kizi, z.mektupId);
  assert.deepEqual(r.tamam && r.icerik, icerik);
  for (const an of ["2027-05-04T09:00:00+03:00", "2027-06-10T09:00:00+03:00"]) {
    await d.saat(an);
    await d.cron();
  }
  assert.deepEqual(await postasi(kizina), [ACILIS, HATIRLATMA], "açana hatırlatma gitmez");
});

test("anahtar yanlış girilirse hiçbir şey kaybolmaz ve yanlış işaretlenmez; asıl anahtar dönünce mühür ve haber telafi edilir", async () => {
  const [baba, kizi] = [kimlik(), kimlik()];
  const kizina = `kizi-${kizi}@f2.example`;
  await d.saat(GONDERIM);
  await BILDIRIM.iletisimAyarla(kizi, kizina);
  const okurlar: Okur[] = [{ kimlik: kizi, yazan: "baba", bildir: true }];
  const eski = await muhurlu({ yazanId: baba, okurlar, acilis: "2027-01-10", icerik: { metin: "Mühürlü olan", imza: "" } });
  const bekleyen = await zarf({ yazanId: baba, okurlar, yazilis: "2027-01-09", acilis: "2027-01-12", icerik: { metin: "Beklerken anahtar değişti", imza: "" } });
  const muhurMs = await gonder(bekleyen, "2027-01-09T12:00:00+03:00");

  // İşleten anahtar-uret'i ikinci kez çalıştırıp yeni anahtarı girdi.
  const yanlis: KasaEnv = { ...d.kasaEnv, KASA_OZEL_ANAHTAR: JSON.stringify(await denemeAnahtari()) };
  const yanlisKasa = new KasaKapisi({} as ExecutionContext, yanlis);
  const once = (await isletene()).length;
  await d.saat("2027-01-09T17:00:00+03:00");
  await muhurleriBas(yanlis);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM bekleyen WHERE id = ?").bind(bekleyen.mektupId).first("n"), 1, "mühürlenemeyen mektup yerinde durur");
  assert.equal(await yedekMetni(bekleyen), null, "yanlış anahtarla yedek yazılmaz");
  assert.ok((await isletene()).slice(once).some((p) => /KASA_OZEL_ANAHTAR/.test(p.metin)), "işleten aynı tur uyarılır");
  const yeniAnahtarla = await zarfla({ ...bekleyen, mektupId: kimlik() }, { metin: "x", imza: "" }, (await yanlisKasa.acikAnahtar()).kasaAcik);
  assert.deepEqual(await yanlisKasa.gonder(baba, yeniAnahtarla), { tamam: false, hata: "tekrar-dene" }, "kâğıdın açamayacağı mektup kabul edilmez");

  await d.saat("2027-01-10T09:00:00+03:00");
  await zamanlanmis(yanlis);
  assert.deepEqual(await yanlisKasa.ac(kizi, eski.mektupId), { tamam: false });
  assert.equal((await yanlisKasa.listele(kizi)).mektuplar[0]?.durum, "acilabilir", "zarf rafta durur, açılmış sayılmaz");
  assert.deepEqual(await postasi(kizina), [], "açılamayacak mektubun haberi gitmez");

  // Kâğıttaki asıl anahtar geri kondu: gerçek kasa.
  await d.saat("2027-01-11T09:00:00+03:00");
  await d.cron();
  await d.cron();
  assert.equal(await db.prepare("SELECT muhurlendi_ms FROM mektup WHERE id = ?").bind(bekleyen.mektupId).first("muhurlendi_ms"), muhurMs);
  assert.ok(await yedekMetni(bekleyen));
  assert.equal((await postasi(kizina)).length, 1, "kaçan açılış haberi bir kez gider");
  const r = await KASA.ac(kizi, eski.mektupId);
  assert.equal(r.tamam && r.icerik.metin, "Mühürlü olan");
  await d.saat("2027-01-12T00:00:00+03:00");
  const s = await KASA.ac(kizi, bekleyen.mektupId);
  assert.equal(s.tamam && s.icerik.metin, "Beklerken anahtar değişti");
});

test("kasanın yazdığı gerçek yedek, yalnızca BICIM.md'deki tarif ve kâğıttaki hanelerle (projenin şifre kodu olmadan) açılır", async () => {
  const icerik = { metin: "Canım kızım, bugün 18 yaşındasın. 🎂 ğüşıöç", imza: "Baban" };
  const z = await muhurlu({ okurlar: [{ kimlik: yeniYerKimligi(), yazan: "baba", bildir: true }, { kimlik: kimlik(), yazan: "es", bildir: false }], acilis: "2044-12-25", icerik });
  const f = JSON.parse((await yedekMetni(z))!);
  const kagit = (await kagidaYaz(d.kasaAnahtari)).replaceAll(" ", "");
  const b = (s: string) => Buffer.from(s, "base64url");
  const ozet = (x: Buffer) => createHash("sha256").update(x).digest("hex");

  const ozel = Buffer.from(kagit.slice(0, 64), "hex");
  assert.equal(ozet(ozel).slice(0, 8).toUpperCase(), kagit.slice(64), "kâğıt: son 8 hane sağlama");
  assert.equal(ozet(b(f.kasaAcik)).slice(0, 16), f.anahtarNo);
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(ozel);
  const anahtar = Buffer.from(hkdfSync("sha256", ecdh.computeSecret(b(f.epk)), Buffer.alloc(0), Buffer.concat([Buffer.from("gunu-gelince/v1"), b(f.epk), b(f.kasaAcik)]), 32));
  const okurlar = f.okurlar.map((o: Okur) => `${o.kimlik}:${o.yazan}:${o.bildir ? 1 : 0}`).join(",");
  const aad = `gunu-gelince|v1|${f.mektupId}|${f.yazanId}|${Buffer.from(f.yazanAd).toString("base64url")}|${f.acilis}|${f.yazilis}|${f.anahtarNo}|${okurlar}`;
  const sifre = b(f.sifre);
  const coz = createDecipheriv("aes-256-gcm", anahtar, b(f.iv)).setAAD(Buffer.from(aad)).setAuthTag(sifre.subarray(-16));
  assert.deepEqual(JSON.parse(Buffer.concat([coz.update(sifre.subarray(0, -16)), coz.final()]).toString()), icerik);
});
