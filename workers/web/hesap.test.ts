// Kayıt, kurtarma, e-posta değişikliği.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Duzenek, kur } from "../../tools/duzenek.ts";
import { cerez, cihaz, dokum, type Hesap, istek, postadakiKod, tarayiciKapat, uyeAc } from "./deneme.ts";
import { kodSadele, yeniKod } from "./jeton.ts";
import { ADRESE_GUNDE, KAYNAGA_GUNDE } from "./kimlik.ts";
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
const say = (sql: string, ...p: unknown[]) => vt(`SELECT count(*) AS n FROM ${sql}`, ...p).first<number>("n");
/** Sahte bildirimle; Set-Cookie değerleri `cerez()` ile alınır. */
const post = (yol: string, govde: unknown = {}, Cookie = "") => istek(d, yol, { govde, env: s.env, basliklar: Cookie ? { Cookie } : {} });
const sonuc = async (r: Response) => [r.status, ((await r.json()) as any).hata ?? "tamam"];
const yanlis = (kod: string) => (kod === "000000" ? "000001" : "000000");
const uye = async (ad: string) => {
  const h = await uyeAc(d, ad);
  return { ...h, Cookie: await h.oturumCerezi() };
};
const giris = (h: Hesap) => h.giris();

test("kayıt: e-posta küçük harfe çevrilir, passkey ve 10 kod oluşur, durum doğru, kasaya adres gider", async () => {
  const c = await cihaz(d);
  const eposta = "Deniz.Kaya+a@Deneme.Example";
  assert.equal((await c.post("/api/kayit/basla", { ad: "Deniz" })).durum, 400); // kodsuz başlanamaz
  assert.equal((await c.post("/api/kayit/eposta", { eposta: ` ${eposta} ` })).durum, 200);
  assert.equal((await c.post("/api/kayit/basla", { ad: "Deniz" })).durum, 400); // kod girilmeden de
  assert.equal((await c.post("/api/kayit/kod", { kod: await postadakiKod(d, eposta.toLowerCase()) })).durum, 200);
  for (const ad of ["", "  ", "\u202E", "a\nb", "x".repeat(61), null]) assert.equal((await c.post("/api/kayit/basla", { ad })).durum, 400);
  const secenek = (await c.post("/api/kayit/basla", { ad: " \u202EDeniz " })).govde;
  assert.equal(secenek.user.name, "Deniz");
  const yanit = await c.imzala("create", secenek);
  const { durum, govde } = await c.post("/api/kayit/bitir", { yanit });
  assert.equal(durum, 200);
  assert.equal(new Set(govde.kurtarmaKodlari).size, 10);
  const { govde: ben } = await c.get("/api/durum");
  assert.deepEqual([ben.girisli, ben.ben.ad, ben.ben.eposta, ben.gecisler.length, ben.kalanKod, ben.kurtarmaBekliyor], [true, "Deniz", eposta.toLowerCase(), 1, 10, false]);
  assert.equal(typeof ben.gecisler[0].olusturma, "number");
  assert.equal((await c.post("/api/kayit/bitir", { yanit })).durum, 400);
  assert.equal((await c.post("/api/kayit/basla", { ad: "İkinci" })).durum, 400); // doğrulanmış adres tek hesaplık

  for (const e of ["", "a", "a@b", "a b@c.com", "a@b..com", "İ@deneme.example", "a@deneme.example\r\nBcc: x@y.com", "<a@b.com>", `${"a".repeat(250)}@b.com`, 5])
    assert.deepEqual(await sonuc(await post("/api/kayit/eposta", { eposta: e })), [400, "gecersiz"], String(e));
});

