// Yazma akışı: kâğıt -> kime -> gün -> gönder. Adımlar aynı adreste, history.state'te.
import { BEKLEME_MS, EN_COK_OKUR, EN_UZAK_YIL, EN_UZUN_IMZA, EN_UZUN_METIN, icerikOku, type Okur } from "../shared/bicim.ts";
import { type Kisi, okurlariKur } from "../shared/iliski.ts";
import { zarfla } from "../shared/kripto.ts";
import { gunYaz } from "../shared/metin.ts";
import { gecerliGun, gunEkle, istanbulGunu, yilEkle } from "../shared/tarih.ts";
import { ben, getir, gonder, oturumYukle } from "./api.ts";
import { alan, baslik, calistir, dugme, e, type EylemAyari, pusula, ust } from "./dom.ts";
import { ApiHatasi, Uyari } from "./hata.ts";
import { adimaGit, type Bekci, bekciKoy, donunceYenile, git, type Sayfa } from "./sayfa.ts";
import * as taslak from "./taslak.ts";
import { buyut, cocuklar, ILISKI, kalanYaz, liste, okurAdlari, okuyacakYaz } from "./yazi.ts";

interface Is {
  m: taslak.Mektup;
  d: taslak.Duzenleme | null; // doluysa bekleyen mektup düzenleniyor
  /** Değişikliği işler; yolda kalan zarf artık bu metnin zarfı değildir. */
  degistir(x: Partial<taslak.Mektup>): boolean;
}

export async function yaz(s: Sayfa) {
  const d = s.param ? await duzenlemeyiBul(s) : null;
  if (s.sinyal.aborted) return;
  if (s.param && !d) return git(`#/mektup/${s.param}`, true);
  let m = d?.mektup ?? taslak.oku();
  if (!d && m.zarf) {
    // Yolda kalan zarf ulaştıysa metin artık değiştirilemez: önce sor.
    const { mektupId } = m;
    if (taslak.uzlastir(await getir("/api/mektup/listele"))) return git(`#/mektup/${mektupId}`, true);
    m = taslak.oku(); // beklerken yazılmış olabilir
  }
  const is: Is = {
    m,
    d,
    degistir(x) {
      Object.assign(m, x, { zarf: undefined, vazgeciliyor: undefined });
      if (!d) return taslak.yaz(m);
      if (!d.kirli) bekciKoy(duzenlemeBekcisi(m.mektupId));
      return (d.kirli = true);
    },
  };
  const adim = s.adim || (m.zarf ? "onay" : "kagit");
  if (!m.metin.trim() || adim === "kagit") return kagit(s, is);
  const kisiler = (await getir("/api/kisiler")).kisiler.filter((k) => k.yazilabilir);
  if (adim === "kime" || !(m.kendime || m.secilen.length)) return kime(s, is, kisiler);
  if (adim === "gun" || !m.acilis) return gun(s, is, kisiler);
  return onay(s, is, kisiler, m.zarf?.okurlar ?? okurlariKur(ben().ben.id, m.kendime, kisiler.filter((k) => m.secilen.includes(k.hedefId)), kisiler));
}

/** Mühür basıldıysa null: metin sekmede açık kalmış olsa da artık gösterilmez. */
async function duzenlemeyiBul(s: Sayfa): Promise<taslak.Duzenleme | null> {
  const kasadan = () => getir("/api/mektup/listele").then((l) => ({ l, b: l.bekleyenler.find((x) => x.mektupId === s.param) }));
  const { l, b } = await kasadan();
  if (!b) {
    taslak.duzenlemeyiTut(null);
    return null;
  }
  // Uyuyan telefonda mühür sayacı da durur.
  donunceYenile(s, () => void kasadan().then((x) => x.b || s.yenile(), () => {}));
  // Değişiklik yoksa her girişte kasadan alınır: başka sekmede kaydedilmiş olabilir.
  const eski = taslak.duzenlenen(s.param);
  const d = eski && (eski.kirli || s.adim) ? eski : await duzenlemeAc(s.param, b.muhurMs - l.simdi);
  if (d.kirli) bekciKoy(duzenlemeBekcisi(s.param));
  return d;
}

