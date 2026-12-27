// Authenticator kodu: RFC 6238 (HMAC-SHA-1, 30 saniye, 6 hane). Google Authenticator yalnızca bu ayarları güvenle okur.
const HARFLER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"; // RFC 4648 base32

/** 160 bit: RFC 4226'nın önerdiği uzunluk. */
export const yeniSir = (): string => Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => HARFLER[b & 31]).join("");

function coz(sir: string): Uint8Array<ArrayBuffer> {
  const bitler = Array.from(sir, (c) => HARFLER.indexOf(c).toString(2).padStart(5, "0")).join("");
  return Uint8Array.from(bitler.match(/.{8}/g) ?? [], (x) => parseInt(x, 2));
}

export async function totp(sir: string, adim: number): Promise<string> {
  const sayac = new DataView(new ArrayBuffer(8));
  sayac.setBigUint64(0, BigInt(adim));
  const anahtar = await crypto.subtle.importKey("raw", coz(sir), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const mac = new DataView(await crypto.subtle.sign("HMAC", anahtar, sayac));
  return String((mac.getUint32(mac.getUint8(19) & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** Kod hangi dilime aitse onu döner, yoksa null. Telefonun saati bir dilim (30 sn) şaşabilir. */
export async function totpAdimi(sir: string, kod: string, ms: number): Promise<number | null> {
  const simdi = Math.floor(ms / 30_000);
  for (const adim of [simdi, simdi - 1, simdi + 1]) if ((await totp(sir, adim)) === kod) return adim;
  return null;
}
