import type { BekleyenOzeti, MektupOzeti } from "../shared/rpc.ts";
import type { Kisi } from "../shared/iliski.ts";
import { gunYaz } from "../shared/metin.ts";
import { ben, getir, gonder, oturum, oturumYukle } from "./api.ts";
import { cihazUyarilari } from "./cihaz.ts";
import { baslik, dugme, e, ikon, muhur, pusula } from "./dom.ts";
import { donunceYenile, herSaniye, type Sayfa } from "./sayfa.ts";
import * as taslak from "./taslak.ts";
import { buyut, gunde, haber, ILISKI, kalanYaz, kasaSaati, kimeYaz, sayiYaz, sureYaz } from "./yazi.ts";

const RAF_YILI = 18; // rafta en az bu kadar yıl görünür

const kimden = (m: MektupOzeti) => (m.yazan === "kendim" ? "" : m.yazan === "diger" ? `${m.yazanAd} gönderdi` : ILISKI[m.yazan].den);

export async function raf(s: Sayfa) {
  // durum da tazelenir: "kurtarma istendi" uyarısı açık duran uygulamaya da ulaşsın.
  const [l, k] = await Promise.all([getir("/api/mektup/listele"), getir("/api/kisiler"), oturumYukle()]);
  taslak.uzlastir(l);
  const { bugun, bekleyenler, mektuplar } = l;
  const { kisiler } = k;
  const kilitli = mektuplar.filter((m) => m.durum === "kilitli").sort((a, b) => (a.acilis < b.acilis ? -1 : 1));
  const acilabilir = mektuplar.filter((m) => m.durum === "acilabilir");
  const acilmis = mektuplar.filter((m) => m.durum === "acildi").sort((a, b) => (a.acilis > b.acilis ? -1 : 1));
  const t = taslak.oku();

  s.goster(
    "Raf",
    e(
      "main.raf",
      e(
        "header.raf-ust",
        ...(mektuplar.length || bekleyenler.length ? [baslik("Rafım")] : [baslik("Raf henüz boş"), e("p.soluk", "İlk mektubunu yaz, günü gelene kadar burada beklesin.")]),
        e("nav.raf-araclar", { "aria-label": "Bildirimler ve diğer ekranlar" }, can(s, kilitli, acilabilir, bekleyenler), e("a.ikon-dugme", { href: "#/kisiler", "aria-label": "Kişilerim" }, ikon("kisiler")), e("a.ikon-dugme", { href: "#/ayarlar", "aria-label": "Ayarlar" }, ikon("ayarlar"))),
      ),
      e(
        "div.raf-kaydir",
        { tabindex: "0", role: "region", "aria-label": "Raf: altta bugün, yukarı doğru gelecek yıllar" },
        e(
          "div.pervaz",
          e(
            "section.bugun",
            { "aria-labelledby": "bugun" },
            e("h2.cizgi-ad", { id: "bugun" }, "Bugün"),
            acilabilir.map(acilabilirZarf),
            bekleyenler.map((b) => bekleyenZarf(s, b, kisiler, kasaSaati(l.simdi))),
            !mektuplar.length &&
              !bekleyenler.length &&
              e("div.bugun-bos", e("div.zarf-yeri", e("p.el", "İlk zarfın yeri"), e("p.kucuk.soluk", "Yukarı kaydırdıkça yıllar geçer. Mektubun, seçtiğin yılın çizgisinde bekler."))),
          ),
          yillar(bugun, kilitli, kisiler),
          acilmis.length > 0 &&
            e(
              "details.acilmislar",
              e("summary", `Açılmış mektuplar (${acilmis.length})`),
              e("ul.acilmis-liste", acilmis.map((m) => e("li", e("a", { href: `#/mektup/${m.mektupId}` }, e("strong", gunYaz(m.acilis)), e("span.kucuk.soluk", nasilYazilmis(m, kisiler)))))),
            ),
        ),
      ),
      e("div.raf-alt", e("a.dugme.dugme-genis", { href: "#/yaz" }, t.zarf ? "Yolda kalan mektubu gönder" : t.metin.trim() ? "Taslağa devam et" : "Mektup yaz")),
    ),
  );
  donunceYenile(s);
  // Yeni cihazın ekranı "rafın üstündeki çana bak" der: raf zaten açıksa uyarı kendiliğinden gelmeli.
  const uyari = () => JSON.stringify([oturum?.cihazlar.filter((c) => !c.onayli).map((c) => c.id), oturum?.kurtarmaBekliyor]);
  const once = uyari();
  herSaniye(
    s,
    async () => {
      if (document.hidden || document.querySelector("dialog[open]")) return;
      const degisti = await oturumYukle().then(() => uyari() !== once, () => false);
      if (degisti && !s.sinyal.aborted && !document.querySelector("dialog[open]")) s.yenile();
    },
    15_000,
  );
}

