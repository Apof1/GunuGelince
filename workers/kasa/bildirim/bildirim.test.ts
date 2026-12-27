import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import { after, beforeEach, test } from "node:test";
import { b64u, type Okur, type Rol, yeniYerKimligi } from "../../../shared/bicim.ts";
import { zarfla } from "../../../shared/kripto.ts";
import { UYGULAMA_ADI } from "../../../shared/metin.ts";
import type { HesapPostasi } from "../../../shared/rpc.ts";
import { kur } from "../../../tools/duzenek.ts";
import type { Eposta } from "../ortam.ts";

// Tur çoğunlukla Node'da çalışır ki push istekleri internete çıkmadan yakalansın. Verisi gerçek (yerel) D1'dir.
registerHooks({
  resolve: (ad, baglam, sonraki) =>
    ad === "cloudflare:workers"
      ? { url: "data:text/javascript,export class WorkerEntrypoint { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }", shortCircuit: true }
      : sonraki(ad, baglam),
});

const d = await kur();
after(() => d.kapat());
const { ortam } = await import("../ortam.ts");
await import("../index.deneme.ts");
const { muhurleriBas } = await import("../kasa.ts");
const { BildirimKapisi, zamanlanmis } = await import("./index.ts");
const env = d.kasaEnv;
const { MEKTUPLAR: db } = env;
const { KASA } = d.webEnv;
const kapi = new BildirimKapisi({} as any, env);
const { kasaAcik } = await KASA.acikAnahtar();
const ILK_GUN = "2026-12-25T12:00:00+03:00";
const SIR = "Papatya-tarlası-sırrı";

// ---- Sahte push servisi

interface Cihaz {
  endpoint: string;
  durum: number; // servisin vereceği yanıt; 0 bağlantı hatası
  ozel: CryptoKey;
  acik: Uint8Array<ArrayBuffer>;
  auth: Uint8Array<ArrayBuffer>;
  gelen: { title: string; body: string; navigate: string; lang: string; silent: boolean }[];
}
const cihazlar = new Map<string, Cihaz>();
let istekSayisi = 0;
const gercekFetch = globalThis.fetch;
globalThis.fetch = async (girdi, init) => {
  const c = cihazlar.get(String(girdi));
  if (!c) {
    assert.match(String(girdi), /^http:\/\/(localhost|127\.0\.0\.1)/, "test internete çıkmaz");
    return gercekFetch(girdi, init);
  }
  istekSayisi++;
  if (!c.durum) throw new TypeError(`bağlanılamadı ${c.endpoint}`);
  if (c.durum < 300) {
    const yuk = JSON.parse(await coz(c, init!.body as Uint8Array<ArrayBuffer>));
    assert.equal(yuk.web_push, 8030);
    c.gelen.push(yuk.notification);
  }
  return new Response(null, { status: c.durum });
};

/** Telefonun yaptığı: RFC 8291 bölüm 3.4, alıcı tarafı. */
async function coz(c: Cihaz, govde: Uint8Array<ArrayBuffer>): Promise<string> {
  const [salt, sunucu, sifre] = [govde.slice(0, 16), govde.slice(21, 86), govde.slice(86)];
  const hkdf = async (girdi: BufferSource, tuz: BufferSource, info: Uint8Array<ArrayBuffer>, n: number) =>
    crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: tuz, info }, await crypto.subtle.importKey("raw", girdi, "HKDF", false, ["deriveBits"]), n * 8);
  const y = (s: string) => new TextEncoder().encode(s);
  const ecdh = { name: "ECDH", public: await crypto.subtle.importKey("raw", sunucu, { name: "ECDH", namedCurve: "P-256" }, false, []) };
  const ikm = await hkdf(await crypto.subtle.deriveBits(ecdh, c.ozel, 256), c.auth, new Uint8Array([...y("WebPush: info\0"), ...c.acik, ...sunucu]), 32);
  const k = await crypto.subtle.importKey("raw", await hkdf(ikm, salt, y("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["decrypt"]);
  const duz = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: await hkdf(ikm, salt, y("Content-Encoding: nonce\0"), 12) }, k, sifre));
  assert.equal(duz.at(-1), 2);
  return new TextDecoder().decode(duz.subarray(0, -1));
}

async function yeniCihaz(durum = 201) {
  const cift = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const acik = new Uint8Array((await crypto.subtle.exportKey("raw", cift.publicKey)) as ArrayBuffer);
  const c: Cihaz = { endpoint: `https://web.push.apple.com/${randomUUID()}`, durum, ozel: cift.privateKey, acik, auth: crypto.getRandomValues(new Uint8Array(16)), gelen: [] };
  cihazlar.set(c.endpoint, c);
  return { c, abonelik: { endpoint: c.endpoint, expirationTime: null, keys: { p256dh: b64u(acik), auth: b64u(c.auth) } } };
}
async function cihazEkle(uyeId: string, durum = 201): Promise<Cihaz> {
  const { c, abonelik } = await yeniCihaz(durum);
  assert.deepEqual(await kapi.pushEkle(uyeId, abonelik), { tamam: true });
  return c;
}

