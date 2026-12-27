// Küçük DOM yardımcısı. Metin her zaman metin düğümü olur, HTML hiç ayrıştırılmaz.
import { ApiHatasi, Uyari, Vazgecildi } from "./hata.ts";
import type { HataKodu } from "../shared/api.ts";

type Cocuk = Node | string | false | null | undefined | Cocuk[];
type Ozellikler = Record<string, string | boolean | null | undefined | ((o: any) => void)>;
type Ad<T extends string> = T extends `${infer K}.${string}` ? K : T;
type Dugum<T extends string> = Ad<T> extends keyof HTMLElementTagNameMap ? HTMLElementTagNameMap[Ad<T>] : HTMLElement;

/** e("p.soluk.kucuk", { id: "x" }, "yazı", dugum) */
export function e<T extends string>(tanim: T, ...x: [Ozellikler, ...Cocuk[]] | Cocuk[]): Dugum<T> {
  const [etiket, ...siniflar] = tanim.split(".");
  const el = document.createElement(etiket!);
  if (siniflar.length) el.className = siniflar.join(" ");
  const ilk = x[0];
  if (ilk && Object.getPrototypeOf(ilk) === Object.prototype) {
    for (const [ad, d] of Object.entries(x.shift() as Ozellikler)) {
      if (typeof d === "function") el.addEventListener(ad, d);
      else if (ad === "value") (el as HTMLInputElement).value = d as string;
      else if (typeof d === "boolean") el.toggleAttribute(ad, d);
      else if (d != null) el.setAttribute(ad, d);
    }
  }
  el.append(...duz(x as Cocuk[]));
  return el as Dugum<T>;
}
const duz = (x: Cocuk[]): (Node | string)[] => (x.flat(9) as Cocuk[]).filter((c): c is Node | string => !!c);

const SVG = "http://www.w3.org/2000/svg";
export function svg(kutu: string, sinif: string, ...yollar: string[]): SVGElement {
  const s = document.createElementNS(SVG, "svg");
  s.setAttribute("viewBox", kutu);
  s.setAttribute("class", sinif);
  s.setAttribute("aria-hidden", "true");
  for (const d of yollar) s.appendChild(document.createElementNS(SVG, "path")).setAttribute("d", d);
  return s;
}
const IKONLAR = {
  geri: ["M15 5l-7 7 7 7"],
  kisiler: ["M9 11a3.500 3.500 0 100-7 3.500 3.500 0 000 7z", "M2.500 20c.5-4 3-6 6.500-6s6 2 6.500 6", "M16 4.500a3.300 3.300 0 010 6.300", "M18 14.500c2 .8 3.200 2.600 3.500 5.500"],
  ayarlar: ["M4 7h9", "M17 7h3", "M4 17h3", "M11 17h9", "M15 4.500v5", "M9 14.500v5"],
  can: ["M6 16.500V11a6 6 0 0112 0v5.500l1.500 2h-15z", "M10 21.500h4"],
  paylas: ["M12 15V3", "M8 6.500 12 3l4 3.500", "M7 10H5v11h14V10h-2"],
  ekle: ["M4 4h16v16H4z", "M12 8.500v7", "M8.500 12h7"],
};
export const ikon = (ad: keyof typeof IKONLAR) => svg("0 0 24 24", "ikon", ...IKONLAR[ad]);

export const baslik = (yazi: string, sinif = "") => e(`h1${sinif}` as "h1", { tabindex: "-1" }, yazi);
export const muhur = () => e("span.muhur", { "aria-hidden": "true" });

/** Üst çubuk. nereye boşsa bir önceki adıma döner. */
export const ust = (etiket: string, nereye?: string, ...sag: Node[]) =>
  e(
    "header.ust",
    nereye ? e("a.ikon-dugme", { href: nereye, "aria-label": etiket }, ikon("geri")) : e("button.ikon-dugme", { type: "button", "aria-label": etiket, click: () => history.back() }, ikon("geri")),
    sag,
  );
export const RAFA = ["Rafa dön", "#/raf"] as const;