/** Rafın bütün haberleri tek yerde. Güvenlik uyarısı varsa kendiliğinden açık gelir: çanın arkasında kalmasın. */
function can(s: Sayfa, kilitli: MektupOzeti[], acilabilir: MektupOzeti[], bekleyen: BekleyenOzeti[]) {
  const [k, b] = [kilitli.length, bekleyen.length];
  const guvenlik = [...cihazUyarilari(s), ...(ben().kurtarmaBekliyor ? [kurtarmaUyarisi(s)] : [])];
  const satir = (ad: string, alt: string, href?: string) => e("li", href ? e("a", { href }, e("strong", ad), e("span.kucuk.soluk", alt)) : e("p", e("strong", ad), e("span.kucuk.soluk", alt)));
  const satirlar = [
    ...acilabilir.map((m) => satir(m.yazan === "kendim" ? "Kendine yazdığın mektubun günü geldi" : `${kimden(m)}, günü geldi`, `${gunde(m.yazilis)} yazıldı. Açmak için dokun.`, `#/mektup/${m.mektupId}`)),
    b > 0 && satir(`${buyut(sayiYaz(b))} mektup mührünü bekliyor`, "Mühür basılana kadar değiştirebilirsin.", b === 1 ? `#/mektup/${bekleyen[0]!.mektupId}` : undefined),
    k > 0 && satir(kilitli.every((m) => m.yazan !== "kendim") ? `Sana ${sayiYaz(k)} mektup var` : `${buyut(sayiYaz(k))} mektup günü bekliyor`, `${k === 1 ? "O gün" : "En yakını"} ${gunde(kilitli[0]!.acilis)} açılacak.`),
  ].filter((x) => x !== false);
  const yeni = guvenlik.length + acilabilir.length + b; // günü uzak olan mektup haber değil, sayılmaz
  const kapat = () => (kutu.open = false);
  const dugmesi = e("summary.ikon-dugme", { "aria-label": yeni ? `Bildirimler, ${yeni} yeni` : "Bildirimler" }, ikon("can"), yeni > 0 && e(`span.can-sayi${guvenlik.length ? ".can-acil" : ""}` as "span", { "aria-hidden": "true" }, yeni > 9 ? "9+" : String(yeni)));
  const kutu = e("details.can", { open: guvenlik.length > 0 }, dugmesi, e("div.can-kutu", e("h2", "Bildirimler"), guvenlik, satirlar.length ? e("ul", satirlar) : !guvenlik.length && e("p.soluk", "Yeni bir şey yok.")));
  document.addEventListener("pointerdown", (o) => kutu.contains(o.target as Node) || kapat(), { signal: s.sinyal });
  kutu.addEventListener("keydown", (o) => o.key === "Escape" && (kapat(), dugmesi.focus()));
  return kutu;
}

