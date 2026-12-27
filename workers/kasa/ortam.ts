// Kasanın dış dünyaya bağlandığı iki nokta. Deneme girişi (index.deneme.ts) bunları değiştirir;
// yayın paketi o dosyayı hiç içermez, yani yayında saati oynatacak kod yoktur.
export interface KasaEnv {
  MEKTUPLAR: D1Database;
  YEDEK: R2Bucket;
  EPOSTA: SendEmail;
  KASA_OZEL_ANAHTAR: string; // secret: P-256 JWK (JSON)
  VAPID_OZEL_ANAHTAR: string; // secret: P-256 JWK (JSON), kasa anahtarından ayrı
  SITE_ADRESI: string;
  GONDEREN: string; // e-postanın "kimden" adresi
  ISLETEN_EPOSTA: string; // yedek yazılamıyorsa uyarı buraya gider
}

export interface Eposta {
  kime: string;
  konu: string;
  metin: string;
  html: string;
}

export const ortam = {
  simdi: async (_env: KasaEnv): Promise<number> => Date.now(),
  epostaGonder: async (env: KasaEnv, e: Eposta): Promise<void> => {
    await env.EPOSTA.send({ from: env.GONDEREN, to: e.kime, subject: e.konu, text: e.metin, html: e.html });
  },
};
