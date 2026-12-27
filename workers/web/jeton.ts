// Rastgele jeton ve kod üretimi. Yalnızca WebCrypto: Node'da da çalışır.
import { b64u } from "../../shared/bicim.ts";

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const rastgele = (n: number) => crypto.getRandomValues(new Uint8Array(n));

export const yeniJeton = (): string => b64u(rastgele(32));

export const ozet = async (s: string): Promise<string> => b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))));

/** Harf başına 5 bit: (4, 4) -> XXXX-XXXX-XXXX-XXXX, 80 bit. */
export const yeniKod = (grup: number, harf: number): string =>
  Array.from({ length: grup }, () => Array.from(rastgele(harf), (b) => CROCKFORD[b & 31]).join("")).join("-");

export const altiHane = (): string => String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000).padStart(6, "0");

/** Elle yazılan kodu tek biçime indirir; özet hep bunun üstünden alınır. Crockford: O=0, I=L=1. */
export const kodSadele = (s: string): string => s.toUpperCase().replace(/[\s-]/g, "").replaceAll("O", "0").replace(/[IİL]/g, "1");
