// Arayüz, gerçek sunucu ve gerçek tarayıcıyla (Edge + sanal passkey).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright-core";
import { encodeQR } from "qr";
import { jetonBul, kalanYaz, kimeYaz, okuyacakYaz, sureYaz } from "../app/yazi.ts";
import { zarfOku } from "../shared/bicim.ts";
import type { Kisi } from "../shared/iliski.ts";
import { zarfAc } from "../shared/kripto.ts";
import { gunYaz } from "../shared/metin.ts";
import { istanbulGunu, yilEkle } from "../shared/tarih.ts";
import { derle } from "../tools/derle.ts";
import { type Duzenek, kur } from "../tools/duzenek.ts";
import { postadakiKod, yeniIp } from "../workers/web/deneme.ts";

const SAAT = 3_600_000;
const XSS = `<img src=x onerror="document.title='delindi'"><script>document.title='delindi'</script>`;
const METIN = `Canım çocuğum,\n\n${XSS}\n\nGIZLI-CUMLE seni bekliyoruz.`;

let d: Duzenek;
let edge: Browser;
const sorunlar: string[] = []; // bütün sayfalardaki konsol hataları

before(async () => {
  if (process.env.npm_lifecycle_event !== "test") await derle(); // npm test zaten derledi, koşan diğer testlerin dosyaları altından çekilmesin
  [d, edge] = await Promise.all([kur(), chromium.launch({ channel: "msedge" })]);
});
after(async () => {
  await Promise.all([edge?.close(), d?.kapat()]);
});

async function sayfaAc(tarayici = edge, serviceWorkers: "allow" | "block" = "block"): Promise<Page> {
  const baglam = await tarayici.newContext({ viewport: { width: 375, height: 812 }, reducedMotion: "reduce", serviceWorkers, extraHTTPHeaders: { "CF-Connecting-IP": yeniIp() } });
  baglam.setDefaultTimeout(20_000);
  const p = await baglam.newPage();
  // Bilerek kesilen istekler ve 4xx yanıtları tarayıcı kendisi yazar; geri kalan her hata sorundur.
  p.on("console", (m) => m.type() === "error" && !m.text().startsWith("Failed to load resource") && sorunlar.push(m.text()));
  p.on("pageerror", (h) => sorunlar.push(String(h)));
  const cdp = await baglam.newCDPSession(p);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  return p;
}

const bas = (p: Page, ad: string) => p.getByRole("button", { name: ad, exact: true }).click();
const git = (p: Page, ad: string) => p.getByRole("link", { name: ad, exact: true }).click();
const baslik = (p: Page, ad: string | RegExp) => p.getByRole("heading", { level: 1, name: ad }).waitFor();
const adres = (p: Page) => new URL(p.url()).hash;
const depo = (p: Page) => p.evaluate("JSON.stringify(localStorage)") as Promise<string>;

let sayac = 0;
async function hesapAc(p: Page, ad: string): Promise<string> {
  const eposta = `arayuz${++sayac}@deneme.example`;
  await p.goto(d.site);
  await git(p, "Hesap aç");
  await p.getByLabel("E-posta").fill(eposta);
  await bas(p, "Kod gönder");
  await p.getByLabel("6 haneli kod").fill(await postadakiKod(d, eposta));
  await bas(p, "Devam et");
  await p.getByLabel("Adın").fill(ad);
  await bas(p, "Devam et");
  await bas(p, "Geçiş anahtarı oluştur");
  await baslik(p, "Kurtarma kodların");
  assert.equal(await p.locator(".kodlar li").count(), 10);
  assert.ok(await p.getByRole("button", { name: "Rafa git" }).isDisabled());
  await p.goBack(); // kodlar sorulmadan kaybolmaz
  await bas(p, "Kodlara dön");
  assert.equal(await p.locator(".kodlar li").count(), 10);
  await p.getByLabel("Kodları sakladım").check();
  await bas(p, "Rafa git");
  await baslik(p, "Raf henüz boş");
  return eposta;
}

async function cocukEkle(p: Page, dogum: string): Promise<void> {
  await p.goto(`${d.site}/#/kisiler`);
  await bas(p, "İleride katılacak birini ekle");
  await p.getByLabel("Sen onun nesisin?").selectOption("baba");
  await p.getByLabel("Doğum tarihi (isteğe bağlı)").fill(dogum);
  await bas(p, "Kaydet");
  await p.locator(".kisi", { hasText: "İleride doğacak çocuğum" }).waitFor();
}

/** Kâğıttan gönder onayına kadar. */
async function onayaKadar(p: Page, metin: string, kime: string[], gun: string): Promise<void> {
  await p.goto(`${d.site}/#/yaz`);
  await p.getByLabel("Mektubun").fill(metin);
  await p.getByLabel("İmza").fill("Baban");
  await bas(p, "Kime?");
  for (const k of kime) await p.getByRole("checkbox", { name: k }).check();
  await bas(p, "Gününü seç");
  await p.getByLabel("Açılacağı gün").fill(gun);
  await bas(p, "Devam et");
  await baslik(p, "Göndermeye hazır mı?");
}

const bekleyenler = async () => (await d.kasaEnv.MEKTUPLAR.prepare("SELECT * FROM bekleyen").all<any>()).results;

