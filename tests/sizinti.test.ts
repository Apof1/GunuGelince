// Gizli olan her şey, bulunabileceği her yerde aranır: iki D1'in tamamı, R2, bütün HTTP yanıtları ve başlıkları, günlük.
// Bulunması beklenen yerler aşağıda tek tek yazılı; fazlası sızıntı, eksiği aramanın çalışmadığı demektir.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { chromium, type Response } from "playwright-core";
import { zarfOku } from "../shared/bicim.ts";
import { kur } from "../tools/duzenek.ts";
import { type Hesap, postadakiKod, tarayiciKapat, uyeAc } from "../workers/web/deneme.ts";
import { POST } from "../workers/web/uclar.ts";
import { aileKur, al, esles, GONDERIM, MUHUR, post, zarfYap } from "./yardim.ts";

/** yer -> orada görülen her şey */
const yerler = new Map<string, string>();
const koy = (yer: string, icerik: string) => yerler.set(yer, `${yerler.get(yer) ?? ""}\n${icerik}`);

// uyeAc'ın açtığı her tarayıcı bağlamı kayıt altında: ilk istek dahil.
const kayitlar: Promise<void>[] = [];
const kaydet = async (r: Response) => {
  const yol = new URL(r.url()).pathname;
  koy(`baslik ${yol}`, JSON.stringify(await r.headersArray()));
  koy(`yanit ${yol}`, await r.text());
};
const ac = chromium.launch.bind(chromium);
chromium.launch = async (o) => {
  const t = await ac(o);
  const yeni = t.newContext.bind(t);
  t.newContext = async (o) => {
    const b = await yeni(o);
    b.on("response", (r) => void kayitlar.push(kaydet(r)));
    return b;
  };
  return t;
};

const d = await kur();
after(async () => {
  await tarayiciKapat();
  await d.kapat();
});

