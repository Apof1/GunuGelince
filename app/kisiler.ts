// Kişilerim: liste, ileride katılacak kişi, düzenleme, QR gösterme ve okutma.
import { encodeQR } from "qr";
import { frameLoop, QRCanvas, rearCamera } from "qr/dom.js";
import type { EslesmeDurumu } from "../shared/api.ts";
import { EN_UZUN_AD } from "../shared/bicim.ts";
import { cocuk, DOGACAK_COCUK_ADI, type Iliski, type Kisi } from "../shared/iliski.ts";
import { getir, gonder } from "./api.ts";
import { alan, baslik, dugme, e, form, muhur, pusula, RAFA, secim, svg, ust } from "./dom.ts";
import { adiOku, altiHaneOku } from "./giris.ts";
import { ApiHatasi, Uyari, Vazgecildi } from "./hata.ts";
import { avatar } from "./profil.ts";
import { adimaGit, git, herSaniye, type Sayfa } from "./sayfa.ts";
import { cocuklar, ILISKI, jetonBul } from "./yazi.ts";

const ESLES_OMRU = 5 * 60_000;
const YOKLAMA_MS = 2000;
const KISILERE = "Kişilerime dön";
const ANA_ILISKILER: Iliski[] = ["cocuk", "es", "anne", "baba", "diger"];

export async function kisiler(s: Sayfa) {
  if (s.adim === "okut") return okut(s);
  const { kisiler, estenEklenebilir, fotolar } = await getir("/api/kisiler");
  const secili = kisiler.find((k) => k.id === s.veri);
  if (s.adim === "ekle") return ekle(s, kisiler);
  if (s.adim === "qr") return secili ? qrGoster(s, secili.iliski, secili.ben, secili) : iliskiSor(s, kisiler);
  if (s.adim === "duzenle" && secili) return duzenle(s, secili);

  const qrDugmeleri = e("div.eylemler", dugme("QR kodumu göster", () => adimaGit("qr")), dugme("QR kodu okut", () => adimaGit("okut"), "dugme dugme-ikinci"));
  s.goster(
    "Kişilerim",
    e(
      "main.ekran",
      ust(...RAFA),
      e(
        "div.dar",
        baslik("Kişilerim"),
        kisiler.length
          ? e(
              "ul.pervaz.kisiler",
              kisiler.map((k) =>
                e(
                  `li.kisi${k.hesapVar ? "" : ".kisi-bekleyen"}`,
                  e("span.cizgi-ad", ILISKI[k.iliski].ad),
                  k.hesapVar && avatar(k.ad, fotolar[k.id]),
                  e("span.kisi-ad", e("strong", k.ad), e("span.kucuk.soluk", k.hesapVar ? "Eşleştiniz" : "İleride katılacak")),
                  dugme("Düzenle", () => adimaGit("duzenle", k.id), "baglanti", { neyi: k.ad }),
                ),
              ),
            )
          : e("p", "Başkasına yazmak için önce eşleşin: biriniz QR kodunu göstersin, öbürü okutsun. Henüz hesabı olmayan, hatta henüz doğmamış biri için de yer ayırabilirsin."),
        estenEklenebilir.length > 0 &&
          e(
            "div.not",
            e("p", "Eşin bu çocukları listesine ekledi. Sen de ekleyebilirsin:"),
            estenEklenebilir.map((x) => e("div.satir", e("p.el", x.ad), dugme("Listeme ekle", () => estenEkle(s, x.hedefId, x.ad), "baglanti", { neyi: x.ad }))),
          ),
        qrDugmeleri,
        dugme("İleride katılacak birini ekle", () => adimaGit("ekle"), "baglanti"),
      ),
    ),
  );
}

async function estenEkle(s: Sayfa, hedefId: string, ad: string) {
  await pusula<void>(ad, (bitir, kapat) => {
    const ekle = (yazi: string, ben: Iliski) => dugme(yazi, () => gonder("/api/kisi/esten-ekle", { hedefId, ben }).then(() => bitir()), "dugme dugme-ikinci");
    return [e("p", "Sen onun nesisin?"), e("div.yan-yana", ekle("Annesiyim", "anne"), ekle("Babasıyım", "baba"), dugme("Vazgeç", kapat, "baglanti"))];
  });
  s.yenile();
}