describe("cümleler", () => {
  test("kalan süre", () => {
    assert.equal(kalanYaz("2026-12-25", "2045-04-14"), "18 yıl 3 ay");
    assert.equal(kalanYaz("2026-12-25", "2027-12-25"), "1 yıl");
    assert.equal(kalanYaz("2027-01-31", "2027-02-28"), "28 gün");
    assert.equal(sureYaz(5 * SAAT), "5 saat");
    assert.equal(sureYaz(3 * SAAT + 12 * 60_000 - 500), "3 saat 12 dakika");
    assert.equal(sureYaz(900), "1 saniye");
  });
  test("alıcılar", () => {
    const kisi = (hedefId: string, iliski: Kisi["iliski"], ad: string) => ({ hedefId, iliski, ad }) as Kisi;
    const k = [kisi("c", "cocuk", "Umut"), kisi("e", "es", "Deniz")];
    const ben = (bildir: boolean) => ({ kimlik: "b", yazan: "kendim" as const, bildir });
    const digerleri = [{ kimlik: "c", yazan: "baba" as const, bildir: true }, { kimlik: "e", yazan: "es" as const, bildir: false }];
    assert.equal(kimeYaz([ben(true)], k), "Kendine");
    assert.equal(kimeYaz([ben(false), ...digerleri], k), "Çocuğuna ve eşine");
    assert.equal(okuyacakYaz([ben(false), ...digerleri], k), "Umut ve Deniz okuyacak");
    assert.equal(okuyacakYaz([ben(true), ...digerleri], k), "Umut, Deniz ve sen okuyacaksınız");
    assert.equal(okuyacakYaz([ben(false)], k), "Yalnızca sen okuyacaksın");
  });
  test("QR'dan yalnızca jeton alınır", () => {
    const j = "a".repeat(43);
    assert.equal(jetonBul(`https://baska.example/#/esles/${j}`), j);
    assert.equal(jetonBul(`https://baska.example/#/esles/${j}/../x`), null);
    assert.equal(jetonBul("https://baska.example/"), null);
  });
});

