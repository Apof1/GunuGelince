// Tek mektup: mum yanarken (bekleyen), mühürlü, açılış ve okuma.
import { BEKLEME_MS } from "../shared/bicim.ts";
import type { Kisi } from "../shared/iliski.ts";
import { gunYaz } from "../shared/metin.ts";
import type { BekleyenOzeti, MektupOzeti } from "../shared/rpc.ts";
import { getir, gonder } from "./api.ts";
import { baslik, dugme, e, pusula, RAFA, ust } from "./dom.ts";
import { ApiHatasi, Uyari } from "./hata.ts";
import { donunceYenile, git, herSaniye, type Sayfa } from "./sayfa.ts";
import * as taslak from "./taslak.ts";
import { gunde, haber, kasaSaati, okuyacakYaz, sureYaz } from "./yazi.ts";

const MUHUR_MS = 1500;
const ACILIS_MS = 2400;
const hareketAz = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const bekle = (ms: number) => new Promise((r) => setTimeout(r, hareketAz() ? 0 : ms));

const buyukZarf = (sinif: string, ...ustunde: HTMLElement[]) =>
  e(`div.buyuk-zarf${sinif}` as "div", { "aria-hidden": "true" }, e("div.zarf-arka"), e("div.zarf-kagit"), e("div.zarf-on"), e("div.zarf-golge"), e("div.zarf-kapak"), ustunde);
const muhurlenecekZarf = (sinif: string) => buyukZarf(sinif, e("span.yumusak"), e("span.muhur"), e("span.damga"));

export async function mektup(s: Sayfa) {
  const l = await getir("/api/mektup/listele");
  if (s.sinyal.aborted) return;
  const bekleyen = l.bekleyenler.find((b) => b.mektupId === s.param);
  if (bekleyen) {
    const { kisiler } = await getir("/api/kisiler");
    if (s.sinyal.aborted) return; // geri dönmüş: sayaç onu yazdığı mektuptan koparmasın
    return bekliyor(s, bekleyen, kisiler, kasaSaati(l.simdi));
  }
  const m = l.mektuplar.find((x) => x.mektupId === s.param);
  if (!m) return acilamiyor(s);
  if (m.durum === "kilitli") return m.yazan === "kendim" ? basildi(s, m.acilis) : kilitli(s, m.acilis);
  return m.durum === "acildi" ? oku(s, m) : acilis(s, m);
}

const acilamiyor = (s: Sayfa) =>
  s.goster(
    "Mektup açılamıyor",
    e("main.ekran", ust(...RAFA), e("div.dar", baslik("Bu mektup açılamıyor"), e("p", "Günü henüz gelmemiş olabilir. Rafta duruyorsa biraz sonra yeniden dene."), e("div.eylemler", e("a.dugme", { href: "#/raf" }, "Rafa dön")))),
  );

const kilitli = (s: Sayfa, acilis: string) =>
  s.goster("Mühürlü mektup", e("main.ekran", ust(...RAFA), e("div.dar", baslik(`Bu mektup ${gunYaz(acilis)} tarihinde açılacak`), e("div.eylemler", e("a.dugme", { href: "#/raf" }, "Rafa dön")))));