// ---- Yardımcılar

const kimlik = () => randomUUID() as string;
let sayac = 0;
async function uye(onEk = "uye") {
  const u = { id: kimlik(), eposta: `${onEk}@${++sayac}.example` };
  await kapi.iletisimAyarla(u.id, u.eposta);
  return u;
}
type Uye = Awaited<ReturnType<typeof uye>>;
const okur = (kimlik: string, yazan: Rol, bildir = true): Okur => ({ kimlik, yazan, bildir });

interface Istek {
  acilis?: string;
  gonderim?: string; // "gönder" denen an
  kendine?: boolean;
  yazanAd?: string;
}
async function gonder(yazan: Uye, okurlar: Okur[], { acilis = "2027-01-10", gonderim = ILK_GUN, kendine = false, yazanAd = "Ümit" }: Istek = {}): Promise<string> {
  await d.saat(gonderim);
  const mektupId = kimlik();
  const liste = [okur(yazan.id, "kendim", kendine), ...okurlar].sort((a, b) => (a.kimlik < b.kimlik ? -1 : 1));
  const z = await zarfla({ mektupId, yazanId: yazan.id, yazanAd, acilis, yazilis: gonderim.slice(0, 10), okurlar: liste }, { metin: SIR, imza: "Baban" }, kasaAcik);
  assert.equal((await KASA.gonder(yazan.id, z)).tamam, true);
  return mektupId;
}
async function muhurlu(yazan: Uye, okurlar: Okur[], i: Istek = {}): Promise<string> {
  const id = await gonder(yazan, okurlar, i);
  await d.saat(new Date(Date.parse(i.gonderim ?? ILK_GUN) + 5 * 3_600_000).toISOString());
  await muhurleriBas(env);
  return id;
}
/** Saati kurar ve bildirim turunu çalıştırır. */
async function tur(an: string) {
  await d.saat(`${an}:00+03:00`);
  await zamanlanmis(env);
}
const YILLIK = "Hâlâ buradayız";
const butunPosta = async (u: Uye) => (await d.posta()).filter((p) => p.kime === u.eposta);
const posta = async (u: Uye) => (await butunPosta(u)).filter((p) => p.konu !== YILLIK).map((p) => p.konu);
const bekleyen = () => db.prepare("SELECT count(*) AS n FROM gonderim").first<number>("n");

// Her test yalnızca kendi hesaplarını görsün: eski mektupların haber verilecek kimsesi kalmaz.
beforeEach(async () => {
  await db.batch(["iletisim", "cihaz", "gonderim", "takip", "deneme_posta"].map((t) => db.prepare(`DELETE FROM ${t}`)));
  cihazlar.clear();
  istekSayisi = 0;
  await d.saat(ILK_GUN);
});

const BABA = "Babanız size 25 Aralık 2026'da bir mesaj gönderdi.";
const HATIRLATMA = "25 Aralık 2026'da size bırakılan mesaj hâlâ okunmayı bekliyor.";

// ---- Gün 0

test("gerçek cron: 08:59'da yok, 09:00'da bir kez, ikinci turda yine bir", async () => {
  const [baba, kizi] = [await uye(), await uye()];
  const id = await gonder(baba, [okur(kizi.id, "baba")]);
  const haberler = async () => (await d.posta()).filter((p) => p.kime !== "isleten@deneme.example"); // ilk cron işletene kurulum postası atar
  await d.saat("2026-12-25T17:00:00+03:00");
  await d.cron();
  await d.saat("2027-01-09T23:59:59+03:00");
  await d.cron();
  await d.saat("2027-01-10T08:59:59+03:00");
  await d.cron();
  assert.deepEqual(await haberler(), [], "mühürde de gününden önce de haber yok");
  await d.saat("2027-01-10T09:00:00+03:00");
  await d.cron();
  await d.cron();
  const [p, ...fazla] = await haberler();
  assert.deepEqual(fazla, []);
  assert.deepEqual([p!.kime, p!.konu], [kizi.eposta, BABA]);
  assert.ok(p!.metin.includes(BABA) && p!.metin.includes(`${d.site}/#/mektup/${id}`) && p!.metin.includes(UYGULAMA_ADI));
});

