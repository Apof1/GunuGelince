// İçeriden saldırgan: (1) web ele geçirilmiş, (2) D1'e yazabiliyor, (3) yalnızca okuyor. Kasanın özel anahtarı hiçbirinde yok.
// Her test GÜVENLİ davranışı bekler: kırmızı olan, açık duran bir yoldur.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { adOku, BEKLEME_MS, type Icerik, type Okur, type Rol, type Zarf, zarfOku, yeniYerKimligi } from "../shared/bicim.ts";
import { kagidaYaz, zarfla } from "../shared/kripto.ts";
import { haberYaz } from "../shared/metin.ts";
import type { BildirimRpc, KasaRpc } from "../shared/rpc.ts";
import { denemeAnahtari, kur } from "../tools/duzenek.ts";
import { mektupPostasi } from "../workers/kasa/bildirim/eposta.ts";
import { istek } from "../workers/web/deneme.ts";

// Kasanın kodu Node'da da yüklenir: başka anahtarla çağrılabilsin. Verisi yine düzeneğin D1'i.
registerHooks({
  resolve: (ad, baglam, sonraki) =>
    ad === "cloudflare:workers" ? { url: "data:text/javascript,export class WorkerEntrypoint { constructor(ctx, env) { this.env = env; } }", shortCircuit: true } : sonraki(ad, baglam),
});
const d = await kur();
const gercekFetch = globalThis.fetch; // deneme girişi push için fetch'i değiştiriyor
const kasa = await import("../workers/kasa/index.deneme.ts");
globalThis.fetch = gercekFetch;
const { KasaKapisi } = kasa;
after(() => d.kapat());
// Düzenek yanıtları vekil nesne olarak verir; düz nesneye çevrilir. "any": saldırgan tiplere uymaz.
const duz = <T>(kapi: any) => new Proxy({}, { get: (_, ad) => async (...a: unknown[]) => JSON.parse(JSON.stringify((await kapi[ad](...a)) ?? null)) }) as T;
const KASA = duz<KasaRpc & Record<string, (...a: any[]) => Promise<any>>>(d.webEnv.KASA);
const BILDIRIM = duz<BildirimRpc>(d.webEnv.BILDIRIM);
const { MEKTUPLAR: db, YEDEK } = d.kasaEnv;
const { kasaAcik } = await KASA.acikAnahtar();

const T = Date.parse("2026-12-25T12:00:00+03:00");
const SAAT = 3_600_000;
const ACILIS = "2044-06-15";
const KAPALI = { tamam: false };
const GECERSIZ = { tamam: false, hata: "gecersiz" };
const saat = (ms: number) => d.saat(new Date(ms).toISOString());
const acilisGunu = () => d.saat(`${ACILIS}T09:00:00+03:00`);
const kimlik = () => randomUUID() as string;
const okurlar = (yazanId: string, ...digerleri: [string, Rol][]): Okur[] =>
  [{ kimlik: yazanId, yazan: "kendim" as Rol, bildir: true }, ...digerleri.map(([kimlik, yazan]) => ({ kimlik, yazan, bildir: true }))].sort((a, b) => (a.kimlik < b.kimlik ? -1 : 1));
type Istek = Partial<Omit<Zarf, "v">> & { icerik?: Icerik };
const yaz = ({ icerik = { metin: "gerçek mektup", imza: "Baban" }, ...b }: Istek = {}) => {
  const yazanId = b.yazanId ?? kimlik();
  return zarfla({ mektupId: kimlik(), yazanId, yazanAd: "Kerem", acilis: ACILIS, yazilis: "2026-12-25", okurlar: okurlar(yazanId), ...b }, icerik, kasaAcik);
};
async function gonder(z: Zarf, ms = T) {
  await saat(ms);
  assert.equal((await KASA.gonder(z.yazanId, z)).tamam, true);
  return z;
}
async function muhurle(ms = T + BEKLEME_MS) {
  await saat(ms);
  await d.cron();
}
const satir = (tablo: "bekleyen" | "mektup", z: Zarf) => db.prepare(`SELECT * FROM ${tablo} WHERE yazan_id = ? AND id = ?`).bind(z.yazanId, z.mektupId).first<Record<string, any>>();
const yedekMetni = async (z: Zarf) => (await YEDEK.get(`mektuplar/${z.yazanId}/${z.mektupId}.json`))?.text();
const yedek = async (z: Zarf) => zarfOku(JSON.parse((await yedekMetni(z)) ?? "null")) ?? undefined; // muhurMs ve damga ayrıdır
/** Tetikleyiciler yokken çalıştırır, sonra geri kurar. */
async function tetikleyicisiz(is: () => Promise<unknown>) {
  const { results } = await db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger'").all<{ name: string; sql: string }>();
  await db.batch(results.map((t) => db.prepare(`DROP TRIGGER ${t.name}`)));
  try {
    await is();
  } finally {
    await db.batch(results.map((t) => db.prepare(t.sql)));
  }
}
/** tools/kurtar/geri-yukle.ts'i verilen yedek dosyalarıyla çalıştırır. Kimlik veritabanı boş bir depodan aranır. */
async function geriYukle(dosyalar: Record<string, string>) {
  const klasor = mkdtempSync(join(tmpdir(), "saldirgan-ic-"));
  try {
    for (const [ad, x] of Object.entries(dosyalar)) writeFileSync(join(klasor, ad), x);
    const stderr = await new Promise<string>((bitti) => execFile(process.execPath, ["tools/kurtar/geri-yukle.ts", klasor, "--local", "--persist-to", join(klasor, "depo")], (_, _o, hata) => bitti(hata)));
    const cikti = join(klasor, "geri-yukle.sql"); // araç durursa dosya hiç yazılmaz
    return { sql: existsSync(cikti) ? readFileSync(cikti, "utf8") : "", stderr };
  } finally {
    rmSync(klasor, { recursive: true, force: true, maxRetries: 5 });
  }
}
const uygula = async (sql: string) => sql && db.batch(sql.trim().split("\n").map((x) => db.prepare(x)));
const postalar = async (kime: string) => (await d.posta()).filter((p) => p.kime === kime);

