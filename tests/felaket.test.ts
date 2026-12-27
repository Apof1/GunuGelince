// Cloudflare ve veritabanı yok oldu: elde yalnızca R2 yedeği, kâğıt ve kurtar.html var. Ağ kapalı, dosya file:// ile açılır.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { getPlatformProxy } from "wrangler";
import { adOku, b64u, b64uCoz } from "../shared/bicim.ts";
import { DOGACAK_COCUK_ADI } from "../shared/iliski.ts";
import { kagidaYaz, zarfla } from "../shared/kripto.ts";
import { denemeAnahtari, kur } from "../tools/duzenek.ts";
import { tarayiciKapat, uyeAc } from "../workers/web/deneme.ts";
import { al, esles, GONDERIM, MUHUR, post, YAZILIS, zarfYap } from "./yardim.ts";

const d = await kur();
const tarayici = await chromium.launch({ channel: "msedge" });
const klasor = mkdtempSync(join(tmpdir(), "felaket-"));
after(async () => {
  await Promise.all([tarayici.close(), tarayiciKapat()]);
  await d.kapat();
  rmSync(klasor, { recursive: true, force: true });
});

const ICERIK = { metin: 'Canım kızım,\n\n"ğüşıöç İĞÜŞÖÇ" 👶🏻 <img src=x onerror=alert(1)> <b>düz metin</b>', imza: "Baban" };

const { MEKTUPLAR, YEDEK } = d.kasaEnv;
/** Kasanın veritabanı tamamen gider: bütün tablolar ve tetikleyiciler. Dönen işlev boş şemayı (göçlerin aynısını) yeniden kurar. */
async function veritabaniniSil() {
  const sema = async () => (await MEKTUPLAR.prepare("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'").all<{ type: string; name: string; sql: string }>()).results;
  const eski = await sema();
  for (const tur of ["trigger", "table"]) for (const x of eski.filter((x) => x.type === tur)) await MEKTUPLAR.prepare(`DROP ${tur} ${x.name}`).run();
  assert.deepEqual(await sema(), []);
  return () => MEKTUPLAR.batch(eski.map((x) => MEKTUPLAR.prepare(x.sql)));
}

test("D1 silinir; R2 yedeği + kâğıt ile mektup kurtar.html'de açılır", async () => {
  const { KASA } = d.webEnv;
  await d.saat(GONDERIM);
  const { kasaAcik } = await KASA.acikAnahtar();
  const yazanId = randomUUID() as string;
  for (const [acilis, icerik] of [["2044-12-25", ICERIK], ["2060-01-01", { metin: "Bu daha kapalı", imza: "" }]] as const) {
    const z = await zarfla({ mektupId: randomUUID(), yazanId, yazanAd: "Kerem Işık", acilis, yazilis: YAZILIS, okurlar: [{ kimlik: yazanId, yazan: "kendim", bildir: false }] }, icerik, kasaAcik);
    assert.equal((await KASA.gonder(yazanId, z)).tamam, true);
  }
  await d.saat(MUHUR);
  await d.cron();

  const semayiKur = await veritabaniniSil();
  const { objects } = await YEDEK.list();
  assert.equal(objects.length, 2);
  const dosyalar = await Promise.all(
    objects.map(async (o, i) => {
      const dosya = join(klasor, `${i}.json`);
      writeFileSync(dosya, await (await YEDEK.get(o.key))!.text());
      return dosya;
    }),
  );
  const bozuk = join(klasor, "bozuk.json");
  writeFileSync(bozuk, "{ yarım kal");

  const baglam = await tarayici.newContext({ offline: true });
  const istekler: string[] = [];
  baglam.on("request", (r) => void (/^(file|data):/.test(r.url()) || istekler.push(r.url())));
  const s = await baglam.newPage();
  const hatalar: string[] = [];
  s.on("pageerror", (e) => hatalar.push(e.message));
  s.on("console", (m) => m.type() === "error" && hatalar.push(m.text()));
  s.on("dialog", (x) => (hatalar.push("mektup HTML olarak çalıştı"), x.dismiss()));
  const kart = (metin: string) => s.locator("#liste > li", { hasText: metin });
  const ac = async (tarih: string, kagit: string) => {
    await s.clock.setFixedTime(new Date(tarih));
    await s.goto(pathToFileURL("tools/kurtar/kurtar.html").href);
    await s.fill("#kagit", kagit);
    await s.setInputFiles("#dosyalar", [...dosyalar, bozuk]);
    await kart("Açılacağı gün").nth(1).waitFor();
  };
  const kagit = await kagidaYaz(d.kasaAnahtari);

  await ac("2044-12-24T23:59:59+03:00", kagit);
  assert.equal(await s.locator("#liste button").count(), 0, "günü gelmeyen için düğme yok");
  assert.match(await kart("25 Aralık 2044").innerText(), /Kerem Işık[\s\S]*Günü gelmedi\. 25 Aralık 2044 gününden önce açılmaz/);
  assert.match(await kart("bozuk.json").innerText(), /yedeği değil ya da bozuk/);

  const dugme = kart("25 Aralık 2044").getByRole("button");
  const hata = kart("25 Aralık 2044").getByRole("alert");
  await ac("2044-12-25T00:00:00+03:00", `${kagit.slice(0, -1)}${kagit.endsWith("0") ? "1" : "0"}`);
  await dugme.click();
  await hata.filter({ hasText: "yazım hatası" }).waitFor();
  await s.fill("#kagit", await kagidaYaz(await denemeAnahtari()));
  await dugme.click();
  await hata.filter({ hasText: "başka bir anahtarın kâğıdı" }).waitFor();

  await s.fill("#kagit", kagit.toLowerCase().replaceAll(" ", "\n"));
  await dugme.click();
  const mektup = s.locator(".mektup");
  await mektup.waitFor();
  assert.equal(await mektup.count(), 1, "2060 mektubu kapalı kaldı");
  assert.equal(await mektup.textContent(), ICERIK.metin);
  assert.equal(await s.locator(".imza-okuma").textContent(), ICERIK.imza);
  assert.equal(await s.locator(".mektup *").count(), 0, "düz metin, HTML değil");
  assert.deepEqual(hatalar, []);

  // Ağ açıkken de sayfa dışarı çıkamaz: CSP.
  await baglam.setOffline(false);
  assert.equal(await s.evaluate(async (site) => fetch(site).then(() => "gitti", () => "engellendi"), d.site), "engellendi");
  assert.ok(hatalar.some((h) => /Content Security Policy/.test(h)));
  assert.deepEqual(istekler, []);
  await semayiKur();
});

