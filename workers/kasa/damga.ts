// Kasanın kendi kabul ettiği satırı tanıması: docs/SOZLESME.md "Damga". Zarfı açık anahtarı bilen herkes üretebilir, damgayı yalnızca kasa.
import { aad, b64u, b64uCoz, type Zarf } from "../../shared/bicim.ts";
import type { KasaEnv } from "./ortam.ts";

/** bekleyen: 5 saatlik sürede, muhurlu: kalıcı. Biri diğerinin yerine geçemez. */
export type Etiket = "bekleyen" | "muhurlu";

export const ozelAnahtar = (env: KasaEnv) => JSON.parse(env.KASA_OZEL_ANAHTAR) as JsonWebKey & { d: string; x: string; y: string };

export function kasaAcik(env: KasaEnv): string {
  const { x, y } = ozelAnahtar(env);
  return b64u(new Uint8Array([4, ...b64uCoz(x), ...b64uCoz(y)]));
}

const metin = (s: string) => new TextEncoder().encode(s);

async function anahtar(env: KasaEnv): Promise<CryptoKey> {
  const d = await crypto.subtle.importKey("raw", b64uCoz(ozelAnahtar(env).d), "HKDF", false, ["deriveKey"]);
  const hkdf = { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: metin("gunu-gelince/damga/v1") };
  return crypto.subtle.deriveKey(hkdf, d, { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign", "verify"]);
}

const imzala = async (env: KasaEnv, alanlar: (string | number)[]) => b64u(new Uint8Array(await crypto.subtle.sign("HMAC", await anahtar(env), metin(alanlar.join("|")))));
const imzaTutar = async (env: KasaEnv, alanlar: (string | number)[], damga: string) =>
  damga !== "" && crypto.subtle.verify("HMAC", await anahtar(env), b64uCoz(damga), metin(alanlar.join("|")));

const zarfAlanlari = (etiket: Etiket, z: Zarf, muhurMs: number) => [etiket, new TextDecoder().decode(aad(z)), z.epk, z.iv, z.sifre, muhurMs];

export const damgala = (env: KasaEnv, etiket: Etiket, z: Zarf, muhurMs: number): Promise<string> => imzala(env, zarfAlanlari(etiket, z, muhurMs));

export async function damgaTutar(env: KasaEnv, etiket: Etiket, z: Zarf, muhurMs: number, damga: string): Promise<boolean> {
  if (z.kasaAcik !== kasaAcik(env)) return false; // kasaAcik damganın içinde yalnızca kısa özetiyle (anahtarNo) var
  return imzaTutar(env, zarfAlanlari(etiket, z, muhurMs), damga);
}

/** yer_bagi satırı */
export interface Bag {
  yer_id: string;
  uye_id: string;
  bagli_ms: number;
  damga: string;
}
const bagAlanlari = (b: Omit<Bag, "damga">) => ["bag", b.yer_id, b.uye_id, b.bagli_ms];

export const bagDamgala = (env: KasaEnv, b: Omit<Bag, "damga">): Promise<string> => imzala(env, bagAlanlari(b));

/** yer_bagi'nı okuyan herkes bununla süzer: tutmayan satırı kasa yazmamıştır. */
export const bagTutar = (env: KasaEnv, b: Bag): Promise<boolean> => imzaTutar(env, bagAlanlari(b), b.damga).catch(() => false); // damga base64url bile olmayabilir