// ---- Açık yollar

test("(2) mühürlü satırı bekleyen'e geri kopyalamak mektubu gününden önce okutmaz", async () => {
  const z = await gonder(await yaz({ icerik: { metin: "2044'e kadar gizli", imza: "" } }));
  await muhurle();
  assert.ok(await satir("mektup", z));
  // Bir ay sonra. Tetikleyicilere dokunmak gerekmez: bekleyen'e INSERT serbest, muhur_ms şifrenin içinde değil.
  const simdi = T + 30 * 24 * SAAT;
  await saat(simdi);
  await db
    .prepare(
      `INSERT INTO bekleyen (yazan_id, id, v, yazan_ad, acilis, yazilis, okurlar, anahtar_no, gonderim_ms, muhur_ms, kasa_acik, epk, iv, sifre)
       SELECT yazan_id, id, v, yazan_ad, acilis, yazilis, ?, anahtar_no, ?, ?, kasa_acik, epk, iv, sifre FROM mektup WHERE id = ?`,
    )
    .bind(JSON.stringify(z.okurlar), simdi, simdi + BEKLEME_MS, z.mektupId)
    .run();
  const r = await KASA.bekleyeniGetir(z.yazanId, z.mektupId);
  await db.prepare("DELETE FROM bekleyen WHERE id = ?").bind(z.mektupId).run();
  assert.deepEqual(r, KAPALI);
});

test("(2) D1'deki mühürlü mektubun yerine açık anahtarla yeniden şifrelenmiş sahtesi konunca sahtesi açılmaz", async () => {
  const kiz = kimlik();
  const yazanId = kimlik();
  const z = await gonder(await yaz({ yazanId, okurlar: okurlar(yazanId, [kiz, "baba"]) }));
  await muhurle();
  // Zarfı herkes yazabilir: açık anahtar /api/durum'da. Kimlik, tarih, ad ve okurlar aynı, yalnızca metin başka.
  const { v: _, anahtarNo: _n, kasaAcik: _k, epk: _e, iv: _i, sifre: _s, ...baglam } = z;
  const sahte = await yaz({ ...baglam, icerik: { metin: "SAHTE", imza: "Baban" } });
  const { sql } = (await db.prepare("SELECT sql FROM sqlite_master WHERE name = 'mektup_degismez'").first<{ sql: string }>())!;
  await db.batch([
    db.prepare("DROP TRIGGER mektup_degismez"),
    db.prepare("UPDATE mektup SET epk = ?, iv = ?, sifre = ? WHERE id = ?").bind(sahte.epk, sahte.iv, sahte.sifre, z.mektupId),
    db.prepare(sql),
  ]);
  assert.deepEqual(await yedek(z), z, "kilitli yedekteki gerçek mektup yerinde");
  await acilisGunu();
  const r = await KASA.ac(kiz, z.mektupId);
  assert.notEqual(r.tamam && r.icerik.metin, "SAHTE");
});

