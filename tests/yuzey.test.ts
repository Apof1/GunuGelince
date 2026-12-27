// Dışarıdan çağrılabilen her şeyin tam listesi. Yeni bir uç ya da RPC eklenirse bu test bilerek kırılır: "mühürlü mektubu siliyor, değiştiriyor mu?" diye bak, sonra listeye ekle.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { promisify } from "node:util";
import type { GetUclari, PostUclari } from "../shared/api.ts";
import type { BildirimRpc, KasaRpc } from "../shared/rpc.ts";
import { kur } from "../tools/duzenek.ts";
import { cihaz, istek, tarayiciKapat, uyeAc } from "../workers/web/deneme.ts";
import { GET, POST } from "../workers/web/uclar.ts";
import { aileKur, GONDERIM, MUHUR, post, zarfYap } from "./yardim.ts";

registerHooks({
  resolve: (ad, baglam, sonraki) => (ad === "cloudflare:workers" ? { url: "data:text/javascript,export class WorkerEntrypoint {}", shortCircuit: true } : sonraki(ad, baglam)),
});
const d = await kur();
const klasor = mkdtempSync(join(tmpdir(), "yuzey-"));
after(async () => {
  await tarayiciKapat();
  await d.kapat();
  rmSync(klasor, { recursive: true, force: true });
});

/** JSONC, geçerli bir JavaScript nesnesidir. */
const ayar = (yol: string) => new Function(`return (${readFileSync(yol, "utf8")})`)();
const KASA_AYAR = "workers/kasa/wrangler.jsonc";
const WEB_AYAR = "workers/web/wrangler.jsonc";

test("kasa: dışarı verilen kapılar ve metotlar tam bu kadar, fetch yok", async () => {
  // satisfies: sözleşmeye eklenen metot burada da yazılmadan derlenmez.
  const kasa = { acikAnahtar: 1, gonder: 1, listele: 1, ac: 1, bekleyeniGetir: 1, bekleyeniDegistir: 1, bekleyendenVazgec: 1, yerBagla: 1, yerBagGeriAl: 1 } satisfies Record<keyof KasaRpc, 1>;
  const bildirim = { iletisimAyarla: 1, hesapPostasi: 1, kurtarmaUyarisi: 1, yeniCihazUyarisi: 1, denemeBildirimi: 1, durum: 1, pushEkle: 1, pushSil: 1, pushHepsiniSil: 1 } satisfies Record<keyof BildirimRpc, 1>;
  const giris: any = await import("../workers/kasa/index.ts");
  assert.deepEqual(Object.keys(giris).sort(), ["BildirimKapisi", "KasaKapisi", "default"]);
  assert.deepEqual(Object.keys(giris.default), ["scheduled"]);
  const metotlar = (s: any) => {
    assert.equal(Object.getPrototypeOf(s).name, "WorkerEntrypoint", "arada başka sınıf yok");
    return Object.getOwnPropertyNames(s.prototype).filter((x) => x !== "constructor").sort();
  };
  assert.deepEqual(metotlar(giris.KasaKapisi), Object.keys(kasa).sort());
  assert.deepEqual(metotlar(giris.BildirimKapisi), Object.keys(bildirim).sort());
});

