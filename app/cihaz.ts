// Yeni cihaz onayı: bekleyen cihazın ekranı ve onaylayan cihazdaki uyarı.
import { istanbulGunu, SAAT_DILIMI } from "../shared/tarih.ts";
import { ben, gonder, onaySayisi, oturum, oturumYukle } from "./api.ts";
import { baslik, dugme, e, form, pusula } from "./dom.ts";
import { altiHaneOku, kodAlani } from "./giris.ts";
import { git, herSaniye, type Sayfa } from "./sayfa.ts";
import { gunde } from "./yazi.ts";

type Cihaz = ReturnType<typeof ben>["cihazlar"][number];

/** Passkey doğru, cihaz tanınmıyor: eski cihaz onaylayana kadar yalnızca bu ekran. */
export function onayBekle(s: Sayfa) {
  const sayi = onaySayisi!;
  herSaniye(
    s,
    async () => {
      if (document.hidden) return;
      const bitti = await oturumYukle().then(() => !!oturum || onaySayisi !== sayi, () => false);
      if (!bitti || s.sinyal.aborted) return;
      if (oturum || onaySayisi) s.yenile();
      else git("#/", true, "onaysiz");
    },
    3000,
  );
  s.goster(
    "Bu cihaz onay bekliyor",
    e(
      "main.ekran",
      e("header.ust"),
      e(
        "div.dar",
        baslik("Bu cihazı onayla"),
        e("p", "Bu cihazı ilk kez görüyoruz. Mektuplarını korumak için eski cihazından onay istiyoruz."),
        e("p.kisa-kod.dogrulama", { "aria-label": [...sayi].join(" ") }, sayi),
        e("ol.basamaklar", e("li", e("span", "Daha önce girdiğin telefonda ya da bilgisayarda uygulamayı aç")), e("li", e("span", "Rafın üstündeki çandan “Sayıyı yaz”ı seç")), e("li", e("span", "Bu sayıyı oraya yaz"))),
        e("p.soluk", { role: "status" }, "Onay bekleniyor, en çok 1 saat. Onaylanınca bu ekran kendiliğinden açılır."),
        e("div.not", e("p", e("strong", "iPhone’da ana ekrandan mı açtın?"), " Hesabını Safari’de açtıysan onayı Safari’den verebilirsin.")),
        e("h2", "Eski cihazın yanında değil mi?"),
        e("ul.secenekler", e("li", e("a.baglanti", { href: "#/kurtar" }, "Kurtarma kodu, authenticator ya da e-postayla gir")), e("li", dugme("Vazgeç", async () => (await gonder("/api/cikis", {}), await oturumYukle(), git("#/", true)), "baglanti"))),
      ),
    ),
  );
}

/** Raf ve Ayarlar'da: tanınmayan bir cihaz girmek istiyor. */
export const cihazUyarilari = (s: Sayfa) =>
  ben()
    .cihazlar.filter((c) => !c.onayli)
    .map((c) =>
      e(
        "div.not.not-hata",
        { role: "alert" },
        e("p", e("strong", `Yeni bir cihaz hesabına girmek istiyor: ${c.ad}, saat ${new Date(c.son).toLocaleTimeString("tr", { timeZone: SAAT_DILIMI })}.`), " Sen değilsen reddet."),
        e("div.yan-yana", dugme("Sayıyı yaz", () => onayla(s, c), "dugme"), dugme("Ben değilim, reddet", () => sil(s, c), "baglanti")),
      ),
    );

const sil = async (s: Sayfa, c: Cihaz) => (await gonder("/api/cihaz/sil", { id: c.id }), s.yenile());

const onayla = (s: Sayfa, c: Cihaz) =>
  pusula<void>("Bu cihaz senin mi?", (bitir, kapat) => {
    const a = kodAlani();
    return [
      e("p", "Yeni cihazın ekranındaki sayıyı yaz. ", e("strong", "Sayıyı sana biri telefonda ya da mesajla söylediyse yazma:"), " o kişi hesabına girer."),
      form("dikey", "Onayla", async () => (await gonder("/api/cihaz/onayla", { id: c.id, sayi: altiHaneOku(a) }), bitir()), [a.kutu], {
        alan: a,
        mesajlar: { gecersiz: "Sayı tutmadı. Yeni cihazın ekranına bakıp yeniden yaz; üç yanlışta istek düşer.", bulunamadi: "Bu istek düştü ya da süresi doldu. Yeni cihazdan yeniden giriş yap." },
      }, dugme("Vazgeç", kapat, "baglanti")),
    ];
  }).finally(() => s.sinyal.aborted || s.yenile()); // vazgeçilse de: istek bu arada düşmüş olabilir

export const cihazListesi = (s: Sayfa) =>
  e(
    "ul.secenekler",
    ben()
      .cihazlar.filter((c) => c.onayli)
      .map((c) => e("li.satir", e("p", c.ad, e("br"), e("span.kucuk.soluk", c.bu ? "Şu an kullandığın cihaz" : `Son giriş ${gunde(istanbulGunu(c.son))}`)), !c.bu && dugme("Çıkar", () => cikar(s, c), "baglanti", { neyi: c.ad }))),
  );

const cikar = (s: Sayfa, c: Cihaz) =>
  pusula<void>(`${c.ad} çıkarılsın mı?`, (bitir, kapat) => [
    e("p", "O cihazdaki oturum hemen kapanır. Yeniden girmek isterse senden onay ister. Bildirimler öteki cihazlarında uygulama açılınca geri gelir."),
    e("div.yan-yana", dugme("Çıkar", () => gonder("/api/cihaz/sil", { id: c.id }).then(() => bitir()), "dugme dugme-tehlike"), dugme("Kalsın", kapat, "baglanti")),
  ]).then(() => s.yenile());
