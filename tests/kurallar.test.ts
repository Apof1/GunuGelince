// Sözleşmedeki iş kuralları, gerçek iki Worker üstünde. Her test BEKLENEN davranışı yazar: kırmızı olan, bugün çiğnenen bir kuraldır.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import type { PostUclari } from "../shared/api.ts";
import { b64u } from "../shared/bicim.ts";
import type { Iliski, Kisi } from "../shared/iliski.ts";
import { haberYaz } from "../shared/metin.ts";
import { type Duzenek, kur } from "../tools/duzenek.ts";
import { cerez, type Hesap, istek, postadakiKod, tarayiciKapat, uyeAc, yeniIp } from "../workers/web/deneme.ts";
import { ozet, yeniJeton } from "../workers/web/jeton.ts";
import { ADRESE_GUNDE, KAYNAGA_GUNDE } from "../workers/web/kimlik.ts";
import { sahteOrtam } from "../workers/web/sahte.ts";
import { GET, POST } from "../workers/web/uclar.ts";
import { aileKur, al, esles, GONDERIM, post, zarfYap } from "./yardim.ts";

let d: Duzenek;
before(async () => {
  d = await kur();
});
after(async () => {
  await tarayiciKapat();
  await d?.kapat();
});

const SAAT = 3_600_000;
const vt = (sql: string, ...p: unknown[]) => d.webEnv.KIMLIK.prepare(sql).bind(...p);
let sira = 0;
/** Tarayıcısız, girişli ve taze hesap: satırları doğrudan yazılır, istekleri gerçek HTTP'den geçer. Kayıt akışı hesap.test.ts'te sınanır. */
async function uye(ad: string): Promise<Hesap> {
  const [id, jeton, eposta] = [randomUUID() as string, yeniJeton(), `kural${++sira}@deneme.example`];
  await d.webEnv.KIMLIK.batch([
    vt("INSERT INTO uye (id, ad, eposta) VALUES (?, ?, ?)", id, ad, eposta),
    vt("INSERT INTO cihaz (id, uye_id, ozet, ad, onayli, sayi_ozet, son_ms) VALUES (?1, ?1, 'x', 'x', 1, 'x', ?2)", id, Date.now()),
    vt("INSERT INTO oturum (ozet, uye_id, dogrulama_ms, bitis_ms, cihaz_id) VALUES (?1, ?2, ?3, ?4, ?2)", await ozet(jeton), id, Date.now(), Date.now() + 24 * SAAT),
  ]);
  const basliklar = { Cookie: `__Host-oturum=${jeton}` };
  const yanit = async (r: Response) => ({ durum: r.status, govde: (await r.json()) as any });
  const h: Pick<Hesap, "id" | "ad" | "eposta" | "post" | "get" | "oturumCerezi"> = {
    id,
    ad,
    eposta,
    post: async (yol, govde = {}) => yanit(await istek(d, yol, { govde, basliklar })),
    get: async (yol) => yanit(await istek(d, yol, { method: "GET", basliklar })),
    oturumCerezi: async () => basliklar.Cookie,
  };
  return h as Hesap;
}
const uyeler = (...adlar: string[]) => Promise.all(adlar.map(uye));
const reddet = async (h: Hesap, yol: keyof PostUclari, govde: unknown, durum: number) => {
  const r = await h.post(yol, govde);
  assert.equal(r.durum, durum, `${h.ad} ${yol}: ${JSON.stringify(r.govde)}`);
};
const kisiler = async (h: Hesap) => (await al(h, "/api/kisiler")).kisiler;
const kayit = async (h: Hesap, id: string) => (await kisiler(h)).find((k) => k.id === id);
const ayril = async (h: Hesap) => post(h, "/api/kisi/kaldir", { id: (await kisiler(h)).find((k) => k.iliski === "es")!.id });
const cocukEkle = async (h: Hesap, ad: string, ben: Iliski): Promise<Kisi> => (await post(h, "/api/kisi/ileride", { ad, iliski: "cocuk", ben, dogumTarihi: null })).kisi;
const bagli = async (yer: string) => (await d.kasaEnv.MEKTUPLAR.prepare("SELECT uye_id FROM yer_bagi WHERE yer_id = ?").bind(yer).first<string>("uye_id")) ?? null;
/** a kod üretir, b kabul eder; onay beklemede kalır. */
async function okut(a: Hesap, b: Hesap, iliski: Iliski, ben: Iliski, kisiId: string | null = null) {
  const o = await post(a, "/api/esles/olustur", { iliski, ben, kisiId });
  return { ...o, ...(await post(b, "/api/esles/kabul", { kod: o.jeton, ben: null })) };
}
const kisiSayisi = (...u: Hesap[]) => vt("SELECT count(*) AS n FROM kisi WHERE sahip IN (SELECT value FROM json_each(?))", JSON.stringify(u.map((h) => h.id))).first<number>("n");
const yanlis = (dogru: string, i = 1) => String((Number(dogru) + i) % 1_000_000).padStart(6, "0");

