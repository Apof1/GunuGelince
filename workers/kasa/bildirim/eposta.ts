// Bütün e-posta metinleri. Mektuptan tek kelime içermez.
import type { HesapPostasi } from "../../../shared/rpc.ts";
import { UYGULAMA_ADI } from "../../../shared/metin.ts";
import type { Eposta } from "../ortam.ts";

type Posta = Omit<Eposta, "kime">;

const kacis = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function kur(site: string, konu: string, paragraflar: string[], adres = site): Posta {
  const p = (icerik: string) => `<p style="margin:0 0 16px">${icerik}</p>`;
  return {
    konu,
    metin: [...paragraflar, adres, UYGULAMA_ADI].join("\n\n"),
    html: `<!doctype html><html lang="tr"><body style="margin:0;padding:24px;font:17px/1.6 Georgia,serif;color:#33261d;background:#fffaf0">${[
      ...paragraflar.map(kacis),
      `<a href="${kacis(adres)}" style="color:#8c2f22">${kacis(adres)}</a>`,
      kacis(UYGULAMA_ADI),
    ]
      .map(p)
      .join("")}</body></html>`,
  };
}

const HESAP: Record<HesapPostasi, { konu: string; kod?: RegExp; metin: (kod: string) => string[] }> = {
  "kayit-kodu": {
    konu: `${UYGULAMA_ADI} kayıt kodun`,
    kod: /^\d{6}$/,
    metin: (kod) => ["Merhaba, hoş geldin.", `Kayıt kodun: ${kod}`, "Kod 10 dakika geçerli. Kaydı sen başlatmadıysan bu postayı görmezden gelebilirsin."],
  },
  "zaten-hesap": {
    konu: "Bu adresle zaten bir hesabın var",
    metin: () => [
      "Az önce bu e-posta adresi yeni bir hesap ya da adres değişikliği için yazıldı. Bu adresle zaten bir hesap var, o yüzden kod göndermedik.",
      "Yazan sensen hesabına her zamanki gibi girebilirsin. Giremiyorsan giriş ekranından kurtarmayı seç. Sen değilsen yapman gereken bir şey yok.",
    ],
  },
  "eposta-kodu": {
    konu: "Yeni e-posta adresini doğrula",
    kod: /^\d{6}$/,
    metin: (kod) => [`Doğrulama kodun: ${kod}`, "Kod 10 dakika geçerli. Adres değişikliğini sen istemediysen bu postayı görmezden gelebilirsin."],
  },
  "kurtarma-kodu": {
    konu: "Hesabın için kurtarma istendi",
    kod: /^[0-9A-Z]{5}(-[0-9A-Z]{5}){2}$/,
    metin: (kod) => [
      "Hesabına yeniden girebilmen için bir kurtarma kodu istendi.",
      `Kurtarma kodun: ${kod}`,
      "Kod 48 saat sonra geçerli olur ve istendikten 7 gün sonra biter. Bu bekleme, e-postan başkasının eline geçtiyse hesabını koruyabilmen için.",
      "Sen istemediysen kodu kimseyle paylaşma ve bu 48 saat içinde hesabına passkey'inle (Face ID, parmak izi) gir. Girdiğin anda kurtarma iptal olur.",
    ],
  },
  "authenticator-kodu": {
    konu: "Hesabını kurtarma kodun",
    kod: /^\d{6}$/,
    metin: (kod) => [
      `Onay kodun: ${kod}`,
      "Kod 10 dakika geçerli. Bundan sonra authenticator uygulamandaki kod da sorulacak.",
      "Sen istemediysen kodu kimseyle paylaşma ve e-posta hesabının şifresini değiştir.",
    ],
  },
  "authenticator-degisti": {
    konu: "Hesabının authenticator ayarı değişti",
    metin: () => ["Hesabına bir authenticator uygulaması bağlandı ya da bağlı olan kaldırıldı.", "Yapan sensen yapman gereken bir şey yok. Sen değilsen hemen gir ve Ayarlar'dan düzelt."],
  },
  "kurtarma-yapildi": {
    konu: "Hesabına kurtarma ile girildi",
    metin: () => [
      "Hesabına passkey yerine kurtarma ile girildi. Öteki bütün oturumlar kapatıldı, bildirim alan cihazlar da çıkarıldı.",
      "Giren sensen Ayarlar'dan yeni bir passkey ekle ve bildirimleri yeniden aç. Sen değilsen hemen passkey'inle gir, e-posta hesabının şifresini de değiştir.",
    ],
  },
  "passkey-eklendi": {
    konu: "Hesabına yeni bir passkey eklendi",
    metin: () => ["Hesabına giriş için yeni bir passkey eklendi.", "Ekleyen sensen yapman gereken bir şey yok. Sen değilsen hemen gir ve Ayarlar'dan tanımadığın passkey'i sil."],
  },
  "yeni-cihaz": {
    konu: "Hesabına yeni bir cihazdan girildi",
    metin: () => [
      "Daha önce kullanmadığın bir cihazdan hesabına girildi. Kullandığın başka bir cihaz varsa yenisi, sen onaylayana kadar hiçbir şey göremez.",
      "Giren sensen eski cihazında uygulamayı aç ve yeni cihazın ekranındaki 6 haneli sayıyı yaz. Sen değilsen onaylama; Ayarlar'daki Cihazların bölümünden o cihazı çıkar.",
    ],
  },
  "eposta-degisti": {
    konu: "Hesabının e-posta adresi değişti",
    metin: () => [
      "Hesabının e-posta adresi değiştirildi. Bundan sonra postalar yeni adrese gidecek, bu adrese gelmeyecek.",
      "Değiştiren sensen yapman gereken bir şey yok. Sen değilsen hemen passkey'inle gir ve adresi Ayarlar'dan düzelt.",
    ],
  },
  "bag-kuruldu": {
    konu: "İleride katılacak kişi artık burada",
    metin: () => [
      "Kişilerinde ileride katılacak diye duran bir kayda bugün gerçek bir hesap bağlandı. O kişiye yazılan mektuplar günü gelince bu hesapta açılacak.",
      "Bir yanlışlık varsa kaydı açan kişi ya da eşi 24 saat içinde Kişilerim ekranından geri alabilir. Sonra kalıcı olur.",
    ],
  },
};

