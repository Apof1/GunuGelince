// PLAN 7'nin ana senaryosu: bugün yazılan mektup, 18 yıl sonra üç hesaptan açılır, dördüncüsü hiçbir şey öğrenemez.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { BEKLEME_MS } from "../shared/bicim.ts";
import type { Kisi } from "../shared/iliski.ts";
import { haberYaz, hatirlatmaYaz } from "../shared/metin.ts";
import type { MektupOzeti } from "../shared/rpc.ts";
import { yilEkle } from "../shared/tarih.ts";
import { kur } from "../tools/duzenek.ts";
import { type Hesap, tarayiciKapat, uyeAc } from "../workers/web/deneme.ts";
import { aileKur, al, esles, GONDERIM, MUHUR, post, YAZILIS, zarfYap } from "./yardim.ts";

const d = await kur();
after(async () => {
  await tarayiciKapat();
  await d.kapat();
});

const ACILIS = yilEkle(YAZILIS, 18);
const ICERIK = { metin: "Canım kızım, bugün 18 yaşındasın.", imza: "Baban" };
const HABER = { kendim: "2026 yılından bir mesajınız var.", es: "Eşiniz bugüne 25 Aralık 2026'da bir not bırakmış.", baba: "Babanız size 25 Aralık 2026'da bir mesaj gönderdi." };

const mektuplari = async (h: Hesap) => (await al(h, "/api/mektup/listele")).mektuplar;
const durumu = async (h: Hesap) => (await mektuplari(h)).map((m) => m.durum);
const kapali = async (h: Hesap, mektupId: string) => assert.deepEqual(await h.post("/api/mektup/ac", { mektupId }), { durum: 404, govde: { hata: "bulunamadi" } });
/** Bu adrese giden, bu cümleyi taşıyan posta sayısı. */
const haberSayisi = async (h: Hesap, cumle: string) => (await d.posta()).filter((p) => p.kime === h.eposta && p.metin.includes(cumle)).length;

/** Bütün uçlar gerçek kimliklere, uydurma kimliklere verdiği yanıtın aynısını verir; listeler boştur. */
async function yabanciOgrenemez(kisi: Kisi, mektupId: string, uyeler: Hesap[]) {
  const y = await uyeAc(d, "Yabancı"); // her seferinde yeni hesap: hız sınırına takılmasın
  const bos = await al(y, "/api/mektup/listele");
  assert.deepEqual([bos.bekleyenler, bos.mektuplar], [[], []]);
  assert.deepEqual(await al(y, "/api/kisiler"), { kisiler: [], estenEklenebilir: [], fotolar: {} });
  const gordugu = JSON.stringify([await al(y, "/api/durum"), await al(y, "/api/bildirim")]);
  for (const s of [mektupId, kisi.id, kisi.hedefId, ...uyeler.flatMap((u) => [u.id, u.eposta, u.ad])]) assert.ok(!gordugu.includes(s));

  const zarf = await zarfYap(y, [], yilEkle(bos.bugun, 1), ICERIK);
  const uclar: [Parameters<typeof post>[1], (id: string) => unknown][] = [
    ["/api/mektup/ac", (id) => ({ mektupId: id })],
    ["/api/mektup/bekleyen/getir", (id) => ({ mektupId: id })],
    ["/api/mektup/bekleyen/vazgec", (id) => ({ mektupId: id })],
    ["/api/mektup/bekleyen/degistir", (id) => ({ zarf: { ...zarf, mektupId: id } })],
    ["/api/mektup/gonder", (id) => ({ zarf: { ...zarf, okurlar: [...zarf.okurlar, { kimlik: id, yazan: "diger", bildir: true }].sort((a, b) => (a.kimlik < b.kimlik ? -1 : 1)) } })],
    ["/api/kisi/esten-ekle", (id) => ({ hedefId: id, ben: "anne" })],
    ["/api/kisi/duzenle", (id) => ({ id, ad: "x", dogumTarihi: null })],
    ["/api/kisi/kaldir", (id) => ({ id })],
    ["/api/kisi/bag-geri-al", (id) => ({ id })],
    ["/api/esles/olustur", (id) => ({ iliski: "cocuk", ben: "baba", kisiId: id })],
    ["/api/esles/durum", (id) => ({ id })],
    ["/api/esles/onayla", (id) => ({ id, dogrulama: null })],
    ["/api/esles/iptal", (id) => ({ id })],
    ["/api/gecis/sil", (id) => ({ id })],
  ];
  for (const [yol, govde] of uclar) {
    const uydurma = await y.post(yol, govde(randomUUID()));
    if (yol !== "/api/esles/durum") assert.notEqual(uydurma.durum, 200, yol);
    await Promise.all([mektupId, kisi.id, kisi.hedefId, uyeler[0]!.id].map(async (id) => assert.deepEqual(await y.post(yol, govde(id)), uydurma, `${yol} ayrım yapıyor`)));
  }
  // Kimlik bütün yazanlar arasında tektir: başkasının mektubunun yerine geçilemez.
  assert.equal((await y.post("/api/mektup/gonder", { zarf: await zarfYap(y, [], zarf.acilis, ICERIK, { mektupId }) })).durum, 400);
}