/** Ham, URL kodlu, \\u kaçışlı, hex ve üç hizada base64 / base64url. */
function halleri(gizli: string): string[] {
  const bayt = Buffer.from(gizli);
  const b64 = [0, 1, 2].map((n) => {
    const b = Buffer.concat([Buffer.alloc(n), bayt]);
    return b.toString("base64").slice([0, 2, 3][n], Math.floor(b.length / 3) * 4); // komşu baytlara bağlı uçlar atılır
  });
  const kacis = gizli.replace(/[^ -~]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  return [gizli, encodeURIComponent(gizli), kacis, bayt.toString("hex"), bayt.toString("hex").toUpperCase(), ...b64, ...b64.map((s) => s.replaceAll("+", "-").replaceAll("/", "_"))].filter((s) => s.length >= 8);
}
/** 6 hanelik kodlar yalnızca tek başına duran sayı olarak aranır, yoksa her saat damgasında çıkar. */
const nerede = (gizli: string) => {
  const kisa = /^\d{6}$/.test(gizli) ? new RegExp(`(?<![0-9A-Za-z])${gizli}(?![0-9A-Za-z])`) : null;
  const h = halleri(gizli);
  return [...yerler].filter(([, icerik]) => (kisa ? kisa.test(icerik) : h.some((x) => icerik.includes(x)))).map(([yer]) => yer).sort();
};

async function dok(ad: string, db: D1Database) {
  const { results } = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf%' ESCAPE '\\'").all<{ name: string }>();
  for (const { name } of results) koy(`${ad}.${name}`, JSON.stringify((await db.prepare(`SELECT * FROM "${name}"`).all()).results));
}

test("arama gerçekten buluyor: her hâl, her hiza", () => {
  const gizli = "Turuncu Flamingo ğüş";
  for (const n of [0, 1, 2, 3])
    for (const k of ["base64", "base64url", "hex"] as const) {
      const metin = Buffer.from(`${"x".repeat(n)}${gizli}yz`).toString(k);
      assert.ok(halleri(gizli).some((h) => metin.includes(h)), `${k} ${n}`);
    }
});

test("mühürlü zarf yanıtı içeriğin uzunluğuyla değişmez", async () => {
  await d.saat(GONDERIM);
  const [baba, anne] = await Promise.all([uyeAc(d, "Kerem"), uyeAc(d, "Selin")]);
  const { es } = await aileKur(baba, anne);
  const yanitlar: string[][] = [[], []];
  const kimlikler: string[] = [];
  for (const metin of ["a", "ş".repeat(20_000)]) {
    const zarf = await zarfYap(baba, [es], "2044-12-25", { metin, imza: metin.slice(0, 60) });
    kimlikler.push(zarf.mektupId);
    await post(baba, "/api/mektup/gonder", { zarf });
  }
  await d.saat(MUHUR);
  await d.cron();
  for (const h of [baba, anne]) {
    const { mektuplar } = await al(h, "/api/mektup/listele");
    assert.equal(mektuplar.length, 2);
    kimlikler.forEach((id, i) => yanitlar[i]!.push(JSON.stringify(mektuplar.find((m) => m.mektupId === id)).replace(id, "")));
    for (const [i, id] of kimlikler.entries()) yanitlar[i]!.push(JSON.stringify(await h.post("/api/mektup/ac", { mektupId: id })));
  }
  assert.deepEqual(yanitlar[0], yanitlar[1]);
});

test("gizli olan yalnızca beklenen yerde", async () => {
  await d.saat(GONDERIM);
  const AD = { baba: "Zübeyir Karanfil", anne: "Nilüfer Menekşe", kizi: "Yasemin Papatya", kayit: "Minik Kelebeğim" };
  const EPOSTA = { eski: "zubeyir.karanfil@deneme.example", yeni: "karanfil.yeni@deneme.example", anne: "nilufer.menekse@deneme.example", kizi: "yasemin.papatya@deneme.example" };
  const baba = await uyeAc(d, AD.baba, EPOSTA.eski);
  const anne = await uyeAc(d, AD.anne, EPOSTA.anne);
  const kayitKodu = await postadakiKod(d, EPOSTA.eski);
  const { cocuk, es, annedekiCocuk } = await aileKur(baba, anne);
  await post(baba, "/api/kisi/duzenle", { id: cocuk.id, ad: AD.kayit, dogumTarihi: null });

  // Yazma, düzeltme, vazgeçme.
  const METIN = { ilk: "zürafaların gizli bahçesi", son: "mor kirpilerin şarkısı", vazgecilen: "uçan balinanın günlüğü", bozulan: "uykucu kaplumbağa masalı" };
  const IMZA = "Turuncu Flamingo";
  const gonder = async (metin: string, secilen = [cocuk, es]) => {
    const zarf = await zarfYap(baba, secilen, "2044-12-25", { metin, imza: IMZA });
    await post(baba, "/api/mektup/gonder", { zarf });
    return zarf.mektupId;
  };
  const mektupId = await gonder(METIN.ilk);
  await post(baba, "/api/mektup/bekleyen/getir", { mektupId });
  await post(baba, "/api/mektup/bekleyen/degistir", { zarf: await zarfYap(baba, [cocuk, es], "2044-12-25", { metin: METIN.son, imza: IMZA }, { mektupId }) });
  await post(baba, "/api/mektup/bekleyen/vazgec", { mektupId: await gonder(METIN.vazgecilen) });
  const bozulan = await gonder(METIN.bozulan);

  // Hesap işleri: adres değişikliği, yeni kurtarma kodları, e-postayla kurtarma, yeniden giriş.
  await post(baba, "/api/eposta/degistir", { eposta: EPOSTA.yeni });
  const degisiklikKodu = await postadakiKod(d, EPOSTA.yeni);
  await post(baba, "/api/eposta/dogrula", { kod: degisiklikKodu });
  const { kurtarmaKodlari } = await post(baba, "/api/kurtarma-kodlari", {});
  await post(anne, "/api/kurtarma/eposta", { eposta: EPOSTA.anne });
  const kurtarmaKodu = await postadakiKod(d, EPOSTA.anne, 2);
  const oturumlar = [await baba.oturumCerezi()];
  assert.equal((await baba.giris()).durum, 200);
  oturumlar.push(await baba.oturumCerezi());
  assert.notEqual(oturumlar[0], oturumlar[1]);

  // Mühür, 18 yıl, bağlanma, haber, açılış.
  await d.saat(MUHUR);
  await d.cron();
  for (const h of [baba, anne]) await al(h, "/api/mektup/listele");
  await d.saat("2044-12-25T09:00:00+03:00");
  const kizi = await uyeAc(d, AD.kizi, EPOSTA.kizi);
  const bag = await esles(anne, kizi, "cocuk", "anne", annedekiCocuk.id);
  await d.cron();
  for (const h of [baba, anne, kizi]) {
    assert.equal((await post(h, "/api/mektup/ac", { mektupId })).icerik.metin, METIN.son);
    for (const yol of ["/api/durum", "/api/kisiler", "/api/mektup/listele", "/api/bildirim"] as const) await al(h, yol);
  }

  await dok("kimlik", d.webEnv.KIMLIK);
  await dok("kasa", d.kasaEnv.MEKTUPLAR);
  for (const { key } of (await d.kasaEnv.YEDEK.list()).objects) {
    const govde = await (await d.kasaEnv.YEDEK.get(key))!.text();
    const { muhurMs, damga } = JSON.parse(govde);
    const zarf = zarfOku(JSON.parse(govde));
    assert.ok(zarf && JSON.stringify({ ...zarf, muhurMs, damga }) === govde, "yedekte zarfın bilinen alanları, mühür anı ve damgadan başka bir şey yok");
    koy("r2", `${key} ${govde} ${Buffer.from(zarf.sifre, "base64url").toString("hex")}`);
  }

  // Bozuk ve hatalı isteklerde de yanıt ve günlük temiz mi? Önce gizli yazıyla dolu istekler, sonra çöken veritabanı.
  const cop = { metin: METIN.ilk, imza: IMZA, zarf: { metin: METIN.ilk }, kod: bag.jeton, ad: `${METIN.ilk}\nx`, eposta: METIN.ilk, id: METIN.ilk, mektupId: METIN.ilk, hedefId: METIN.ilk, yanit: { id: METIN.ilk }, abonelik: { endpoint: METIN.ilk }, endpoint: METIN.ilk, dogrulama: METIN.ilk };
  const hepsi = async (h: Hesap) => {
    for (const yol of Object.keys(POST)) if (yol !== "/api/cikis") await h.post(yol, cop);
  };
  await hepsi(kizi);
  await kizi.post(`/api/${bag.jeton}`);
  const { MEKTUPLAR } = d.kasaEnv;
  await MEKTUPLAR.prepare("DROP TRIGGER mektup_degismez").run();
  await MEKTUPLAR.prepare("UPDATE mektup SET acilis = '2030-01-01' WHERE id = ?").bind(bozulan).run();
  assert.equal((await baba.post("/api/mektup/ac", { mektupId: bozulan })).durum, 404);
  for (const t of ["bekleyen", "iletisim"]) await MEKTUPLAR.prepare(`DROP TABLE ${t}`).run();
  await baba.post("/api/mektup/gonder", { zarf: await zarfYap(baba, [es], "2050-01-01", { metin: METIN.ilk, imza: IMZA }) });
  await d.webEnv.KIMLIK.prepare("DROP TABLE esles").run();
  await hepsi(anne);
  await baba.get("/api/mektup/listele");

  await Promise.all(kayitlar);
  koy("gunluk", d.gunluk());
  assert.match(yerler.get("gunluk")!, /tamamlanamadi/);
  assert.match(yerler.get("gunluk")!, /beklenmeyen hata/);

  const ac = "yanit /api/mektup/ac";
  const kisiler = "yanit /api/kisiler";
  const posta = "kasa.deneme_posta"; // giden e-posta: kod ancak burada olabilir
  const beklenen: Record<string, [string, string[]]> = {
    "ilk metin": [METIN.ilk, ["yanit /api/mektup/bekleyen/getir"]],
    "son metin": [METIN.son, [ac]],
    "vazgeçilen metin": [METIN.vazgecilen, []],
    "açılmayan metin": [METIN.bozulan, []],
    imza: [IMZA, [ac, "yanit /api/mektup/bekleyen/getir"]],
    "yazanın adı": [AD.baba, ["kimlik.uye", "kimlik.kisi", "kasa.mektup", "r2", "yanit /api/durum", "yanit /api/esles/bak", kisiler, "yanit /api/kayit/basla", "yanit /api/mektup/listele", ac]],
    "yazmayan üyenin adı": [AD.anne, ["kimlik.uye", "kimlik.kisi", "yanit /api/durum", "yanit /api/esles/bak", kisiler, "yanit /api/kayit/basla", "yanit /api/gecis/basla"]],
    "çocuğa verilen ad": [AD.kayit, ["kimlik.kisi", kisiler]],
    "eski e-posta": [EPOSTA.eski, [posta, "yanit /api/durum"]],
    "yeni e-posta": [EPOSTA.yeni, ["kimlik.uye", "kasa.iletisim", posta, "yanit /api/durum"]],
    "anne e-posta": [EPOSTA.anne, ["kimlik.uye", "kasa.iletisim", posta, "yanit /api/durum"]],
    "kayıt kodu": [kayitKodu, [posta]],
    "adres değişikliği kodu": [degisiklikKodu, [posta]],
    "e-postayla kurtarma kodu": [kurtarmaKodu, [posta]],
    "ilk kurtarma kodu": [baba.kodlar[0]!, ["yanit /api/kayit/bitir"]],
    "yeni kurtarma kodu": [kurtarmaKodlari[0]!, ["yanit /api/kurtarma-kodlari"]],
    "QR jetonu": [bag.jeton, ["yanit /api/esles/olustur"]],
    "kısa kod": [bag.kisaKod, ["yanit /api/esles/olustur"]],
    "6 hane": [bag.dogrulama!, ["yanit /api/esles/kabul"]],
    "kayıt oturumu": [oturumlar[0]!.split("=")[1]!, ["baslik /api/kayit/bitir"]],
    "giriş oturumu": [oturumlar[1]!.split("=")[1]!, ["baslik /api/giris/bitir"]],
    "kasa özel anahtarı": [d.kasaAnahtari.d!, []],
    "VAPID özel anahtarı": [JSON.parse(d.kasaEnv.VAPID_OZEL_ANAHTAR).d, []],
  };
  const bulunan = Object.fromEntries(Object.entries(beklenen).map(([ad, [gizli]]) => [ad, nerede(gizli)]));
  assert.deepEqual(bulunan, Object.fromEntries(Object.entries(beklenen).map(([ad, [, y]]) => [ad, y.sort()])));
});
