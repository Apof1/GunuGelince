// Gerçek tarayıcı (Edge) ve sanal kimlik doğrulayıcı ile passkey: doğrulama workerd içinde çalışır.
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { verifyAuthenticationResponse, verifyRegistrationResponse } from "@simplewebauthn/server";
import { b64uCoz } from "../../shared/bicim.ts";
import { UYGULAMA_ADI } from "../../shared/metin.ts";
import { type Duzenek, kur } from "../../tools/duzenek.ts";
import { sahteOrtam } from "./sahte.ts";
import { type Cihaz, cihaz, type Hesap, istek, tarayiciKapat, uyeAc } from "./deneme.ts";

let d: Duzenek;
let baskaSite: Server;
let baska: string;
before(async () => {
  baskaSite = createServer((_i, y) => y.setHeader("Content-Type", "text/html").end("<title>x</title>")).listen(0, "localhost");
  d = await kur();
  baska = `http://localhost:${(baskaSite.address() as AddressInfo).port}`;
});
after(async () => {
  baskaSite?.close();
  await tarayiciKapat();
  await d?.kapat();
});

const GECERSIZ = { durum: 400, govde: { hata: "gecersiz" } };
const TAMAM = { durum: 200, govde: { tamam: true } };
async function basla(c: Cihaz, uc: "giris" | "gecis") {
  const r = await c.post(`/api/${uc}/basla`);
  assert.equal(r.durum, 200, JSON.stringify(r.govde));
  return r.govde;
}

/** `kimin` oturumunu taşıyan, başka kimlik doğrulayıcılı cihaz. */
async function ikinciCihaz(kimin: Hesap, uv = true) {
  const c = await cihaz(d, uv);
  await c.sayfa.context().addCookies(await kimin.sayfa.context().cookies());
  return c;
}

test("passkey ekle, çık, passkey ile gir; seçenekler sözleşmeye uygun; çerez JavaScript'e kapalı", async () => {
  const c = await uyeAc(d, "Deniz");
  const { id } = c;
  const satir = await d.webEnv.KIMLIK.prepare("SELECT ad, sayac FROM gecis WHERE uye_id = ?").bind(id).first<any>();
  assert.equal(satir.ad, "Windows");
  const s = await basla(c, "gecis");
  assert.deepEqual(s.rp, { id: "localhost", name: UYGULAMA_ADI });
  assert.deepEqual(s.authenticatorSelection, { residentKey: "required", userVerification: "required", requireResidentKey: true });
  assert.equal(s.excludeCredentials.length, 1);
  assert.equal(await c.sayfa.evaluate(() => (globalThis as any).document.cookie), "");

  assert.deepEqual(await c.post("/api/cikis"), TAMAM);
  assert.equal((await c.post("/api/cikis")).durum, 401);
  assert.deepEqual(await c.giris(), TAMAM);
  assert.ok((await d.webEnv.KIMLIK.prepare("SELECT sayac FROM gecis WHERE uye_id = ?").bind(id).first<number>("sayac"))! > satir.sayac);
});

test("10 dakika geçince (Y) uçları kapanır, passkey ile yeniden doğrulayınca açılır", async () => {
  const c = await uyeAc(d, "Yeniden");
  const { id } = c;
  await d.webEnv.KIMLIK.prepare("UPDATE oturum SET dogrulama_ms = ? WHERE uye_id = ?").bind(Date.now() - 11 * 60_000, id).run();
  assert.deepEqual(await c.post("/api/gecis/basla"), { durum: 403, govde: { hata: "yeniden-dogrula" } });
  assert.deepEqual(await c.giris(), TAMAM);
  assert.equal((await c.post("/api/gecis/basla")).durum, 200);
});

test("tekrar oynatma: kullanılmış, eşzamanlı, eski ve süresi geçmiş meydan reddedilir", async () => {
  const c = await uyeAc(d, "Tekrar");
  const yanit = await c.imzala("get", await basla(c, "giris"));
  const es = await Promise.all([1, 2, 3, 4].map(() => c.post("/api/giris/bitir", { yanit })));
  assert.deepEqual(es.map((r) => r.durum).sort(), [200, 400, 400, 400]);
  assert.deepEqual(await c.post("/api/giris/bitir", { yanit }), GECERSIZ);
  await basla(c, "giris"); // taze meydan çerezi, eski imza
  assert.deepEqual(await c.post("/api/giris/bitir", { yanit }), GECERSIZ);
  const gec = await c.imzala("get", await basla(c, "giris"));
  await d.webEnv.KIMLIK.prepare("UPDATE meydan SET bitis_ms = ?").bind(Date.now() - 1).run();
  assert.deepEqual(await c.post("/api/giris/bitir", { yanit: gec }), GECERSIZ);
  assert.deepEqual(await c.giris(), TAMAM);
});