const acilabilirZarf = (m: MektupOzeti) =>
  m.yazan === "kendim"
    ? e("a.zarf.zarf-acilabilir", { href: `#/mektup/${m.mektupId}` }, e("span.zarf-tarih", haber("kendim", "", m.yazilis).slice(0, -1)), e("span.zarf-ac", "Aç"), muhur())
    : e(
        "a.zarf.zarf-gelen.zarf-acilabilir",
        { href: `#/mektup/${m.mektupId}` },
        e("span.zarf-tarih", kimden(m)),
        e("span.zarf-bilgi", `${gunde(m.yazilis)} yazıldı`),
        e("span.zarf-ac", "Günü geldi, aç"),
        muhur(),
      );

function bekleyenZarf(s: Sayfa, b: BekleyenOzeti, kisiler: Kisi[], simdi: () => number) {
  const bilgi = e("span.zarf-bilgi");
  const yaz = () => {
    const kalan = b.muhurMs - simdi();
    const yazi = `${kalan > 0 ? `Mühre ${sureYaz(kalan)} var` : "Mühür basılıyor"}. ${kimeYaz(b.okurlar, kisiler)}`;
    if (bilgi.textContent !== yazi) bilgi.textContent = yazi;
  };
  yaz();
  herSaniye(s, yaz);
  return e("a.zarf.zarf-bekliyor", { href: `#/mektup/${b.mektupId}` }, e("span.zarf-tarih", gunYaz(b.acilis)), bilgi, e("span.yumusak", { "aria-hidden": "true" }));
}

function yillar(bugun: string, kilitli: MektupOzeti[], kisiler: Kisi[]) {
  const buYil = Number(bugun.slice(0, 4));
  const yili = (m: MektupOzeti) => Number(m.acilis.slice(0, 4));
  const son = Math.max(buYil + RAF_YILI, ...kilitli.map(yili));
  const satirlar = [];
  for (let y = kilitli.some((m) => yili(m) === buYil) ? buYil : buYil + 1; y <= son; y++) {
    const buradakiler = kilitli.filter((m) => yili(m) === y);
    satirlar.push(e("li.yil", { "aria-hidden": buradakiler.length ? null : "true" }, e("span.cizgi-ad", String(y)), buradakiler.map((m) => kilitliZarf(bugun, m, kisiler))));
  }
  return e("ol.yillar", { "aria-label": "Günü bekleyen mektuplar" }, satirlar);
}

const kilitliZarf = (bugun: string, m: MektupOzeti, kisiler: Kisi[]) =>
  m.yazan === "kendim"
    ? e("div.zarf", e("span.zarf-tarih", gunYaz(m.acilis)), e("span.zarf-bilgi", `${kalanYaz(bugun, m.acilis)} kaldı. ${kimeYaz(m.okurlar ?? [], kisiler)}`), muhur())
    : e(
        "button.zarf.zarf-gelen",
        { type: "button", click: () => erken(m.acilis) },
        e("span.zarf-tarih", kimden(m)),
        e("span.zarf-bilgi", `${gunde(m.yazilis)} yazıldı. ${gunYaz(m.acilis)} günü açılacak, ${kalanYaz(bugun, m.acilis)} kaldı`),
        muhur(),
      );

const erken = (acilis: string) => pusula(`Bu mektup ${gunYaz(acilis)} tarihinde açılacak`, (_, kapat) => [dugme("Tamam", kapat)], muhur()).catch(() => {});

const nasilYazilmis = (m: MektupOzeti, kisiler: Kisi[]) =>
  m.yazan === "kendim" ? `${kimeYaz(m.okurlar ?? [], kisiler)} ${gunde(m.yazilis)} yazmıştın` : `${m.yazan === "diger" ? m.yazanAd : ILISKI[m.yazan].senin} ${gunde(m.yazilis)} yazmıştı`;

export const kurtarmaUyarisi = (s: Sayfa) =>
  e(
    "div.not.not-hata",
    e("p", e("strong", "Biri hesabın için e-postayla kurtarma istedi."), " Sen değilsen hemen iptal et."),
    dugme("Ben istemedim, iptal et", async () => (await gonder("/api/kurtarma/iptal", {}), await oturumYukle(), s.yenile()), "baglanti"),
  );
