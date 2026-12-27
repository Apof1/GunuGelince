// Ekranların main.ts'ten gördüğü yüz ve gezinme.
export interface Sayfa {
  param: string; // #/yaz/<param>
  adim: string; // aynı adresin alt ekranı; history.state'te durur ki geri tuşu çalışsın
  veri: string; // alt ekranın kimliği (kişi gibi)
  sinyal: AbortSignal; // ekrandan çıkınca kesilir: sayaç, yoklama, kamera
  goster(ad: string, ekran: HTMLElement): void;
  yenile(): void;
}
export type Ekran = (s: Sayfa) => unknown;

const ciz = () => dispatchEvent(new PopStateEvent("popstate"));

export function git(adres: string, yerine = false, adim = ""): void {
  history[yerine ? "replaceState" : "pushState"](adim ? { adim } : null, "", adres);
  ciz();
}
export function adimaGit(adim: string, veri = "", adres = location.hash): void {
  history.pushState({ adim, veri }, "", adres || "#/");
  ciz();
}

/** Ekrandan çıkmadan önce sorar; false dönerse ekranda kalınır (adresi geri koymak bekçinin işi). */
export type Bekci = (ad: string, param: string) => boolean | Promise<boolean>;
export let bekci: Bekci | null = null;
export const bekciKoy = (b: Bekci | null) => void (bekci = b);

/** Uygulama arkada kaldıysa sayaçlar ve liste eskimiştir. */
export function donunceYenile(s: Sayfa, is: () => void = s.yenile): void {
  let gizlendi = 0;
  document.addEventListener("visibilitychange", () => (document.hidden ? (gizlendi = Date.now()) : gizlendi && Date.now() - gizlendi > 30_000 && is()), { signal: s.sinyal });
}

export function herSaniye(s: Sayfa, is: () => void, ms = 1000): () => void {
  if (s.sinyal.aborted) return () => {};
  const t = setInterval(is, ms);
  const dur = () => clearInterval(t);
  s.sinyal.addEventListener("abort", dur);
  return dur;
}
