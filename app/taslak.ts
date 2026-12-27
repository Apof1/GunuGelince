// Yazılmakta olan mektup. Yeni mektup bu cihazda (localStorage, hesaba bağlı) durur; bekleyen mektubun metni yalnızca bellekte.
import type { Zarf } from "../shared/bicim.ts";
import type { Liste } from "../shared/rpc.ts";
import { ben } from "./api.ts";

export interface Mektup {
  mektupId: string;
  metin: string;
  imza: string;
  kendime: boolean;
  secilen: string[]; // Kisi.hedefId
  acilis: string | null;
  zarf?: Zarf; // yollandı ama yanıtı gelmedi: yeniden denemede AYNISI gider. Metin değişince düşer.
  vazgeciliyor?: true; // kasadaki bekleyenin kopyası: vazgeçme tamamlanmadıysa kasadaki geçerli
}
export interface Duzenleme {
  uyeId: string;
  mektup: Mektup;
  yazilis: string;
  muhurMs: number;
  kirli: boolean; // kaydedilmemiş değişiklik var
}

const yeni = (): Mektup => ({ mektupId: crypto.randomUUID(), metin: "", imza: "", kendime: false, secilen: [], acilis: null });
const anahtar = () => `taslak:${ben().ben.id}`;

/** Bu sekmenin son gördüğü taslak. Tek doğru depodur: `ham` depodakiyle aynı değilse başka sekme değiştirmiştir. */
let acik: { uyeId: string; mektup: Mektup; ham: string | null; askida: boolean } | null = null; // askida: depo boşalmış, burada yazılan bekletiliyor
let duzenleme: Duzenleme | null = null;
let muhurSayaci: ReturnType<typeof setTimeout> | undefined;

function depodaki(): string | null {
  try {
    return localStorage.getItem(anahtar());
  } catch {
    return acik?.ham ?? null; // depo kapalı: taslak sayfa açıkken bellekte durur
  }
}

export function oku(): Mektup {
  const uyeId = ben().ben.id;
  const ham = depodaki();
  if (acik?.uyeId === uyeId && (acik.askida || acik.ham === ham)) return acik.mektup;
  let mektup = yeni();
  try {
    mektup = { ...mektup, ...JSON.parse(ham ?? "{}") };
  } catch {} // bozuk kayıt: boş taslakla başla
  acik = { uyeId, mektup, ham, askida: false };
  return mektup;
}

/** false: saklanmadı. Başka sekmenin yazdığının ya da sildiğinin üstüne asla yazmaz, main.ts'e haber verir. */
export function yaz(m: Mektup): boolean {
  if (acik?.uyeId !== ben().ben.id) oku();
  const a = acik!;
  a.mektup = m;
  const ham = depodaki();
  if (ham !== a.ham) {
    a.askida = ham === null;
    dispatchEvent(new Event(a.askida ? "taslak-silinmis" : "taslak-degismis"));
    return false;
  }
  try {
    const s = JSON.stringify(m);
    localStorage.setItem(anahtar(), s);
    a.ham = s;
    return true;
  } catch {
    return false;
  }
}

export function sil(uyeId = ben().ben.id): void {
  acik = null;
  try {
    localStorage.removeItem(`taslak:${uyeId}`);
  } catch {}
}

/** Başka sekme değiştirmiş, bu ekran eski. Zarf varsa öteki sekme şu an yolluyor: sonucu beklenir. */
export function eskidi(): boolean {
  const ham = depodaki();
  return !!acik && !acik.askida && ham !== acik.ham && !ham?.includes('"zarf":');
}

/** Oturum hâlâ açıkmış: eski taslak öteki sekmede gönderilmiş ya da silinmiş, burada yazılan yeni bir mektuptur. */
export function yenidenSakla(): void {
  if (!acik?.askida) return;
  acik.askida = false;
  acik.ham = null;
  yaz(Object.assign(acik.mektup, { mektupId: crypto.randomUUID(), zarf: undefined }));
}

export const kasadaMi = (l: Liste, mektupId: string): boolean => [...l.bekleyenler, ...l.mektuplar].some((m) => m.mektupId === mektupId);

/** Taslaktaki mektup kasaya ulaşmış mı? Ulaştıysa taslağı siler. Kimlik kasada ama zarf bu taslağın değilse metin yeni kimlikle durur. */
export function uzlastir(l: Liste): boolean {
  const m = oku();
  if (!kasadaMi(l, m.mektupId)) return false;
  const buMektup = !!m.zarf || !!m.vazgeciliyor;
  buMektup ? sil() : yaz(Object.assign(m, { mektupId: crypto.randomUUID() }));
  return buMektup;
}

export const duzenlenen = (mektupId: string): Duzenleme | null => (duzenleme?.mektup.mektupId === mektupId && duzenleme.uyeId === ben().ben.id ? duzenleme : null);
/** Mühür anında metin bellekten de silinir: yazan artık okuyamamalı. */
export function duzenlemeyiTut(d: Duzenleme | null, kalanMs = 0): void {
  clearTimeout(muhurSayaci);
  duzenleme = d;
  if (d)
    muhurSayaci = setTimeout(() => {
      duzenleme = null;
      dispatchEvent(new Event("muhurlendi"));
    }, kalanMs);
}

/** Çıkışta: depoda ve bellekte metin kalmaz. Oturum çoktan düşmüş olabilir, o yüzden kimlik dışarıdan gelir. */
export function hepsiniSil(uyeId: string): void {
  sil(uyeId);
  duzenlemeyiTut(null);
}