describe("tek hesap", () => {
  let p: Page;
  let baglam: BrowserContext;
  const gun = yilEkle("2027-04-14", 18);

  before(async () => {
    p = await sayfaAc(edge, "block");
    baglam = p.context();
    await hesapAc(p, "Deniz");
    await cocukEkle(p, "2027-04-14");
  });

  test("yazma: taslak sayfa kapanınca durur, yaş çizgisi günü seçer", async () => {
    await p.goto(`${d.site}/#/yaz`);
    await bas(p, "Kime?");
    await p.getByText("Önce birkaç satır yaz.").waitFor();
    await p.getByLabel("Mektubun").fill(METIN);
    await p.getByLabel("İmza").fill("Baban");
    await p.reload();
    assert.equal(await p.getByLabel("Mektubun").inputValue(), METIN);
    await bas(p, "Kime?");
    assert.ok(await p.getByRole("button", { name: "Gününü seç" }).isDisabled());
    await p.getByRole("checkbox", { name: "İleride doğacak çocuğum" }).check();
    await bas(p, "Gününü seç");
    await p.getByLabel("Açılacağı gün").fill(istanbulGunu(Date.now()));
    assert.ok(await p.getByRole("button", { name: "Devam et" }).isDisabled(), "bugün seçilemez");
    await bas(p, `18 yaş ${gunYaz(gun)}`);
    assert.equal(await p.getByLabel("Açılacağı gün").inputValue(), gun);
    await p.goBack();
    await baslik(p, "Kime yazıyorsun?");
    await p.goForward();
    await bas(p, "Devam et");
    await baslik(p, "Göndermeye hazır mı?");
    await p.getByText("İleride doğacak çocuğum okuyacak").waitFor();
  });

  test("ağ hatası: taslak durur, aynı zarf yeniden gider, ulaşmışsa ikincisi oluşmaz", async () => {
    const giden: string[] = [];
    let kes = 0;
    await baglam.route("**/api/mektup/gonder", async (r) => {
      giden.push(r.request().postData()!);
      if (kes === 0) return r.continue();
      // 2: hiç ulaşmadı. 1: ulaştı ama yanıtı kayboldu.
      if (kes-- === 1) await r.fetch();
      await r.abort();
    });
    kes = 2;
    await bas(p, "Gönder");
    await p.getByText("hiçbir şey kaybolmadı").waitFor();
    assert.equal((await bekleyenler()).length, 0);
    assert.match(await depo(p), /GIZLI-CUMLE/);
    await p.reload(); // sayfa kapanıp açılsa da aynı zarf
    await bas(p, "Yeniden dene");
    await p.getByText("hiçbir şey kaybolmadı").waitFor();
    assert.equal((await bekleyenler()).length, 1);
    await bas(p, "Yeniden dene");
    await baslik(p, "Mum yanıyor");
    await baglam.unroute("**/api/mektup/gonder");
    assert.equal(giden.length, 3);
    assert.equal(new Set(giden).size, 1, "üçü de aynı zarf");
    assert.doesNotMatch(giden[0]!, /GIZLI-CUMLE/);
    assert.equal((await bekleyenler()).length, 1);
    assert.doesNotMatch(await depo(p), /GIZLI-CUMLE/, "gönderilince taslak silinir");
    await p.getByText("5 saat kaldı").waitFor();
  });

  test("ulaşan ama yanıtı kaybolan gönderim rafta kendiliğinden anlaşılır", async () => {
    await onayaKadar(p, "ikinci mektup", ["Kendim"], "2040-01-01");
    await baglam.route("**/api/mektup/gonder", async (r) => (await r.fetch(), r.abort()));
    await bas(p, "Gönder");
    await p.getByText("hiçbir şey kaybolmadı").waitFor();
    await baglam.unroute("**/api/mektup/gonder");
    await p.goto(`${d.site}/#/raf`);
    await baslik(p, "Rafım");
    const can = p.locator(".can");
    await can.getByLabel("Bildirimler, 2 yeni").click();
    await can.getByText("İki mektup mührünü bekliyor").waitFor();
    await p.keyboard.press("Escape");
    assert.equal(await can.getByText("İki mektup mührünü bekliyor").isVisible(), false);
    assert.doesNotMatch(await depo(p), /ikinci mektup/);
    await p.getByRole("link", { name: "Mektup yaz" }).waitFor();
  });

  test("sunucu zarfı reddederse sonraki deneme yeni kimlik ve yeni zarfla gider", async () => {
    await onayaKadar(p, "reddedilen mektup", ["Kendim"], "2041-01-01");
    const giden: any[] = [];
    await baglam.route("**/api/mektup/gonder", (r) => {
      giden.push(r.request().postDataJSON().zarf);
      return giden.length === 1 ? r.fulfill({ status: 400, json: { hata: "gecersiz" } }) : r.continue();
    });
    await bas(p, "Gönder");
    await p.getByText("bu hâliyle gönderilemedi").waitFor();
    assert.match(await depo(p), /reddedilen mektup/);
    await bas(p, "Gönder");
    await baslik(p, "Mum yanıyor");
    await bas(p, "Burada kal");
    assert.equal(await p.getByText("saniye sonra rafa").isVisible(), false);
    await baglam.unroute("**/api/mektup/gonder");
    assert.notEqual(giden[0].mektupId, giden[1].mektupId);
    assert.notEqual(giden[0].sifre, giden[1].sifre);
    // Sonraki testler sayıyı bilir: bu mektuptan vazgeç.
    await d.kasaEnv.MEKTUPLAR.prepare("DELETE FROM bekleyen WHERE id = ?").bind(giden[1].mektupId).run();
  });

  test("kimlik kasadaki başka bir mektubunsa taslak 'gönderildi' sayılmaz, yeni kimlikle gider", async () => {
    const [kasadaki] = await bekleyenler();
    const once = (await bekleyenler()).length;
    await onayaKadar(p, "kimliği çakışan mektup", ["Kendim"], "2042-01-01");
    await p.evaluate(`for (const k of Object.keys(localStorage)) localStorage[k] = JSON.stringify({ ...JSON.parse(localStorage[k]), mektupId: "${kasadaki.id}" })`);
    await p.reload();
    await bas(p, "Gönder");
    await baslik(p, "Mum yanıyor");
    const simdi = await bekleyenler();
    assert.equal(simdi.length, once + 1);
    await p.getByText("5 saniye sonra rafa").waitFor();
    const yeni = simdi.find((x) => x.acilis === "2042-01-01").id;
    await p.locator("main.raf").waitFor(); // yeni gönderen kendiliğinden rafa döner
    await p.goto(`${d.site}/#/mektup/${yeni}`);
    await baslik(p, "Mum yanıyor");
    assert.equal(await p.getByText("saniye sonra rafa").count(), 0, "zarfa sonradan gelen kalır");
    await d.kasaEnv.MEKTUPLAR.prepare("DELETE FROM bekleyen WHERE id = ?").bind(simdi.find((x) => x.acilis === "2042-01-01").id).run();
  });

  test("kaydedilmemiş düzeltmeden çıkarken sorulur", async () => {
    const hedef = (await bekleyenler()).find((b) => b.acilis === gun);
    const kutu = p.getByLabel("Mektubun");
    await p.goto(`${d.site}/#/yaz/${hedef.id}`);
    await kutu.fill("kaydedilmemiş");
    await bas(p, "Kime?");
    await bas(p, "Başka birini ekle"); // düzenlemenin parçası, sormaz
    await baslik(p, "İleride doğacak çocuğum");
    await p.goto(`${d.site}/#/raf`);
    await bas(p, "Düzenlemeye dön");
    assert.equal(await kutu.inputValue(), "kaydedilmemiş");
    await git(p, "Mektuba dön");
    await bas(p, "Değişikliği bırak");
    await baslik(p, "Mum yanıyor");
    await git(p, "Mektubu düzenle");
    assert.equal(await kutu.inputValue(), METIN);
    await git(p, "Mektuba dön");
    await baslik(p, "Mum yanıyor");
  });

  test("düzenleme: yeniden doğrulama ister, metin depoya yazılmaz, yazılış günü değişmez", async () => {
    const once = (await bekleyenler()).find((b) => b.acilis === gun);
    await d.webEnv.KIMLIK.prepare("UPDATE oturum SET dogrulama_ms = 0").run();
    await p.goto(`${d.site}/#/raf`);
    await p.getByRole("link", { name: gunYaz(gun) }).click();
    await git(p, "Mektubu düzenle");
    await bas(p, "Doğrula");
    const kutu = p.getByLabel("Mektubun");
    assert.equal(await kutu.inputValue(), METIN);
    await kutu.fill(`${METIN}\nEK-SATIR`);
    assert.doesNotMatch(await depo(p), /GIZLI-CUMLE|EK-SATIR/);
    await bas(p, "Kime?");
    await bas(p, "Gününü seç");
    await p.getByLabel("Açılacağı gün").fill("2046-01-02");
    await bas(p, "Devam et");
    await baglam.route("**/api/mektup/bekleyen/degistir", (r) => r.abort());
    await bas(p, "Değişikliği kaydet");
    await p.getByText("Değişikliğin bu ekranda duruyor").waitFor();
    await baglam.unroute("**/api/mektup/bekleyen/degistir");
    await bas(p, "Değişikliği kaydet");
    await baslik(p, "Mum yanıyor");
    const sonra = (await bekleyenler()).find((b) => b.id === once.id);
    assert.equal(sonra.acilis, "2046-01-02");
    assert.equal(sonra.yazilis, once.yazilis);
    assert.equal(sonra.muhur_ms, once.muhur_ms);
    assert.doesNotMatch(await depo(p), /GIZLI-CUMLE|EK-SATIR/);
  });

  test("vazgeçme: metin taslağa döner; yanıt kaybolsa da kaybolmaz", async () => {
    await baglam.route("**/api/mektup/bekleyen/vazgec", async (r) => (await r.fetch(), r.abort()));
    await bas(p, "Vazgeç");
    const pusula = p.getByRole("dialog");
    await pusula.getByRole("button", { name: "Göndermekten vazgeç" }).click();
    await pusula.getByText("Bağlantı kurulamadı").waitFor();
    await baglam.unroute("**/api/mektup/bekleyen/vazgec");
    await pusula.getByRole("button", { name: "Göndermekten vazgeç" }).click();
    await baslik(p, "Rafım");
    assert.match((await p.locator(".can-kutu").textContent())!, /Bir mektup mührünü bekliyor/);
    assert.equal((await bekleyenler()).length, 1);
    await git(p, "Taslağa devam et");
    assert.match(await p.getByLabel("Mektubun").inputValue(), /EK-SATIR$/);
  });

  test("çıkış: uyarır, ekranda ve depoda metin kalmaz; hatırlanan adres girişten sonra açılır", async () => {
    await p.goto(`${d.site}/#/ayarlar`);
    await bas(p, "Çıkış yap");
    await p.getByRole("dialog").getByRole("button", { name: "Vazgeç" }).click();
    assert.match(await depo(p), /GIZLI-CUMLE/);
    await bas(p, "Çıkış yap");
    await bas(p, "Sil ve çıkış yap");
    await baslik(p, "Bugün yaz, yıllar sonra okunsun.");
    assert.equal(await depo(p), "{}");
    assert.doesNotMatch(await p.content(), /GIZLI-CUMLE|EK-SATIR/);
    await p.goBack();
    await baslik(p, "Bugün yaz, yıllar sonra okunsun.");
    assert.doesNotMatch(await p.content(), /GIZLI-CUMLE|EK-SATIR/);
    await p.goto(`${d.site}/#/kisiler`);
    await bas(p, "Giriş yap");
    await bas(p, "Geçiş anahtarıyla gir");
    await baslik(p, "Kişilerim");
  });

  test("oturum düşerse yazılan kaybolmaz", async () => {
    await p.goto(`${d.site}/#/yaz`);
    await p.getByLabel("Mektubun").fill("oturumsuz kalan");
    await baglam.clearCookies({ name: "__Host-oturum" });
    await bas(p, "Kime?");
    await bas(p, "Giriş yap");
    await bas(p, "Geçiş anahtarıyla gir");
    assert.equal(await p.getByLabel("Mektubun").inputValue(), "oturumsuz kalan");
  });

  test("depodan silinen taslak körlemesine geri yazılmaz: oturum açıksa saklanır, kapalıysa ekran da kapanır", async () => {
    const kutu = p.getByLabel("Mektubun");
    await p.evaluate("localStorage.clear()"); // duyurusu kaçırılmış çıkış
    await kutu.pressSequentially(" bir");
    for (let i = 0; i < 100 && !(await depo(p)).includes("oturumsuz kalan bir"); i++) await p.waitForTimeout(50);
    assert.match(await depo(p), /oturumsuz kalan bir/);
    await p.evaluate("localStorage.clear()");
    await baglam.clearCookies({ name: "__Host-oturum" });
    let dusen = 2; // ağ tam bu anda kopuk: ilk sorular düşse de vazgeçilmez
    await baglam.route("**/api/durum", (r) => (dusen-- > 0 ? r.abort() : r.continue()));
    await kutu.press("a");
    await baslik(p, "Bugün yaz, yıllar sonra okunsun.");
    assert.equal(await depo(p), "{}");
    await baglam.unroute("**/api/durum");
  });

  test("bağlantı dönünce ekran kendiliğinden gelir: ilk denemeler düşse ve 'online' olayı hiç gelmese de", async () => {
    let dusen = 3;
    await baglam.route("**/api/durum", (r) => (dusen-- > 0 ? r.abort() : r.continue()));
    await p.reload();
    await baslik(p, "Bağlantı yok");
    await baslik(p, "Bugün yaz, yıllar sonra okunsun.");
    await baglam.unroute("**/api/durum");
  });
});