let sira = 0;
export interface Alan<G extends HTMLElement = HTMLInputElement> {
  kutu: HTMLElement;
  girdi: G;
  hata(mesaj: string | null): void;
}
/** Etiket + girdi + altındaki hata. */
export function alan<G extends HTMLInputElement | HTMLSelectElement = HTMLInputElement>(etiket: string, girdi: G, not?: string): Alan<G> {
  const id = (girdi.id = `a${++sira}`);
  const hata = e("p.alan-hata", { id: `${id}h`, hidden: true });
  const aciklama = not && e("p.kucuk.soluk", { id: `${id}n` }, not);
  girdi.setAttribute("aria-describedby", `${not ? `${id}n ` : ""}${id}h`);
  const kutu = e("div.alan", e("label", { for: id }, etiket), girdi, aciklama, hata);
  const goster = (mesaj: string | null) => {
    kutu.classList.toggle("hatali", !!mesaj);
    hata.hidden = !mesaj;
    hata.textContent = mesaj;
    girdi.setAttribute("aria-invalid", String(!!mesaj));
    if (mesaj) girdi.focus();
  };
  girdi.addEventListener("input", () => goster(null));
  return { kutu, girdi, hata: goster };
}

export const secim = (secenekler: [string, string][], secili = "") => {
  const s = e("select", secenekler.map(([deger, yazi]) => e("option", { value: deger }, yazi)));
  s.value = secili;
  return s;
};

export type Mesajlar = Partial<Record<HataKodu | "ag", string>>;

export interface EylemAyari {
  mesajlar?: Mesajlar;
  /** "gecersiz" ve Uyari bu alanın altında söylenir. */
  alan?: Alan<any>;
  /** Aynı yazılı düğmelerden hangisi olduğu, ekran okuyucu için: "Düzenle: Umut". */
  neyi?: string;
}

/** Düğmenin işini yürütür: beklerken kilitler, hatayı sade cümleyle yanında söyler. */
export async function calistir(dugme: HTMLButtonElement, is: () => unknown, { mesajlar = {}, alan }: EylemAyari = {}): Promise<void> {
  if (dugme.getAttribute("aria-busy")) return;
  const bekle = (evet: boolean) => {
    dugme.classList.toggle("yukleniyor-dugme", evet);
    evet ? dugme.setAttribute("aria-busy", "true") : dugme.removeAttribute("aria-busy");
  };
  const grup = dugme.closest(".eylemler, .yan-yana, .ust") ?? dugme;
  grup.parentElement?.querySelector(":scope > .eylem-hatasi")?.remove();
  alan?.hata(null);
  bekle(true);
  try {
    await is();
  } catch (h) {
    if (h instanceof Vazgecildi) return;
    const mesaj = h instanceof ApiHatasi ? (mesajlar[h.kod] ?? h.message) : h instanceof Uyari ? h.message : "Beklenmeyen bir sorun oldu. Yeniden dene.";
    if (alan && (h instanceof Uyari || (h instanceof ApiHatasi && h.kod === "gecersiz"))) return alan.hata(mesaj);
    const not = e("div.not.not-hata.eylem-hatasi", { role: "alert" }, e("p", mesaj));
    grup.classList.contains("ust") ? grup.after(not) : grup.before(not);
  } finally {
    bekle(false);
  }
}

/** Sınıfı verilen, işi olan düğme. */
export const dugme = (yazi: string, is: () => unknown, sinif = "dugme", ayar?: EylemAyari) => {
  const d = e("button", { type: "button", class: sinif, "aria-label": ayar?.neyi && `${yazi}: ${ayar.neyi}`, click: () => calistir(d, is, ayar) }, yazi);
  return d;
};

/** Gönderilince (düğme ya da Enter) işi yürüten form. */
export function form(sinif: string, gonderYazisi: string, is: () => unknown, icerik: Cocuk[], ayar: EylemAyari = {}, ...yaninda: Cocuk[]) {
  const d = e("button.dugme", { type: "submit" }, gonderYazisi);
  return e(
    "form",
    {
      class: sinif,
      novalidate: true,
      submit(o: SubmitEvent) {
        o.preventDefault();
        void calistir(d, is, ayar);
      },
    },
    icerik,
    e("div.eylemler", d, yaninda),
  );
}

/** Pusula: kapanınca Vazgecildi ile reddedilir, bitir() ile sonuçlanır. */
export function pusula<T>(ad: string, icerik: (bitir: (x: T) => void, kapat: () => void) => Cocuk[], ustte: Cocuk = null): Promise<T> {
  return new Promise((coz, reddet) => {
    const id = `p${++sira}`;
    const d: HTMLDialogElement = e("dialog.pusula", { "aria-labelledby": id, close: () => (d.remove(), reddet(new Vazgecildi())) });
    d.append(
      ...duz([ustte, e("h2", { id }, ad)]),
      ...duz(icerik((x) => (coz(x), d.close()), () => d.close())),
    );
    document.body.append(d);
    d.showModal();
  });
}
