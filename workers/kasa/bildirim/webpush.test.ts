import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { convertV4MiniflareOptions, Miniflare, Response as Yanit } from "miniflare";
import { b64u, b64uCoz } from "../../../shared/bicim.ts";
import { denemeAnahtari } from "../../../tools/duzenek.ts";
import { abonelikOku, pushAdresi, sifrele, type VapidAnahtari } from "./webpush.ts";

// RFC 8291, bölüm 5 ve Ek A
const RFC = {
  duz: "When I grow up, I want to be a watermelon",
  asAcik: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  asOzel: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  govde:
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

test("RFC 8291 Ek A: gövde bayt bayt aynı", async () => {
  const acik = b64uCoz(RFC.asAcik);
  const [x, y] = [b64u(acik.subarray(1, 33)), b64u(acik.subarray(33))];
  const egri = { name: "ECDH", namedCurve: "P-256" };
  const tek = {
    publicKey: await crypto.subtle.importKey("raw", acik, egri, true, []),
    privateKey: await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", d: RFC.asOzel, x, y }, egri, false, ["deriveBits"]),
  };
  assert.equal(b64u(await sifrele(RFC.duz, RFC, b64uCoz(RFC.salt), tek)), RFC.govde);
  assert.notEqual(b64u(await sifrele(RFC.duz, RFC)), b64u(await sifrele(RFC.duz, RFC)), "her gönderimde yeni anahtar ve tuz");
});

test("yalnızca bilinen push servisleri", async () => {
  for (const iyi of [
    "https://web.push.apple.com/QGuQyavXutnMH",
    "https://fcm.googleapis.com/fcm/send/abc:DEF",
    "https://updates.push.services.mozilla.com/wpush/v2/gAAA",
    "https://wns2-par02p.notify.windows.com/w/?token=BQYAAAB%2f",
  ])
    assert.equal(pushAdresi(iyi), iyi);
  for (const kotu of [
    "http://fcm.googleapis.com/x",
    "https://fcm.googleapis.com:8443/x",
    "https://a:b@fcm.googleapis.com/x",
    "https://fcm.googleapis.com@kotu.example/x",
    "https://fcm.googleapis.com.kotu.example/x",
    "https://kotufcm.googleapis.com/x",
    "https://storage.googleapis.com/x",
    "https://kotupush.apple.com/x",
    "https://push.apple.com.kotu.example/x",
    "https://web.push.apple.com./x",
    "https://127.0.0.1/x",
    "https://localhost/x",
    "https://fcm.googleapis.com/x#y",
    `https://fcm.googleapis.com/${"x".repeat(2000)}`,
    "fcm.googleapis.com/x",
    "",
    null,
    7,
  ])
    assert.equal(pushAdresi(kotu), null, String(kotu));

  const endpoint = "https://web.push.apple.com/x";
  const keys = { p256dh: RFC.p256dh, auth: RFC.auth };
  assert.deepEqual(await abonelikOku({ endpoint, expirationTime: null, keys }), { endpoint, ...keys });
  const egriDisi = b64u(b64uCoz(RFC.p256dh).with(64, 0) as Uint8Array);
  for (const kotu of [null, undefined, "x", {}, { endpoint }, { endpoint, keys: null }, { endpoint: "https://kotu.example/", keys }, { endpoint, keys: { ...keys, auth: "BTBZ" } }, { endpoint, keys: { ...keys, p256dh: egriDisi } }, { endpoint, keys: { ...keys, p256dh: 5 } }])
    assert.equal(await abonelikOku(kotu), null, JSON.stringify(kotu));
});

test("gerçek Worker çalışma ortamında: istek başlıkları, VAPID imzası, yönlendirme izlenmez", async () => {
  const vapid = (await denemeAnahtari()) as VapidAnahtari;
  const { outputFiles } = await build({
    stdin: {
      contents: `import { pushGonder } from "./webpush.ts";
        export default { async fetch(r) { const [a, vapid, simdi] = await r.json(); return Response.json(await pushGonder(a, "selam", vapid, "https://site.example", simdi)); } }`,
      resolveDir: import.meta.dirname,
    },
    bundle: true,
    format: "esm",
    write: false,
  });
  const giden: { adres: string; method: string; b: Headers; boy: number }[] = [];
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: outputFiles[0]!.text,
      compatibilityDate: "2026-12-01",
      outboundService: async (r) => {
        giden.push({ adres: r.url, method: r.method, b: new Headers([...r.headers]), boy: (await r.arrayBuffer()).byteLength });
        return new Yanit(null, { status: 307, headers: { Location: "https://kotu.example/" } });
      },
    }),
  );
  try {
    const simdi = Date.parse("2027-01-10T09:00:00+03:00");
    const yolla = async (yol: string, ms: number) =>
      (await mf.dispatchFetch("http://x/", { method: "POST", body: JSON.stringify([{ endpoint: `https://web.push.apple.com/${yol}`, p256dh: RFC.p256dh, auth: RFC.auth }, vapid, ms]) })).json();
    assert.equal(await yolla("a", simdi), 307);
    await yolla("b", simdi + 3_600_000);
    await yolla("c", simdi + 13 * 3_600_000);
    assert.deepEqual(giden.map((g) => g.adres), ["a", "b", "c"].map((y) => `https://web.push.apple.com/${y}`));

    const [ilk, ikinci, ucuncu] = giden;
    const { b } = ilk!;
    assert.deepEqual([ilk!.method, b.get("ttl"), b.get("urgency"), b.get("content-encoding"), ilk!.boy], ["POST", "604800", "high", "aes128gcm", 86 + 5 + 1 + 16]);
    const [, t, k] = b.get("authorization")!.match(/^vapid t=([\w.-]+), k=([\w-]+)$/)!;
    const [bas, govde, imza] = t!.split(".") as [string, string, string];
    const coz = (s: string) => JSON.parse(new TextDecoder().decode(b64uCoz(s)));
    assert.deepEqual(coz(bas), { typ: "JWT", alg: "ES256" });
    assert.deepEqual(coz(govde), { aud: "https://web.push.apple.com", exp: simdi / 1000 + 12 * 3600, sub: "https://site.example" });
    const acik = await crypto.subtle.importKey("raw", b64uCoz(k!), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    assert.ok(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, acik, b64uCoz(imza), new TextEncoder().encode(`${bas}.${govde}`)));
    assert.equal(ikinci!.b.get("authorization"), b.get("authorization"), "JWT bir saatten sık yenilenmez");
    assert.notEqual(ucuncu!.b.get("authorization"), b.get("authorization"), "süresi dolan yenilenir");
  } finally {
    await mf.dispose();
  }
});
