// Yeni ekranların denetimi (bot onayı, cihaz onayı, authenticator, profil, gönderim): b, c, a, p, g kapanan bulgular, s sağlam bulunanlar.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Duzenek, kur } from "../tools/duzenek.ts";
import { type Cihaz, type Hesap, passkeyliCihaz, tarayiciKapat, uyeAc } from "../workers/web/deneme.ts";
import { botluCsp } from "../workers/web/http.ts";
import { totp } from "../workers/web/totp.ts";

let d: Duzenek;
before(async () => void (d = await kur()));
after(async () => (await tarayiciKapat(), await d.kapat())); // önce tarayıcı: açık kalan raf durumu yoklamayı sürdürüyor

const bas = (p: Page, ad: string) => p.getByRole("button", { name: ad, exact: true }).click();
const baslik = (p: Page, ad: string) => p.getByRole("heading", { level: 1, name: ad }).waitFor();
const adres = (p: Page) => new URL(p.url()).hash;
const bekle = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function ac(p: Page, yol: string) {
  await p.goto(`${d.site}/${yol}`);
  await p.reload();
}
async function uye(ad: string): Promise<Hesap> {
  const a = await uyeAc(d, ad);
  a.sayfa.setDefaultTimeout(10_000);
  await a.sayfa.setViewportSize({ width: 375, height: 812 });
  return a;
}
async function onayaKadar(p: Page, metin = "deneme mektubu") {
  await ac(p, "#/yaz");
  await p.getByLabel("Mektubun").fill(metin);
  await bas(p, "Kime?");
  await p.getByRole("checkbox", { name: "Kendim" }).check();
  await bas(p, "Gününü seç");
  await p.getByLabel("Açılacağı gün").fill("2045-04-14");
  await bas(p, "Devam et");
  await baslik(p, "Göndermeye hazır mı?");
}
const gonder = async (p: Page) => (await onayaKadar(p), await bas(p, "Gönder"), await p.getByText("saniye sonra rafa").waitFor());

// ---- Gönderim