/** Çocuk için "ben" annesi mi babası mı; bir kez söylendiyse hazır gelir. */
function benSor(kisiler: Kisi[]) {
  const a = alan("Sen onun nesisin?", secim([["", "Seç"], ["anne", "Annesiyim"], ["baba", "Babasıyım"]], cocuklar(kisiler)[0]?.ben ?? ""));
  return {
    ...a,
    oku(iliski: Iliski): Iliski {
      if (!cocuk(iliski)) return iliski === "anne" || iliski === "baba" ? "cocuk" : iliski;
      if (!a.girdi.value) {
        a.hata("Annesi mi, babası mı olduğunu seç.");
        throw new Vazgecildi();
      }
      return a.girdi.value as Iliski;
    },
  };
}

const dogumAlani = (deger: string | null) => alan("Doğum tarihi (isteğe bağlı)", e("input", { type: "date", value: deger ?? "" }), "Girersen mektuba gün seçerken 1., 7. ve 18. yaş çizgileri açılır.");
const adAlani = (deger: string) => alan("Ona ne diyorsun?", e("input", { value: deger, maxlength: String(EN_UZUN_AD), autocomplete: "off" }));

function ekle(s: Sayfa, kisiler: Kisi[]) {
  const ad = adAlani(DOGACAK_COCUK_ADI);
  const ben = benSor(kisiler);
  const dogum = dogumAlani(null);
  const b = baslik(DOGACAK_COCUK_ADI);
  const iliski = alan("Yakınlığı", secim(ANA_ILISKILER.map((r) => [r, ILISKI[r].ad]), "cocuk"));
  iliski.girdi.addEventListener("change", () => {
    const cocugu = iliski.girdi.value === "cocuk";
    ben.kutu.hidden = dogum.kutu.hidden = !cocugu;
    b.textContent = cocugu ? DOGACAK_COCUK_ADI : "İleride katılacak kişi";
    if (!cocugu && ad.girdi.value === DOGACAK_COCUK_ADI) ad.girdi.value = "";
  });
  s.goster(
    "Kişi ekle",
    e(
      "main.ekran",
      ust("Geri dön"),
      form(
        "dar",
        "Kaydet",
        async () => {
          const r = iliski.girdi.value as Iliski;
          await gonder("/api/kisi/ileride", { ad: adiOku(ad), iliski: r, ben: ben.oku(r), dogumTarihi: (r === "cocuk" && dogum.girdi.value) || null });
          history.back();
        },
        [b, e("p", "Hesabı olduğunda ona yazdığın mektuplar günü gelince onu bulur."), ad.kutu, iliski.kutu, ben.kutu, dogum.kutu],
        { mesajlar: { gecersiz: "Kaydedilemedi. Zaten bir eşin kayıtlı olabilir ya da ad veya tarih uygun değil.", sinir: "En çok 50 kişi ekleyebilirsin." } },
      ),
    ),
  );
}

const GERI_ALINAMAZ = "Bağ geri alınamadı: 24 saat dolmuş olabilir. Bunu yalnızca kaydı ilk açan kişi ve onun eşi yapabilir.";

