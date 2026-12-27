// Mektup zarfı, biçim v1. Kural kitabı: docs/BICIM.md. Buradaki bir değişiklik eski mektupları açılmaz yapar.
import { gecerliGun } from "./tarih.ts";

export const SURUM = 1;
// Bu sınırlar yalnızca BÜYÜTÜLEBİLİR: küçültülürse eski mektuplar okunmaz.
export const EN_UZUN_METIN = 20_000; // karakter (JS string uzunluğu)
export const EN_UZUN_IMZA = 60;
export const EN_UZUN_AD = 60;
export const EN_BUYUK_SIFRE_BAYT = 100_000; // 20.000 karakter en kötü 80 KB UTF-8 + JSON kaçışları
export const EN_UZAK_YIL = 100;
export const FOTO_KENAR = 256;
export const EN_BUYUK_FOTO = 60_000; // base64 karakter, 45 KB
export const EN_COK_OKUR = 20;
export const BEKLEME_MS = 5 * 3_600_000; // gönderildikten sonra değiştirilebilen süre

/** Yazan, okuyana göre kim: "Babanız size..." cümlesi bundan kurulur. */
export const ROLLER = ["kendim", "es", "anne", "baba", "cocuk", "kiz", "ogul", "diger"] as const;
export type Rol = (typeof ROLLER)[number];

export interface Okur {
  kimlik: string; // hesap kimliği ya da "ileride katılacak kişi" kaydının kimliği (UUID)
  yazan: Rol; // yazan bu okurun nesi
  bildir: boolean; // günü gelince bildirim gitsin mi
}

/** Şifrenin içine mühürlenen (AAD) bilgiler. */
export interface Baglam {
  v: 1;
  mektupId: string; // UUID, küçük harf
  yazanId: string; // UUID, küçük harf
  yazanAd: string; // yazıldığı andaki görünen ad
  acilis: string; // YYYY-MM-DD, Europe/Istanbul günü
  yazilis: string; // YYYY-MM-DD, "gönder" denen gün
  okurlar: Okur[]; // kimliğe göre artan sıralı, tekrarsız; yazanın kendisi "kendim" olarak hep içinde
  anahtarNo: string; // kasanın açık anahtarının özeti, 16 hex
}

/** Saklanan ve yedeklenen her şey. Baytlar base64url (dolgusuz). */
export interface Zarf extends Baglam {
  kasaAcik: string; // 65 bayt, sıkıştırılmamış P-256 noktası
  epk: string; // 65 bayt, bu mektuba özel tek kullanımlık açık anahtar
  iv: string; // 12 bayt
  sifre: string; // AES-256-GCM şifreli metin + 16 bayt etiket
}

