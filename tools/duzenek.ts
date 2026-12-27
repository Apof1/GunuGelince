// Testlerin ortak düzeneği: iki Worker'ı gerçek wrangler ayarlarıyla bellekte kaldırır, saati ilerletir, cron'u tetikler.
import { existsSync } from "node:fs";
import { createTestHarness, type TestHarnessOptions } from "wrangler";
import type { KasaEnv } from "../workers/kasa/ortam.ts";
import type { WebEnv } from "../workers/web/ortam.ts";
import { derle } from "./derle.ts";

/** Uydurma deneme anahtarı (P-256 JWK). Her çağrıda yenisi. */
export async function denemeAnahtari(): Promise<JsonWebKey> {
  const cift = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const { kty, crv, d, x, y } = (await crypto.subtle.exportKey("jwk", cift.privateKey)) as JsonWebKey;
  return { kty, crv, d, x, y };
}

export interface Duzenek {
  /** Tarayıcının açacağı adres; SITE_ADRESI ile aynı. */
  site: string;
  kasaAnahtari: JsonWebKey;
  webEnv: WebEnv; // webEnv.KASA ve webEnv.BILDIRIM ile RPC doğrudan çağrılır
  kasaEnv: KasaEnv;
  /** SITE_ADRESI altında istek; Origin başlığını çağıran ekler. */
  istek(yol: string, init?: RequestInit): Promise<Response>;
  /** Sahte saati ayarlar: "2044-06-15T00:00:00+03:00". null gerçek saate döndürür. */
  saat(iso: string | null): Promise<void>;
  /** Kasanın cron'unu bir kez çalıştırır: bekleyenleri mühürler, sonra bildirim turu. */
  cron(): Promise<void>;
  /** Deneme e-postaları. */
  posta(): Promise<{ kime: string; konu: string; metin: string }[]>;
  /** Worker'ların yazdığı bütün günlük satırları. */
  gunluk(): string;
  kapat(): Promise<void>;
}

export async function kur(): Promise<Duzenek> {
  if (!existsSync("dist/app/index.html")) await derle();
  const kasaAnahtari = await denemeAnahtari();
  const vapid = JSON.stringify(await denemeAnahtari());
  const ayar = (site: string): TestHarnessOptions => ({
    workers: [
      { configPath: "workers/web/wrangler.jsonc", vars: { SITE_ADRESI: site, TURNSTILE_ACIK: "" } },
      {
        configPath: "workers/kasa/wrangler.deneme.jsonc",
        vars: { SITE_ADRESI: site },
        secrets: { KASA_OZEL_ANAHTAR: JSON.stringify(kasaAnahtari), VAPID_OZEL_ANAHTAR: vapid },
      },
    ],
  });
  const s = createTestHarness(ayar("http://localhost"));
  const { url } = await s.listen();
  const site = `http://localhost:${url.port}`;
  await s.update(ayar(site)); // kapı numarası ancak açılınca belli oluyor, passkey adresi buna eşit olmalı
  const web = s.getWorker("gunu-gelince-web");
  const kasa = s.getWorker("gunu-gelince-kasa");
  await Promise.all([web.applyD1Migrations("KIMLIK"), kasa.applyD1Migrations("MEKTUPLAR")]);
  // Makine yüklüyken update()'in yeniden yüklemesi gecikebiliyor ve ilk alınan vekiller ölü çıkıyor; canlı olanı al.
  const ortamlar = async (kalan = 5): Promise<[WebEnv, KasaEnv]> => {
    try {
      const w = (await web.getEnv()) as WebEnv;
      const k = (await kasa.getEnv()) as KasaEnv;
      await w.KASA.acikAnahtar(); // deneme tablolarını da oluşturur
      await k.MEKTUPLAR.prepare("SELECT 1").run();
      return [w, k];
    } catch (h) {
      if (!kalan) throw h;
      await new Promise((r) => setTimeout(r, 500));
      return ortamlar(kalan - 1);
    }
  };
  const [webEnv, kasaEnv] = await ortamlar();
  return {
    site,
    kasaAnahtari,
    webEnv,
    kasaEnv,
    istek: (yol, init) => fetch(site + yol, { redirect: "manual", ...init }),
    async saat(iso) {
      await kasaEnv.MEKTUPLAR.prepare("DELETE FROM deneme_saat").run();
      if (iso) await kasaEnv.MEKTUPLAR.prepare("INSERT INTO deneme_saat (ms) VALUES (?)").bind(Date.parse(iso)).run();
    },
    async cron() {
      const r = await kasa.scheduled({ cron: "*/15 * * * *" });
      if (r.outcome !== "ok") throw new Error(`cron: ${r.outcome}`);
    },
    posta: async () => (await kasaEnv.MEKTUPLAR.prepare("SELECT kime, konu, metin FROM deneme_posta ORDER BY sira").all<any>()).results,
    gunluk: () => s.getLogs().map((l) => JSON.stringify(l)).join("\n"),
    kapat: () => s.close(),
  };
}
