// Ekran cümlelerinin ortak parçaları. Bildirim metinleri shared/metin.ts'te.
import type { Okur } from "../shared/bicim.ts";
import { cocuk, type Iliski, type Kisi } from "../shared/iliski.ts";
import { gunYaz, haberYaz, yildaYaz } from "../shared/metin.ts";
import { gunFarki } from "../shared/tarih.ts";

export const ILISKI: Record<Iliski, { ad: string; benim: string; senin: string; e: string; den: string }> = {
  es: { ad: "Eş", benim: "Eşim", senin: "Eşin", e: "eşine", den: "Eşinden" },
  cocuk: { ad: "Çocuk", benim: "Çocuğum", senin: "Çocuğun", e: "çocuğuna", den: "Çocuğundan" },
  kiz: { ad: "Kız", benim: "Kızım", senin: "Kızın", e: "kızına", den: "Kızından" },
  ogul: { ad: "Oğul", benim: "Oğlum", senin: "Oğlun", e: "oğluna", den: "Oğlundan" },
  anne: { ad: "Anne", benim: "Annem", senin: "Annen", e: "annene", den: "Annenden" },
  baba: { ad: "Baba", benim: "Babam", senin: "Baban", e: "babana", den: "Babandan" },
  diger: { ad: "Diğer", benim: "Diğer", senin: "Yakının", e: "yakınına", den: "Yakınından" },
};

const tirnak = (s: string) => s.replaceAll("'", "’");
/** 14 Nisan 2045’te */
export const gunde = (gun: string): string => tirnak(gunYaz(gun).replace(/\d+$/, yildaYaz(Number(gun.slice(0, 4)))));
export const haber = (...x: Parameters<typeof haberYaz>): string => tirnak(haberYaz(...x));

export const buyut = (s: string): string => s.charAt(0).toLocaleUpperCase("tr") + s.slice(1);
export const liste = (x: string[]): string => new Intl.ListFormat("tr").format(x);
export const sayiYaz = (n: number): string => ["sıfır", "bir", "iki", "üç", "dört", "beş", "altı", "yedi", "sekiz", "dokuz", "on"][n] ?? String(n);

/** "2 yıl 4 ay", bir aydan azsa "12 gün" */
export function kalanYaz(bugun: string, gun: string): string {
  const [y1, a1, g1] = bugun.split("-").map(Number) as [number, number, number];
  const [y2, a2, g2] = gun.split("-").map(Number) as [number, number, number];
  const ay = (y2 - y1) * 12 + a2 - a1 - (g2 < g1 ? 1 : 0);
  if (ay < 1) return `${gunFarki(bugun, gun)} gün`;
  const yil = Math.floor(ay / 12);
  return [yil && `${yil} yıl`, ay % 12 && `${ay % 12} ay`].filter(Boolean).join(" ");
}

/** "3 saat 12 dakika" */
export function sureYaz(ms: number): string {
  if (ms < 60_000) return `${Math.max(1, Math.ceil(ms / 1000))} saniye`;
  const dk = Math.ceil(ms / 60_000);
  return [dk >= 60 && `${Math.floor(dk / 60)} saat`, dk % 60 && `${dk % 60} dakika`].filter(Boolean).join(" ");
}

/** Yazanın kendisi hep okurdur; başkasına da yazdıysa yalnızca haber istediğinde söylenir. */
const kendineMi = (okurlar: Okur[]) => okurlar.length === 1 || okurlar.some((o) => o.yazan === "kendim" && o.bildir);
/** Okur listesi kimliğe göre sıralıdır (rastgele görünür); ekranda kişi listesi sırası, eş en sonda. */
const digerleri = (okurlar: Okur[], kisiler: Kisi[]) =>
  okurlar
    .filter((o) => o.yazan !== "kendim")
    .map((o) => ({ o, sira: o.yazan === "es" ? Infinity : kisiler.findIndex((k) => k.hedefId === o.kimlik), kisi: kisiler.find((k) => k.hedefId === o.kimlik) }))
    .sort((a, b) => (a.sira < b.sira ? -1 : 1));

/** "Çocuğuna ve eşine" */
export function kimeYaz(okurlar: Okur[], kisiler: Kisi[]): string {
  const kime = digerleri(okurlar, kisiler).map(({ o, kisi }) =>
    // Listeden kaldırılmış kişi: elde yalnızca yazanın ona göre rolü var.
    kisi ? (kisi.iliski === "diger" ? `${kisi.ad} adlı kişiye` : ILISKI[kisi.iliski].e) : o.yazan === "es" ? "eşine" : o.yazan === "anne" || o.yazan === "baba" ? "çocuğuna" : "bir yakınına",
  );
  const tekrarsiz = [...new Set(kime)].map((k) => (k === "çocuğuna" && kime.filter((x) => x === k).length > 1 ? "çocuklarına" : k));
  return buyut(liste([...(kendineMi(okurlar) ? ["kendine"] : []), ...tekrarsiz]));
}

export const okurAdlari = (okurlar: Okur[], kisiler: Kisi[]): string[] => digerleri(okurlar, kisiler).map(({ kisi }) => kisi?.ad ?? "listenden kaldırdığın biri");

/** "Deneme ve sen okuyacaksınız" */
export function okuyacakYaz(okurlar: Okur[], kisiler: Kisi[]): string {
  const adlar = okurAdlari(okurlar, kisiler);
  if (!adlar.length) return "Yalnızca sen okuyacaksın";
  return kendineMi(okurlar) ? `${buyut(liste([...adlar, "sen"]))} okuyacaksınız` : `${buyut(liste(adlar))} okuyacak`;
}

export const cocuklar = (kisiler: Kisi[]): Kisi[] => kisiler.filter((k) => cocuk(k.iliski));

/** Kasanın saatini cihaz saatine bakmadan yürütür. */
export function kasaSaati(simdi: number): () => number {
  const t = performance.now();
  return () => simdi + performance.now() - t;
}

/** Okunan metinden yalnızca jeton alınır, içindeki adrese gidilmez. */
export const jetonBul = (metin: string): string | null => metin.match(/#\/esles\/([A-Za-z0-9_-]{43})$/)?.[1] ?? null;