test("aynı adresle eşzamanlı iki kayıttan yalnızca biri hesap olur", async () => {
  const eposta = "yaris@deneme.example";
  const cihazlar = [await cihaz(d), await cihaz(d)];
  const hazir: unknown[] = [];
  for (const [i, c] of cihazlar.entries()) {
    await c.post("/api/kayit/eposta", { eposta });
    await c.post("/api/kayit/kod", { kod: await postadakiKod(d, eposta, i + 1) });
    hazir.push(await c.imzala("create", (await c.post("/api/kayit/basla", { ad: "Yarış" })).govde));
  }
  const r = await Promise.all(cihazlar.map((c, i) => c.post("/api/kayit/bitir", { yanit: hazir[i] })));
  assert.deepEqual(r.map((x) => x.durum).sort(), [200, 400]);
  assert.equal(await say("uye WHERE eposta = ?", eposta), 1);
  const kaybeden = cihazlar[r.findIndex((x) => x.durum === 400)]!;
  assert.deepEqual((await kaybeden.get("/api/durum")).govde, { girisli: false, onaySayisi: null, botAnahtari: null });
});

/** Zaman ve çerez değeri dışında yanıtın tamamı. */
const iz = async (r: Response) => ({
  durum: r.status,
  govde: await r.text(),
  basliklar: [...r.headers].filter(([a]) => a !== "set-cookie").sort(),
  cerez: r.headers.getSetCookie().map((c) => c.replace(/=[\w-]{43};/, "=X;")),
});

test("kayıtlı ve kayıtsız adres ayırt edilemez, yalnızca giden posta farklı", async () => {
  const [a, b] = [await uye("Bir"), await uye("İki")];
  const uclar = [
    ["/api/kayit/eposta", "", "zaten-hesap", "kayit-kodu"],
    ["/api/eposta/degistir", b.Cookie, "zaten-hesap", "eposta-kodu"],
    ["/api/kurtarma/eposta", "", "kurtarma-kodu", undefined],
  ] as const;
  for (const [i, [yol, Cookie, varsa, yoksa]] of uclar.entries()) {
    const yok = `yok${i}@deneme.example`;
    s.postalar.length = 0;
    const [x, y] = [await iz(await post(yol, { eposta: a.eposta }, Cookie)), await iz(await post(yol, { eposta: yok }, Cookie))];
    assert.deepEqual(x, y, yol);
    assert.equal(x.durum, 200);
    assert.deepEqual([s.postalar.find((p) => p.kime === a.eposta)?.tur, s.postalar.find((p) => p.kime === yok)?.tur], [varsa, yoksa]);
    if (varsa === "zaten-hesap") assert.equal(s.postalar.find((p) => p.kime === a.eposta)?.kod, null);
  }
  // Tavan da aynı davranır.
  for (const eposta of [a.eposta, "yok9@deneme.example"]) {
    await vt("DELETE FROM posta_sayaci").run();
    const durumlar = [];
    for (let i = 0; i <= ADRESE_GUNDE; i++) durumlar.push((await post("/api/kayit/eposta", { eposta })).status);
    assert.deepEqual(durumlar, [200, 200, 200, 200, 200, 429]);
    for (let i = 0; i < ADRESE_GUNDE; i++) assert.equal((await post("/api/kurtarma/eposta", { eposta })).status, 200); // sayacı ayrı
    assert.deepEqual(await sonuc(await post("/api/kurtarma/eposta", { eposta })), [429, "cok-sik"]);
  }
  // Tavana takılan adres günün toplamını yemez; toplam dolunca yeni adres de 429 alır.
  assert.equal(await vt("SELECT adet FROM posta_sayaci WHERE adres = ''").first("adet"), ADRESE_GUNDE);
  await vt("UPDATE posta_sayaci SET adet = ? WHERE adres = ''", Number(d.webEnv.EPOSTA_GUNLUK_TAVAN) - 1).run();
  assert.equal((await post("/api/kayit/eposta", { eposta: "son@deneme.example" })).status, 200);
  assert.deepEqual(await sonuc(await post("/api/kayit/eposta", { eposta: "tasti@deneme.example" })), [429, "cok-sik"]);
  // Kayıt seli tavanı doldurmuşken kurtarma postası yine gider.
  s.postalar.length = 0;
  assert.equal((await post("/api/kurtarma/eposta", { eposta: b.eposta })).status, 200);
  assert.deepEqual(s.postalar.map((p) => [p.kime, p.tur]), [[b.eposta, "kurtarma-kodu"]]);
  await vt("UPDATE posta_sayaci SET gun = gun - 1").run();
  assert.equal((await post("/api/kayit/eposta", { eposta: "yarin@deneme.example" })).status, 200);
});

