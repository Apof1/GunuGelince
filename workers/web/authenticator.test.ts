// Cihazını ve kurtarma kodlarını yitiren: e-posta -> oraya giden kod -> authenticator kodu.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Duzenek, kur } from "../../tools/duzenek.ts";
import { type Cihaz, cihaz, dokum, type Hesap, postadakiKod, tarayiciKapat, uyeAc } from "./deneme.ts";
import { totp } from "./totp.ts";

let d: Duzenek;
before(async () => void (d = await kur()));
after(async () => void (await Promise.all([tarayiciKapat(), d.kapat()])));

const vt = (s: string, ...p: unknown[]) => d.webEnv.KIMLIK.prepare(s).bind(...p);
const kod = (sir: string, fark = 0) => totp(sir, Math.floor(Date.now() / 30_000) + fark);
const yanlis = async (sir: string) => {
  const dogru = await Promise.all([-2, -1, 0, 1, 2].map((f) => kod(sir, f)));
  return ["000000", "111111", "222222", "333333", "444444", "555555"].find((x) => !dogru.includes(x))!;
};
const durum = async (c: Cihaz) => (await c.get("/api/durum")).govde;
const tamam = async (c: Cihaz, yol: string, govde = {}) => {
  const r = await c.post(yol, govde);
  assert.equal(r.durum, 200, `${yol}: ${JSON.stringify(r.govde)}`);
  return r.govde;
};
async function bagla(a: Hesap): Promise<string> {
  const { sir } = await tamam(a, "/api/authenticator/basla");
  assert.equal((await a.post("/api/authenticator/bitir", { kod: await yanlis(sir) })).durum, 400);
  assert.equal((await durum(a)).authenticator, false, "doğru kod yazılana kadar bağlı sayılmaz");
  await tamam(a, "/api/authenticator/bitir", { kod: await kod(sir, -1) });
  assert.equal((await durum(a)).authenticator, true);
  return sir;
}
/** Yeni cihazda e-posta kodu aşamasını geçer. kacinci: o adrese giden kaçıncı kodlu posta (ilki kayıt). */
async function epostaAsamasi(a: Hesap, kacinci = 2): Promise<Cihaz> {
  const c = await cihaz(d);
  await tamam(c, "/api/kurtarma/authenticator", { eposta: a.eposta });
  await tamam(c, "/api/kurtarma/authenticator-kod", { kod: await postadakiKod(d, a.eposta, kacinci) });
  return c;
}

test("e-posta kodu + authenticator kodu hemen girdirir, yeni anahtar eklenir, eski cihaz düşer", async () => {
  const a = await uyeAc(d, "Kaybeden");
  const sir = await bagla(a);
  const c = await epostaAsamasi(a);
  assert.equal((await durum(c)).girisli, false, "e-posta kodu tek başına yetmez");
  await tamam(c, "/api/kurtarma/authenticator-bitir", { kod: await kod(sir) });
  assert.equal((await durum(c)).ben.id, a.id);
  await vt("UPDATE oturum SET dogrulama_ms = 0").run();
  await tamam(c, "/api/gecis/bitir", { yanit: await c.imzala("create", await tamam(c, "/api/gecis/basla")) });
  assert.equal((await a.get("/api/kisiler")).durum, 401);
  await a.giris();
  assert.equal((await durum(a)).girisli, false, "kayıp cihaz yeniden onay ister");
});

test("authenticator kodu e-posta kodu olmadan, başka çerezle ya da ikinci kez geçmez", async () => {
  const a = await uyeAc(d, "Sıralı");
  const sir = await bagla(a);
  const c = await cihaz(d);
  await tamam(c, "/api/kurtarma/authenticator", { eposta: a.eposta });
  assert.equal((await c.post("/api/kurtarma/authenticator-bitir", { kod: await kod(sir) })).durum, 404);
  await tamam(c, "/api/kurtarma/authenticator-kod", { kod: await postadakiKod(d, a.eposta, 2) });
  assert.equal((await (await cihaz(d)).post("/api/kurtarma/authenticator-bitir", { kod: await kod(sir) })).durum, 404);
  const k = await kod(sir);
  const c2 = await epostaAsamasi(a, 3);
  const r = await Promise.all([c, c2].map((x) => x.post("/api/kurtarma/authenticator-bitir", { kod: k })));
  assert.equal(r.filter((x) => x.durum === 200).length, 1, "aynı kod yalnızca bir kez"); // kaybeden 400 ya da 404: kazanan öteki kurtarmaları düşürür
});

test("üç yanlış authenticator kodunda e-posta adımı da biter, eşzamanlı denemeler sınırı aşamaz", async () => {
  const a = await uyeAc(d, "Denenen");
  const sir = await bagla(a);
  const c = await epostaAsamasi(a);
  const x = await yanlis(sir);
  const r = await Promise.all(Array.from({ length: 6 }, () => c.post("/api/kurtarma/authenticator-bitir", { kod: x })));
  assert.deepEqual(r.map((y) => y.durum).sort(), [400, 400, 400, 404, 404, 404]);
  assert.equal((await c.post("/api/kurtarma/authenticator-bitir", { kod: await kod(sir) })).durum, 404);
});

test("hesabı ya da authenticator'ı olmayan adres aynı yanıtı alır, posta gitmez; kaldırınca yol kapanır", async () => {
  const [bagsiz, a] = [await uyeAc(d, "Bağsız"), await uyeAc(d, "Kaldıran")];
  await bagla(a);
  const c = await cihaz(d);
  const yanitlar = [];
  for (const eposta of [a.eposta, bagsiz.eposta, "hic-yok@deneme.example"]) yanitlar.push(await c.post("/api/kurtarma/authenticator", { eposta }));
  assert.deepEqual(yanitlar[1], yanitlar[0]);
  assert.deepEqual(yanitlar[2], yanitlar[0]);
  await postadakiKod(d, a.eposta, 2);
  const onayKodlari = async (kime: string) => (await d.posta()).filter((p) => p.kime === kime && p.metin.includes("Onay kodun")).length;
  assert.deepEqual([await onayKodlari(a.eposta), await onayKodlari(bagsiz.eposta), await onayKodlari("hic-yok@deneme.example")], [1, 0, 0]);
  await tamam(a, "/api/authenticator/sil");
  assert.equal((await durum(a)).authenticator, false);
  await tamam(c, "/api/kurtarma/authenticator", { eposta: a.eposta });
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(await onayKodlari(a.eposta), 1);
});

test("kurulum yarım kalırsa eski uygulama çalışmayı sürdürür; sır günlükte yok, e-posta kodu kayıt için kullanılamaz", async () => {
  const a = await uyeAc(d, "Değiştiren");
  const eski = await bagla(a);
  const { sir } = await tamam(a, "/api/authenticator/basla");
  const c = await epostaAsamasi(a);
  assert.equal((await c.post("/api/kayit/basla", { ad: "x" })).durum, 400);
  await tamam(c, "/api/kurtarma/authenticator-bitir", { kod: await kod(eski) });
  const g = d.gunluk();
  assert.ok(!g.includes(eski) && !g.includes(sir));
  assert.ok((await dokum(d)).includes(eski), "bilinen sınır: sır veritabanında durur, o yüzden tek başına girdirmez");
});
