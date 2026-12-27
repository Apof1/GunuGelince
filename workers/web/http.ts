import type { Hata, HataKodu } from "../../shared/api.ts";
import type { WebEnv } from "./ortam.ts";

const EN_BUYUK_GOVDE = 150 * 1024;

const DURUM: Record<HataKodu, number> = {
  gecersiz: 400,
  "giris-gerekli": 401,
  "yeniden-dogrula": 403,
  "cihaz-onayi": 403,
  "bot-onayi": 403,
  bulunamadi: 404,
  erken: 409,
  sinir: 409,
  "cok-buyuk": 413,
  "cok-sik": 429,
  sunucu: 500,
};

/** Uçlar bunu `throw` eder; index.ts olduğu gibi yollar. */
export const hata = (kod: HataKodu, durum = DURUM[kod]): Response => Response.json({ hata: kod } satisfies Hata, { status: durum });

export const BASLIKLAR = {
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types sw",
  "Strict-Transport-Security": "max-age=63072000",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Permissions-Policy": "accelerometer=(), camera=(self), display-capture=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), midi=(), payment=(), usb=()",
};

/** Content-Length'e güvenmez, okurken sayar. */
export async function govdeOku(istek: Request): Promise<Record<string, unknown>> {
  const parcalar: Uint8Array[] = [];
  let boy = 0;
  for await (const p of (istek.body ?? []) as AsyncIterable<Uint8Array>) {
    boy += p.length;
    if (boy > EN_BUYUK_GOVDE) throw hata("cok-buyuk");
    parcalar.push(p);
  }
  const x: unknown = await new Response(new Blob(parcalar)).json().catch(() => null);
  if (typeof x !== "object" || x === null || Array.isArray(x)) throw hata("gecersiz");
  return x as Record<string, unknown>;
}

/** Bir abonenin tek sayıldığı ağ: IPv4 adresi ya da IPv6 /64 (bir ev 2^64 adrese sahiptir). */
export function kaynak(istek: Request): string {
  const ip = (istek.headers.get("CF-Connecting-IP") ?? "").replace(/^::ffff:(?=\d+\.)/i, "");
  if (!ip.includes(":")) return ip;
  const [bas = "", son] = ip.split("::");
  const [b, s] = [bas, son ?? ""].map((x) => (x ? x.split(":") : [])) as [string[], string[]];
  const hepsi = son === undefined ? b : [...b, ...Array<string>(Math.max(0, 8 - b.length - s.length)).fill("0"), ...s];
  return `${hepsi.slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(":")}::/64`;
}

export type CerezAdi = "__Host-oturum" | "__Host-meydan" | "__Host-kod" | "__Host-cihaz";

export const cerezYaz = (ad: CerezAdi, deger: string, saniye: number): string =>
  `${ad}=${deger}; Path=/; Max-Age=${saniye}; HttpOnly; Secure; SameSite=Strict`;

export const cerezOku = (istek: Request, ad: CerezAdi): string | undefined =>
  istek.headers.get("Cookie")?.split(/;\s*/).find((c) => c.startsWith(`${ad}=`))?.slice(ad.length + 1);

export interface Oturum {
  ozet: string;
  uyeId: string;
  ad: string;
  eposta: string;
  cihazId: string;
  onayli: boolean; // değilse yalnızca durum, çıkış ve kurtarma uçları çalışır
  taze: boolean; // son 10 dakikada doğrulandı
  kurtarma: boolean; // kurtarmayla açıldı: anahtarı kayıp, yenisini eklerken eskisiyle doğrulanması istenemez
}

export interface Baglanti {
  istek: Request;
  env: WebEnv;
  simdi: number;
  govde: Record<string, unknown>;
  cerezler: string[]; // yanıta eklenecek Set-Cookie'ler
  /** Yanıttan sonra sürer: ne süresi ne hatası istemciye yansır. */
  sonra(is: () => Promise<unknown>): void;
}

export type Uc<Y> =
  | { kapi: "acik"; bot?: true; is(b: Baglanti, o: Oturum | null): Promise<Y> }
  | { kapi: "girisli" | "taze" | "taze-ya-da-kurtarma"; is(b: Baglanti, o: Oturum): Promise<Y> };

/** yol -> uç. POST sözleşmesi [istek, yanıt] çifti, GET sözleşmesi yalnızca yanıttır. */
export type Uclar<S> = { [Y in keyof S]: Uc<S[Y] extends [unknown, infer C] ? C : S[Y]> };

/** Bot onayı açıkken: yalnızca Cloudflare'in onay kutusu eklenir, gerisi aynı katılıkta. */
export const botluCsp = (csp: string) => `${csp.replace("script-src 'self'", "script-src 'self' https://challenges.cloudflare.com").replace("trusted-types sw", "trusted-types sw bot")}; frame-src https://challenges.cloudflare.com`;

/** Turnstile onayını Cloudflare'e sorar. true/false: geçerli mi; null: servise ulaşılamadı. */
export async function botDegil(istek: Request, env: WebEnv): Promise<boolean | null> {
  const response = istek.headers.get("X-Bot-Onayi") ?? "";
  if (!response || response.length > 2048) return false;
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: env.TURNSTILE_GIZLI ?? "", response }),
      signal: AbortSignal.timeout(5000),
    });
    const s = (await r.json()) as { success: boolean; "error-codes"?: string[] };
    // Anahtar yanlışsa herkes "bot" görünür: işletme hatası sessiz kalmasın. Kodlar Cloudflare'in sabit sözcükleridir.
    if (!s.success && s["error-codes"]?.some((k) => k.endsWith("input-secret"))) console.error("turnstile: gizli anahtar geçersiz ya da eksik");
    return !s.success && s["error-codes"]?.includes("internal-error") ? null : s.success === true;
  } catch {
    return null;
  }
}

export const TAMAM = { tamam: true } as const;
export const yazi = (x: unknown): string => (typeof x === "string" ? x : "");
