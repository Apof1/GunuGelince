// Girişsiz ekranlar: karşılama, giriş, kayıt, kurtarma.
import { startRegistration } from "@simplewebauthn/browser";
import { adOku, EN_UZUN_AD } from "../shared/bicim.ts";
import { UYGULAMA_ADI } from "../shared/metin.ts";
import { botAnahtari, gonder, oturumYukle, passkey, passkeyIleGir } from "./api.ts";
import { authenticatorEpostaKodu, authenticatorKurtar, authenticatorSon } from "./authenticator.ts";
import { type Alan, alan, baslik, dugme, e, form, muhur, pusula, ust } from "./dom.ts";
import { botHazirla } from "./bot.ts";
import { Uyari } from "./hata.ts";
import { adimaGit, bekciKoy, git, type Sayfa } from "./sayfa.ts";

/** Oturum açıldı: main.ts hatırlanan adresi ya da rafı açar. */
const girildi = async (adres = "#/") => {
  await oturumYukle();
  git(adres, true);
};

export function karsilama(s: Sayfa) {
  if (s.adim === "giris") return giris(s);
  const yil = new Date().getFullYear(); // yalnızca süs
  s.goster(
    "",
    e(
      "main.pervaz.kapi",
      e("ol.kapi-cizgiler", { "aria-hidden": "true" }, Array.from({ length: 9 }, (_, i) => e("li", (i === 0 || i === 8) && e("span.cizgi-ad", String(i ? yil + 18 : yil))))),
      e(
        "div.kapi-metin",
        e("p.marka", UYGULAMA_ADI),
        baslik("Bugün yaz, yıllar sonra okunsun."),
        e("div.zarf", { "aria-hidden": "true" }, e("span.zarf-tarih", `14 Nisan ${yil + 18}`), muhur()),
        e("p", "Bir mektup yazarsın, açılacağı günü seçersin. O gün gelene kadar mühürlü durur; sen bile okuyamazsın."),
      ),
      e("div.kapi-eylem", s.adim === "onaysiz" && e("div.not", { role: "status" }, e("p", e("strong", "Bu cihaza onay verilmedi ya da süresi doldu."), " Sensen yeniden giriş yap ve eski cihazından onayla.")), e("a.dugme", { href: "#/kayit" }, "Hesap aç"), dugme("Giriş yap", () => adimaGit("giris"), "dugme dugme-ikinci")),
    ),
  );
}

const giris = (s: Sayfa) => {
  botHazirla(botAnahtari);
  s.goster(
    "Giriş",
    e(
      "main.ekran",
      ust("Karşılamaya dön", "#/"),
      e(
        "div.dar",
        baslik("Tekrar hoş geldin"),
        e("p", "Telefonunun ya da bilgisayarının kilidini nasıl açıyorsan öyle gir: yüzünle, parmak izinle ya da cihaz şifrenle."),
        e("div.eylemler", dugme("Geçiş anahtarıyla gir", () => passkeyIleGir().then(() => girildi()), "dugme", { mesajlar: { gecersiz: "Bu geçiş anahtarını tanımadık. Başka bir anahtar dene ya da aşağıdan hesabını kurtar." } })),
        e("h2", "Geçiş anahtarın yanında değil mi?"),
        e("ul.secenekler", e("li", e("a.baglanti", { href: "#/kurtar" }, "Kurtarma koduyla gir")), e("li", dugme("Authenticator uygulamasıyla kurtar", () => adimaGit("auth", "", "#/kurtar"), "baglanti")), e("li", dugme("E-postayla hesabını kurtar", () => adimaGit("eposta", "", "#/kurtar"), "baglanti"))),
      ),
    ),
  );
};

// ---- Kayıt

