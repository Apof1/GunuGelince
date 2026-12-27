// kurtar.html'in betiği. Şifre kodu uygulamanınkiyle aynı dosyadır: shared/kripto.ts.
import { type Zarf, zarfOku } from "../../shared/bicim.ts";
import { kagittanOku, zarfAc } from "../../shared/kripto.ts";
import { gunYaz } from "../../shared/metin.ts";
import { istanbulGunu } from "../../shared/tarih.ts";

// "any": tools/ Worker tipleriyle denetleniyor, onlarda DOM yok.
const belge = (globalThis as any).document;
const bul = (id: string) => belge.getElementById(id);

/** Yazılar yalnızca textContent ile konur, mektup hiçbir zaman HTML sayılmaz. */
function oge(ad: string, sinif: string, yazi = "") {
  const o = belge.createElement(ad);
  o.className = sinif;
  o.textContent = yazi;
  return o;
}

async function kagitla(z: Zarf): Promise<{ metin: string; imza: string } | string> {
  let ozel;
  try {
    ozel = await kagittanOku(bul("kagit").value, z.kasaAcik);
  } catch (e) {
    return `Açılmadı: ${(e as Error).message}.`;
  }
  return zarfAc(z, ozel).catch(() => "Açılmadı. Ya kâğıt başka bir anahtarın kâğıdı ya da dosya bozulmuş. Kâğıttaki anahtar numarası yukarıdakiyle aynı mı bak, aynıysa yedeğin başka bir kopyasını dene.");
}

function mektupKarti(z: Zarf) {
  const kart = oge("li", "");
  const no = oge("p", "kucuk soluk", "Anahtar no: ");
  no.append(oge("span", "kod-no", z.anahtarNo));
  kart.append(oge("h2", "", `Yazan: ${z.yazanAd}`), oge("p", "", `Yazıldığı gün: ${gunYaz(z.yazilis)}. Açılacağı gün: ${gunYaz(z.acilis)}.`), no);

  const bugun = istanbulGunu(Date.now());
  if (bugun < z.acilis) {
    kart.append(oge("p", "not", `Günü gelmedi. ${gunYaz(z.acilis)} gününden önce açılmaz; bu bilgisayara göre bugün ${gunYaz(bugun)}.`));
    return kart;
  }
  const dugme = oge("button", "dugme dugme-mum", "Mektubu aç");
  dugme.type = "button";
  const hata = oge("p", "alan-hata");
  hata.setAttribute("role", "alert");
  dugme.onclick = async () => {
    hata.textContent = "";
    const sonuc = await kagitla(z);
    if (typeof sonuc === "string") return void (hata.textContent = sonuc);
    const metin = oge("div", "mektup mektup-duz", sonuc.metin);
    metin.tabIndex = -1;
    dugme.replaceWith(metin, oge("p", "imza-okuma", sonuc.imza));
    hata.remove();
    metin.focus();
  };
  kart.append(dugme, hata);
  return kart;
}

bul("dosyalar").onchange = async (olay: any) => {
  const okunan = await Promise.all(
    [...olay.target.files].map(async (f: File) => ({ ad: f.name, zarf: await f.text().then((t) => zarfOku(JSON.parse(t))).catch(() => null) })),
  );
  const zarflar = okunan.flatMap((o) => o.zarf ?? []).sort((a, b) => (a.acilis < b.acilis ? -1 : 1));
  const bozuklar = okunan.filter((o) => !o.zarf).map((o) => oge("li", "alan-hata", `${o.ad}: bu dosya bir mektup yedeği değil ya da bozuk.`));
  bul("liste").replaceChildren(...bozuklar, ...zarflar.map(mektupKarti));
  bul("durum").textContent = `${zarflar.length} mektup, ${bozuklar.length} okunamayan dosya.`;
};
bul("olmaz").hidden = Boolean((globalThis as any).crypto?.subtle);