/** Şifrenin içindeki düz metin: UTF-8 JSON. */
export interface Icerik {
  metin: string;
  imza: string; // "Baban" gibi, boş olabilir
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const B64U = /^[A-Za-z0-9_-]+$/;
export const uuidMi = (x: unknown): x is string => typeof x === "string" && UUID.test(x);

// Hesap kimliği UUID sürüm 4, "ileride katılacak kişi" kaydının kimliği sürüm 8 (özel kullanım):
// kasa ikisini durum tutmadan ayırır, biri öbürünün yerine geçirilemez.
export const yerMi = (kimlik: string): boolean => kimlik[14] === "8";
export const yeniYerKimligi = (): string => crypto.randomUUID().replace(/^(.{14})4/, "$18");

export function b64u(bayt: Uint8Array): string {
  let s = "";
  for (const b of bayt) s += String.fromCharCode(b);
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** Bozuk girdide hata fırlatır; aynı baytların tek yazımını kabul eder. */
export function b64uCoz(s: string): Uint8Array<ArrayBuffer> {
  if (!B64U.test(s)) throw new Error("base64url bozuk");
  const ham = atob(s.replaceAll("-", "+").replaceAll("_", "/"));
  const bayt = Uint8Array.from(ham, (c) => c.charCodeAt(0));
  if (b64u(bayt) !== s) throw new Error("base64url bozuk");
  return bayt;
}

/** Görünen ad: NFC, kırpılmış, görünmez karakterlerden arınmış (eşleşme ekranında boş ya da başkasının adı gibi görünmesin). Ad e-postaya da girer: adres gibi görünemez. */
export function adOku(x: unknown): string | null {
  if (typeof x !== "string") return null;
  const ad = x.replace(/\p{Default_Ignorable_Code_Point}/gu, "").normalize("NFC").trim();
  return /[\p{L}\p{N}]/u.test(ad) && ad.length <= EN_UZUN_AD && !/[\p{Cc}\p{Cn}\p{Co}\p{Zl}\p{Zp}\/:@<>]/u.test(ad) ? ad : null;
}

/** AAD: ad base64url'dir, diğer alanlar sabit biçimlidir; "|" "," ":" karışmaz. */
export const aad = (b: Baglam): Uint8Array<ArrayBuffer> =>
  new TextEncoder().encode(
    [
      "gunu-gelince",
      `v${b.v}`,
      b.mektupId,
      b.yazanId,
      b64u(new TextEncoder().encode(b.yazanAd)),
      b.acilis,
      b.yazilis,
      b.anahtarNo,
      b.okurlar.map((o) => `${o.kimlik}:${o.yazan}:${o.bildir ? 1 : 0}`).join(","),
    ].join("|"),
  );

function okurlarOku(x: unknown, yazanId: string): Okur[] | null {
  if (!Array.isArray(x) || x.length < 1 || x.length > EN_COK_OKUR) return null;
  const cikti: Okur[] = [];
  for (const o of x as Record<string, unknown>[]) {
    if (typeof o !== "object" || o === null || !uuidMi(o.kimlik) || typeof o.bildir !== "boolean" || !ROLLER.includes(o.yazan as Rol)) return null;
    if ((o.yazan === "kendim") !== (o.kimlik === yazanId)) return null;
    if (cikti.length && cikti.at(-1)!.kimlik >= o.kimlik) return null; // sıralı ve tekrarsız
    cikti.push({ kimlik: o.kimlik, yazan: o.yazan as Rol, bildir: o.bildir });
  }
  return cikti.some((o) => o.yazan === "kendim") ? cikti : null;
}

const uzunluk = (s: unknown, n: number) => {
  try {
    return typeof s === "string" && b64uCoz(s).length === n;
  } catch {
    return false;
  }
};

/** Dışarıdan gelen zarfı denetler. Yalnızca bilinen alanları taşır, biri bile uymazsa null. */
export function zarfOku(x: unknown): Zarf | null {
  if (typeof x !== "object" || x === null) return null;
  const z = x as Record<string, unknown>;
  if (z.v !== SURUM || !uuidMi(z.mektupId) || !uuidMi(z.yazanId)) return null;
  // Ad kuralı (adOku) burada bilerek yok: kural ileride değişirse eski mektuplar bozuk sayılmasın. Yazarken web ve kasa denetler.
  if (typeof z.yazanAd !== "string" || !z.yazanAd || z.yazanAd.length > 200) return null;
  if (!gecerliGun(z.acilis) || !gecerliGun(z.yazilis)) return null;
  if (typeof z.anahtarNo !== "string" || !/^[0-9a-f]{16}$/.test(z.anahtarNo)) return null;
  if (!uzunluk(z.kasaAcik, 65) || !uzunluk(z.epk, 65) || !uzunluk(z.iv, 12)) return null;
  if (typeof z.sifre !== "string" || z.sifre.length > EN_BUYUK_SIFRE_BAYT * 1.4 || !B64U.test(z.sifre)) return null;
  const { mektupId, yazanId, yazanAd, acilis, yazilis, anahtarNo } = z;
  const okurlar = okurlarOku(z.okurlar, yazanId);
  if (!okurlar) return null;
  return { v: 1, mektupId, yazanId, yazanAd, acilis, yazilis, okurlar, anahtarNo, kasaAcik: z.kasaAcik as string, epk: z.epk as string, iv: z.iv as string, sifre: z.sifre };
}

/** Çözülmüş düz metni denetler. */
export function icerikOku(x: unknown): Icerik | null {
  if (typeof x !== "object" || x === null) return null;
  const { metin, imza } = x as Record<string, unknown>;
  if (typeof metin !== "string" || !metin.trim() || metin.length > EN_UZUN_METIN) return null;
  if (typeof imza !== "string" || imza.length > EN_UZUN_IMZA) return null;
  return { metin, imza };
}
