// Yeni bölümlerin denetimi (cihaz onayı, authenticator, bot onayı, fotoğraf): her test kapanan bir bulgudur.
import assert from "node:assert/strict";
import { request } from "node:http";
import { after, before, test } from "node:test";
import { type Duzenek, kur } from "../tools/duzenek.ts";
import { type Cihaz, cerez, cihaz, type Hesap, istek, passkeyliCihaz, postadakiKod, tarayiciKapat, uyeAc, yeniIp } from "../workers/web/deneme.ts";
import { ozet, yeniJeton } from "../workers/web/jeton.ts";
import { sahteOrtam } from "../workers/web/sahte.ts";
import { totp } from "../workers/web/totp.ts";
import { al, esles, GONDERIM, MUHUR, post, zarfYap } from "./yardim.ts";

let d: Duzenek;
before(async () => void (d = await kur()));
after(async () => void (await Promise.all([tarayiciKapat(), d.kapat()])));

const vt = (s: string, ...p: unknown[]) => d.webEnv.KIMLIK.prepare(s).bind(...p);
const bekle = (ms: number) => new Promise((r) => setTimeout(r, ms));
const durum = async (c: Cihaz) => (await c.get("/api/durum")).govde;
const gir = async (c: Cihaz) => {
  await vt("UPDATE gecis SET sayac = 0").run();
  assert.equal((await c.giris()).durum, 200);
};
const kod = (sir: string, fark = 0) => totp(sir, Math.floor(Date.now() / 30_000) + fark);
const yanlis = async (sir: string) => {
  const dogru = await Promise.all([-2, -1, 0, 1, 2].map((f) => kod(sir, f)));
  return ["000000", "111111", "222222", "333333", "444444", "555555"].find((x) => !dogru.includes(x))!;
};
async function bagla(a: Hesap) {
  const { sir } = await post(a, "/api/authenticator/basla", {});
  await post(a, "/api/authenticator/bitir", { kod: await kod(sir, -1) });
  return sir;
}
const cerezler = async (c: Cihaz) => (await c.sayfa.context().cookies()).map((x) => `${x.name}=${x.value}`).join("; ");

test("A1 çıkarılan cihaz, gövdesi yarım bırakılmış bir yeniden doğrulamayla onaylı olarak geri giremez", async () => {
  const a = await uyeAc(d, "Sahip");
  const c = await passkeyliCihaz(d, a);
  await gir(c);
  const { id } = (await durum(a)).cihazlar.find((x: any) => !x.onayli);
  await post(a, "/api/cihaz/onayla", { id, sayi: (await durum(c)).onaySayisi });
  // Hırsızın elindeki onaylı cihaz isteği açar, gövdeyi bitirmez.
  await vt("UPDATE gecis SET sayac = 0").run();
  const govde = JSON.stringify({ yanit: await c.imzala("get", (await c.post("/api/giris/basla")).govde) });
  const adres = new URL(d.site);
  let biten!: (r: { durum: number; cerez: string }) => void;
  const yanit = new Promise<{ durum: number; cerez: string }>((r) => (biten = r));
  const r = request({ host: adres.hostname, port: adres.port, path: "/api/giris/bitir", method: "POST", headers: { Origin: d.site, "Content-Type": "application/json", Cookie: await cerezler(c), "CF-Connecting-IP": yeniIp(), "Transfer-Encoding": "chunked" } }, (y) => {
    y.resume();
    biten({ durum: y.statusCode!, cerez: (y.headers["set-cookie"] ?? []).map((x) => x.split(";")[0]).join("; ") });
  });
  r.write(govde.slice(0, 20));
  await bekle(1500);
  await post(a, "/api/cihaz/sil", { id });
  assert.equal((await c.get("/api/kisiler")).durum, 401, "çıkarma çalıştı");
  r.end(govde.slice(20));
  const y = await yanit;
  const sonra = await istek(d, "/api/kisiler", { method: "GET", basliklar: { Cookie: y.cerez } });
  assert.notEqual(sonra.status, 200, `bitir ${y.durum}, ardından /api/kisiler ${sonra.status}`);
});