function bekliyor(s: Sayfa, b: BekleyenOzeti, kisiler: Kisi[], simdi: () => number) {
  const mum = e("div.mum", { "aria-hidden": "true" }, e("span.alev"));
  const sure = e("time");
  const tazele = () => {
    const kalan = b.muhurMs - simdi();
    if (kalan <= 0) return dur(), basildi(s, b.acilis);
    mum.style.setProperty("--kalan", String(Math.min(1, kalan / BEKLEME_MS)));
    const yazi = sureYaz(kalan);
    if (sure.textContent !== yazi) {
      sure.textContent = yazi;
      sure.dateTime = `PT${Math.ceil(kalan / 60_000)}M`;
    }
  };
  const dur = herSaniye(s, tazele);
  s.goster(
    "Mum yanıyor",
    e(
      "main.ekran",
      ust(...RAFA),
      e(
        "div.dar",
        e("div.sahne", mum, muhurlenecekZarf(s.adim === "gonderildi" ? ".bekliyor.kapaniyor" : ".bekliyor")), // yeni gönderilende kâğıt zarfa girer, kapak kapanır
        baslik("Mum yanıyor"),
        e("p.geri-sayim", sure, " kaldı"),
        e("p", "Mum bitince mühür kendiliğinden basılır, burada beklemen gerekmez. O zamana kadar mektup hâlâ senin."),
        e("p.soluk", `${gunde(b.acilis)} açılacak. ${okuyacakYaz(b.okurlar, kisiler)}${b.okurlar.length > 1 ? "; mühür basılana kadar başka kimse bu mektubu görmez." : "."}`),
        s.adim === "gonderildi" && rafaDon(s),
        e("div.eylemler", e("a.dugme", { href: `#/yaz/${b.mektupId}` }, "Mektubu düzenle"), dugme("Vazgeç", () => vazgec(b.mektupId), "dugme dugme-tehlike")),
      ),
    ),
  );
  tazele();
  donunceYenile(s);
}

/** Yeni gönderen kişi için: 5 saniye sonra raf. Sonradan zarfa basıp gelen, düzenlemeye yetişebilsin diye burada kalır. */
function rafaDon(s: Sayfa) {
  history.replaceState(null, "", location.hash); // yenileme ya da geri tuşu yeniden saydırmasın
  let kalan = 5;
  const yazi = () => `${kalan} saniye sonra rafa döneceksin. `;
  const sayi = e("span", { "aria-hidden": "true" }, yazi());
  const satir = e("p.soluk", e("span.gizli", { role: "status" }, "Birazdan rafa döneceksin."), sayi, dugme("Burada kal", () => {}, "baglanti"));
  const dur = herSaniye(s, () => {
    if (--kalan > 0) return void (sayi.textContent = yazi());
    dur();
    git("#/raf");
  });
  // Dokunan ya da tuşa basan kişinin işi var: "Burada kal" da böyle çalışır.
  // Satır yerinde boş durur: kalksaydı alttaki düğmeler parmağın altından kayardı.
  for (const olay of ["pointerdown", "keydown", "click"]) document.addEventListener(olay, () => (dur(), (satir.style.visibility = "hidden")), { signal: s.sinyal, once: true });
  return satir;
}

function vazgec(mektupId: string) {
  const yerVarMi = () => !taslak.oku().metin.trim() || taslak.oku().mektupId === mektupId;
  const yerVar = yerVarMi();
  return pusula<void>("Göndermekten vazgeç", (bitir, kapat) => [
    e("p", "Mum söner, mektup mühürlenmez. ", yerVar ? "Metin bu cihazda taslak olarak kalır." : e("strong", "Bu cihazda yazmakta olduğun başka bir mektup var, o yüzden bu mektubun metni saklanmaz ve kaybolur.")),
    e(
      "div.yan-yana",
      dugme("Göndermekten vazgeç", async () => {
        if (yerVar !== yerVarMi()) throw new Uyari("Bu sırada başka bir sekmede taslak değişti. Bu pencereyi kapatıp yeniden dene.");
        if (yerVar && taslak.oku().mektupId !== mektupId) {
          const b = await gonder("/api/mektup/bekleyen/getir", { mektupId });
          const secilen = b.okurlar.filter((o) => o.yazan !== "kendim" && o.bildir).map((o) => o.kimlik);
          const kendime = b.okurlar.some((o) => o.yazan === "kendim" && o.bildir);
          // Önce sakla: yanıt kaybolursa metin de kaybolmasın.
          taslak.yaz({ mektupId, ...b.icerik, kendime, secilen, acilis: b.acilis, vazgeciliyor: true });
        }
        try {
          await gonder("/api/mektup/bekleyen/vazgec", { mektupId });
        } catch (h) {
          if (!(h instanceof ApiHatasi) || h.kod !== "bulunamadi") throw h;
          // Ya mühür basıldı (yazan da artık okuyamamalı, uzlastir metni siler) ya da yanıtı kaybolan ilk deneme vazgeçmişti.
          const l = await getir("/api/mektup/listele");
          taslak.uzlastir(l);
          if (l.mektuplar.some((m) => m.mektupId === mektupId)) throw h;
        }
        if (yerVar) taslak.yaz({ ...taslak.oku(), mektupId: crypto.randomUUID(), vazgeciliyor: undefined });
        taslak.duzenlemeyiTut(null);
        bitir();
        git("#/raf", true);
      }, "dugme", { mesajlar: { bulunamadi: "Mühür basılmış. Bu mektuptan artık vazgeçilemez." } }),
      dugme("Mum yansın", kapat, "baglanti"),
    ),
  ]);
}