test("her role kendi cümlesi, e-postada ve cihazda aynı", async () => {
  const beklenen: [Rol, string][] = [
    ["es", "Eşiniz bugüne 25 Aralık 2026'da bir not bırakmış."],
    ["anne", "Anneniz size 25 Aralık 2026'da bir mesaj gönderdi."],
    ["baba", BABA],
    ["cocuk", "Çocuğunuz bugüne 25 Aralık 2026'da bir not bırakmış."],
    ["kiz", "Kızınız bugüne 25 Aralık 2026'da bir not bırakmış."],
    ["ogul", "Oğlunuz bugüne 25 Aralık 2026'da bir not bırakmış."],
    ["diger", 'Yakınınız “Ümit \'O\' & Oğlu” bugüne 25 Aralık 2026\'da bir not bırakmış.'],
  ];
  const yazan = await uye();
  const kisiler = await Promise.all(beklenen.map(() => uye()));
  const telefonlar = [];
  for (const k of kisiler) telefonlar.push(await cihazEkle(k.id));
  const benim = await cihazEkle(yazan.id);
  const htmller: string[] = [];
  const eski = ortam.epostaGonder;
  ortam.epostaGonder = async (e, p: Eposta) => (htmller.push(p.html), eski(e, p));
  try {
    const id = await muhurlu(yazan, kisiler.map((k, i) => okur(k.id, beklenen[i]![0])), { kendine: true, yazanAd: 'Ümit "O" & Oğlu' });
    await tur("2027-01-10T09:00");
    const bildirim = (body: string) => [{ title: UYGULAMA_ADI, body, navigate: `${d.site}/#/mektup/${id}`, lang: "tr", silent: false }];
    for (const [i, [rol, cumle]] of beklenen.entries()) {
      assert.deepEqual(await posta(kisiler[i]!), [cumle], rol);
      assert.deepEqual(telefonlar[i]!.gelen, bildirim(cumle), rol);
    }
    assert.deepEqual(await posta(yazan), ["2026 yılından bir mesajınız var."]);
    assert.deepEqual(benim.gelen, bildirim("2026 yılından bir mesajınız var."));
    assert.ok(!JSON.stringify(await d.posta()).includes(SIR) && !htmller.join().includes(SIR), "mektuptan tek kelime yok");
    assert.ok(htmller.some((h) => h.includes("&#38; Oğlu")) && !htmller.some((h) => h.includes("<img")), "HTML kaçışlı, resimsiz");
    assert.equal(await bekleyen(), 0);
  } finally {
    ortam.epostaGonder = eski;
  }
});

test("bildir:false okur haber almaz; bekleyen ve mührü basılmamış mektup için hiçbir şey gitmez", async () => {
  const [yazan, es, arkadas] = [await uye(), await uye(), await uye()];
  await muhurlu(yazan, [okur(es.id, "es", false), okur(arkadas.id, "diger")]);
  await gonder(yazan, [okur(es.id, "es"), okur(arkadas.id, "diger")]); // hiç mühürlenmiyor
  await tur("2027-01-10T09:00");
  assert.deepEqual([(await posta(yazan)).length, (await posta(es)).length, (await posta(arkadas)).length], [0, 0, 1]);
});

test("aynı güne çok mektup tek bildirim, farklı yazan ya da yazılış günü ayrı", async () => {
  const [baba, anne, kizi] = [await uye(), await uye(), await uye()];
  const telefon = await cihazEkle(kizi.id);
  const idler = [];
  for (let i = 0; i < 3; i++) idler.push(await muhurlu(baba, [okur(kizi.id, "baba")]));
  await muhurlu(anne, [okur(kizi.id, "anne")]);
  await muhurlu(baba, [okur(kizi.id, "baba")], { gonderim: "2027-01-02T12:00:00+03:00" });
  await tur("2027-01-10T09:00");
  const cumleler = ["Babanız size 25 Aralık 2026'da 3 mesaj gönderdi.", "Anneniz size 25 Aralık 2026'da bir mesaj gönderdi.", "Babanız size 2 Ocak 2027'de bir mesaj gönderdi."];
  assert.deepEqual((await posta(kizi)).sort(), cumleler.sort());
  assert.deepEqual(telefon.gelen.map((b) => b.body).sort(), cumleler);
  assert.equal(telefon.gelen.find((b) => b.body.includes("3 mesaj"))!.navigate, `${d.site}/#/raf`);
  // Biri okunsa da kalanlar için tek hatırlatma gider.
  assert.ok((await KASA.ac(kizi.id, idler[0]!)).tamam);
  telefon.gelen = [];
  await tur("2027-01-17T09:00");
  assert.deepEqual(telefon.gelen.map((b) => b.body).sort(), ["2 Ocak 2027'de size bırakılan mesaj hâlâ okunmayı bekliyor.", HATIRLATMA, HATIRLATMA]);
});

test("eşzamanlı turlar her kanala bir kez yollar", async () => {
  const [baba, kizi] = [await uye(), await uye()];
  const telefon = await cihazEkle(kizi.id);
  await muhurlu(baba, [okur(kizi.id, "baba")]);
  await d.saat("2027-01-10T09:00:00+03:00");
  await Promise.all(Array.from({ length: 6 }, () => zamanlanmis(env)));
  assert.deepEqual([(await posta(kizi)).length, telefon.gelen.length], [1, 1]);
});

test("aynı mektubu iki kimlikle okuyan hesap tek haber alır, kendi kimliğinin cümlesiyle", async () => {
  const [baba, kizi, yer] = [await uye(), await uye(), yeniYerKimligi()];
  await KASA.yerBagla(yer, kizi.id);
  await muhurlu(baba, [okur(yer, "baba"), okur(kizi.id, "anne")]);
  await tur("2027-01-10T09:00");
  assert.deepEqual(await posta(kizi), ["Anneniz size 25 Aralık 2026'da bir mesaj gönderdi."]);
});

