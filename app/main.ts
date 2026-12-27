// Açılış ve yönlendirme. Ekranlar kendi modüllerinde.
import { UYGULAMA_ADI } from "../shared/metin.ts";
import { cikisiDinle, onaySayisi, oturum, oturumBekle, oturumuUnut, oturumYukle } from "./api.ts";
import { aboneligiTazele, ayarlar } from "./ayarlar.ts";
import { onayBekle } from "./cihaz.ts";
import { baslik, dugme, e } from "./dom.ts";
import { esles } from "./esles.ts";
import { karsilama, kayit, kurtar } from "./giris.ts";
import { ApiHatasi } from "./hata.ts";
import { kisiler } from "./kisiler.ts";
import { mektup } from "./mektup.ts";
import { raf } from "./raf.ts";
import { bekci, bekciKoy, type Ekran, git, type Sayfa } from "./sayfa.ts";
import * as taslak from "./taslak.ts";
import { yaz } from "./yaz.ts";

const GIRISSIZ: Record<string, Ekran> = { "": karsilama, kayit, kurtar, esles };
const GIRISLI: Record<string, Ekran> = { raf, yaz, mektup, kisiler, esles, ayarlar };

const kok = document.getElementById("ekran")!;
let denetci = new AbortController();
let hedef: string | null = null; // girişten sonra açılacak adres
let tazelenen = ""; // bildirim aboneliği bu açılışta hangi hesap için yinelendi

