import { type Baglanti, BASLIKLAR, botDegil, botluCsp, govdeOku, hata, kaynak, type Uc } from "./http.ts";
import { oturumOku } from "./kimlik.ts";
import type { WebEnv } from "./ortam.ts";
import { GET, POST } from "./uclar.ts";

const bul = (istek: Request, yol: string): Uc<unknown> | undefined => {
  const tablo: Record<string, Uc<unknown>> = istek.method === "POST" ? POST : istek.method === "GET" ? GET : {};
  return Object.hasOwn(tablo, yol) ? tablo[yol] : undefined;
};

/** Yalnızca yol ve hata adı. Bilinmeyen yol yazılmaz: adres çubuğuna yanlışlıkla jeton yapıştırılmış olabilir. */
const gunluk = (yol: string, e: unknown) => console.error("beklenmeyen hata", Object.hasOwn(POST, yol) || Object.hasOwn(GET, yol) ? yol : "(diğer)", e instanceof Error ? e.name : typeof e);

async function hizSiniri(istek: Request, env: WebEnv, yol: string, uc: Uc<unknown>, uyeId: string | undefined) {
  const ip = kaynak(istek);
  // /api/durum her sayfa açılışında çağrılır, girişsizken de gevşek sınıra girer.
  const gevsek = uc.kapi === "acik" && istek.method === "POST" ? null : (uyeId ?? (istek.method === "GET" && uc.kapi === "acik" ? `ip ${ip}` : null));
  const { success } = gevsek ? await env.HIZ.limit({ key: gevsek }) : await env.HIZ_SIKI.limit({ key: `${ip} ${yol}` });
  if (!success) throw hata("cok-sik");
}

async function api(istek: Request, env: WebEnv, ctx: ExecutionContext, yol: string): Promise<Response> {
  const uc = bul(istek, yol);
  if (!uc) throw hata("bulunamadi");
  if (istek.method === "POST") {
    if (istek.headers.get("Origin") !== env.SITE_ADRESI) throw hata("gecersiz");
    if (istek.headers.get("Content-Type")?.split(";")[0]!.trim().toLowerCase() !== "application/json") throw hata("gecersiz");
  }
  // Gövde oturumdan önce: isteği yarım bırakan, bu arada çıkarılmış bir cihaz eski yetkisiyle dönemesin.
  const govde = istek.method === "POST" ? await govdeOku(istek) : {};
  const simdi = Date.now();
  const oturum = await oturumOku(istek, env, simdi);
  await hizSiniri(istek, env, yol, uc, oturum?.onayli ? oturum.uyeId : undefined); // onaysız cihaz sahibinin hakkını yiyemesin
  if (uc.kapi === "acik" && uc.bot && env.TURNSTILE_ACIK && !(oturum && yol === "/api/giris/basla")) {
    const s = await botDegil(istek, env);
    if (s === false) throw hata("bot-onayi");
    // Cloudflare'in onay servisi çökerse sahibi kapıda kalmasın: girişi passkey zaten koruyor. Posta yollatan uçlar kapalı kalır.
    if (s === null && yol !== "/api/giris/basla") throw hata("sunucu", 503);
  }
  if (uc.kapi !== "acik" && !oturum) throw hata("giris-gerekli");
  if (uc.kapi !== "acik" && !oturum!.onayli && yol !== "/api/cikis") throw hata("cihaz-onayi");
  if (uc.kapi === "taze" && !oturum!.taze) throw hata("yeniden-dogrula");
  if (uc.kapi === "taze-ya-da-kurtarma" && !oturum!.taze && !oturum!.kurtarma) throw hata("yeniden-dogrula");

  const b: Baglanti = {
    istek,
    env,
    simdi,
    govde,
    cerezler: [],
    sonra: (is) => ctx.waitUntil(is().catch((e) => gunluk(yol, e))),
  };
  const yanit = Response.json(await (uc.kapi === "acik" ? uc.is(b, oturum) : uc.is(b, oturum!)));
  for (const c of b.cerezler) yanit.headers.append("Set-Cookie", c);
  return yanit;
}

async function statik(istek: Request, env: WebEnv): Promise<Response> {
  if (istek.method !== "GET" && istek.method !== "HEAD") throw hata("bulunamadi");
  const yanit = await env.ASSETS.fetch(istek);
  if (yanit.status === 404) throw hata("bulunamadi");
  return yanit;
}

export default {
  async fetch(istek, env, ctx) {
    const yol = new URL(istek.url).pathname;
    const apiMi = yol.startsWith("/api/");
    const ham = await (apiMi ? api(istek, env, ctx, yol) : statik(istek, env)).catch((e: unknown) => {
      if (e instanceof Response) return e;
      gunluk(yol, e);
      return hata("sunucu");
    });
    const yanit = new Response(ham.body, ham);
    for (const [ad, deger] of Object.entries(BASLIKLAR)) yanit.headers.set(ad, deger);
    if (env.TURNSTILE_ACIK) yanit.headers.set("Content-Security-Policy", botluCsp(BASLIKLAR["Content-Security-Policy"]));
    if (apiMi) yanit.headers.set("Cache-Control", "no-store");
    else if (yol === "/sw.js") yanit.headers.set("Cache-Control", "no-cache");
    return yanit;
  },
} satisfies ExportedHandler<WebEnv>;
