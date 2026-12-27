import assert from "node:assert/strict";
import { test } from "node:test";
import { totp, totpAdimi, yeniSir } from "./totp.ts";

const SIR = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"; // RFC 6238 Ek B'nin SHA-1 anahtarı: ASCII "12345678901234567890"

test("RFC 6238 Ek B örnekleri (son 6 hane)", async () => {
  for (const [sn, kod] of [[59, "287082"], [1111111109, "081804"], [1111111111, "050471"], [1234567890, "005924"], [2000000000, "279037"], [20000000000, "353130"]] as const)
    assert.equal(await totp(SIR, Math.floor(sn / 30)), kod);
});

test("bir dilim sapma kabul, iki dilim değil; bozuk kod null", async () => {
  const ms = 2_000_000_010_000;
  const adim = Math.floor(ms / 30_000);
  for (const [fark, beklenen] of [[0, adim], [-1, adim - 1], [1, adim + 1], [-2, null], [2, null]] as const) assert.equal(await totpAdimi(SIR, await totp(SIR, adim + fark), ms), beklenen);
  for (const x of ["", "12345", "abcdef"]) assert.equal(await totpAdimi(SIR, x, ms), null);
  assert.match(yeniSir(), /^[A-Z2-7]{32}$/);
});
