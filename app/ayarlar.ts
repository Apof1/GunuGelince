import { startRegistration } from "@simplewebauthn/browser";
import { b64uCoz } from "../shared/bicim.ts";
import { istanbulGunu } from "../shared/tarih.ts";
import { ben, cikisiDuyur, getir, gonder, oturumuUnut, oturumYukle, passkey } from "./api.ts";
import { authenticatorBagla, authenticatorBolumu } from "./authenticator.ts";
import { cihazListesi, cihazUyarilari } from "./cihaz.ts";
import { alan, baslik, dugme, e, form, ikon, pusula, RAFA, ust } from "./dom.ts";
import { altiHaneOku, EPOSTA_MESAJLARI, epostaAlani, epostaOku, KOD_MESAJLARI, kodAlani, kodlariGoster } from "./giris.ts";
import { ApiHatasi, Uyari } from "./hata.ts";
import { kurtarmaUyarisi } from "./raf.ts";
import { avatar, profil } from "./profil.ts";
import { adimaGit, git, type Sayfa } from "./sayfa.ts";
import * as taslak from "./taslak.ts";
import { gunde } from "./yazi.ts";

const anaEkranda = () => matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
const iosMu = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes("Mac") && navigator.maxTouchPoints > 1);

const abonelik = async () => (await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription()) ?? null;

/** Sunucu abonelikleri düşürmüş olabilir (başka cihazın anahtarı silinince): izin ve abonelik duruyorsa sessizce yinele. */
export async function aboneligiTazele(): Promise<void> {
  try {
    const abone = await abonelik();
    if (abone && Notification.permission === "granted") await gonder("/api/bildirim/push-ekle", { abonelik: abone.toJSON() });
  } catch {} // sonraki açılışta yeniden denenir, e-posta zaten gider
}

