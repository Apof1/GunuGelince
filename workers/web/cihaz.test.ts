// Yeni cihaz onayı: passkey bulutla başka cihaza geçse bile eski cihaz onaylamadan hiçbir şey görünmez.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Duzenek, kur } from "../../tools/duzenek.ts";
import { cerez, type Cihaz, cihaz, dokum, type Hesap, istek, passkeyliCihaz, tarayiciKapat, uyeAc } from "./deneme.ts";
import { sahteOrtam } from "./sahte.ts";
import { GET, POST } from "./uclar.ts";

let d: Duzenek;
before(async () => void (d = await kur()));
after(async () => void (await Promise.all([tarayiciKapat(), d.kapat()])));

const vt = (s: string, ...p: unknown[]) => d.webEnv.KIMLIK.prepare(s).bind(...p);
const gir = async (c: Cihaz) => {
  await vt("UPDATE gecis SET sayac = 0").run(); // bulutla eşlenen passkey sayaç taşımaz, sanal doğrulayıcı taşır
  assert.equal((await c.giris()).durum, 200);
};
const durum = async (c: Cihaz) => (await c.get("/api/durum")).govde;
const bekleyen = async (a: Hesap) => (await durum(a)).cihazlar.find((x: any) => !x.onayli);
const baska = (sayi: string) => String((Number(sayi) + 1) % 1_000_000).padStart(6, "0");
const postaVar = async (a: Hesap) => {
  for (let i = 0; i < 60; i++) {
    if ((await d.posta()).some((p) => p.kime === a.eposta && p.konu.includes("yeni bir cihazdan"))) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
};

test("onaylanmamış cihaz hiçbir uca giremez; doğru sayıyla onaylanınca girer", async () => {
  const a = await uyeAc(d, "Eski");
  const c = await passkeyliCihaz(d, a);
  await gir(c);
  const { girisli, onaySayisi, botAnahtari: _, ...fazla } = await durum(c);
  assert.deepEqual([girisli, fazla], [false, {}]);
  assert.match(onaySayisi, /^\d{6}$/);
  assert.equal((await durum(c)).onaySayisi, onaySayisi, "sayfa yenilenince sayı değişmez");
  const kapali = [
    ...Object.entries(POST).filter(([y, u]) => u.kapi !== "acik" && y !== "/api/cikis").map(([y]) => c.post(y, { id: "x" })),
    ...Object.entries(GET).filter(([, u]) => u.kapi !== "acik").map(([y]) => c.get(y)),
  ];
  for (const r of await Promise.all(kapali)) assert.deepEqual(r, { durum: 403, govde: { hata: "cihaz-onayi" } });
  assert.ok(await postaVar(a), "sahibine haber gider");
  assert.ok(!(await dokum(d)).includes(onaySayisi), "sayı veritabanında düz durmaz");

  const { id } = await bekleyen(a);
  assert.equal((await a.post("/api/cihaz/onayla", { id, sayi: baska(onaySayisi) })).durum, 400);
  assert.equal((await durum(c)).girisli, false);
  assert.equal((await a.post("/api/cihaz/onayla", { id, sayi: onaySayisi })).durum, 200);
  assert.equal((await durum(c)).girisli, true);
  await c.post("/api/cikis");
  await gir(c);
  assert.equal((await durum(c)).girisli, true, "onaylı cihaza bir daha sorulmaz");
});

test("cihaz kendini ya da başkasınınkini onaylayamaz; yeniden giriş onayın yerine geçmez", async () => {
  const [a, b] = [await uyeAc(d, "Sahip"), await uyeAc(d, "Yabancı")];
  const c = await passkeyliCihaz(d, a);
  await gir(c);
  const { id } = await bekleyen(a);
  const sayi = (await durum(c)).onaySayisi;
  assert.equal((await c.post("/api/cihaz/onayla", { id, sayi })).durum, 403);
  assert.equal((await b.post("/api/cihaz/onayla", { id, sayi })).durum, 404);
  assert.equal((await b.post("/api/cihaz/sil", { id })).durum, 404);
  await gir(c);
  await c.post("/api/cikis");
  await gir(c);
  assert.equal((await durum(c)).girisli, false);
});

test("üç yanlış sayı isteği düşürür, eşzamanlı denemeler sınırı aşamaz; reddedilen cihazın oturumu biter", async () => {
  const a = await uyeAc(d, "Dikkatli");
  const c = await passkeyliCihaz(d, a);
  await gir(c);
  const { id } = await bekleyen(a);
  const sayi = (await durum(c)).onaySayisi;
  const r = await Promise.all(Array.from({ length: 6 }, () => a.post("/api/cihaz/onayla", { id, sayi: baska(sayi) })));
  assert.equal(r.filter((x) => x.durum === 400).length, 3);
  assert.equal((await a.post("/api/cihaz/onayla", { id, sayi })).durum, 404);
  assert.deepEqual(await durum(c), { girisli: false, onaySayisi: null, botAnahtari: null });
  await gir(c);
  const yeni = await bekleyen(a);
  assert.equal((await a.post("/api/cihaz/sil", { id: yeni.id })).durum, 200);
  assert.deepEqual(await durum(c), { girisli: false, onaySayisi: null, botAnahtari: null });
});

test("eski cihaz uzaktan çıkarılır ve yeniden onay ister; kullanılan cihaz kendini çıkaramaz", async () => {
  const a = await uyeAc(d, "Taşınan");
  const c = await passkeyliCihaz(d, a);
  await gir(c);
  await a.post("/api/cihaz/onayla", { id: (await bekleyen(a)).id, sayi: (await durum(c)).onaySayisi });
  const liste = (await durum(a)).cihazlar;
  assert.equal((await a.post("/api/cihaz/sil", { id: liste.find((x: any) => x.bu).id })).durum, 400);
  assert.equal((await a.post("/api/cihaz/sil", { id: liste.find((x: any) => !x.bu).id })).durum, 200);
  assert.equal((await c.get("/api/kisiler")).durum, 401);
  await gir(c);
  assert.equal((await durum(c)).girisli, false);
});

test("kurtarma koduyla giren onaysız geçer, ama eski cihazların hepsi yeniden onay ister", async () => {
  const a = await uyeAc(d, "Kaybeden");
  const c = await cihaz(d);
  assert.equal((await c.post("/api/kurtarma/kod", { kod: a.kodlar[0] })).durum, 200);
  assert.equal((await durum(c)).girisli, true);
  await gir(a);
  assert.equal((await durum(a)).girisli, false, "kayıp telefon passkey'i taşısa da giremez");
});

test("onaysız cihazın girişi, sahibinin e-postayla kurtarmasını iptal etmez", async () => {
  const a = await uyeAc(d, "Kurtaran");
  const c = await passkeyliCihaz(d, a);
  await vt("INSERT INTO kurtarma_istegi VALUES ('k', ?, 0, ?)", a.id, Date.now() + 1e9).run();
  await gir(c);
  assert.ok(await vt("SELECT 1 FROM kurtarma_istegi WHERE uye_id = ?", a.id).first());
  await gir(a);
  assert.equal(await vt("SELECT 1 FROM kurtarma_istegi WHERE uye_id = ?", a.id).first(), null);
});

test("400 gündür hiçbir cihazdan girilmediyse yıllar sonra dönen kapıda kalmaz, haber yine gider", async () => {
  const a = await uyeAc(d, "Yıllar Sonra");
  const c = await passkeyliCihaz(d, a);
  await vt("UPDATE cihaz SET son_ms = ? WHERE uye_id = ?", Date.now() - 401 * 86_400_000, a.id).run();
  await gir(c);
  assert.equal((await durum(c)).girisli, true);
  assert.ok(await postaVar(a));
});

test("süresi geçen onay isteği işe yaramaz", async () => {
  const a = await uyeAc(d, "Geciken");
  const c = await passkeyliCihaz(d, a);
  await gir(c);
  const { id } = await bekleyen(a);
  const sayi = (await durum(c)).onaySayisi;
  await vt("UPDATE cihaz SET son_ms = son_ms - 3700000 WHERE id = ?", id).run();
  assert.equal(await bekleyen(a), undefined);
  assert.equal((await a.post("/api/cihaz/onayla", { id, sayi })).durum, 404);
});

test("onay bekleyen cihaz yeniden denerse bildirim yine gider, posta bir kez; Android telefon adıyla görünür", async () => {
  const a = await uyeAc(d, "Kaçıran");
  const c = await passkeyliCihaz(d, a);
  const { env, cagrilar, postalar } = sahteOrtam(d);
  let cihazCerezi = "";
  for (const kacinci of [1, 2]) {
    await vt("UPDATE gecis SET sayac = 0").run();
    const yanit = await c.imzala("get", (await c.post("/api/giris/basla")).govde);
    const meydan = (await c.sayfa.context().cookies()).find((x) => x.name === "__Host-meydan")!.value;
    const basliklar = { Cookie: `__Host-meydan=${meydan}; ${cihazCerezi}`, "User-Agent": "Mozilla/5.0 (Linux; Android 10; K) Chrome/143.0 Mobile" };
    const r = await istek(d, "/api/giris/bitir", { govde: { yanit }, env, basliklar });
    assert.equal(r.status, 200);
    cihazCerezi = cerez(r, "__Host-cihaz");
    assert.deepEqual([cagrilar.filter(([ad]) => ad === "yeniCihaz").length, postalar.length], [kacinci, 1]);
  }
  assert.equal((await bekleyen(a)).ad, "Android");
});