test("bir kaynak günde 20 kod postası açtırabilir; IP veritabanında yok, başkaları etkilenmez", async () => {
  await vt("DELETE FROM posta_sayaci").run();
  const yolla = (i: number, ip: string) => istek(d, "/api/kayit/eposta", { govde: { eposta: `kaynak${i}@deneme.example` }, env: { ...s.env, HIZ_SIKI: s.env.HIZ }, basliklar: { "CF-Connecting-IP": ip } });
  const durumlar = [];
  for (let i = 0; i <= KAYNAGA_GUNDE; i++) durumlar.push((await yolla(i, `2001:db8:7:7::${i + 1}`)).status);
  assert.deepEqual(durumlar, [...Array(KAYNAGA_GUNDE).fill(200), 429]);
  assert.equal(await vt("SELECT adet FROM posta_sayaci WHERE adres = ''").first("adet"), KAYNAGA_GUNDE);
  assert.equal((await yolla(KAYNAGA_GUNDE, "2001:db8:7:8::1")).status, 200); // reddedilen deneme bu adresin hakkını yemedi
  const es = await Promise.all(Array.from({ length: 12 }, () => yolla(99, "2001:db8:7:9::1")));
  assert.equal(es.filter((r) => r.status === 200).length, ADRESE_GUNDE);
  const adetler = (await vt("SELECT adet FROM posta_sayaci ORDER BY adet DESC LIMIT 3").all<{ adet: number }>()).results.map((x) => x.adet);
  assert.deepEqual(adetler, [KAYNAGA_GUNDE + 1 + ADRESE_GUNDE, KAYNAGA_GUNDE, ADRESE_GUNDE]); // toplam, kaynak, adres: yalnızca gidenler
  assert.ok(!(await dokum(d)).includes("2001:db8"));
  await vt("DELETE FROM posta_sayaci").run();
});

test("6 haneli kod: 5 denemeden sonra ölür, eşzamanlı denemeyle aşılamaz, çerezine ve amacına bağlı, süreli", async () => {
  const al = async (eposta: string) => {
    s.postalar.length = 0;
    const r = await post("/api/kayit/eposta", { eposta });
    return { Cookie: cerez(r, "__Host-kod"), kod: s.postalar[0]!.kod!, bayrak: r.headers.getSetCookie()[0]! };
  };
  const x = await al("kod1@deneme.example");
  assert.match(x.bayrak, /^__Host-kod=[\w-]{43}; Path=\/; Max-Age=\d+; HttpOnly; Secure; SameSite=Strict$/);
  assert.match(x.kod, /^\d{6}$/);
  for (let i = 0; i < 5; i++) assert.equal((await post("/api/kayit/kod", { kod: yanlis(x.kod) }, x.Cookie)).status, 400);
  assert.equal((await post("/api/kayit/kod", { kod: x.kod }, x.Cookie)).status, 400);

  const y = await al("kod2@deneme.example");
  await Promise.all(Array.from({ length: 12 }, () => post("/api/kayit/kod", { kod: yanlis(y.kod) }, y.Cookie)));
  assert.equal(await vt("SELECT deneme FROM eposta_kodu WHERE eposta = 'kod2@deneme.example'").first("deneme"), 5);

  const [z, w] = [await al("kod3@deneme.example"), await al("kod4@deneme.example")];
  assert.equal((await post("/api/kayit/kod", { kod: z.kod })).status, 400); // çerezsiz
  if (z.kod !== w.kod) assert.equal((await post("/api/kayit/kod", { kod: z.kod }, w.Cookie)).status, 400); // başka çerez
  const h = await uye("Amaç");
  assert.equal((await post("/api/eposta/dogrula", { kod: z.kod }, `${h.Cookie}; ${z.Cookie}`)).status, 400); // kayıt kodu adres değiştiremez
  await vt("UPDATE eposta_kodu SET bitis_ms = 1 WHERE eposta = 'kod4@deneme.example'").run();
  assert.equal((await post("/api/kayit/kod", { kod: w.kod }, w.Cookie)).status, 400);
  assert.equal((await post("/api/kayit/kod", { kod: `${z.kod.slice(0, 3)} ${z.kod.slice(3)}` }, z.Cookie)).status, 200);
  assert.equal((await post("/api/kayit/kod", { kod: z.kod }, z.Cookie)).status, 400); // tek kullanım
});