// ---- Hata ve telafi

test("hata → artan aralıkla yeniden → tek başarı; bozuk kanal diğerini durdurmaz", async () => {
  const [baba, kizi, oglu] = [await uye(), await uye("bozuk"), await uye()];
  const [saglam, bozuk, kopuk] = [await cihazEkle(kizi.id), await cihazEkle(kizi.id, 503), await cihazEkle(kizi.id, 0)];
  const yonlendiren = await cihazEkle(oglu.id, 307);
  await muhurlu(baba, [okur(kizi.id, "baba"), okur(oglu.id, "baba")]);
  await tur("2027-01-10T09:00");
  assert.deepEqual([(await posta(oglu)).length, saglam.gelen.length, istekSayisi], [1, 1, 4]);
  await tur("2027-01-10T09:09");
  assert.equal(istekSayisi, 4, "aralık dolmadan denenmez");
  await tur("2027-01-10T09:15");
  assert.equal(istekSayisi, 7);
  await tur("2027-01-10T09:30");
  assert.equal(istekSayisi, 7, "ikinci aralık daha uzun");
  for (const c of [bozuk, kopuk, yonlendiren]) c.durum = 201;
  await kapi.iletisimAyarla(kizi.id, (kizi.eposta = `yeni@${++sayac}.example`)); // adresini düzeltti: hâlâ gidememiş haber yenisine gider
  await tur("2027-01-10T09:45");
  await tur("2027-01-11T09:00");
  assert.deepEqual(await posta(kizi), [BABA]);
  assert.deepEqual([saglam, bozuk, kopuk, yonlendiren].map((c) => c.gelen.length), [1, 1, 1, 1]);
  assert.equal(await bekleyen(), 1, "yalnızca bozuk eski adrese adres değişikliği haberi");
});

test("aylarca düzelmeyen kanaldan vazgeçilmez, hatırlatma üst üste binmez, düzelince açılış cümlesi gider", async () => {
  const [baba, kizi] = [await uye(), await uye("bozuk")];
  await muhurlu(baba, [okur(kizi.id, "baba")]);
  await tur("2027-01-10T09:00");
  for (let gun = Date.parse("2027-01-11T09:00:00+03:00"); gun < Date.parse("2027-05-01T00:00:00+03:00"); gun += 10 * 86_400_000) {
    await d.saat(new Date(gun).toISOString());
    await zamanlanmis(env);
  }
  assert.equal(await bekleyen(), 1);
  await kapi.iletisimAyarla(kizi.id, (kizi.eposta = `yeni@${++sayac}.example`));
  await tur("2027-05-03T09:00");
  assert.deepEqual(await posta(kizi), [BABA]);
});

test("kilitlenen tur: alınmış ama gönderilmemiş satır kirası bitince gider", async () => {
  const [baba, kizi] = [await uye(), await uye()];
  await muhurlu(baba, [okur(kizi.id, "baba")]);
  const eski = ortam.epostaGonder;
  let birak: (() => void) | undefined;
  ortam.epostaGonder = () => new Promise<void>((r) => (birak = r)); // Worker burada öldürülmüş gibi
  await d.saat("2027-01-10T09:00:00+03:00");
  const olen = zamanlanmis(env);
  while (!birak) await new Promise((r) => setTimeout(r, 10));
  ortam.epostaGonder = eski;
  await tur("2027-01-10T09:05");
  assert.deepEqual(await posta(kizi), [], "kiradayken başka tur almaz");
  await tur("2027-01-10T09:15");
  assert.deepEqual(await posta(kizi), [BABA]);
  birak();
  await olen;
});

test("kaçan cron ertesi sabah telafi edilir; aylar süren duruştan sonra aşamalar üst üste gitmez", async () => {
  const [baba, kizi] = [await uye(), await uye()];
  await muhurlu(baba, [okur(kizi.id, "baba")]);
  await tur("2027-01-12T03:00");
  assert.deepEqual(await posta(kizi), [], "gece değil");
  await tur("2027-01-12T09:00");
  assert.deepEqual(await posta(kizi), [BABA]);
  await tur("2027-01-17T09:00");
  assert.deepEqual(await posta(kizi), [BABA, HATIRLATMA], "gecikme 7. günü kaydırmaz");

  const oglu = await uye();
  await muhurlu(baba, [okur(oglu.id, "baba")], { gonderim: "2027-01-17T12:00:00+03:00", acilis: "2027-02-01" });
  const [ACILIS, SONRA] = ["Babanız size 17 Ocak 2027'de bir mesaj gönderdi.", "17 Ocak 2027'de size bırakılan mesaj hâlâ okunmayı bekliyor."];
  await tur("2027-08-01T09:00");
  await tur("2027-08-02T09:00");
  assert.deepEqual(await posta(oglu), [ACILIS]);
  await tur("2027-08-08T09:00");
  await tur("2027-08-09T09:00");
  assert.deepEqual(await posta(oglu), [ACILIS, SONRA]);
  await tur("2027-08-15T09:00");
  await tur("2028-08-15T09:00");
  assert.deepEqual(await posta(oglu), [ACILIS, SONRA, SONRA]);
});