export async function ayarlar(s: Sayfa) {
  if (s.adim === "kurtarildi") return kurtarildi(s);
  if (s.adim === "profil") return profil(s);
  if (s.adim === "authenticator") return authenticatorBagla(s);
  if (s.adim === "eposta") return epostaDegistir(s);
  if (s.adim === "eposta-kod" && yeniEposta) return epostaKodu(s);
  const [o, abone, { foto }] = await Promise.all([oturumYukle(), abonelik().catch(() => null), getir("/api/profil")]);
  if (!o) return;

  const bolum = (ad: string, ...ic: Parameters<typeof e>[1][]) => e("section.bolum", e("h2", ad), e("div.bolum-ic", ...(ic as Node[])));
  const salter = e("input.salter", { type: "checkbox", role: "switch", id: "bil", checked: !!abone && Notification.permission === "granted" });
  const bildirimNotu = e("div", { role: "status" });
  const dene = dugme("Deneme bildirimi gönder", async () => {
    const { giden } = await gonder("/api/bildirim/dene", {});
    bildirimNotu.replaceChildren(
      e("p.not", giden ? "Gönderildi. Bir dakika içinde görünmezse telefonunun ayarlarında tarayıcının bildirimleri açık mı, Rahatsız Etmeyin kapalı mı diye bak." : "Gönderilemedi. Yukarıdaki anahtarı kapatıp yeniden aç, sonra bir daha dene."),
    );
  }, "baglanti");
  dene.hidden = !salter.checked;
  salter.addEventListener("change", async () => {
    const istenen = salter.checked;
    salter.disabled = true;
    bildirimNotu.replaceChildren();
    try {
      await (istenen ? bildirimAc() : bildirimKapat());
    } catch (h) {
      salter.checked = !istenen;
      bildirimNotu.replaceChildren(e("p.not.not-hata", h instanceof Error ? h.message : "Bildirim ayarlanamadı."));
    }
    salter.disabled = false;
    dene.hidden = !salter.checked;
  });

  s.goster(
    "Ayarlar",
    e(
      "main.ekran",
      e(
        "div.ayarlar",
        ust(...RAFA),
        baslik("Ayarlar"),
        s.adim === "eski-anahtar" && e("p.not.not-iyi", "Geçiş anahtarın eklendi. Kaybettiğin cihazın anahtarını aşağıdan kaldır."),
        cihazUyarilari(s),
        o.kurtarmaBekliyor && kurtarmaUyarisi(s),
        bolum("Profilin", e("div.satir.profil", avatar(o.ben.ad, foto), e("strong", o.ben.ad), dugme("Düzenle", () => adimaGit("profil"), "baglanti", { neyi: "profil" }))),
        bolum(
          "Haber verme",
          e("div.satir", e("label", { for: "bil" }, "Bu cihaza bildirim gönder", e("br"), e("span.kucuk.soluk", "Haberde mektubun kimden olduğu ve yazıldığı gün görünür, içeriği görünmez.")), salter),
          dene,
          bildirimNotu,
          e("div.satir", e("p", "E-posta", e("br"), e("strong", o.ben.eposta)), dugme("Değiştir", () => adimaGit("eposta"), "baglanti", { neyi: "e-posta" })),
        ),
        bolum(
          "Giriş",
          e("h3", "Cihazların"),
          e("p", "Yeni bir cihaz, buradakilerden biri onaylamadan mektuplarını göremez."),
          cihazListesi(s),
          e("h3", "Geçiş anahtarların"),
          e(
            "ul.secenekler",
            o.gecisler.map((g) =>
              e(
                "li.satir",
                e("p", g.ad, e("br"), e("span.kucuk.soluk", `${gunde(istanbulGunu(g.olusturma))} eklendi`)),
                o.gecisler.length > 1 && dugme("Kaldır", () => gecisKaldir(s, g), "baglanti", { neyi: g.ad }),
              ),
            ),
          ),
          e(
            "div.bolum-ic",
            dugme("Geçiş anahtarı ekle", () => anahtarEkle().then(() => git("#/ayarlar", true)), "dugme dugme-ikinci"),
          ),
          e("h3", "Kurtarma kodları"),
          e("p", o.kalanKod ? `10 kurtarma kodundan ${o.kalanKod} tanesi duruyor. ` : e("strong", "Kurtarma kodun kalmadı. "), "Yenilersen eskileri geçersiz olur."),
          e(
            "div.bolum-ic",
            dugme("Kodları yenile", async () => {
              const { kurtarmaKodlari } = await gonder("/api/kurtarma-kodlari", {});
              kodlariGoster(s, kurtarmaKodlari, null, "Ayarlara dön", () => s.yenile());
            }, "dugme dugme-ikinci"),
          ),
          authenticatorBolumu(s, o.authenticator),
        ),
        !anaEkranda() &&
          bolum(
            "iPhone’da ana ekrana ekle",
            e("p", { id: "ana-ekran", tabindex: "-1" }, "iPhone, bildirimleri yalnızca ana ekrana eklenen sitelere gönderir."),
            e(
              "ol.basamaklar",
              e("li", e("span", "Bu sayfayı Safari’de aç, Paylaş düğmesine dokun ", ikon("paylas"))),
              e("li", e("span", "Listeden Ana Ekrana Ekle’yi seç ", ikon("ekle"))),
              e("li", e("span", "Ana ekrandaki mühür simgesinden gir ve bildirimi buradan aç")),
            ),
          ),
        bolum(
          "Kim ne görebilir?",
          e("p", "Mektubun, gönderilmeden önce bu cihazda şifrelenir. Mühür basıldıktan sonra, günü gelmeden bu uygulamada hiç kimse onu açamaz: ne sen ne de alıcısı."),
          e("p", "Bir şeyi bilmeni isteriz: kasanın anahtarı uygulamayı işleten kişide durur. İsterse programı değiştirip bir mektubu erken açabilir ya da silebilir. Bunu tümüyle imkânsız kılan bir yol yok."),
        ),
        bolum("Oturum", e("div", dugme("Çıkış yap", cikis, "dugme dugme-ikinci", { mesajlar: { ag: "Bağlantı yok: bu cihazdaki taslak silindi ama oturumun hâlâ açık. Yeniden dene." } }))),
        bolum(
          "Geliştirici",
          e(
            "div.kartpostal",
            e("div", e("strong", "Abdullah TAMBAŞ"), e("span.kucuk.soluk", "@Apof1, Türkiye"), e("code", 'helloworld("print")'), e("a.baglanti", { href: "https://github.com/Apof1", target: "_blank", rel: "noopener noreferrer" }, "GitHub’da gör")),
            e("img.kart-pul", { src: "/gelistirici.jpg", alt: "", width: "88", height: "88", loading: "lazy" }),
          ),
        ),
      ),
    ),
  );
}

async function anahtarEkle() {
  const optionsJSON = await gonder("/api/gecis/basla", {});
  await gonder("/api/gecis/bitir", { yanit: await passkey(() => startRegistration({ optionsJSON })) });
}

const kurtarildi = (s: Sayfa) =>
  s.goster(
    "Hesabına girdin",
    e(
      "main.ekran",
      e("header.ust"),
      e(
        "div.dar",
        baslik("Hesabına girdin"),
        e("p", "Şimdi bu cihaza bir geçiş anahtarı ekle. Bir dahaki sefere yüzünle, parmak izinle ya da cihaz şifrenle girersin."),
        e("p.soluk", "Eklemezsen oturum kapanınca yeniden kurtarma koduna ihtiyacın olur."),
        e("div.eylemler", dugme("Geçiş anahtarı ekle", () => anahtarEkle().then(() => adimaGit("eski-anahtar"))), e("a.baglanti", { href: "#/raf" }, "Sonra")),
      ),
    ),
  );