const adimlar = (n: number) => e("ol.adimlar", { "aria-label": `Hesap açma, ${n}. adım, toplam 5` }, Array.from({ length: 5 }, (_, i) => e(`li${i < n ? ".gecti" : ""}`)));
export const epostaAlani = (etiket: string) => alan(etiket, e("input", { type: "email", autocomplete: "email", inputmode: "email", maxlength: "254" }));
export const kodAlani = () => alan("6 haneli kod", e("input.kod", { inputmode: "numeric", autocomplete: "one-time-code", maxlength: "6" }));
export function adiOku(a: Alan): string {
  const ham = a.girdi.value;
  const ad = adOku(ham);
  if (ad) return ad;
  throw new Uyari(/[/:@<>]/.test(ham) ? "Adda / : @ < > işaretleri kullanılamaz." : ham.trim() ? "Bu ad kullanılamıyor. Harflerden oluşan bir ad yaz." : "Bir ad yaz.");
}
export function epostaOku(a: ReturnType<typeof epostaAlani>): string {
  const x = a.girdi.value.trim();
  if (!/^\S+@\S+\.\S+$/.test(x)) throw new Uyari("Geçerli bir e-posta adresi yaz.");
  return x;
}
export function altiHaneOku(a: ReturnType<typeof kodAlani>): string {
  const x = a.girdi.value.replace(/\s/g, "");
  if (!/^\d{6}$/.test(x)) throw new Uyari("Kod 6 haneli olmalı.");
  return x;
}
export const EPOSTA_MESAJLARI = { gecersiz: "Bu adres geçerli görünmüyor.", "cok-sik": "Bugünlük kod sınırına ulaşıldı ya da çok sık denendi. Biraz sonra yeniden dene." };
export const KOD_MESAJLARI = { gecersiz: "Kod tutmadı ya da süresi doldu. Son gelen e-postadaki kodu yaz ya da yeni kod iste." };

const kayitta = { eposta: "", ad: "" }; // yalnızca bu sekmede; sayfa yenilenirse baştan başlanır

export function kayit(s: Sayfa) {
  const adim = kayitta.eposta ? s.adim : "";
  if (adim === "kod") return kayitKodu(s);
  if (adim === "ad") return kayitAdi(s);
  if (adim === "gecis" && kayitta.ad) return kayitGecisi(s);
  const a = epostaAlani("E-posta");
  a.girdi.value = kayitta.eposta;
  s.goster(
    "Hesap aç",
    e(
      "main.ekran",
      ust("Karşılamaya dön", "#/"),
      form(
        "dar",
        "Kod gönder",
        async () => {
          const eposta = epostaOku(a);
          await gonder("/api/kayit/eposta", { eposta });
          kayitta.eposta = eposta;
          adimaGit("kod");
        },
        [adimlar(1), baslik("E-posta adresin"), e("p", "Bir mektubun günü geldiğinde sana buradan haber veririz. Yıllarca kullanacağın bir adres seç."), a.kutu],
        { alan: a, mesajlar: EPOSTA_MESAJLARI },
      ),
    ),
  );
}

function kayitKodu(s: Sayfa) {
  const a = kodAlani();
  const bilgi = e("p.kucuk.soluk", { role: "status" }, "Kod gelmediyse gereksiz klasörüne bak. Bu adresle daha önce hesap açtıysan e-postada onu söyledik; giriş yapman yeterli.");
  s.goster(
    "Hesap aç",
    e(
      "main.ekran",
      ust("E-posta adımına dön"),
      form(
        "dar",
        "Devam et",
        async () => {
          await gonder("/api/kayit/kod", { kod: altiHaneOku(a) });
          adimaGit("ad");
        },
        [adimlar(2), baslik("E-postana bir kod gönderdik"), e("p", `${kayitta.eposta} adresine gelen 6 haneli kodu yaz.`), a.kutu, bilgi],
        { alan: a, mesajlar: KOD_MESAJLARI },
        dugme("Kodu yeniden gönder", async () => {
          await gonder("/api/kayit/eposta", { eposta: kayitta.eposta });
          bilgi.textContent = "Yeni kod yolda. Eski kod artık çalışmaz.";
        }, "baglanti", { mesajlar: EPOSTA_MESAJLARI }),
      ),
    ),
  );
}

function kayitAdi(s: Sayfa) {
  const a = alan("Adın", e("input", { autocomplete: "name", maxlength: String(EN_UZUN_AD), value: kayitta.ad }));
  s.goster(
    "Hesap aç",
    e(
      "main.ekran",
      ust("Kod adımına dön"),
      form(
        "dar",
        "Devam et",
        () => {
          kayitta.ad = adiOku(a);
          adimaGit("gecis");
        },
        [adimlar(3), baslik("Adın ne?"), e("p", "Mektup yazdığın kişiler seni bu adla görecek."), a.kutu],
        { alan: a },
      ),
    ),
  );
}

