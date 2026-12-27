// Kişilerim, QR ile eşleşme ve mektup uçlarında web'in payı. Kasa ve bildirim sahte, veritabanı ve hesaplar gerçek.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { b64u, b64uCoz, type Okur, yerMi } from "../../shared/bicim.ts";
import { type Iliski, type Kisi, okurlariKur } from "../../shared/iliski.ts";
import { zarfla } from "../../shared/kripto.ts";
import { type Duzenek, kur } from "../../tools/duzenek.ts";
import { cerez, istek, tarayiciKapat, uyeAc } from "./deneme.ts";
import { sahteOrtam } from "./sahte.ts";

let d: Duzenek;
let s: ReturnType<typeof sahteOrtam>;
before(async () => {
  d = await kur();
  s = sahteOrtam(d);
});
after(async () => {
  await tarayiciKapat();
  await d?.kapat();
});

const vt = (sql: string, ...p: unknown[]) => d.webEnv.KIMLIK.prepare(sql).bind(...p);

/** Uçları doğrudan çağıran hesap: post() beklenen durumu denetler, gövdeyi döner. */
async function uye(ad: string) {
  const h = await uyeAc(d, ad);
  const basliklar = { Cookie: await h.oturumCerezi() };
  const post = async (yol: string, govde: unknown, durum = 200): Promise<any> => {
    const r = await istek(d, `/api/${yol}`, { govde, env: s.env, basliklar });
    const g = await r.json();
    assert.equal(r.status, durum, `${ad} ${yol}: ${JSON.stringify(g)}`);
    return g;
  };
  const kisiler = async (): Promise<{ kisiler: Kisi[]; estenEklenebilir: any[]; fotolar: Record<string, string> }> => (await istek(d, "/api/kisiler", { method: "GET", env: s.env, basliklar })).json() as any;
  return { id: h.id, ad, eposta: h.eposta, kodlar: h.kodlar, basliklar, post, kisiler, roller: async () => (await kisiler()).kisiler.map((k) => [k.ad, k.iliski, k.ben, k.hesapVar]) };
}
type Uye = Awaited<ReturnType<typeof uye>>;

const olustur = (a: Uye, iliski: Iliski, ben: Iliski, kisiId: string | null = null) => a.post("esles/olustur", { iliski, ben, kisiId });
async function esles(a: Uye, b: Uye, iliski: Iliski, ben: Iliski, kisiId: string | null = null, bBen: "kiz" | "ogul" | null = null) {
  const { jeton, id } = await olustur(a, iliski, ben, kisiId);
  const { dogrulama } = await b.post("esles/kabul", { kod: jeton, ben: bBen });
  await a.post("esles/onayla", { id, dogrulama });
  return id as string;
}
const ileride = async (a: Uye, ad = "İleride doğacak çocuğum", ben: Iliski = "anne"): Promise<Kisi> => (await a.post("kisi/ileride", { ad, iliski: "cocuk", ben, dogumTarihi: null })).kisi;
const kisiSayisi = (...uyeler: Uye[]) => vt(`SELECT count(*) AS n FROM kisi WHERE sahip IN (${uyeler.map(() => "?").join()})`, ...uyeler.map((u) => u.id)).first<number>("n");

