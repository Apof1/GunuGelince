// Her uca ortak kurallar: başlıklar, girdi denetimi, yetki, hız sınırı, günlük.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { GetUclari, PostUclari } from "../../shared/api.ts";
import { type Duzenek, kur } from "../../tools/duzenek.ts";
import { cerez, dokum, type Hesap, istek, tarayiciKapat, uyeAc, yeniIp } from "./deneme.ts";
import { BASLIKLAR, kaynak } from "./http.ts";
import { kodSadele } from "./jeton.ts";
import { GET, POST } from "./uclar.ts";

let d: Duzenek;
before(async () => void (d = await kur()));
after(async () => {
  await tarayiciKapat();
  await d?.kapat();
});

/** Her testte yeni hesap: hız sınırı üyeye göredir. */
const uye = async (ad = "Deniz"): Promise<Hesap & { Cookie: string }> => {
  const h = await uyeAc(d, ad);
  return { ...h, Cookie: await h.oturumCerezi() };
};
const vt = (s: string, ...p: unknown[]) => d.webEnv.KIMLIK.prepare(s).bind(...p).run();
const post = (yol: string, govde: unknown = {}, basliklar: Record<string, string> = {}) => istek(d, yol, { govde, basliklar });
async function bekle(r: Response, durum: number, hata?: string) {
  const govde = await r.text();
  assert.equal(r.status, durum, govde);
  if (hata) assert.deepEqual(JSON.parse(govde), { hata });
  for (const [ad, deger] of Object.entries(BASLIKLAR)) assert.equal(r.headers.get(ad), deger, ad);
}

// Uygulamadan bağımsız yazılmış beklenti; tip, sözleşmeye eklenen ucun burada unutulmasını engeller.
const KAPILAR: Record<keyof PostUclari, "acik" | "girisli" | "taze"> = {
  "/api/kayit/eposta": "acik",
  "/api/kayit/kod": "acik",
  "/api/kayit/basla": "acik",
  "/api/kayit/bitir": "acik",
  "/api/giris/basla": "acik",
  "/api/giris/bitir": "acik",
  "/api/kurtarma/kod": "acik",
  "/api/kurtarma/eposta": "acik",
  "/api/kurtarma/eposta-bitir": "acik",
  "/api/cikis": "girisli",
  "/api/ben": "girisli",
  "/api/foto": "girisli",
  "/api/kurtarma/iptal": "taze",
  "/api/kurtarma/authenticator": "acik",
  "/api/kurtarma/authenticator-kod": "acik",
  "/api/kurtarma/authenticator-bitir": "acik",
  "/api/authenticator/basla": "taze",
  "/api/authenticator/bitir": "taze",
  "/api/authenticator/sil": "taze",
  "/api/cihaz/onayla": "taze",
  "/api/cihaz/sil": "taze",
  "/api/kurtarma-kodlari": "taze",
  "/api/gecis/basla": "taze",
  "/api/gecis/bitir": "taze",
  "/api/gecis/sil": "taze",
  "/api/eposta/degistir": "taze",
  "/api/eposta/dogrula": "girisli",
  "/api/kisi/ileride": "girisli",
  "/api/kisi/esten-ekle": "girisli",
  "/api/kisi/duzenle": "girisli",
  "/api/kisi/kaldir": "taze",
  "/api/kisi/bag-geri-al": "taze",
  "/api/esles/olustur": "taze",
  "/api/esles/bak": "girisli",
  "/api/esles/kabul": "taze",
  "/api/esles/durum": "girisli",
  "/api/esles/onayla": "taze",
  "/api/esles/iptal": "girisli",
  "/api/mektup/gonder": "girisli",
  "/api/mektup/ac": "girisli",
  "/api/mektup/bekleyen/getir": "taze",
  "/api/mektup/bekleyen/degistir": "taze",
  "/api/mektup/bekleyen/vazgec": "taze",
  "/api/bildirim/push-ekle": "girisli",
  "/api/bildirim/push-sil": "girisli",
  "/api/bildirim/dene": "girisli",
};
const GIRISLI_GET: Exclude<keyof GetUclari, "/api/durum">[] = ["/api/kisiler", "/api/mektup/listele", "/api/bildirim"];

