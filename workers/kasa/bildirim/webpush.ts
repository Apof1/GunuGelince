// Web push: yük şifreleme (RFC 8291, 8188) ve sunucu kimliği (VAPID, RFC 8292). Yalnızca WebCrypto.
import { b64u, b64uCoz } from "../../../shared/bicim.ts";

export interface Abonelik {
  endpoint: string;
  p256dh: string; // base64url, 65 bayt
  auth: string; // base64url, 16 bayt
}
export type VapidAnahtari = JsonWebKey & { x: string; y: string };

const SAAT = 3600; // saniye
const TTL = 7 * 24 * SAAT; // telefon kapalıysa haber bu kadar bekler; sonra zaten hatırlatma gider
const EGRI = { name: "ECDH", namedCurve: "P-256" };
// Apple *.push.apple.com, Microsoft *.notify.windows.com, Mozilla *.push.services.mozilla.com, Google fcm.googleapis.com
const SERVIS = /^(fcm\.googleapis\.com|([a-z0-9-]+\.)+(push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com))$/;
const bayt = (s: string) => new TextEncoder().encode(s);

/** Bilinen bir push servisinin adresi mi? Değilse null: kasa başka hiçbir yere istek atmaz. */
export function pushAdresi(x: unknown): string | null {
  if (typeof x !== "string" || x.length > 2000 || !URL.canParse(x)) return null;
  const u = new URL(x);
  return u.protocol === "https:" && SERVIS.test(u.hostname) && !u.port && !u.username && !u.password && !u.hash ? u.href : null;
}

const uaAnahtari = (p256dh: string) => crypto.subtle.importKey("raw", b64uCoz(p256dh), EGRI, false, []);

/** PushSubscription.toJSON() çıktısını denetler. */
export async function abonelikOku(x: unknown): Promise<Abonelik | null> {
  const { endpoint, keys } = (x ?? {}) as { endpoint?: unknown; keys?: Record<string, unknown> | null };
  const { p256dh, auth } = keys ?? {};
  const adres = pushAdresi(endpoint);
  if (!adres || typeof p256dh !== "string" || typeof auth !== "string") return null;
  try {
    if (b64uCoz(p256dh).length !== 65 || b64uCoz(auth).length !== 16) return null;
    await uaAnahtari(p256dh); // nokta eğride değilse hata verir
    return { endpoint: adres, p256dh, auth };
  } catch {
    return null;
  }
}

async function hkdf(girdi: BufferSource, salt: BufferSource, info: Uint8Array<ArrayBuffer>, uzunluk: number) {
  const k = await crypto.subtle.importKey("raw", girdi, "HKDF", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, uzunluk * 8);
}

/** Tek kayıtlık aes128gcm gövdesi. salt ve tek yalnızca RFC'nin deneme değerleri için verilir. */
export async function sifrele(
  duz: string,
  { p256dh, auth }: Pick<Abonelik, "p256dh" | "auth">,
  salt = crypto.getRandomValues(new Uint8Array(16)),
  tek?: CryptoKeyPair,
): Promise<Uint8Array<ArrayBuffer>> {
  tek ??= (await crypto.subtle.generateKey(EGRI, false, ["deriveBits"])) as CryptoKeyPair;
  const acik = new Uint8Array((await crypto.subtle.exportKey("raw", tek.publicKey)) as ArrayBuffer);
  const ecdh = { name: "ECDH", public: await uaAnahtari(p256dh) }; // ayrı değişken: Worker tipleri "public"i "$public" diye tanıyor
  const z = await crypto.subtle.deriveBits(ecdh, tek.privateKey, 256);
  const ikm = await hkdf(z, b64uCoz(auth), new Uint8Array([...bayt("WebPush: info\0"), ...b64uCoz(p256dh), ...acik]), 32);
  const cek = await crypto.subtle.importKey("raw", await hkdf(ikm, salt, bayt("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]);
  const iv = await hkdf(ikm, salt, bayt("Content-Encoding: nonce\0"), 12);
  const sifre = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, cek, new Uint8Array([...bayt(duz), 2]));
  // salt | kayıt boyu 4096 | anahtar boyu 65 | açık anahtar | şifre
  return new Uint8Array([...salt, 0, 0, 16, 0, 65, ...acik, ...new Uint8Array(sifre)]);
}

export const vapidAcik = ({ x, y }: VapidAnahtari): string => b64u(new Uint8Array([4, ...b64uCoz(x), ...b64uCoz(y)]));

// Apple aynı JWT'nin en az bir saat kullanılmasını istiyor.
const jwtler = new Map<string, { exp: number; jwt: string }>();

async function vapidJwt(aud: string, sub: string, vapid: VapidAnahtari, simdi: number): Promise<string> {
  const sn = Math.floor(simdi / 1000);
  const eski = jwtler.get(aud);
  if (eski && eski.exp > sn + SAAT && eski.exp <= sn + 12 * SAAT) return eski.jwt;
  const exp = sn + 12 * SAAT;
  const govde = [{ typ: "JWT", alg: "ES256" }, { aud, exp, sub }].map((x) => b64u(bayt(JSON.stringify(x)))).join(".");
  const k = await crypto.subtle.importKey("jwk", vapid, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const imza = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, k, bayt(govde));
  const jwt = `${govde}.${b64u(new Uint8Array(imza))}`;
  jwtler.set(aud, { exp, jwt });
  return jwt;
}

/** Push servisinin döndürdüğü durum kodu. */
export async function pushGonder(a: Abonelik, yuk: string, vapid: VapidAnahtari, sub: string, simdi: number): Promise<number> {
  const r = await fetch(a.endpoint, {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
    headers: {
      TTL: String(TTL),
      Urgency: "high", // Apple: "hemen ulaştırmayı dene"
      "Content-Encoding": "aes128gcm",
      Authorization: `vapid t=${await vapidJwt(new URL(a.endpoint).origin, sub, vapid, simdi)}, k=${vapidAcik(vapid)}`,
    },
    body: await sifrele(yuk, a),
  });
  await r.body?.cancel();
  return r.status;
}