function duzenle(s: Sayfa, k: Kisi) {
  const ad = adAlani(k.ad);
  const dogum = cocuk(k.iliski) && dogumAlani(k.dogumTarihi);
  s.goster(
    "Kişiyi düzenle",
    e(
      "main.ekran",
      ust("Geri dön"),
      form(
        "dar",
        "Kaydet",
        async () => {
          await gonder("/api/kisi/duzenle", { id: k.id, ad: adiOku(ad), dogumTarihi: dogum ? dogum.girdi.value || null : k.dogumTarihi });
          history.back();
        },
        [baslik(k.ad), e("p", ILISKI[k.iliski].senin, ". ", k.hesapVar ? "Eşleştiniz." : "Hesabı olduğunda ona yazdığın mektuplar günü gelince onu bulur."), ad.kutu, dogum && dogum.kutu],
      ),
      e(
        "div.dar.kisi-alt",
        !k.hesapVar && [e("h2", "Hesabını açtı mı?"), e("p", "Yan yana gelin, kendi telefonunda QR kodunu okutsun. Ona yazdığın mektuplar o hesaba bağlanır. Bunu yalnızca kaydı ilk açan kişi ve onun eşi yapabilir."), dugme("Hesabını bağla", () => adimaGit("qr", k.id), "dugme dugme-ikinci")],
        k.bagGeriAlinabilir && [
          e("h2", "Yanlış hesap mı?"),
          e("p", "Bağladıktan sonraki 24 saat içinde geri alabilirsin. Sonra kesinleşir."),
          dugme("Bağı geri al", async () => (await gonder("/api/kisi/bag-geri-al", { id: k.id }), git("#/kisiler", true)), "dugme dugme-tehlike", { mesajlar: { gecersiz: GERI_ALINAMAZ, bulunamadi: GERI_ALINAMAZ } }),
        ],
        !k.bagGeriAlinabilir && [
          e("h2", "Listeden kaldır"),
          e(
            "p",
            k.hesapVar
              ? "Gönderilmiş mektuplar etkilenmez, günü gelince yine açılır. Yalnızca birbirinize yeni mektup yazamazsınız."
              : "Bu kaydı ancak ona hiç mektup yazmadıysan kaldırabilirsin. Yazdıysan mektupların ona bu kayıtla ulaşacak.",
          ),
          dugme("Listemden kaldır", () => kaldir(k), "dugme dugme-tehlike"),
        ],
      ),
    ),
  );
}

const kaldir = (k: Kisi) =>
  pusula<void>(`${k.ad} listenden kalksın mı?`, (bitir, kapat) => [
    e("p", k.hesapVar ? "Birbirinize yeni mektup yazamazsınız. Yeniden yazmak için tekrar eşleşmeniz gerekir." : "Ayırdığın yer listenden kalkar. İstersen sonra yenisini eklersin."),
    e(
      "div.yan-yana",
      dugme("Kaldır", async () => {
        await gonder("/api/kisi/kaldir", { id: k.id });
        bitir();
        git("#/kisiler", true);
      }, "dugme dugme-tehlike", {
        mesajlar: {
          gecersiz: k.hesapVar
            ? "Bu hesabı son 24 saat içinde ayırdığın bir yere bağladın. Önce o kayıttaki “Bağı geri al”ı kullan ya da sürenin dolmasını bekle."
            : "Bu kayda sen ya da onu listesinde tutan başka biri mektup yazmış olabilir. Kaldırırsan o mektup sahibine hiç ulaşamayabilir, o yüzden kaldırılamaz.",
        },
      }),
      dugme("Kalsın", kapat, "baglanti"),
    ),
  ]);

// ---- QR gösteren taraf (A)

function iliskiSor(s: Sayfa, kisiler: Kisi[]) {
  const ben = benSor(kisiler);
  ben.kutu.hidden = true;
  let secilen: Iliski | null = null;
  const satir = (r: Iliski) =>
    e("li", e("label.secenek", e("input", { type: "radio", name: "y", change: () => ((secilen = r), (ben.kutu.hidden = r !== "cocuk")) }), e("span", ILISKI[r].benim)));
  s.goster(
    "Yakınlık",
    e(
      "main.ekran",
      ust(KISILERE),
      form(
        "dar",
        "Devam et",
        () => {
          if (!secilen) throw new Uyari("Önce birini seç.");
          return qrGoster(s, secilen, ben.oku(secilen), null);
        },
        [
          baslik("Eşleşeceğin kişi senin neyin oluyor?"),
          e("fieldset.secim", e("legend.gizli", "Yakınlık"), e("ul.secenekler", (["es", "cocuk", "anne", "baba", "diger"] as Iliski[]).map(satir))),
          ben.kutu,
          kisiler.some((k) => !k.hesapVar) && e("p.kucuk.soluk", "Daha önce yer ayırdığın biri hesap açtıysa buradan değil, listede onun yanındaki Düzenle’den bağla."),
        ],
      ),
    ),
  );
}