test("kurtarma kodu: çerez bayrakları, tek kullanım, elle yazım hoşgörüsü, eşzamanlı kullanım, yenileme", async () => {
  const h = await uye("Kod");
  assert.match(h.kodlar[0]!, /^([0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}$/);
  assert.equal(kodSadele(" oıİl-abcd "), "0111ABCD");
  const dene = (kod: unknown) => post("/api/kurtarma/kod", { kod });
  s.postalar.length = 0;
  const r = await dene(` ${h.kodlar[0]!.toLowerCase().replaceAll("-", " ")} `);
  assert.equal(r.status, 200);
  assert.deepEqual(s.postalar, [{ kime: h.eposta, tur: "kurtarma-yapildi", kod: null }]);
  assert.ok(s.cagrilar.some((c) => c[0] === "pushHepsiniSil" && c[1] === h.id));
  assert.equal((await post("/api/ben", { ad: "x" }, h.Cookie)).status, 401); // eski oturum kapandı
  const [oturum, cihaz, ...fazla] = r.headers.getSetCookie();
  assert.match(oturum!, /^__Host-oturum=[\w-]{43}; Path=\/; Max-Age=2592000; HttpOnly; Secure; SameSite=Strict$/);
  assert.match(cihaz!, /^__Host-cihaz=[\w-]{43}; Path=\/; Max-Age=34560000; HttpOnly; Secure; SameSite=Strict$/);
  assert.deepEqual(fazla, []);
  assert.deepEqual(await sonuc(await dene(h.kodlar[0])), [400, "gecersiz"]);
  assert.deepEqual(await sonuc(await dene(yeniKod(4, 4))), [400, "gecersiz"]);
  const es = await Promise.all(Array.from({ length: 8 }, () => dene(h.kodlar[1])));
  assert.deepEqual(es.map((x) => x.status).sort(), [200, ...Array(7).fill(400)]);
  assert.ok(es.filter((x) => x.status === 400).every((x) => !x.headers.getSetCookie().length));

  const acik = cerez(es.find((x) => x.status === 200)!, "__Host-oturum");
  const { kurtarmaKodlari } = (await (await post("/api/kurtarma-kodlari", {}, acik)).json()) as { kurtarmaKodlari: string[] };
  assert.equal((await dene(h.kodlar[2])).status, 400); // eskiler iptal
  assert.equal((await dene(kurtarmaKodlari[9])).status, 200);
  assert.equal(await say("kurtarma_kodu WHERE uye_id = ?", h.id), 9);
});

test("kurtarmayla açılan oturum, ilk yeni passkey'e kadar taze doğrulama istenmeden passkey ekler; başka ayrıcalığı yok", async () => {
  const h = await uyeAc(d, "Kayıp Anahtar");
  const c = await cihaz(d);
  assert.equal((await c.post("/api/kurtarma/kod", { kod: h.kodlar[0] })).durum, 200);
  const bayatlat = () => vt("UPDATE oturum SET dogrulama_ms = dogrulama_ms - ? WHERE uye_id = ?", 11 * 60_000, h.id).run();
  const durum = async (yol: string) => (await c.post(yol)).durum;
  await bayatlat();
  for (const yol of ["/api/kurtarma-kodlari", "/api/gecis/sil", "/api/eposta/degistir"]) assert.equal(await durum(yol), 403, yol);
  const yanit = await c.imzala("create", (await c.post("/api/gecis/basla")).govde);
  assert.equal((await c.post("/api/gecis/bitir", { yanit })).durum, 200);
  assert.equal(await durum("/api/kurtarma-kodlari"), 200); // yeni passkey doğrulama sayılır
  await bayatlat();
  assert.equal(await durum("/api/gecis/basla"), 403); // ayrıcalık bitti
  assert.equal(await durum("/api/gecis/bitir"), 403);
  assert.equal((await c.giris()).durum, 200);
});

test("çıkış oturumu siler; yeni giriş bu tarayıcının eski oturumunu ve süresi geçenleri temizler", async () => {
  const h = await uye("Oturum");
  const oturumlar = () => say("oturum WHERE uye_id = ?", h.id);
  const yeni = cerez(await post("/api/kurtarma/kod", { kod: h.kodlar[1] }, h.Cookie), "__Host-oturum");
  assert.equal(await oturumlar(), 1);
  assert.equal((await post("/api/cikis", {}, h.Cookie)).status, 401);
  const cikis = await post("/api/cikis", {}, yeni);
  assert.match(cikis.headers.getSetCookie().join(), /^__Host-oturum=; .*Max-Age=0/);
  assert.equal(await oturumlar(), 0);
  await post("/api/kurtarma/kod", { kod: h.kodlar[2] });
  await vt("UPDATE oturum SET bitis_ms = 1 WHERE uye_id = ?", h.id).run();
  await post("/api/kurtarma/kod", { kod: h.kodlar[3] });
  assert.equal(await oturumlar(), 1);
  assert.ok(s.cagrilar.some((c) => c[0] === "iletisim" && c[1] === h.id && c[2] === h.eposta)); // her girişte kasaya adres
});

test("e-postayla kurtarma: hemen erken, 48 saat sonra bir kez girer, eski oturumlar kapanır", async () => {
  const h = await uye("Kurtar");
  const iste = async () => {
    s.postalar.length = s.cagrilar.length = 0;
    assert.equal((await post("/api/kurtarma/eposta", { eposta: h.eposta })).status, 200);
    return s.postalar[0]!.kod!;
  };
  const bitir = (kod: string, eposta = h.eposta) => post("/api/kurtarma/eposta-bitir", { eposta, kod });
  const saatGecsin = (saat: number) => vt("UPDATE kurtarma_istegi SET gecerli_ms = gecerli_ms - ?1, bitis_ms = bitis_ms - ?1 WHERE uye_id = ?2", saat * 3_600_000, h.id).run();
  const bekliyor = async () => ((await (await istek(d, "/api/durum", { method: "GET", env: s.env, basliklar: { Cookie: h.Cookie } })).json()) as any).kurtarmaBekliyor;

  const kod = await iste();
  assert.match(kod, /^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){2}$/);
  assert.deepEqual(s.cagrilar, [["uyari", h.id]]);
  assert.equal(await bekliyor(), true);
  for (let i = 0; i < 7; i++) assert.deepEqual(await sonuc(await bitir(kod)), [409, "erken"]); 
  await saatGecsin(47.9);
  assert.deepEqual(await sonuc(await bitir(kod)), [409, "erken"]);
  await saatGecsin(0.2);
  assert.deepEqual(await sonuc(await bitir(kod, "yok@deneme.example")), [400, "gecersiz"]);
  assert.deepEqual(await sonuc(await bitir(yeniKod(3, 5))), [400, "gecersiz"]);
  // Bildirim aboneliği silinemezse kod harcanmaz, istek yinelenir.
  const { pushHepsiniSil } = s.bildirim;
  s.bildirim.pushHepsiniSil = async () => Promise.reject(new Error("bildirim yok"));
  assert.deepEqual(await sonuc(await bitir(kod)), [500, "sunucu"]);
  s.bildirim.pushHepsiniSil = pushHepsiniSil;
  s.postalar.length = 0;
  const es = await Promise.all([bitir(kod.toLowerCase()), bitir(kod), bitir(kod)]);
  assert.deepEqual(es.map((r) => r.status).sort(), [200, 400, 400]);
  assert.deepEqual(s.postalar.map((p) => p.tur), ["kurtarma-yapildi"]);
  assert.ok(s.cagrilar.some((c) => c[0] === "pushHepsiniSil" && c[1] === h.id));
  assert.equal((await post("/api/ben", { ad: "x" }, h.Cookie)).status, 401); // eski oturum kapandı
  const yeni = cerez(es.find((r) => r.status === 200)!, "__Host-oturum");
  assert.equal((await post("/api/gecis/basla", {}, yeni)).status, 200); // tam ve taze oturum
  assert.equal((await bitir(kod)).status, 400);

  // Saldırgan yanlış kod dener ve yeni istek açar: ilk kod ve süresi bozulmaz; başarı hepsini düşürür.
  const ilk = await iste();
  await saatGecsin(49);
  const ikinci = await iste();
  for (let i = 0; i < 8; i++) assert.equal((await bitir(yeniKod(3, 5))).status, 400);
  assert.deepEqual(await sonuc(await bitir(ikinci)), [409, "erken"]); // her isteğin kendi 48 saati
  assert.equal((await bitir(ilk)).status, 200);
  await saatGecsin(49);
  assert.equal((await bitir(ikinci)).status, 400);
  const eskiyen = await iste();
  await saatGecsin(7 * 24 + 1);
  assert.equal((await bitir(eskiyen)).status, 400);
});