/** Sırayla açılır; açan "acildi" görür, sırası gelmeyenlerin zarfı mühürlü kalır. */
async function sirayla(mektupId: string, sira: [Hesap, MektupOzeti["yazan"]][], arada: (acanlar: number) => Promise<unknown> = async () => {}) {
  for (const [i, [h, yazan]] of sira.entries()) {
    assert.deepEqual(await post(h, "/api/mektup/ac", { mektupId }), { icerik: ICERIK, acilis: ACILIS, yazilis: YAZILIS, yazan, yazanAd: "Kerem" });
    for (const [j, [diger]] of sira.entries()) assert.deepEqual(await durumu(diger), [j <= i ? "acildi" : "acilabilir"], `${h.ad} açtı, ${diger.ad} bakıyor`);
    await arada(i + 1);
  }
}

test("haber sözleşmedeki cümle", () => {
  for (const [rol, cumle] of Object.entries(HABER)) assert.equal(haberYaz(rol as "es", "Kerem", YAZILIS), cumle);
});

test("çocuk bildirimden ÖNCE bağlanır; açma sırası çocuk, anne, baba", async () => {
  await d.saat(GONDERIM);
  const [baba, anne, yabanci] = await Promise.all([uyeAc(d, "Kerem"), uyeAc(d, "Selin"), uyeAc(d, "Yabancı")]);
  const { cocuk, es } = await aileKur(baba, anne);

  // Yaz, 4 saat sonra düzelt.
  const ilk = await zarfYap(baba, [cocuk, es], "2040-01-01", { metin: "Yanlış yazdım", imza: "" });
  const { mektupId } = ilk;
  const muhurMs = Date.parse(GONDERIM) + BEKLEME_MS;
  assert.deepEqual(await post(baba, "/api/mektup/gonder", { zarf: ilk }), { muhurMs });
  await d.saat("2026-12-25T16:00:00+03:00");
  await d.cron();
  assert.equal((await post(baba, "/api/mektup/bekleyen/getir", { mektupId })).icerik.metin, "Yanlış yazdım");
  const zarf = await zarfYap(baba, [cocuk, es], ACILIS, ICERIK, { mektupId });
  assert.deepEqual(await post(baba, "/api/mektup/bekleyen/degistir", { zarf }), { muhurMs }, "düzenleme süreyi uzatmaz");
  const bekleyen = await al(baba, "/api/mektup/listele");
  assert.deepEqual([bekleyen.bekleyenler, bekleyen.mektuplar], [[{ mektupId, acilis: ACILIS, okurlar: zarf.okurlar, muhurMs }], []]);
  const annede = await al(anne, "/api/mektup/listele");
  assert.deepEqual([annede.bekleyenler, annede.mektuplar], [[], []], "mühürden önce alıcı hiçbir şey görmez");
  await yabanciOgrenemez(cocuk, mektupId, [baba, anne]);

  // Mühür: yazan artık okuyamaz, değiştiremez, silemez. Alıcı yalnızca kapalı zarfı görür.
  await d.saat(MUHUR);
  await d.cron();
  for (const [yol, govde, durum] of [["getir", { mektupId }, 404], ["vazgec", { mektupId }, 404], ["degistir", { zarf: await zarfYap(baba, [cocuk, es], ACILIS, ICERIK, { mektupId }) }, 400]] as const)
    assert.equal((await baba.post(`/api/mektup/bekleyen/${yol}`, govde)).durum, durum, yol);
  const kapaliZarf = { mektupId, durum: "kilitli", acilis: ACILIS, yazilis: YAZILIS, yazanAd: "Kerem" };
  assert.deepEqual(await mektuplari(anne), [{ ...kapaliZarf, yazan: "es", okurlar: null }]);
  assert.deepEqual(await mektuplari(baba), [{ ...kapaliZarf, yazan: "kendim", okurlar: zarf.okurlar }]);
  for (const h of [baba, anne]) await kapali(h, mektupId);
  await yabanciOgrenemez(cocuk, mektupId, [baba, anne]);

  // 18 yıl sonra, açılıştan 5 gün önce çocuk hesap açıp bağlanır.
  await d.saat("2044-12-20T18:00:00+03:00");
  const kizi = await uyeAc(d, "Duru");
  assert.deepEqual(await mektuplari(kizi), [], "bağlanmadan görmez");
  const { dogrulama } = await esles(baba, kizi, "cocuk", "baba", cocuk.id);
  assert.match(dogrulama!, /^\d{6}$/);
  assert.deepEqual(await mektuplari(kizi), [{ ...kapaliZarf, yazan: "baba", okurlar: null }]);

  await d.saat("2044-12-24T23:59:59+03:00");
  await d.cron();
  for (const h of [baba, anne, kizi, yabanci]) await kapali(h, mektupId);
  await d.saat("2044-12-25T00:00:00+03:00");
  await d.cron();
  for (const h of [baba, anne, kizi]) assert.deepEqual(await durumu(h), ["acilabilir"]);
  await kapali(yabanci, mektupId);

  const okurlar = [[baba, HABER.kendim], [anne, HABER.es], [kizi, HABER.baba]] as const;
  for (const [h, cumle] of okurlar) assert.equal(await haberSayisi(h, cumle), 0, "09:00'dan önce haber gitmez");
  await d.saat("2044-12-25T09:00:00+03:00");
  await d.cron();
  await d.cron();
  for (const [h, cumle] of okurlar) assert.equal(await haberSayisi(h, cumle), 1, `${h.ad}: ${cumle}`);

  await sirayla(mektupId, [[kizi, "baba"], [anne, "es"], [baba, "kendim"]], async (acan) => {
    if (acan !== 1) return;
    // Yalnızca çocuk açtı: 7. gün hatırlatması açmamış olan ikisine gider, ona gitmez.
    await d.saat("2045-01-01T09:00:00+03:00");
    await d.cron();
    assert.deepEqual(await Promise.all([kizi, anne, baba].map((h) => haberSayisi(h, hatirlatmaYaz(YAZILIS)))), [0, 1, 1]);
  });
  await yabanciOgrenemez(cocuk, mektupId, [baba, anne, kizi]);
  assert.ok(!JSON.stringify(await d.posta()).includes(ICERIK.metin));
  assert.equal(await haberSayisi(yabanci, "2026"), 0);
});