/** Mühür çoğu zaman ekran kapalıyken basılır: animasyon zarfa her bakışta oynar ki kaçmasın. */
function basildi(s: Sayfa, acilis: string) {
  if (taslak.duzenlenen(s.param)) taslak.duzenlemeyiTut(null);
  const zarf = muhurlenecekZarf(".basiliyor");
  s.goster(
    "Mühürlendi",
    e(
      "main.ekran",
      ust(...RAFA),
      e("div.dar", e("div.sahne", zarf), baslik("Mühürlendi"), e("p", `${gunYaz(acilis)} gününe kadar kimse okuyamaz, değiştiremez, silemez. Sen de.`), e("div.eylemler", e("a.dugme", { href: "#/raf" }, "Rafa koy"))),
    ),
  );
  void bekle(MUHUR_MS).then(() => zarf.classList.replace("basiliyor", "basildi"));
}

const HATA = { mesajlar: { bulunamadi: "Bu mektup şu an açılamıyor. Günü henüz gelmemiş olabilir, biraz sonra yeniden dene." } };

function acilis(s: Sayfa, m: MektupOzeti) {
  const zarf = buyukZarf("", e("span.muhur.muhur-iki", { click: () => ac.click() }, e("i"), e("i")));
  const ac = dugme("Mührü kır", async () => {
    const y = await gonder("/api/mektup/ac", { mektupId: m.mektupId });
    if (s.sinyal.aborted) return;
    zarf.classList.add("aciliyor");
    await bekle(ACILIS_MS);
    okuma(s, y);
  }, "dugme dugme-mum", HATA);
  s.goster("Bir mesajınız var", e("main.ekran", ust(...RAFA), e("div.dar", e("div.sahne.sahne-orta", zarf), baslik(haber(m.yazan, m.yazanAd, m.yazilis)), e("div.eylemler", ac))));
}

async function oku(s: Sayfa, m: MektupOzeti) {
  try {
    okuma(s, await gonder("/api/mektup/ac", { mektupId: m.mektupId }));
  } catch (h) {
    if (h instanceof ApiHatasi && h.kod === "bulunamadi") return acilamiyor(s);
    throw h;
  }
}

function okuma(s: Sayfa, y: { icerik: { metin: string; imza: string }; acilis: string; yazilis: string }) {
  const metin = e("div.mektup", y.icerik.metin);
  const duz = e("button.baglanti", { type: "button", "aria-pressed": "false", click: () => duz.setAttribute("aria-pressed", String(metin.classList.toggle("mektup-duz"))) }, "Düz harflerle oku");
  s.goster(
    "Mektup",
    e(
      "main.kagit",
      ust(...RAFA, baslik(`${gunde(y.yazilis)} yazılan mektup`, ".gizli"), duz),
      e("p.mektup-tarih", gunYaz(y.yazilis)),
      metin,
      y.icerik.imza && e("p.imza-okuma", y.icerik.imza),
      e("div.yazma-alt", e("p", `Açılış günü: ${gunYaz(y.acilis)}`)),
    ),
  );
}