const kayitGecisi = (s: Sayfa) =>
  s.goster(
    "Hesap aç",
    e(
      "main.ekran",
      ust("Ad adımına dön"),
      e(
        "div.dar",
        adimlar(4),
        baslik("Şifre yok, sen varsın"),
        e("p", "Bu cihazda bir geçiş anahtarı (passkey) oluşturacağız. Bundan sonra yüzünle, parmak izinle ya da cihaz şifrenle girersin."),
        e(
          "div.eylemler",
          dugme("Geçiş anahtarı oluştur", async () => {
            const optionsJSON = await gonder("/api/kayit/basla", { ad: kayitta.ad });
            const { kurtarmaKodlari } = await gonder("/api/kayit/bitir", { yanit: await passkey(() => startRegistration({ optionsJSON })) });
            kayitta.eposta = kayitta.ad = "";
            await oturumYukle().catch(() => {}); // hesap açıldı: geri tuşu ya da yenileme forma değil rafa götürsün
            history.replaceState(null, "", "#/raf");
            kodlariGoster(s, kurtarmaKodlari, adimlar(5), "Rafa git", girildi);
          }, "dugme", { mesajlar: { gecersiz: "Kayıt süresi dolmuş. E-posta adımından yeniden başla." } }),
        ),
      ),
    ),
  );

/** Kodlar yalnızca bu ekranda, bir kez görünür. Ayarlar'daki yenileme de bunu kullanır. */
export function kodlariGoster(s: Sayfa, kodlar: string[], ustte: Node | null, sonraki: string, bitti: () => unknown) {
  const d = dugme(sonraki, () => (bekciKoy(null), bitti()));
  const adres = location.hash;
  bekciKoy(async () => {
    const cik =
      sakladim.checked ||
      (await pusula<boolean>("Kodları sakladın mı?", (bitir) => [
        e("p", "Bu ekrandan çıkınca kodlar bir daha gösterilmez. Telefonunu kaybedersen hesabına onlarla girersin."),
        e("div.yan-yana", dugme("Kodlara dön", () => bitir(false)), dugme("Sakladım, çık", () => bitir(true), "baglanti")),
      ]).catch(() => false));
    if (cik) bekciKoy(null);
    else history.pushState(null, "", adres);
    return cik;
  });
  d.disabled = true;
  const sakladim = e("input", { type: "checkbox", change: () => (d.disabled = !sakladim.checked) });
  const kopyala = dugme("Kopyala", async () => {
    await navigator.clipboard.writeText(kodlar.join("\n")).catch(() => {
      throw new Uyari("Kopyalanamadı. Kodlara dokunup elle seçebilirsin.");
    });
    kopyala.textContent = "Kopyalandı";
  }, "dugme dugme-ikinci");
  s.goster(
    "Kurtarma kodların",
    e(
      "main.ekran",
      e("header.ust"),
      e(
        "div.dar",
        ustte,
        baslik("Kurtarma kodların"),
        e("p", "Telefonunu kaybedersen bu kodlarla girersin. Kâğıda yazdırıp güvendiğin bir yere koy. Bu ekranı kapattıktan sonra bir daha göstermeyiz."),
        e("ol.kodlar", kodlar.map((k) => e("li", k))),
        e("div.yan-yana.yazdirma", dugme("Yazdır", () => print(), "dugme dugme-ikinci"), kopyala),
        e("label.secenek", sakladim, e("span", "Kodları sakladım")),
        e("div.eylemler", d),
      ),
    ),
  );
}

// ---- Kurtarma

