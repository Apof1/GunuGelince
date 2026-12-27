// web Worker'ının kasa Worker'ında çağırabildiği HER ŞEY.
// Mühürlenmiş mektup için sil, güncelle, tarih ya da alıcı değiştir, dışa aktar bilerek yok.
import type { Icerik, Okur, Rol } from "./bicim.ts";

/** Gönderildi, mühür henüz basılmadı. Yalnızca yazana gösterilir. */
export interface BekleyenOzeti {
  mektupId: string;
  acilis: string;
  okurlar: Okur[];
  muhurMs: number; // mührün basılacağı an
}

/** Mühür basılmış mektubun zarfı. İçerikten, uzunluğundan hiçbir ipucu taşımaz. */
export interface MektupOzeti {
  mektupId: string;
  durum: "kilitli" | "acilabilir" | "acildi"; // "acildi": bu okur açmış. "kilitli": mühürlü zarf, yazan da okurlar da görür
  acilis: string;
  yazilis: string;
  yazan: Rol; // yazan, listeyi isteyenin nesi
  yazanAd: string;
  okurlar: Okur[] | null; // yalnızca yazana döner, diğer okurlara null
}

export interface Liste {
  bugun: string;
  simdi: number; // kasanın saati (ms); geri sayım bununla yapılır
  bekleyenler: BekleyenOzeti[];
  mektuplar: MektupOzeti[];
}

export type AcSonucu = { tamam: true; icerik: Icerik; acilis: string; yazilis: string; yazan: Rol; yazanAd: string } | { tamam: false };
export type GonderSonucu = { tamam: true; muhurMs: number } | { tamam: false; hata: "gecersiz" | "sinir" | "tekrar-dene" };
export type BekleyenIcerik = { tamam: true; icerik: Icerik; acilis: string; yazilis: string; okurlar: Okur[]; muhurMs: number } | { tamam: false };

/** entrypoint: KasaKapisi. Kimlikler (yazanId, uyeId) her zaman oturumdan gelir. */
export interface KasaRpc {
  acikAnahtar(): Promise<{ kasaAcik: string; bugun: string }>;
  /** 5 saatlik beklemeyi başlatır. zarf dışarıdan gelir, kasa yeniden denetler. */
  gonder(yazanId: string, zarf: unknown): Promise<GonderSonucu>;
  listele(uyeId: string): Promise<Liste>;
  /** Erken, yok, okuru değil, bozuk: hepsi aynı { tamam: false }. */
  ac(uyeId: string, mektupId: string): Promise<AcSonucu>;

  // Yalnızca yazan ve yalnızca simdi < muhurMs iken; koşul tek atomik SQL ifadesinde.
  bekleyeniGetir(yazanId: string, mektupId: string): Promise<BekleyenIcerik>;
  bekleyeniDegistir(yazanId: string, zarf: unknown): Promise<GonderSonucu>; // süre uzamaz
  bekleyendenVazgec(yazanId: string, mektupId: string): Promise<{ tamam: boolean }>;

  /** "İleride katılacak kişi" kaydını gerçek hesaba bağlar. Bir kez olur, üstüne yazılmaz. */
  yerBagla(yerId: string, uyeId: string): Promise<{ tamam: boolean }>;
  /** Yanlış kişi bağlandıysa ilk 24 saat içinde. */
  yerBagGeriAl(yerId: string): Promise<{ tamam: boolean }>;
}

export type HesapPostasi =
  | "kayit-kodu" // kod: 6 hane
  | "zaten-hesap" // kayıt ya da e-posta değişikliği, adres başka hesapta
  | "eposta-kodu" // kod: 6 hane
  | "kurtarma-kodu" // kod: XXXXX-XXXXX-XXXXX, 48 saat sonra geçerli
  | "authenticator-kodu" // kod: 6 hane
  | "authenticator-degisti" // eklendi ya da kaldırıldı
  | "kurtarma-yapildi"
  | "passkey-eklendi"
  | "yeni-cihaz" // tanınmayan bir cihazdan passkey ile girildi
  | "eposta-degisti" // eski adrese
  | "bag-kuruldu"; // ileride katılacak kişi kaydına hesap bağlandı

export interface BildirimDurumu {
  cihazSayisi: number;
  vapidAcik: string; // base64url, 65 bayt
}

/** entrypoint: BildirimKapisi. Mektup içeriğine erişimi yok; şablonlar kasada sabit. */
export interface BildirimRpc {
  /** Doğrulanmış hesap adresini kasaya bildirir. Adres değiştiyse kasa eskisine haber verir. */
  iletisimAyarla(uyeId: string, eposta: string): Promise<void>;
  hesapPostasi(eposta: string, tur: HesapPostasi, kod: string | null): Promise<{ tamam: boolean }>;
  /** Hesabın bütün cihazlarına: "Hesabın için kurtarma istendi, sen değilsen iptal et." */
  kurtarmaUyarisi(uyeId: string): Promise<void>;
  /** Hesabın bütün cihazlarına: "Yeni bir cihaz hesabına girmek istiyor." */
  yeniCihazUyarisi(uyeId: string): Promise<void>;
  denemeBildirimi(uyeId: string): Promise<{ giden: number }>; // push servisinin kabul ettiği cihaz sayısı
  durum(uyeId: string): Promise<BildirimDurumu>;
  /** abonelik: PushSubscription.toJSON() */
  pushEkle(uyeId: string, abonelik: unknown): Promise<{ tamam: boolean }>;
  pushSil(uyeId: string, endpoint: unknown): Promise<{ tamam: true }>;
  /** Passkey silinince ya da hesap kurtarılınca: kayıp cihaz haber almayı sürdürmesin. */
  pushHepsiniSil(uyeId: string): Promise<void>;
}