async function bildirimAc() {
  if (iosMu() && !anaEkranda()) {
    const anlatim = document.getElementById("ana-ekran");
    anlatim?.scrollIntoView({ block: "center" });
    anlatim?.focus({ preventScroll: true });
    throw new Uyari("iPhone’da önce uygulamayı ana ekrana ekle, sonra oradan açıp bildirimi aç. Nasıl yapılacağı aşağıda.");
  }
  if (!("PushManager" in window) || !("Notification" in window)) throw new Uyari("Bu tarayıcı bildirim gönderemiyor. Günü gelince e-postayla haber veririz.");
  if ((await Notification.requestPermission()) !== "granted") throw new Uyari("Bildirim izni kapalı. Cihazının ayarlarından bu uygulamaya izin verip yeniden dene.");
  if (!(await navigator.serviceWorker.getRegistration())) throw new Uyari("Bildirim için gereken parça bu tarayıcıda kurulamadı. Günü gelince e-postayla haber veririz.");
  const kayit = await navigator.serviceWorker.ready;
  const { vapidAcik } = await getir("/api/bildirim");
  let abone: PushSubscription;
  try {
    abone = await kayit.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uCoz(vapidAcik) });
  } catch {
    throw new Uyari("Bu cihaz bildirim servisine bağlanamadı. Biraz sonra yeniden dene; e-postayla her durumda haber veririz.");
  }
  try {
    await gonder("/api/bildirim/push-ekle", { abonelik: abone.toJSON() });
  } catch (h) {
    await abone.unsubscribe();
    throw h;
  }
}

async function bildirimKapat() {
  const abone = await abonelik();
  if (!abone) return;
  await gonder("/api/bildirim/push-sil", { endpoint: abone.endpoint });
  await abone.unsubscribe();
}

async function gecisKaldir(s: Sayfa, g: { id: string; ad: string }) {
  await pusula<void>(`${g.ad} anahtarı kalksın mı?`, (bitir, kapat) => [
    e("p", "O cihazla bir daha giriş yapılamaz. Bu cihaz dışındaki bütün oturumlar da kapanır."),
    e("div.yan-yana", dugme("Kaldır", () => gonder("/api/gecis/sil", { id: g.id }).then(() => bitir()), "dugme dugme-tehlike"), dugme("Kalsın", kapat, "baglanti")),
  ]);
  await aboneligiTazele(); // sunucu bu cihazınkini de düşürdü
  s.yenile();
}

async function cikis() {
  const uyeId = ben().ben.id;
  if (taslak.oku().metin.trim())
    await pusula<void>("Taslağın silinecek", (bitir, kapat) => [
      e("p", "Bu cihazda göndermediğin bir mektup var. Çıkış yaparsan metni silinir ve geri gelmez."),
      e("div.yan-yana", dugme("Sil ve çıkış yap", () => bitir(), "dugme dugme-tehlike"), dugme("Vazgeç", kapat, "baglanti")),
    ]);
  // Önce cihaz: sunucu yanıt vermese de ortak bilgisayarda metin ve bildirim kalmasın.
  taslak.hepsiniSil(uyeId);
  cikisiDuyur(uyeId);
  const abone = await abonelik().catch(() => null);
  await abone?.unsubscribe().catch(() => {});
  if (abone) await gonder("/api/bildirim/push-sil", { endpoint: abone.endpoint }).catch(() => {});
  await gonder("/api/cikis", {}).catch((h) => {
    if (!(h instanceof ApiHatasi) || h.kod !== "giris-gerekli") throw h; // oturum zaten başka yerden kapatılmış
  });
  oturumuUnut();
  git("#/", true);
}

// ---- E-posta değişikliği

let yeniEposta = "";
addEventListener("oturum-bitti", () => (yeniEposta = ""));

function epostaDegistir(s: Sayfa) {
  const a = epostaAlani("Yeni e-posta adresin");
  s.goster(
    "E-postanı değiştir",
    e(
      "main.ekran",
      ust("Ayarlara dön"),
      form(
        "dar",
        "Kod gönder",
        async () => {
          const eposta = epostaOku(a);
          await gonder("/api/eposta/degistir", { eposta });
          yeniEposta = eposta;
          adimaGit("eposta-kod");
        },
        [baslik("E-postanı değiştir"), e("p", `Şu anki adresin: ${ben().ben.eposta}. Yıllarca kullanacağın bir adres seç.`), a.kutu],
        { alan: a, mesajlar: EPOSTA_MESAJLARI },
      ),
    ),
  );
}

function epostaKodu(s: Sayfa) {
  const a = kodAlani();
  const bilgi = e("p.kucuk.soluk", { role: "status" });
  s.goster(
    "Yeni adresini doğrula",
    e(
      "main.ekran",
      ust("Geri dön"),
      form(
        "dar",
        "Doğrula",
        async () => {
          await gonder("/api/eposta/dogrula", { kod: altiHaneOku(a) });
          yeniEposta = "";
          git("#/ayarlar", true);
        },
        [baslik("Yeni adresini doğrula"), e("p", `${yeniEposta} adresine 6 haneli bir kod gönderdik. Kodu girene kadar eski adresin geçerli kalır.`), a.kutu, bilgi],
        { alan: a, mesajlar: KOD_MESAJLARI },
        dugme("Kodu yeniden gönder", async () => {
          await gonder("/api/eposta/degistir", { eposta: yeniEposta });
          bilgi.textContent = "Yeni kod yolda. Eski kod artık çalışmaz.";
        }, "baglanti", { mesajlar: EPOSTA_MESAJLARI }),
      ),
    ),
  );
}
