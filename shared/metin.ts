// Ekranda, bildirimde ve e-postada ortak kullanılan yazılar.
import type { Rol } from "./bicim.ts";

export const UYGULAMA_ADI = "Günü Gelince"; // tek değişecek yer: app/public içindeki %AD% derlemede bununla dolar

const AYLAR = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];

/** "2026-12-25" -> "25 Aralık 2026" */
export function gunYaz(gun: string): string {
  const [y, a, g] = gun.split("-").map(Number) as [number, number, number];
  return `${g} ${AYLAR[a - 1]} ${y}`;
}

/** Yılın okunuşuna uyan bulunma eki: 2026'da, 2027'de, 2033'te, 2040'ta. */
export function yildaYaz(yil: number): string {
  const birler = ["", "de", "de", "te", "te", "te", "da", "de", "de", "da"];
  const onlar = ["", "da", "de", "da", "ta", "de", "ta", "te", "de", "da"];
  const ek = birler[yil % 10] || onlar[Math.floor(yil / 10) % 10] || "de"; // yüz, bin
  return `${yil}'${ek}`;
}

const gundeYaz = (gun: string) => {
  const yil = Number(gun.slice(0, 4));
  return gunYaz(gun).replace(/\d+$/, yildaYaz(yil));
};

const KIM: Partial<Record<Rol, string>> = { es: "Eşiniz", anne: "Anneniz", baba: "Babanız", cocuk: "Çocuğunuz", kiz: "Kızınız", ogul: "Oğlunuz" };

/** Bildirimin, e-postanın ve açılış ekranının cümlesi. rol: yazan, okuyanın nesi. Mektuptan tek kelime içermez. */
export function haberYaz(rol: Rol, yazanAd: string, yazilis: string, adet = 1): string {
  const sayi = adet === 1 ? "bir" : String(adet);
  if (rol === "kendim") return `${yazilis.slice(0, 4)} yılından ${sayi} mesajınız var.`;
  if (rol === "anne" || rol === "baba") return `${KIM[rol]} size ${gundeYaz(yazilis)} ${sayi} mesaj gönderdi.`;
  // Ad tek başına özne olmaz: adını "Eşiniz" yapan biri gerçek eş gibi görünmesin; addaki tırnak da cümleyi bölemesin.
  return `${KIM[rol] ?? `Yakınınız “${yazanAd.replace(/[“”„‟«»"]/g, "'")}”`} bugüne ${gundeYaz(yazilis)} ${sayi} not bırakmış.`;
}

/** 7. ve 30. gün hatırlatması. */
export const hatirlatmaYaz = (yazilis: string): string => `${gundeYaz(yazilis)} size bırakılan mesaj hâlâ okunmayı bekliyor.`;
