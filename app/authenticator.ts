// Authenticator uygulaması: Ayarlar'dan bağlama ve cihazını yitirince onunla kurtarma.
import { UYGULAMA_ADI } from "../shared/metin.ts";
import { ben, gonder } from "./api.ts";
import { alan, baslik, dugme, e, form, pusula, ust } from "./dom.ts";
import { altiHaneOku, EPOSTA_MESAJLARI, epostaAlani, epostaOku, KOD_MESAJLARI, kodAlani, kurtarildi } from "./giris.ts";
import { qrCiz } from "./kisiler.ts";
import { adimaGit, git, type Sayfa } from "./sayfa.ts";

const uygulamaKodu = () => alan("Authenticator uygulamasındaki 6 hane", e("input.kod", { inputmode: "numeric", autocomplete: "one-time-code", maxlength: "7" }));

// ---- Ayarlar

export const authenticatorBolumu = (s: Sayfa, bagli: boolean) => [
  e("h3", "Authenticator uygulaması"),
  e("p", bagli ? "Bağlı. Cihazını ve kodlarını kaybedersen e-postan ve uygulamadaki kodla hemen girersin." : "Google Authenticator gibi bir uygulama bağla. Cihazını ve kurtarma kodlarını kaybedersen 48 saat beklemeden girersin."),
  e(
    "div.yan-yana",
    dugme(bagli ? "Yeniden bağla" : "Uygulama bağla", () => adimaGit("authenticator"), "dugme dugme-ikinci"),
    bagli &&
      dugme(
        "Kaldır",
        () =>
          pusula<void>("Authenticator kaldırılsın mı?", (bitir, kapat) => [
            e("p", "Cihazını ve kurtarma kodlarını kaybedersen yalnızca 48 saat bekleten e-posta yolu kalır."),
            e("div.yan-yana", dugme("Kaldır", () => gonder("/api/authenticator/sil", {}).then(() => bitir()), "dugme dugme-tehlike"), dugme("Kalsın", kapat, "baglanti")),
          ]).then(() => s.yenile()),
        "baglanti",
        { neyi: "authenticator" },
      ),
  ),
];

export async function authenticatorBagla(s: Sayfa) {
  const { sir } = await gonder("/api/authenticator/basla", {});
  const [ad, kim] = [UYGULAMA_ADI, ben().ben.eposta].map(encodeURIComponent);
  const adres = `otpauth://totp/${ad}:${kim}?secret=${sir}&issuer=${ad}`;
  const a = uygulamaKodu();
  s.goster(
    "Authenticator bağla",
    e(
      "main.ekran",
      ust("Ayarlara dön"),
      form(
        "dar",
        "Bağla",
        async () => {
          await gonder("/api/authenticator/bitir", { kod: altiHaneOku(a) });
          git("#/ayarlar", true);
        },
        [
          baslik("Authenticator bağla"),
          e("p", "Google Authenticator’ı aç, + işaretine dokun ve bu kodu okut."),
          e("div.qr", { role: "img", "aria-label": "Authenticator kurulum kodu" }, qrCiz(adres)),
          e("p", e("a.baglanti", { href: adres }, "Bu telefondaki uygulamada aç")),
          e("p.kucuk.soluk", "Okutamıyorsan anahtarı elle yaz (zamana dayalı): ", e("span.anahtar", sir.match(/.{4}/g)!.join(" "))),
          e("div.not", e("p", e("strong", "Uygulama yalnızca bu telefonda durmasın."), " Google Authenticator’da Google hesabınla oturum aç ki kodlar yedeklensin. Yoksa telefonu kaybedince kod da gider.")),
          a.kutu,
        ],
        { alan: a, mesajlar: { gecersiz: "Kod tutmadı. Uygulamada görünen son kodu yaz; telefonunun saati otomatik ayarda olsun." } },
      ),
    ),
  );
}

// ---- Kurtarma: e-posta -> oraya giden kod -> uygulamadaki kod

let adresi = ""; // sonraki adımda yeniden yazılmasın
addEventListener("oturum-bitti", () => (adresi = ""));

export function authenticatorKurtar(s: Sayfa) {
  const a = epostaAlani("E-posta adresin");
  a.girdi.value = adresi;
  s.goster(
    "Hesabını kurtar",
    e(
      "main.ekran",
      ust("Geri dön"),
      form(
        "dar",
        "Onay kodu gönder",
        async () => {
          const eposta = epostaOku(a);
          await gonder("/api/kurtarma/authenticator", { eposta });
          adresi = eposta;
          adimaGit("auth-kod");
        },
        [
          baslik("Authenticator ile kurtar"),
          e("p", "Önce e-postana bir onay kodu göndeririz. Sonra authenticator uygulamandaki kodu yazarsın ve bu cihaza yeni bir geçiş anahtarı kurarsın. Beklemen gerekmez."),
          a.kutu,
        ],
        { alan: a, mesajlar: EPOSTA_MESAJLARI },
      ),
    ),
  );
}

export function authenticatorEpostaKodu(s: Sayfa) {
  const a = kodAlani();
  s.goster(
    "Onay kodunu yaz",
    e(
      "main.ekran",
      ust("Geri dön"),
      form(
        "dar",
        "Devam et",
        async () => {
          await gonder("/api/kurtarma/authenticator-kod", { kod: altiHaneOku(a) });
          adimaGit("auth-son");
        },
        [
          baslik("Onay kodunu yaz"),
          e("p", adresi ? `${adresi} adresine 6 haneli bir kod gönderdik.` : "E-postana 6 haneli bir kod gönderdik."),
          e("p.soluk", "Gelmediyse adresi kontrol et. Hesabına önceden authenticator bağlamadıysan bu yolla giremezsin; geri dönüp e-postayla kurtarmayı seç."),
          a.kutu,
        ],
        { alan: a, mesajlar: KOD_MESAJLARI },
      ),
    ),
  );
}

export function authenticatorSon(s: Sayfa) {
  const a = uygulamaKodu();
  s.goster(
    "Authenticator kodunu yaz",
    e(
      "main.ekran",
      ust("Geri dön"),
      form(
        "dar",
        "Hesabımı kurtar",
        async () => {
          await gonder("/api/kurtarma/authenticator-bitir", { kod: altiHaneOku(a) });
          await kurtarildi();
        },
        [baslik("Authenticator kodunu yaz"), e("p", `Uygulamayı aç ve ${UYGULAMA_ADI} satırındaki 6 haneyi yaz. Kod 30 saniyede bir değişir.`), a.kutu],
        {
          alan: a,
          mesajlar: {
            gecersiz: "Kod tutmadı ya da bir kez kullanıldı. Uygulamada yeni kod çıkınca onu yaz; üç yanlışta baştan başlaman gerekir.",
            bulunamadi: "Süre doldu ya da üç kez yanlış yazıldı. Geri dönüp yeni bir onay kodu iste.",
          },
        },
        dugme("Baştan başla", () => adimaGit("auth"), "baglanti"),
      ),
    ),
  );
}