describe("birbirine dokunmayan kurallar", { concurrency: true }, () => {
  describe("1. çocuk kaydını bağlama ve geri alma: ilk açan ve o an etkin eşi", { concurrency: true }, () => {
    test("ayrılınca eşin hakkı düşer, yeniden eşleşince geri gelir", async () => {
      const [baba, anne, cocuk] = (await uyeler("Baba", "Anne", "Çocuk")) as [Hesap, Hesap, Hesap];
      const { cocuk: k, annedekiCocuk } = await aileKur(baba, anne);
      await esles(anne, cocuk, "cocuk", "anne", annedekiCocuk.id);
      assert.equal(await bagli(k.hedefId), cocuk.id);
      assert.equal((await kayit(anne, annedekiCocuk.id))!.bagGeriAlinabilir, true);

      await ayril(anne);
      assert.equal((await kayit(anne, annedekiCocuk.id))!.bagGeriAlinabilir, false);
      await reddet(anne, "/api/kisi/bag-geri-al", { id: annedekiCocuk.id }, 404);
      assert.equal(await bagli(k.hedefId), cocuk.id);

      await esles(baba, anne, "es", "es");
      assert.equal((await kayit(anne, annedekiCocuk.id))!.bagGeriAlinabilir, true);
      await post(anne, "/api/kisi/bag-geri-al", { id: annedekiCocuk.id });
      assert.equal(await bagli(k.hedefId), null);
      await esles(anne, cocuk, "cocuk", "anne", annedekiCocuk.id);
      await post(baba, "/api/kisi/bag-geri-al", { id: k.id }); // eşin kurduğu bağı ilk açan geri alır
      assert.equal(await bagli(k.hedefId), null);
    });

    test("eş değişince hak yeni eşe geçer; eski eşin kendi açtığı kayıt kendisinde kalır", async () => {
      const [baba, eski, yeni, cocuk] = (await uyeler("Baba", "Eski Eş", "Yeni Eş", "Çocuk")) as [Hesap, Hesap, Hesap, Hesap];
      const { cocuk: k, annedekiCocuk } = await aileKur(baba, eski);
      const eskinin = await cocukEkle(eski, "Eskinin açtığı", "anne");
      const { kisi: babadaki } = await post(baba, "/api/kisi/esten-ekle", { hedefId: eskinin.hedefId, ben: "baba" });
      await ayril(baba);
      await esles(baba, yeni, "es", "es");

      // Yeni eş yalnızca babanın kendi açtığı kaydı görür.
      assert.deepEqual((await al(yeni, "/api/kisiler")).estenEklenebilir.map((x) => x.hedefId), [k.hedefId]);
      await reddet(yeni, "/api/kisi/esten-ekle", { hedefId: eskinin.hedefId, ben: "anne" }, 400);
      const { kisi: yenideki } = await post(yeni, "/api/kisi/esten-ekle", { hedefId: k.hedefId, ben: "anne" });

      await reddet(eski, "/api/esles/olustur", { iliski: "cocuk", ben: "anne", kisiId: annedekiCocuk.id }, 400);
      await reddet(baba, "/api/esles/olustur", { iliski: "cocuk", ben: "baba", kisiId: babadaki.id }, 400);
      await esles(yeni, cocuk, "cocuk", "anne", yenideki.id);
      assert.equal(await bagli(k.hedefId), cocuk.id);
      await reddet(eski, "/api/kisi/bag-geri-al", { id: annedekiCocuk.id }, 404);
      await post(yeni, "/api/kisi/bag-geri-al", { id: yenideki.id });

      await esles(eski, cocuk, "cocuk", "anne", eskinin.id);
      await reddet(baba, "/api/kisi/bag-geri-al", { id: babadaki.id }, 404);
      await post(eski, "/api/kisi/bag-geri-al", { id: eskinin.id });
    });

    test("kod oluşturulduktan sonra, onaydan önce ayrılınca hiçbir şey bağlanmaz", async () => {
      const [baba, anne, yabanci] = (await uyeler("Baba", "Anne", "Yabancı")) as [Hesap, Hesap, Hesap];
      const { cocuk: k, annedekiCocuk } = await aileKur(baba, anne);
      for (const once of ["okutulmadan", "okutulduktan sonra"]) {
        const o = await post(anne, "/api/esles/olustur", { iliski: "cocuk", ben: "anne", kisiId: annedekiCocuk.id });
        const kabul = () => post(yabanci, "/api/esles/kabul", { kod: o.jeton, ben: null });
        let sayi: string;
        if (once === "okutulmadan") {
          await ayril(baba);
          sayi = (await kabul()).dogrulama;
        } else {
          sayi = (await kabul()).dogrulama;
          await ayril(baba);
        }
        await reddet(anne, "/api/esles/onayla", { id: o.id, dogrulama: sayi }, 404);
        assert.deepEqual([await bagli(k.hedefId), await kisiSayisi(yabanci), (await kayit(anne, annedekiCocuk.id))!.hesapVar], [null, 0, false], once);
        await esles(baba, anne, "es", "es");
      }
    });

    test("iki çocuk kaydı: birini bağlamak ve geri almak ötekine dokunmaz", async () => {
      const [baba, anne, ilk, ikinci] = (await uyeler("Baba", "Anne", "İlk Çocuk", "İkinci Çocuk")) as [Hesap, Hesap, Hesap, Hesap];
      const { cocuk: k1, annedekiCocuk: a1 } = await aileKur(baba, anne);
      const k2 = await cocukEkle(baba, "İkinci", "baba");
      const { kisi: a2 } = await post(anne, "/api/kisi/esten-ekle", { hedefId: k2.hedefId, ben: "anne" });
      await esles(baba, ilk, "cocuk", "baba", k1.id);
      assert.deepEqual([await bagli(k1.hedefId), await bagli(k2.hedefId)], [ilk.id, null]);
      await esles(anne, ikinci, "cocuk", "anne", a2.id);
      await post(anne, "/api/kisi/bag-geri-al", { id: a1.id });
      assert.deepEqual([await bagli(k1.hedefId), await bagli(k2.hedefId)], [null, ikinci.id]);
      for (const [h, a, b] of [[baba, k1, k2], [anne, a1, a2]] as const) assert.deepEqual([(await kayit(h, a.id))!.hesapVar, (await kayit(h, b.id))!.hesapVar], [false, true]);
      assert.deepEqual((await kisiler(ikinci)).map((x) => x.hedefId), [anne.id]);
    });

    test("aynı hesap önce yanlış, sonra doğru çocuk kaydına bağlanıp yanlışı geri alınınca doğru bağ iki tarafta da durur", async () => {
      const [baba, cocuk] = (await uyeler("Baba", "Çocuk")) as [Hesap, Hesap];
      const [yanlisKayit, dogruKayit] = [await cocukEkle(baba, "Yanlış", "baba"), await cocukEkle(baba, "Doğru", "baba")];
      await esles(baba, cocuk, "cocuk", "baba", yanlisKayit.id);
      await esles(baba, cocuk, "cocuk", "baba", dogruKayit.id);
      await post(baba, "/api/kisi/bag-geri-al", { id: yanlisKayit.id });
      assert.deepEqual([await bagli(yanlisKayit.hedefId), await bagli(dogruKayit.hedefId)], [null, cocuk.id]);
      assert.equal((await kayit(baba, dogruKayit.id))!.hesapVar, true);
      assert.deepEqual((await kisiler(cocuk)).map((x) => x.hedefId), [baba.id], "çocuğun listesinden babası da düştü");
    });

    test("yanlış bağlanan hesap, ilk açanı listesinden kaldırarak onun geri alma hakkını yok edemez", async () => {
      const [baba, yabanci] = (await uyeler("Baba", "Yanlış Kişi")) as [Hesap, Hesap];
      const k = await cocukEkle(baba, "Doğacak", "baba");
      await esles(baba, yabanci, "cocuk", "baba", k.id);
      await post(yabanci, "/api/kisi/kaldir", { id: (await kisiler(yabanci))[0]!.id });
      const geri = await baba.post("/api/kisi/bag-geri-al", { id: k.id });
      assert.deepEqual([geri.durum, await bagli(k.hedefId)], [200, null], "bağ 24 saat sonra kesinleşir");
    });
  });

  describe("2. eşleşme 6 haneli sayıyla onaylanır", { concurrency: true }, () => {
    test("her ilişki türünde sayı şart; onaysız kayıt yok; iki yanlıştan sonra doğrusu geçer", async () => {
      const [a, b] = (await uyeler("Sahip", "Okutan")) as [Hesap, Hesap];
      const yer = await cocukEkle(a, "Doğacak", "anne");
      const turler: [Iliski, Iliski, string | null][] = [["es", "es", null], ["diger", "diger", null], ["cocuk", "anne", null], ["anne", "kiz", null], ["cocuk", "anne", yer.id]];
      for (const [iliski, ben, kisiId] of turler) {
        const e = await okut(a, b, iliski, ben, kisiId);
        assert.match(e.dogrulama, /^\d{6}$/);
        assert.ok(!JSON.stringify(await post(a, "/api/esles/durum", { id: e.id })).includes(e.dogrulama)); // sahibin ekranına sızmaz
        for (const dogrulama of [null, yanlis(e.dogrulama)]) await reddet(a, "/api/esles/onayla", { id: e.id, dogrulama }, 400);
        assert.deepEqual(await post(a, "/api/esles/durum", { id: e.id }), { durum: "okutuldu", karsiAd: "Okutan" });
        assert.deepEqual([await kisiSayisi(a, b), await bagli(yer.hedefId)], [1, null], iliski); // yalnızca baştaki yer kaydı
        if (kisiId) await post(a, "/api/esles/onayla", { id: e.id, dogrulama: e.dogrulama });
      }
      assert.deepEqual([await kisiSayisi(a, b), await bagli(yer.hedefId)], [2, b.id]);
    });

    test("üçüncü yanlışta eşleşme ölür, aynı anda denemek ek hak vermez, eski sayı yenisinde geçmez", async () => {
      const [a, b] = (await uyeler("Sahip", "Okutan")) as [Hesap, Hesap];
      const e = await okut(a, b, "es", "es");
      for (let i = 1; i <= 3; i++) await reddet(a, "/api/esles/onayla", { id: e.id, dogrulama: yanlis(e.dogrulama, i) }, 400);
      await reddet(a, "/api/esles/onayla", { id: e.id, dogrulama: e.dogrulama }, 404);
      for (const h of [a, b]) assert.deepEqual(await post(h, "/api/esles/durum", { id: e.id }), { durum: "bitti" });
      await reddet(b, "/api/esles/kabul", { kod: e.jeton, ben: null }, 400);

      const e2 = await okut(a, b, "es", "es");
      const r = await Promise.all(Array.from({ length: 10 }, (_, i) => a.post("/api/esles/onayla", { id: e2.id, dogrulama: yanlis(e2.dogrulama, i + 1) })));
      assert.ok(r.every((x) => x.durum === 400 || x.durum === 404));
      await reddet(a, "/api/esles/onayla", { id: e2.id, dogrulama: e2.dogrulama }, 404);

      const e3 = await okut(a, b, "es", "es");
      if (e3.dogrulama !== e.dogrulama) await reddet(a, "/api/esles/onayla", { id: e3.id, dogrulama: e.dogrulama }, 400);
      assert.equal(await kisiSayisi(a, b), 0);
      await post(a, "/api/esles/onayla", { id: e3.id, dogrulama: e3.dogrulama });
      assert.equal(await kisiSayisi(a, b), 2);
    });

    test("kodu iki kişi kullanırsa yalnızca ilki geçer; geç kalan ne kayıt ne bilgi alır", async () => {
      const [a, b, c] = (await uyeler("Sahip", "Bir", "İki")) as [Hesap, Hesap, Hesap];
      const o = await post(a, "/api/esles/olustur", { iliski: "es", ben: "es", kisiId: null });
      const r = await Promise.all([b.post("/api/esles/kabul", { kod: o.jeton, ben: null }), c.post("/api/esles/kabul", { kod: o.kisaKod, ben: null })]);
      assert.deepEqual(r.map((x) => x.durum).sort(), [200, 400]);
      const [ilk, gec] = r[0]!.durum === 200 ? [b, c] : [c, b];
      const sayi = r.find((x) => x.durum === 200)!.govde.dogrulama;
      await reddet(gec, "/api/esles/bak", { kod: o.jeton }, 400);
      await reddet(gec, "/api/esles/kabul", { kod: o.kisaKod, ben: null }, 400);
      assert.deepEqual(await post(gec, "/api/esles/durum", { id: o.id }), { durum: "bitti" });
      for (const h of [ilk, gec]) await reddet(h, "/api/esles/onayla", { id: o.id, dogrulama: sayi }, 404); // yalnızca sahip onaylar
      assert.equal(await kisiSayisi(a, b, c), 0);
      await post(a, "/api/esles/onayla", { id: o.id, dogrulama: sayi });
      assert.deepEqual([(await kisiler(a)).map((k) => k.hedefId), await kisiSayisi(gec)], [[ilk.id], 0]);
    });
  });

  describe("3. e-postayla kurtarma", { concurrency: true }, () => {
    const kurtar = (h: Hesap) => istek(d, "/api/kurtarma/eposta", { govde: { eposta: h.eposta } });
    const bitir = async (h: Hesap, kod: string) => {
      const r = await istek(d, "/api/kurtarma/eposta-bitir", { govde: { eposta: h.eposta, kod } });
      return { durum: r.status, Cookie: cerez(r, "__Host-oturum") };
    };
    /** İki istek; ilk kodlu posta kayıttandır. */
    const ikiKod = async (h: Hesap) => {
      const kodlar = [];
      for (const n of [2, 3]) {
        assert.equal((await kurtar(h)).status, 200);
        kodlar.push(await postadakiKod(d, h.eposta, n));
      }
      return kodlar as [string, string];
    };
    const gecsin = (h: Hesap, ms: number) => vt("UPDATE kurtarma_istegi SET gecerli_ms = gecerli_ms - ?1, bitis_ms = bitis_ms - ?1 WHERE uye_id = ?2", ms, h.id).run();
    const istekSayisi = (h: Hesap) => vt("SELECT count(*) AS n FROM kurtarma_istegi WHERE uye_id = ?", h.id).first<number>("n");

    test("48 saat dolmadan girmez; istekler birlikte yaşar; başarı hepsini, eski oturumları ve bildirim cihazlarını düşürür", async () => {
      const h = await uyeAc(d, "Kurtaran");
      const [ilk, ikinci] = await ikiKod(h);
      assert.equal(await istekSayisi(h), 2);
      const { kurtarmaBekliyor } = (await al(h, "/api/durum")) as { kurtarmaBekliyor: boolean };
      assert.equal(kurtarmaBekliyor, true);
      await gecsin(h, 48 * SAAT - 60_000);
      for (const kod of [ilk, ikinci]) assert.equal((await bitir(h, kod)).durum, 409);

      // Cihaz kurtarma uyarısından sonra eklenir ki deneme dışarıya istek yollamasın.
      const cift = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
      const p256dh = b64u(new Uint8Array((await crypto.subtle.exportKey("raw", cift.publicKey)) as ArrayBuffer));
      await post(h, "/api/bildirim/push-ekle", { abonelik: { endpoint: "https://fcm.googleapis.com/fcm/send/kural3", keys: { p256dh, auth: b64u(crypto.getRandomValues(new Uint8Array(16))) } } });
      assert.equal((await al(h, "/api/bildirim")).cihazSayisi, 1);

      await gecsin(h, 60_000);
      const { durum, Cookie } = await bitir(h, ilk);
      assert.equal(durum, 200); // ikinci istek ilkini bozmadı
      assert.equal((await h.get("/api/bildirim")).durum, 401);
      assert.equal(await istekSayisi(h), 0);
      assert.equal((await bitir(h, ikinci)).durum, 400);
      let cihazSayisi = 1;
      for (let i = 0; i < 40 && cihazSayisi; i++) {
        cihazSayisi = ((await (await istek(d, "/api/bildirim", { method: "GET", basliklar: { Cookie } })).json()) as { cihazSayisi: number }).cihazSayisi;
        if (cihazSayisi) await new Promise((r) => setTimeout(r, 50));
      }
      assert.equal(cihazSayisi, 0);
    });

    test("iptal taze doğrulama ister ve bütün istekleri düşürür", async () => {
      const h = await uyeAc(d, "İptal Eden");
      const kodlar = await ikiKod(h);
      await vt("UPDATE oturum SET dogrulama_ms = ? WHERE uye_id = ?", Date.now() - 11 * 60_000, h.id).run();
      await reddet(h, "/api/kurtarma/iptal", {}, 403);
      assert.equal(await istekSayisi(h), 2);
      await vt("UPDATE oturum SET dogrulama_ms = ? WHERE uye_id = ?", Date.now(), h.id).run();
      await post(h, "/api/kurtarma/iptal", {});
      await gecsin(h, 49 * SAAT);
      for (const kod of kodlar) assert.equal((await bitir(h, kod)).durum, 400);
      assert.equal((await h.get("/api/bildirim")).durum, 200); // iptal eden içeride kalır
    });
  });

  describe("5. ad kuralları ve haber cümlesi", { concurrency: true }, () => {
    test("Türkçe adlar olduğu gibi kabul, adres gibi görünen ve okunmayan adlar ret", async () => {
      const h = await uye("İlk Ad");
      for (const ad of ["Ayşe Gül", "O'Neil", "O’Neil", "Dr. Ali", "Şükrü İ.", "Çağrı Öğüt-Işık", "Ümit 2"]) {
        await post(h, "/api/ben", { ad: ` ${ad.normalize("NFD")} ` });
        assert.equal(((await al(h, "/api/durum")) as { ben: { ad: string } }).ben.ad, ad);
        assert.equal((await cocukEkle(h, ad, "anne")).ad, ad);
      }
      for (const ad of ["", "  ", "...", "\u200b", "🎂", "a@b.c", "https://kotu.example", "a/b", "a:b", "<b>", "Ali\nVeli", "a\u2028b", "x".repeat(61), null, 5]) {
        await reddet(h, "/api/ben", { ad }, 400);
        await reddet(h, "/api/kisi/ileride", { ad, iliski: "cocuk", ben: "anne", dogumTarihi: null }, 400);
      }
      assert.equal(((await al(h, "/api/durum")) as { ben: { ad: string } }).ben.ad, "Ümit 2");
    });

    test("adında kesme ya da düz tırnak olan yakının cümlesi okunaklı", () => {
      for (const [ad, yazan] of [["O'Neil", "O'Neil"], ["O’Neil", "O’Neil"], ['Ali "Baba" Can', "Ali 'Baba' Can"]] as const) assert.equal(haberYaz("diger", ad, "2026-12-25"), `Yakınınız “${yazan}” bugüne 25 Aralık 2026'da bir not bırakmış.`);
    });

    test("adındaki kıvrık tırnakla yakın, cümlede adının dışına çıkıp eş gibi görünemez", async () => {
      const h = await uye("Yakın");
      const ad = "Ali” ve eşiniz “Ayşe";
      if ((await h.post("/api/ben", { ad })).durum !== 200) return; // ad kuralı reddederse de güvenli
      const cumle = haberYaz("diger", ad, "2026-12-25");
      assert.deepEqual([cumle.split("“").length - 1, cumle.split("”").length - 1], [1, 1], cumle);
    });
  });
});