test("(2) D1'e elle konan geçmiş tarihli mektup, yazanın mektubu gibi mühürlenmez", async () => {
  const [baba, kiz] = [kimlik(), kimlik()];
  // Yıllar sonra: baba hiç yazmadı, saldırgan 2026'dan kalmış gibi bir satır koyar. Cron onu kilitli yedeğe bile yazar.
  const z = await yaz({ yazanId: baba, okurlar: okurlar(baba, [kiz, "baba"]), icerik: { metin: "SAHTE", imza: "Baban" } });
  await db
    .prepare("INSERT INTO bekleyen (yazan_id, id, v, yazan_ad, acilis, yazilis, okurlar, anahtar_no, gonderim_ms, muhur_ms, kasa_acik, epk, iv, sifre) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(baba, z.mektupId, z.yazanAd, z.acilis, z.yazilis, JSON.stringify(z.okurlar), z.anahtarNo, T, T + BEKLEME_MS, z.kasaAcik, z.epk, z.iv, z.sifre)
    .run();
  await acilisGunu();
  await d.cron();
  assert.equal((await KASA.ac(kiz, z.mektupId)).tamam, false);
});

test("(1) gerçek bir hesap 'ileride katılacak kişi' gibi başka hesaba bağlanamaz: haberi ve mektupları kaymaz", async () => {
  const [kurban, saldirgan] = [kimlik(), kimlik()];
  await saat(T);
  await BILDIRIM.iletisimAyarla(kurban, "kurban-bag@deneme.example");
  await BILDIRIM.iletisimAyarla(saldirgan, "saldirgan-bag@deneme.example");
  const z = await gonder(await yaz({ yazanId: kurban }));
  await muhurle();
  const bag = await KASA.yerBagla(kurban, saldirgan);
  // web ertesi gün temizlense de kasada geri alma yolu kalmadı.
  await saat(T + 48 * SAAT);
  const geri = await KASA.yerBagGeriAl(kurban);
  await acilisGunu();
  await d.cron();
  const sonuc = {
    bag: bag.tamam,
    kurbanaHaber: (await postalar("kurban-bag@deneme.example")).some((p) => p.metin.includes(z.mektupId)),
    saldirganaHaber: (await postalar("saldirgan-bag@deneme.example")).some((p) => p.metin.includes(z.mektupId)),
    saldirganAcar: (await KASA.ac(saldirgan, z.mektupId)).tamam,
  };
  assert.equal(geri.tamam, false);
  assert.deepEqual(sonuc, { bag: false, kurbanaHaber: true, saldirganaHaber: false, saldirganAcar: false });
});

test("(1) kasadaki adres değişince eski adrese haberi kasa kendisi verir", async () => {
  await saat(T);
  const uye = kimlik();
  await BILDIRIM.iletisimAyarla(uye, "eski-adres@deneme.example");
  await BILDIRIM.iletisimAyarla(uye, "calan-adres@deneme.example");
  assert.equal((await postalar("eski-adres@deneme.example")).length, 1, "açılış haberinin adresi sessizce değişti");
});

test("(1) mektupId başka yazanda varsa ikinci yazan hemen 'gecersiz' alır: sessizce gömülen mektup olmaz", async () => {
  const [baba, kiz, saldirgan] = [kimlik(), kimlik(), kimlik()];
  const z = await yaz({ yazanId: baba, okurlar: okurlar(baba, [kiz, "baba"]) });
  const tuzak = await gonder(await yaz({ mektupId: z.mektupId, yazanId: saldirgan, okurlar: okurlar(saldirgan, [kiz, "diger"]), icerik: { metin: "tuzak", imza: "" } }));
  assert.deepEqual(await KASA.gonder(baba, z), GECERSIZ);
  await muhurle();
  assert.deepEqual(await KASA.gonder(baba, z), GECERSIZ, "mühürden sonra da");
  assert.deepEqual([await satir("bekleyen", z), await satir("mektup", z), await yedek(z)], [null, null, undefined]);
  // Gerçek mektup yeni kimlikle gider ve ikisi de kendi kimliğiyle açılır.
  const yeni = await gonder(await yaz({ yazanId: baba, okurlar: z.okurlar }));
  await muhurle();
  await acilisGunu();
  const metin = async (id: string) => KASA.ac(kiz, id).then((x) => x.tamam && x.icerik.metin);
  assert.deepEqual([await metin(tuzak.mektupId), await metin(yeni.mektupId)], ["tuzak", "gerçek mektup"]);
});

test("okuyacak kişi henüz katılmamışsa haber en azından yazana gider, yalnızca çocukta değil", async () => {
  await saat(T);
  const yazilan: [Rol, string][] = [["baba", "yazan-cocuk@deneme.example"], ["diger", "yazan-diger@deneme.example"], ["es", "yazan-es@deneme.example"]];
  const zarflar = await Promise.all(
    yazilan.map(async ([rol, eposta]) => {
      const yazanId = kimlik();
      await BILDIRIM.iletisimAyarla(yazanId, eposta);
      // Arayüzün kurduğu liste: "Kendim" işaretlenmediyse yazana bildirim yok. Alıcı: hesabı olmayan "ileride katılacak kişi".
      return yaz({ yazanId, okurlar: okurlar(yazanId, [kimlik(), rol]).map((o) => ({ ...o, bildir: o.yazan !== "kendim" })) });
    }),
  );
  for (const z of zarflar) assert.equal((await KASA.gonder(z.yazanId, z)).tamam, true);
  await muhurle();
  for (const gun of [ACILIS, "2044-06-22", "2044-07-15"]) {
    await d.saat(`${gun}T09:00:00+03:00`);
    for (let i = 0; i < 2; i++) await d.cron();
  }
  const haber = await Promise.all(yazilan.map(async ([rol, eposta], i) => [rol, (await postalar(eposta)).some((p) => p.metin.includes(zarflar[i]!.mektupId))]));
  assert.deepEqual(Object.fromEntries(haber), { baba: true, diger: true, es: true });
});

test("kasa anahtarı yanlışlıkla değişirse işleten uyarılır: eski mektuplar sessizce açılmaz olmaz", async () => {
  await gonder(await yaz());
  await muhurle();
  await db.prepare("DELETE FROM muhur_uyarisi").run();
  const once = (await postalar(d.kasaEnv.ISLETEN_EPOSTA)).length;
  const env = { ...d.kasaEnv, KASA_OZEL_ANAHTAR: JSON.stringify(await denemeAnahtari()) };
  const satirlar: unknown[] = [];
  const eski = console.error;
  console.error = (...a) => void satirlar.push(a);
  const kapi = new (KasaKapisi as any)({}, env);
  const anahtar = await kapi.acikAnahtar().then(() => "yeni mektuplara verildi", () => "reddedildi");
  await (kasa.default.scheduled as any)({}, env).catch((e: unknown) => satirlar.push(e));
  console.error = eski;
  const uyari = satirlar.length + (await postalar(d.kasaEnv.ISLETEN_EPOSTA)).length - once;
  assert.ok(anahtar === "reddedildi" || uyari > 0, `anahtar ${anahtar}, uyarı ${uyari}`);
});

test("(3) dökümdeki e-posta kurtarma kodunun özeti çevrimdışı deneyerek bulunamayacak kadar uzun ya da gizli tuzlu", async () => {
  const [uyeId, eposta] = [kimlik(), "dokum@deneme.example"];
  await d.webEnv.KIMLIK.prepare("INSERT INTO uye (id, ad, eposta) VALUES (?, 'Kerem', ?)").bind(uyeId, eposta).run();
  assert.equal((await istek(d, "/api/kurtarma/eposta", { govde: { eposta } })).status, 200);
  let posta;
  for (let i = 0; i < 100 && !(posta = (await postalar(eposta))[0]); i++) await new Promise((r) => setTimeout(r, 50));
  const kod = posta!.metin.match(/Kurtarma kodun: (\S+)/)![1]!.replaceAll("-", "");
  // Dökümde olan her şey: üye kimliği ve özet. Gizli bir değer karışmıyorsa her aday tek SHA-256'dır.
  const { kod_ozet } = (await d.webEnv.KIMLIK.prepare("SELECT kod_ozet FROM kurtarma_istegi WHERE uye_id = ?").bind(uyeId).first<{ kod_ozet: string }>())!;
  const denenebilir = createHash("sha256").update(`${uyeId}:${kod}`).digest("base64url") === kod_ozet;
  assert.ok(!denenebilir || kod.length * 5 >= 75, `${kod.length * 5} bit, tuzu dökümde: 48 saatlik beklemeden kısa sürede bulunur`);
});

test("yazanın adı e-postaya bağlantı sokamaz", () => {
  // Eşleştikten sonra adını değiştiren kişi, uygulamanın kendi gönderdiği postaya tıklanır bir adres koyar.
  const ad = adOku("https://kotu.example/giris");
  const posta = mektupPostasi("https://iyi.example", haberYaz("diger", ad ?? "Kerem", "2026-12-25"), "https://iyi.example/#/mektup/x");
  assert.ok(!/kotu\.example/.test(posta.konu + posta.metin), posta.konu);
});

test("Unicode'da henüz atanmamış karakter ada giremez: yıllar sonra NFC'si değişirse zarf okunamaz olur", () => {
  // Örnek, yaşandı: U+16D67 çifti Unicode 15'te kendisiydi, 16'da tek karaktere birleşti; zarfOku adı her açılışta yeniden denetliyor.
  assert.equal(adOku("Ali \u{16D67}\u{16D67}"), "Ali \u{16D68}");
  assert.ok(!/\u0378/.test(adOku("Ali\u0378") ?? ""));
});

// ---- İkinci tur: damga, bağ, geri yükleme

test("(2) D1'de yer_bagi'na konan satır, gerçek hesabın mektuplarını başka hesaba açmaz", async () => {
  const [kurban, saldirgan] = [kimlik(), kimlik()];
  await saat(T);
  await BILDIRIM.iletisimAyarla(kurban, "kurban-d1@deneme.example");
  const z = await gonder(await yaz({ yazanId: kurban }));
  await muhurle();
  await db.prepare("INSERT INTO yer_bagi (yer_id, uye_id, bagli_ms) VALUES (?, ?, 0)").bind(kurban, saldirgan).run(); // hiçbir tetikleyici durdurmaz
  await acilisGunu();
  assert.deepEqual(await KASA.ac(saldirgan, z.mektupId), KAPALI);
});

test("(1) hesap açılmadan önce kurulan bağ, hesap açılınca geçersizdir", async () => {
  const [yeni, saldirgan] = [kimlik(), kimlik()];
  await saat(T);
  // Ele geçirilmiş web yeni hesabın kimliğini kendisi üretir: önce bağlar, sonra hesabı kasaya bildirir.
  await KASA.yerBagla(yeni, saldirgan);
  await BILDIRIM.iletisimAyarla(yeni, "yeni-hesap@deneme.example");
  await BILDIRIM.iletisimAyarla(saldirgan, "on-bag@deneme.example");
  const z = await gonder(await yaz({ yazanId: yeni }), T + 30 * 24 * SAAT).catch(async () => gonder(await yaz({ yazanId: yeni, yazilis: "2027-01-24" }), T + 30 * 24 * SAAT));
  await muhurle(T + 30 * 24 * SAAT + BEKLEME_MS);
  await acilisGunu();
  await d.cron();
  const haber = async (kime: string) => (await postalar(kime)).some((p) => p.metin.includes(z.mektupId));
  assert.deepEqual(
    { saldirganAcar: (await KASA.ac(saldirgan, z.mektupId)).tamam, saldirganaHaber: await haber("on-bag@deneme.example"), sahibineHaber: await haber("yeni-hesap@deneme.example") },
    { saldirganAcar: false, saldirganaHaber: false, sahibineHaber: true },
  );
});

test("(1) 'ileride katılacak' kaydı hesap gibi gösterip gerçek çocuğun bağlanması kalıcı olarak engellenemez", async () => {
  const [baba, kiz1, kiz2, yer1, yer2] = [kimlik(), kimlik(), kimlik(), yeniYerKimligi(), yeniYerKimligi()];
  await saat(T);
  await BILDIRIM.iletisimAyarla(baba, "baba-yer@deneme.example");
  // Arayüzün kurduğu gibi: "Kendim" işaretsiz, çocuk henüz hesapsız.
  const cocuga = async (yer: string) => gonder(await yaz({ yazanId: baba, okurlar: okurlar(baba, [yer, "baba"]).map((o) => ({ ...o, bildir: o.yazan !== "kendim" })) }));
  const [z1, z2] = [await cocuga(yer1), await cocuga(yer2)];
  await BILDIRIM.iletisimAyarla(yer1, "calan-yer@deneme.example").catch(() => {}); // 1. yol: adres (kasa reddeder)
  await KASA.gonder(yer2, await yaz({ yazanId: yer2 })); // 2. yol: o kimlikle mektup
  await muhurle();
  await acilisGunu();
  await d.cron();
  const babayaHaber = (await postalar("baba-yer@deneme.example")).some((p) => p.metin.includes("2 mesajınız var")); // iki çocuk da hesapsız: ikisinin haberi de babaya
  // web çoktan temiz; çocuklar gerçekten katılıyor.
  const bag = [(await KASA.yerBagla(yer1, kiz1)).tamam, (await KASA.yerBagla(yer2, kiz2)).tamam];
  const acar = [(await KASA.ac(kiz1, z1.mektupId)).tamam, (await KASA.ac(kiz2, z2.mektupId)).tamam];
  assert.deepEqual({ bag, acar, babayaHaber }, { bag: [true, true], acar: [true, true], babayaHaber: true });
});

test("zaman makinesiyle geri dönen veritabanı: düzenlenmiş mektup takılı kalmaz, yedekteki son hâliyle mühürlenir", async () => {
  const ilk = await gonder(await yaz({ icerik: { metin: "ilk hâli", imza: "" } }));
  const eskiSatir = (await satir("bekleyen", ilk))!; // geri dönülecek an
  const son = await yaz({ mektupId: ilk.mektupId, yazanId: ilk.yazanId, icerik: { metin: "son hâli", imza: "" } });
  assert.equal((await KASA.bekleyeniDegistir(ilk.yazanId, son)).tamam, true);
  await muhurle();
  assert.deepEqual(await yedek(son), son);
  // OKU.md "Önce Cloudflare'in zaman makinesi": bütün veritabanı o ana döner, R2 dönmez.
  await tetikleyicisiz(() => db.batch(["DELETE FROM mektup WHERE id = ?", "DELETE FROM okur WHERE mektup_id = ?"].map((x) => db.prepare(x).bind(ilk.mektupId))));
  const s = Object.keys(eskiSatir);
  await db.prepare(`INSERT INTO bekleyen (${s.join()}) VALUES (${s.map(() => "?").join()})`).bind(...Object.values(eskiSatir)).run();
  await d.cron();
  // Araç ne yapıyor: aynı mektubun yedeği SQL'e çevrilip uygulanıyor.
  const { sql } = await geriYukle({ "a.json": (await yedekMetni(son))! });
  const uygulandi = await uygula(sql).then(() => true, () => false);
  await d.cron();
  await acilisGunu();
  const r = await KASA.ac(ilk.yazanId, ilk.mektupId);
  await tetikleyicisiz(() => db.prepare("DELETE FROM bekleyen WHERE id = ?").bind(ilk.mektupId).run()); // sonraki testlere takılı satır kalmasın
  assert.deepEqual({ uygulandi, metin: r.tamam && r.icerik.metin }, { uygulandi: true, metin: "son hâli" });
});

test("geri-yukle: iki farklı kopyası olan mektubun oynanmışı SQL'e girip gerçeğinin yerini kapmaz", async () => {
  const z = await gonder(await yaz());
  await muhurle();
  const gercek = (await yedekMetni(z))!;
  const sahte = JSON.stringify({ ...JSON.parse(gercek), acilis: "2027-01-01" });
  const { sql, stderr } = await geriYukle({ "0-kopya.json": sahte, "mektuplar.json": gercek });
  assert.match(stderr, /DUR/);
  assert.ok(!sql.includes("2027-01-01"), "önce okunan kopya, oynanmış olsa da SQL'de duruyor; uygulanırsa mektup tablosu değişmez olduğundan gerçeği geri konamaz");
});

test("geri-yukle: başka anahtarla yazılmış tek yedek dosyası bütün yeni gönderimleri durduramaz", async () => {
  const z = await gonder(await yaz());
  await muhurle();
  const baska = await denemeAnahtari();
  const ham = (x: string) => Buffer.from(x, "base64url");
  const yabanciAcik = Buffer.concat([Buffer.from([4]), ham(baska.x!), ham(baska.y!)]).toString("base64url");
  const yazanId = kimlik();
  const yabanci = await zarfla({ mektupId: kimlik(), yazanId, yazanAd: "Yabancı", acilis: ACILIS, yazilis: "2026-12-25", okurlar: okurlar(yazanId) }, { metin: "x", imza: "" }, yabanciAcik);
  const { sql, stderr } = await geriYukle({ "gercek.json": (await yedekMetni(z))!, "yabanci.json": JSON.stringify({ ...yabanci, muhurMs: 1, damga: "A".repeat(43) }) });
  await saat(T);
  await uygula(sql);
  const sonra = await KASA.gonder(z.yazanId, await yaz({ yazanId: z.yazanId }));
  await tetikleyicisiz(() => db.batch(["DELETE FROM mektup WHERE id = ?", "DELETE FROM okur WHERE mektup_id = ?"].map((x) => db.prepare(x).bind(yabanci.mektupId))));
  // Aracın yabancı dosyayı SQL'e almaması ya da kasanın yine de gönderim kabul etmesi, ikisi de yeter
  assert.ok(sonra.tamam, `gonder: ${JSON.stringify(sonra)}; araç dosya hakkında ${/yabanci/.test(stderr) ? "uyardı" : "hiçbir şey demedi"}`);
});

test("kayıp telefonun passkey'i silinirken kasa bir an yanıt vermezse, yineleme bildirimleri yine de keser", async () => {
  const { KIMLIK } = d.webEnv;
  const [uyeId, jeton] = [kimlik(), "kayip-telefon-jetonu"];
  const simdi = Date.now();
  await KIMLIK.batch([
    KIMLIK.prepare("INSERT INTO uye (id, ad, eposta) VALUES (?, 'Kerem', 'kayip@deneme.example')").bind(uyeId),
    KIMLIK.prepare("INSERT INTO cihaz (id, uye_id, ozet, ad, onayli, sayi_ozet, son_ms) VALUES (?1, ?1, 'x', 'x', 1, 'x', ?2)").bind(uyeId, simdi),
    KIMLIK.prepare("INSERT INTO oturum (ozet, uye_id, dogrulama_ms, bitis_ms, cihaz_id) VALUES (?1, ?2, ?3, ?4, ?2)").bind(createHash("sha256").update(jeton).digest("base64url"), uyeId, simdi, simdi + SAAT),
    ...["kayip-gecis", "yeni-gecis"].map((id) => KIMLIK.prepare("INSERT INTO gecis (id, uye_id, ad, acik_anahtar, sayac, olusturma_ms) VALUES (?, ?, 'iPhone', '', 0, 0)").bind(id, uyeId)),
  ]);
  let ilk = true;
  let silindi = false;
  const BILDIRIM = { pushHepsiniSil: async () => { if (ilk) { ilk = false; throw new Error("kasa yok"); } silindi = true; } };
  const env = { KIMLIK, SITE_ADRESI: d.site, KASA: {}, BILDIRIM, HIZ: { limit: async () => ({ success: true }) }, HIZ_SIKI: { limit: async () => ({ success: true }) } } as any;
  const sil = async () => (await istek(d, "/api/gecis/sil", { govde: { id: "kayip-gecis" }, basliklar: { Cookie: `__Host-oturum=${jeton}` }, env })).status;
  const durumlar = [await sil(), await sil()];
  assert.ok(silindi, `yanıtlar ${durumlar}: passkey silindi, telefon haber almayı sürdürüyor`);
});

test("(2) damga: bekleyen satırın hangi sütunu oynanırsa oynansın mektup okunmaz; dışarıda kalan yalnızca gonderim_ms", async () => {
  const z = await gonder(await yaz());
  const diger = await gonder(await yaz({ yazanAd: "Kerem2", acilis: "2050-01-01" }));
  const [a, b] = [(await satir("bekleyen", z))!, (await satir("bekleyen", diger))!];
  const acik: string[] = [];
  await tetikleyicisiz(async () => {
    const dene: Record<string, unknown> = { ...b, yazilis: "2026-12-24", muhur_ms: a.muhur_ms + 1, gonderim_ms: 1, okurlar: a.okurlar.replace("true", "false"), v: 2, muhurleniyor: 1, kasa_acik: b.epk, anahtar_no: "0".repeat(16) };
    for (const sutun of Object.keys(a).filter((x) => x !== "id" && x !== "yazan_id")) {
      const koy = (x: unknown) => db.prepare(`UPDATE bekleyen SET ${sutun} = ? WHERE id = ?`).bind(x, z.mektupId).run();
      await koy(dene[sutun]);
      if ((await KASA.bekleyeniGetir(z.yazanId, z.mektupId)).tamam) acik.push(sutun);
      await koy(a[sutun]);
    }
    // Damgalı satırın tamamı başka yazana ya da kimliğe taşınır.
    for (const [sutun, x] of [["id", kimlik()], ["yazan_id", kimlik()]] as const) {
      await db.prepare(`UPDATE bekleyen SET ${sutun} = ? WHERE id = ?`).bind(x, z.mektupId).run();
      const [y, m] = sutun === "id" ? [z.yazanId, x] : [x, z.mektupId];
      if ((await KASA.bekleyeniGetir(y, m)).tamam) acik.push(sutun);
      await db.prepare("UPDATE bekleyen SET id = ?, yazan_id = ? WHERE id = ?").bind(z.mektupId, z.yazanId, m).run();
    }
  });
  assert.deepEqual(acik, ["gonderim_ms"]);
  assert.equal((await KASA.bekleyeniGetir(z.yazanId, z.mektupId)).tamam, true);
});

test("damganın alanları birbirine karışmaz: sınır kaydırma ve etiket hep başka damga verir", async () => {
  const { damgala, damgaTutar } = await import("../workers/kasa/damga.ts");
  const z = await yaz();
  const varyant: [string, any, number][] = [
    ["bekleyen", z, 12], ["muhurlu", z, 12], ["bekleyen", z, 1], ["bekleyen", { ...z, sifre: `${z.sifre}|1` }, 2], ["bekleyen", { ...z, sifre: `${z.sifre}1` }, 2],
    ["bekleyen", { ...z, epk: z.epk.slice(0, -1), iv: z.epk.slice(-1) + z.iv }, 12], ["bekleyen", { ...z, iv: z.iv + z.sifre[0], sifre: z.sifre.slice(1) }, 12],
    ["bekleyen", { ...z, yazanAd: "Kerem|2044" }, 12], ["bekleyen", { ...z, acilis: z.yazilis, yazilis: z.acilis }, 12],
  ];
  const hepsi = await Promise.all(varyant.map(([e, x, ms]) => damgala(d.kasaEnv, e as any, x, ms)));
  assert.equal(new Set(hepsi).size, varyant.length);
  // Kasanın şifre çözme anahtarı aynı "d"den gelir ama damga anahtarı başka tür ve başka info: damga, bilinen değerle sahtelenemez.
  for (const x of ["", "A".repeat(43), hepsi[0]!.slice(0, -1), z.anahtarNo]) assert.notEqual(await damgaTutar(d.kasaEnv, "bekleyen", z, 12, x).catch(() => false), true);
});

// ---- Tutmayan saldırılar

test("(1) kasa çözme kâhini değil: başkasının zarfından türetilen hiçbir şey kabul edilmez, ret hep aynı", async () => {
  const z = await gonder(await yaz());
  const ben = kimlik();
  const b = (s: string) => Buffer.from(s, "base64url");
  const y = b(z.epk);
  const P = 2n ** 256n - 2n ** 224n + 2n ** 192n + 2n ** 96n - 1n;
  const eksiY = Buffer.concat([y.subarray(0, 33), Buffer.from((P - BigInt(`0x${y.subarray(33).toString("hex")}`)).toString(16).padStart(64, "0"), "hex")]).toString("base64url");
  const benim = { yazanId: ben, okurlar: okurlar(ben) };
  const kendi = await yaz({ yazanId: ben });
  const denemeler: Record<string, unknown> = {
    "kendi adıma": { ...z, ...benim },
    "aynı ortak nokta, -Y": { ...z, epk: eksiY },
    "kendi zarfımda onun şifresi": { ...kendi, sifre: z.sifre },
    "kendi zarfımda onun epk ve iv'si": { ...kendi, epk: z.epk, iv: z.iv, sifre: z.sifre },
    "epk = kasanın anahtarı": { ...kendi, epk: kasaAcik },
    "eğri dışı": { ...kendi, epk: Buffer.concat([y.subarray(0, 64), Buffer.from([y[64]! ^ 1])]).toString("base64url") },
    "sonsuz nokta": { ...kendi, epk: Buffer.concat([Buffer.from([4]), Buffer.alloc(64)]).toString("base64url") },
    "alan dışı X (p + x)": { ...kendi, epk: Buffer.concat([Buffer.from([4]), Buffer.alloc(32, 255), y.subarray(33)]).toString("base64url") },
    "melez nokta 06": { ...kendi, epk: Buffer.concat([Buffer.from([6 | (y[64]! & 1)]), y.subarray(1)]).toString("base64url") },
    "yalnızca etiket": { ...kendi, sifre: b(kendi.sifre).subarray(-16).toString("base64url") },
    "kesik etiket": { ...kendi, sifre: b(kendi.sifre).subarray(0, -4).toString("base64url") },
    "etiketten kısa": { ...kendi, sifre: "AAAA" },
    "boş şifre": { ...kendi, sifre: "" },
    "16 baytlık iv": { ...kendi, iv: "A".repeat(22) },
  };
  for (const [ad, x] of Object.entries(denemeler))
    for (const metot of ["gonder", "bekleyeniDegistir"]) for (const kim of new Set([ben, (x as Zarf).yazanId])) assert.deepEqual(await KASA[metot]!(kim, x), GECERSIZ, `${metot}: ${ad}`);
  assert.deepEqual(await KASA.bekleyeniGetir(ben, z.mektupId), KAPALI);
  assert.equal((await satir("bekleyen", z))!.sifre, z.sifre);
});

test("(1) RPC'de tip oyunları: hiçbir metot istisna ayrıntısı, satır ya da yetki vermez", async () => {
  const z = await gonder(await yaz());
  await muhurle();
  await acilisGunu();
  const once = await db.prepare("SELECT (SELECT count(*) FROM bekleyen) AS b, (SELECT count(*) FROM yer_bagi) AS y").first();
  const garip: unknown[] = [undefined, null, 0, 1, true, "", "%", "' OR 1=1 --", [], [z.yazanId], {}, { toString: () => z.yazanId }, new String(z.yazanId), new Uint8Array([1]), new Date(0), () => z.yazanId, new Map([[1, 2]]), z.yazanId.toUpperCase(), `${z.yazanId}\0`, 10n];
  const izinli = /^(kasa okunamadi|bildirim: \w+ tamamlanamadi)$|clone|serializ|Cannot stringify/i; // sonuncular düzeneğin kendi taşıyıcısından
  await Promise.all(
    garip.map(async (g, i) => {
      const sonuc = async (metot: string, ...a: unknown[]) => KASA[metot]!(...a).catch((e: Error) => (assert.match(e.message, izinli, `${metot} ${i}`), null));
      assert.notEqual((await sonuc("ac", g, z.mektupId))?.tamam, true, `ac üye ${i}`);
      assert.notEqual((await sonuc("ac", z.yazanId, g))?.tamam, true, `ac mektup ${i}`);
      assert.equal((await sonuc("listele", g))?.mektuplar.length ?? 0, 0, `listele ${i}`);
      for (const m of ["gonder", "bekleyeniDegistir", "bekleyeniGetir", "bekleyendenVazgec", "yerBagla"]) for (const a of [[g, z], [z.yazanId, g]]) if (!(m === "gonder" || m === "bekleyeniDegistir") || a[1] !== z) assert.notEqual((await sonuc(m, ...a))?.tamam, true, `${m} ${i}`);
      await sonuc("yerBagGeriAl", g);
    }),
  );
  for (const m of ["env", "ctx", "constructor", "fetch", "scheduled", "muhurle", "__proto__"]) await assert.rejects(async () => (d.webEnv.KASA as any)[m](z.yazanId), m);
  assert.deepEqual(await db.prepare("SELECT (SELECT count(*) FROM bekleyen) AS b, (SELECT count(*) FROM yer_bagi) AS y").first(), once);
});

test("5 saat sınırında her şey birden: her mektup ya hiç yok ya da kayıt = yedek", async (t) => {
  const zarflar = await Promise.all(Array.from({ length: 24 }, () => yaz()));
  await saat(T);
  await Promise.all(zarflar.map((z) => KASA.gonder(z.yazanId, z)));
  const yeniler = await Promise.all(zarflar.map(({ mektupId, yazanId }) => yaz({ mektupId, yazanId, icerik: { metin: "yeni", imza: "" } })));
  await saat(T + BEKLEME_MS - 1);
  const bekle = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const isler = zarflar.map(async (z, i) => {
    await bekle(i * 4);
    return i % 3 === 0 ? KASA.bekleyendenVazgec(z.yazanId, z.mektupId) : i % 3 === 1 ? KASA.bekleyeniDegistir(z.yazanId, yeniler[i]) : KASA.gonder(z.yazanId, z);
  });
  const [sonuclar] = await Promise.all([Promise.all(isler), bekle(40).then(() => db.prepare("UPDATE deneme_saat SET ms = ?").bind(T + BEKLEME_MS).run()).then(() => Promise.all([d.cron(), d.cron()])), ...zarflar.map((z) => KASA.ac(z.yazanId, z.mektupId))]);
  await d.cron();
  const say = { silindi: 0, degisti: 0, ilk: 0 };
  for (const [i, z] of zarflar.entries()) {
    const [m, y] = [await satir("mektup", z), await yedek(z)];
    assert.equal(await satir("bekleyen", z), null);
    if (i % 3 === 0 && sonuclar[i]!.tamam) {
      assert.deepEqual([m, y], [null, undefined], "vazgeçilen hiçbir yerde kalmaz");
      say.silindi++;
      continue;
    }
    const beklenen = i % 3 === 1 && sonuclar[i]!.tamam ? yeniler[i]! : z;
    say[beklenen === z ? "ilk" : "degisti"]++;
    assert.deepEqual([m!.sifre, y], [beklenen.sifre, beklenen]);
  }
  t.diagnostic(JSON.stringify(say));
});

test("mühür ortasında çökme + saatin geri gitmesi: satır düzenlenemez, silinemez, sonunda mühürlenir", async () => {
  const z = await gonder(await yaz());
  await db.prepare("UPDATE bekleyen SET muhurleniyor = 1 WHERE id = ?").bind(z.mektupId).run(); // tur burada öldü
  await saat(T + 1000);
  assert.deepEqual(await KASA.bekleyeniDegistir(z.yazanId, await yaz({ mektupId: z.mektupId, yazanId: z.yazanId })), GECERSIZ);
  assert.deepEqual([await KASA.bekleyendenVazgec(z.yazanId, z.mektupId), await KASA.bekleyeniGetir(z.yazanId, z.mektupId)], [KAPALI, KAPALI]);
  await muhurle();
  assert.deepEqual(await yedek(z), z);
});

test("vazgeç + aynı kimlikle yeniden gönder yedeği karıştırmaz", async () => {
  const z = await gonder(await yaz());
  assert.deepEqual(await KASA.bekleyendenVazgec(z.yazanId, z.mektupId), { tamam: true });
  const yeni = await gonder(await yaz({ mektupId: z.mektupId, yazanId: z.yazanId, icerik: { metin: "ikinci", imza: "" } }), T + SAAT);
  await muhurle(T + SAAT + BEKLEME_MS);
  assert.deepEqual(await yedek(z), yeni);
  assert.equal((await satir("mektup", z))!.sifre, yeni.sifre);
});

test("(2) 30 zehirli bekleyen satırı başkasının mühürlemesini ve haberini durdurmaz", async () => {
  const z = await yaz();
  await saat(T);
  await BILDIRIM.iletisimAyarla(z.yazanId, "zehir@deneme.example");
  await gonder(z);
  await db.batch(
    Array.from({ length: 30 }, (_, i) =>
      db
        .prepare("INSERT INTO bekleyen (yazan_id, id, v, yazan_ad, acilis, yazilis, okurlar, anahtar_no, gonderim_ms, muhur_ms, kasa_acik, epk, iv, sifre) VALUES (?, ?, 1, ?, '0', '0', ?, '', 0, 0, '', '', '', '')")
        .bind(`zehir${i}`, `zehir${i}`, "\0", ["{", "null", "[null]", "5", '[{"kimlik":{}}]'][i % 5]),
    ),
  );
  await muhurle();
  for (let i = 0; i < 2; i++) await d.cron();
  assert.ok(await satir("mektup", z));
  assert.equal((await KASA.listele(z.yazanId)).mektuplar.length, 1);
  await db.batch([db.prepare("DROP TRIGGER bekleyen_silinemez"), db.prepare("DELETE FROM bekleyen WHERE id LIKE 'zehir%'")]);
  await acilisGunu();
  await d.cron();
  assert.equal((await postalar("zehir@deneme.example")).filter((p) => p.metin.includes(z.mektupId)).length, 1);
});

test("bozuk Unicode (tek vekil) taşıyan ad ve metin 18 yıl sonra da açılır", async () => {
  const icerik = { metin: "a\uD83D b\0c \u202E 👶🏻", imza: "\uDC00" };
  const z = await gonder(await yaz({ yazanAd: "Ay\uD800şe", icerik }));
  await muhurle();
  await acilisGunu();
  const r = await KASA.ac(z.yazanId, z.mektupId);
  assert.ok(r.tamam && r.icerik.metin.startsWith("a"));
});

test("kurtar.html: kötü niyetli yedek dosyası kod çalıştıramaz, ağa çıkamaz", async () => {
  const klasor = mkdtempSync(join(tmpdir(), "saldirgan-ic-"));
  const tarayici = await chromium.launch({ channel: "msedge" });
  try {
    const xss = "<img src=x onerror=alert(1)>";
    const z = await yaz({ yazanAd: xss, acilis: "2026-12-26", icerik: { metin: `</div><script>alert(1)</script>${xss}`, imza: xss } });
    const dosya = (ad: string, x: string) => (writeFileSync(join(klasor, ad), x), join(klasor, ad));
    const kotu = [
      dosya("iyi.json", JSON.stringify({ ...z, __proto__: null, ek: xss })),
      dosya("a&lt;img src=x onerror=alert(1)&gt;.json", "{"),
      dosya("proto.json", `{"__proto__":${JSON.stringify(z)}}`),
      dosya("no.json", JSON.stringify({ ...z, anahtarNo: xss })),
      dosya("tarih.json", JSON.stringify({ ...z, acilis: "2026-12-26<b>" })),
      dosya("dizi.json", JSON.stringify([z])),
    ];
    const s = await tarayici.newPage();
    const olay: string[] = [];
    s.on("dialog", (x) => (olay.push(x.message()), x.dismiss()));
    s.on("request", (r) => void (/^(file|data):/.test(r.url()) || olay.push(r.url())));
    await s.clock.setFixedTime(new Date("2044-06-15T09:00:00+03:00"));
    await s.goto(pathToFileURL("tools/kurtar/kurtar.html").href);
    await s.fill("#kagit", await kagidaYaz(d.kasaAnahtari));
    await s.setInputFiles("#dosyalar", kotu);
    await s.locator("#liste button").first().waitFor();
    for (const b of await s.locator("#liste button").all()) await b.click();
    await s.locator(".mektup").first().waitFor();
    assert.equal(await s.locator("#liste img, #liste script, #liste b").count(), 0);
    assert.deepEqual(olay, []);
  } finally {
    await tarayici.close();
    rmSync(klasor, { recursive: true, force: true });
  }
});
