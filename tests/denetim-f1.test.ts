// Bağımsız denetim F1: uygulamayı dışarıdan kullanan insanların başına gelebilecekler.
// İlk on iki test denetimde bulunup düzeltilen dokuz sorunun (B1-B9) regresyonudur; sondakiler denetimde sağlam çıkan yollar.
// Çalıştırma: node --test tests/denetim-f1.test.ts
// Web kendi sürelerini gerçek saatle ölçer (10 dakika tazelik, 48 saat bekleme); onlar veritabanındaki zaman damgası geri alınarak geçirilir.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { Page } from "playwright-core";
import { DOGACAK_COCUK_ADI } from "../shared/iliski.ts";
import { kur } from "../tools/duzenek.ts";
import { cihaz, type Hesap, postadakiKod, tarayiciKapat, uyeAc, yeniIp } from "../workers/web/deneme.ts";
import { aileKur, al, esles, post, zarfYap } from "./yardim.ts";

const d = await kur();
after(async () => {
  await tarayiciKapat();
  await d.kapat();
});

const DAKIKA = 60_000;
const SAAT = 60 * DAKIKA;
const ACILIS = "2045-01-01";
const KARSILAMA = "Bugün yaz, yıllar sonra okunsun.";
const YOK = { durum: 404, govde: { hata: "bulunamadi" } };
const ABONELIK = { endpoint: "https://fcm.googleapis.com/fcm/send/denetim-f1", keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" } };

const bas = (p: Page, ad: string) => p.getByRole("button", { name: ad, exact: true }).click();
const tikla = (p: Page, ad: string) => p.getByRole("link", { name: ad, exact: true }).first().click();
const baslik = (p: Page, ad: string | RegExp) => p.getByRole("heading", { level: 1, name: ad }).waitFor();
const depo = (p: Page) => p.evaluate("JSON.stringify(localStorage)") as Promise<string>;
const ekran = (p: Page) => p.locator("body").innerText();
const kutu = (p: Page) => p.getByLabel("Mektubun");

/** Hesabın kendi sayfasında uygulamayı girişli açar. */
async function ac(p: Page, yol: string): Promise<Page> {
  p.context().setDefaultTimeout(12_000);
  await p.emulateMedia({ reducedMotion: "reduce" });
  await p.goto(d.site + yol);
  await p.reload(); // sayfa kayıttan önce açılmıştı, oturumu görsün
  return p;
}
/** Aynı tarayıcıda (aynı çerez, aynı depo) ikinci sekme. */
async function sekme(p: Page, yol: string): Promise<Page> {
  const s = await p.context().newPage();
  await s.emulateMedia({ reducedMotion: "reduce" });
  await s.goto(d.site + yol);
  return s;
}
/** Kâğıt ekranından "Gönder"e kadar, yalnızca kendine. */
async function kendineGonder(p: Page, gun: string): Promise<void> {
  await bas(p, "Kime?");
  await p.getByRole("checkbox", { name: "Kendim" }).check();
  await bas(p, "Gününü seç");
  await p.getByLabel("Açılacağı gün").fill(gun);
  await bas(p, "Devam et");
  await baslik(p, "Göndermeye hazır mı?");
  await bas(p, "Gönder");
}
const cocukEkle = async (h: Hesap) => (await post(h, "/api/kisi/ileride", { ad: DOGACAK_COCUK_ADI, iliski: "cocuk", ben: "baba", dogumTarihi: null })).kisi;
const raf = async (h: Hesap) => (await al(h, "/api/mektup/listele")).mektuplar;
const ac404 = async (h: Hesap, mektupId: string, neden: string) => assert.deepEqual(await h.post("/api/mektup/ac", { mektupId }), YOK, neden);
/** Web'in gerçek saatinde dk dakika geçmiş gibi: oturumun son doğrulaması geri alınır. */
const dakikaGecti = (uyeId: string, dk: number) => d.webEnv.KIMLIK.prepare("UPDATE oturum SET dogrulama_ms = dogrulama_ms - ? WHERE uye_id = ?").bind(dk * DAKIKA, uyeId).run();
async function postaBekle(kime: string, konu: RegExp): Promise<string> {
  for (let i = 0; i < 60; i++) {
    const p = (await d.posta()).find((x) => x.kime === kime && konu.test(x.konu));
    if (p) return `${p.konu}\n${p.metin}`;
    await new Promise((r) => setTimeout(r, 50));
  }
  return "";
}

// Senaryolar aynı anda koşar; biri düşerse yalnızca kendi testi kırılır.
type Sonuc<T> = Promise<{ deger: T } | { hata: unknown }>;
const dene = <T>(is: Promise<T>): Sonuc<T> => is.then((deger) => ({ deger }), (hata) => ({ hata }));
async function sonuc<T>(s: Sonuc<T>): Promise<T> {
  const r = await s;
  if ("hata" in r) throw r.hata;
  return r.deger;
}

// ---------------------------------------------------------------- 1. faz: bugün (mühürden önce)

/** Aynı taslak iki sekmede açık. Biri gönderir; ötekinde eski metnin yerine yeni bir mektup yazılıp gönderilir. */
async function ikiSekme() {
  const a = await uyeAc(d, "Deniz");
  const p1 = await ac(a.sayfa, "/#/yaz");
  await kutu(p1).fill("BIRINCI mektup");
  const p2 = await sekme(p1, "/#/yaz");
  assert.equal(await kutu(p2).inputValue(), "BIRINCI mektup");
  await kendineGonder(p2, "2040-01-01");
  await baslik(p2, "Mum yanıyor");
  await kutu(p1).fill("IKINCI bambaşka mektup");
  for (let i = 0; i < 60 && !(await depo(p1)).includes("IKINCI"); i++) await p1.waitForTimeout(50);
  await kendineGonder(p1, "2041-02-02");
  await Promise.race([baslik(p1, "Mum yanıyor"), p1.locator(".eylem-hatasi").waitFor()]);
  const kasada = (await d.kasaEnv.MEKTUPLAR.prepare("SELECT acilis FROM bekleyen WHERE yazan_id = ?").bind(a.id).all<{ acilis: string }>()).results.map((x) => x.acilis);
  return { kasada, depo: await depo(p1), ekran: await ekran(p1) };
}

/** Raf sekmesi taslak yokken açılmış. Başka sekmede uzun bir taslak yazılıp o sekme kapatılır; sonra ilk sekmeden yazmaya girilir. */
async function eskiSekme() {
  const a = await uyeAc(d, "Deniz");
  const p1 = await ac(a.sayfa, "/#/raf");
  await baslik(p1, "Raf henüz boş");
  const p2 = await sekme(p1, "/#/yaz");
  await kutu(p2).fill("UZUN MEKTUP saatlerce yazıldı");
  await p2.close();
  await p1.locator(".raf-alt a.dugme").click();
  await kutu(p1).pressSequentially(" x");
  await p1.waitForTimeout(400);
  return { depo: await depo(p1) };
}

/** Ayarlar sekmesi taslak yokken açılmış; başka sekmede taslak yazılırken buradan çıkış yapılır. */
async function cikis() {
  const a = await uyeAc(d, "Deniz");
  const p1 = await ac(a.sayfa, "/#/raf");
  await baslik(p1, "Raf henüz boş");
  await tikla(p1, "Ayarlar");
  await baslik(p1, "Ayarlar");
  const cerez = await a.oturumCerezi();
  const p2 = await sekme(p1, "/#/yaz");
  await kutu(p2).fill("UZUN MEKTUP saatlerce yazıldı");
  await bas(p1, "Çıkış yap");
  const pusula = p1.getByRole("dialog");
  await Promise.race([pusula.waitFor(), baslik(p1, KARSILAMA)]);
  const uyardi = (await pusula.count()) > 0;
  if (uyardi) await pusula.getByRole("button", { name: "Sil ve çıkış yap" }).click();
  await Promise.all([baslik(p1, KARSILAMA), baslik(p2, KARSILAMA)]);
  const eskiCerez = await d.istek("/api/mektup/listele", { headers: { Cookie: cerez, "CF-Connecting-IP": yeniIp() } });
  return { uyardi, depo: await depo(p2), ekran: (await ekran(p1)) + (await ekran(p2)), eskiCerez: eskiCerez.status };
}

/** Telefon kayboldu: yeni cihazdan kurtarma koduyla girilir. */
async function kurtarmaKodu() {
  const a = await uyeAc(d, "Ali");
  await post(a, "/api/bildirim/push-ekle", { abonelik: ABONELIK });
  const yeni = await cihaz(d);
  assert.equal((await yeni.post("/api/kurtarma/kod", { kod: a.kodlar[0] })).durum, 200);
  const posta = await postaBekle(a.eposta, /kurtarma ile girildi/);
  return { posta, eskiOturumAcik: (await a.get("/api/durum")).govde.girisli as boolean, yeniOturumAcik: (await yeni.get("/api/durum")).govde.girisli as boolean, cihazSayisi: (await al(yeni, "/api/bildirim")).cihazSayisi };
}

async function epostaKurtarma() {
  const a = await uyeAc(d, "Ayşe");
  const yeni = await cihaz(d);
  const bitir = (c: typeof yeni, kod: string) => c.post("/api/kurtarma/eposta-bitir", { eposta: a.eposta, kod });
  const kirkSekizSaat = () => d.webEnv.KIMLIK.prepare("UPDATE kurtarma_istegi SET gecerli_ms = gecerli_ms - ? WHERE uye_id = ?").bind(49 * SAAT, a.id).run();

  await post(yeni, "/api/kurtarma/eposta", { eposta: a.eposta });
  const kod1 = await postadakiKod(d, a.eposta, 2); // 1: kayıt kodu
  const bekliyor = (await al(a, "/api/durum") as any).kurtarmaBekliyor as boolean;
  const erken = await bitir(yeni, kod1);
  // Sahibi passkey'iyle girer: istek düşer, 48 saat dolsa da o kod girmez.
  assert.equal((await a.giris()).durum, 200);
  const giristenSonraBekliyor = (await al(a, "/api/durum") as any).kurtarmaBekliyor as boolean;
  await kirkSekizSaat();
  const dusenKod = await bitir(yeni, kod1);

  await post(yeni, "/api/kurtarma/eposta", { eposta: a.eposta });
  const kod2 = await postadakiKod(d, a.eposta, 3);
  await post(a, "/api/bildirim/push-ekle", { abonelik: ABONELIK });
  await kirkSekizSaat();
  const girdi = await bitir(yeni, kod2);
  const eskiOturumAcik = (await a.get("/api/durum")).govde.girisli as boolean;
  const cihazSayisi = (await al(yeni, "/api/bildirim")).cihazSayisi;
  const ikinciKez = await bitir(await cihaz(d), kod2);

  // Kurtaran kişi ayarlara bakarken 10 dakika geçer.
  const tazeyken = (await yeni.post("/api/gecis/basla")).durum;
  await dakikaGecti(a.id, 11);
  // Kurtarma oturumu yalnızca anahtar eklemeye yeter; öteki korumalı işler yine taze doğrulama ister.
  const korumali = await Promise.all(["/api/kurtarma-kodlari", "/api/eposta/degistir", "/api/gecis/sil", "/api/kisi/kaldir", "/api/mektup/bekleyen/vazgec"].map(async (yol) => (await yeni.post(yol, {})).durum));
  const basla = await yeni.post("/api/gecis/basla");
  const sonra = basla.durum;
  const eklendi = sonra === 200 ? (await yeni.post("/api/gecis/bitir", { yanit: await yeni.imzala("create", basla.govde) })).durum : 0;
  const ekleyinceTaze = (await yeni.post("/api/kurtarma-kodlari")).durum;
  await dakikaGecti(a.id, 11);
  const ayricalikBitti = (await yeni.post("/api/gecis/basla")).durum;
  const yeniAnahtarla = (await yeni.giris()).durum;
  // Kurtarmayla açılmamış oturuma bu kolaylık yok.
  const siradan = await uyeAc(d, "Sıradan");
  await dakikaGecti(siradan.id, 11);
  const siradanOturum = (await siradan.post("/api/gecis/basla")).durum;
  return { bekliyor, erken, giristenSonraBekliyor, dusenKod, girdi, eskiOturumAcik, cihazSayisi, ikinciKez, tazeyken, korumali, sonra, eklendi, ekleyinceTaze, ayricalikBitti, yeniAnahtarla, siradanOturum };
}

/** Uygulama açıkken başka biri hesap için e-postayla kurtarma ister (e-postayı ele geçiren kişi uyarı postasını silebilir). */
async function kurtarmaUyarisi() {
  const UYARI = "Biri hesabın için e-postayla kurtarma istedi";
  const a = await uyeAc(d, "Ali");
  const p = await ac(a.sayfa, "/#/raf");
  await baslik(p, "Raf henüz boş");
  await post(await cihaz(d), "/api/kurtarma/eposta", { eposta: a.eposta });
  await postadakiKod(d, a.eposta, 2); // istek yazıldı, posta gitti
  const sunucuda = ((await al(a, "/api/durum")) as { kurtarmaBekliyor?: boolean }).kurtarmaBekliyor;
  await tikla(p, "Kişilerim");
  await baslik(p, "Kişilerim");
  await tikla(p, "Rafa dön"); // bildirime dokunmak da aynı yere, aynı yolla getirir
  await baslik(p, "Raf henüz boş");
  const gezinince = await p.getByText(UYARI).count();
  await p.reload();
  await baslik(p, "Raf henüz boş");
  return { sunucuda, gezinince, yenileyince: await p.getByText(UYARI).count() };
}

/** Bekleyen mektubu düzelten ama "kaydet"e kadar gitmeyen yazan; bir de düzenleme ekranına yalnızca bakmış ikinci sekme. */
async function duzenleme1() {
  const a = await uyeAc(d, "Deniz");
  const zarf = await zarfYap(a, [], "2040-01-01", { metin: "YANLIS yazılmış mektup", imza: "" });
  await post(a, "/api/mektup/gonder", { zarf });
  const yol = `/#/mektup/${zarf.mektupId}`;
  const p = await ac(a.sayfa, yol);
  const q = await sekme(p, yol);
  await tikla(q, "Mektubu düzenle");
  assert.equal(await kutu(q).inputValue(), "YANLIS yazılmış mektup");
  await tikla(q, "Mektuba dön");
  await baslik(q, "Mum yanıyor");

  await tikla(p, "Mektubu düzenle");
  await kutu(p).fill("DUZELTILMIS mektup");
  await tikla(p, "Mektuba dön");
  await Promise.race([p.getByRole("dialog").waitFor(), baslik(p, "Mum yanıyor")]);
  const uyardi = (await p.getByRole("dialog").count()) > 0 || /kaydedilme|kaydetme/i.test(await ekran(p));
  const kasadaki = (await post(a, "/api/mektup/bekleyen/getir", { mektupId: zarf.mektupId })).icerik.metin;
  return { a, q, mektupId: zarf.mektupId, uyardi, kasadaki };
}

/** Babanın "ileride doğacak çocuğum" kaydı var. Kızı hesap açar ve QR'ını gösterir; baba okutur. */
async function babaOkutur() {
  const [baba, kiz] = await Promise.all([uyeAc(d, "Baba"), uyeAc(d, "Elif")]);
  await cocukEkle(baba);
  const { id, jeton } = await post(kiz, "/api/esles/olustur", { iliski: "baba", ben: "cocuk", kisiId: null });
  const p = await ac(baba.sayfa, `/#/esles/${jeton}`);
  await baslik(p, "Bu kişi doğru mu?");
  const onay = await ekran(p);
  await bas(p, "Eşleş");
  await baslik(p, "Bu sayıyı ona göster");
  await post(kiz, "/api/esles/onayla", { id, dogrulama: (await p.locator(".kisa-kod").textContent())! });
  await baslik(p, "Eşleştiniz");
  const kisiler = (await al(baba, "/api/kisiler")).kisiler.map((k) => [k.ad, k.hesapVar]);
  return { ekranlar: `${onay}\n${await ekran(p)}`, kisiler, baglaDugmesi: (await p.getByRole("button", { name: /^Hesabını bağla/ }).count()) > 0 };
}

/** Kayıt biter, kurtarma kodları ekrandayken geri tuşuna (iPhone'da kenardan kaydırma) basılır. */
async function kayittaGeri() {
  const c = await cihaz(d);
  const p = c.sayfa;
  p.context().setDefaultTimeout(12_000);
  const eposta = "denetim-f1-geri@deneme.example";
  await tikla(p, "Hesap aç");
  await p.getByLabel("E-posta").fill(eposta);
  await bas(p, "Kod gönder");
  await p.getByLabel("6 haneli kod").fill(await postadakiKod(d, eposta));
  await bas(p, "Devam et");
  await p.getByLabel("Adın").fill("Geri");
  await bas(p, "Devam et");
  await bas(p, "Geçiş anahtarı oluştur");
  await baslik(p, "Kurtarma kodların");
  await p.goBack();
  await p.waitForTimeout(700);
  return { hesapAcmaFormu: await p.getByRole("button", { name: "Kod gönder" }).isVisible(), kodlar: await p.locator(".kodlar li").count(), girisli: (await c.get("/api/durum")).govde.girisli as boolean };
}

/** Doğmamış çocuğa mektup yazmış üç baba: biri kaydı listesinden kaldıracak, öteki yanlış hesabı bağlayıp kaldıracak, üçüncüsünün kızı önce doğrudan eşleşecek. */
async function yer1() {
  const [baba, baba2, yanlis, baba3, kiz3] = (await Promise.all(["Baba", "Baba", "Yanlış", "Baba", "Elif"].map((ad) => uyeAc(d, ad)))) as [Hesap, Hesap, Hesap, Hesap, Hesap];
  const [kisi, kisi2, kisi3] = await Promise.all([baba, baba2, baba3].map(async (b) => {
    const k = await cocukEkle(b);
    await post(b, "/api/mektup/gonder", { zarf: await zarfYap(b, [k], ACILIS, { metin: "kızıma", imza: "" }) });
    return k;
  }));
  return { baba, kisi: kisi!, baba2, kisi2: kisi2!, yanlis, baba3, kisi3: kisi3!, kiz3 };
}

/** Baba, anne, doğmamış çocuk. Baba çocuğa yazar (L1), anne ayrılır, baba bir daha yazar (L2). */
async function aile1() {
  const [baba, anne, kiz, yanlis, yabanci] = await Promise.all(["Baba", "Anne", "Kız", "Yanlış", "Yabancı"].map((ad) => uyeAc(d, ad))) as [Hesap, Hesap, Hesap, Hesap, Hesap];
  const { cocuk, annedekiCocuk } = await aileKur(baba, anne);
  const l1 = await zarfYap(baba, [cocuk], ACILIS, { metin: "L1 kızıma, annenle birlikteyken", imza: "Baban" }, { kendime: false });
  assert.deepEqual(l1.okurlar.map((o) => o.yazan).sort(), ["baba", "es", "kendim"], "çocuğa yazılanı eş de okur");
  await post(baba, "/api/mektup/gonder", { zarf: l1 });
  // Mühürden önce yazandan başka kimse varlığını bilmez.
  for (const h of [anne, yabanci]) {
    const l = await al(h, "/api/mektup/listele");
    assert.deepEqual([l.bekleyenler, l.mektuplar], [[], []]);
    await ac404(h, l1.mektupId, "mühürden önce");
  }
  // Ayrılık: anne babayı listesinden kaldırır. Gönderilmiş mektuba dokunmaz.
  await post(anne, "/api/kisi/kaldir", { id: (await al(anne, "/api/kisiler")).kisiler.find((k) => k.iliski === "es")!.id });
  assert.deepEqual((await al(baba, "/api/kisiler")).kisiler.map((k) => k.iliski), ["cocuk"], "babanın listesinden de düşer");
  const l2 = await zarfYap(baba, [cocuk], ACILIS, { metin: "L2 ayrıldıktan sonra", imza: "" }, { kendime: false });
  assert.deepEqual(l2.okurlar.map((o) => o.yazan).sort(), ["baba", "kendim"], "eski eş artık okur değil");
  await post(baba, "/api/mektup/gonder", { zarf: l2 });
  // Eski eşte kalan kayıt yalnızca yazmaya yarar: çocuğu o bağlayamaz.
  assert.equal((await anne.post("/api/esles/olustur", { iliski: "cocuk", ben: "anne", kisiId: annedekiCocuk.id })).durum, 400);
  assert.deepEqual((await al(anne, "/api/kisiler")).estenEklenebilir, []);
  return { baba, anne, kiz, yanlis, yabanci, cocuk, annedekiCocuk, l1: l1.mektupId, l2: l2.mektupId };
}

const f1 = {
  ikiSekme: dene(ikiSekme()),
  eskiSekme: dene(eskiSekme()),
  cikis: dene(cikis()),
  kurtarmaKodu: dene(kurtarmaKodu()),
  epostaKurtarma: dene(epostaKurtarma()),
  kurtarmaUyarisi: dene(kurtarmaUyarisi()),
  duzenleme: dene(duzenleme1()),
  babaOkutur: dene(babaOkutur()),
  kayittaGeri: dene(kayittaGeri()),
  yer: dene(yer1()),
  aile: dene(aile1()),
};
await Promise.all(Object.values(f1));

// ---------------------------------------------------------------- 2. faz: 5 saat sonra, mühürler basıldı
await d.saat(new Date(Date.now() + 5 * SAAT + DAKIKA).toISOString());
await d.cron();

async function duzenleme2() {
  const { a, q, mektupId } = await sonuc(f1.duzenleme);
  await q.goBack(); // mum ekranından bir geri: düzenleme ekranının adresi
  await q.waitForTimeout(800);
  const gorunen = (await kutu(q).count()) ? await kutu(q).inputValue() : "";
  return { gorunen, ekran: await ekran(q), sunucu: (await a.post("/api/mektup/bekleyen/getir", { mektupId })).durum };
}

async function yer2() {
  const { baba, kisi, baba2, kisi2, yanlis, baba3, kisi3, kiz3 } = await sonuc(f1.yer);
  const birinci = async () => {
    assert.deepEqual((await raf(baba)).map((m) => m.durum), ["kilitli"], "mektup mühürlendi");
    const kaldir = (await baba.post("/api/kisi/kaldir", { id: kisi.id })).durum;
    const listede = (await al(baba, "/api/kisiler")).kisiler.some((k) => k.hedefId === kisi.hedefId);
    const baglanir = (await baba.post("/api/esles/olustur", { iliski: "cocuk", ben: "baba", kisiId: kisi.id })).durum;
    const bos = (await post(baba, "/api/kisi/ileride", { ad: "Mektupsuz yer", iliski: "diger", ben: "diger", dogumTarihi: null })).kisi;
    return { kaldir, listede, baglanir, mektupsuz: (await baba.post("/api/kisi/kaldir", { id: bos.id })).durum };
  };
  const ikinci = async () => {
    await esles(baba2, yanlis, "cocuk", "baba", kisi2.id);
    assert.equal((await raf(yanlis)).length, 1, "yanlış hesap zarfı görüyor");
    assert.ok((await al(baba2, "/api/kisiler")).kisiler[0]!.bagGeriAlinabilir, "24 saat içinde geri alınabilir");
    const kaldir = (await baba2.post("/api/kisi/kaldir", { id: kisi2.id })).durum;
    const geriAl = (await baba2.post("/api/kisi/bag-geri-al", { id: (await al(baba2, "/api/kisiler")).kisiler[0]?.id ?? kisi2.id })).durum;
    return { kaldir, geriAl, yanlisGoruyor: (await raf(yanlis)).length };
  };
  const ucuncu = async () => {
    await esles(kiz3, baba3, "baba", "cocuk"); // kız QR'ını gösterir, baba okutur
    const once = (await raf(kiz3)).length;
    await esles(baba3, kiz3, "cocuk", "baba", kisi3.id); // baba sonradan "Hesabını bağla"yı bulur
    return { once, sonra: (await raf(kiz3)).map((m) => [m.durum, m.yazan]), babaninListesi: (await al(baba3, "/api/kisiler")).kisiler.map((k) => k.hesapVar), kizinListesi: (await al(kiz3, "/api/kisiler")).kisiler.map((k) => k.iliski) };
  };
  const [a, b, c] = await Promise.all([birinci(), ikinci(), ucuncu()]);
  return { a, b, c };
}

async function aile2() {
  const { baba, anne, kiz, yanlis, yabanci, cocuk, annedekiCocuk, l1, l2 } = await sonuc(f1.aile);
  // Eski eş yalnızca birlikteyken yazılanın kapalı zarfını görür.
  const anneninRafi = await raf(anne);
  assert.deepEqual(anneninRafi.map((m) => [m.mektupId, m.durum, m.yazan, m.okurlar]), [[l1, "kilitli", "es", null]]);
  assert.doesNotMatch(JSON.stringify(anneninRafi), /L1 kızıma|sifre|epk/);
  await ac404(anne, l1, "günü gelmedi");
  // Yazan da okuyamaz, değiştiremez, vazgeçemez.
  for (const id of [l1, l2]) {
    await ac404(baba, id, "yazan, günü gelmeden");
    assert.deepEqual(await baba.post("/api/mektup/bekleyen/getir", { mektupId: id }), YOK);
    assert.deepEqual(await baba.post("/api/mektup/bekleyen/vazgec", { mektupId: id }), YOK);
  }
  assert.deepEqual(await raf(yabanci), []);

  // Yanlış hesap bağlanır: iki zarfı da görür. Ayrılan eş bağı geri alamaz; baba alır, yanlış hesap hiçbir şey göremez.
  await esles(baba, yanlis, "cocuk", "baba", cocuk.id);
  assert.deepEqual((await raf(yanlis)).map((m) => [m.durum, m.yazan, m.okurlar]), [["kilitli", "baba", null], ["kilitli", "baba", null]]);
  assert.equal((await anne.post("/api/kisi/bag-geri-al", { id: annedekiCocuk.id })).durum, 404);
  await post(baba, "/api/kisi/bag-geri-al", { id: cocuk.id });
  assert.deepEqual(await raf(yanlis), []);
  assert.deepEqual((await al(yanlis, "/api/kisiler")).kisiler, []);

  // Doğru çocuk bağlanır: mühürlü zarfları görür, içini göremez.
  await esles(baba, kiz, "cocuk", "baba", cocuk.id);
  assert.deepEqual((await raf(kiz)).map((m) => [m.durum, m.yazan, m.okurlar]), [["kilitli", "baba", null], ["kilitli", "baba", null]]);
  await ac404(kiz, l1, "günü gelmedi");
}

const f2 = { duzenleme: dene(duzenleme2()), yer: dene(yer2()), aile: dene(aile2()) };
await Promise.all(Object.values(f2));

// ---------------------------------------------------------------- 3. faz: açılış günü
await d.saat(`${ACILIS}T00:00:00+03:00`);

async function aile3() {
  await sonuc(f2.aile);
  const { baba, anne, kiz, yanlis, yabanci, l1, l2 } = await sonuc(f1.aile);
  const durumlar = async (h: Hesap) => Object.fromEntries((await raf(h)).map((m) => [m.mektupId, m.durum]));
  const acilan = await post(kiz, "/api/mektup/ac", { mektupId: l1 });
  assert.deepEqual([acilan.icerik, acilan.yazan, acilan.yazanAd], [{ metin: "L1 kızıma, annenle birlikteyken", imza: "Baban" }, "baba", "Baba"]);
  assert.deepEqual(await durumlar(kiz), { [l1]: "acildi", [l2]: "acilabilir" });
  // Açmak hesaba özeldir; ayrılan eş eski mektubu okur, ayrılıktan sonrakini asla.
  assert.deepEqual(await durumlar(anne), { [l1]: "acilabilir" });
  assert.equal((await post(anne, "/api/mektup/ac", { mektupId: l1 })).yazan, "es");
  await ac404(anne, l2, "ayrıldıktan sonra yazılan");
  // Bağı geri alınan hesap ve yabancı, günü gelse de hiçbir şey öğrenemez.
  for (const h of [yanlis, yabanci]) {
    assert.deepEqual(await raf(h), []);
    await ac404(h, l1, "okur değil");
    await ac404(h, l2, "okur değil");
  }
  assert.equal((await post(baba, "/api/mektup/ac", { mektupId: l2 })).icerik.metin, "L2 ayrıldıktan sonra");
}
const f3 = { aile: dene(aile3()) };
await Promise.all(Object.values(f3));

// ---------------------------------------------------------------- Denetimde bulunup düzeltilenler (B1-B9)

test("taslak iki sekmede açıkken birinden gönderilir: ötekinde sonradan yazılan mektup kaybolmaz (B1)", async () => {
  const r = await sonuc(f1.ikiSekme);
  assert.ok(
    r.kasada.includes("2041-02-02") || r.depo.includes("IKINCI"),
    `ikinci mektup ne kasada ne taslakta: kasada ${JSON.stringify(r.kasada)}, depo ${r.depo}, ekran "${r.ekran.replace(/\s+/g, " ").slice(0, 60)}"`,
  );
  assert.ok(r.kasada.includes("2040-01-01"), "ilk mektup da yerinde");
});

test("taslak yokken açılmış sekme, başka sekmede yazılan taslağı ezmez (B1)", async () => {
  const r = await sonuc(f1.eskiSekme);
  assert.match(r.depo, /UZUN MEKTUP/, "depodaki taslak tek tuşla silindi");
});

test("başka sekmede taslak varken çıkış 'taslağın silinecek' diye sorar (B1)", async () => {
  assert.ok((await sonuc(f1.cikis)).uyardi, "uyarı çıkmadı, taslak sorulmadan silindi");
});

test("kurtarma koduyla giriş öteki oturumları ve bildirim cihazlarını kapatır, posta da bunu söyler (B2)", async () => {
  const r = await sonuc(f1.kurtarmaKodu);
  assert.ok(!r.eskiOturumAcik, "kayıp cihazın oturumu açık kaldı");
  assert.ok(r.yeniOturumAcik, "giren cihazın oturumu açık");
  assert.equal(r.cihazSayisi, 0, "kayıp cihaz bildirim almayı sürdürüyor");
  assert.match(r.posta, /kurtarma ile girildi/);
  assert.match(r.posta, /oturumlar kapatıldı/);
});

test("kurtarılan hesap 10 dakika geçince de geçiş anahtarı ekleyebilir; kolaylık yalnızca buna yeter ve anahtar eklenince biter (B3)", async () => {
  const r = await sonuc(f1.epostaKurtarma);
  assert.equal(r.tazeyken, 200);
  assert.equal(r.sonra, 200, "48 saat bekleyip giren kişi 11. dakikada anahtar ekleyemiyor");
  assert.deepEqual(r.korumali, [403, 403, 403, 403, 403], "kurtarma oturumu öteki korumalı işleri taze doğrulamasız yapamaz");
  assert.equal(r.eklendi, 200);
  assert.equal(r.ekleyinceTaze, 200, "anahtar ekleyen kişi kayıp anahtarı hemen kaldırabilsin");
  assert.equal(r.ayricalikBitti, 403, "anahtar eklendikten sonra oturum sıradan oturumdur");
  assert.equal(r.yeniAnahtarla, 200, "yeniden doğrulama artık yeni anahtarla yapılır");
  assert.equal(r.siradanOturum, 403, "kurtarmayla açılmamış oturum 10 dakikadan sonra anahtar ekleyemez");
});

test("mektup yazılmış 'ileride doğacak çocuğum' kaydı kaldırılınca çocuk bağlanamaz hâle gelmez; mektupsuz kayıt kaldırılabilir (B4)", async () => {
  const { a } = await sonuc(f2.yer);
  assert.ok(a.kaldir !== 200 || a.listede || a.baglanir === 200, `kaldırma ${a.kaldir} döndü, kayıt listede yok, bağlama ${a.baglanir}: mektup çocuğa hiçbir zaman ulaşamaz`);
  assert.equal(a.mektupsuz, 200, "mektubu olmayan kayıt kaldırılabilmeli");
});

test("yanlış hesaba bağlanan kayıtta 'listemden kaldır' denense de bağ geri alınabilir, yanlış hesap okuyamaz (B4)", async () => {
  const { b } = await sonuc(f2.yer);
  assert.ok(b.kaldir !== 200 || b.yanlisGoruyor === 0, `kaldırma ${b.kaldir}; yanlış hesap hâlâ ${b.yanlisGoruyor} zarf görüyor`);
  assert.equal(b.geriAl, 200, "bağı geri alma hakkı kaldırma denemesinden sonra da duruyor");
  assert.equal(b.yanlisGoruyor, 0);
});

test("bekleyen mektupta kaydedilmeden bırakılan düzeltme sessizce yok sayılmaz (B5)", async () => {
  const r = await sonuc(f1.duzenleme);
  assert.equal(r.kasadaki, "YANLIS yazılmış mektup", "kasada hâlâ eski metin");
  assert.ok(r.uyardi, "düzeltme kaydedilmedi ama ekranda bunu söyleyen hiçbir şey yok; 5 saat dolunca eski metin mühürlenir");
});

test("mühürden sonra yazan, açık kalmış sekmede geri tuşuyla metni okuyamaz (B6)", async () => {
  const r = await sonuc(f2.duzenleme);
  assert.equal(r.sunucu, 404);
  assert.doesNotMatch(r.gorunen, /YANLIS/, "mühürlü mektubun metni düzenleme ekranında duruyor");
  assert.doesNotMatch(r.ekran, /YANLIS/, "metin ekranın başka bir yerinde");
});

test("çocuğunun QR'ını okutan ebeveyne, ayırdığı yerin boş kaldığı söylenir ve bağlama önerilir (B7)", async () => {
  const r = await sonuc(f1.babaOkutur);
  assert.deepEqual(r.kisiler, [[DOGACAK_COCUK_ADI, false], ["Elif", true]], "doğrudan eşleşme yeri kendiliğinden bağlamaz");
  assert.match(r.ekranlar, /yer ayır|[İi]leride (doğacak|katılacak)/i, "ekranlar yalnızca 'eşleştiniz' diyor; yere yazılmış mektuplar çocuğa bağlanmadı");
  assert.ok(r.baglaDugmesi, "'Eşleştiniz' ekranında 'Hesabını bağla' yok");
});

test("kayıtta kurtarma kodları ekranından geri gidilince kodlar kaybolmaz, hesap açma formu çıkmaz (B8)", async () => {
  const r = await sonuc(f1.kayittaGeri);
  assert.ok(r.girisli, "hesap açıldı ve oturum var");
  assert.ok(!r.hesapAcmaFormu, "girişli kullanıcıya yeniden 'hesap aç' formu gösteriliyor");
  assert.equal(r.kodlar, 10, "kodlar ekrandan gitti");
});

test("'hesabın için kurtarma istendi' uyarısı açık duran uygulamaya da ulaşır (B9)", async () => {
  const r = await sonuc(f1.kurtarmaUyarisi);
  assert.ok(r.sunucuda, "sunucu biliyor");
  assert.equal(r.yenileyince, 1, "sayfa baştan yüklenince uyarı var");
  assert.equal(r.gezinince, 1, "uygulama açıkken rafa dönülünce (bildirime dokununca da) uyarı yok; 48 saat böyle geçebilir");
});

// ---------------------------------------------------------------- Denetimde sağlam çıkanlar

test("doğrudan eşleşen çocuk sonradan ayrılan yere bağlanabilir; zarflar o zaman rafına düşer", async () => {
  const { c } = await sonuc(f2.yer);
  assert.deepEqual(c, { once: 0, sonra: [["kilitli", "baba"]], babaninListesi: [true, true], kizinListesi: ["baba"] });
});

test("okuma yetkileri: ayrılan eş, yanlış bağlanıp geri alınan hesap, sonradan bağlanan çocuk, yabancı", async () => {
  await sonuc(f3.aile);
});

test("e-postayla kurtarma: erken kod girmez, sahibinin girişi isteği düşürür, 48 saat sonra girer ve eski oturumları kapatır", async () => {
  const r = await sonuc(f1.epostaKurtarma);
  assert.ok(r.bekliyor, "açık oturuma 'kurtarma istendi' uyarısı");
  assert.deepEqual(r.erken, { durum: 409, govde: { hata: "erken" } });
  assert.ok(!r.giristenSonraBekliyor);
  assert.deepEqual(r.dusenKod, { durum: 400, govde: { hata: "gecersiz" } }, "passkey girişiyle düşen istek 48 saat dolsa da girmez");
  assert.equal(r.girdi.durum, 200);
  assert.ok(!r.eskiOturumAcik, "eski oturum kapandı");
  assert.equal(r.cihazSayisi, 0, "bildirim cihazları düştü");
  assert.deepEqual(r.ikinciKez, { durum: 400, govde: { hata: "gecersiz" } }, "kod tek kullanımlık");
});

test("çıkış: öteki sekme de kapanır, depoda ve ekranda metin kalmaz, eski çerez işe yaramaz", async () => {
  const r = await sonuc(f1.cikis);
  assert.equal(r.depo, "{}");
  assert.doesNotMatch(r.ekran, /UZUN MEKTUP/);
  assert.equal(r.eskiCerez, 401);
});
