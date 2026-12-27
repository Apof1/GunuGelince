// Tarayıcı ile web Worker'ı arasındaki sözleşme. GET dışındaki her istek JSON gövdeli POST'tur. Ayrıntı: docs/SOZLESME.md
import type { PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/server";
import type { Icerik, Okur, Rol } from "./bicim.ts";
import type { Iliski, Kisi } from "./iliski.ts";
import type { BildirimDurumu, Liste } from "./rpc.ts";

export type HataKodu =
  | "gecersiz" // 400
  | "giris-gerekli" // 401
  | "yeniden-dogrula" // 403: son 10 dakikada passkey ile doğrulama gerekli
  | "cihaz-onayi" // 403: bu cihaz henüz onaylanmadı
  | "bot-onayi" // 403: Turnstile onayı yok ya da geçersiz
  | "bulunamadi" // 404: yok, erken, başkasının, bozuk ayrımı yapılmaz
  | "erken" // 409: e-postayla kurtarma kodu doğru ama 48 saat dolmadı
  | "sinir" // 409: hesap sınırına ulaşıldı
  | "cok-buyuk" // 413
  | "cok-sik" // 429
  | "sunucu"; // 5xx, tekrar denenebilir

export interface Hata {
  hata: HataKodu;
}

export type Durum =
  // botAnahtari girişliyken de gelir: çıkınca sayfa yenilenmeden yeniden girilebilsin. Doluysa hesap açma, giriş ve kurtarmanın ilk adımı X-Bot-Onayi başlığında Turnstile onayı ister
  | { girisli: false; onaySayisi: string | null; botAnahtari: string | null } // sayı doluysa passkey doğru, cihaz eskilerinden birinin onayını bekliyor
  | {
      girisli: true;
      botAnahtari: string | null;
      ben: { id: string; ad: string; eposta: string };
      gecisler: { id: string; ad: string; olusturma: number }[]; // passkey'ler
      cihazlar: { id: string; ad: string; son: number; onayli: boolean; bu: boolean }[]; // onaysız olan şu an girmek istiyor
      authenticator: boolean;
      kalanKod: number; // kullanılmamış kurtarma kodu
      kurtarmaylaGirdi: boolean; // anahtarı kayıp olabilir: önce yenisini eklemeli
      kurtarmaBekliyor: boolean; // biri e-postayla kurtarma istedi: "sen değilsen iptal et"
      kasa: { kasaAcik: string; bugun: string };
    };

export type EslesmeDurumu =
  | { durum: "bekliyor" } // karşı taraf henüz okutmadı
  | { durum: "okutuldu"; karsiAd: string } // sahip onaylamalı
  | { durum: "tamam"; karsiAd: string }
  | { durum: "bitti" }; // süre doldu, reddedildi ya da yok

type Bos = Record<string, never>;
type Tamam = { tamam: true };

/** yol -> [istek gövdesi, yanıt]. (Y) = son 10 dakikada doğrulama ister, yoksa 403 yeniden-dogrula. */
export interface PostUclari {
  // Girişsiz
  "/api/kayit/eposta": [{ eposta: string }, Tamam]; // adres kayıtlı olsa da aynı yanıt
  "/api/kayit/kod": [{ kod: string }, Tamam];
  "/api/kayit/basla": [{ ad: string }, PublicKeyCredentialCreationOptionsJSON];
  "/api/kayit/bitir": [{ yanit: unknown }, { kurtarmaKodlari: string[] }];
  "/api/giris/basla": [Bos, PublicKeyCredentialRequestOptionsJSON];
  "/api/giris/bitir": [{ yanit: unknown }, Tamam];
  "/api/kurtarma/kod": [{ kod: string }, Tamam]; // 10 koddan biri, hemen girer
  "/api/kurtarma/eposta": [{ eposta: string }, Tamam]; // hesap olmasa da aynı yanıt
  "/api/kurtarma/eposta-bitir": [{ eposta: string; kod: string }, Tamam]; // 48 saat sonra girer
  // Authenticator ile kurtarma: e-posta -> oraya giden 6 hane -> uygulamadaki 6 hane, bekleme yok
  "/api/kurtarma/authenticator": [{ eposta: string }, Tamam]; // hesap ya da authenticator olmasa da aynı yanıt
  "/api/kurtarma/authenticator-kod": [{ kod: string }, Tamam];
  "/api/kurtarma/authenticator-bitir": [{ kod: string }, Tamam];
  // Hesap
  "/api/cikis": [Bos, Tamam];
  "/api/ben": [{ ad: string }, Tamam];
  "/api/foto": [{ foto: string | null }, Tamam]; // JPEG, base64; null kaldırır
  "/api/kurtarma/iptal": [Bos, Tamam]; // (Y)
  "/api/kurtarma-kodlari": [Bos, { kurtarmaKodlari: string[] }]; // (Y) eskileri iptal
  "/api/gecis/basla": [Bos, PublicKeyCredentialCreationOptionsJSON]; // (Y)
  "/api/gecis/bitir": [{ yanit: unknown }, Tamam]; // (Y)
  "/api/gecis/sil": [{ id: string }, Tamam]; // (Y) sonuncusu silinemez
  "/api/authenticator/basla": [Bos, { sir: string }]; // (Y) base32; bitir'e kadar eskisi geçerli
  "/api/authenticator/bitir": [{ kod: string }, Tamam]; // (Y)
  "/api/authenticator/sil": [Bos, Tamam]; // (Y)
  "/api/cihaz/onayla": [{ id: string; sayi: string }, Tamam]; // (Y) yeni cihazın ekranındaki 6 hane; üç yanlışta istek düşer
  "/api/cihaz/sil": [{ id: string }, Tamam]; // (Y) girmek isteyeni reddeder ya da eski cihazın oturumunu kapatır; bu cihaz silinemez
  "/api/eposta/degistir": [{ eposta: string }, Tamam]; // (Y)
  "/api/eposta/dogrula": [{ kod: string }, Tamam];
  // Kişiler
  "/api/kisi/ileride": [{ ad: string; iliski: Iliski; ben: Iliski; dogumTarihi: string | null }, { kisi: Kisi }]; // ileride katılacak kişi
  "/api/kisi/esten-ekle": [{ hedefId: string; ben: Iliski }, { kisi: Kisi }]; // eşin eklediği çocuk
  "/api/kisi/duzenle": [{ id: string; ad: string; dogumTarihi: string | null }, Tamam];
  "/api/kisi/kaldir": [{ id: string }, Tamam]; // (Y)
  "/api/kisi/bag-geri-al": [{ id: string }, Tamam]; // (Y) bağlandıktan sonra 24 saat
  // Eşleşme: olustur (A) -> bak, kabul (B) -> onayla (A)
  "/api/esles/olustur": [{ iliski: Iliski; ben: Iliski; kisiId: string | null }, { id: string; jeton: string; kisaKod: string; bitisMs: number }]; // (Y)
  "/api/esles/bak": [{ kod: string }, { sahipAd: string; iliski: Iliski; ben: Iliski; ilerideKaydi: boolean }]; // kod: jeton ya da kısa kod; roller B'nin gözünden
  /** (Y) dogrulama: B'nin ekranında görünen 6 hane. ben: B kendini "cocuk" yerine "kiz"/"ogul" diye belirtmek isterse, yoksa null. */
  "/api/esles/kabul": [{ kod: string; ben: "kiz" | "ogul" | null }, { id: string; dogrulama: string }];
  "/api/esles/durum": [{ id: string }, EslesmeDurumu];
  "/api/esles/onayla": [{ id: string; dogrulama: string }, Tamam]; // (Y) B'nin ekranındaki 6 hane her eşleşmede şart
  "/api/esles/iptal": [{ id: string }, Tamam]; // iki taraf da
  // Mektup
  "/api/mektup/gonder": [{ zarf: unknown }, { muhurMs: number }];
  "/api/mektup/ac": [{ mektupId: string }, { icerik: Icerik; acilis: string; yazilis: string; yazan: Rol; yazanAd: string }];
  "/api/mektup/bekleyen/getir": [{ mektupId: string }, { icerik: Icerik; acilis: string; yazilis: string; okurlar: Okur[]; muhurMs: number }]; // (Y)
  "/api/mektup/bekleyen/degistir": [{ zarf: unknown }, { muhurMs: number }]; // (Y)
  "/api/mektup/bekleyen/vazgec": [{ mektupId: string }, Tamam]; // (Y)
  // Bildirim
  "/api/bildirim/push-ekle": [{ abonelik: unknown }, Tamam];
  "/api/bildirim/push-sil": [{ endpoint: string }, Tamam];
  "/api/bildirim/dene": [Bos, { giden: number }]; // kendi cihazlarına hemen bir deneme bildirimi
}

export interface GetUclari {
  "/api/durum": Durum;
  "/api/profil": { foto: string | null }; // kendi fotoğrafı
  "/api/kisiler": { kisiler: Kisi[]; fotolar: Record<string, string>; /* Kisi.id -> JPEG, yalnızca karşılıklı eşleşmişler */ estenEklenebilir: { hedefId: string; ad: string; iliski: Iliski }[] };
  "/api/mektup/listele": Liste;
  "/api/bildirim": BildirimDurumu;
}