const duzenlemeBekcisi =
  (mektupId: string): Bekci =>
  async (ad, param) => {
    if (!taslak.duzenlenen(mektupId)?.kirli) {
      bekciKoy(null);
      return true;
    }
    // "Başka birini ekle" düzenlemenin parçası; Ayarlar'a da kaydetmek için gereken geçiş anahtarını eklemeye gidilir.
    if (ad === "kisiler" || ad === "ayarlar" || (ad === "yaz" && param === mektupId)) return true;
    const birak = await pusula<boolean>("Değişikliğin kaydedilmedi", (bitir) => [
      e("p", "Şimdi çıkarsan mektubunun önceki hâli mühürlenir. Kaydetmek için alıcı ve gün adımlarından geçip “Değişikliği kaydet”e bas."),
      e("div.yan-yana", dugme("Düzenlemeye dön", () => bitir(false)), dugme("Değişikliği bırak", () => bitir(true), "dugme dugme-tehlike")),
    ]).catch(() => false);
    if (!birak) {
      adimaGit("kagit", "", `#/yaz/${mektupId}`);
      return false;
    }
    taslak.duzenlemeyiTut(null);
    bekciKoy(null);
    return true;
  };

async function duzenlemeAc(mektupId: string, kalanMs: number): Promise<taslak.Duzenleme> {
  const b = await gonder("/api/mektup/bekleyen/getir", { mektupId });
  const { metin, imza } = b.icerik;
  const secilen = b.okurlar.filter((o) => o.yazan !== "kendim" && o.bildir).map((o) => o.kimlik);
  const kendime = b.okurlar.some((o) => o.yazan === "kendim" && o.bildir);
  const d = { uyeId: ben().ben.id, yazilis: b.yazilis, muhurMs: b.muhurMs, kirli: false, mektup: { mektupId, metin, imza, kendime, secilen, acilis: b.acilis } };
  taslak.duzenlemeyiTut(d, kalanMs);
  return d;
}

function kagit(s: Sayfa, { m, d, degistir }: Is) {
  const DURUYOR = d ? "Değişikliklerin kaydedene kadar yalnızca bu ekranda durur." : "Taslak bu cihazda duruyor.";
  const durum = e("p", DURUYOR);
  const sayac = e("p.sayac");
  const duyuru = e("p.gizli", { "aria-live": "polite" });
  const metin = e("textarea.mektup", { id: "metin", maxlength: String(EN_UZUN_METIN), placeholder: "Canım çocuğum,", value: m.metin, input: () => (kaydet(), boyla(), say(true)) });
  const imza = e("input", { id: "imza", maxlength: String(EN_UZUN_IMZA), autocomplete: "off", placeholder: "İsteğe bağlı", value: m.imza, input: () => kaydet() });

  const kaydet = () => {
    const saklandi = degistir({ metin: metin.value, imza: imza.value });
    durum.textContent = saklandi ? DURUYOR : "Taslak şu an saklanamıyor. Göndermeden sayfayı kapatma.";
  };
  let onceki = Infinity;
  const say = (duyur = false) => {
    const kalan = EN_UZUN_METIN - metin.value.length;
    sayac.classList.toggle("yakin", kalan <= 1000);
    sayac.classList.toggle("doldu", kalan <= 0);
    sayac.textContent = `${kalan.toLocaleString("tr")} karakter kaldı`;
    // Her harfte okunmasın, yalnızca eşikler duyurulsun.
    if (duyur && [1000, 100, 0].some((n) => kalan <= n && onceki > n)) duyuru.textContent = sayac.textContent;
    onceki = kalan;
  };
  const boyla = () => {
    if (CSS.supports("field-sizing", "content")) return;
    const y = scrollY;
    metin.style.setProperty("height", "auto");
    metin.style.setProperty("height", `${metin.scrollHeight}px`);
    scrollTo(0, y);
  };
  const ileri = dugme("Kime?", () => {
    if (metin.value.trim()) return adimaGit("kime");
    metin.focus();
    throw new Uyari("Önce birkaç satır yaz.");
  });

  s.goster(
    d ? "Mektubu düzenle" : "Mektup yaz",
    e(
      "main.kagit",
      ust(d ? "Mektuba dön" : "Rafa dön", d ? `#/mektup/${m.mektupId}` : "#/raf", baslik(d ? "Mektubu düzenle" : "Mektup yaz", ".gizli"), ileri),
      e("p.mektup-tarih", gunYaz(d?.yazilis ?? ben().kasa.bugun)),
      e("label.gizli", { for: "metin" }, "Mektubun"),
      metin,
      e("div.imza", e("label", { for: "imza" }, "İmza"), imza),
      e("div.yazma-alt", durum, sayac, duyuru),
    ),
  );
  boyla();
  say();
}