test("web: HTTP uçları tam bu kadar", () => {
  const p = {
    "/api/kayit/eposta": 1, "/api/kayit/kod": 1, "/api/kayit/basla": 1, "/api/kayit/bitir": 1, "/api/giris/basla": 1, "/api/giris/bitir": 1,
    "/api/kurtarma/kod": 1, "/api/kurtarma/eposta": 1, "/api/kurtarma/eposta-bitir": 1, "/api/kurtarma/iptal": 1, "/api/kurtarma/authenticator": 1, "/api/kurtarma/authenticator-kod": 1, "/api/kurtarma/authenticator-bitir": 1,
    "/api/authenticator/basla": 1, "/api/authenticator/bitir": 1, "/api/authenticator/sil": 1, "/api/kurtarma-kodlari": 1,
    "/api/cikis": 1, "/api/ben": 1, "/api/foto": 1, "/api/gecis/basla": 1, "/api/gecis/bitir": 1, "/api/gecis/sil": 1, "/api/cihaz/onayla": 1, "/api/cihaz/sil": 1, "/api/eposta/degistir": 1, "/api/eposta/dogrula": 1,
    "/api/kisi/ileride": 1, "/api/kisi/esten-ekle": 1, "/api/kisi/duzenle": 1, "/api/kisi/kaldir": 1, "/api/kisi/bag-geri-al": 1,
    "/api/esles/olustur": 1, "/api/esles/bak": 1, "/api/esles/kabul": 1, "/api/esles/durum": 1, "/api/esles/onayla": 1, "/api/esles/iptal": 1,
    "/api/mektup/gonder": 1, "/api/mektup/ac": 1, "/api/mektup/bekleyen/getir": 1, "/api/mektup/bekleyen/degistir": 1, "/api/mektup/bekleyen/vazgec": 1,
    "/api/bildirim/push-ekle": 1, "/api/bildirim/push-sil": 1, "/api/bildirim/dene": 1,
  } satisfies Record<keyof PostUclari, 1>;
  const g = { "/api/durum": 1, "/api/profil": 1, "/api/kisiler": 1, "/api/mektup/listele": 1, "/api/bildirim": 1 } satisfies Record<keyof GetUclari, 1>;
  assert.deepEqual(Object.keys(POST).sort(), Object.keys(p).sort());
  assert.deepEqual(Object.keys(GET).sort(), Object.keys(g).sort());
});

test("mühürden sonra hiçbir uç, hiçbir yöntem mektuba, okurlarına ve yedeğine dokunamaz", async () => {
  await d.saat(GONDERIM);
  const [baba, anne] = await Promise.all([uyeAc(d, "Kerem"), uyeAc(d, "Selin")]);
  const { cocuk } = await aileKur(baba, anne);
  const zarf = await zarfYap(baba, [cocuk], "2044-12-25", { metin: "Değişmesin", imza: "" });
  const { mektupId } = zarf;
  await post(baba, "/api/mektup/gonder", { zarf });
  await d.saat(MUHUR);
  await d.cron();
  const { MEKTUPLAR, YEDEK } = d.kasaEnv;
  const iz = async () => {
    const [m, o] = await MEKTUPLAR.batch([MEKTUPLAR.prepare("SELECT * FROM mektup"), MEKTUPLAR.prepare("SELECT * FROM okur ORDER BY kimlik")]);
    const { objects } = await YEDEK.list();
    return JSON.stringify([m!.results, o!.results, objects.map((n) => [n.key, n.etag, n.uploaded])]);
  };
  const once = await iz();
  assert.ok(once.includes(mektupId) && JSON.parse(once)[2].length === 1);

  const yeni = await zarfYap(baba, [cocuk], "2030-01-01", { metin: "Değişti", imza: "" }, { mektupId });
  const kisi = (await baba.get("/api/kisiler")).govde.kisiler[0];
  // Her uca, işine yarayabilecek bütün alanlar bir arada. Hesabı kapatanlar en sona.
  const govde = { mektupId, zarf: yeni, id: mektupId, yazanId: baba.id, uyeId: baba.id, hedefId: mektupId, kisiId: mektupId, acilis: "2026-12-26", okurlar: [], ad: "x", dogumTarihi: null, iliski: "es", ben: "es", kod: "x", dogrulama: "x", eposta: "yeni@deneme.example", yanit: {}, abonelik: {}, endpoint: "https://x.example" };
  const sirali = (Object.keys(POST) as (keyof PostUclari)[]).sort((a, b) => Number(a === "/api/cikis") - Number(b === "/api/cikis"));
  const durumlar: Record<string, number> = {};
  for (const yol of sirali) {
    durumlar[yol] = (await baba.post(yol, govde)).durum;
    if (/^\/api\/kisi\/(duzenle|kaldir|bag)/.test(yol)) await baba.post(yol, { ...govde, id: kisi.id, ad: "Yeni ad" });
  }
  assert.deepEqual(Object.entries(durumlar).filter(([y]) => y.startsWith("/api/mektup")).map(([y, n]) => `${y.slice(12)} ${n}`), ["gonder 400", "ac 404", "bekleyen/getir 404", "bekleyen/degistir 400", "bekleyen/vazgec 404"]);
  assert.deepEqual(Object.entries(durumlar).filter(([, n]) => n === 401 || n === 403 || n === 429), [], "istekler gerçekten uca ulaştı");
  assert.equal(await iz(), once);

  // Yolda ve yöntemde olmayan hiçbir şey yanıt vermez.
  const basliklar = { Cookie: await anne.oturumCerezi() };
  for (const method of ["DELETE", "PUT", "PATCH"])
    for (const yol of ["/api/mektup/ac", `/api/mektup/${mektupId}`, "/api/mektup/listele", "/api/mektup"]) assert.equal((await istek(d, yol, { method, govde, basliklar })).status, 404, `${method} ${yol}`);
  for (const ek of ["sil", "guncelle", "tarih", "disa-aktar", "muhurle", "indir", "bekleyen/muhurle"]) assert.equal((await istek(d, `/api/mektup/${ek}`, { govde, basliklar })).status, 404, ek);
  assert.equal(await iz(), once);
  const disarida = await cihaz(d);
  for (const yol of sirali.filter((y) => /mektup|kisi|esles|bildirim/.test(y))) assert.deepEqual(await disarida.post(yol, govde), { durum: 401, govde: { hata: "giris-gerekli" } }, yol);
});