test("A2 onaysız cihaz, sahibinin istek hakkını tüketip onu kilitleyemez", async () => {
  const a = await uyeAc(d, "Kilitlenen");
  const c = await passkeyliCihaz(d, a);
  await gir(c);
  const { id } = (await durum(a)).cihazlar.find((x: any) => !x.onayli);
  await c.sayfa.evaluate(() => Promise.all(Array.from({ length: 150 }, () => fetch("/api/durum").then((r) => r.status))));
  assert.deepEqual([(await a.get("/api/kisiler")).durum, (await a.post("/api/cihaz/sil", { id })).durum], [200, 200]);
});

test("A3 eşzamanlı e-posta kodu istekleri authenticator deneme sayacını sıfırlayamaz", async () => {
  const a = await uyeAc(d, "Denenen");
  const sir = await bagla(a);
  const s = sahteOrtam(d);
  let ac!: () => void, vardi!: () => void, ilk = true;
  const kapi = new Promise<void>((r) => (ac = r));
  const vardiMi = new Promise<void>((r) => (vardi = r));
  const KIMLIK = {
    batch: (x: any) => d.webEnv.KIMLIK.batch(x),
    prepare(sql: string) {
      if (!ilk || !sql.includes("SET dogrulandi = 1, deneme = 0")) return d.webEnv.KIMLIK.prepare(sql);
      ilk = false;
      return { bind: (...p: unknown[]) => ({ run: async () => (vardi(), await kapi, vt(sql, ...p).run()) }) };
    },
  } as unknown as D1Database;
  const env = { ...s.env, KIMLIK };
  const basla = await istek(d, "/api/kurtarma/authenticator", { govde: { eposta: a.eposta }, env });
  const basliklar = { Cookie: cerez(basla, "__Host-kod") };
  const k = s.postalar.find((p) => p.tur === "authenticator-kodu")!.kod;
  const yavas = istek(d, "/api/kurtarma/authenticator-kod", { govde: { kod: k }, env, basliklar });
  await vardiMi;
  assert.equal((await istek(d, "/api/kurtarma/authenticator-kod", { govde: { kod: k }, env, basliklar })).status, 200);
  const dene = async (x: string) => (await istek(d, "/api/kurtarma/authenticator-bitir", { govde: { kod: x }, env, basliklar })).status;
  const x = await yanlis(sir);
  assert.deepEqual([await dene(x), await dene(x), await dene(x), await dene(x)], [400, 400, 400, 404]);
  ac();
  await yavas;
  assert.deepEqual([await dene(x), await dene(x), await dene(x), await dene(x)], [404, 404, 404, 404], "hak bitmişti");
});

test("A4 aynı kurtarma kodunda yarışı kaybeden tarayıcı onaylı cihaz olarak kalmaz", async () => {
  const a = await uyeAc(d, "Yarışan");
  const s = sahteOrtam(d);
  const kaybeden = yeniJeton();
  let ac!: () => void, vardi!: () => void, ilk = true;
  const kapi = new Promise<void>((r) => (ac = r));
  const vardiMi = new Promise<void>((r) => (vardi = r));
  s.bildirim.pushHepsiniSil = async () => {
    if (!ilk) return;
    ilk = false;
    vardi();
    await kapi;
  };
  const gonder = (jeton: string) => istek(d, "/api/kurtarma/kod", { govde: { kod: a.kodlar[0] }, env: s.env, basliklar: { Cookie: `__Host-cihaz=${jeton}` } });
  const yavas = gonder(kaybeden);
  await vardiMi;
  assert.equal((await gonder(yeniJeton())).status, 200);
  ac();
  assert.equal((await yavas).status, 400);
  assert.equal(await vt("SELECT onayli FROM cihaz WHERE uye_id = ? AND ozet = ?", a.id, await ozet(kaybeden)).first("onayli"), null);
});