export function qrCiz(adres: string): SVGElement {
  const m = encodeQR(adres, "raw", { border: 1 });
  const yol = m.map((satir, y) => satir.map((dolu, x) => (dolu ? `M${x} ${y}h1v1h-1z` : "")).join("")).join("");
  return svg(`1 1 ${m.length - 2} ${m.length - 2}`, "", yol); // kütüphane kenarsız vermiyor, kenarı kart bırakıyor
}

async function qrGoster(s: Sayfa, iliski: Iliski, ben: Iliski, yer: Kisi | null) {
  const esles = await gonder("/api/esles/olustur", { iliski, ben, kisiId: yer?.id ?? null }).catch((h) => {
    if (yer && h instanceof ApiHatasi && (h.kod === "gecersiz" || h.kod === "bulunamadi")) return null;
    throw h;
  });
  if (s.sinyal.aborted) return;
  if (!esles)
    return s.goster(
      "Bağlanamıyor",
      e(
        "main.ekran",
        ust(KISILERE, "#/kisiler"),
        e("div.dar", baslik("Bu kaydı sen bağlayamazsın"), e("p", `“${yer!.ad}” kaydını bir hesaba yalnızca onu ilk açan kişi ve onun eşi bağlayabilir. Hesabı bağlamasını ondan iste.`), e("p.soluk", "Kayıt az önce bağlandıysa listeni yenile.")),
      ),
    );
  const bitis = performance.now() + ESLES_OMRU; // cihaz saati yanlış olabilir, süre buradan sayılır
  let bitti = false;
  const iptal = () => void (bitti || gonder("/api/esles/iptal", { id: esles.id }).catch(() => {})); // ekrandan çıkan onaylayamaz, karşısı boşuna beklemesin
  s.sinyal.addEventListener("abort", iptal);

  const sure = e("p.soluk");
  const yeniKod = () => {
    durdur();
    s.sinyal.removeEventListener("abort", iptal);
    return qrGoster(s, iliski, ben, yer);
  };
  const durdur = () => (sayacDur(), yoklamaDur());
  const kapandi = () => {
    durdur();
    bitti = true;
    s.goster("Kodun süresi doldu", e("main.ekran", ust(KISILERE), e("div.dar", baslik("Kodun süresi doldu"), e("p", "Güvenlik için her kod 5 dakika yaşar."), e("div.eylemler", dugme("Yeni kod oluştur", yeniKod)))));
  };
  const sayacDur = herSaniye(s, () => {
    const kalan = bitis - performance.now();
    if (kalan <= 0) return kapandi();
    sure.textContent = `Kod ${sureTam(kalan)} daha geçerli.`;
  });
  let mesgul = false;
  const yoklamaDur = herSaniye(
    s,
    async () => {
      if (document.hidden || mesgul) return;
      mesgul = true;
      const d = await gonder("/api/esles/durum", { id: esles.id }).catch((): EslesmeDurumu => ({ durum: "bekliyor" })); // ağ koptuysa sonraki turda yeniden sorulur
      mesgul = false;
      if (bitti || d.durum === "bekliyor") return;
      if (d.durum === "bitti") return kapandi();
      durdur();
      const tamam = () => ((bitti = true), eslesti(s, d.karsiAd, yer ? null : iliski));
      onayla(s, esles.id, iliski, yer, d.karsiAd, tamam);
    },
    YOKLAMA_MS,
  );
  sure.textContent = `Kod ${sureTam(ESLES_OMRU)} daha geçerli.`;
  s.goster(
    "QR kodum",
    e(
      "main.ekran",
      ust(KISILERE),
      e(
        "div.dar",
        baslik("Bu kodu okutsun"),
        e("p", "Karşındaki kendi telefonunda “QR kodu okut”u açsın. Bu ekranı açık tut."),
        e("div.qr", { role: "img", "aria-label": "Eşleşme QR kodu" }, qrCiz(`${location.origin}/#/esles/${esles.jeton}`)),
        e("p.soluk", "Okutamıyorsa bu kodu elle yazsın:"),
        e("p.kisa-kod", esles.kisaKod),
        sure,
        e("div.eylemler", dugme("Yeni kod oluştur", yeniKod, "dugme dugme-ikinci")),
      ),
    ),
  );
}

