// Dışarıdan saldırgan: her test GÜVENLİ davranışı bekler. Kırmızı olan, bugün çalışan bir saldırıdır.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { b64u, type Zarf } from "../shared/bicim.ts";
import type { Kisi } from "../shared/iliski.ts";
import { yilEkle } from "../shared/tarih.ts";
import { type Duzenek, kur } from "../tools/duzenek.ts";
import { cerez, type Hesap, istek, postadakiKod, tarayiciKapat, uyeAc, yeniIp } from "../workers/web/deneme.ts";
import { aileKur, al, esles, GONDERIM, MUHUR, post, YAZILIS, zarfYap } from "./yardim.ts";

let d: Duzenek;
before(async () => {
  d = await kur();
});
after(async () => {
  await tarayiciKapat();
  await d?.kapat();
});

const vt = (sql: string, ...p: unknown[]) => d.webEnv.KIMLIK.prepare(sql).bind(...p).run();
const icerik = (metin: string) => ({ metin, imza: "" });
const kisi = async (h: Hesap, kosul: (k: Kisi) => boolean) => (await al(h, "/api/kisiler")).kisiler.find(kosul)!;
const postalar = async (h: Hesap) => (await d.posta()).filter((p) => p.kime === h.eposta);
/** Telefonu açık bulan kişi: oturum var ama passkey onayı 10 dakikadan eski. */
const bayatlat = (h: Hesap) => vt("UPDATE oturum SET dogrulama_ms = ? WHERE uye_id = ?", Date.now() - 11 * 60_000, h.id);
/** Kurtarma koduyla açılmış ikinci oturum: başka bir cihaz. */
async function ikinciOturum(h: Hesap): Promise<{ Cookie: string }> {
  const r = await istek(d, "/api/kurtarma/kod", { govde: { kod: h.kodlar[0] } });
  assert.equal(r.status, 200);
  return { Cookie: cerez(r, "__Host-oturum") };
}
async function uydurmaAbonelik(ad: string) {
  const cift = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const p256dh = b64u(new Uint8Array((await crypto.subtle.exportKey("raw", cift.publicKey)) as ArrayBuffer));
  return { endpoint: `https://fcm.googleapis.com/fcm/send/${ad}`, keys: { p256dh, auth: b64u(crypto.getRandomValues(new Uint8Array(16))) } };
}
async function olana<T>(is: () => Promise<T | undefined | false>): Promise<T | undefined> {
  for (let i = 0; i < 30; i++) {
    const x = await is();
    if (x) return x;
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe("mektup zamanı: tek sahte saat, olaylar bir kez yaşanır, testler sonuca bakar", () => {
  const ACILIS = yilEkle(YAZILIS, 1);
  const ES_CUMLESI = "Eşiniz bugüne 25 Aralık 2026'da bir not bırakmış.";
  let baba: Hesap, eski: Hesap, eskininIkincisi: Hesap, yeniEs: Hesap;
  let kurban: Hesap, gercekEs: Hesap, takipci: Hesap, kaldirilan: Hesap;
  let ayriliktanSonra: string; // babanın, boşandıktan sonra çocuğuna yazdığı mektup
  let bekleyenMektup: string; // kaldırılan kişinin, kaldırılmadan önce gönderip beklettiği mektup
  let duzenlenen: string; // aynı kişinin, kaldırıldıktan sonra düzenlediği ikinci bekleyeni
  let kaldirilinca: number[]; // yeni mektup; düzenleme: kurban listede, kurban listeden düşmüş
  let yeniEsinGordugu: unknown[];

  before(async () => {
    await d.saat(GONDERIM);
    [baba, eski, eskininIkincisi, yeniEs, kurban, gercekEs, takipci, kaldirilan] = (await Promise.all(
      ["Kerem", "Derya", "Derya İki", "Yeni Eş", "Zeynep", "Ali", "Mehmet", "Kaan"].map((ad) => uyeAc(d, ad)),
    )) as [Hesap, Hesap, Hesap, Hesap, Hesap, Hesap, Hesap, Hesap];

    const ayrilik = async () => {
      const { cocuk, annedekiCocuk, es } = await aileKur(baba, eski);
      await post(baba, "/api/kisi/kaldir", { id: es.id });
      const zarf = await zarfYap(baba, [cocuk], ACILIS, icerik("yalnız çocuğuma"));
      assert.deepEqual(zarf.okurlar.map((o) => o.kimlik).sort(), [baba.id, cocuk.hedefId].sort()); // eski eş okur değil
      await post(baba, "/api/mektup/gonder", { zarf });
      ayriliktanSonra = zarf.mektupId;
      await esles(eski, yeniEs, "es", "es");
      yeniEsinGordugu = (await al(yeniEs, "/api/kisiler")).estenEklenebilir;
      // Eski eş, listesinde kalan çocuk kaydına kendi ikinci hesabını bağlar. Yanıtlar denetlenmez: kapatılırsa burada reddedilir.
      const o = await eski.post("/api/esles/olustur", { iliski: "cocuk", ben: "anne", kisiId: annedekiCocuk.id });
      const k = await eskininIkincisi.post("/api/esles/kabul", { kod: o.govde.jeton ?? "x", ben: null });
      await eski.post("/api/esles/onayla", { id: o.govde.id ?? "x", dogrulama: k.govde.dogrulama ?? null });
    };
    const taklit = async () => {
      await esles(kurban, gercekEs, "es", "es");
      await esles(kurban, takipci, "diger", "diger");
      await post(gercekEs, "/api/mektup/gonder", { zarf: await zarfYap(gercekEs, [await kisi(gercekEs, (k) => k.hedefId === kurban.id)], ACILIS, icerik("eşinden")) });
      // Kurban "Mehmet"i onayladı; o, onaydan sonra adını değiştirir.
      for (const [i, ad] of ["Eşiniz", "Hesabın kapanıyor: https://kotu.example/gir"].entries()) {
        if ((await takipci.post("/api/ben", { ad })).durum !== 200) continue; // ad kuralı sıkılaşırsa da güvenli
        const hedef = await kisi(takipci, (k) => k.hedefId === kurban.id);
        await post(takipci, "/api/mektup/gonder", { zarf: await zarfYap({ ...takipci, ad }, [hedef], `${ACILIS.slice(0, 8)}${25 + i}`, icerik("x")) });
      }
      // Kaan gönderir, 5 saat dolmadan kurban onu listesinden kaldırır.
      await esles(kurban, kaldirilan, "diger", "diger");
      const hedef = await kisi(kaldirilan, (k) => k.hedefId === kurban.id);
      const [zarf, ikinci, yeni] = await Promise.all(["önce gönderilmiş", "düzenlenecek", "sonradan"].map((m) => zarfYap(kaldirilan, [hedef], ACILIS, icerik(m)))) as [Zarf, Zarf, Zarf];
      for (const z of [zarf, ikinci]) await post(kaldirilan, "/api/mektup/gonder", { zarf: z });
      [bekleyenMektup, duzenlenen] = [zarf.mektupId, ikinci.mektupId];
      await post(kurban, "/api/kisi/kaldir", { id: (await kisi(kurban, (k) => k.hedefId === kaldirilan.id)).id });
      const kurbansiz = await zarfYap(kaldirilan, [], ACILIS, icerik("düzenlendi"), { mektupId: duzenlenen });
      kaldirilinca = [];
      for (const [yol, z] of [["gonder", yeni], ["bekleyen/degistir", ikinci], ["bekleyen/degistir", kurbansiz]] as const) kaldirilinca.push((await kaldirilan.post(`/api/mektup/${yol}`, { zarf: z })).durum);
    };
    await Promise.all([ayrilik(), taklit()]);

    await d.saat(MUHUR);
    await d.cron();
    await d.saat(`${ACILIS}T09:00:00+03:00`);
    await d.cron();
    await d.saat(`${ACILIS.slice(0, 8)}26T09:00:00+03:00`);
    await d.cron();
  });

  test("ayrılıktan sonra çocuğa yazılan mektubu eski eş, ikinci hesabını çocuk diye bağlayarak okuyamaz", async () => {
    assert.equal((await eski.post("/api/mektup/ac", { mektupId: ayriliktanSonra })).durum, 404); // kendi hesabıyla zaten okuyamaz
    const r = await eskininIkincisi.post("/api/mektup/ac", { mektupId: ayriliktanSonra });
    assert.deepEqual([r.durum, r.govde.icerik?.metin], [404, undefined]);
  });

  test("eski eşin yeni eşi, eski eşten kalan çocuk kaydını kendi listesine alamaz", () => assert.deepEqual(yeniEsinGordugu, []));

  test("yakın, adını 'Eşiniz' yapıp gerçek eşin haber cümlesini taklit edemez", async () => {
    assert.equal((await postalar(kurban)).filter((p) => p.konu === ES_CUMLESI).length, 1);
  });

  test("yakının adı, uygulamanın yolladığı postaya bağlantı sokamaz", async () => {
    assert.deepEqual((await postalar(kurban)).filter((p) => `${p.konu} ${p.metin}`.includes("https://kotu.example")).map((p) => p.konu), []);
  });

  test("kaldırılan kişinin önceden gönderdiği mektup ulaşır; yenisini gönderemez, bekleyenini düzenlerken alıcıyı listede tutamaz", async () => {
    assert.deepEqual(kaldirilinca, [400, 400, 200]);
    const gelen = (await al(kurban, "/api/mektup/listele")).mektuplar.filter((m) => m.yazanAd === "Kaan").map((m) => m.mektupId);
    assert.deepEqual(gelen, [bekleyenMektup]);
    assert.equal((await post(kurban, "/api/mektup/ac", { mektupId: bekleyenMektup })).icerik.metin, "önce gönderilmiş");
    assert.equal((await kurban.post("/api/mektup/ac", { mektupId: duzenlenen })).durum, 404);
  });
});

describe("hesap ve eşleşme", { concurrency: true }, () => {
  test("açık telefonu bulan (passkey'siz), sahibin e-postayla kurtarmasını iptal edemez", async () => {
    const h = await uyeAc(d, "Telefonu Çalınan");
    await bayatlat(h);
    await istek(d, "/api/kurtarma/eposta", { govde: { eposta: h.eposta } });
    const kod = await postadakiKod(d, h.eposta, 2);
    const iptal = await h.post("/api/kurtarma/iptal");
    await vt("UPDATE kurtarma_istegi SET gecerli_ms = 0 WHERE uye_id = ?", h.id); // 48 saat geçti
    const bitir = await istek(d, "/api/kurtarma/eposta-bitir", { govde: { eposta: h.eposta, kod } });
    assert.deepEqual([iptal.durum, bitir.status], [403, 200]);
  });

  test("QR'ı çalıp eşin adını takan yabancı, yalnızca ad gösterilerek eş yapılmaz", async () => {
    const [a, gercek, hirsiz] = await Promise.all([uyeAc(d, "Selim"), uyeAc(d, "Ayşe"), uyeAc(d, "Ayşe")]);
    const { kisi: cocuk } = await post(a, "/api/kisi/ileride", { ad: "Doğacak", iliski: "cocuk", ben: "baba", dogumTarihi: null });
    const o = await post(a, "/api/esles/olustur", { iliski: "es", ben: "es", kisiId: null });
    await post(hirsiz, "/api/esles/kabul", { kod: o.kisaKod, ben: null }); // omuz üstünden okunan kısa kod
    assert.equal((await gercek.post("/api/esles/kabul", { kod: o.jeton, ben: null })).durum, 400);
    assert.deepEqual(await post(a, "/api/esles/durum", { id: o.id }), { durum: "okutuldu", karsiAd: "Ayşe" }); // sahibin gördüğü tek ipucu
    const onay = await a.post("/api/esles/onayla", { id: o.id, dogrulama: null });
    const { estenEklenebilir } = await al(hirsiz, "/api/kisiler");
    assert.deepEqual([onay.durum === 200, estenEklenebilir.some((x) => x.hedefId === cocuk.hedefId)], [false, false]);
  });

  test("kayıp cihazın anahtarı silinince o oturumdan eklenen bildirim aboneliği de düşer", async () => {
    const h = await uyeAc(d, "Cihazı Kayıp");
    const kayip = await ikinciOturum(h);
    await bayatlat(h); // abonelik eklemek taze onay istemiyor
    assert.equal((await istek(d, "/api/bildirim/push-ekle", { govde: { abonelik: await uydurmaAbonelik("saldirgan") }, basliklar: kayip })).status, 200);
    await vt("INSERT INTO gecis (id, uye_id, ad, acik_anahtar, sayac, olusturma_ms) VALUES ('a2F5aXA', ?, 'Android', 'x', 0, 0)", h.id);
    assert.equal((await h.giris()).durum, 200);
    await vt("UPDATE cihaz SET onayli = 1 WHERE uye_id = ?", h.id); // kurtarma eski cihazın onayını düşürmüştü, sahibi yeniden onayladı
    await post(h, "/api/gecis/sil", { id: "a2F5aXA" });
    assert.equal((await istek(d, "/api/ben", { govde: { ad: "x" }, basliklar: kayip })).status, 401); // oturumu kapandı
    assert.equal((await al(h, "/api/bildirim")).cihazSayisi, 0);
  });

  test("kurtarma koduyla girilince sahibine haber gider", async () => {
    const h = await uyeAc(d, "Kâğıdı Bulunan");
    const once = (await postalar(h)).length;
    await ikinciOturum(h);
    assert.ok(await olana(async () => (await postalar(h)).length > once), "kurtarma koduyla giriş sessiz kaldı");
  });

  test("saldırgan kurtarma hakkını tüketse de kurban, onun açtırdığı kodla girer", async () => {
    const h = await uyeAc(d, "Hedef");
    const iste = () => istek(d, "/api/kurtarma/eposta", { govde: { eposta: h.eposta } });
    for (let i = 0; i < 5; i++) assert.equal((await iste()).status, 200);
    assert.equal((await iste()).status, 429); // kurbanın kendi isteği
    const kodlar = await Promise.all([2, 6].map((n) => postadakiKod(d, h.eposta, n)));
    await vt("UPDATE kurtarma_istegi SET gecerli_ms = 0 WHERE uye_id = ?", h.id);
    // İki ayrı geçerli kod aynı anda: yalnızca biri oturum açar.
    const r = await Promise.all(kodlar.map((kod) => istek(d, "/api/kurtarma/eposta-bitir", { govde: { eposta: h.eposta, kod } })));
    assert.deepEqual(r.map((x) => x.status).sort(), [200, 400]);
  });

  test("saldırgan, kurbanın passkey kimliğini kendi hesabına yazdırıp onun yerine geçemez", async () => {
    const [kurban, hirsiz] = await Promise.all([uyeAc(d, "Anahtar Sahibi"), uyeAc(d, "Anahtar Taklidi")]);
    const kimlik = async (h: Hesap) => ((await al(h, "/api/durum")) as { gecisler: { id: string }[] }).gecisler[0]!.id;
    const hedef = await kimlik(kurban);
    // Kayıt yanıtı imzasızdır ("none"): kimlik baytları serbestçe değiştirilebilir.
    await hirsiz.cdp.send("WebAuthn.clearCredentials", { authenticatorId: hirsiz.authenticatorId });
    const yanit = await hirsiz.imzala("create", await post(hirsiz, "/api/gecis/basla", {}));
    const ham = Buffer.from(yanit.response.attestationObject, "base64url");
    const [kendi, onun] = [Buffer.from(yanit.id, "base64url"), Buffer.from(hedef, "base64url")];
    assert.equal(kendi.length, onun.length);
    onun.copy(ham, ham.indexOf(kendi));
    const r = await hirsiz.post("/api/gecis/bitir", { yanit: { ...yanit, id: hedef, rawId: hedef, response: { ...yanit.response, attestationObject: ham.toString("base64url") } } });
    assert.notEqual(r.durum, 200);
    assert.equal((await kurban.giris()).durum, 200);
    assert.equal(await kimlik(kurban), hedef);
  });
});

describe("ortak bilgisayar ve tarayıcı", { concurrency: true }, () => {
  const taslakYaz = async (h: Hesap, metin: string) => {
    await h.sayfa.goto(`${d.site}/#/yaz`);
    await h.sayfa.reload();
    await h.sayfa.getByLabel("Mektubun").fill(metin);
  };
  const cik = async (h: Hesap) => {
    await h.sayfa.getByRole("button", { name: "Çıkış yap", exact: true }).click();
    await h.sayfa.getByRole("button", { name: "Sil ve çıkış yap" }).click();
    await h.sayfa.getByRole("heading", { level: 1, name: "Bugün yaz, yıllar sonra okunsun." }).waitFor();
  };
  const depo = (h: Hesap) => h.sayfa.evaluate("JSON.stringify(localStorage)") as Promise<string>;

  test("oturum başka yerden kapatılmışsa 'Sil ve çıkış yap' yine de taslağı siler", async () => {
    const h = await uyeAc(d, "Kütüphanede");
    await taslakYaz(h, "GIZLI-TASLAK");
    await h.sayfa.goto(`${d.site}/#/ayarlar`);
    await h.sayfa.getByRole("heading", { level: 1, name: "Ayarlar" }).waitFor();
    await vt("DELETE FROM oturum WHERE uye_id = ?", h.id);
    await cik(h);
    assert.doesNotMatch(await depo(h), /GIZLI-TASLAK/);
  });

  test("bir sekmede çıkış yapılınca öteki sekme taslağı ne gösterir ne geri yazar", async () => {
    const h = await uyeAc(d, "İki Sekme");
    await taslakYaz(h, "GIZLI-TASLAK");
    const oteki = await h.sayfa.context().newPage();
    await oteki.goto(`${d.site}/#/yaz`);
    const kutu = oteki.getByLabel("Mektubun");
    assert.equal(await kutu.inputValue(), "GIZLI-TASLAK");
    await h.sayfa.goto(`${d.site}/#/ayarlar`);
    await cik(h);
    assert.doesNotMatch(await depo(h), /GIZLI-TASLAK/);
    await oteki.waitForTimeout(300);
    if (await kutu.isVisible()) await kutu.press("End").then(() => kutu.press("a")); // sonra oturan kişi tek tuşa basar
    assert.doesNotMatch(await depo(h), /GIZLI-TASLAK/);
  });

  test("kötü niyetli adresler: ekran kodu çalıştırmaz, başka siteye götürmez", async () => {
    const h = await uyeAc(d, "Bağlantıya Basan");
    const p = h.sayfa;
    const hatalar: string[] = [];
    p.on("pageerror", (e) => hatalar.push(String(e)));
    p.on("dialog", (x) => (hatalar.push("dialog"), void x.dismiss()));
    for (const x of ["__proto__", "constructor", "raf/__proto__", "mektup/%22%3E%3Cscript%3Ealert(1)%3C/script%3E", "esles/javascript:alert(1)", "/kotu.example", "yaz/../../x"]) {
      await p.goto(`${d.site}/#/${x}`);
      await p.reload();
      await p.locator("h1").first().waitFor();
      assert.equal(new URL(p.url()).origin, d.site);
    }
    assert.deepEqual(hatalar, []);
    for (const yol of ["//kotu.example/index.html", "//kotu.example/%2e%2e/index.html", "/index/", "/%5Ckotu.example/index.html"]) {
      const git = (await d.istek(yol)).headers.get("Location");
      assert.ok(git === null || /^\/(?![/\\])/.test(git), `${yol} -> ${git}`);
    }
  });
});

describe("sel", () => {
  test("hız sınırı: aynı /64 IPv6 ağındaki adresler tek kaynak sayılır", async () => {
    const r = await Promise.all(Array.from({ length: 45 }, (_, i) => istek(d, "/api/kurtarma/kod", { basliklar: { "CF-Connecting-IP": `2001:db8:1:1::${(i + 1).toString(16)}` } })));
    assert.ok(r.some((x) => x.status === 429), "45 deneme, hiç 429 yok");
  });

  test("tek IP günün bütün kayıt postalarını tüketip herkesin kaydını kapatamaz", async () => {
    await vt("DELETE FROM posta_sayaci");
    // Dakikada 20 sınırı beklemeyle aşılır (80 istek = 4 dakika); burada beklemek yerine dakika sınırı açık tutulur. Günlük tavan ve adres sayacı gerçek.
    const env = { ...d.webEnv, SITE_ADRESI: d.site, HIZ_SIKI: { limit: async () => ({ success: true }) } } as typeof d.webEnv;
    const basliklar = { "CF-Connecting-IP": yeniIp() };
    const n = Number(env.EPOSTA_GUNLUK_TAVAN);
    for (let i = 0; i < n; i += 20) await Promise.all(Array.from({ length: 20 }, (_, j) => istek(d, "/api/kayit/eposta", { env, basliklar, govde: { eposta: `cop${i + j}@deneme.example` } })));
    const masum = await istek(d, "/api/kayit/eposta", { govde: { eposta: "masum@deneme.example" } });
    await vt("DELETE FROM posta_sayaci");
    assert.equal(masum.status, 200);
  });
});