test("g1: yanıt beklenirken geri dönüp yeni mektuba başlayan kişi 5 saniye sonra rafa atılmaz", async () => {
  const p = (await uye("Gun")).sayfa;
  await onayaKadar(p);
  await p.route("**/api/mektup/listele", async (r) => (await bekle(2500), r.continue().catch(() => {})));
  await bas(p, "Gönder");
  await p.waitForURL(/#\/mektup\//);
  await p.goBack();
  await p.getByLabel("Mektubun").waitFor();
  await p.getByLabel("Mektubun").pressSequentially("yeni mektup", { delay: 20 });
  for (let i = 0; i < 9; i++) (await bekle(1000), adres(p) === "#/yaz" && (await p.keyboard.type("a")));
  assert.equal(adres(p), "#/yaz");
});

test("g2: yalnızca click gönderen yardımcı teknolojiyle 'Burada kal' çalışır", async () => {
  const p = (await uye("Ses")).sayfa;
  await gonder(p);
  await p.getByRole("button", { name: "Burada kal" }).dispatchEvent("click");
  await bekle(6500);
  assert.match(adres(p), /^#\/mektup\//);
});

test("g3: yalnızca click ile açılan 'Vazgeç' penceresi sayaçla kapanmaz", async () => {
  const p = (await uye("Vaz")).sayfa;
  await gonder(p);
  await p.getByRole("button", { name: "Vazgeç", exact: true }).dispatchEvent("click");
  await p.getByRole("dialog").waitFor();
  await bekle(6500);
  assert.equal(await p.getByRole("dialog").count(), 1);
});

for (const dugme of ["Mektubu düzenle", "Vazgeç"])
  test(`g4: sayaç sürerken '${dugme}' ilk basışta çalışır`, async () => {
    const p = (await uye("Tik")).sayfa;
    await gonder(p);
    await bekle(300);
    const k = (await p.locator(".eylemler").getByText(dugme, { exact: true }).boundingBox())!;
    await p.mouse.move(k.x + k.width / 2, k.y + k.height / 2);
    await p.mouse.down();
    await bekle(80);
    await p.mouse.up();
    await bekle(1500);
    if (dugme === "Vazgeç") assert.equal(await p.getByRole("dialog").count(), 1);
    else assert.match(adres(p), /^#\/yaz\//);
  });

test("g6: telefonda 'Mektubu düzenle'ye dokunmak başka düğmeye basmaz", async () => {
  const a = await uye("Dok");
  const p = a.sayfa;
  await a.cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await gonder(p);
  await bekle(300);
  const k = (await p.getByRole("link", { name: "Mektubu düzenle" }).boundingBox())!;
  const nokta = { x: k.x + k.width / 3, y: k.y + 14 }; // düğmenin üst yarısı
  await a.cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [nokta] });
  await bekle(80);
  await a.cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await bekle(1500);
  assert.deepEqual([adres(p).slice(0, 6), await p.getByRole("dialog").locator("h2").allTextContents()], ["#/yaz/", []]);
});

test("g5: düzeltmeyi kaydedince sayaç çıkmaz (karar: yalnızca yeni gönderimde)", async () => {
  const p = (await uye("Duz")).sayfa;
  await gonder(p);
  await bas(p, "Burada kal");
  await p.getByRole("link", { name: "Mektubu düzenle" }).click();
  await p.getByLabel("Mektubun").fill("düzeltilmiş");
  await bas(p, "Kime?");
  await bas(p, "Gününü seç");
  await bas(p, "Devam et");
  await bas(p, "Değişikliği kaydet");
  await baslik(p, "Mum yanıyor");
  assert.equal(await p.getByText("saniye sonra rafa").count(), 0);
});

// ---- Turnstile (Cloudflare'e gidilmez, betik burada uydurulur)

const IYI = `window.turnstile={render(k,a){window.__n=(window.__n||0)+1;setTimeout(()=>a.callback("onay"+window.__n),50);return "w"},remove(){}}`;
async function botlu(p: Page, betik: (kacinci: number) => string | null) {
  let n = 0;
  await p.route(`${d.site}/`, async (r) => {
    const y = await r.fetch();
    await r.fulfill({ response: y, headers: { ...y.headers(), "content-security-policy": botluCsp(y.headers()["content-security-policy"]!) } });
  });
  await p.route("**/api/durum", async (r) => {
    const y = await r.fetch().catch(() => null); // sayfa kapanırken yarım kalan yoklama
    if (!y) return;
    const g = await y.json();
    await r.fulfill({ response: y, json: { ...g, botAnahtari: "deneme" } });
  });
  await p.route("**/api/giris/basla", async (r) => {
    // Sunucudaki kural (workers/web/index.ts): oturum yoksa onay şart.
    const cookie = (await p.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
    const { girisli } = (await (await fetch(`${d.site}/api/durum`, { headers: { cookie } })).json()) as { girisli: boolean };
    return girisli || r.request().headers()["x-bot-onayi"] ? r.continue() : r.fulfill({ status: 403, json: { hata: "bot-onayi" } });
  });
  await p.route("https://challenges.cloudflare.com/**", (r) => {
    const b = betik(++n);
    return b === null ? r.abort() : r.fulfill({ contentType: "text/javascript", body: b });
  });
}
const cik = async (p: Page) => (await ac(p, "#/ayarlar"), await bas(p, "Çıkış yap"), await baslik(p, "Bugün yaz, yıllar sonra okunsun."));

test("b0: sayfa yenilenince bot onayıyla giriliyor (düzeneğin kendisi doğru)", async () => {
  const p = (await uye("Bot")).sayfa;
  await botlu(p, () => IYI);
  await cik(p);
  await p.reload();
  await bas(p, "Giriş yap");
  await bas(p, "Geçiş anahtarıyla gir");
  await baslik(p, "Raf henüz boş");
});

test("b1: çıkış yapıp sayfayı yenilemeden yeniden girilebilir", async () => {
  const p = (await uye("Bot")).sayfa;
  await botlu(p, () => IYI);
  await cik(p);
  await bas(p, "Giriş yap");
  await bas(p, "Geçiş anahtarıyla gir");
  await Promise.race([baslik(p, "Raf henüz boş"), p.locator(".eylem-hatasi").waitFor()]);
  assert.equal(await p.locator(".eylem-hatasi").allTextContents().then(String), "");
});

test("b2: betik ilk seferde yüklenemezse yeniden denemek işe yarar", async () => {
  const p = (await uye("Bot")).sayfa;
  await botlu(p, (n) => (n === 1 ? null : IYI));
  await cik(p);
  await p.reload();
  await bas(p, "Giriş yap");
  await bekle(1000);
  await bas(p, "Geçiş anahtarıyla gir"); // ekran açılırken yüklenemeyen betik burada yeniden denenir
  await baslik(p, "Raf henüz boş");
});

test("b3: Turnstile hiç yanıt vermezse düğme sonsuza dek kilitli kalmaz", async () => {
  const p = (await uye("Bot")).sayfa;
  await botlu(p, () => `window.turnstile={render(k,a){window.__a=Object.keys(a).join();return "w"},remove(){}}`);
  await cik(p);
  await p.clock.install();
  await p.reload();
  await bas(p, "Giriş yap");
  await bas(p, "Geçiş anahtarıyla gir");
  await p.clock.runFor(10 * 60_000);
  assert.equal(await p.locator("[aria-busy]").count(), 0);
});

// ---- Yeni cihaz

async function bekleyenCihaz(a: Cihaz): Promise<{ c: Cihaz; sayi: string }> {
  const c = await passkeyliCihaz(d, a);
  c.sayfa.setDefaultTimeout(10_000);
  await c.sayfa.setViewportSize({ width: 375, height: 812 });
  await ac(c.sayfa, "#/raf");
  await bas(c.sayfa, "Giriş yap");
  await bas(c.sayfa, "Geçiş anahtarıyla gir");
  await baslik(c.sayfa, "Bu cihazı onayla");
  return { c, sayi: (await c.sayfa.locator(".dogrulama").textContent())! };
}

test("c1: eski cihazda raf zaten açıksa uyarı kendiliğinden gelir", async () => {
  const a = await uye("Eski");
  await ac(a.sayfa, "#/raf");
  await baslik(a.sayfa, "Raf henüz boş");
  await bekleyenCihaz(a);
  await a.sayfa.getByText("Yeni bir cihaz hesabına girmek istiyor").waitFor({ timeout: 20_000 });
});

test("c2: isteği düşmüş cihazın uyarısı pencere kapatılınca kalkar", async () => {
  const a = await uye("Eski");
  await bekleyenCihaz(a);
  await ac(a.sayfa, "#/raf");
  await a.sayfa.getByRole("button", { name: "Sayıyı yaz" }).waitFor();
  await d.webEnv.KIMLIK.prepare("DELETE FROM cihaz WHERE uye_id = ? AND onayli = 0").bind(a.id).run();
  await bas(a.sayfa, "Sayıyı yaz");
  await a.sayfa.getByLabel("6 haneli kod").fill("123456");
  await bas(a.sayfa, "Onayla");
  await a.sayfa.getByText("Bu istek düştü").waitFor();
  await a.sayfa.getByRole("dialog").getByRole("button", { name: "Vazgeç" }).click();
  await bekle(1500);
  assert.equal(await a.sayfa.getByText("Yeni bir cihaz hesabına girmek istiyor").count(), 0);
});

test("c3: reddedilen yeni cihaza neden başa döndüğü söylenir", async () => {
  const a = await uye("Eski");
  const { c } = await bekleyenCihaz(a);
  await ac(a.sayfa, "#/raf");
  await bas(a.sayfa, "Ben değilim, reddet");
  await baslik(c.sayfa, "Bugün yaz, yıllar sonra okunsun.");
  assert.match((await c.sayfa.locator("#ekran").textContent())!, /onay|redded|süre/i);
});

test("c4: aynı anda bekleyen iki cihaz birbirinden ayırt edilir", async () => {
  const a = await uye("Eski");
  const { c } = await bekleyenCihaz(a);
  await bekleyenCihaz(c); // anahtarın sayacı geri gitmesin diye ilkinden kopyalanır
  await ac(a.sayfa, "#/raf");
  await a.sayfa.locator(".can-kutu .not-hata").first().waitFor();
  const u = await a.sayfa.locator(".can-kutu .not-hata p").allTextContents();
  assert.equal(u.length, 2);
  assert.notEqual(u[0], u[1]);
});

test("c5: cihaz onayı düşen sekme kendiliğinden onay ekranına geçer", async () => {
  const p = await uye("Sekme").then(async (a) => {
    await ac(a.sayfa, "#/raf");
    await baslik(a.sayfa, "Raf henüz boş");
    // Başka sekmede yeniden girilmiş, cihaz onaysız: bu sekme eski oturumu biliyor.
    await d.webEnv.KIMLIK.prepare("UPDATE cihaz SET onayli = 0 WHERE uye_id = ?").bind(a.id).run();
    return a.sayfa;
  });
  await p.getByRole("link", { name: "Kişilerim" }).click();
  await baslik(p, "Bu cihazı onayla");
});

// ---- Authenticator ve kurtarma

test("a1: kurulum sürerken sayfa yenilenirse uygulamaya eklenen kod hâlâ geçer", async () => {
  const p = (await uye("Oto")).sayfa;
  await ac(p, "#/ayarlar");
  await bas(p, "Uygulama bağla");
  await baslik(p, "Authenticator bağla");
  const sir = () => p.getByRole("link", { name: "Bu telefondaki uygulamada aç" }).getAttribute("href").then((h) => new URL(h!).searchParams.get("secret")!);
  const ilk = await sir();
  await p.reload(); // iPhone, uygulamaya geçip dönünce sayfayı yeniden yükleyebilir
  await baslik(p, "Authenticator bağla");
  await p.getByLabel("Authenticator uygulamasındaki 6 hane").fill(await totp(ilk, Math.floor(Date.now() / 30_000)));
  await bas(p, "Bağla");
  await Promise.race([baslik(p, "Ayarlar"), p.locator(".alan-hata:visible").waitFor()]);
  assert.equal(await p.locator(".alan-hata:visible").allTextContents().then(String), "");
});

test("a2: kurtarmayla girip düzenleme yapan kişi, anahtar eklemek için düzeltmesini bırakmak zorunda kalmaz", async () => {
  const a = await uye("Kur");
  const p = a.sayfa;
  await gonder(p);
  await bas(p, "Burada kal");
  await p.reload();
  await d.webEnv.KIMLIK.prepare("UPDATE oturum SET kurtarma = 1 WHERE uye_id = ?").bind(a.id).run();
  await p.reload();
  await p.getByRole("link", { name: "Mektubu düzenle" }).click();
  await p.getByLabel("Mektubun").fill("uzun uzun düzeltilmiş metin");
  await d.webEnv.KIMLIK.prepare("UPDATE oturum SET dogrulama_ms = 0 WHERE uye_id = ?").bind(a.id).run(); // 10 dakika geçti
  await bas(p, "Kime?");
  await bas(p, "Gününü seç");
  await bas(p, "Devam et");
  await bas(p, "Değişikliği kaydet");
  await p.getByRole("link", { name: "Ayarlar’dan yeni bir geçiş anahtarı ekle" }).click();
  await bekle(1000);
  assert.deepEqual(await p.getByRole("dialog").locator("h2").allTextContents(), []);
});

test("a3: çıkıştan sonra kurtarma ekranında önceki kişinin adresi durmaz", async () => {
  const a = await uye("Ortak");
  const p = a.sayfa;
  await ac(p, "#/ayarlar");
  await bas(p, "Çıkış yap");
  await bas(p, "Giriş yap");
  await bas(p, "Authenticator uygulamasıyla kurtar");
  await p.getByLabel("E-posta adresin").fill("onceki@deneme.example");
  await bas(p, "Onay kodu gönder");
  await baslik(p, "Onay kodunu yaz");
  await p.goto(`${d.site}/#/`);
  await bas(p, "Giriş yap");
  await bas(p, "Geçiş anahtarıyla gir");
  await baslik(p, "Raf henüz boş");
  await p.goto(`${d.site}/#/ayarlar`);
  await bas(p, "Çıkış yap");
  await bas(p, "Giriş yap");
  await bas(p, "Authenticator uygulamasıyla kurtar");
  assert.equal(await p.getByLabel("E-posta adresin").inputValue(), "");
});

// ---- Profil

const resimYap = (p: Page, tur: string, kod: string) => p.evaluate(`(() => { const c = document.createElement("canvas"); const x = c.getContext("2d"); ${kod}; return c.toDataURL("${tur}").split(",")[1] })()`).then((b) => Buffer.from(b as string, "base64"));
const profilAc = async (p: Page) => (await ac(p, "#/ayarlar"), await p.getByRole("button", { name: "Düzenle: profil" }).click(), await baslik(p, "Profilin"));
const sec = (p: Page, name: string, mimeType: string, buffer: Buffer) => p.locator("input[type=file]").setInputFiles({ name, mimeType, buffer });
const piksel = (p: Page, x: number, y: number) => p.evaluate(`[...document.querySelector(".avatar-buyuk canvas").getContext("2d").getImageData(${x}, ${y}, 1, 1).data]`) as Promise<number[]>;

test("p1: EXIF (konum) sunucuya gitmez, yan çekilmiş fotoğraf düz durur", async () => {
  const a = await uye("Foto");
  const p = a.sayfa;
  await profilAc(p);
  const ham = await resimYap(p, "image/jpeg", `c.width=200;c.height=100;x.fillStyle="#f00";x.fillRect(0,0,100,100);x.fillStyle="#00f";x.fillRect(100,0,100,100)`);
  // TIFF: II, 1 kayıt: Orientation(0x0112)=6; arkasına aranacak yazı.
  const tiff = Buffer.concat([Buffer.from("49492a0008000000010012010300010000000600000000000000", "hex"), Buffer.from("GPSKONUM-41.01-28.97")]);
  const app1 = Buffer.concat([Buffer.from("Exif\0\0"), tiff]);
  const boy = Buffer.alloc(2);
  boy.writeUInt16BE(app1.length + 2);
  await sec(p, "x.jpg", "image/jpeg", Buffer.concat([ham.subarray(0, 2), Buffer.from([0xff, 0xe1]), boy, app1, ham.subarray(2)]));
  await p.locator(".avatar-buyuk canvas").waitFor();
  const [ust, alt] = [await piksel(p, 128, 40), await piksel(p, 128, 216)];
  assert.ok(ust[0]! > 200 && alt[2]! > 200, `üst ${ust} alt ${alt}`);
  await bas(p, "Kaydet");
  await baslik(p, "Ayarlar");
  const foto = Buffer.from((await a.get("/api/profil")).govde.foto, "base64").toString("latin1");
  assert.doesNotMatch(foto, /Exif|GPSKONUM/);
});

test("p2: saydam resmin zemini siyah olmaz", async () => {
  const p = (await uye("Foto")).sayfa;
  await profilAc(p);
  await sec(p, "x.png", "image/png", await resimYap(p, "image/png", `c.width=c.height=100;x.fillStyle="#f00";x.fillRect(40,40,20,20)`));
  await p.locator(".avatar-buyuk canvas").waitFor();
  const r = await piksel(p, 10, 128);
  assert.ok(r[0]! > 60, `zemin ${r}`);
});

test("p3: fotoğraf hazırlanırken basılan Kaydet fotoğrafı sessizce düşürmez", async () => {
  const a = await uye("Foto");
  const p = a.sayfa;
  await profilAc(p);
  await p.evaluate(`{ const eski = createImageBitmap; globalThis.createImageBitmap = async (...x) => (await new Promise((r) => setTimeout(r, 1500)), eski(...x)); }`); // yavaş telefon, büyük fotoğraf
  await sec(p, "x.png", "image/png", await resimYap(p, "image/png", `c.width=c.height=100;x.fillRect(0,0,100,100)`));
  await bas(p, "Kaydet");
  await baslik(p, "Ayarlar");
  assert.ok((await a.get("/api/profil")).govde.foto);
});

test("p4: resim olmayan ve HEIC dosyada anlaşılır söz; aynı ekranda kalınır, sonra düzgün dosya seçilebilir", async () => {
  const p = (await uye("Foto")).sayfa;
  await profilAc(p);
  await sec(p, "x.heic", "image/heic", Buffer.from("00000018667479706865696300000000", "hex"));
  await p.getByText("Bu dosya açılamadı").waitFor();
  await sec(p, "x.txt", "text/plain", Buffer.from("merhaba"));
  await p.getByText("Bu dosya açılamadı").waitFor();
  await sec(p, "x.png", "image/png", await resimYap(p, "image/png", `c.width=9000;c.height=5000;x.fillRect(0,0,9000,5000)`));
  await p.locator(".avatar-buyuk canvas").waitFor();
  assert.equal(await p.getByText("Bu dosya açılamadı").count(), 0);
});

// ---- Alıcısı yazılamaz olmuş bekleyen mektup

test("y1: tek alıcısı kaldırılmış mektup düzenlenirken kişi neden seçili olmadığını anlar ve kaydedebilir", async () => {
  const a = await uye("Yaz");
  const p = a.sayfa;
  const { govde } = await a.post("/api/kisi/ileride", { ad: "Umut", iliski: "cocuk", ben: "baba", dogumTarihi: null });
  assert.ok(govde.kisi);
  await ac(p, "#/yaz");
  await p.getByLabel("Mektubun").fill("Umut'a");
  await bas(p, "Kime?");
  await p.getByRole("checkbox", { name: "Umut" }).check();
  await bas(p, "Gününü seç");
  await p.getByLabel("Açılacağı gün").fill("2045-04-14");
  await bas(p, "Devam et");
  await bas(p, "Gönder");
  await bas(p, "Burada kal");
  await p.route("**/api/kisiler", async (r) => {
    const y = await r.fetch();
    const g = await y.json();
    await r.fulfill({ response: y, json: { ...g, kisiler: g.kisiler.map((k: object) => ({ ...k, yazilabilir: false })) } });
  });
  await p.getByRole("link", { name: "Mektubu düzenle" }).click();
  await p.getByLabel("Mektubun").fill("Umut'a, düzeltilmiş");
  await bas(p, "Kime?");
  await baslik(p, "Kime yazıyorsun?");
  const ekran = await p.locator("#ekran").textContent();
  await p.getByRole("checkbox", { name: "Kendim" }).check();
  await bas(p, "Gününü seç");
  await bas(p, "Devam et");
  await p.getByText("Alıcılardan biri artık listende yok").waitFor();
  assert.ok(await p.getByRole("button", { name: "Değişikliği kaydet" }).isDisabled());
  await bas(p, "Alıcıları seç");
  await bas(p, "Gününü seç");
  await bas(p, "Devam et");
  await bas(p, "Değişikliği kaydet");
  await baslik(p, "Mum yanıyor");
  assert.match(ekran!, /artık|kaldır/i, ekran!);
});

// ---- 375 px, iki tema

test("e1: yeni ekranlarda yatay taşma yok (görüntüler alınır)", async () => {
  const klasor = process.env.GORUNTU ?? "";
  if (klasor) mkdirSync(klasor, { recursive: true });
  const a = await uye("Abdurrahman Gazi Uzunisimlioğlu");
  const tasan: string[] = [];
  const cek = async (p: Page, ad: string) => {
    for (const colorScheme of ["light", "dark"] as const) {
      await p.emulateMedia({ colorScheme });
      for (const width of [375, 320]) {
        await p.setViewportSize({ width, height: 812 });
        const fark = (await p.evaluate("document.documentElement.scrollWidth - innerWidth")) as number;
        if (fark > 0) tasan.push(`${ad} ${width} ${fark}px`);
      }
      await p.setViewportSize({ width: 375, height: 812 });
      if (klasor) await p.screenshot({ path: `${klasor}/${ad}-${colorScheme}.png`, fullPage: true });
    }
  };
  const { c } = await bekleyenCihaz(a);
  await cek(c.sayfa, "onay-bekle");
  const p = a.sayfa;
  await ac(p, "#/raf");
  await p.getByText("Yeni bir cihaz").waitFor();
  await cek(p, "raf-uyari");
  await bas(p, "Sayıyı yaz");
  await cek(p, "sayi-yaz");
  await ac(p, "#/ayarlar");
  await baslik(p, "Ayarlar");
  await cek(p, "ayarlar");
  await bas(p, "Uygulama bağla");
  await baslik(p, "Authenticator bağla");
  await cek(p, "auth-bagla");
  await profilAc(p);
  await cek(p, "profil");
  await onayaKadar(p);
  await p.clock.install();
  await bas(p, "Gönder");
  await p.getByText("saniye sonra rafa").waitFor();
  await p.clock.pauseAt(Date.now() + 3000);
  await bekle(3000);
  await cek(p, "gonderildi");
  assert.deepEqual(tasan, []);
});

test("b4: oturumu kendiliğinden düşen kişi de yenilemeden yeniden girebilir", async () => {
  const a = await uye("Bot");
  const p = a.sayfa;
  await botlu(p, () => IYI);
  await ac(p, "#/raf");
  await baslik(p, "Raf henüz boş");
  await d.webEnv.KIMLIK.prepare("DELETE FROM oturum WHERE uye_id = ?").bind(a.id).run();
  await p.getByRole("link", { name: "Kişilerim" }).click();
  await bas(p, "Giriş yap");
  await bas(p, "Geçiş anahtarıyla gir");
  await Promise.race([baslik(p, "Kişilerim"), p.locator(".eylem-hatasi").waitFor()]);
  assert.equal(await p.locator(".eylem-hatasi").allTextContents().then(String), "");
});

// ---- Sağlam bulunanlar

test("s1: az hareket ayarında da rafa döner; geri tuşu ve yenileme yeniden saydırmaz; klavye sayacı durdurur", async () => {
  const p = (await uye("Sag")).sayfa;
  await p.emulateMedia({ reducedMotion: "reduce" });
  await gonder(p);
  await p.locator("main.raf").waitFor();
  await p.goBack();
  await baslik(p, "Mum yanıyor");
  await p.reload();
  await baslik(p, "Mum yanıyor");
  assert.equal(await p.getByText("saniye sonra rafa").count(), 0);
  await p.goto(`${d.site}/#/raf`);
  await gonder(p);
  await p.keyboard.press("Tab");
  await bekle(6000);
  assert.match(adres(p), /^#\/mektup\//);
});

test("s2: bir sekme gönderip rafa dönerken öteki sekmede yazılan yeni mektup kaybolmaz", async () => {
  const p = (await uye("Sag")).sayfa;
  await onayaKadar(p, "birinci mektup");
  const q = await p.context().newPage();
  await q.goto(`${d.site}/#/yaz`);
  await bas(p, "Gönder");
  await p.getByText("saniye sonra rafa").waitFor();
  await bekle(1000);
  await q.getByLabel("Mektubun").fill("ikinci mektup");
  await p.locator("main.raf").waitFor();
  await bekle(1000);
  assert.match((await p.evaluate("JSON.stringify(localStorage)")) as string, /ikinci mektup/);
  assert.equal(await q.getByLabel("Mektubun").inputValue(), "ikinci mektup");
});

test("s3: onay beklerken bağlantı kesilip gelirse ekran kalır, onaydan sonra kendiliğinden açılır; önce hiçbir veri görünmez", async () => {
  const a = await uye("Sag");
  const { c, sayi } = await bekleyenCihaz(a);
  for (const yol of ["/api/mektup/listele", "/api/kisiler", "/api/profil"]) assert.equal((await c.get(yol)).govde.hata, "cihaz-onayi");
  for (const yol of ["#/ayarlar", "#/yaz", "#/kisiler", "#/"]) (await c.sayfa.goto(`${d.site}/${yol}`), await baslik(c.sayfa, "Bu cihazı onayla"));
  assert.doesNotMatch(await c.sayfa.content(), new RegExp(a.eposta));
  await c.sayfa.context().setOffline(true);
  await bekle(4000);
  await baslik(c.sayfa, "Bu cihazı onayla");
  await ac(a.sayfa, "#/raf");
  await bas(a.sayfa, "Sayıyı yaz");
  await a.sayfa.getByLabel("6 haneli kod").fill(sayi);
  await bas(a.sayfa, "Onayla");
  await c.sayfa.context().setOffline(false);
  await baslik(c.sayfa, "Kişilerim"); // girişten önce son istenen adres
});

test("s4: yalnızca kendine değil, mühürlenen zarf her açılışta mührü yeniden basar; az harekette bekletmez", async () => {
  const a = await uye("Sag");
  const p = a.sayfa;
  await gonder(p);
  await bas(p, "Burada kal");
  const yol = adres(p);
  await d.kasaEnv.MEKTUPLAR.prepare("INSERT INTO deneme_saat (ms) VALUES (?)").bind(Date.now() + 6 * 3_600_000).run();
  try {
    await d.cron();
    for (let i = 0; i < 2; i++) {
      await p.goto(`${d.site}/#/raf`);
      await p.goto(`${d.site}/${yol}`);
      await p.locator(".basiliyor").waitFor({ timeout: 3000 });
      await p.locator(".basildi").waitFor();
    }
  } finally {
    await d.saat(null);
  }
});