const sureTam = (ms: number) => {
  const sn = Math.ceil(ms / 1000);
  return [sn >= 60 && `${Math.floor(sn / 60)} dakika`, sn % 60 && `${sn % 60} saniye`].filter(Boolean).join(" ");
};

export const eslesmeCizgisi = (sol: [string, string], sag: [string, string]) =>
  e("div.eslesme", ...[sol, sag].flatMap(([ad, alt], i) => [i === 1 && muhur(), e("div", ad && e("strong", ad), e("span.soluk", alt))]));

/** QR'ı çalan biri aynı adı takabilir; yalnızca karşıdaki ekrandaki sayı onun gerçekten karşıda olduğunu gösterir. */
function onayla(s: Sayfa, id: string, iliski: Iliski, yer: Kisi | null, karsiAd: string, tamam: () => void) {
  const cocugu = !!yer && cocuk(yer.iliski);
  const sayi = alan("Karşındakinin ekranındaki 6 haneli sayıyı yaz", e("input.kod", { inputmode: "numeric", autocomplete: "off", maxlength: "6" }));
  const gordum = e("input", { type: "checkbox", change: () => (d.disabled = !gordum.checked) });
  const f = form(
    "dar",
    !yer ? "Eşleş" : cocugu ? "Bu hesabı çocuğuma bağla" : "Bu hesabı bağla",
    async () => {
      await gonder("/api/esles/onayla", { id, dogrulama: altiHaneOku(sayi) });
      tamam();
    },
    [
      baslik(!yer ? "Bu kişi doğru mu?" : cocugu ? "Bu hesap gerçekten çocuğunun mu?" : "Bu hesap gerçekten onun mu?"),
      yer ? eslesmeCizgisi([yer.ad, "Ayırdığın yer"], [karsiAd, "Okutan hesap"]) : eslesmeCizgisi(["", "Sen"], [karsiAd, ILISKI[iliski].senin]),
      yer
        ? [
            e("div.not.not-hata", e("p", e("strong", "Yanlış kişiyi bağlarsan mektupları o okur."), ` ${cocugu ? "Çocuğun" : yer.ad} için yazdığın her mektup, günü gelince bu hesapta açılır.`)),
            e("label.secenek", gordum, e("span", `Telefonu elinde tutanın ${cocugu ? "çocuğum" : "o"} olduğunu gördüm`)),
          ]
        : [e("p", "Ad tek başına yetmez: sayıya yanındaki kişinin ekranından bak. Eşleşince birbirinize mektup yazabilirsiniz."), iliski === "es" && e("p", "Çocuğuna yazdığın mektupları eşin de okur.")],
      sayi.kutu,
    ],
    {
      alan: sayi,
      mesajlar: {
        gecersiz: yer
          ? "Sayı tutmadı ya da bu hesap bağlanamıyor. Karşındaki ekrana bakıp yeniden yaz; üç yanlışta eşleşme iptal olur."
          : "Sayı tutmadı ya da bu eşleşme kurulamıyor (birinizin zaten eşi ya da aranızda başka bir yakınlık kayıtlı olabilir). Yeniden bak; üç yanlışta eşleşme iptal olur.",
        bulunamadi: "Eşleşme iptal oldu: karşındaki vazgeçti, süre doldu ya da sayı üç kez yanlış yazıldı. Yeni bir kod oluştur.",
      },
    },
    dugme("Bu kişi değil", async () => (await gonder("/api/esles/iptal", { id }).catch(() => {}), git("#/kisiler", true)), "baglanti"),
  );
  const d = f.querySelector<HTMLButtonElement>("button[type=submit]")!;
  d.disabled = !!yer;
  s.goster(yer ? "Hesabı bağla" : "Bu kişi doğru mu?", e("main.ekran", ust(KISILERE), f));
}