test("yayın ayarları: kasanın adresi yok, web'in kasaya tek yolu RPC, deneme ayarı yalnızca main ve vars'ta farklı", () => {
  const kasa = ayar(KASA_AYAR);
  const web = ayar(WEB_AYAR);
  assert.equal(kasa.main, "index.ts");
  for (const a of [kasa, web]) assert.deepEqual([a.workers_dev, a.preview_urls], [false, false]);
  for (const x of ["route", "routes", "env", "assets"]) assert.ok(!(x in kasa), x);

  const { main: _m, vars, ...yayin } = kasa;
  const { main, vars: denemeVars, ...deneme } = ayar("workers/kasa/wrangler.deneme.jsonc");
  yayin.d1_databases[0].database_id = deneme.d1_databases[0].database_id; // gerçek kimlik yayın günü yalnızca yayın ayarına yazılır
  assert.deepEqual(deneme, yayin);
  assert.equal(main, "index.deneme.ts");
  assert.deepEqual(Object.keys(denemeVars), Object.keys(vars));

  assert.deepEqual(web.d1_databases.map((x: any) => x.binding), ["KIMLIK"]);
  assert.notEqual(web.d1_databases[0].database_name, kasa.d1_databases[0].database_name);
  assert.deepEqual(web.services, [
    { binding: "KASA", service: kasa.name, entrypoint: "KasaKapisi" },
    { binding: "BILDIRIM", service: kasa.name, entrypoint: "BildirimKapisi" },
  ]);
  // Bilinen anahtarlar dışında bağlantı yok (R2, KV, kuyruk, secret...).
  const izinli = ["$schema", "name", "main", "compatibility_date", "workers_dev", "preview_urls", "routes", "assets", "d1_databases", "services", "ratelimits", "vars", "observability"];
  assert.deepEqual(Object.keys(web).filter((x) => !izinli.includes(x)), []);
  assert.equal(web.vars.SITE_ADRESI, vars.SITE_ADRESI);
});

test("yayın paketleri: kasada deneme saati yok, web'de kasanın verisi ve anahtarı yok", async () => {
  const paketle = async (ad: string, yol: string) => {
    const cikti = join(klasor, ad);
    await promisify(execFile)(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "deploy", "--dry-run", "--outdir", cikti, "-c", yol], { env: { ...process.env, CI: "1" } });
    const js = readdirSync(cikti).filter((f) => f.endsWith(".js"));
    assert.deepEqual(js, ["index.js"]);
    return readFileSync(join(cikti, "index.js"), "utf8");
  };
  const [kasa, web] = await Promise.all([paketle("kasa", KASA_AYAR), paketle("web", WEB_AYAR)]);
  for (const x of ["deneme_saat", "deneme_posta", "akar_ms", "index.deneme", "deneme: "]) assert.ok(!kasa.includes(x), `kasa paketinde ${x}`);
  for (const x of ["MEKTUPLAR", "YEDEK", "OZEL_ANAHTAR", "deneme_", "INTO bekleyen", "FROM mektup"]) assert.ok(!web.includes(x), `web paketinde ${x}`);
  // Aramanın gerçekten bir şey bulabildiği:
  assert.ok(kasa.includes("MEKTUPLAR") && kasa.includes("KASA_OZEL_ANAHTAR") && web.includes("/api/mektup/ac"));
});