test("meydan amacına ve üyesine bağlı", async () => {
  const [a, b] = [await uyeAc(d, "Bir"), await uyeAc(d, "İki")];
  const ikinci = await ikinciCihaz(a);
  const yeni = await ikinci.imzala("create", await basla(ikinci, "gecis"));
  const [meydan] = (await ikinci.sayfa.context().cookies()).filter((x) => x.name === "__Host-meydan");
  await b.sayfa.context().addCookies([meydan!]);
  assert.deepEqual(await b.post("/api/gecis/bitir", { yanit: yeni }), GECERSIZ); // B, A'nın meydanıyla
  assert.deepEqual(await ikinci.post("/api/giris/bitir", { yanit: yeni }), GECERSIZ); // kayıt yanıtı girişte
  assert.deepEqual(await ikinci.post("/api/gecis/bitir", { yanit: yeni }), TAMAM); // yerinde geçerli
});

/** Reddin tek nedeninin gevşetilen kural olduğunu gösterir: aynı yanıt o kural kalkınca doğrulanır. */
async function gevsekDogrula(uyeId: string, yanit: any, challenge: string, gevsek: { expectedOrigin?: string; requireUserVerification?: boolean }) {
  const g = (await d.webEnv.KIMLIK.prepare("SELECT * FROM gecis WHERE uye_id = ?").bind(uyeId).first<any>())!;
  const s = await verifyAuthenticationResponse({
    response: yanit,
    expectedChallenge: challenge,
    expectedOrigin: d.site,
    expectedRPID: "localhost",
    credential: { id: g.id, publicKey: b64uCoz(g.acik_anahtar), counter: g.sayac },
    ...gevsek,
  });
  assert.equal(s.verified, true);
}

test("başka origin'de atılan imza reddedilir", async () => {
  const c = await uyeAc(d, "Köken");
  const { id } = c;
  const s = await basla(c, "giris");
  await c.sayfa.goto(baska);
  const yanit = await c.imzala("get", s);
  await c.sayfa.goto(d.site);
  await gevsekDogrula(id, yanit, s.challenge, { expectedOrigin: baska });
  assert.deepEqual(await c.post("/api/giris/bitir", { yanit }), GECERSIZ);
  assert.deepEqual(await c.giris(), TAMAM);
});

test("userVerification'sız imza ve kayıt reddedilir", async () => {
  const c = await uyeAc(d, "Yüz");
  const { id } = c;
  await c.cdp.send("WebAuthn.setUserVerified", { authenticatorId: c.authenticatorId, isUserVerified: false });
  const s = await basla(c, "giris");
  const yanit = await c.imzala("get", { ...s, userVerification: "discouraged" });
  await gevsekDogrula(id, yanit, s.challenge, { requireUserVerification: false });
  assert.deepEqual(await c.post("/api/giris/bitir", { yanit }), GECERSIZ);

  const uvsiz = await ikinciCihaz(c, false); // parmak izi/yüz olmayan cihaz
  const k = await basla(uvsiz, "gecis");
  const kayit = await uvsiz.imzala("create", { ...k, authenticatorSelection: { residentKey: "discouraged", userVerification: "discouraged" } });
  const gevsek = { response: kayit, expectedChallenge: k.challenge, expectedOrigin: d.site, expectedRPID: "localhost" };
  assert.equal((await verifyRegistrationResponse({ ...gevsek, requireUserVerification: false })).verified, true);
  assert.deepEqual(await uvsiz.post("/api/gecis/bitir", { yanit: kayit }), GECERSIZ);
  await c.cdp.send("WebAuthn.setUserVerified", { authenticatorId: c.authenticatorId, isUserVerified: true });
  assert.deepEqual(await c.giris(), TAMAM);
});