test("bir turda sınırlı iş, kalan sonraki turda; kimse atlanmaz", async () => {
  const yazan = await uye();
  const okurlar = await Promise.all(Array.from({ length: 19 }, () => uye()));
  await Promise.all(okurlar.slice(0, 10).map((u) => cihazEkle(u.id)));
  await muhurlu(yazan, okurlar.map((u) => okur(u.id, "diger")));
  await tur("2027-01-10T09:00");
  assert.equal(await bekleyen(), 9);
  await tur("2027-01-10T09:15");
  assert.equal(await bekleyen(), 0);
  for (const u of okurlar) assert.equal((await posta(u)).length, 1);
  assert.equal(istekSayisi, 10);
});

test("takılıp kalan eski gönderimler ve yıllık posta yığını yeni haberin önünü kapatmaz", async () => {
  const [baba, kizi, bozuk] = [await uye(), await uye(), await uye("bozuk")];
  await muhurlu(baba, [okur(kizi.id, "baba")]);
  await db
    .prepare(
      `WITH RECURSIVE s (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM s WHERE i < 50)
       INSERT INTO gonderim (uye_id, hedef, tur, mektup_id, mektuplar, yazilis, deneme, sonraki_ms)
       SELECT ?, '', iif(i % 2, 'yillik', 'hatirlatma'), i, '["x"]', '2026-12-25', iif(i % 2, 0, 5), 0 FROM s`,
    )
    .bind(bozuk.id)
    .run();
  await tur("2027-01-10T09:00");
  assert.deepEqual(await posta(kizi), [BABA]);
});

// ---- Gün 7 ve 30

test("7. ve 30. gün yalnızca açmayan hesaba; birinin açması diğerini etkilemez", async () => {
  const [baba, kizi, es] = [await uye(), await uye(), await uye()];
  const id = await muhurlu(baba, [okur(kizi.id, "baba"), okur(es.id, "es")]);
  await tur("2027-01-10T09:00");
  assert.ok((await KASA.ac(kizi.id, id)).tamam);
  await tur("2027-01-16T23:45");
  await tur("2027-01-17T08:59");
  assert.equal((await posta(es)).length, 1);
  for (const an of ["2027-01-17T09:00", "2027-01-17T09:15", "2027-02-08T09:00"]) await tur(an);
  assert.deepEqual((await posta(es)).slice(1), [HATIRLATMA]);
  for (const an of ["2027-02-09T09:00", "2027-02-09T09:15", "2027-06-01T09:00"]) await tur(an);
  assert.deepEqual((await posta(es)).slice(1), [HATIRLATMA, HATIRLATMA]);
  assert.deepEqual(await posta(kizi), [BABA]);
  assert.deepEqual(await posta(baba), [], "bildirim istemeyen yazana hatırlatma da yok");
});

test("yolda kalan hatırlatma, o arada mektup açıldıysa gitmez", async () => {
  const [baba, kizi] = [await uye(), await uye()];
  const id = await muhurlu(baba, [okur(kizi.id, "baba")]);
  await tur("2027-01-10T09:00");
  const telefon = await cihazEkle(kizi.id, 503);
  await tur("2027-01-17T09:00");
  assert.equal(istekSayisi, 1, "sonradan eklenen cihaz geçmiş aşamayı değil yenisini alır");
  assert.ok((await KASA.ac(kizi.id, id)).tamam);
  telefon.durum = 201;
  await tur("2027-01-17T09:15");
  assert.deepEqual([telefon.gelen.length, await bekleyen()], [0, 0]);
});

// ---- İleride katılacak çocuk

test("çocuk bağlı değilken seçilmemiş yazan ve eş alır; sonradan bağlanana geçmiş aşama gitmez, yenisi gider", async () => {
  const [baba, anne, arkadas, yer] = [await uye(), await uye(), await uye(), yeniYerKimligi()];
  await muhurlu(baba, [okur(yer, "baba"), okur(anne.id, "es", false), okur(arkadas.id, "diger", false)]);
  await tur("2027-01-10T09:00");
  assert.deepEqual(await posta(baba), ["2026 yılından bir mesajınız var."]);
  assert.deepEqual(await posta(anne), ["Eşiniz bugüne 25 Aralık 2026'da bir not bırakmış."]);
  assert.deepEqual(await posta(arkadas), []);

  const kizi = await uye();
  assert.ok((await KASA.yerBagla(yer, kizi.id)).tamam);
  await tur("2027-01-12T09:00");
  assert.deepEqual(await posta(kizi), []);
  await tur("2027-01-17T09:00");
  assert.deepEqual(await posta(kizi), [HATIRLATMA]);
  assert.deepEqual([(await posta(baba)).length, (await posta(anne)).length], [1, 1], "çocuk artık burada, seçilmeyenlere gitmez");
});