test("A5 iki eski eş varken hak devri: biri, ötekinin çocuğa yazdığı mektubu ikinci hesabıyla okuyamaz", async () => {
  await d.saat(GONDERIM);
  const [a, eski1, eski2, sahte] = [await uyeAc(d, "Acan"), await uyeAc(d, "Eskibir"), await uyeAc(d, "Eskiiki"), await uyeAc(d, "Sahte")];
  const esiKaldir = async () => post(a, "/api/kisi/kaldir", { id: (await al(a, "/api/kisiler")).kisiler.find((k) => k.iliski === "es")!.id });
  const { kisi: yer } = await post(a, "/api/kisi/ileride", { ad: "Cocuk", iliski: "cocuk", ben: "baba", dogumTarihi: null });
  await esles(a, eski1, "es", "es");
  const { kisi: k1 } = await post(eski1, "/api/kisi/esten-ekle", { hedefId: yer.hedefId, ben: "anne" });
  await esiKaldir();
  await esles(a, eski2, "es", "es");
  const { kisi: k2 } = await post(eski2, "/api/kisi/esten-ekle", { hedefId: yer.hedefId, ben: "anne" });
  await esiKaldir();
  const zarf = await zarfYap(eski2, [k2], "2044-06-15", { metin: "eskiiki'nin sirri", imza: "" });
  await post(eski2, "/api/mektup/gonder", { zarf });
  await d.saat(MUHUR);
  await d.cron();
  assert.equal((await eski1.post("/api/esles/olustur", { iliski: "cocuk", ben: "anne", kisiId: k1.id })).durum, 400, "devirden önce bağlayamaz");
  assert.equal((await a.post("/api/kisi/kaldir", { id: yer.id })).durum, 400, "iki eski eş varken kayıt kaldırılmaz");
  const o = await eski1.post("/api/esles/olustur", { iliski: "cocuk", ben: "anne", kisiId: k1.id });
  if (o.durum === 200) {
    const { dogrulama } = await post(sahte, "/api/esles/kabul", { kod: o.govde.jeton, ben: null });
    await post(eski1, "/api/esles/onayla", { id: o.govde.id, dogrulama });
  }
  await d.saat("2044-06-15T10:00:00+03:00");
  const r = await sahte.post("/api/mektup/ac", { mektupId: zarf.mektupId });
  await d.saat(null);
  assert.deepEqual([r.durum, r.govde.icerik?.metin], [404, undefined]);
});

test("A6 bağlı authenticator yokken kaldırma ucu posta yollamaz (sınırsız posta üretilemez)", async () => {
  const a = await uyeAc(d, "Selci");
  for (let i = 0; i < 40; i++) await post(a, "/api/authenticator/sil", {});
  await bekle(1000);
  const n = (await d.posta()).filter((p) => p.kime === a.eposta && p.konu.includes("authenticator")).length;
  assert.equal(n, 0);
});

test("A7 oturum açık diye posta yollatan uçlarda bot onayı atlanmaz", async () => {
  const a = await uyeAc(d, "Botlu");
  const env = { ...sahteOrtam(d).env, TURNSTILE_ACIK: "site", TURNSTILE_GIZLI: "gizli" };
  const basliklar = { Cookie: await a.oturumCerezi() };
  const r = [];
  for (const yol of ["/api/kayit/eposta", "/api/kurtarma/eposta", "/api/kurtarma/authenticator"]) r.push((await istek(d, yol, { govde: { eposta: "kurban@deneme.example" }, env, basliklar })).status);
  assert.deepEqual(r, [403, 403, 403]);
});

test("A8 sahibi 'iptal et' uyarısına uyunca authenticator ile kurtarma da düşer", async () => {
  const a = await uyeAc(d, "Uyarılan");
  const sir = await bagla(a);
  const c = await cihaz(d);
  await post(c, "/api/kurtarma/authenticator", { eposta: a.eposta });
  await post(c, "/api/kurtarma/authenticator-kod", { kod: await postadakiKod(d, a.eposta, 2) });
  const { kurtarmaBekliyor } = await durum(a);
  await gir(a);
  await post(a, "/api/kurtarma/iptal", {});
  const r = await c.post("/api/kurtarma/authenticator-bitir", { kod: await kod(sir) });
  assert.deepEqual([kurtarmaBekliyor, r.durum === 200], [true, false]);
});