describe("4. günlük posta sınırları birbirini etkilemez", () => {
  const TAVAN = () => Number(d.webEnv.EPOSTA_GUNLUK_TAVAN);
  /** Aynı anda `kere` istek, sıralı durumlar. Dakikalık hız sınırı açık tutulur: burada yalnızca günlük sayaçlar sınanır. */
  const dene = async (tur: "kayit" | "kurtarma", eposta: string, ip: string, kere = 1) => {
    const env = { ...sahteOrtam(d).env, HIZ_SIKI: { limit: async () => ({ success: true }) } } as typeof d.webEnv;
    const r = await Promise.all(Array.from({ length: kere }, (_, i) => istek(d, `/api/${tur}/eposta`, { env, govde: { eposta: eposta.replace("#", String(i)) }, basliklar: { "CF-Connecting-IP": ip } })));
    return r.map((x) => x.status).sort();
  };
  const kez = (n: number, durum: number) => Array<number>(n).fill(durum);
  const toplam = () => vt("SELECT adet FROM posta_sayaci WHERE adres = ''").first<number>("adet");
  const temizle = () => vt("DELETE FROM posta_sayaci").run();

  test("adres, kaynak, toplam ve kurtarma ayrı sayılır", async () => {
    await temizle();
    // Kurtarma: adresin kayıt hakkını, kaynağın hakkını ve toplamı yemez.
    const [ev, baska] = [yeniIp(), yeniIp()];
    assert.deepEqual(await dene("kurtarma", "a@deneme.example", ev, ADRESE_GUNDE + 1), [...kez(ADRESE_GUNDE, 200), 429]);
    assert.deepEqual(await dene("kurtarma", "k#@deneme.example", ev, KAYNAGA_GUNDE + 1), kez(KAYNAGA_GUNDE + 1, 200));
    assert.equal(await toplam(), null);
    // Adres: dolunca aynı kaynaktan başka adres geçer, toplam yalnızca gidenleri sayar.
    assert.deepEqual(await dene("kayit", "a@deneme.example", ev, ADRESE_GUNDE + 1), [...kez(ADRESE_GUNDE, 200), 429]);
    assert.equal(await toplam(), ADRESE_GUNDE);
    assert.deepEqual(await dene("kayit", "b@deneme.example", ev), [200]);
    // Kaynak: dolunca başkasının adres hakkını ve toplamı yemez.
    const dolu = yeniIp();
    assert.deepEqual(await dene("kayit", "c#@deneme.example", dolu, KAYNAGA_GUNDE), kez(KAYNAGA_GUNDE, 200));
    const once = await toplam();
    assert.deepEqual(await dene("kayit", "kurban@deneme.example", dolu, ADRESE_GUNDE), kez(ADRESE_GUNDE, 429));
    assert.equal(await toplam(), once);
    assert.deepEqual(await dene("kayit", "kurban@deneme.example", baska, ADRESE_GUNDE + 1), [...kez(ADRESE_GUNDE, 200), 429]);
    // Toplam: dolunca kayıt durur, kurtarma sürer.
    await vt("UPDATE posta_sayaci SET adet = ? WHERE adres = ''", TAVAN()).run();
    assert.deepEqual(await dene("kayit", "yeni@deneme.example", yeniIp()), [429]);
    assert.deepEqual(await dene("kurtarma", "yeni@deneme.example", yeniIp()), [200]);
    await temizle();
  });

  test("adres sınırına takılan (postası gitmeyen) denemeler kaynağın hakkını yemez", async () => {
    await temizle();
    const ev = yeniIp();
    await dene("kayit", "israrci@deneme.example", ev, KAYNAGA_GUNDE);
    assert.equal(await toplam(), ADRESE_GUNDE); // bu evden yalnızca 5 posta gitti
    const r = await dene("kayit", "evdeki-baskasi@deneme.example", ev);
    await temizle();
    assert.deepEqual(r, [200]);
  });
});

