// Yalnızca testler (bütün ajanlar kullanabilir): gerçek kayıt ucuyla, gerçek tarayıcıda ve sanal passkey ile hesap açar.
// Kullanım: const a = await uyeAc(d, "Deniz"); await a.post("/api/esles/olustur", {...}); ... after(() => tarayiciKapat())
import assert from "node:assert/strict";
import { type Browser, type CDPSession, chromium, type Page } from "playwright-core";
import type { Duzenek } from "../../tools/duzenek.ts";
import type { Durum } from "../../shared/api.ts";
import web from "./index.ts";
import type { WebEnv } from "./ortam.ts";

export interface Yanit {
  durum: number;
  govde: any;
}

export interface Cihaz {
  sayfa: Page;
  cdp: CDPSession;
  authenticatorId: string;
  /** Sayfanın içinden fetch: Origin ve çerezler gerçek. */
  post(yol: string, govde?: unknown): Promise<Yanit>;
  get(yol: string): Promise<Yanit>;
  /** navigator.credentials.create / get; yanıtın JSON'u. */
  imzala(tur: "create" | "get", secenek: unknown): Promise<any>;
  /** Passkey ile giriş ya da yeniden doğrulama. */
  giris(): Promise<Yanit>;
  /** Tarayıcısız istekler için oturum çerezi (Cookie başlığı). */
  oturumCerezi(): Promise<string>;
}

export interface Hesap extends Cihaz {
  id: string;
  ad: string;
  eposta: string;
  kodlar: string[]; // kurtarma kodları
}

let tarayici: Promise<Browser> | undefined;
export const tarayiciKapat = async () => (await tarayici)?.close();

let sayac = 0;
/** Her cihaz ve istek ayrı IP'den: hız sınırı yalnızca kendi testinde görünsün. */
export const yeniIp = () => `10.${++sayac >> 16}.${(sayac >> 8) & 255}.${sayac & 255}`;

/** Ayrı çerezli, ayrı IP'li, kendi kimlik doğrulayıcısı olan cihaz. uv=false: parmak izi/yüz yok. */
export async function cihaz(d: Duzenek, uv = true): Promise<Cihaz> {
  tarayici ??= chromium.launch({ channel: "msedge" });
  const baglam = await (await tarayici).newContext({ extraHTTPHeaders: { "CF-Connecting-IP": yeniIp() }, serviceWorkers: "block" });
  const sayfa = await baglam.newPage();
  await sayfa.goto(d.site);
  const cdp = await baglam.newCDPSession(sayfa);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: uv, isUserVerified: uv, automaticPresenceSimulation: true },
  });
  const c: Cihaz = {
    sayfa,
    cdp,
    authenticatorId,
    post: (yol, govde = {}) =>
      sayfa.evaluate(
        async ([yol, govde]) => {
          const r = await fetch(yol as string, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(govde) });
          return { durum: r.status, govde: await r.json() };
        },
        [yol, govde],
      ),
    get: (yol) => sayfa.evaluate(async (yol) => fetch(yol).then(async (r) => ({ durum: r.status, govde: await r.json() })), yol),
    imzala: (tur, secenek) =>
      sayfa.evaluate(
        async ([tur, secenek]) => {
          const g = globalThis as any;
          const publicKey = tur === "create" ? g.PublicKeyCredential.parseCreationOptionsFromJSON(secenek) : g.PublicKeyCredential.parseRequestOptionsFromJSON(secenek);
          return (await g.navigator.credentials[tur as string]({ publicKey })).toJSON();
        },
        [tur, secenek],
      ),
    async giris() {
      const s = await c.post("/api/giris/basla");
      return s.durum === 200 ? c.post("/api/giris/bitir", { yanit: await c.imzala("get", s.govde) }) : s;
    },
    oturumCerezi: async () => (await baglam.cookies()).filter((x) => x.name === "__Host-oturum").map((x) => `${x.name}=${x.value}`).join(),
  };
  return c;
}