test("A10 küçük dosyada çok büyük boyut yazan JPEG kabul edilmez", async () => {
  const a = await uyeAc(d, "Fotoğraf");
  const b64: string = await a.sayfa.evaluate(() => {
    const c = Object.assign((globalThis as any).document.createElement("canvas"), { width: 8, height: 8 });
    c.getContext("2d")!.fillRect(0, 0, 8, 8);
    return c.toDataURL("image/jpeg").split(",")[1]!;
  });
  const j = Buffer.from(b64, "base64");
  const sof = j.indexOf(Buffer.from([0xff, 0xc0]));
  j.writeUInt16BE(8000, sof + 5);
  j.writeUInt16BE(8000, sof + 7);
  const r = await a.post("/api/foto", { foto: j.toString("base64") });
  const acilan = await a.sayfa.evaluate(
    (x) => (globalThis as any).createImageBitmap(new Blob([Uint8Array.from(atob(x), (c) => c.charCodeAt(0))], { type: "image/jpeg" })).then((i: any) => `${i.width}x${i.height}`, (e: unknown) => String(e)),
    j.toString("base64"),
  );
  assert.equal(r.durum, 400, `dosya ${j.length} bayt, tarayıcıda ${acilan}`);
});

// ---- Düzeltmelerin yeniden denetimi

test("B1 çıkarılan cihazın gördüğü bekleyen authenticator sırrı sahibine yeniden verilmez", async () => {
  const a = await uyeAc(d, "Sahip");
  const c = await passkeyliCihaz(d, a);
  await gir(c);
  const { id } = (await durum(a)).cihazlar.find((x: any) => !x.onayli);
  await post(a, "/api/cihaz/onayla", { id, sayi: (await durum(c)).onaySayisi });
  const { sir: hirsizinki } = await post(c, "/api/authenticator/basla", {});
  await post(a, "/api/cihaz/sil", { id });
  const yeni = await cihaz(d);
  await post(yeni, "/api/kurtarma/kod", { kod: a.kodlar[0]! });
  assert.notEqual((await post(yeni, "/api/authenticator/basla", {})).sir, hirsizinki);
});

test("B2 onaysız cihazın girişleri 'kurtarma ile girildi' postasını susturamaz", async () => {
  const a = await uyeAc(d, "Susturulan");
  const c = await passkeyliCihaz(d, a);
  for (let i = 0; i < 20; i++) {
    await c.sayfa.context().clearCookies();
    await gir(c);
  }
  await new Promise((r) => setTimeout(r, 1000));
  await post(await cihaz(d), "/api/kurtarma/kod", { kod: a.kodlar[0]! });
  await new Promise((r) => setTimeout(r, 1500));
  const konular = (await d.posta()).filter((p) => p.kime === a.eposta).map((p) => p.konu);
  assert.ok(konular.some((k) => k.includes("kurtarma ile girildi")), `yeni cihaz postası: ${konular.filter((k) => k.includes("yeni bir cihazdan")).length}`);
});

test("B3 boyut denetimi, tarayıcının başka okuduğu JPEG ile aşılamaz", async () => {
  const a = await uyeAc(d, "Fotoğraf");
  const b64: string = await a.sayfa.evaluate(() => Object.assign((globalThis as any).document.createElement("canvas"), { width: 8, height: 8 }).toDataURL("image/jpeg").split(",")[1]!);
  const j = Buffer.from(b64, "base64");
  const sof = j.indexOf(Buffer.from([0xff, 0xc0]));
  j.writeUInt16BE(8000, sof + 5);
  j.writeUInt16BE(8000, sof + 7);
  // FF FF 01: tarayıcı dolgu + boş işaret sayar, denetim 511 baytlık bölüm sanıp yorumun içindeki sahte SOF'a atlar.
  const yorum = Buffer.alloc(540 - 5);
  yorum.set([0xff, 0xfe, (yorum.length - 2) >> 8, (yorum.length - 2) & 255]);
  yorum.set([0xff, 0xc0, 0, 11, 8, 1, 0, 1, 0], 515 - 5);
  const foto = Buffer.concat([j.subarray(0, 2), Buffer.from([0xff, 0xff, 0x01]), yorum, j.subarray(2)]).toString("base64");
  const r = await a.post("/api/foto", { foto });
  const acilan = await a.sayfa.evaluate(
    (x) => (globalThis as any).createImageBitmap(new Blob([Uint8Array.from(atob(x), (c) => c.charCodeAt(0))], { type: "image/jpeg" })).then((i: any) => `${i.width}x${i.height}`, (e: unknown) => String(e)),
    foto,
  );
  assert.equal(r.durum, 400, `tarayıcıda ${acilan}`);
});