/** Kod türe uymuyorsa null. */
export function hesapPostasi(site: string, tur: HesapPostasi, kod: string | null): Posta | null {
  const s = Object.hasOwn(HESAP, tur) ? HESAP[tur] : undefined;
  if (!s || (s.kod ? typeof kod !== "string" || !s.kod.test(kod) : kod !== null)) return null;
  return kur(site, s.konu, s.metin(kod ?? ""));
}

/** Açılış ve hatırlatma. cumle: haberYaz ya da hatirlatmaYaz. */
export function mektupPostasi(site: string, cumle: string, adres: string): Posta {
  const duz = cumle.replace(/[.。．｡](?=\S)/g, "$&\u2060"); // posta uygulaması "kotu.com" adını bağlantıya çevirmesin
  return kur(site, duz, [duz, "Zarfı mührüyle birlikte sizi bekliyor. Mührü kırıp okumak için:"], adres);
}

/** Herkese aynı: kimin mektubu var, kimin yok belli etmez. */
export const yillikPosta = (site: string): Posta =>
  kur(site, "Hâlâ buradayız", [
    `Yılda bir kez, ${UYGULAMA_ADI} kullanan herkese aynı mektubu yolluyoruz: hâlâ buradayız.`,
    "Bu posta eline ulaştıysa adresin doğru demektir. Yine de bir dakikanı ayırıp hesabına gir: e-posta adresin güncel mi, passkey'in çalışıyor mu, kurtarma kodların hâlâ sakladığın yerde mi?",
    "Seneye yine yazarız.",
  ]);