/** iCloud gibi: hesabın passkey'i başka bir cihaza da geçer. */
export async function passkeyliCihaz(d: Duzenek, a: Cihaz): Promise<Cihaz> {
  const c = await cihaz(d);
  const { credentials } = await a.cdp.send("WebAuthn.getCredentials", { authenticatorId: a.authenticatorId });
  await c.cdp.send("WebAuthn.addCredential", { authenticatorId: c.authenticatorId, credential: credentials[0]! });
  return c;
}

/** Adrese giden, kodu olan son posta. Posta yanıttan sonra yollandığı için bekler. `kacinci`: o adrese giden kaçıncı kodlu posta. */
export async function postadakiKod(d: Duzenek, eposta: string, kacinci = 1): Promise<string> {
  for (let i = 0; i < 100; i++) {
    const kodlar = (await d.posta()).filter((p) => p.kime === eposta).flatMap((p) => p.metin.match(/\b(\d{6}|[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){2})\b/)?.[0] ?? []);
    if (kodlar.length >= kacinci) return kodlar[kacinci - 1]!;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("kod postası gelmedi");
}

/** Yeni hesap: e-posta kodu, ad, passkey. Dönen cihaz girişli ve taze doğrulanmıştır. */
export async function uyeAc(d: Duzenek, ad: string, eposta = `uye${++sayac}@deneme.example`): Promise<Hesap> {
  const c = await cihaz(d);
  const iste = async (yol: string, govde: unknown) => {
    const r = await c.post(yol, govde);
    assert.equal(r.durum, 200, `${yol}: ${JSON.stringify(r.govde)}`);
    return r.govde;
  };
  await iste("/api/kayit/eposta", { eposta });
  await iste("/api/kayit/kod", { kod: await postadakiKod(d, eposta) });
  const { kurtarmaKodlari } = await iste("/api/kayit/bitir", { yanit: await c.imzala("create", await iste("/api/kayit/basla", { ad })) });
  const durum: Durum = (await c.get("/api/durum")).govde;
  assert.ok(durum.girisli);
  return { ...c, id: durum.ben.id, ad, eposta, kodlar: kurtarmaKodlari };
}

/** Tarayıcısız istek. `env` verilirse web kodu Node içinde, o ortamla çalışır: kasa ve bildirimin yerine sahtesi konabilir. */
export async function istek(
  d: Duzenek,
  yol: string,
  { method = "POST", govde = {} as unknown, basliklar = {} as Record<string, string>, env = undefined as WebEnv | undefined } = {},
): Promise<Response> {
  const init: RequestInit = {
    method,
    headers: { "CF-Connecting-IP": yeniIp(), ...(method === "GET" ? {} : { Origin: d.site, "Content-Type": "application/json" }), ...basliklar },
    ...(method === "GET" ? {} : { body: typeof govde === "string" ? govde : JSON.stringify(govde) }),
  };
  if (!env) return d.istek(yol, init);
  const sonra: Promise<unknown>[] = [];
  const r = await web.fetch(new Request(d.site + yol, init) as any, env, { waitUntil: (p: Promise<unknown>) => void sonra.push(p) } as unknown as ExecutionContext);
  await Promise.all(sonra);
  return r as unknown as Response;
}

export const cerez = (r: Response, ad: string) => r.headers.getSetCookie().find((c) => c.startsWith(`${ad}=`))?.split(";")[0] ?? "";

/** Web veritabanının tamamı, metin olarak. */
export async function dokum(d: Duzenek): Promise<string> {
  const { results } = await d.webEnv.KIMLIK.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf%' ESCAPE '\\'").all<{ name: string }>();
  const tablolar = await Promise.all(results.map((t) => d.webEnv.KIMLIK.prepare(`SELECT * FROM "${t.name}"`).all()));
  return JSON.stringify(tablolar.map((t) => t.results));
}