test("6. ilgisiz hesap, bütün kimlikleri bilse de hiçbir uçtan mektup, zarf, kişi ya da eşleşme bilgisi göremez, hiçbir şeyi bozamaz", async () => {
  const [a, es, okutan, yabanci] = (await Promise.all(["Yazan Gizli", "Eş Gizli", "Okutan Gizli", "Yabancı"].map((ad) => uyeAc(d, ad)))) as [Hesap, Hesap, Hesap, Hesap];
  const { cocuk } = await aileKur(a, es);
  const gonder = async (acilis: string, metin: string) => {
    const zarf = await zarfYap(a, await kisiler(a), acilis, { metin, imza: "GIZLI-IMZA" });
    await post(a, "/api/mektup/gonder", { zarf });
    return zarf;
  };
  await d.saat(GONDERIM);
  const [acilabilir, kilitli] = [await gonder("2026-12-27", "GIZLI-METIN"), await gonder("2044-06-15", "GIZLI-METIN")];
  await d.saat("2026-12-27T10:00:00+03:00");
  await d.cron();
  const bekleyen = await gonder("2044-06-16", "GIZLI-METIN");
  const e = await okut(a, okutan, "diger", "diger");

  const goruntu = async () => JSON.stringify([await al(a, "/api/kisiler"), { ...(await al(a, "/api/mektup/listele")), simdi: 0 }, await al(es, "/api/kisiler"), await post(a, "/api/esles/durum", { id: e.id })]);
  const once = await goruntu();
  for (const z of [acilabilir, kilitli, bekleyen]) assert.ok(once.includes(z.mektupId)); // yazan görüyor: aşağıdaki boşluk anlamlı

  const passkey = ((await al(a, "/api/durum")) as { gecisler: { id: string }[] }).gecisler[0]!.id;
  const kimlikler = [ cocuk.hedefId, e.id, a.id, passkey, acilabilir.mektupId, kilitli.mektupId, bekleyen.mektupId, ...(await kisiler(a)).map((k) => k.id)];
  const sirlar = [...kimlikler, es.id, okutan.id, a.eposta, es.eposta, "Gizli", "GIZLI", e.dogrulama, cocuk.ad, bekleyen.sifre];
  const denetle = async (yol: string, r: Response) => {
    const metin = await r.text();
    assert.ok(![401, 403, 429].includes(r.status) && r.status < 500, `${yol}: ${r.status}`); // uca gerçekten girişli ulaştı
    for (const s of sirlar) assert.ok(!metin.includes(s), `${yol}: ${metin.slice(0, 300)}`);
  };

  for (const yol of Object.keys(GET)) await denetle(yol, await istek(d, yol, { method: "GET", basliklar: { Cookie: await yabanci.oturumCerezi() } }));
  // Sahibin oturumunu ya da adresini bilerek değiştiren uçlar başkasının verisini almaz; çıkış bu testin oturumunu kapatırdı.
  const uclar = Object.keys(POST).filter((yol) => yol !== "/api/cikis" && !/^\/api\/(kayit|giris|kurtarma|eposta)\//.test(yol));
  // Her kimliği ayrı bir yabancı dener: hesap başına hız sınırına takılmasın.
  await Promise.all(
    kimlikler.map(async (id) => {
      const y = await uye("Yabancı");
      const basliklar = { Cookie: await y.oturumCerezi() };
      for (const yol of uclar) {
        const govde = { id, mektupId: id, hedefId: id, kisiId: id, kod: id, iliski: "cocuk", ben: yol === "/api/esles/kabul" ? null : "baba", ad: "Yabancı", dogumTarihi: null, dogrulama: e.dogrulama, uyeId: a.id, yazanId: a.id, sahip: a.id, endpoint: "x", zarf: bekleyen };
        await denetle(`${yol} ${id}`, await istek(d, yol, { basliklar, govde }));
      }
    }),
  );
  // Kendi adına, başkasının mektup kimliğiyle geçerli zarf.
  for (const z of [bekleyen, kilitli]) {
    const zarf = await zarfYap(yabanci, [], "2044-06-16", { metin: "üstüne", imza: "" }, { mektupId: z.mektupId });
    for (const yol of ["/api/mektup/gonder", "/api/mektup/bekleyen/degistir"] as const) await reddet(yabanci, yol, { zarf }, 400);
  }
  assert.equal(await goruntu(), once);
  assert.deepEqual((await post(es, "/api/mektup/ac", { mektupId: acilabilir.mektupId })).icerik.metin, "GIZLI-METIN"); // okuru açabiliyor
  await d.saat(null);
});