const eksikVar = (m: Is["m"], kisiler: Kisi[]) => m.secilen.some((x) => !kisiler.some((k) => k.hedefId === x));

function kime(s: Sayfa, { m, degistir }: Is, kisiler: Kisi[]) {
  const secili = () => kisiler.filter((k) => m.secilen.includes(k.hedefId));
  const es = kisiler.find((k) => k.iliski === "es");
  const kutu = (yazi: string, checked: boolean, degisti: (evet: boolean) => void, not?: string) => {
    const girdi = e("input", { type: "checkbox", checked, change: () => (degisti(girdi.checked), tazele()) });
    const kucuk = e("small", not);
    return { girdi, kucuk, satir: e("li", e("label.secenek", girdi, e("span", yazi, kucuk))) };
  };
  const secme = (hedefId: string) => (evet: boolean) => void degistir({ secilen: evet ? [...m.secilen, hedefId] : m.secilen.filter((x) => x !== hedefId) });
  const notu = (k: Kisi) => [buyut(ILISKI[k.iliski].senin), !k.hesapVar && "İleride katılacak, hesabı olunca bu mektup onu bulur"].filter(Boolean).join(". ");

  const kendim = kutu("Kendim", m.kendime, (evet) => void degistir({ kendime: evet }), "Başkasına yazsan da günü gelince okuyabilirsin. İşaretlersen sana da haber veririz.");
  const satirlar = kisiler.map((k) => ({ k, ...kutu(k.ad, m.secilen.includes(k.hedefId), secme(k.hedefId), notu(k)) }));
  const esHaber = es && kutu("Günü gelince eşine de haber ver", m.secilen.includes(es.hedefId), secme(es.hedefId));
  const adres = e("div.adres", { "aria-live": "polite" });
  const ileri = dugme("Gününü seç", () => adimaGit("gun"));

  const tazele = () => {
    const cocugaVar = cocuklar(secili()).length > 0;
    if (es && esHaber) {
      // Çocuğa yazılanı eş de okur: satırı kilitlenir, yalnızca haber gidip gitmeyeceği seçilir.
      const satir = satirlar.find((x) => x.k === es)!;
      const haberli = m.secilen.includes(es.hedefId);
      satir.girdi.disabled = cocugaVar;
      satir.girdi.checked = cocugaVar || haberli;
      satir.kucuk.textContent = cocugaVar ? "Eşin. Çocuğuna yazdığın mektubu eşin de okur, o yüzden kendiliğinden eklendi." : notu(es);
      esHaber.satir.hidden = !cocugaVar;
      esHaber.girdi.checked = haberli;
    }
    const okur = okurlariKur(ben().ben.id, m.kendime, secili(), kisiler);
    const adlar = [...okurAdlari(okur, kisiler), ...(m.kendime ? ["sen"] : [])];
    ileri.disabled = !adlar.length || okur.length > EN_COK_OKUR;
    adres.replaceChildren(
      ...(!adlar.length
        ? [e("strong", "Kime"), e("span.soluk", "Aşağıdan en az bir kişi seç.")]
        : okur.length > EN_COK_OKUR
          ? [e("strong", "Çok kişi"), e("span.soluk", `Bir mektubu en çok ${EN_COK_OKUR - 1} kişiye yazabilirsin.`)]
          : ["Bu mektubu şu kişiler okuyacak: ", e("strong", buyut(liste(adlar))), okur.length > 1 && e("span.adres-not", "Mühür basılınca, mühürlü zarfı ve tarihini görecekler.")].filter((x) => x !== false)),
    );
  };
  tazele();

  s.goster(
    "Alıcı seç",
    e(
      "main.ekran",
      ust("Mektuba dön"),
      e(
        "div.dar",
        baslik("Kime yazıyorsun?"),
        adres,
        eksikVar(m, kisiler) && e("div.not", e("p", "Seçtiğin alıcılardan biri artık listende yok, o yüzden aşağıda görünmüyor.")),
        e("fieldset.secim", e("legend.gizli", "Alıcılar"), e("ul.secenekler", kendim.satir, satirlar.map((x) => [x.satir, x.k === es && esHaber!.satir]))),
        dugme("Başka birini ekle", () => adimaGit("ekle", "", "#/kisiler"), "baglanti"),
        e("div.eylemler", ileri),
      ),
    ),
  );
}