test("çocuk günü gelmeden bağlandıysa yalnızca çocuk alır", async () => {
  const [baba, anne, kizi, yer] = [await uye(), await uye(), await uye(), yeniYerKimligi()];
  await muhurlu(baba, [okur(yer, "baba"), okur(anne.id, "es", false)]);
  await KASA.yerBagla(yer, kizi.id);
  await tur("2027-01-10T09:00");
  assert.deepEqual([await posta(kizi), await posta(baba), await posta(anne)], [[BABA], [], []]);
});

test("henüz katılmamış eş ya da arkadaş için de haber yazana ve eşine gider, hatırlatmalar dahil", async () => {
  const [yazan, es, digeri] = [await uye(), await uye(), await uye()];
  const id = await muhurlu(yazan, [okur(es.id, "es", false), okur(yeniYerKimligi(), "diger")]);
  await muhurlu(digeri, [okur(yeniYerKimligi(), "es")]);
  for (const an of ["2027-01-10T09:00", "2027-01-17T09:00"]) await tur(an);
  assert.ok((await KASA.ac(es.id, id)).tamam);
  await tur("2027-02-09T09:00");
  const benim = "2026 yılından bir mesajınız var.";
  assert.deepEqual([await posta(yazan), await posta(digeri)], [[benim, HATIRLATMA, HATIRLATMA], [benim, HATIRLATMA, HATIRLATMA]]);
  assert.deepEqual(await posta(es), ["Eşiniz bugüne 25 Aralık 2026'da bir not bırakmış.", HATIRLATMA]);
});

test("damgası tutmayan bağ yok sayılır: haber sahte hesaba değil yazana ve eşine gider", async () => {
  const [baba, anne, saldirgan, kizi] = [await uye(), await uye(), await uye(), await uye()];
  const [yer, dogru] = [yeniYerKimligi(), yeniYerKimligi()];
  await muhurlu(baba, [okur(yer, "baba"), okur(anne.id, "es", false)]);
  await KASA.yerBagla(dogru, kizi.id);
  const ekle = (damga: string) =>
    db.batch([db.prepare("DELETE FROM yer_bagi WHERE yer_id = ?").bind(yer), db.prepare("INSERT INTO yer_bagi (yer_id, uye_id, bagli_ms, damga) VALUES (?, ?, 0, ?)").bind(yer, saldirgan.id, damga)]);
  await ekle((await db.prepare("SELECT damga FROM yer_bagi WHERE yer_id = ?").bind(dogru).first<string>("damga"))!); // başka bağın gerçek damgası
  await tur("2027-01-10T09:00");
  await ekle("bozuk!");
  await tur("2027-01-17T09:00");
  assert.deepEqual((await Promise.all([baba, anne, saldirgan, kizi].map(posta))).map((p) => p.length), [2, 2, 0, 0]);
});

test("yer kimliği hesap yerine geçemez", async () => {
  const yer = yeniYerKimligi();
  await assert.rejects(() => kapi.iletisimAyarla(yer, "yer@x.example"), { message: "bildirim: iletisimAyarla tamamlanamadi" });
  assert.deepEqual(await kapi.pushEkle(yer, (await yeniCihaz()).abonelik), { tamam: false });
  assert.equal(await db.prepare("SELECT (SELECT count(*) FROM iletisim) + (SELECT count(*) FROM cihaz) AS n").first("n"), 0);
});

test("adres gibi görünen ad postada bağlantıya dönüşemez", async () => {
  const [yazan, arkadas] = [await uye(), await uye()];
  const telefon = await cihazEkle(arkadas.id);
  await muhurlu(yazan, [okur(arkadas.id, "diger")], { yazanAd: "www.kotu.com" });
  await tur("2027-01-10T09:00");
  const [p] = await d.posta();
  assert.ok(p!.konu.startsWith("Yakınınız “www.\u2060kotu.\u2060com” bugüne"), p!.konu);
  assert.ok(!p!.metin.includes("kotu.com") && p!.metin.includes(d.site));
  assert.match(telefon.gelen[0]!.body, /^Yakınınız “www\.kotu\.com” bugüne/);
});

// ---- Hesabın adresi

test("adres değişince eski adrese bir haber; aynı adreste yok; gidemezse sıradan gider", async () => {
  const [a, b] = [await uye(), await uye("bozuk")];
  await kapi.iletisimAyarla(a.id, a.eposta);
  assert.deepEqual(await d.posta(), []);
  await kapi.iletisimAyarla(a.id, "yeni-a@x.example");
  await kapi.iletisimAyarla(a.id, "yeni-a@x.example");
  const haber = "Hesabının e-posta adresi değişti";
  assert.deepEqual((await d.posta()).map((p) => [p.kime, p.konu]), [[a.eposta, haber]]);
  assert.equal(await bekleyen(), 0);

  await kapi.iletisimAyarla(b.id, "yeni-b@x.example"); // eski adres "bozuk@": posta gitmez ama değişiklik geçerli
  const giden: string[] = [];
  const eski = ortam.epostaGonder;
  ortam.epostaGonder = async (_, p) => void giden.push(p.kime, p.konu);
  try {
    await tur("2026-12-25T12:09");
    assert.deepEqual(giden, []);
    await tur("2026-12-25T12:15");
    await tur("2026-12-26T12:15");
  } finally {
    ortam.epostaGonder = eski;
  }
  assert.deepEqual(giden, [b.eposta, haber]);
  assert.equal(await bekleyen(), 0);
});