const adresOku = () => {
  const [, ad = "", param = ""] = location.hash.match(/^#\/([a-z]*)(?:\/([A-Za-z0-9_-]+))?$/) ?? [];
  return { ad, param };
};

async function ciz(): Promise<void> {
  for (const d of document.querySelectorAll("dialog")) d.close();
  const { ad: nereye, param: hangisi } = adresOku();
  if (bekci && !(await bekci(nereye, hangisi))) return;
  denetci.abort();
  denetci = new AbortController();
  const { signal } = denetci;

  const goster = (ad: string, ekran: HTMLElement) => {
    if (signal.aborted) return;
    clearTimeout(bekletme);
    document.title = ad || UYGULAMA_ADI;
    kok.replaceChildren(ekran);
    scrollTo(0, 0);
    ekran.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  };
  // Hızlı yanıtta ekran titremesin.
  const bekletme = setTimeout(
    () => goster(UYGULAMA_ADI, e("main.ekran", e("div.dar", e("header.ust"), e("div.yukleniyor", { role: "status" }, e("span.yukleniyor-cizgi", { "aria-hidden": "true" }, Array.from({ length: 5 }, () => e("i"))), e("p", "Getiriliyor"))))),
    250,
  );

  try {
    if (oturum === undefined) await oturumYukle();
    if (signal.aborted) return;
    const { ad, param } = adresOku();
    const { adim = "", veri = "" } = history.state ?? {};
    const s: Sayfa = { param, adim, veri, sinyal: signal, goster, yenile: () => void ciz() };
    if (!oturum) {
      if (Object.hasOwn(GIRISLI, ad)) hedef = location.hash;
      if (onaySayisi && ad !== "kurtar") return onayBekle(s);
      await (Object.hasOwn(GIRISSIZ, ad) ? GIRISSIZ[ad]! : karsilama)(s);
      return;
    }
    if (tazelenen !== oturum.ben.id) {
      tazelenen = oturum.ben.id;
      void aboneligiTazele();
    }
    if (!Object.hasOwn(GIRISLI, ad)) {
      const adres: string = hedef ?? "#/raf";
      hedef = null;
      return git(adres, true);
    }
    await GIRISLI[ad]!(s);
  } catch (h) {
    if (!(h instanceof ApiHatasi)) console.error(h instanceof Error ? h.name : "hata"); // mesajı yazma: içerik taşıyabilir
    if (h instanceof ApiHatasi && h.kod === "giris-gerekli") return;
    // Başka sekmede yeniden girilmiş ve cihaz onaysız: bu sekme eski oturumu biliyor.
    if (h instanceof ApiHatasi && h.kod === "cihaz-onayi" && !(await oturumYukle().catch(() => oturum))) return ciz();
    hataEkrani(goster, h);
  } finally {
    clearTimeout(bekletme);
  }
}

function hataEkrani(goster: Sayfa["goster"], h: unknown) {
  const kod = h instanceof ApiHatasi ? h.kod : "sunucu";
  const ag = kod === "ag";
  const yok = kod === "bulunamadi";
  goster(
    ag ? "Bağlantı yok" : "Olmadı",
    e(
      "main.ekran",
      e(
        "div.dar",
        e("header.ust"),
        baslik(ag ? "Bağlantı yok" : yok ? "Burada bir şey yok" : "Bir sorun oldu"),
        e(
          "div.not.not-hata",
          { role: "alert" },
          e("p", ag ? [e("strong", "Kasaya ulaşamadık."), " Mektupların ve taslağın yerinde duruyor. İnternet bağlantını kontrol edip yeniden dene."] : yok ? "Mektup artık değiştirilemiyor olabilir: mühür basılmış ya da ondan vazgeçilmiş." : new ApiHatasi(kod).message),
        ),
        e("div.eylemler", dugme("Yeniden dene", () => ciz()), oturum && e("a.baglanti", { href: "#/raf" }, "Rafa dön")),
      ),
    ),
  );
  if (!ag) return;
  const { signal } = denetci;
  void oturumBekle(signal).then(() => {
    if (!signal.aborted) void ciz();
  });
}

addEventListener("popstate", () => void ciz());
const kapan = () => {
  bekciKoy(null);
  tazelenen = "";
  oturumuUnut();
  git("#/", true);
};
addEventListener("giris-gerekli", () => {
  if (oturum) hedef = location.hash;
  kapan();
});
cikisiDinle((uyeId) => {
  taslak.hepsiniSil(uyeId);
  if (oturum?.ben.id === uyeId) kapan();
});
// Çıkış duyurusu donmuş sekmeye ulaşmayabilir: silinmiş taslağın üstüne yazmadan önce oturum sorulur.
// Her tuş yeni bir soru açmasın: geç gelen "oturum açık" yanıtı, sonradan silinen taslağı geri yazardı.
let soruluyor = false;
addEventListener("taslak-silinmis", async () => {
  const once = oturum?.ben.id;
  if (soruluyor || !once) return;
  soruluyor = true;
  const simdi = await oturumBekle();
  soruluyor = false;
  if (simdi?.ben.id === once) return taslak.yenidenSakla();
  taslak.hepsiniSil(once);
  void ciz();
});
addEventListener("taslak-degismis", async () => {
  await ciz();
  kok
    .querySelector(".yazma-alt, .eylemler")
    ?.before(e("div.not", { role: "status" }, e("p", "Bu taslak başka bir sekmede değişmiş. Son hâlini gösteriyoruz; az önce bu sekmede yaptığın değişiklik eklenmedi.")));
});
// Başka sekme taslağı değiştirince ekran da değişsin. Her harfte değil: öteki sekmede yazı sürüyor olabilir.
let taslakBekletme: ReturnType<typeof setTimeout> | undefined;
const taslagaBak = () => {
  clearTimeout(taslakBekletme);
  if (!document.hidden) taslakBekletme = setTimeout(() => oturum && location.hash === "#/yaz" && taslak.eskidi() && void ciz(), 300);
};
addEventListener("storage", taslagaBak);
document.addEventListener("visibilitychange", taslagaBak);
addEventListener("muhurlendi", () => {
  bekciKoy(null);
  if (location.hash.startsWith("#/yaz/")) void ciz();
});
addEventListener("beforeunload", (o) => bekci && o.preventDefault());
void ciz();

if ("serviceWorker" in navigator) {
  // CSP yalnızca bu politikaya izin verir; hangi girdi gelirse gelsin tek adres döner.
  const tt = (globalThis as { trustedTypes?: { createPolicy(ad: string, k: object): { createScriptURL(x: string): string } } }).trustedTypes;
  const adres = tt ? tt.createPolicy("sw", { createScriptURL: () => "/sw.js" }).createScriptURL("") : "/sw.js";
  void navigator.serviceWorker.register(adres, { updateViaCache: "none" }).catch(() => {}); // olmazsa yalnızca çevrimdışı açılış ve bildirim eksik kalır
}