test("eşleşme: tam akış, roller iki taraftan da doğru, sahip onaylamadan kayıt yok", async () => {
  const [a, b, c] = await Promise.all([uye("Deniz"), uye("Toprak"), uye("Yabancı")]);
  const { id, jeton, kisaKod, bitisMs } = await olustur(a, "cocuk", "anne");
  assert.match(jeton, /^[\w-]{43}$/);
  assert.match(kisaKod, /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
  assert.ok(Math.abs(bitisMs - Date.now() - 300_000) < 10_000);
  const bak = { sahipAd: "Deniz", iliski: "anne", ben: "cocuk", ilerideKaydi: false };
  assert.deepEqual(await b.post("esles/bak", { kod: jeton }), bak);
  assert.deepEqual(await b.post("esles/bak", { kod: kisaKod.toLowerCase().replace("-", " ") }), bak); // bakmak tüketmez
  assert.deepEqual(await a.post("esles/durum", { id }), { durum: "bekliyor" });
  await a.post("esles/onayla", { id, dogrulama: null }, 404); // henüz okutulmadı
  await a.post("esles/kabul", { kod: jeton, ben: null }, 400); // kendisiyle eşleşme yok
  await a.post("esles/bak", { kod: jeton }, 400);
  const kabul = await b.post("esles/kabul", { kod: kisaKod, ben: null });
  assert.equal(kabul.id, id);
  assert.match(kabul.dogrulama, /^\d{6}$/);
  const dogrulama: string = kabul.dogrulama;
  assert.deepEqual(await a.post("esles/durum", { id }), { durum: "okutuldu", karsiAd: "Toprak" });
  assert.deepEqual(await b.post("esles/durum", { id }), { durum: "okutuldu", karsiAd: "Deniz" });

  assert.equal(await kisiSayisi(a, b), 0);
  await b.post("esles/onayla", { id, dogrulama }, 404); // okutan kendi başına onaylayamaz
  await c.post("esles/onayla", { id, dogrulama }, 404);
  await a.post("esles/onayla", { id, dogrulama: null }, 400); // sayı her eşleşmede şart
  await c.post("esles/iptal", { id }, 404);
  assert.deepEqual(await c.post("esles/durum", { id }), { durum: "bitti" });
  assert.equal(await kisiSayisi(a, b, c), 0);

  await Promise.all([a.post("esles/onayla", { id, dogrulama }), a.post("esles/onayla", { id, dogrulama }).catch(() => {})]); // çift dokunuş
  assert.deepEqual(await a.roller(), [["Toprak", "cocuk", "anne", true]]);
  assert.deepEqual(await b.roller(), [["Deniz", "anne", "cocuk", true]]);
  assert.equal((await a.kisiler()).kisiler[0]!.hedefId, b.id);
  assert.deepEqual(await b.post("esles/durum", { id }), { durum: "tamam", karsiAd: "Deniz" });
  await b.post("esles/iptal", { id }, 404);
  const metin = JSON.stringify(await a.kisiler());
  assert.ok(!metin.includes(b.eposta) && !metin.includes("@"));
});

test("eşleşme kodu: kullanılmış, süresi geçmiş, uydurma, iptal edilmiş; eşzamanlı iki kabulden biri kazanır", async () => {
  const [a, b, c] = await Promise.all([uye("Bir"), uye("İki"), uye("Üç")]);
  let e = await olustur(a, "es", "es");
  const sonuclar = await Promise.all([b, c].map((u) => u.post("esles/kabul", { kod: e.jeton, ben: null }).then(() => u, () => null)));
  assert.equal(sonuclar.filter(Boolean).length, 1);
  for (const u of [b, c]) await u.post("esles/kabul", { kod: e.jeton, ben: null }, 400); // kullanılmış
  for (const u of [b, c]) await u.post("esles/kabul", { kod: e.kisaKod, ben: null }, 400);
  await sonuclar.find(Boolean)!.post("esles/iptal", { id: e.id }); // okutan da vazgeçebilir
  await a.post("esles/onayla", { id: e.id, dogrulama: null }, 404);

  e = await olustur(a, "es", "es");
  await vt("UPDATE esles SET bitis_ms = ? WHERE id = ?", Date.now() - 1, e.id).run();
  await b.post("esles/bak", { kod: e.jeton }, 400);
  await b.post("esles/kabul", { kod: e.jeton, ben: null }, 400);
  assert.deepEqual(await a.post("esles/durum", { id: e.id }), { durum: "bitti" });

  e = await olustur(a, "es", "es"); // kabul edilip onaylanmadan süresi dolan
  await b.post("esles/kabul", { kod: e.jeton, ben: null });
  await vt("UPDATE esles SET bitis_ms = ? WHERE id = ?", Date.now() - 1, e.id).run();
  await a.post("esles/onayla", { id: e.id, dogrulama: null }, 404);

  const eski = await olustur(a, "es", "es");
  await olustur(a, "es", "es");
  await b.post("esles/bak", { kod: eski.jeton }, 400); // yeni QR eskisini öldürür
  for (const kod of ["", "AAAA-AAAA", "x".repeat(43), null, eski.id]) await b.post("esles/kabul", { kod, ben: null }, 400);
  for (const [iliski, ben] of [["es", "anne"], ["cocuk", "cocuk"], ["kendim", "kendim"], ["anne", "baba"], [null, null]]) await a.post("esles/olustur", { iliski, ben, kisiId: null }, 400);
  assert.equal(await kisiSayisi(a, b, c), 0);
});

test("tek etkin eş: ikinci eş iki yönden de reddedilir; kaldırınca iki tarafta da kalkar ve yeniden olur", async () => {
  const [a, b, c] = await Promise.all([uye("Bir"), uye("İki"), uye("Üç")]);
  await esles(a, b, "es", "es");
  for (const [sahip, karsi] of [[a, c], [c, a]] as const) {
    const { id, jeton } = await olustur(sahip, "es", "es");
    const { dogrulama } = await karsi.post("esles/kabul", { kod: jeton, ben: null });
    await sahip.post("esles/onayla", { id, dogrulama }, 400);
  }
  await a.post("kisi/ileride", { ad: "x", iliski: "es", ben: "es", dogumTarihi: null }, 400);
  assert.equal(await kisiSayisi(c), 0);
  // Aynı kişiyle başka ilişki: önce kaldırılmalı. Aynı ilişkiyle yinelemek yeni satır açmaz.
  const baska = await olustur(a, "diger", "diger");
  const { dogrulama } = await b.post("esles/kabul", { kod: baska.jeton, ben: null });
  await a.post("esles/onayla", { id: baska.id, dogrulama }, 400);
  await esles(b, a, "es", "es");
  assert.equal(await kisiSayisi(a, b), 2);

  const [kayit] = (await a.kisiler()).kisiler;
  await b.post("kisi/kaldir", { id: kayit!.id }, 404); // başkasının satırı
  await b.post("kisi/duzenle", { id: kayit!.id, ad: "x", dogumTarihi: null }, 404);
  await a.post("kisi/kaldir", { id: kayit!.id });
  assert.deepEqual([await a.roller(), await b.roller()], [[], []]);
  await a.post("kisi/kaldir", { id: kayit!.id }, 404);
  await esles(a, c, "es", "es");
  assert.deepEqual(await a.roller(), [["Üç", "es", "es", true]]);
});

test("ileride katılacak kişi: ekleme, düzenleme, 50 sınırı", async () => {
  const a = await uye("Ebeveyn");
  const k = await ileride(a);
  assert.deepEqual({ ...k, id: 0, hedefId: 0 }, { id: 0, hedefId: 0, ad: "İleride doğacak çocuğum", iliski: "cocuk", ben: "anne", dogumTarihi: null, hesapVar: false, yazilabilir: true, bagGeriAlinabilir: false });
  assert.ok(yerMi(k.hedefId) && !yerMi(a.id));
  await ileride(a); // birden çok doğacak çocuk
  await a.post("kisi/duzenle", { id: k.id, ad: "Ada", dogumTarihi: "2027-02-28" });
  assert.deepEqual([(await a.kisiler()).kisiler[0]!.ad, (await a.kisiler()).kisiler[0]!.dogumTarihi], ["Ada", "2027-02-28"]);
  await a.post("kisi/duzenle", { id: k.id, ad: "Ada", dogumTarihi: "2027-02-30" }, 400);
  await a.post("kisi/ileride", { ad: "Ada", iliski: "cocuk", ben: "es", dogumTarihi: null }, 400);
  await a.post("kisi/ileride", { ad: "", iliski: "cocuk", ben: "anne", dogumTarihi: null }, 400);
  await vt("INSERT INTO kisi (id, sahip, hedef_id, ad, iliski, ben) SELECT 'd' || value, ?, 'h' || value, 'x', 'diger', 'diger' FROM json_each(?)", a.id, JSON.stringify([...Array(47).keys()])).run();
  await ileride(a);
  assert.deepEqual(await a.post("kisi/ileride", { ad: "x", iliski: "cocuk", ben: "anne", dogumTarihi: null }, 409), { hata: "sinir" });
});

test("eşten ekleme: yalnızca etkin eş, yalnızca bağlanmamış çocuk; yabancı görmez, eklemez, bağlayamaz", async () => {
  const [a, b, c] = await Promise.all([uye("Yazan"), uye("Eşi"), uye("Yabancı")]);
  const k = await ileride(a, "Doğacak çocuğumuz", "baba");
  await a.post("kisi/ileride", { ad: "Arkadaş", iliski: "diger", ben: "diger", dogumTarihi: null });
  const ekle = (u: Uye, durum: number) => u.post("kisi/esten-ekle", { hedefId: k.hedefId, ben: "anne" }, durum);
  await ekle(b, 400); // henüz eş değil
  await esles(a, b, "es", "es");
  await esles(a, c, "diger", "diger");
  assert.deepEqual((await b.kisiler()).estenEklenebilir, [{ hedefId: k.hedefId, ad: "Doğacak çocuğumuz", iliski: "cocuk" }]);
  assert.deepEqual((await c.kisiler()).estenEklenebilir, []);
  await ekle(c, 400);
  await c.post("esles/olustur", { iliski: "cocuk", ben: "baba", kisiId: k.id }, 400); // başkasının kaydına bağlama başlatamaz
  await c.post("kisi/bag-geri-al", { id: k.id }, 404);
  await b.post("kisi/esten-ekle", { hedefId: k.hedefId, ben: "es" }, 400);
  await b.post("kisi/esten-ekle", { hedefId: randomUUID(), ben: "anne" }, 400);
  const { kisi } = await ekle(b, 200);
  assert.deepEqual([kisi.hedefId, kisi.iliski, kisi.ben, kisi.hesapVar], [k.hedefId, "cocuk", "anne", false]);
  assert.notEqual(kisi.id, k.id);
  await ekle(b, 400); // ikinci kez
  assert.deepEqual((await b.kisiler()).estenEklenebilir, []);
  assert.deepEqual((await a.kisiler()).estenEklenebilir, []); // eşin kaydı zaten bende
  // Eşlik bitince yeni çocuk görünmez.
  await ileride(a);
  assert.equal((await b.kisiler()).estenEklenebilir.length, 1);
  await b.post("kisi/kaldir", { id: (await b.kisiler()).kisiler.find((x) => x.iliski === "es")!.id });
  assert.deepEqual((await b.kisiler()).estenEklenebilir, []);
});

test("ileride kaydına bağlama: 6 hane şart, 3 yanlışta ölür; eş de bağlar; 24 saat geri alınır", async () => {
  const [a, b, cocuk] = await Promise.all([uye("Yazan"), uye("Eşi"), uye("Çocuk")]);
  await esles(a, b, "es", "es");
  const k = await ileride(a, "Doğacak", "baba");
  const { kisi: esinKaydi } = await b.post("kisi/esten-ekle", { hedefId: k.hedefId, ben: "anne" });

  await a.post("esles/olustur", { iliski: "kiz", ben: "baba", kisiId: k.id }, 400); // roller kayıttakiyle aynı olmalı
  let e = await olustur(a, "cocuk", "baba", k.id);
  assert.equal((await cocuk.post("esles/bak", { kod: e.jeton })).ilerideKaydi, true);
  let { dogrulama } = await cocuk.post("esles/kabul", { kod: e.jeton, ben: null });
  assert.match(dogrulama, /^\d{6}$/);
  assert.equal(JSON.stringify(await a.post("esles/durum", { id: e.id })).includes(dogrulama), false); // sahibe sızmaz
  const yanlis = dogrulama === "111111" ? "222222" : "111111";
  for (const x of [null, yanlis, ""]) await a.post("esles/onayla", { id: e.id, dogrulama: x }, 400);
  await a.post("esles/onayla", { id: e.id, dogrulama }, 404);
  assert.deepEqual(await cocuk.post("esles/durum", { id: e.id }), { durum: "bitti" });
  assert.equal(s.baglar.size, 0);
  assert.equal(await kisiSayisi(cocuk), 0);

  // Kaydın sahibi olan eş, çocuğun yerine geçemez.
  e = await olustur(a, "cocuk", "baba", k.id);
  ({ dogrulama } = await b.post("esles/kabul", { kod: e.jeton, ben: null }));
  await a.post("esles/onayla", { id: e.id, dogrulama }, 400);

  // Kasa düşerse web'de iz kalmaz, sahip aynı isteği yineler ve olur. Bağlayan bu kez eş.
  s.postalar.length = 0;
  e = await olustur(b, "cocuk", "anne", esinKaydi.id);
  ({ dogrulama } = await cocuk.post("esles/kabul", { kod: e.jeton, ben: "ogul" }));
  const { yerBagla } = s.kasa;
  s.kasa.yerBagla = async () => Promise.reject(new Error("kasa yok"));
  await b.post("esles/onayla", { id: e.id, dogrulama }, 500);
  assert.equal(await kisiSayisi(cocuk), 0);
  await cocuk.post("esles/iptal", { id: e.id }, 404); // kasaya gidilmiş olabilir, artık iptal edilemez
  s.kasa.yerBagla = yerBagla;
  await b.post("esles/onayla", { id: e.id, dogrulama: `${dogrulama.slice(0, 3)} ${dogrulama.slice(3)}` });
  assert.equal(s.baglar.get(k.hedefId), cocuk.id);
  assert.deepEqual(await cocuk.roller(), [["Eşi", "anne", "ogul", true]]);
  for (const u of [a, b]) {
    const kayit = (await u.kisiler()).kisiler.find((x) => x.hedefId === k.hedefId)!;
    assert.deepEqual([kayit.hesapVar, kayit.bagGeriAlinabilir, kayit.iliski], [true, true, "ogul"]); // çocuğun seçimi iki ebeveynde de
  }
  assert.deepEqual(s.postalar.filter((p) => p.tur === "bag-kuruldu").map((p) => p.kime).sort(), [a, b, cocuk].map((u) => u.eposta).sort());
  await a.post("esles/olustur", { iliski: "ogul", ben: "baba", kisiId: k.id }, 400); // zaten bağlı

  // Diğer ebeveyn çocukla sonradan eşleşir: kendi satırı durur, yalnızca çocuğun tarafı tamamlanır.
  await esles(a, cocuk, "cocuk", "baba");
  assert.deepEqual((await a.roller()).filter((x) => x[3] && x[1] !== "es"), [["Doğacak", "ogul", "baba", true]]);
  assert.equal((await cocuk.roller()).length, 2);

  await vt("UPDATE kisi SET bagli_ms = ? WHERE hedef_id = ?", Date.now() - 24 * 3_600_000 - 1, k.hedefId).run();
  assert.equal((await a.kisiler()).kisiler.find((x) => x.id === k.id)!.bagGeriAlinabilir, false);
  // Geri alma: süreyi kasa söyler. Bağla açılan satır kalkar, ayrıca kurulan (a) kalır.
  const { yerBagGeriAl } = s.kasa;
  s.kasa.yerBagGeriAl = async () => ({ tamam: false });
  await a.post("kisi/bag-geri-al", { id: k.id }, 400);
  assert.equal((await a.kisiler()).kisiler.find((x) => x.id === k.id)!.hesapVar, true); // süre dolmuş: bağ kesin
  assert.equal(await vt("SELECT count(*) AS n FROM kisi WHERE hedef_id = ? AND hesap_id = ?", k.hedefId, cocuk.id).first("n"), 2);
  s.kasa.yerBagGeriAl = yerBagGeriAl;
  await a.post("kisi/bag-geri-al", { id: k.id });
  assert.equal(s.baglar.size, 0);
  for (const u of [a, b]) {
    const kayit = (await u.kisiler()).kisiler.find((x) => x.hedefId === k.hedefId)!;
    assert.deepEqual([kayit.hesapVar, kayit.iliski], [false, "cocuk"]);
  }
  assert.deepEqual(await cocuk.roller(), [["Yazan", "baba", "cocuk", true]]);
});

test("ayrılık: eski eş elinde kalan çocuk kaydını bağlayamaz, bağı geri alamaz, yeni eşine geçiremez", async () => {
  const [a, eski, yeni, sahte, cocuk] = await Promise.all([uye("Yazan"), uye("Eski"), uye("Yeni"), uye("Sahte"), uye("Çocuk")]);
  await esles(a, eski, "es", "es");
  const k = await ileride(a, "Doğacak", "baba");
  const { kisi: kalan } = await eski.post("kisi/esten-ekle", { hedefId: k.hedefId, ben: "anne" });

  // QR ayrılıktan önce hazırlanıp okutuldu, onay ayrılıktan sonra: hiçbir şey bağlanmaz.
  const e = await olustur(eski, "cocuk", "anne", kalan.id);
  const { dogrulama } = await sahte.post("esles/kabul", { kod: e.jeton, ben: null });
  await a.post("kisi/kaldir", { id: (await a.kisiler()).kisiler.find((x) => x.iliski === "es")!.id });
  await eski.post("esles/onayla", { id: e.id, dogrulama }, 404);
  assert.equal(s.baglar.has(k.hedefId), false);
  assert.equal(await kisiSayisi(sahte), 0);
  await eski.post("esles/olustur", { iliski: "cocuk", ben: "anne", kisiId: kalan.id }, 400);

  await esles(eski, yeni, "es", "es");
  assert.deepEqual((await yeni.kisiler()).estenEklenebilir, []);
  await yeni.post("kisi/esten-ekle", { hedefId: k.hedefId, ben: "anne" }, 400);

  // İlk açan bağlar; eski eşin satırı yalnızca yazmaya yarar.
  await esles(a, cocuk, "cocuk", "baba", k.id);
  const onunki = (await eski.kisiler()).kisiler.find((x) => x.id === kalan.id)!;
  assert.deepEqual([onunki.hesapVar, onunki.bagGeriAlinabilir], [true, false]);
  await eski.post("kisi/bag-geri-al", { id: kalan.id }, 404);
  assert.equal(s.baglar.get(k.hedefId), cocuk.id);
  await a.post("kisi/bag-geri-al", { id: k.id });
});

test("bağ her girişte kasaya yinelenir; geri alınan bağ hiçbir yarıda kalmada dirilmez", async () => {
  const [a, b, cocuk] = await Promise.all([uye("Yazan"), uye("Eşi"), uye("Çocuk")]);
  await esles(a, b, "es", "es");
  const k = await ileride(a, "Doğacak", "baba");
  await b.post("kisi/esten-ekle", { hedefId: k.hedefId, ben: "anne" });
  await esles(a, cocuk, "cocuk", "baba", k.id);
  const giris = async (u: Uye) => {
    const r = await istek(d, "/api/kurtarma/kod", { govde: { kod: u.kodlar.pop() }, env: s.env });
    assert.equal(r.status, 200);
    u.basliklar.Cookie = cerez(r, "__Host-oturum");
  };
  const kayit = async () => (await a.kisiler()).kisiler.find((x) => x.id === k.id)!;
  const geriAl = (durum: number) => a.post("kisi/bag-geri-al", { id: k.id }, durum);
  const { yerBagla, yerBagGeriAl } = s.kasa;
  const kasaKopuk = async () => Promise.reject(new Error("kasa yok"));

  s.baglar.clear(); // kasanın veritabanı kayboldu
  const cagri: unknown[][] = [];
  s.kasa.yerBagla = async (...x) => (cagri.push(x), yerBagla(...x));
  await giris(a);
  assert.deepEqual([s.baglar.size, cagri], [0, []]); // yalnızca kendi bağları; gerçek hesap kimlikleri gitmez
  await giris(cocuk);
  assert.deepEqual([s.baglar.get(k.hedefId), cagri], [cocuk.id, [[k.hedefId, cocuk.id]]]); // iki ebeveynde de satır var, tek çağrı
  s.kasa.yerBagla = yerBagla;

  // Kasaya ulaşılamadı: bağlı görünür, yeniden denenebilir; bu arada giriş bağı yinelemez, kayıt başkasına bağlanamaz.
  s.kasa.yerBagGeriAl = kasaKopuk;
  await geriAl(500);
  assert.deepEqual([(await kayit()).hesapVar, (await kayit()).bagGeriAlinabilir], [true, true]);
  await a.post("esles/olustur", { iliski: "cocuk", ben: "baba", kisiId: k.id }, 400);
  // Kasa sildi ama yanıtı kayboldu.
  s.kasa.yerBagGeriAl = async (yer) => (await yerBagGeriAl(yer), kasaKopuk());
  await geriAl(500);
  await giris(cocuk);
  assert.equal(s.baglar.size, 0);
  s.kasa.yerBagGeriAl = yerBagGeriAl;
  await geriAl(200);
  assert.deepEqual([(await kayit()).hesapVar, s.baglar.size, await cocuk.roller()], [false, 0, []]);
  await giris(cocuk);
  assert.equal(s.baglar.size, 0);

  // Kasa hata verirken (her şeye "hayır") bağ kopmuş sayılmaz.
  await esles(a, cocuk, "cocuk", "baba", k.id);
  s.kasa.yerBagGeriAl = s.kasa.yerBagla = async () => ({ tamam: false });
  await geriAl(503);
  s.kasa.yerBagGeriAl = yerBagGeriAl;
  // Giriş, bağı tam geri alınırken yinelerse kendi yazdığını siler.
  s.kasa.yerBagla = async (yer, u) => {
    s.kasa.yerBagla = yerBagla;
    await geriAl(200);
    return yerBagla(yer, u);
  };
  await vt("UPDATE kisi SET hesap_id = geri_alinan, geri_alinan = NULL WHERE hedef_id = ?", k.hedefId).run();
  await giris(cocuk);
  assert.deepEqual([s.baglar.size, (await kayit()).hesapVar], [0, false]);
});

test("karşı taraf kaldırınca yer kaydı yalnızca geri alma için durur: yazılamaz, 24 saatte düşer, geri alınınca yeniden yazılır", async () => {
  const [a, b] = await Promise.all([uye("Yazan"), uye("Bağlanan")]);
  const k = await ileride(a, "Doğacak", "baba");
  const { x, y } = d.kasaAnahtari;
  const kasaAcik = b64u(new Uint8Array([4, ...b64uCoz(x!), ...b64uCoz(y!)]));
  const yaz = async (durum: number) => {
    const okurlar: Okur[] = [{ kimlik: a.id, yazan: "kendim", bildir: true }, { kimlik: k.hedefId, yazan: "baba", bildir: true }];
    okurlar.sort((p, q) => (p.kimlik < q.kimlik ? -1 : 1));
    const zarf = await zarfla({ mektupId: randomUUID(), yazanId: a.id, yazanAd: "Yazan", acilis: "2044-06-15", yazilis: "2026-12-25", okurlar }, { metin: "x", imza: "" }, kasaAcik);
    for (const yol of ["mektup/gonder", "mektup/bekleyen/degistir"]) await a.post(yol, { zarf }, durum);
  };
  const kayit = async () => (await a.kisiler()).kisiler.find((q) => q.id === k.id);
  const kaldirsin = async () => b.post("kisi/kaldir", { id: (await b.kisiler()).kisiler[0]!.id });

  await esles(a, b, "cocuk", "baba", k.id);
  await yaz(200);
  await kaldirsin();
  await yaz(400);
  assert.deepEqual([(await kayit())?.hesapVar, (await kayit())?.bagGeriAlinabilir, (await kayit())?.yazilabilir], [true, true, false]);
  await a.post("kisi/bag-geri-al", { id: k.id });
  assert.deepEqual([(await kayit())!.hesapVar, (await kayit())!.yazilabilir], [false, true]);
  await yaz(200);

  // Kaldırıp yeniden eşleşirse duran kayıt yine yazılabilir.
  await esles(a, b, "cocuk", "baba", k.id);
  await kaldirsin();
  await esles(a, b, "cocuk", "baba");
  await yaz(200);
  assert.equal((await b.roller()).length, 1);

  await kaldirsin();
  await vt("UPDATE kisi SET bagli_ms = ? WHERE hedef_id = ?", Date.now() - 24 * 3_600_000 - 1, k.hedefId).run();
  await yaz(400);
  assert.equal(await kayit(), undefined);
  await a.post("kisi/bag-geri-al", { id: k.id }, 404);
});

test("kaldırma: yazılmış mektubu olan boş yer ve bağı geri alınabilen kayıt kaldırılamaz", async () => {
  const [a, b] = await Promise.all([uye("Yazan"), uye("Çocuk")]);
  const [bos, dolu, bagli] = [await ileride(a), await ileride(a), await ileride(a)];
  const { listele } = s.kasa;
  const okurlar: Okur[] = [{ kimlik: a.id, yazan: "kendim", bildir: true }, { kimlik: dolu.hedefId, yazan: "anne", bildir: true }];
  const bekleyen = { mektupId: randomUUID(), acilis: "2044-06-15", okurlar, muhurMs: 1 };
  const muhurlu = { mektupId: bekleyen.mektupId, durum: "kilitli" as const, acilis: "2044-06-15", yazilis: "2026-12-25", yazan: "kendim" as const, yazanAd: "Yazan", okurlar };
  const kaldir = (id: string, durum: number) => a.post("kisi/kaldir", { id }, durum);
  for (const liste of [{ bekleyenler: [bekleyen], mektuplar: [] }, { bekleyenler: [], mektuplar: [{ ...muhurlu, okurlar: null }, muhurlu] }]) {
    s.kasa.listele = async () => ({ bugun: "2026-12-25", simdi: 1, ...liste });
    await kaldir(dolu.id, 400);
  }
  await kaldir(bos.id, 200);
  s.kasa.listele = listele;
  await kaldir(dolu.id, 200);

  await esles(a, b, "cocuk", "anne", bagli.id);
  await kaldir(bagli.id, 400);
  await vt("UPDATE kisi SET bagli_ms = ? WHERE id = ?", Date.now() - 24 * 3_600_000 - 1, bagli.id).run();
  await kaldir(bagli.id, 200); // bağ kesinleşti: mektuplar çocuğa zaten ulaşır
  assert.deepEqual([await a.roller(), await b.roller()], [[], []]);
});

test("yeri ilk açan kaldırırsa bağlama hakkı eşine geçer; ayrılsalar da çocuğu bağlayabilir", async () => {
  const [a, b, c] = await Promise.all([uye("İlk açan"), uye("Eş"), uye("Çocuk")]);
  await esles(a, b, "es", "es");
  const yer = await ileride(a, "Doğacak", "baba");
  const { kisi } = await b.post("kisi/esten-ekle", { hedefId: yer.hedefId, ben: "anne" });
  await a.post("kisi/kaldir", { id: yer.id });
  const { kisiler, estenEklenebilir } = await a.kisiler();
  assert.deepEqual([kisiler.length, estenEklenebilir.map((x) => x.hedefId)], [1, [yer.hedefId]]); // artık eşin kaydı, geri eklenebilir
  await a.post("kisi/kaldir", { id: kisiler[0]!.id });
  await esles(b, c, "cocuk", "anne", kisi.id);
  assert.deepEqual(await b.roller(), [["Doğacak", "cocuk", "anne", true]]);
});

test("çocuğun kız/oğul seçimi: yalnızca rolü çocuksa geçerli, iki tarafa da yansır", async () => {
  const [a, b, c] = await Promise.all([uye("Ebeveyn"), uye("Evlat"), uye("Arkadaş")]);
  const x = await olustur(a, "diger", "diger");
  await c.post("esles/kabul", { kod: x.jeton, ben: "kiz" }, 400);
  assert.deepEqual(await a.post("esles/durum", { id: x.id }), { durum: "bekliyor" }); // geçersiz seçim QR'ı yakmaz
  const y = await olustur(a, "cocuk", "anne");
  for (const ben of ["cocuk", "anne", 1]) await b.post("esles/kabul", { kod: y.jeton, ben }, 400);
  const { dogrulama } = await b.post("esles/kabul", { kod: y.jeton, ben: "kiz" });
  await a.post("esles/onayla", { id: y.id, dogrulama });
  assert.deepEqual([await a.roller(), await b.roller()], [[["Evlat", "kiz", "anne", true]], [["Ebeveyn", "anne", "kiz", true]]]);
});

test("mektup: okur listesi, ad ve yazan denetimi; kasanın sonuçları doğru koda çevrilir", async () => {
  const [a, es, c] = await Promise.all([uye("Yazan"), uye("Eşi"), uye("Eski")]);
  await esles(a, es, "es", "es");
  await esles(a, c, "diger", "diger");
  const cocuk = await ileride(a, "Doğacak", "baba");
  const { x, y } = d.kasaAnahtari;
  const kasaAcik = b64u(new Uint8Array([4, ...b64uCoz(x!), ...b64uCoz(y!)]));
  const { kisiler } = await a.kisiler();
  const bul = (hedefId: string) => kisiler.find((k) => k.hedefId === hedefId)!;
  const temel = { mektupId: randomUUID(), yazanId: a.id, yazanAd: "Yazan", acilis: "2044-06-15", yazilis: "2026-12-25", okurlar: okurlariKur(a.id, true, [bul(cocuk.hedefId)], kisiler) };
  const zarf = (fark: Partial<typeof temel> = {}) => zarfla({ ...temel, ...fark }, { metin: "gizli", imza: "" }, kasaAcik);
  const sirala = (o: Okur[]) => o.sort((p, q) => (p.kimlik < q.kimlik ? -1 : 1));
  const ben: Okur = { kimlik: a.id, yazan: "kendim", bildir: true };
  const uclar = ["mektup/gonder", "mektup/bekleyen/degistir"];

  assert.ok(temel.okurlar.some((o) => o.kimlik === es.id && !o.bildir));
  s.cagrilar.length = 0;
  assert.deepEqual(await a.post(uclar[0]!, { zarf: { ...(await zarf()), fazladan: 1 }, uyeId: es.id }), { muhurMs: 5 });
  assert.deepEqual(await a.post(uclar[1]!, { zarf: await zarf() }), { muhurMs: 6 });
  assert.deepEqual(s.cagrilar.map((q) => [q[0], q[1], Object.hasOwn(q[2] as object, "fazladan")]), [["gonder", a.id, false], ["degistir", a.id, false]]);

  await a.post("kisi/kaldir", { id: bul(c.id).id });
  const reddedilen: Record<string, Partial<typeof temel>> = {
    "listede olmayan": { okurlar: sirala([ben, { kimlik: randomUUID(), yazan: "diger", bildir: true }]) },
    kaldırılmış: { okurlar: sirala([ben, { kimlik: c.id, yazan: "diger", bildir: true }]) },
    "rolü yanlış": { okurlar: sirala([ben, { kimlik: es.id, yazan: "baba", bildir: true }]) },
    "eş dışarıda": { okurlar: sirala([ben, { kimlik: cocuk.hedefId, yazan: "baba", bildir: true }]) },
    "başkasının adı": { yazanAd: "Eşi" },
    "başka yazan": { yazanId: es.id, okurlar: [{ kimlik: es.id, yazan: "kendim", bildir: true }] },
  };
  s.cagrilar.length = 0;
  for (const yol of uclar) {
    for (const [ad, fark] of Object.entries(reddedilen)) assert.deepEqual(await a.post(yol, { zarf: await zarf(fark) }, 400), { hata: "gecersiz" }, ad);
    for (const z of [null, {}, { ...(await zarf()), v: 2 }]) await a.post(yol, { zarf: z }, 400);
  }
  assert.deepEqual(s.cagrilar, []); // kasaya hiç gitmedi
  await a.post(uclar[0]!, { zarf: await zarf({ okurlar: [ben] }) }); // yalnız kendine yazmak serbest

  const z = await zarf();
  for (const [hata, durum, kod] of [["gecersiz", 400, "gecersiz"], ["sinir", 409, "sinir"], ["tekrar-dene", 503, "sunucu"]] as const) {
    s.kasa.gonder = s.kasa.bekleyeniDegistir = async () => ({ tamam: false, hata });
    for (const yol of uclar) assert.deepEqual(await a.post(yol, { zarf: z }, durum), { hata: kod });
  }
  const mektupId = temel.mektupId;
  for (const yol of ["mektup/ac", "mektup/bekleyen/getir", "mektup/bekleyen/vazgec"]) assert.deepEqual(await a.post(yol, { mektupId }, 404), { hata: "bulunamadi" });
  s.kasa.ac = async () => ({ tamam: true, icerik: { metin: "m", imza: "" }, acilis: "2044-06-15", yazilis: "2026-12-25", yazan: "es", yazanAd: "Yazan" });
  assert.deepEqual(await es.post("mektup/ac", { mektupId }), { icerik: { metin: "m", imza: "" }, acilis: "2044-06-15", yazilis: "2026-12-25", yazan: "es", yazanAd: "Yazan" });
  s.kasa.ac = async () => Promise.reject(new Error("gizli ayrıntı"));
  assert.deepEqual(await es.post("mektup/ac", { mektupId }, 500), { hata: "sunucu" });

  // Kimlik gövdeden alınmaz.
  s.cagrilar.length = 0;
  await es.post("mektup/bekleyen/getir", { mektupId, yazanId: a.id, uyeId: a.id }, 404);
  await es.post("bildirim/push-ekle", { abonelik: null }, 400);
  await es.post("bildirim/push-sil", { endpoint: "x", uyeId: a.id });
  assert.deepEqual(s.cagrilar.map((q) => q[1]), [es.id, es.id, es.id]);
});

test("profil fotoğrafı: yalnızca JPEG; yalnızca karşılıklı eşleşen görür, kaldırınca görmez", async () => {
  const [a, b, es, yabanci] = await Promise.all([uye("Fotolu"), uye("Yakın"), uye("Eşi"), uye("İlgisiz")]);
  // Boş bir APP0 bölümü, ardından boyutu yazan SOF0
  const jpegYap = (kenar: number) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc0, 0, 11, 8, kenar >> 8, kenar & 255, kenar >> 8, kenar & 255, 1, 1, 0x11, 0, 0xff, 0xd9]).toString("base64");
  const jpeg = jpegYap(256);
  const buyuk = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(45_001)]).toString("base64");
  for (const foto of [Buffer.from("<svg onload=alert(1)>").toString("base64"), "data:image/jpeg;base64," + jpeg, jpeg + "'", jpegYap(8000), "/9j/4AAA", buyuk, "", 5, undefined, {}]) await a.post("foto", { foto }, 400);
  await a.post("foto", { foto: jpeg });
  const gordugu = async (u: Uye) => Object.values((await u.kisiler()).fotolar);
  const kendi = async () => (await (await istek(d, "/api/profil", { method: "GET", env: s.env, basliklar: a.basliklar })).json()) as any;
  assert.deepEqual(await kendi(), { foto: jpeg });
  assert.deepEqual(await gordugu(b), []);

  // a, b'nin çocuk kaydına bağlanır; b'nin eşi o kaydı listesine almış olsa da a ile kendisi eşleşmedi.
  await esles(b, es, "es", "es");
  const yer = await ileride(b);
  await es.post("kisi/esten-ekle", { hedefId: yer.hedefId, ben: "baba" });
  await esles(b, a, "cocuk", "anne", yer.id);
  assert.deepEqual(await gordugu(b), [jpeg]);
  assert.deepEqual([await gordugu(es), await gordugu(yabanci), await gordugu(a)], [[], [], []]);
  await a.post("foto", { foto: null });
  assert.deepEqual([await kendi(), await gordugu(b)], [{ foto: null }, []]);

  await esles(yabanci, a, "diger", "diger");
  await a.post("foto", { foto: jpeg });
  assert.deepEqual(await gordugu(yabanci), [jpeg]);
  await a.post("kisi/kaldir", { id: (await a.kisiler()).kisiler.find((k) => k.ad === "İlgisiz")!.id });
  assert.deepEqual(await gordugu(yabanci), []);
});