test("bugünkü ad kuralına uymayan eski zarf kurtar.html'de açılır", async () => {
  const kasa = await denemeAnahtari();
  const ad = "Ali/Veli <ali@ornek.example>: 1";
  assert.equal(adOku(ad), null, "yeni mektupta bu ad kabul edilmez");
  const yazanId = randomUUID() as string;
  const kasaAcik = b64u(new Uint8Array([4, ...b64uCoz(kasa.x!), ...b64uCoz(kasa.y!)]));
  const z = await zarfla({ mektupId: randomUUID(), yazanId, yazanAd: ad, acilis: "2026-12-26", yazilis: YAZILIS, okurlar: [{ kimlik: yazanId, yazan: "kendim", bildir: false }] }, ICERIK, kasaAcik);
  const s = await tarayici.newPage();
  await s.clock.setFixedTime(new Date("2060-01-01T12:00:00+03:00"));
  await s.goto(pathToFileURL("tools/kurtar/kurtar.html").href);
  await s.fill("#kagit", await kagidaYaz(kasa));
  await s.setInputFiles("#dosyalar", { name: "eski.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(z)) });
  await s.getByRole("button", { name: "Mektubu aç" }).click();
  assert.equal(await s.locator(".mektup").textContent(), ICERIK.metin);
  assert.equal(await s.locator("#liste h2").textContent(), `Yazan: ${ad}`);
});

test("D1 silinir, yedekten geri yüklenir: mektup uygulamadan günü gelince açılır, sonradan bağlanan çocuk da görür, oynanmış yedek açılmaz", async () => {
  await d.saat(GONDERIM);
  const baba = await uyeAc(d, "Kerem");
  const { kisi: cocuk } = await post(baba, "/api/kisi/ileride", { ad: DOGACAK_COCUK_ADI, iliski: "cocuk", ben: "baba", dogumTarihi: null });
  const kizi = await uyeAc(d, "Duru");
  await esles(baba, kizi, "cocuk", "baba", cocuk.id);
  const yaz = async () => {
    const zarf = await zarfYap(baba, [cocuk], "2044-12-25", { metin: "Düzeltilecek", imza: "" });
    await post(baba, "/api/mektup/gonder", { zarf });
    return zarf.mektupId;
  };
  const [iyi, bozuk, tarihli, zamanli, damgali, sahte] = [await yaz(), await yaz(), await yaz(), await yaz(), await yaz(), await yaz()];
  // İlk mektup sonradan düzeltilir: satırın eski hâli, geri dönülen anda takılı kalmış gibi yeniden konacak.
  const eskiSatir = (await MEKTUPLAR.prepare("SELECT * FROM bekleyen WHERE id = ?").bind(iyi).first())!;
  await post(baba, "/api/mektup/bekleyen/degistir", { zarf: await zarfYap(baba, [cocuk], "2044-12-25", ICERIK, { mektupId: iyi }) });
  await d.saat(MUHUR);
  await d.cron();
  const listesi = async (h = baba) => (await al(h, "/api/mektup/listele")).mektuplar;
  const iyisi = async () => Promise.all([baba, kizi].map(async (h) => (await listesi(h)).filter((m) => m.mektupId === iyi)));
  const once = await iyisi();
  assert.deepEqual(once.map((x) => x[0]?.yazan), ["kendim", "baba"]);
  assert.equal((await listesi()).length, 6);

  const yedek = join(klasor, "geri");
  mkdirSync(yedek);
  const oynamalar: Record<string, (z: any) => unknown> = {
    [bozuk]: (z) => ({ ...z, sifre: (z.sifre[0] === "A" ? "B" : "A") + z.sifre.slice(1) }),
    [tarihli]: (z) => ({ ...z, acilis: "2027-01-01" }),
    [zamanli]: (z) => ({ ...z, muhurMs: z.muhurMs + 1 }),
    [damgali]: (z) => ({ ...z, damga: (z.damga[0] === "A" ? "B" : "A") + z.damga.slice(1) }),
    // Açık anahtarı bilen biri baştan yazmış: şifresi doğru, damgası eskisinin.
    [sahte]: async (z) => ({ ...z, ...(await zarfla(z, { metin: "Bunu ben yazmadım", imza: "" }, z.kasaAcik)) }),
  };
  for (const { key } of (await YEDEK.list({ prefix: `mektuplar/${baba.id}/` })).objects) {
    const z = JSON.parse(await (await YEDEK.get(key))!.text());
    writeFileSync(join(yedek, `${z.mektupId}.json`), JSON.stringify((await oynamalar[z.mektupId]?.(z)) ?? z));
  }
  // Kimlik veritabanı duruyor: araç onu wrangler'ın yerel deposundan okuyabilsin diye oraya kopyalanır.
  const depo = join(klasor, "depo");
  const p = await getPlatformProxy<{ KIMLIK: D1Database }>({ configPath: "workers/web/wrangler.jsonc", persist: { path: join(depo, "v3") }, envFiles: [] });
  await p.env.KIMLIK.prepare("CREATE TABLE uye (id, eposta)").run();
  for (const u of (await d.webEnv.KIMLIK.prepare("SELECT id, eposta FROM uye").all<{ id: string; eposta: string }>()).results) await p.env.KIMLIK.prepare("INSERT INTO uye VALUES (?, ?)").bind(u.id, u.eposta).run();
  await p.dispose();
  const cikti = execFileSync(process.execPath, ["tools/kurtar/geri-yukle.ts", yedek, "--local", "--persist-to", depo], { encoding: "utf8" });
  assert.match(cikti, /^6 mektup, 2 adres yazıldı, 0 dosya atlandı/);

  await (await veritabaniniSil())();
  await d.saat(MUHUR);
  assert.deepEqual(await listesi(), []);
  await MEKTUPLAR.prepare(`INSERT INTO bekleyen (${Object.keys(eskiSatir).join()}) VALUES (${Object.keys(eskiSatir).map(() => "?").join()})`).bind(...Object.values({ ...eskiSatir, muhurleniyor: 1 })).run();
  const ifadeler = readFileSync(join(yedek, "geri-yukle.sql"), "utf8").trim().split("\n");
  for (let i = 0; i < 2; i++) await MEKTUPLAR.batch(ifadeler.map((x) => MEKTUPLAR.prepare(x))); // ikinci uygulama zararsız
  await d.cron();
  for (const [tablo, n] of [["mektup", 1], ["onarim", 0], ["bekleyen", 0]] as const) assert.equal(await MEKTUPLAR.prepare(`SELECT count(*) AS n FROM ${tablo}`).first("n"), n, tablo);
  assert.ok((await d.posta()).some((p) => p.kime === d.kasaEnv.ISLETEN_EPOSTA && /^5 yedek/.test(p.metin)), "reddedilen kopyalar işletene söylenir");

  assert.deepEqual(await listesi(kizi), [], "bağ henüz kurulmadı");
  assert.equal((await kizi.giris()).durum, 200); // web her girişte bağları kasaya yeniden yollar
  assert.deepEqual(await iyisi(), once, "zarf yazana da çocuğa da eskisi gibi görünür");
  const acmayiDene = async (mektupId: string, h = baba) => (await h.post("/api/mektup/ac", { mektupId })).durum;
  await d.saat("2044-12-24T23:59:59+03:00");
  await d.cron();
  for (const h of [baba, kizi]) assert.equal(await acmayiDene(iyi, h), 404);
  await d.saat("2044-12-25T00:00:00+03:00");
  for (const h of [baba, kizi]) assert.deepEqual((await post(h, "/api/mektup/ac", { mektupId: iyi })).icerik, ICERIK);
  for (const [ad, id] of Object.entries({ bozuk, tarihli, zamanli, damgali, sahte })) for (const h of [baba, kizi]) assert.equal(await acmayiDene(id, h), 404, ad);
  await d.saat("2044-12-25T09:00:00+03:00");
  await d.cron();
  for (const h of [baba, kizi]) assert.ok((await d.posta()).some((p) => p.kime === h.eposta && /2026/.test(p.metin) && /mesaj/.test(p.metin)), "haber de gider");
});