test("her yanıtta güvenlik başlıkları ve doğru önbellek kuralı", async () => {
  await bekle(await d.istek("/"), 200);
  await bekle(await d.istek("/index.html"), 307);
  const sw = await d.istek("/sw.js");
  await bekle(sw, 200);
  assert.equal(sw.headers.get("Cache-Control"), "no-cache");
  await bekle(await d.istek("/yok"), 404, "bulunamadi");
  await bekle(await d.istek("/", { method: "POST" }), 404, "bulunamadi");
  for (const yol of ["/api/yok", "/api/durum"]) {
    const r = await d.istek(yol);
    await bekle(r, yol === "/api/yok" ? 404 : 200);
    assert.equal(r.headers.get("Cache-Control"), "no-store");
  }
  assert.match(BASLIKLAR["Content-Security-Policy"], /^default-src 'none'; script-src 'self'; .*trusted-types sw$/);
  assert.match(BASLIKLAR["Permissions-Policy"], /camera=\(self\)/);
});

test("bilinmeyen yol ve yöntem 404; mühürlü mektubu silen ya da değiştiren yol yok", async () => {
  const { Cookie } = await uye();
  await Promise.all(
    Object.keys(POST).flatMap((yol) =>
      ["GET", "PUT", "PATCH", "DELETE"].map(async (method) => bekle(await d.istek(yol, { method, headers: { Cookie, Origin: d.site } }), 404, "bulunamadi")),
    ),
  );
  for (const yol of Object.keys(GET)) await bekle(await post(yol, {}, { Cookie }), 404, "bulunamadi");
  for (const yol of ["mektup/sil", "mektup/guncelle", "mektup/degistir", "mektup/tarih", "mektup/disa-aktar", "constructor", "__proto__", "giris/basla/", ""])
    await bekle(await post(`/api/${yol}`, {}, { Cookie }), 404, "bulunamadi");
});

test("Origin, Content-Type, boyut ve JSON denetimi", async () => {
  const yol = "/api/kurtarma/kod";
  for (const Origin of ["https://kotu.example", "null", d.site + "/", d.site.replace("http:", "https:"), d.site + "0"]) await bekle(await post(yol, {}, { Origin }), 400, "gecersiz");
  await bekle(await d.istek(yol, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }), 400, "gecersiz");
  for (const t of ["text/plain", "application/x-www-form-urlencoded", "application/jsonx"]) await bekle(await post(yol, {}, { "Content-Type": t }), 400, "gecersiz");
  for (const g of ["", "{", "null", "[]", '"x"', "1", '{"kod":{"toString":1}}', '{"kod":null}']) await bekle(await post(yol, g), 400, "gecersiz");
  await bekle(await post(yol, { kod: "x".repeat(149 * 1024) }), 400, "gecersiz");
  await bekle(await post(yol, { kod: "x".repeat(151 * 1024) }), 413, "cok-buyuk");
  const akis = new Blob(["x".repeat(400 * 1024)]).stream(); // Content-Length'siz
  await bekle(await d.istek(yol, { method: "POST", headers: { Origin: d.site, "Content-Type": "application/json" }, body: akis, duplex: "half" } as RequestInit), 413, "cok-buyuk");
  await bekle(await post("/api/giris/basla", {}, { "Content-Type": "application/json; charset=utf-8" }), 200);
});

test("bozuk türde gövde hiçbir uçta 500 vermez", async () => {
  const alanlar = ["eposta", "kod", "ad", "yanit", "id", "hedefId", "ben", "iliski", "kisiId", "dogumTarihi", "dogrulama", "zarf", "mektupId", "abonelik", "endpoint"];
  const yollar = Object.keys(POST).filter((y) => y !== "/api/cikis");
  for (const deger of [undefined, null, 7, "x", ["a"], { a: { b: 1 } }]) {
    const { Cookie } = await uye();
    const yanitlar = await Promise.all(yollar.map(async (yol) => [yol, (await post(yol, Object.fromEntries(alanlar.map((x) => [x, deger])), { Cookie })).status] as const));
    assert.deepEqual(yanitlar.filter(([, s]) => s >= 500), [], JSON.stringify(deger));
  }
});

test("girişsizken girişli uçların hepsi 401, taze doğrulama yoksa (Y) uçları 403", async () => {
  const { Cookie, id } = await uye();
  const liste = Object.entries(KAPILAR);
  assert.equal(liste.length, Object.keys(POST).length);
  for (const [yol, kapi] of liste) {
    if (kapi === "acik") continue;
    await bekle(await post(yol), 401, "giris-gerekli");
    await bekle(await post(yol, {}, { Cookie: "__Host-oturum=uydurma" }), 401, "giris-gerekli");
  }
  for (const yol of GIRISLI_GET) await bekle(await istek(d, yol, { method: "GET" }), 401, "giris-gerekli");
  assert.deepEqual(await (await istek(d, "/api/durum", { method: "GET" })).json(), { girisli: false, onaySayisi: null, botAnahtari: null });

  await vt("UPDATE oturum SET dogrulama_ms = ? WHERE uye_id = ?", Date.now() - 10 * 60_000 - 1, id);
  for (const [yol, kapi] of liste) {
    if (kapi === "taze") await bekle(await post(yol, {}, { Cookie }), 403, "yeniden-dogrula");
    if (kapi === "girisli" && yol !== "/api/cikis") assert.ok(![401, 403].includes((await post(yol, {}, { Cookie })).status), yol);
  }
  await vt("UPDATE oturum SET bitis_ms = ? WHERE uye_id = ?", Date.now() - 1, id);
  await bekle(await post("/api/cikis", {}, { Cookie }), 401, "giris-gerekli");
});

