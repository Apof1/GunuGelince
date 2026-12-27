// Yeni cihaz onayı ve authenticator ile kurtarma, gerçek ekranlardan.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Duzenek, kur } from "../tools/duzenek.ts";
import { cihaz, passkeyliCihaz, postadakiKod, tarayiciKapat, uyeAc } from "../workers/web/deneme.ts";
import { totp } from "../workers/web/totp.ts";

let d: Duzenek;
before(async () => void (d = await kur()));
after(async () => void (await Promise.all([tarayiciKapat(), d.kapat()])));

const bas = (p: Page, ad: string) => p.getByRole("button", { name: ad, exact: true }).click();
const baslik = (p: Page, ad: string) => p.getByRole("heading", { level: 1, name: ad }).waitFor();

test("yeni cihaz bekler, eski cihaz sayıyı yazınca kendiliğinden açılır; sonra çıkarılabilir", async () => {
  const a = await uyeAc(d, "Deniz");
  const [eski, c] = [a.sayfa, await passkeyliCihaz(d, a)];
  const yeni = c.sayfa;
  await yeni.goto(`${d.site}/#/kisiler`);
  await yeni.reload();
  await bas(yeni, "Giriş yap");
  await bas(yeni, "Geçiş anahtarıyla gir");
  await baslik(yeni, "Bu cihazı onayla");
  const sayi = (await yeni.locator(".dogrulama").textContent())!;
  await yeni.goto(`${d.site}/#/raf`); // başka adres de aynı kapıya çıkar
  await yeni.reload();
  await baslik(yeni, "Bu cihazı onayla");
  await yeni.getByRole("link", { name: /Kurtarma kodu, authenticator/ }).click();
  await baslik(yeni, "Kurtarma kodunu gir");
  await yeni.goBack();

  await eski.goto(`${d.site}/#/raf`);
  await eski.reload();
  await eski.getByText("Yeni bir cihaz hesabına girmek istiyor").waitFor();
  await bas(eski, "Sayıyı yaz");
  await eski.getByLabel("6 haneli kod").fill(sayi === "000000" ? "000001" : "000000");
  await bas(eski, "Onayla");
  await eski.getByText("Sayı tutmadı").waitFor();
  await eski.getByLabel("6 haneli kod").fill(sayi);
  await bas(eski, "Onayla");
  await eski.getByText("Yeni bir cihaz hesabına girmek istiyor").waitFor({ state: "detached" });
  await baslik(yeni, "Raf henüz boş");

  await eski.goto(`${d.site}/#/ayarlar`);
  await eski.getByText("Şu an kullandığın cihaz").waitFor();
  await eski.getByRole("button", { name: /^Çıkar:/ }).click();
  await eski.getByRole("dialog").getByRole("button", { name: "Çıkar" }).click();
  await eski.getByRole("button", { name: /^Çıkar:/ }).waitFor({ state: "detached" });
  assert.equal((await c.get("/api/durum")).govde.girisli, false);
});

test("Ayarlar'dan authenticator bağlanır; cihazını yitiren e-posta kodu ve uygulama koduyla girip yeni anahtar kurar", async () => {
  const a = await uyeAc(d, "Umut");
  const p = a.sayfa;
  await p.goto(`${d.site}/#/ayarlar`);
  await p.reload();
  await bas(p, "Uygulama bağla");
  await baslik(p, "Authenticator bağla");
  const adres = new URL((await p.getByRole("link", { name: "Bu telefondaki uygulamada aç" }).getAttribute("href"))!);
  const sir = adres.searchParams.get("secret")!;
  assert.equal(adres.searchParams.get("issuer"), "Günü Gelince");
  const kod = (fark: number) => totp(sir, Math.floor(Date.now() / 30_000) + fark);
  await p.getByLabel("Authenticator uygulamasındaki 6 hane").fill(await kod(-1));
  await bas(p, "Bağla");
  await bas(p, "Yeniden bağla"); // bağlı görünüyor; yarım kalan kurulum eskisini bozmaz
  await baslik(p, "Authenticator bağla");

  const { sayfa: y } = await cihaz(d);
  await bas(y, "Giriş yap");
  await bas(y, "Authenticator uygulamasıyla kurtar");
  await y.getByLabel("E-posta adresin").fill(a.eposta);
  await bas(y, "Onay kodu gönder");
  await y.getByLabel("6 haneli kod").fill(await postadakiKod(d, a.eposta, 2));
  await bas(y, "Devam et");
  await y.getByLabel("Authenticator uygulamasındaki 6 hane").fill(await kod(0));
  await bas(y, "Hesabımı kurtar");
  await baslik(y, "Hesabına girdin");
  await bas(y, "Geçiş anahtarı ekle");
  await y.getByText("Geçiş anahtarın eklendi").waitFor();

  // Kurtarmayla girip anahtar eklemeden 10 dakika geçiren kişi yolda kalmasın.
  await d.webEnv.KIMLIK.prepare("UPDATE oturum SET kurtarma = 1, dogrulama_ms = 0 WHERE uye_id = ?").bind(a.id).run();
  await y.goto(`${d.site}/#/ayarlar`);
  await y.reload();
  await bas(y, "Kodları yenile");
  await y.getByRole("link", { name: "Ayarlar’dan yeni bir geçiş anahtarı ekle" }).click();
  await y.getByRole("dialog").waitFor({ state: "detached" });
});