test("kurtarma isteğini passkey girişi, kurtarma kodu, iptal ve adres değişikliği düşürür", async () => {
  const h = await uye("İptal");
  const dusurenler: [string, () => Promise<number>][] = [
    ["passkey", async () => (await giris(h)).durum],
    ["kod", async () => (await h.post("/api/kurtarma/kod", { kod: h.kodlar[0] })).durum],
    ["iptal", async () => (await h.post("/api/kurtarma/iptal")).durum],
  ];
  for (const [ad, is] of dusurenler) {
    await vt("DELETE FROM posta_sayaci").run();
    for (let i = 0; i < 2; i++) await post("/api/kurtarma/eposta", { eposta: h.eposta });
    assert.equal(await say("kurtarma_istegi WHERE uye_id = ?", h.id), 2);
    assert.equal(await is(), 200, ad);
    assert.equal(await say("kurtarma_istegi WHERE uye_id = ?", h.id), 0, ad);
  }
});

test("e-posta değişikliği: kod yeni adrese; başkasının adresi alınamaz", async () => {
  const [a, b] = [await uye("Adres"), await uye("Komşu")];
  await post("/api/kurtarma/eposta", { eposta: a.eposta });
  s.postalar.length = s.cagrilar.length = 0;
  const yeni = "yeni-adres@deneme.example";
  const kod = cerez(await post("/api/eposta/degistir", { eposta: yeni }, a.Cookie), "__Host-kod");
  const [posta] = s.postalar;
  assert.deepEqual([posta!.kime, posta!.tur], [yeni, "eposta-kodu"]);
  assert.equal((await post("/api/eposta/dogrula", { kod: posta!.kod }, `${b.Cookie}; ${kod}`)).status, 400); // başka hesap
  assert.equal((await post("/api/eposta/dogrula", { kod: yanlis(posta!.kod!) }, `${a.Cookie}; ${kod}`)).status, 400);
  assert.equal((await post("/api/eposta/dogrula", { kod: posta!.kod }, `${a.Cookie}; ${kod}`)).status, 200);
  assert.equal(s.postalar.length, 1); // eski adrese haberi kasa yollar
  assert.ok(s.cagrilar.some((c) => c[0] === "iletisim" && c[1] === a.id && c[2] === yeni));
  assert.equal(await say("kurtarma_istegi WHERE uye_id = ?", a.id), 0); // eski adresteki kurtarma kodu öldü

  // Kod beklerken adres başkasında hesap olursa değişiklik olmaz.
  s.postalar.length = 0;
  const c = cerez(await post("/api/eposta/degistir", { eposta: "kapan@deneme.example" }, a.Cookie), "__Host-kod");
  await vt("UPDATE uye SET eposta = 'kapan@deneme.example' WHERE id = ?", b.id).run();
  assert.equal((await post("/api/eposta/dogrula", { kod: s.postalar[0]!.kod }, `${a.Cookie}; ${c}`)).status, 400);
  assert.equal(await say("uye WHERE eposta = 'kapan@deneme.example'"), 1);
});