test("beklenmeyen hata: 500, ayrıntısız; veritabanında ve günlükte jeton, kod, ad, e-posta yok", async () => {
  const a = await uye("GizliAdSoyad");
  const { Cookie } = a;
  const kisa = (await (await post("/api/esles/olustur", { iliski: "es", ben: "es", kisiId: null }, { Cookie })).json()) as { jeton: string; kisaKod: string };
  const meydan = cerez(await post("/api/giris/basla"), "__Host-meydan");
  const kodJetonu = cerez(await post("/api/kayit/eposta", { eposta: "yeni@deneme.example" }), "__Host-kod");
  await vt("ALTER TABLE oturum RENAME TO oturum_x");
  await bekle(await post("/api/cikis", {}, { Cookie }), 500, "sunucu");
  await vt("ALTER TABLE oturum_x RENAME TO oturum");
  // Kasa hatası: deneme saati tablosu bozulunca acikAnahtar fırlatır.
  await d.kasaEnv.MEKTUPLAR.prepare("ALTER TABLE deneme_saat RENAME COLUMN ms TO bozuk").run();
  await bekle(await istek(d, "/api/durum", { method: "GET", basliklar: { Cookie } }), 500, "sunucu");
  await d.kasaEnv.MEKTUPLAR.prepare("ALTER TABLE deneme_saat RENAME COLUMN bozuk TO ms").run();

  const [db, gunluk] = [await dokum(d), d.gunluk()];
  assert.match(gunluk, /beklenmeyen hata.*\/api\/cikis/);
  assert.ok(db.includes(a.ad) && db.includes(a.eposta), "döküm gerçekten veri içeriyor");
  assert.ok(!gunluk.includes(a.ad) && !gunluk.includes(a.eposta) && !gunluk.includes("yeni@deneme.example"));
  const oturum = Cookie.match(/__Host-oturum=([\w-]+)/)![1]!;
  const gizliler = [oturum, meydan.split("=")[1]!, kodJetonu.split("=")[1]!, kisa.jeton, ...[kisa.kisaKod, ...a.kodlar].flatMap((k) => [k, kodSadele(k)])];
  for (const x of gizliler) assert.ok(x.length >= 8 && !db.includes(x) && !gunluk.includes(x));
});

test("hız sınırı: girişsiz uçta IP + yol, girişlide üye, girişsiz durum gevşek", async () => {
  const { Cookie } = await uye();
  const durumlar = async (n: number, is: () => Promise<Response>) => new Set((await Promise.all(Array.from({ length: n }, is))).map((r) => r.status));
  const ayniIp = { "CF-Connecting-IP": yeniIp() };
  assert.deepEqual(await durumlar(45, () => post("/api/kurtarma/kod", {}, ayniIp)), new Set([400, 429])); // 45: dakika sınırına denk gelse de aşar
  assert.equal((await post("/api/giris/basla", {}, ayniIp)).status, 200);
  assert.deepEqual(await durumlar(60, () => istek(d, "/api/durum", { method: "GET", basliklar: ayniIp })), new Set([200]));
  assert.deepEqual(await durumlar(260, () => post("/api/ben", {}, { Cookie })), new Set([400, 429]));
  await bekle(await post("/api/kurtarma/kod"), 400, "gecersiz");
});

test("kaynak: IPv4 adresi ya da IPv6 /64", () => {
  const k = (ip: string) => kaynak(new Request("http://x", { headers: { "CF-Connecting-IP": ip } }) as any);
  for (const ip of ["2001:db8:1:1::1", "2001:0db8:0001:0001:ffff:1:2:3", "2001:DB8:1:1::"]) assert.equal(k(ip), "2001:db8:1:1::/64");
  assert.deepEqual(["2001:db8:1:2::1", "2001:db8::1", "::1", "10.0.0.1", "::ffff:10.0.0.1"].map(k), ["2001:db8:1:2::/64", "2001:db8:0:0::/64", "0:0:0:0::/64", "10.0.0.1", "10.0.0.1"]);
});
