// QR'ı okutan ya da kodu yazan taraf (B).
import { gonder, oturum } from "./api.ts";
import { alan, baslik, dugme, e, form, secim, ust } from "./dom.ts";
import { eslesmeCizgisi, eslesti } from "./kisiler.ts";
import { cocuk, type Iliski } from "../shared/iliski.ts";
import { UYGULAMA_ADI } from "../shared/metin.ts";
import { adimaGit, git, herSaniye, type Sayfa } from "./sayfa.ts";
import { ILISKI } from "./yazi.ts";

const KISILERE = ["Kişilerime dön", "#/kisiler"] as const;
const GECERSIZ = "Bu kod geçerli değil ya da süresi doldu. Karşındaki yeni bir kod oluştursun.";

export async function esles(s: Sayfa) {
  if (!oturum) return girissiz(s);
  const kod = s.param;
  const b = await gonder("/api/esles/bak", { kod }).catch((h) => {
    if (h.kod === "gecersiz") return null;
    throw h;
  });
  if (!b)
    return s.goster(
      "Kod geçersiz",
      e("main.ekran", ust(...KISILERE), e("div.dar", baslik("Bu kod kullanılamıyor"), e("p", GECERSIZ), e("div.eylemler", dugme("Yeniden okut", () => adimaGit("okut", "", "#/kisiler"))))),
    );

  const kizOgul = cocuk(b.ben) && alan("Kızı mısın, oğlu mu? (isteğe bağlı)", secim([["", "Belirtmek istemiyorum"], ["kiz", "Kızıyım"], ["ogul", "Oğluyum"]]));
  s.goster(
    "Bu kişi doğru mu?",
    e(
      "main.ekran",
      ust(...KISILERE),
      form(
        "dar",
        "Eşleş",
        async () => {
          const { id, dogrulama } = await gonder("/api/esles/kabul", { kod, ben: ((kizOgul && kizOgul.girdi.value) || null) as "kiz" | "ogul" | null });
          bekle(s, id, dogrulama, b.sahipAd, b.iliski);
        },
        [
          baslik("Bu kişi doğru mu?"),
          eslesmeCizgisi(["", "Sen"], [b.sahipAd, ILISKI[b.iliski].senin]),
          b.ilerideKaydi
            ? e("p", `${b.sahipAd} senin için önceden yer ayırmış. Onaylarsan sana yazdığı mektuplar günü gelince bu hesapta açılır.`)
            : e("p", "Onaylarsan birbirinize mektup yazabilirsiniz."),
          e("p", `Sonraki ekranda bir sayı göreceksin; ${b.sahipAd} onu kendi telefonuna yazınca eşleşme tamamlanır.`),
          b.iliski === "es" && e("p", "Çocuğuna yazdığın mektupları eşin de okur."),
          kizOgul && kizOgul.kutu,
        ],
        { mesajlar: { gecersiz: GECERSIZ } },
        e("a.baglanti", { href: "#/kisiler" }, "Bu kişi değil"),
      ),
    ),
  );
}

function bekle(s: Sayfa, id: string, dogrulama: string, sahipAd: string, iliski: Iliski) {
  const dur = herSaniye(
    s,
    async () => {
      if (document.hidden) return;
      const d = await gonder("/api/esles/durum", { id }).catch(() => null);
      if (!d || s.sinyal.aborted) return;
      if (d.durum === "tamam") {
        dur();
        void eslesti(s, sahipAd, iliski);
      } else if (d.durum === "bitti") {
        dur();
        s.goster("Eşleşme olmadı", e("main.ekran", ust(...KISILERE), e("div.dar", baslik("Eşleşme tamamlanmadı"), e("p", `${sahipAd} onaylamadı ya da süre doldu. Yeni bir kodla yeniden deneyebilirsiniz.`), e("div.eylemler", e("a.dugme", { href: "#/kisiler" }, KISILERE[0])))));
      }
    },
    2000,
  );
  s.goster(
    "Onay bekleniyor",
    e(
      "main.ekran",
      ust(...KISILERE),
      e(
        "div.dar",
        baslik("Bu sayıyı ona göster"),
        e("p.kisa-kod.dogrulama", { "aria-label": [...dogrulama].join(" ") }, dogrulama),
        e("p", `${sahipAd} bu sayıyı kendi telefonuna yazınca eşleşirsiniz. Sayıyı yalnızca yanındaysa göster, bu ekranı da açık tut.`),
        e("p.soluk", { role: "status" }, "Onay bekleniyor, en çok 10 dakika."),
        e("div.eylemler", dugme("Vazgeç", async () => (await gonder("/api/esles/iptal", { id }).catch(() => {}), git("#/kisiler", true)), "baglanti")),
      ),
    ),
  );
}

/** Telefonun kamerası bu adresi tarayıcıda açar; orada oturum olmayabilir (iOS'ta ana ekran uygulaması ayrıdır). */
const girissiz = (s: Sayfa) =>
  s.goster(
    "Eşleşme",
    e(
      "main.ekran",
      ust("Karşılamaya dön", "#/"),
      e(
        "div.dar",
        baslik("Biri seninle eşleşmek istiyor"),
        e("p", "Devam etmek için hesabınla girmen gerekiyor."),
        e("div.not", e("p", e("strong", `${UYGULAMA_ADI} ana ekranında ekliyse`), " onu aç, Kişilerim’e gir ve “QR kodu okut”u seç. Kodu oradan okut ya da QR’ın altındaki kısa kodu yaz.")),
        e("div.eylemler", dugme("Burada giriş yap", () => adimaGit("giris", "", "#/")), e("a.dugme.dugme-ikinci", { href: "#/kayit" }, "Hesap aç")),
        e("p.kucuk.soluk", "Kod 5 dakika geçerlidir. Süresi dolarsa karşındaki yenisini oluşturur."),
      ),
    ),
  );