// ---- Yıllık

test("yıllık posta yılda bir, mektubu olana da olmayana da aynı", async () => {
  const [a, b] = [await uye(), await uye()];
  await muhurlu(a, [okur(b.id, "es")], { acilis: "2044-06-15" });
  const c = await uye();
  await d.saat("2027-06-01T12:00:00+03:00");
  await kapi.iletisimAyarla(a.id, a.eposta); // her girişte yinelenir, süreyi başa sarmamalı
  await tur("2027-12-24T09:00");
  assert.deepEqual(await d.posta(), []);
  for (const an of ["2027-12-25T08:45", "2027-12-25T09:00", "2027-12-25T09:15"]) await tur(an);
  const metinler = (await Promise.all([a, b, c].map(butunPosta))).map((p) => p.map(({ konu, metin }) => `${konu}\n${metin}`));
  assert.deepEqual(metinler.map((m) => m.length), [1, 1, 1]);
  assert.equal(new Set(metinler.flat()).size, 1);
  await tur("2028-12-24T09:00");
  assert.equal((await d.posta()).length, 3);
  await tur("2031-03-01T09:00"); // yıllarca durduysa da tek posta
  await tur("2031-03-02T09:00");
  assert.equal((await butunPosta(c)).length, 2);
});

// ---- Cihazlar

test("telefon başka hesaba geçtiyse eski hesabın bekleyen haberi ona gitmez", async () => {
  const [baba, kizi, yeni] = [await uye(), await uye(), await uye()];
  const { c, abonelik } = await yeniCihaz(503);
  await kapi.pushEkle(kizi.id, abonelik);
  await muhurlu(baba, [okur(kizi.id, "baba")]);
  await tur("2027-01-10T09:00");
  await kapi.pushEkle(yeni.id, abonelik);
  c.durum = 201;
  await tur("2027-01-10T09:15");
  assert.deepEqual([c.gelen.length, await bekleyen()], [0, 0]);
});

test("410 ve 404 aboneliği siler, e-posta yine gider", async () => {
  const [baba, kizi] = [await uye(), await uye()];
  const saglam = await cihazEkle(kizi.id);
  await cihazEkle(kizi.id, 410);
  await cihazEkle(kizi.id, 404);
  await muhurlu(baba, [okur(kizi.id, "baba")]);
  await tur("2027-01-10T09:00");
  assert.deepEqual([(await kapi.durum(kizi.id)).cihazSayisi, saglam.gelen.length, (await posta(kizi)).length, await bekleyen()], [1, 1, 1, 0]);
  await tur("2027-01-10T09:15");
  assert.equal(istekSayisi, 3);
});

test("pushHepsiniSil hesabın bütün cihazlarını ve sıradaki push'larını siler; e-postası ve başkası kalır", async () => {
  const [baba, kizi, oglu] = [await uye(), await uye("bozuk"), await uye()];
  await cihazEkle(kizi.id, 503);
  await cihazEkle(kizi.id, 503);
  await cihazEkle(oglu.id, 503);
  await muhurlu(baba, [okur(kizi.id, "baba"), okur(oglu.id, "baba")]);
  await tur("2027-01-10T09:00");
  assert.equal(await bekleyen(), 4);
  await d.webEnv.BILDIRIM.pushHepsiniSil(kizi.id);
  assert.deepEqual([(await kapi.durum(kizi.id)).cihazSayisi, (await kapi.durum(oglu.id)).cihazSayisi], [0, 1]);
  const { results } = await db.prepare("SELECT uye_id, hedef = '' AS eposta FROM gonderim ORDER BY eposta").all();
  assert.deepEqual(results, [{ uye_id: oglu.id, eposta: 0 }, { uye_id: kizi.id, eposta: 1 }]);
});