test("çocuk bildirimden SONRA, eş üzerinden bağlanır; açma sırası baba, çocuk, anne", async () => {
  await d.saat(GONDERIM);
  const [baba, anne] = await Promise.all([uyeAc(d, "Kerem"), uyeAc(d, "Selin")]);
  const { cocuk, annedekiCocuk } = await aileKur(baba, anne);
  // Yazan ne kendini ne eşini haber listesine koydu.
  const zarf = await zarfYap(baba, [cocuk], ACILIS, ICERIK, { kendime: false });
  assert.deepEqual(zarf.okurlar.filter((o) => o.bildir).map((o) => o.kimlik), [cocuk.hedefId]);
  const { mektupId } = zarf;
  await post(baba, "/api/mektup/gonder", { zarf });
  await d.saat(MUHUR);
  await d.cron();

  await d.saat("2044-12-25T09:00:00+03:00");
  await d.cron();
  assert.equal(await haberSayisi(baba, HABER.kendim), 1, "çocuk bağlı değil: yazana haber verilir");
  assert.equal(await haberSayisi(anne, HABER.es), 1, "çocuk bağlı değil: eşe haber verilir");

  await d.saat("2044-12-26T20:00:00+03:00");
  const kizi = await uyeAc(d, "Duru");
  await kapali(kizi, mektupId);
  await esles(anne, kizi, "cocuk", "anne", annedekiCocuk.id);
  await d.cron();
  assert.equal(await haberSayisi(kizi, HABER.baba), 0, "geçmiş aşama sonradan bağlanana gitmez");
  for (const h of [baba, anne]) assert.equal((await al(h, "/api/kisiler")).kisiler.find((k) => k.hedefId === cocuk.hedefId)!.hesapVar, true);
  await sirayla(mektupId, [[baba, "kendim"], [kizi, "baba"], [anne, "es"]]);
  await yabanciOgrenemez(cocuk, mektupId, [baba, anne, kizi]);
});
