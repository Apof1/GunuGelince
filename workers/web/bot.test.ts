// Bot onayı (Turnstile). Web kodu Node içinde, Cloudflare'in yerine sahte fetch ile çalışır.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Duzenek, kur } from "../../tools/duzenek.ts";
import { istek } from "./deneme.ts";
import { sahteOrtam } from "./sahte.ts";

let d: Duzenek;
before(async () => void (d = await kur()));
after(() => d.kapat());

const POSTALI = ["/api/kayit/eposta", "/api/kurtarma/eposta", "/api/kurtarma/authenticator"];
const gercek = globalThis.fetch;
async function sahteyle(yanit: () => Response | Promise<Response>, is: (sorulan: any[]) => Promise<void>) {
  const sorulan: any[] = [];
  globalThis.fetch = (async (adres: any, init: any) => {
    if (!String(adres).startsWith("https://challenges.cloudflare.com/")) return gercek(adres, init);
    sorulan.push(JSON.parse(init.body));
    return yanit();
  }) as typeof fetch;
  await is(sorulan).finally(() => (globalThis.fetch = gercek));
}
const iste = (yol: string, onay?: string, acik = "site-anahtari", gizli: string | undefined = "gizli") =>
  istek(d, yol, { govde: { eposta: "bot@deneme.example" }, env: { ...sahteOrtam(d).env, TURNSTILE_ACIK: acik, TURNSTILE_GIZLI: gizli }, basliklar: onay ? { "X-Bot-Onayi": onay } : {} });

test("onaysız ya da geçersiz onaylı istek hiçbir şey yaptırmaz", async () => {
  await sahteyle(() => Response.json({ success: false, "error-codes": ["timeout-or-duplicate"] }), async (sorulan) => {
    for (const yol of [...POSTALI, "/api/giris/basla"]) {
      for (const onay of [undefined, "x".repeat(3000), "eskimis"]) {
        const r = await iste(yol, onay);
        assert.deepEqual([r.status, await r.json()], [403, { hata: "bot-onayi" }], yol);
      }
    }
    assert.deepEqual(sorulan, Array(4).fill({ secret: "gizli", response: "eskimis" }), "boş ve aşırı uzun onay Cloudflare'e hiç sorulmaz");
  });
  assert.equal(await d.webEnv.KIMLIK.prepare("SELECT count(*) AS n FROM eposta_kodu").first("n"), 0);
});

test("geçerli onayla uçlar çalışır; CSP yalnızca o adrese açılır", async () => {
  await sahteyle(() => Response.json({ success: true }), async () => {
    for (const yol of [...POSTALI, "/api/giris/basla"]) {
      const r = await iste(yol, "taze");
      assert.equal(r.status, 200, yol);
      const csp = r.headers.get("Content-Security-Policy")!;
      assert.ok(csp.includes("script-src 'self' https://challenges.cloudflare.com;") && csp.endsWith("frame-src https://challenges.cloudflare.com") && csp.includes("trusted-types sw bot;"));
      assert.ok(csp.startsWith("default-src 'none'") && !csp.includes("unsafe"));
    }
  });
});

test("Cloudflare'in onay servisi çökerse giriş açık kalır, posta yollatan uçlar kapanır", async () => {
  for (const yanit of [() => Promise.reject(new Error("ağ yok")), () => new Response("bozuk", { status: 502 }), () => Response.json({ success: false, "error-codes": ["internal-error"] })])
    await sahteyle(yanit, async () => {
      assert.equal((await iste("/api/giris/basla", "taze")).status, 200);
      for (const yol of POSTALI) assert.equal((await iste(yol, "taze")).status, 503, yol);
    });
});

test("gizli anahtar girilmemişse kapı kapalı kalır; site anahtarı boşsa onay istenmez", async () => {
  await sahteyle(() => Response.json({ success: false, "error-codes": ["missing-input-secret"] }), async (sorulan) => {
    assert.equal((await iste("/api/kayit/eposta", "taze", "site-anahtari", "")).status, 403);
    assert.equal(sorulan.length, 1);
    assert.equal((await iste("/api/kayit/eposta", undefined, "")).status, 200);
    assert.equal(sorulan.length, 1);
  });
});