test("abonelik denetlenir, hesap değiştirir, en çok 10 cihaz, yalnızca sahibi siler", async () => {
  const [a, b] = [await uye(), await uye()];
  const { c, abonelik } = await yeniCihaz();
  assert.deepEqual(await kapi.pushEkle(a.id, { ...abonelik, endpoint: "https://kotu.example/x" }), { tamam: false });
  assert.deepEqual(await kapi.pushEkle("x", abonelik), { tamam: false });
  assert.deepEqual(await kapi.pushEkle(a.id, abonelik), { tamam: true });
  assert.deepEqual(await kapi.pushEkle(a.id, abonelik), { tamam: true });
  const sayi = async (u: Uye) => (await kapi.durum(u.id)).cihazSayisi;
  assert.deepEqual([await sayi(a), await sayi(b)], [1, 0]);
  await kapi.pushEkle(b.id, abonelik);
  assert.deepEqual([await sayi(a), await sayi(b)], [0, 1]);
  await kapi.pushSil(a.id, c.endpoint);
  await kapi.pushSil(b.id, { x: 1 });
  assert.equal(await sayi(b), 1);
  await kapi.pushSil(b.id, c.endpoint);
  assert.equal(await sayi(b), 0);

  const eklenen = [];
  for (let i = 0; i < 11; i++) eklenen.push(await cihazEkle(a.id));
  assert.equal(await sayi(a), 10);
  await kapi.kurtarmaUyarisi(a.id);
  assert.deepEqual(eklenen.map((x) => x.gelen.length), [0, ...Array(10).fill(1)], "en eskisi düştü");
  assert.equal(eklenen[1]!.gelen[0]!.body, "Hesabın için kurtarma istendi. Sen değilsen girip iptal et.");
  assert.deepEqual(await kapi.denemeBildirimi(a.id), { giden: 10 });
  assert.match(eklenen[1]!.gelen[1]!.body, /^Bildirimler çalışıyor/);
  assert.match((await kapi.durum(a.id)).vapidAcik, /^B[\w-]{86}$/);
});

// ---- Hesap postaları (RPC ile, gerçek Worker'da)

test("hesap postaları: kod düz metinde, bozuk girdi ve bozuk adres { tamam: false }", async () => {
  const { BILDIRIM } = d.webEnv;
  const iste = async (...a: [string, HesapPostasi, string | null]) => (await BILDIRIM.hesapPostasi(...a)).tamam;
  const kodlu = { "kayit-kodu": "123456", "eposta-kodu": "654321", "kurtarma-kodu": "ABCDE-12345-FGHJK" } as const;
  for (const [tur, kod] of Object.entries(kodlu)) assert.ok(await iste("a@b.example", tur as HesapPostasi, kod));
  for (const tur of ["zaten-hesap", "kurtarma-yapildi", "passkey-eklendi", "eposta-degisti", "bag-kuruldu"] as const) assert.ok(await iste("a@b.example", tur, null));
  const postalar = await d.posta();
  assert.equal(new Set(postalar.map((p) => p.konu)).size, 8);
  assert.deepEqual(postalar.map((p) => p.metin.match(/\b(\d{6}|[0-9A-Z]{5}(-[0-9A-Z]{5}){2})\b/)?.[0]), [...Object.values(kodlu), ...Array(5).fill(undefined)]);
  assert.match(postalar[2]!.metin, /48 saat sonra geçerli/);
  assert.ok(postalar.every((p) => p.metin.includes(d.site)));
  const metni = (konu: string) => postalar.find((p) => p.konu === konu)!.metin;
  assert.match(metni("Hesabına kurtarma ile girildi"), /Öteki bütün oturumlar kapatıldı, bildirim alan cihazlar da çıkarıldı/);
  assert.match(metni("İleride katılacak kişi artık burada"), /kaydı açan kişi ya da eşi 24 saat içinde/);

  assert.equal(await iste("bozuk@b.example", "kayit-kodu", "123456"), false);
  assert.equal(await iste("a@b.example\nBcc: x@y.example", "kayit-kodu", "123456"), false);
  assert.equal(await iste("a@b.example", "kayit-kodu", "<a>"), false);
  assert.equal(await iste("a@b.example", "kayit-kodu", null), false);
  assert.equal(await iste("a@b.example", "toString" as HesapPostasi, null), false);
  await assert.rejects(async () => BILDIRIM.iletisimAyarla(kimlik(), "adres değil"));
  assert.equal((await d.posta()).length, 8);
  assert.equal((await BILDIRIM.durum(kimlik())).cihazSayisi, 0);
});

test("günlükte adres, ad, endpoint, kimlik yok; yalnızca sayı var", async () => {
  const yazilan: unknown[] = [];
  const eski = console.error;
  console.error = (...a) => void yazilan.push(...a);
  try {
    const [baba, kizi] = [await uye(), await uye("bozuk")];
    await cihazEkle(kizi.id, 0);
    await muhurlu(baba, [okur(kizi.id, "baba")]);
    await tur("2027-01-10T09:00");
    await kapi.kurtarmaUyarisi(kizi.id);
    await kapi.hesapPostasi(kizi.eposta, "zaten-hesap", null);
  } finally {
    console.error = eski;
  }
  assert.deepEqual(yazilan, ["bildirim: 2 gonderim olmadi, yeniden denenecek", "bildirim: 1 hesap uyarisi gitmedi", "bildirim: hesap postasi gonderilemedi"]);
  assert.ok(!/@\w+\.example|push\.apple|[0-9a-f]{8}-[0-9a-f]{4}/.test(d.gunluk().replaceAll("@deneme.example", "")), "Worker günlüğü");
});