/** Kamera görüntüsü: beyaz zeminde QR, tek kare, sahte kamera sürekli tekrarlar. */
function qrVideosu(metin: string): Buffer {
  const [en, boy, birim] = [640, 480, 8];
  const m = encodeQR(metin, "raw", { border: 4 });
  const y = Buffer.alloc(en * boy, 235);
  const [sol, ust] = [(en - m.length * birim) >> 1, (boy - m.length * birim) >> 1];
  for (let s = 0; s < m.length * birim; s++) for (let x = 0; x < m.length * birim; x++) if (m[Math.floor(s / birim)]![Math.floor(x / birim)]) y[(ust + s) * en + sol + x] = 16;
  const kare = Buffer.concat([Buffer.from("FRAME\n"), y, Buffer.alloc((en * boy) / 2, 128)]);
  return Buffer.concat([Buffer.from(`YUV4MPEG2 W${en} H${boy} F30:1 Ip A1:1 C420jpeg\n`), kare, kare]);
}

describe("iki hesap", () => {
  let a: Page;
  let b: Page;
  before(async () => {
    [a, b] = await Promise.all([sayfaAc(), sayfaAc()]);
    await hesapAc(a, "Deniz");
    await hesapAc(b, "Umut");
  });

  async function qrAc(p: Page, iliski: string): Promise<{ jeton: string; kisaKod: string }> {
    await p.goto(`${d.site}/#/kisiler`);
    await bas(p, "QR kodumu göster");
    await p.getByRole("radio", { name: iliski }).check();
    const yanit = p.waitForResponse("**/api/esles/olustur");
    await bas(p, "Devam et");
    await p.locator(".qr path").waitFor();
    return (await yanit).json();
  }

  test("kısa kodla eş olunur", async () => {
    const { kisaKod } = await qrAc(a, "Eşim");
    assert.equal(await a.locator(".kisa-kod").textContent(), kisaKod);
    await b.goto(`${d.site}/#/kisiler`);
    await bas(b, "QR kodu okut");
    await b.getByText("Kamera", { exact: false }).first().waitFor();
    const kod = b.getByLabel("Ya da kodu elle yaz");
    await kod.fill("0000-0000");
    await bas(b, "Kodu kullan");
    await b.getByText("Bu kod geçerli değil").waitFor();
    await kod.fill(kisaKod.toLowerCase());
    await bas(b, "Kodu kullan");
    await baslik(b, "Bu kişi doğru mu?");
    await b.getByText("Eşin", { exact: true }).waitFor();
    await bas(b, "Eşleş");
    await baslik(b, "Bu sayıyı ona göster");
    const sayi = (await b.locator(".kisa-kod").textContent())!;
    await baslik(a, "Bu kişi doğru mu?");
    await a.getByText("Umut").waitFor();
    const alan = a.getByLabel("Karşındakinin ekranındaki 6 haneli sayıyı yaz");
    await alan.fill(String((Number(sayi) + 1) % 1_000_000).padStart(6, "0"));
    await bas(a, "Eşleş");
    await a.getByText("Sayı tutmadı").waitFor();
    await alan.fill(sayi);
    await bas(a, "Eşleş");
    await Promise.all([baslik(a, "Eşleştiniz"), baslik(b, "Eşleştiniz")]);
  });

  test("çocuğa yazılınca eş kendiliğinden okur olur; mühürden sonra iki taraf da yalnızca zarfı görür", async () => {
    await cocukEkle(a, "2027-04-14");
    await onayaKadar(a, METIN, ["İleride doğacak çocuğum"], "2045-04-14");
    await a.getByText("İleride doğacak çocuğum ve Umut okuyacak").waitFor();
    await a.goBack();
    await a.goBack();
    const es = a.getByRole("checkbox", { name: "Umut" });
    assert.ok((await es.isChecked()) && (await es.isDisabled()));
    await a.getByRole("checkbox", { name: "Günü gelince eşine de haber ver" }).check();
    await bas(a, "Gününü seç");
    await bas(a, "Devam et");
    await bas(a, "Gönder");
    await baslik(a, "Mum yanıyor");

    const [satir] = (await bekleyenler()).filter((x) => x.acilis === "2045-04-14");
    const zarf = zarfOku({ v: 1, mektupId: satir.id, yazanId: satir.yazan_id, yazanAd: satir.yazan_ad, acilis: satir.acilis, yazilis: satir.yazilis, okurlar: JSON.parse(satir.okurlar), anahtarNo: satir.anahtar_no, kasaAcik: satir.kasa_acik, epk: satir.epk, iv: satir.iv, sifre: satir.sifre });
    assert.ok(zarf);
    assert.deepEqual(await zarfAc(zarf, d.kasaAnahtari), { metin: METIN, imza: "Baban" });
    assert.deepEqual(zarf.okurlar.map((o) => [o.yazan, o.bildir]).sort(), [["baba", true], ["es", true], ["kendim", false]]);

    await b.goto(`${d.site}/#/raf`);
    await b.reload();
    await baslik(b, "Raf henüz boş");

    await d.saat(new Date(Date.now() + 5 * SAAT + 60_000).toISOString());
    await d.cron();
    await Promise.all([a.reload(), b.reload()]);
    await baslik(a, "Mühürlendi");
    await b.locator(".can-kutu", { hasText: "Sana bir mektup var" }).waitFor({ state: "attached" });
    await b.getByRole("button", { name: /^Eşinden/ }).click();
    await b.getByRole("heading", { name: "Bu mektup 14 Nisan 2045 tarihinde açılacak" }).waitFor();
    await bas(b, "Tamam");
  });

  test("günü gelince okur mührü kırar; HTML düz metin görünür", async () => {
    await d.saat("2045-04-14T00:00:00+03:00");
    await b.reload();
    await b.getByRole("link", { name: /^Eşinden/ }).click();
    await baslik(b, /^Eşiniz bugüne .* bir not bırakmış\.$/);
    // Animasyon yanıt gelmeden başlamaz.
    let birak = () => {};
    const kapi = new Promise<void>((r) => (birak = r));
    await b.context().route("**/api/mektup/ac", async (r) => (await kapi, r.continue()));
    await bas(b, "Mührü kır");
    await b.waitForTimeout(200);
    assert.equal(await b.locator(".aciliyor").count(), 0);
    birak();
    await b.locator("div.mektup").waitFor();
    assert.equal(await b.locator("div.mektup").textContent(), METIN);
    assert.equal(await b.locator("div.mektup *").count(), 0);
    assert.notEqual(await b.title(), "delindi");
    await bas(b, "Düz harflerle oku");
    assert.equal(await b.getByRole("button", { name: "Düz harflerle oku" }).getAttribute("aria-pressed"), "true");
    assert.doesNotMatch(await depo(b), /GIZLI-CUMLE/);
    await b.goto(`${d.site}/#/raf`);
    await b.getByText("Açılmış mektuplar (1)").click();
    await b.getByRole("link", { name: "14 Nisan 2045" }).click();
    await b.locator("div.mektup").waitFor();
    await a.goto(`${d.site}/#/raf`);
    await a.getByRole("link", { name: "2026 yılından bir mesajınız var" }).waitFor();
    await d.saat(null);
  });

  test("ileride katılacak kişi: QR kameradan okunur, 6 hane A'ya yazdırılır, bekleyen zarf görünür", async () => {
    await a.goto(`${d.site}/#/kisiler`);
    await a.locator(".kisi", { hasText: "İleride doğacak çocuğum" }).getByRole("button", { name: /^Düzenle/ }).click();
    const yanit = a.waitForResponse("**/api/esles/olustur");
    await bas(a, "Hesabını bağla");
    const { jeton } = await (await yanit).json();
    const klasor = mkdtempSync(join(tmpdir(), "qr-"));
    writeFileSync(join(klasor, "qr.y4m"), qrVideosu(`${d.site}/#/esles/${jeton}`));
    const kamerali = await chromium.launch({ channel: "msedge", args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${join(klasor, "qr.y4m")}`] });
    try {
      const c = await sayfaAc(kamerali);
      await hesapAc(c, "Defne");
      await c.goto(`${d.site}/#/kisiler`);
      await c.evaluate("window.izler = []; const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = async (x) => { const s = await g(x); izler.push(...s.getTracks()); return s; }; 0");
      await bas(c, "QR kodu okut");
      await baslik(c, "Bu kişi doğru mu?");
      assert.equal(adres(c), `#/esles/${jeton}`);
      assert.deepEqual(await c.evaluate("izler.map((x) => x.readyState)"), ["ended"], "ekrandan çıkınca kamera kapanır");
      await c.getByLabel("Kızı mısın, oğlu mu? (isteğe bağlı)").selectOption("kiz");
      await bas(c, "Eşleş");
      await baslik(c, "Bu sayıyı ona göster");
      const sayi = (await c.locator(".kisa-kod").textContent())!;
      await baslik(a, "Bu hesap gerçekten çocuğunun mu?");
      const bagla = a.getByRole("button", { name: "Bu hesabı çocuğuma bağla" });
      assert.ok(await bagla.isDisabled());
      await a.getByRole("checkbox").check();
      await a.getByLabel("Karşındakinin ekranındaki 6 haneli sayıyı yaz").fill(String((Number(sayi) + 1) % 1_000_000).padStart(6, "0"));
      await bagla.click();
      await a.getByText("Sayı tutmadı").waitFor();
      await a.getByLabel("Karşındakinin ekranındaki 6 haneli sayıyı yaz").fill(sayi);
      await bagla.click();
      await Promise.all([baslik(a, "Eşleştiniz"), baslik(c, "Eşleştiniz")]);
      await c.goto(`${d.site}/#/raf`);
      await c.locator(".can-kutu", { hasText: "Sana bir mektup var" }).waitFor({ state: "attached" });
      await c.getByRole("button", { name: /^Babandan/ }).waitFor();
      await a.goto(`${d.site}/#/kisiler`);
      await a.locator(".kisi", { hasText: "Kız" }).getByRole("button", { name: /^Düzenle/ }).click();
      await a.getByRole("button", { name: "Bağı geri al" }).waitFor();
    } finally {
      await kamerali.close();
      rmSync(klasor, { recursive: true, force: true });
    }
  });

  test("eşin eklediği çocuk listeye alınır; bağ geri alınır; kişi kaldırılır", async () => {
    const satir = a.locator(".kisi", { hasText: "İleride doğacak çocuğum" });
    await a.goto(`${d.site}/#/kisiler`);
    await satir.getByRole("button", { name: /^Düzenle/ }).click();
    await a.getByRole("button", { name: "Bağı geri al" }).waitFor();
    assert.equal(await a.getByRole("button", { name: "Listemden kaldır" }).count(), 0, "önce geri alınmalı");
    await bas(a, "Bağı geri al");
    await satir.getByText("İleride katılacak").waitFor();
    // Bağlama hakkı yoksa (eski eşte kalan kayıt; sunucu kuralı saldirgan-dis testinde) nedeni söylenir.
    await a.context().route("**/api/esles/olustur", (r) => r.fulfill({ status: 400, json: { hata: "gecersiz" } }));
    await satir.getByRole("button", { name: /^Düzenle/ }).click();
    await bas(a, "Listemden kaldır");
    await a.getByRole("dialog").getByRole("button", { name: "Kaldır" }).click();
    await a.getByText("Bu kayda sen ya da onu listesinde tutan").waitFor();
    await bas(a, "Kalsın");
    await bas(a, "Hesabını bağla");
    await baslik(a, "Bu kaydı sen bağlayamazsın");
    await a.context().unroute("**/api/esles/olustur");
    await b.goto(`${d.site}/#/kisiler`);
    await b.getByRole("button", { name: /^Listeme ekle/ }).click();
    await bas(b, "Annesiyim");
    await b.locator(".kisi", { hasText: "İleride doğacak çocuğum" }).waitFor();
    await b.locator(".kisi", { hasText: "Deniz" }).getByRole("button", { name: /^Düzenle/ }).click();
    await bas(b, "Listemden kaldır");
    await b.getByRole("dialog").getByRole("button", { name: "Kaldır" }).click();
    await baslik(b, "Kişilerim");
    assert.equal(await b.locator(".kisi", { hasText: "Deniz" }).count(), 0);
  });

  test("kamera izni yoksa kod elle yazılır", async () => {
    await b.goto(`${d.site}/#/kisiler`);
    await b.evaluate("navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('', 'NotAllowedError')); 0");
    await bas(b, "QR kodu okut");
    await b.getByText("Kamera izni kapalı").waitFor();
    assert.ok(await b.getByLabel("Ya da kodu elle yaz").isEnabled());
  });

  test("telefon kamerasıyla açılan bağlantı girişsizse ne yapılacağını söyler", async () => {
    const p = await sayfaAc();
    await p.goto(`${d.site}/#/esles/${"a".repeat(43)}`);
    await baslik(p, "Biri seninle eşleşmek istiyor");
    await p.getByText("QR kodu okut").waitFor();
  });
});

test("ayarlar ve kurtarma", async () => {
  const p = await sayfaAc();
  const eposta = await hesapAc(p, "Ece");
  await p.goto(`${d.site}/#/ayarlar`);
  assert.equal(await p.getByRole("link", { name: "GitHub’da gör" }).getAttribute("href"), "https://github.com/Apof1");
  await p.getByRole("button", { name: "Düzenle: profil" }).click();
  await baslik(p, "Profilin");
  // Dikdörtgen PNG: ortası kesilip 256x256 JPEG olur.
  const secici = p.locator("input[type=file]");
  await secici.setInputFiles({ name: "bozuk.jpg", mimeType: "image/jpeg", buffer: Buffer.from("resim değil") });
  await p.getByText("Bu dosya açılamadı").waitFor();
  await secici.setInputFiles("design/ikonlar/ikon-512.png");
  await p.locator(".avatar-buyuk canvas").waitFor();
  await p.getByRole("textbox", { name: "Adın" }).fill("Ece @ev");
  await bas(p, "Kaydet");
  await p.getByText("Adda / : @ < > işaretleri kullanılamaz.").waitFor();
  await p.getByRole("textbox", { name: "Adın" }).fill("Ece Nur");
  await bas(p, "Kaydet");
  await p.getByText("Ece Nur").waitFor();
  await p.locator(".profil .avatar canvas").waitFor();
  assert.match((await d.webEnv.KIMLIK.prepare("SELECT jpeg FROM foto").first<string>("jpeg"))!, /^\/9j\//);
  if (process.env.EKRAN) await p.screenshot({ path: process.env.EKRAN, fullPage: true });

  const yeni = `yeni-${eposta}`;
  await p.getByRole("button", { name: "Değiştir: e-posta" }).click();
  await p.getByLabel("Yeni e-posta adresin").fill("bozuk");
  await bas(p, "Kod gönder");
  await p.getByText("Geçerli bir e-posta adresi yaz.").waitFor();
  await p.getByLabel("Yeni e-posta adresin").fill(yeni);
  await bas(p, "Kod gönder");
  await p.getByLabel("6 haneli kod").fill(await postadakiKod(d, yeni));
  await bas(p, "Doğrula");
  await p.getByText(yeni).waitFor();

  await bas(p, "Geçiş anahtarı ekle"); // sanal cihazda zaten var
  await p.getByText("Bu cihazda zaten bir geçiş anahtarın var.").waitFor();
  await bas(p, "Kodları yenile");
  await baslik(p, "Kurtarma kodların");
  const kod = (await p.locator(".kodlar li").first().textContent())!;
  await p.goBack();
  await bas(p, "Kodlara dön");
  await p.getByLabel("Kodları sakladım").check();
  await bas(p, "Ayarlara dön");
  await p.getByText("10 kurtarma kodundan 10 tanesi duruyor").waitFor();

  await bas(p, "Çıkış yap"); // taslak yok, sormaz
  await bas(p, "Giriş yap");
  await bas(p, "E-postayla hesabını kurtar");
  await p.getByLabel("E-posta adresin").fill(yeni);
  await bas(p, "Kod gönder");
  await p.getByLabel("E-postadaki kurtarma kodu").fill(await postadakiKod(d, yeni, 2));
  await bas(p, "Hesabımı kurtar");
  await p.getByText("48 saat henüz dolmadı").waitFor();

  // Başka bir oturumda uyarı görünür ve iptal edilir.
  await p.goto(`${d.site}/#/`);
  await bas(p, "Giriş yap");
  await git(p, "Kurtarma koduyla gir");
  await p.getByLabel("Kurtarma kodu").fill(kod.toLowerCase());
  await bas(p, "Giriş yap");
  await baslik(p, "Hesabına girdin");
  await p.evaluate("navigator.credentials.create = () => Promise.reject(new DOMException('', 'NotAllowedError')); 0");
  await bas(p, "Geçiş anahtarı ekle");
  await p.getByText("işlem yarıda kaldı").waitFor();
  await p.goto(`${d.site}/#/ayarlar`);
  await p.getByText("10 kurtarma kodundan 9 tanesi duruyor").waitFor();
  const cikan = await p.context().browser()!.newContext({ extraHTTPHeaders: { "CF-Connecting-IP": yeniIp() } });
  const q = await cikan.newPage();
  await q.goto(`${d.site}/#/kurtar`);
  await bas(q, "Kodlarım yok");
  await q.getByLabel("E-posta adresin").fill(yeni);
  await bas(q, "Kod gönder");
  await postadakiKod(d, yeni, 3);
  await p.goto(`${d.site}/#/raf`);
  await p.reload();
  await d.webEnv.KIMLIK.prepare("UPDATE oturum SET dogrulama_ms = 0").run();
  await bas(p, "Ben istemedim, iptal et");
  if (await p.getByRole("dialog").waitFor({ timeout: 3000 }).then(() => true, () => false)) await bas(p, "Doğrula");
  await p.getByText("Biri hesabın için").waitFor({ state: "detached" });
  await cikan.close();
});

test("bildirim: sözleşmedeki yük gösterilir, başka siteye yönlendirme kabul edilmez", async () => {
  const p = await sayfaAc(edge, "allow");
  await p.context().grantPermissions(["notifications"], { origin: d.site });
  const cdp = await p.context().newCDPSession(p);
  let kayit = "";
  cdp.on("ServiceWorker.workerRegistrationUpdated", (o) => (kayit = o.registrations[0]?.registrationId ?? kayit));
  await cdp.send("ServiceWorker.enable");
  await p.goto(d.site);
  for (let i = 0; i < 100 && !(kayit && (await p.evaluate("navigator.serviceWorker.ready.then((r) => r.active.state === 'activated')"))); i++) await p.waitForTimeout(50);
  const yuk = (navigate: string) => JSON.stringify({ web_push: 8030, notification: { title: "Günü Gelince", body: "Babanız size bir mesaj gönderdi.", navigate, lang: "tr", silent: false } });
  const oku = () => p.evaluate("navigator.serviceWorker.ready.then((r) => r.getNotifications()).then((l) => l.map((n) => [n.title, n.body, n.data].join(' | ')))") as Promise<string[]>;
  let sayi = 0;
  for (const data of [yuk(`${d.site}/#/mektup/x`), yuk("https://kotu.example/"), "bozuk"]) {
    await cdp.send("ServiceWorker.deliverPushMessage", { origin: d.site, registrationId: kayit, data });
    sayi++;
    for (let i = 0; i < 200 && (await oku()).length < sayi; i++) await p.waitForTimeout(50);
  }
  assert.deepEqual((await oku()).sort(), [
    `Günü Gelince | Babanız size bir mesaj gönderdi. | ${d.site}/`,
    `Günü Gelince | Babanız size bir mesaj gönderdi. | ${d.site}/#/mektup/x`,
    `Günü Gelince | Bir mesajınız var. | ${d.site}/`,
  ]);
});

test("açılışta duran bildirim aboneliği sessizce yinelenir", async () => {
  const p = await sayfaAc(edge, "allow");
  await hesapAc(p, "Efe");
  await p.context().grantPermissions(["notifications"], { origin: d.site });
  await p.context().addInitScript("PushManager.prototype.getSubscription = async () => ({ endpoint: 'https://fcm.googleapis.com/x', toJSON: () => ({ endpoint: 'yinelenen' }), unsubscribe: async () => (localStorage.birakildi = '1') })");
  const istek = p.waitForRequest("**/api/bildirim/push-ekle");
  await p.reload();
  assert.deepEqual((await istek).postDataJSON(), { abonelik: { endpoint: "yinelenen" } });
  // Oturum başka yerden kapatılmış olsa da çıkış aboneliği cihazdan kaldırır.
  await p.goto(`${d.site}/#/ayarlar`);
  await baslik(p, "Ayarlar");
  await p.route("**/api/bildirim/dene", (r) => r.fulfill({ json: { giden: 1 } }));
  await bas(p, "Deneme bildirimi gönder");
  await p.getByText("Gönderildi. Bir dakika içinde görünmezse").waitFor();
  await d.webEnv.KIMLIK.prepare("DELETE FROM oturum").run();
  await bas(p, "Çıkış yap");
  await baslik(p, "Bugün yaz, yıllar sonra okunsun.");
  assert.equal(await p.evaluate("localStorage.birakildi"), "1");
});

test("service worker: yalnızca kabuk saklanır, çevrimdışı açılışta durum söylenir", async () => {
  const ilk = await sayfaAc(edge, "allow");
  await hesapAc(ilk, "Can");
  const p = await ilk.context().newPage(); // passkey için CDP bağlı sayfada "online" olayı düşmüyor
  await p.goto(`${d.site}/#/kisiler`);
  await baslik(p, "Kişilerim");
  await p.evaluate("navigator.serviceWorker.ready.then(() => 0)");
  await p.reload();
  await baslik(p, "Kişilerim");
  const yollar = (await p.evaluate(
    "caches.keys().then((k) => Promise.all(k.map((x) => caches.open(x).then((c) => c.keys())))).then((r) => r.flat().map((x) => new URL(x.url).pathname))",
  )) as string[];
  assert.ok(yollar.includes("/") && yollar.includes("/app.js"));
  assert.deepEqual(yollar.filter((y) => y.startsWith("/api")), []);
  await p.context().setOffline(true);
  await p.reload();
  await baslik(p, "Bağlantı yok");
  await p.context().setOffline(false); // "online" olayı kendiliğinden yeniden dener
  await baslik(p, "Kişilerim");
});

test("konsolda CSP ihlali ya da hata yok", () => assert.deepEqual(sorunlar, []));