async function gun(s: Sayfa, { m, d, degistir }: Is, kisiler: Kisi[]) {
  const l = await getir("/api/mektup/listele");
  const enErken = gunEkle(istanbulGunu(d?.muhurMs ?? l.simdi + BEKLEME_MS), 1);
  const enGec = yilEkle(l.bugun, EN_UZAK_YIL);
  const uygun = (g: string | null): g is string => gecerliGun(g) && g >= enErken && g <= enGec;
  const secilenCocuk = cocuklar(kisiler).filter((k) => m.secilen.includes(k.hedefId));
  const cocugu = secilenCocuk.find((k) => k.dogumTarihi) ?? secilenCocuk[0]; // shortcut: birden çok çocuk seçiliyse ilkinin yaş çizgileri; istenirse çocuk başına bölüm

  const girdi = e("input", { type: "date", min: enErken, max: enGec, value: m.acilis ?? "", input: () => tazele(girdi.value) });
  const a = alan("Açılacağı gün", girdi);
  const ozet = e("div", { "aria-live": "polite" });
  const ileri = dugme("Devam et", () => adimaGit("onay"));
  const yaslar = [18, 7, 1].map((yas) => {
    const g = cocugu?.dogumTarihi ? yilEkle(cocugu.dogumTarihi, yas) : null;
    const b = e("button.yas", { type: "button", disabled: !uygun(g), "aria-pressed": "false", click: () => ((girdi.value = g!), a.hata(null), tazele(g!)) }, e("span", `${yas} yaş`), e("span", g ? gunYaz(g) : `${yas}. yaş günü`));
    return { g, b };
  });

  const tazele = (g: string) => {
    const tamam = uygun(g);
    if (g !== m.acilis) degistir({ acilis: tamam ? g : null });
    ileri.disabled = !tamam;
    for (const y of yaslar) y.b.setAttribute("aria-pressed", String(tamam && y.g === g));
    const erkenYazi = `En erken ${enErken === gunEkle(l.bugun, 1) ? "yarını" : `${gunYaz(enErken)} gününü`} seçebilirsin.`;
    ozet.replaceChildren(
      ...(tamam
        ? [e("p.secilen-tarih", gunYaz(g)), e("p", `${kalanYaz(l.bugun, g)} sonra. O sabah saat 09.00’da haber veririz.`)]
        : [e(girdi.value ? "p.alan-hata" : "p.soluk", girdi.value > enGec ? `En geç ${gunYaz(enGec)} gününü seçebilirsin.` : erkenYazi)]),
    );
  };
  tazele(girdi.value);

  s.goster(
    "Gününü seç",
    e(
      "main.ekran",
      ust("Alıcılara dön"),
      e(
        "div.iki-sutun",
        e("div.akis", baslik("Hangi gün açılsın?"), a.kutu, ozet),
        cocugu &&
          e(
            "section.akis",
            { "aria-labelledby": "yas-b" },
            e("h2", { id: "yas-b" }, "Ya da bir yaş çizgisi seç"),
            cocugu.dogumTarihi
              ? e("p.soluk", `${cocugu.ad} için girdiğin doğum tarihi: ${gunYaz(cocugu.dogumTarihi)}.`)
              : e("p", `Çizgiler şimdilik kapalı: “${cocugu.ad}” için doğum tarihi girilmemiş. `, dugme("Doğum tarihini gir", () => adimaGit("duzenle", cocugu.id, "#/kisiler"), "baglanti")),
            e("div.pervaz.yaslar", e("ul", yaslar.map((y) => e("li", y.b)))),
          ),
        e("div.eylemler", ileri),
      ),
    ),
  );
}

