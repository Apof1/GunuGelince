import assert from "node:assert/strict";
import { test } from "node:test";
import { gecerliGun, gunEkle, gunFarki, istanbulGunu, istanbulSaati, yilEkle } from "./tarih.ts";

const gun = (iso: string) => istanbulGunu(Date.parse(iso));
const saat = (iso: string) => istanbulSaati(Date.parse(iso));

test("gün Istanbul'da gece yarısı döner", () => {
  assert.equal(gun("2044-06-14T23:59:59.999+03:00"), "2044-06-14");
  assert.equal(gun("2044-06-15T00:00:00+03:00"), "2044-06-15");
  assert.equal(saat("2044-06-15T00:00:00+03:00"), 0);
  assert.equal(saat("2044-06-15T09:00:00+03:00"), 9);
});

test("yıl sonu", () => {
  assert.equal(gun("2026-12-31T23:59:59+03:00"), "2026-12-31");
  assert.equal(gun("2026-12-31T21:00:00Z"), "2027-01-01");
  assert.equal(gunEkle("2026-12-31", 1), "2027-01-01");
  assert.equal(gunEkle("2027-01-01", -1), "2026-12-31");
  assert.equal(gunFarki("2026-12-31", "2027-01-01"), 1);
});

test("saat farkı Intl'den gelir: 2016 öncesi kışın +2, yazın +3", () => {
  assert.equal(gun("2010-01-15T21:30:00Z"), "2010-01-15"); // sabit +3 olsaydı ayın 16'sı çıkardı
  assert.equal(saat("2010-01-15T21:30:00Z"), 23);
  assert.equal(gun("2010-07-15T21:30:00Z"), "2010-07-16");
  assert.equal(saat("2010-07-15T21:30:00Z"), 0);
});

test("29 Şubat", () => {
  assert.equal(gun("2028-02-29T12:00:00+03:00"), "2028-02-29");
  assert.equal(gunEkle("2028-02-28", 1), "2028-02-29");
  assert.equal(gunEkle("2027-02-28", 1), "2027-03-01");
  assert.equal(yilEkle("2028-02-29", 1), "2029-03-01");
  assert.equal(yilEkle("2028-02-29", 4), "2032-02-29");
  assert.equal(yilEkle("2026-12-25", 18), "2044-12-25");
  assert.equal(gunFarki("2028-02-28", "2028-03-01"), 2);
});

test("geçersiz günler", () => {
  for (const x of ["2026-02-30", "2027-02-29", "2100-02-29", "2026-04-31", "2026-13-01", "2026-00-10", "2026-01-00", "2026-1-1", "0026-01-01", "2026-01-01 ", "2026-01-01\n", "", null, undefined, 20260101, ["2026-01-01"]])
    assert.equal(gecerliGun(x), false, JSON.stringify(x));
  for (const x of ["2028-02-29", "2000-02-29", "2026-12-31", "2126-12-25"]) assert.equal(gecerliGun(x), true, x);
});