test("bozuk imza, bilinmeyen passkey ve bozuk yanıt biçimi 400", async () => {
  const c = await uyeAc(d, "Bozuk");
  const { id } = c;
  const dene = async (boz: (y: any) => unknown) => c.post("/api/giris/bitir", { yanit: boz(await c.imzala("get", await basla(c, "giris"))) });
  assert.deepEqual(await dene((y) => ((y.response.signature = y.response.signature.replace(/.{8}$/, "AAAAAAAA")), y)), GECERSIZ);
  assert.deepEqual(await dene((y) => ({ ...y, id: "yok", rawId: "yok" })), GECERSIZ);
  for (const x of [null, "x", {}, { id: { a: 1 } }]) assert.deepEqual(await dene(() => x), GECERSIZ);
  for (const x of [null, {}, { id: "a", rawId: "a", type: "public-key", response: {} }]) {
    await basla(c, "gecis");
    assert.deepEqual(await c.post("/api/gecis/bitir", { yanit: x }), GECERSIZ);
  }
  assert.equal(await d.webEnv.KIMLIK.prepare("SELECT count(*) AS n FROM gecis WHERE uye_id = ?").bind(id).first("n"), 1);
});

test("oturum varken başka hesabın passkey'i kabul edilmez, oturum yerinde kalır", async () => {
  const [a, b] = [await uyeAc(d, "Sahip"), await uyeAc(d, "Başka")];
  const s = await basla(a, "giris");
  const [kendi] = (await a.get("/api/durum")).govde.gecisler;
  assert.deepEqual(s.allowCredentials.map((x: any) => x.id), [kendi.id]);
  // B'nin cihazı A'nın oturumunu taşırsa: öneri listesi silinip B'nin passkey'iyle imzalanır.
  await b.sayfa.context().addCookies(await a.sayfa.context().cookies());
  const { allowCredentials: _, ...listesiz } = await basla(b, "giris");
  assert.deepEqual(await b.post("/api/giris/bitir", { yanit: await b.imzala("get", listesiz) }), GECERSIZ);
  assert.equal((await b.get("/api/durum")).govde.ben.id, a.id);
  await b.sayfa.context().clearCookies();
  assert.equal((await basla(b, "giris")).allowCredentials, undefined);
  assert.deepEqual(await b.giris(), TAMAM); // oturumsuzken aynı passkey geçerli
});

test("passkey silme: sonuncusu kalır, başkasınınki silinemez, diğer oturumlar kapanır", async () => {
  const [a, b] = [await uyeAc(d, "Silen"), await uyeAc(d, "Komşu")];
  const vt = (s: string, ...p: unknown[]) => d.webEnv.KIMLIK.prepare(s).bind(...p);
  const ekle = (id: string, uye: string) => vt("INSERT INTO gecis VALUES (?, ?, 'x', 'x', 0, 0)", id, uye).run();
  await Promise.all([ekle("a2", a.id), ekle("a3", a.id), ekle("b2", b.id)]);
  await vt("INSERT INTO oturum (ozet, uye_id, dogrulama_ms, bitis_ms) VALUES ('kayip-telefon', ?, 0, ?)", a.id, Date.now() + 1e9).run();
  const Cookie = await a.oturumCerezi();
  const sil = async (id: unknown) => (await istek(d, "/api/gecis/sil", { govde: { id, uyeId: b.id }, basliklar: { Cookie } })).status;
  assert.equal(await sil("b2"), 400);
  assert.ok(await vt("SELECT 1 FROM gecis WHERE id = 'b2'").first());
  const s = sahteOrtam(d);
  const { pushHepsiniSil } = s.bildirim;
  s.bildirim.pushHepsiniSil = async () => Promise.reject(new Error("bildirim yok"));
  const sahteyle = async (id: string) => (await istek(d, "/api/gecis/sil", { govde: { id }, env: s.env, basliklar: { Cookie } })).status;
  assert.equal(await sahteyle("a3"), 500); // abonelik silinemedi: passkey duruyor, istek yinelenir
  s.bildirim.pushHepsiniSil = pushHepsiniSil;
  assert.equal(await sahteyle("b2"), 400);
  assert.deepEqual(s.cagrilar, []); // silinemeyecek passkey için abonelikler düşmez
  assert.equal(await sahteyle("a3"), 200);
  assert.deepEqual(s.cagrilar, [["pushHepsiniSil", a.id]]);
  assert.equal(await vt("SELECT 1 FROM oturum WHERE ozet = 'kayip-telefon'").first(), null);
  const kendi = await vt("SELECT id FROM gecis WHERE uye_id = ? AND id <> 'a2'", a.id).first<string>("id");
  assert.deepEqual((await Promise.all([sil("a2"), sil(kendi)])).sort(), [200, 400]);
  assert.equal(await vt("SELECT count(*) AS n FROM gecis WHERE uye_id = ?", a.id).first("n"), 1);
});