export function kurtar(s: Sayfa) {
  if (s.adim === "auth") return authenticatorKurtar(s);
  if (s.adim === "auth-kod") return authenticatorEpostaKodu(s);
  if (s.adim === "auth-son") return authenticatorSon(s);
  if (s.adim === "eposta") return epostaKurtarma(s);
  if (s.adim === "eposta-kod") return epostaKurtarmaKodu(s);
  const a = alan("Kurtarma kodu", e("input.kod-uzun", { autocomplete: "off", autocapitalize: "characters", spellcheck: "false", placeholder: "XXXX-XXXX-XXXX-XXXX" }));
  s.goster(
    "Hesabını kurtar",
    e(
      "main.ekran",
      ust("Geri dön"),
      form(
        "dar",
        "Giriş yap",
        async () => {
          if (!a.girdi.value.trim()) throw new Uyari("Kodlarından birini yaz.");
          await gonder("/api/kurtarma/kod", { kod: a.girdi.value });
          await kurtarildi();
        },
        [baslik("Kurtarma kodunu gir"), e("p", "Hesap açarken sakladığın on koddan birini yaz. Her kod bir kez kullanılır."), a.kutu],
        { alan: a, mesajlar: { gecersiz: "Bu kod geçerli değil ya da daha önce kullanıldı. Başka bir kod dene." } },
        dugme("Authenticator uygulamam var", () => adimaGit("auth"), "baglanti"),
        dugme("Kodlarım yok", () => adimaGit("eposta"), "baglanti"),
      ),
    ),
  );
}

/** Kurtaran kişi anahtarını yitirmiştir: önce bu cihaza yenisi eklenir. */
export const kurtarildi = async () => {
  await oturumYukle();
  adimaGit("kurtarildi", "", "#/ayarlar");
};

let kurtarilan = ""; // sonraki adımda yeniden yazılmasın
addEventListener("oturum-bitti", () => (kurtarilan = ""));

function epostaKurtarma(s: Sayfa) {
  const a = epostaAlani("E-posta adresin");
  s.goster(
    "Hesabını kurtar",
    e(
      "main.ekran",
      ust("Geri dön"),
      form(
        "dar",
        "Kod gönder",
        async () => {
          const eposta = epostaOku(a);
          await gonder("/api/kurtarma/eposta", { eposta });
          kurtarilan = eposta;
          adimaGit("eposta-kod");
        },
        [
          baslik("E-postayla kurtar"),
          e("p", "Hesabına bağlı adrese bir kurtarma kodu göndeririz."),
          e("p", e("strong", "Kod 48 saat sonra çalışmaya başlar"), " ve 7 gün geçerli kalır. E-postanı ele geçiren biri hesabını hemen alamasın diye bekletiyoruz."),
          a.kutu,
        ],
        { alan: a, mesajlar: EPOSTA_MESAJLARI },
        dugme("Kodum var", () => adimaGit("eposta-kod"), "baglanti"),
      ),
    ),
  );
}

function epostaKurtarmaKodu(s: Sayfa) {
  const eposta = epostaAlani("E-posta adresin");
  eposta.girdi.value = kurtarilan;
  const kod = alan("E-postadaki kurtarma kodu", e("input.kod-uzun", { autocomplete: "off", autocapitalize: "characters", spellcheck: "false", placeholder: "XXXXX-XXXXX-XXXXX", maxlength: "17" }));
  s.goster(
    "Hesabını kurtar",
    e(
      "main.ekran",
      ust("Geri dön"),
      form(
        "dar",
        "Hesabımı kurtar",
        async () => {
          await gonder("/api/kurtarma/eposta-bitir", { eposta: epostaOku(eposta), kod: kod.girdi.value });
          await kurtarildi();
        },
        [
          baslik("Kurtarma kodunu yaz"),
          e("p", "Adresinde bir hesap varsa kodu gönderdik. Kod, e-postanın geldiği andan 48 saat sonra çalışır; o zaman bu ekrana dönüp yaz."),
          e("p.soluk", "Geçiş anahtarınla ya da bir kurtarma koduyla girersen bu istek iptal olur."),
          eposta.kutu,
          kod.kutu,
        ],
        { mesajlar: { gecersiz: "Adres ya da kod tutmadı. İkisini de e-postadaki gibi yazdığından emin ol; kodun 7 günü de dolmuş olabilir.", erken: "Kod doğru ama 48 saat henüz dolmadı. Aynı kodu sonra yeniden yaz." } },
      ),
    ),
  );
}
