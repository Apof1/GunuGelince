import type { BildirimRpc, KasaRpc } from "../../shared/rpc.ts";

export interface WebEnv {
  KIMLIK: D1Database; // hesap, passkey, oturum, kişiler, eşleşme. Mektup verisi burada yok.
  KASA: KasaRpc;
  BILDIRIM: BildirimRpc;
  ASSETS: Fetcher;
  HIZ_SIKI: RateLimit; // girişsiz uçlar
  HIZ: RateLimit; // girişli uçlar
  TURNSTILE_ACIK: string; // Turnstile site anahtarı; boşsa bot onayı kapalı (yerel deneme)
  TURNSTILE_GIZLI?: string; // secret; açık anahtar varken eksikse kapı kapalı kalır
  SITE_ADRESI: string; // "https://ornek.com"; passkey alan adı (rpID) bunun host'u
  EPOSTA_GUNLUK_TAVAN: string; // kayıt ve hesap postaları için günlük toplam tavan, sayı
}
