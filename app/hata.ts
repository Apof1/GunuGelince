import type { HataKodu } from "../shared/api.ts";

const MESAJLAR: Record<HataKodu | "ag", string> = {
  ag: "Bağlantı kurulamadı. İnternetini kontrol edip yeniden dene.",
  gecersiz: "Bu bilgi kabul edilmedi. Kontrol edip yeniden dene.",
  "giris-gerekli": "Oturumun kapandı. Yeniden giriş yap.",
  "yeniden-dogrula": "Devam etmek için sen olduğunu doğrulaman gerekiyor.",
  "bot-onayi": "Robot olmadığını doğrulayamadık. Yeniden dene; olmazsa uygulamayı kapatıp aç. Reklam engelleyicin varsa bu site için kapat.",
  "cihaz-onayi": "Bu cihaz henüz onaylanmadı.",
  bulunamadi: "Aradığını bulamadık. Süresi geçmiş olabilir.",
  erken: "Bunun için henüz erken.",
  sinir: "Hesabının sınırına ulaştın.",
  "cok-buyuk": "Bu metin çok uzun.",
  "cok-sik": "Çok sık denedin. Bir dakika bekleyip yeniden dene.",
  sunucu: "Bizden kaynaklanan bir sorun oldu. Biraz sonra yeniden dene.",
};

export class ApiHatasi extends Error {
  kod: HataKodu | "ag";
  constructor(kod: HataKodu | "ag") {
    super(MESAJLAR[kod] ?? MESAJLAR.sunucu);
    this.kod = kod;
  }
}
/** Mesajı olduğu gibi ekranda söylenir. */
export class Uyari extends Error {}
/** Kullanıcı kendi isteğiyle durdu: söylenecek bir şey yok. */
export class Vazgecildi extends Error {}