async function onay(s: Sayfa, is: Is, kisiler: Kisi[], okurlar: Okur[]) {
  const { m, d } = is;
  await oturumYukle(); // ad, gün ve kasa anahtarı taze olsun
  const ayar: EylemAyari = {
    mesajlar: {
      ag: d ? "Bağlantı kesildi. Değişikliğin bu ekranda duruyor, yeniden dene." : "Bağlantı kesildi. Mektubun bu cihazda duruyor, hiçbir şey kaybolmadı. Yeniden dene.",
      gecersiz: d ? "Değişiklik kaydedilemedi. Mühür basılmış olabilir, rafına bak." : "Bu mektup bu hâliyle gönderilemedi. Tarihi ve alıcıları gözden geçirip yeniden dene.",
      sinir: "Sınıra ulaştın: bir günde en çok 30, toplamda en çok 1000 mektup. Mektubun taslakta duruyor.",
      sunucu: d ? "Kaydedemedik. Değişikliğin bu ekranda duruyor, biraz sonra yeniden dene." : "Gönderemedik. Mektubun bu cihazda duruyor, biraz sonra yeniden dene.",
    },
  };
  const b = e("button.dugme.dugme-mum", { type: "button", click: () => calistir(b, () => yolla(is, okurlar), ayar) }, d ? "Değişikliği kaydet" : m.zarf ? "Yeniden dene" : "Gönder");
  // Seçilip sonra listeden kaldırılmış kişi sessizce düşmesin.
  const eksik = eksikVar(m, kisiler);
  b.disabled = eksik;

  s.goster(
    d ? "Değişikliği kaydet" : "Gönder",
    e(
      "main.ekran",
      ust("Tarihe dön"),
      e(
        "div.dar",
        baslik(d ? "Değişiklik kaydedilsin mi?" : "Göndermeye hazır mı?"),
        e("div.adres", okuyacakYaz(okurlar, kisiler), " ", e("strong", gunYaz(m.acilis!))),
        eksik && e("div.not.not-hata", e("p", e("strong", "Alıcılardan biri artık listende yok."), " Alıcıları yeniden seç."), dugme("Alıcıları seç", () => (is.degistir({ secilen: m.secilen.filter((x) => kisiler.some((k) => k.hedefId === x)) }), adimaGit("kime")), "baglanti")),
        !d && m.zarf && e("div.not", e("p", "Bu mektubu yollarken bağlantı kesilmişti. Yeniden deneyince aynı mektup gider, ikincisi oluşmaz.")),
        d
          ? e("p", e("strong", "Mührün saati değişmez."), " Süre ilk gönderdiğin andan sayılır. Mühür basılınca metin, tarih, alıcı değişmez, silinmez.")
          : e("p", e("strong", "5 saatin var."), " Bu sürede değiştirebilir ya da vazgeçebilirsin. Sonra mühür basılır: metin, tarih, alıcı değişmez, silinmez."),
        e("p", "Mühürden sonra günü gelene kadar sen de okuyamazsın.", okurlar.length > 1 && " Alıcı, mühürlü zarfı ve tarihini görecek; içini günü gelince okuyacak."),
        e("div.eylemler", b, dugme("Mektubu bir daha oku", () => adimaGit("kagit"), "baglanti")),
      ),
    ),
  );
}

async function yolla(is: Is, okurlar: Okur[]): Promise<void> {
  const { m, d } = is;
  if (!d && taslak.oku() !== m) return adimaGit("kagit"); // başka sekmede değişmiş: onaylanan metin bu değil
  const ilkKez = !m.zarf;
  if (!m.zarf) {
    const o = ben();
    const icerik = icerikOku({ metin: m.metin, imza: m.imza.trim() });
    if (!icerik) throw new Uyari("Mektup boş ya da çok uzun.");
    m.zarf = await zarfla({ mektupId: m.mektupId, yazanId: o.ben.id, yazanAd: o.ben.ad, acilis: m.acilis!, yazilis: d?.yazilis ?? o.kasa.bugun, okurlar }, icerik, o.kasa.kasaAcik);
    if (!d) taslak.yaz(m); // yollamadan önce: yanıt gelmeden sayfa kapanırsa aynı zarf denenebilsin
  }
  try {
    await gonder(d ? "/api/mektup/bekleyen/degistir" : "/api/mektup/gonder", { zarf: m.zarf });
  } catch (h) {
    if (!(h instanceof ApiHatasi) || h.kod !== "gecersiz") throw h;
    const kasada = !d && taslak.kasadaMi(await getir("/api/mektup/listele"), m.mektupId);
    // Yanıtsız kalmış bir denemenin yinelemesiyse kasadaki bu zarftır: gönderilmiş. Değilse bu zarf hiç kabul edilmeyecek
    // (gün, ad ya da kişi değişmiş, kimlik başka mektupta): sonraki deneme yeni kimlik ve yeni zarfla gider.
    if (!kasada || ilkKez) {
      m.zarf = undefined;
      if (!d) taslak.yaz(Object.assign(m, { mektupId: crypto.randomUUID() }));
      if (kasada) return yolla(is, okurlar);
      throw h;
    }
  }
  if (d) {
    taslak.duzenlemeyiTut(null);
    bekciKoy(null);
  } else if (taslak.oku() === m) taslak.sil(); // yollarken öteki sekmede yazılan silinmesin
  git(`#/mektup/${m.mektupId}`, true, d ? "" : "gonderildi");
}
