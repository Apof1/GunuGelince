// YALNIZCA YEREL DENEME. Saat D1'deki deneme_saat tablosundan okunur, e-postalar deneme_posta tablosuna yazılır.
import { DENEME_TABLOLARI } from "./deneme-tablo.ts";
import { type KasaEnv, ortam } from "./ortam.ts";

const tablolar = (env: KasaEnv) => env.MEKTUPLAR.batch(DENEME_TABLOLARI.map((s) => env.MEKTUPLAR.prepare(s)));

ortam.simdi = async (env) => {
  await tablolar(env);
  const s = await env.MEKTUPLAR.prepare("SELECT ms, akar_ms FROM deneme_saat").first<{ ms: number; akar_ms: number | null }>();
  return s ? s.ms + (s.akar_ms ? Date.now() - s.akar_ms : 0) : Date.now();
};

// "bozuk@" ile başlayan adres hata verir: tekrar deneme testleri için.
ortam.epostaGonder = async (env, e) => {
  if (e.kime.startsWith("bozuk@")) throw new Error("deneme: e-posta hatası");
  await tablolar(env);
  await env.MEKTUPLAR.prepare("INSERT INTO deneme_posta (kime, konu, metin) VALUES (?, ?, ?)").bind(e.kime, e.konu, e.metin).run();
};

// Kasa dışarıya yalnızca push için istek atar; yerelde gerçek servise hiçbir şey gitmesin.
globalThis.fetch = async () => {
  console.warn("deneme: push bildirimi hazırlandı, gerçekten gönderilmedi");
  return new Response(null, { status: 201 });
};

export { default } from "./index.ts";
export { BildirimKapisi, KasaKapisi } from "./index.ts";