/** iliski: karşıdaki benim neyim; ayrılmış bir yere bağlandıysa null. */
export async function eslesti(s: Sayfa, ad: string, iliski: Iliski | null) {
  // Çocuk doğrudan eşleştiyse ayrılmış yere yazılan mektuplar ona kendiliğinden ulaşmaz.
  const bos = iliski && cocuk(iliski) ? await getir("/api/kisiler").then(({ kisiler }) => cocuklar(kisiler).filter((k) => !k.hesapVar), () => []) : [];
  s.goster(
    "Eşleştiniz",
    e(
      "main.ekran",
      ust(KISILERE, "#/kisiler"),
      e(
        "div.dar",
        baslik("Eşleştiniz"),
        eslesmeCizgisi(["", "Sen"], [ad, ""]),
        e("p", "Artık birbirinize mektup yazabilirsiniz."),
        bos.length > 0 &&
          e(
            "div.not.not-iyi",
            e("p", e("strong", "Ayırdığın yer hâlâ boş."), ` ${ad} orada beklediğin çocuğunsa hesabını oraya da bağla. Bağlamazsan o kayda yazdığın mektuplar ona ulaşmaz.`),
            bos.map((k) => e("div.satir", e("p.el", k.ad), dugme("Hesabını bağla", () => adimaGit("qr", k.id, "#/kisiler"), "baglanti", { neyi: k.ad }))),
          ),
        e("div.eylemler", e("a.dugme", { href: "#/yaz" }, "Mektup yaz"), e("a.baglanti", { href: "#/kisiler" }, KISILERE)),
      ),
    ),
  );
}

// ---- QR okutan taraf (B)

function okut(s: Sayfa) {
  const mesaj = e("p", { role: "status" }, "Kamera açılıyor");
  const video = e("video", { playsinline: true, muted: true, autoplay: true, "aria-label": "Kamera görüntüsü" });
  video.muted = true;
  const kutu = e("div.kamera", video, mesaj);
  const kod = alan("Ya da kodu elle yaz", e("input.kod-uzun", { placeholder: "XXXX-XXXX", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", maxlength: "9" }));
  s.goster(
    "QR kodunu okut",
    e(
      "main.ekran",
      ust(KISILERE),
      form(
        "dar",
        "Kodu kullan",
        async () => {
          const k = kod.girdi.value.replace(/[\s-]/g, "");
          if (!/^[A-Za-z0-9İı]{8}$/.test(k)) throw new Uyari("Kod 8 harf ve rakamdan oluşur.");
          await gonder("/api/esles/bak", { kod: k });
          git(`#/esles/${k.toUpperCase()}`);
        },
        [baslik("QR kodunu okut"), kutu, kod.kutu],
        { alan: kod, mesajlar: { gecersiz: "Bu kod geçerli değil ya da süresi doldu. Karşındaki yeni bir kod oluştursun." } },
      ),
    ),
  );
  void kameraAc(s, video, mesaj);
}

async function kameraAc(s: Sayfa, video: HTMLVideoElement, mesaj: HTMLElement) {
  let kamera: Awaited<ReturnType<typeof rearCamera>>;
  try {
    kamera = await rearCamera(video);
  } catch (h) {
    if (s.sinyal.aborted) return;
    video.hidden = true;
    mesaj.className = "kamera-mesaj";
    mesaj.textContent = (h as Error)?.name === "NotAllowedError" ? "Kamera izni kapalı. İzni açabilir ya da kodu elle yazabilirsin." : "Kamera açılamadı. Kodu elle yazabilirsin.";
    return;
  }
  let dur = () => {};
  const kapat = () => {
    dur();
    kamera.stop();
    video.srcObject = null;
  };
  if (s.sinyal.aborted) return kapat(); // izin penceresi açıkken ekrandan çıkılmış
  s.sinyal.addEventListener("abort", kapat);
  document.addEventListener("visibilitychange", () => (document.hidden ? kapat() : s.yenile()), { signal: s.sinyal });
  mesaj.textContent = "Kodu köşelerin arasına getir";
  const tuval = new QRCanvas();
  dur = frameLoop(async () => {
    const metin = await kamera.readFrame(tuval, true);
    if (typeof metin !== "string" || s.sinyal.aborted) return;
    const jeton = jetonBul(metin);
    if (jeton) git(`#/esles/${jeton}`);
    else mesaj.textContent = "Bu bir eşleşme kodu değil";
  });
}
